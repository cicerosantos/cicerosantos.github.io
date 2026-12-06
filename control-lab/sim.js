// The control lab's simulation of the buck, with no page in it: the worker calls it (lua-worker.js, op "simulate") and the tests run it in node.
//   runBuck({ makeController, src, spec, settings, events, knobs }) -> { packed, n, np, T, knobs, events, metrics, dss }
// makeController is lua-controller.js's (the worker has the host); spec is converters/buck/scenarios.json; knobs: { names, values } as the
// worker takes them. settings: { periods, seed } (the noise's seed). events: the student's changes
// of the plant, [{ k, key, value }]: at the start of period k the command key (vref, vin, load, quantize, noise) takes value, one of its two (commands.js):
// 5 V with the firmware's slew, 18 V with its slew, 4.5 ohm, the ADC's quantization off or on, its noise 0 or NOISE_SIGMA. The plant starts in the steady
// state of the initial values (9 V, 24 V, 9 ohm, quantizing, no noise). metrics is that of the whole record (summarize), the one a delivery file keeps.
// The result is packed in one Float64Array, to be transferred: per period (n of each) ref, y (what the ADC read), yc (V(out) at the
// sample, without noise), u (what control returned), ua (the duty applied in the period: saturated, one period late); then per point (np of
// each) t, vout, il, duty.
import { simulate } from "./core/plant.js";
import { stepMetrics } from "./core/metrics.js";
import { buckPlant, referenceOf } from "./core/plants/buck.js";
import { COMMANDS, KEYS, STEP_KEYS, ON, MAX_EVENTS, NOISE_SIGMA } from "./commands.js";

export const MAX_PERIODS = 4000;
export const BAND = 0.02;          // the settling band, as stepMetrics' default

// the target of a step in the recorded scenarios: ["vref", 5] -> { vref: 5 }
export function targetsOf(spec) {
  const out = {};
  for (const s of spec.scenarios) if (Array.isArray(s.step) && !(s.step[0] in out)) out[s.step[0]] = s.step[1];
  return out;
}

export { NOISE_SIGMA };
export { STEP_KEYS, KEYS, COMMANDS, MAX_EVENTS };

// Events from the steps of the old kind: all the steps that are on, at the period k0 (for tests)
export const stepEvents = (steps, k0) => STEP_KEYS.filter(key => steps[key]).map(key => ({ k: k0, key, value: ON[key] }));

// The events as they are good for a record of n periods: { k (1 .. n-1, the period whose start the change comes at), key, value }, in time order, at most
// MAX_EVENTS, a value that is one of the key's two (commands.js). Anything else is left out.
export function cleanEvents(events, n = MAX_PERIODS) {
  if (!Array.isArray(events)) return [];
  const ok = e => e && typeof e === "object" && Number.isInteger(e.k) && e.k >= 1 && e.k < n && KEYS.includes(e.key) && COMMANDS[e.key].includes(e.value);
  return events.filter(ok).slice(0, MAX_EVENTS).map(e => ({ k: e.k, key: e.key, value: e.value })).sort((a, b) => a.k - b.k);
}

// The plant, the reference and the events for a set of settings. The plant starts in the steady state of the initial commands (9 V, 24 V, 9 ohm).
export function scenarioOf(spec, settings, events = []) {
  const T = 1 / spec.simulation.fsw, d = spec.defaults;
  const n = Math.min(MAX_PERIODS, Math.max(2, Math.round(settings.periods)));
  const evs = cleanEvents(events, n);
  const plant = buckPlant({ spec, vin: d.vin, vref: d.vref, load: d.load, vinSlew: d.vinSlew, events: evs, noise: COMMANDS.noise[0], quantize: COMMANDS.quantize[0] });
  const ref = referenceOf({ vref: d.vref, events: evs, slew: d.slew, T, n });
  return { plant, ref, n, T, events: evs };
}

// The last step of the plant before the period m: { k, keys } of the step events that share the latest k with at least two periods of record after it, or null
export function lastChange(events, m) {
  const steps = events.filter(e => STEP_KEYS.includes(e.key));   // the ADC's own switches are not steps of the plant
  const k = steps.reduce((best, e) => (e.k <= m - 2 && e.k > best ? e.k : best), 0);
  return k ? { k, keys: steps.filter(e => e.k === k).map(e => e.key) } : null;
}

// The value a command had at the start of period k: the last event of its key up to k, else its initial value (commands.js)
export const commandAt = (events, key, k) => events.reduce((v, e) => (e.key === key && e.k <= k ? e.value : v), COMMANDS[key][0]);

