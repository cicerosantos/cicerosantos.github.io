// M7, "the self-balancing robot": F2 in closed loop, the frequency response of the tilt measured while a controller holds the body, as it must be: with no control it
// falls. No page and no Lua here: the loop is the page's own PD on the tilt (the instrument), with its gains in the settings, and the samples are correlated by core/measure.js.
//
// The plant measured is the session on the least gain's: "backEmf" off, so that the command is a torque; no friction, which would spoil the measurement; and the true tilt and
// rate ("idealImu"). None of that is a setting. The limit of the command is always on. There is no noise, and so no seed.
//
// The run: thref_k = amp·sin(2πf'·kT) into u = kp·(θ − thref) + kd·θ', `wait` seconds for the transient, then a whole number of periods (snap: f' the snapped frequency). The
// response is H = Θ/(−U) at f', both phasors correlated with the reference's sine: Θ of the tilt and U of the command the motors got, after its limit. It is θ by −u, k/(s² − p²),
// because u > 0 tips the body to θ < 0: with that sign the phase at low frequency is −180°, as the ball's in the M6. It is compared with modelCurve, the exact sampled plant.
//
// A point is accepted, or refused with a reason (the first of these that holds):
//   "unstable"    this PD does not hold the body: a pole of the linear loop on the unit circle or outside. Nothing is run
//   "transient"   the wait is too short: the loop's slowest pole leaves more than TRANSIENT of the start when the window opens. Nothing is run
//   "fell"        the tilt got to 45°, in the wait or in the window
//   "saturation"  in the window the command was at its limit
//   "transient"   again: the error that what is left of the start makes is over ERROR
//   "half"        that error and the one of the amplitude (the sines of large tilts) are over ERROR together, or the run at half the amplitude falls or hits the limit. With
//                 `half: false` that run is not made, and every point that gets here has this reason: nothing is accepted without it
// A loop that holds the body has kp over p²/k, so there is always a signal to divide. The numbers of a refused point are given when there are any.
//
// The two errors are worked out from the runs alone, never from the model, as parts of |H|:
//   transient   how much H changes when the same window opens later, when the slowest pole has left LATER of what there was
//   amplitude   the sines' error grows with the square of the tilt. So, from H and the tilt's amplitudes A and a of the two runs, |H½/H − 1|·A²/(A² − a²): 4/3 of the change
//               when the tilt halves with the reference, and more near a resonance, where it halves by less. A tilt that does not get smaller confirms nothing
// ERROR, 1.5 %, is 0.13 dB or 0.86°; the measurement is meant to be within 0.2 dB and 2°, and what is between them is for what the two estimates leave out.
// In 12 688 random and climbing trials over all of LIMITS, some with other parameters, none of the 11 435 accepted points was off by more than 0.130 dB or 0.85°: what was tried, no proof.
//
//   MAX_POINTS, DEFAULT_SETTINGS, SETTING_KEYS, LIMITS, REASONS, TRANSIENT, LATER, ERROR, SUGGESTED_POINTS
//   checkSettings(settings) → { ok, settings, error };   tiltLoopVerdict({ kp, kd, delay, params }) → { rho, stable }    rho: the largest |pole| of the sampled closed loop
//   measure({ freqs, settings, params, half }) → { points }      (freqs: numbers, in Hz, or { f, amp }, amp the reference's amplitude in degrees)
//     point: { fAsked, f, amp, periods, N, skip, H, db, deg, thAmp (rad), uAmp, peakTh (rad), peakU, drift: { ddb, ddeg } | null, accepted, reason,
//              half: { db, deg, thAmp, ddb, ddeg, reason } | null, error: { transient, amplitude } }   (db: of rad per unit of command; error: null where not worked out)
//   modelCurve({ settings, freqs, params }) → [{ f, db, deg }];   summarize(result) → { points: [flat objects] }
import { snap, correlate } from "./core/measure.js";
import { stability } from "./core/margins.js";
import { balancingRobot, paramsOf, derived, tiltLoop, tiltResponse, dbOf, degOf, FS, RAD } from "./m7-plant.js";

