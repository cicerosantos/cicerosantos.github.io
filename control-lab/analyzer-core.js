// The frequency-response analyzer of the control lab (/control-lab/analyzer/), with no page in it: the worker runs it (analyzer-worker.js) and the
// tests run it in node. It is a network analyzer's job done on the page's switched buck (core/plants/buck.js, the centred pulse, the dead times,
// the diodes, the ADC): a sine of amplitude `amp` is added to the duty of the initial steady state, D0, at one frequency; the page waits for the
// transient, then correlates V(out) (what the ADC read) and the duty with a sine and a cosine over whole periods (core/measure.js, whose header has
// the conventions). The student's Lua code plays no part here.
//
// What is the input. The sine is the duty the firmware WRITES (pwmWrite): the plant applies it one period later, and the centred pulse puts the
// pulse's centre half a period after the start of that period, plus half the dead time. So Y over the written duty ("written", the default) is
// the plant as a controller sees it, delay 1.5·Ts + dt/2 = 7.525 µs, the one of the notes' sampled-data model; Y over the duty applied ("applied", the
// measure.js's own H) leaves out the period of latency, 0.5·Ts + dt/2 = 2.525 µs.
//
// A point is accepted only if the test was linear and the output could be read (PLANO section 3):
//   - the duty did not saturate: the plant clamps the duty to [dmin, dmax], and a duty written outside them says it did (the form's amplitude limit, 0.1,
//     keeps the page's own test away from it, but the check stays: it is the rule, and a larger amplitude would reach it);
//   - the inductor's current did not reach zero: its lowest value over the window is above ZERO. At the end of the valley's dead time the current gets to
//     zero, the diodes block and the point is no longer the small-signal one (it goes negative only from about 0.003 of amplitude on). At the LC peak
//     this happens from an amplitude of about 0.00148 (about 243 A per unit of duty there; the lowest current of the steady state, at the end of the valley's dead time, is 0.358 A). The current is
//     read at the points of the plant's trace, so the check is exact only near the threshold;
//   - with the ADC quantizing, the output's sine is at least MIN_LSB steps tall: under that the quantization's error is not small against it (at 50 kHz
//     with 0.01 of duty the output is 0.43 of a step and the point is 4.4 dB off).
// Points are { f, amp, db, deg, ilMin, outLsb, dutyMin, dutyMax, ok, reasons: ["saturated" | "zero" | "small"] }, f the snapped frequency (measure.js snap).
import { measureOpenLoop } from "./core/measure.js";
import { buckPlant, circuitOf, view } from "./core/plants/buck.js";
import { NOISE_SIGMA } from "./commands.js";
import { caseSpec } from "./cases.js";

export { caseSpec };

// The test's defaults and their limits. The frequencies are the points of the notes' model-fitting (the range checked in QSPICE), each with the
// amplitude that keeps it measurable (see AMPLITUDES): the ADC's step is 4.9 mV, so the output's sine needs tens of codes (about 0.1 V), and at the LC
// peak (gain about 165 V per unit of duty) that is 0.0006 of duty, while the inductor's current reaches zero from 0.00148 on; away
// from the peak the gain falls (down to 2.9 V per unit at 15 kHz) and the same amplitude would be lost in the quantization (0.4 dB off at 12 kHz).
export const AMPLITUDES = { 500: 0.01, 1000: 0.01, 2000: 0.004, 3000: 0.002, 4000: 0.001, 4500: 0.001, 5000: 0.001, 5500: 0.001, 6000: 0.001, 7000: 0.002, 8000: 0.005, 10000: 0.01, 12000: 0.01, 15000: 0.01 };
export const FREQUENCIES = Object.keys(AMPLITUDES).map(Number);
export const DEFAULTS = { amp: 0.001, window: "hann", periods: 20, wait: 5e-3, input: "written", quantize: true, noise: false, seed: 1 };
export const ZERO = 1e-3;   // A: near the threshold the plant's current stops at 0 (the diodes block) and the valley reads 0; from about 0.003 of duty at 5 kHz it goes negative
export const MIN_LSB = 5;    // the output's amplitude, in ADC steps, under which a point does not count when the ADC quantizes
export const LIMITS = { amp: [1e-5, 0.1], periods: [4, 50], wait: [0, 0.05], fMin: 100, fMax: 80e3, points: 40, samples: 1e5, windows: ["rect", "hann"], inputs: ["written", "applied"] };

// The list the student types, "500, 1k, 4.5k@0.001, 5000": numbers in Hz with an optional k, an optional @amplitude of the point (else amp). Returns
// [{ f, amp }], or null for a list that is not one.
export function parseList(text, amp = DEFAULTS.amp) {
  const items = String(text).split(/[\s,;]+/).filter(Boolean), out = [];
  for (const item of items) {
    const m = /^(\d+(?:\.\d+)?|\.\d+)(k?)(?:@(\d+(?:\.\d+)?(?:e-?\d+)?|\.\d+))?$/i.exec(item);
    if (!m) return null;
    out.push({ f: Number(m[1]) * (m[2] ? 1e3 : 1), amp: m[3] === undefined ? amp : Number(m[3]) });
  }
  return out;
}
// The list with each frequency once (5k and 5000 are one): the first one's amplitude stays. Returns { points, merged }, merged the number left out.
export function uniquePoints(list) {
  const seen = new Set(), points = list.filter(p => !seen.has(p.f) && seen.add(p.f));
  return { points, merged: list.length - points.length };
}
// The same list as text, the amplitude written only where it is not `amp`.
export const listText = (points, amp = DEFAULTS.amp) => points.map(p => String(p.f) + (p.amp === amp ? "" : "@" + p.amp)).join(", ");