// The periods the input takes to reach a step's value (the slew of scenarios.json), 0 for any other step: until then the disturbance is still coming
function rampPeriods(spec, events, change, T) {
  if (!spec || !change.keys.includes("vin")) return 0;
  const to = commandAt(events, "vin", change.k), from = commandAt(events, "vin", change.k - 1), per = spec.defaults.vinSlew * 1e3 * T;   // V per period
  return per > 0 ? Math.ceil(Math.abs(to - from) / per) : 0;
}

// The metrics, on V(out) at the instants of the ADC's samples (the start of each period) without the noise, of the first m periods of the record (m: how far
// the record is shown; all of it for the delivery file), from the last step of the plant on. Everything is read as the step found it: the reference is the vref
// command in force at the step (a later command, or the end of the record, does not change what was measured). With a step of the reference: stepMetrics (the
// response of V(out)); with a disturbance only (input, load): the largest deviation from the reference and the time to stay within the band around it, which, as
// in stepMetrics, counts only if it takes at most half of the record after the step and only once the input's ramp is over and at least MIN_AFTER periods of record follow it (spec gives the slew); with no step yet:
// the error and the duty's range of the record. peakU is the largest duty applied, dutyMin and dutyMax its range. Numbers in V, s, % and duty (no unit).
// at: { k, keys } the step they refer to (null when none), for the page to say it.
const MIN_AFTER = 10;   // periods of record a step needs, after its ramp, before it can be said to have settled or recovered
export function summarize(out, { T, events, m = out.yc.length, spec = null }) {
  const change = lastChange(events, m), k0 = change ? change.k : 0, keys = change ? change.keys : [];
  const yc = out.yc.slice(k0, m), ua = out.ua.slice(k0, m), ref = commandAt(events, "vref", change ? k0 : Math.max(0, m - 2));
  const range = { dutyMin: Math.min(...ua), dutyMax: Math.max(...ua) };   // the duty applied from the step on
  const at = change;
  const early = yc.length < MIN_AFTER;   // too little record after the step to say it recovered: a few samples are all inside the band by default
  if (keys.includes("vref")) {
    const r = stepMetrics({ y: yc, yc, u: ua, ref, Ts: T, band: BAND });
    return { kind: "step", ...(early ? { ...r, settled: false, overshoot: null, settling: null, settlingSamples: null, settlingNote: r.settlingNote ?? "not settled: too little record after the step" } : r), ...range, at };
  }
  const dev = yc.map(v => Math.abs(v - ref)), tol = BAND * Math.abs(ref), tail = Math.min(yc.length, Math.max(2, Math.floor(yc.length / 10)));   // as stepMetrics: never more than the record
  const final = yc.slice(-tail).reduce((s, v) => s + v, 0) / tail;
  let last = -1;
  dev.forEach((v, i) => { if (v > tol) last = i; });
  const ramp = change ? rampPeriods(spec, events, change, T) : 0;
  const settled = last < yc.length - tail && Math.abs(final - ref) <= tol && (!keys.length || (last + 1 <= yc.length / 2 && yc.length >= ramp + MIN_AFTER));
  return { kind: keys.length ? "disturbance" : "none", final, error: ref - final, deviation: Math.max(...dev), settled,
           settling: keys.length && settled ? (last + 1) * T : null, peakU: Math.max(...ua.map(Math.abs)), ...range, at };
}

export async function runBuck({ makeController, src, spec, settings, events = [], knobs }) {
  const sc = scenarioOf(spec, settings, events), fs = spec.simulation.fsw;
  const { controller, knobs: declared } = await makeController(src, { Ts: sc.T, fs, knobs });
  const out = simulate({ plant: sc.plant, controller, ref: k => sc.ref[k], Ts: sc.T, n: sc.n, delay: 0, seed: settings.seed ?? 1 });
  const tr = sc.plant.trace, n = sc.n, np = tr.t.length;
  const packed = new Float64Array(5 * n + 4 * np);
  [out.ref, out.y, out.yc, out.u, out.ua].forEach((a, i) => packed.set(a, i * n));
  [tr.t, tr.vout, tr.il, tr.duty].forEach((a, i) => packed.set(a, 5 * n + i * np));
  return { packed, n, np, T: sc.T, knobs: declared, events: sc.events, metrics: summarize(out, { T: sc.T, events: sc.events, spec }), dss: sc.plant.dss };
}

// The packed result as named views
export function unpack({ packed, n, np }) {
  const at = (i, len, from) => packed.subarray(from + i * len, from + (i + 1) * len);
  return { ref: at(0, n, 0), y: at(1, n, 0), yc: at(2, n, 0), u: at(3, n, 0), ua: at(4, n, 0),
           t: at(0, np, 5 * n), vout: at(1, np, 5 * n), il: at(2, np, 5 * n), duty: at(3, np, 5 * n) };
}