export const TRANSIENT = 0.01;        // of the start, left when the window opens
export const LATER = 0.01;            // of what the slowest pole had there, left when the window opens again
export const ERROR = 0.015;           // of |H|: the most that the two errors may add up to
export const MAX_POINTS = 30;
export const REASONS = Object.freeze(["unstable", "transient", "fell", "saturation", "half"]);
export const SETTING_KEYS = Object.freeze(["amp", "periods", "wait", "window", "kp", "kd", "delay"]);
// Gains that hold the body with room to spare, and are not the design that the first session asks for
export const DEFAULT_SETTINGS = Object.freeze({ amp: 2, periods: 10, wait: 2, window: "hann", kp: 3, kd: 0.15, delay: 1 });
export const LIMITS = Object.freeze({
  f: Object.freeze([0.1, 50]),         // Hz
  amp: Object.freeze([0.01, 20]),      // degrees of the reference
  periods: Object.freeze([2, 50]),
  wait: Object.freeze([0, 30]),        // s
  kp: Object.freeze([0, 10]),          // 1/rad, as the example's knobs
  kd: Object.freeze([0, 1]),           // s/rad
  delay: Object.freeze([0, 10]),       // samples
});
export const SUGGESTED_POINTS = Object.freeze([[0.2, 2], [0.5, 2], [1, 2], [2, 2], [5, 3], [8, 5], [12, 5]].map(([f, amp]) => Object.freeze({ f, amp })));

const isNum = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi]) => isNum(v) && v >= lo && v <= hi;

export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m7-measure: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!(Object.keys(s).length === SETTING_KEYS.length && SETTING_KEYS.every(k => Object.hasOwn(s, k)))) return bad(`the settings are exactly ${SETTING_KEYS.join(", ")}`);
  for (const k of ["amp", "wait", "kp", "kd"]) if (!within(s[k], LIMITS[k])) return bad(`${k} is from ${LIMITS[k][0]} to ${LIMITS[k][1]}`);
  for (const k of ["periods", "delay"]) if (!(Number.isInteger(s[k]) && within(s[k], LIMITS[k]))) return bad(`${k} is a whole number from ${LIMITS[k][0]} to ${LIMITS[k][1]}`);
  if (s.window !== "rect" && s.window !== "hann") return bad('window is "rect" or "hann"');
  return { ok: true, settings: Object.fromEntries(SETTING_KEYS.map(k => [k, s[k]])), error: null };
}
function settingsOf(given) {
  const c = checkSettings({ ...DEFAULT_SETTINGS, ...given });
  if (!c.ok) throw new Error(c.error);
  return c.settings;
}
function checkFrequency(f) { if (!within(f, LIMITS.f)) throw new Error(`m7-measure: the frequency is from ${LIMITS.f[0]} to ${LIMITS.f[1]} Hz`); }

// The poles of 1 + L, L = kp·θ + kd·θ' by −u: the PD has no state of its own, so the loop is the plant's two outputs added and a gain of one. A radius within ON_CIRCLE
// of 1 is not told from 1
const ON_CIRCLE = 1e-9;
export function tiltLoopVerdict({ kp, kd, delay, params }) {
  if (kp === 0 && kd === 0) return { rho: Math.exp(derived(params).p / FS), stable: false };      // the body's own pole
  const { rho } = stability({ num: [1], den: [1] }, tiltLoop(kp, kd, { params, delay }));
  return { rho, stable: rho < 1 - ON_CIRCLE };
}

const size = H => Math.hypot(H.re, H.im);
const wrap = d => ((d + 180) % 360 + 360) % 360 - 180;

// Θ/(−U) at sn.f over the window opened at sample `from`: { Y, U, H }
function response(th, ua, from, sn, s) {
  const Y = correlate(th, from, sn.N, sn.f, 1 / FS, s.window), U = correlate(ua, from, sn.N, sn.f, 1 / FS, s.window), d = -(U.re * U.re + U.im * U.im);
  return { Y, U, H: { re: (Y.re * U.re + Y.im * U.im) / d, im: (Y.im * U.re - Y.re * U.im) / d } };
}

// The loop run for n samples with the reference's amplitude amp (degrees): the tilt and the motors' command, and what they met from sample skip on (the fall: at any time)
function simulate(n, sn, skip, s, params, amp) {
  const plant = balancingRobot({ params, switches: { backEmf: false, friction: false, saturation: true, encoder: false, noise: false, idealImu: true } });
  const th = new Float64Array(n), ua = new Float64Array(n), waiting = new Array(s.delay).fill(0);
  let limited = false, peakTh = 0, peakU = 0;
  for (let k = 0; k < n; k++) {
    const m = plant.sample();
    waiting.push(s.kp * (m.a2 - amp * RAD * Math.sin(2 * Math.PI * sn.f * k / FS)) + s.kd * m.a3);
    const a = plant.advance(waiting.shift());
    th[k] = m.th; ua[k] = a.ua;
    if (k >= skip) { if (Math.abs(a.ua) >= 1) limited = true; peakTh = Math.max(peakTh, Math.abs(m.th)); peakU = Math.max(peakU, Math.abs(a.ua)); }
    if (a.fell !== null) return { th, ua, fell: true, limited, peakTh, peakU };
  }
  return { th, ua, fell: false, limited, peakTh, peakU };
}