// The initial steady state of the page's buck, as the simulator starts it: operating point plus L, C, ESR, RL, RON and the duty D0 that holds it.
export function operatingPoint(spec) {
  const d = spec.defaults, c = circuitOf(spec), p = buckPlant({ spec, vin: d.vin, vref: d.vref, load: d.load, vinSlew: d.vinSlew });
  return { vin: d.vin, vout: d.vref, load: d.load, L: c.L, RL: c.RL, RON: c.RON, C: c.C, ESR: c.ESR, duty: p.dss, T: p.T, dt: spec.simulation.dt, dmin: spec.simulation.dmin, dmax: spec.simulation.dmax };
}

// The settings as the analyzer takes them: { points: [{ f, amp }], periods, wait (s), window, input, quantize, noise, seed }, each value checked against LIMITS;
// returns { settings } or { error: { key, ... } } (the page says it in words).
export function checkSettings(s, fs) {
  const L = LIMITS, error = (key, extra = {}) => ({ error: { key, ...extra } });
  if (!Array.isArray(s.points) || !s.points.length) return error("freqs");
  if (s.points.length > L.points) return error("points", { limit: L.points });
  if (!L.windows.includes(s.window)) return error("window");
  if (!L.inputs.includes(s.input)) return error("input");
  if (!(Number.isInteger(s.periods) && s.periods >= L.periods[0] && s.periods <= L.periods[1])) return error("periods", { from: L.periods[0], to: L.periods[1] });
  if (!(typeof s.wait === "number" && s.wait >= L.wait[0] && s.wait <= L.wait[1])) return error("wait", { from: L.wait[0] * 1e3, to: L.wait[1] * 1e3 });
  if (!(Number.isInteger(s.seed) && s.seed >= 0 && s.seed <= 4294967295)) return error("seed");
  for (const { f, amp } of s.points) {
    if (!(typeof f === "number" && f >= L.fMin && f <= L.fMax)) return error("freq", { f, from: L.fMin, to: L.fMax });
    if (!(typeof amp === "number" && amp >= L.amp[0] && amp <= L.amp[1])) return error("amp", { from: L.amp[0], to: L.amp[1] });
    if (Math.ceil(s.periods * fs / f) > L.samples) return error("long", { f, limit: L.samples });
  }
  return { settings: { ...s, points: s.points.map(p => ({ ...p })) } };
}

// One point: the sine of amplitude amp at f (Hz, snapped to whole periods in whole samples), the checks of linearity, Y over the chosen duty.
export function measurePoint(spec, { f, amp }, settings) {
  const { periods, wait, window, input, quantize, noise, seed } = { ...DEFAULTS, ...settings };
  const d = spec.defaults, T = 1 / spec.simulation.fsw, { dmin, dmax } = spec.simulation;
  const plant = buckPlant({ spec, vin: d.vin, vref: d.vref, load: d.load, vinSlew: d.vinSlew, noise: noise ? NOISE_SIGMA : 0, quantize });
  const D0 = plant.dss, vo = view(plant, "vo");
  // the plant takes the duty itself: the sine rides on D0 (the DC cancels in the correlation over whole periods)
  const onD0 = { ...vo, advance: (u, Ts) => plant.advance(D0 + u, Ts) };
  const r = measureOpenLoop({ plant: onD0, Ts: T, f, amp, periods, wait, window, seed: (seed + Math.round(f)) >>> 0 });
  const h = input === "applied" ? r : r.delayed;
  // the linearity checks: the duty over the whole record (the wait too: a saturation in it leaves a transient the window would still see), the current over the window
  const skip = Math.ceil(wait / T), run = r.run, tr = plant.trace, per = tr.il.length / run.t.length;
  let dutyMin = Infinity, dutyMax = -Infinity, ilMin = Infinity;
  for (let k = 0; k < run.u.length; k++) { const w = D0 + run.u[k]; if (w < dutyMin) dutyMin = w; if (w > dutyMax) dutyMax = w; }
  for (let i = Math.floor(skip * per); i < tr.il.length; i++) if (tr.il[i] < ilMin) ilMin = tr.il[i];
  const reasons = [];
  if (dutyMax > dmax || dutyMin < dmin) reasons.push("saturated");
  if (!(ilMin > ZERO)) reasons.push("zero");
  const outLsb = 10 ** (h.db / 20) * amp / (spec.simulation.vfs / (2 ** spec.simulation.bits - 1));   // |Y| in ADC steps
  if (quantize && outLsb < MIN_LSB) reasons.push("small");
  return { f: h.f, amp, db: h.db, deg: h.deg, ilMin, outLsb, dutyMin, dutyMax, ok: !reasons.length, reasons };
}