// One run at the reference's amplitude amp: the response and the first reason against it (the checks that take another run are not here)
function runPoint(sn, skip, s, params, amp) {
  const { th, ua, fell, limited, peakTh, peakU } = simulate(skip + sn.N, sn, skip, s, params, amp);
  if (fell) return { H: null, db: null, deg: null, thAmp: null, uAmp: null, peakTh: null, peakU: null, reason: "fell" };
  const { Y, U, H } = response(th, ua, skip, sn, s);
  return { H, db: dbOf(H), deg: degOf(H), thAmp: size(Y), uAmp: size(U), peakTh, peakU, reason: limited ? "saturation" : null };
}

// The response of the same window opened `later` samples after, or null after a fall
function laterResponse(sn, skip, s, params, later) {
  const { th, ua, fell } = simulate(skip + later + sn.N, sn, skip, s, params, s.amp);
  return fell ? null : response(th, ua, skip + later, sn, s).H;
}
// From the response H to G: the change in dB and degrees (null with no G), and as a part of |H|
const change = (H, G) => (G ? { ddb: dbOf(G) - dbOf(H), ddeg: wrap(degOf(G) - degOf(H)) } : { ddb: null, ddeg: null });
const share = (H, G) => Math.hypot(G.re - H.re, G.im - H.im) / size(H);

function measurePoint(f, s, params, half, verdict) {
  checkFrequency(f);
  const sn = snap(f, 1 / FS, s.periods, s.window), skip = Math.ceil(s.wait * FS), error = { transient: null, amplitude: null };
  const base = { fAsked: f, f: sn.f, amp: s.amp, periods: sn.periods, N: sn.N, skip };
  const early = !verdict.stable ? "unstable" : verdict.rho ** skip > TRANSIENT ? "transient" : null;
  if (early) return { ...base, H: null, db: null, deg: null, thAmp: null, uAmp: null, peakTh: null, peakU: null, drift: null, accepted: false, reason: early, half: null, error };
  const full = runPoint(sn, skip, s, params, s.amp);
  let { reason } = full, drift = null, check = null;
  if (!reason) {
    const H = laterResponse(sn, skip, s, params, Math.ceil(Math.log(LATER) / Math.log(verdict.rho)));
    drift = change(full.H, H);
    if (H) error.transient = share(full.H, H);
    if (!(H && error.transient <= ERROR)) reason = "transient";
  }
  if (!reason && half) {
    const h = runPoint(sn, skip, s, params, s.amp / 2);
    check = { db: h.db, deg: h.deg, thAmp: h.thAmp, ...change(full.H, h.H), reason: h.reason };
    if (h.H && h.thAmp < full.thAmp) error.amplitude = share(full.H, h.H) * full.thAmp ** 2 / (full.thAmp ** 2 - h.thAmp ** 2);
  }
  if (!reason && (check?.reason || error.amplitude === null || error.transient + error.amplitude > ERROR)) reason = "half";
  return { ...base, ...full, drift, accepted: !reason, reason, half: check, error };
}

export function measure({ freqs, settings = {}, params, half = true }) {
  if (!Array.isArray(freqs) || freqs.length < 1 || freqs.length > MAX_POINTS) throw new Error(`m7-measure: from 1 to ${MAX_POINTS} frequencies`);
  const s = settingsOf(settings), p = paramsOf(params), verdict = tiltLoopVerdict({ ...s, params: p });
  return { points: freqs.map(q => (object(q) ? measurePoint(q.f, settingsOf({ ...s, amp: q.amp }), p, half, verdict) : measurePoint(q, s, p, half, verdict))) };
}

// The exact sampled plant (ZOH) that Θ/(−U) measures: it does not depend on the loop's settings, nor on the computation delay (U is what the motors got).
// settings is taken for the kits' common form, and checked.
export function modelCurve({ settings = {}, freqs, params }) {
  settingsOf(settings);
  return freqs.map(f => { checkFrequency(f); const H = tiltResponse(f, { params }); return { f, db: dbOf(H), deg: degOf(H) }; });
}

export function summarize(r) {
  const num = v => (isNum(v) ? v : null);
  return { points: r.points.map(p => ({ f: p.fAsked, amp: p.amp, fUsed: p.f, uAmp: num(p.uAmp), db: num(p.db), deg: num(p.deg), thAmp: num(p.thAmp),
    accepted: p.accepted, reason: p.reason })) };
}
