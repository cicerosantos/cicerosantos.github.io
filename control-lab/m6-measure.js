// M6, "the ball and beam": F2 in closed loop, the frequency response of servo + ball measured while a controller holds the ball, as it must be: in open loop
// the ball rolls to a stop, and no wait makes the double integrator's transient decay. No page and no Lua here: the loop is the page's own PD with a filter (the
// instrument), with its gains in the settings, and the samples are correlated by core/measure.js.
//
// The run: ref_k = amp·sin(2πf'·kT) into the PD, `wait` seconds for the transient, then a whole number of periods (snap: f' the snapped frequency). The plant is
// H = Y/U at f', both phasors correlated with the reference's sine: Y the position the sensor reads (A0) and U the command the servo got, after its limit. The
// noise that reaches U through the PD is not correlated with the reference, so Y/U tends to the plant's response (core/measure.js); the U before the limit would
// give the limit's response too. It is compared with modelCurve, the exact sampled plant.
//
// A point is accepted, or refused with a reason (the first of these that holds):
//   "unstable"    this PD does not hold the ball: kp = 0, which leaves a pole at z = 1, or a pole of the linear loop outside the unit circle by more than the
//                 error of its computation (m6-plant.js, RHO_ERROR). Nothing is run
//   "transient"   the wait is too short: the loop's slowest pole leaves more than TRANSIENT of the start when the window opens. A pole too near the circle to tell
//                 its side is here too: the longest wait would not be enough for it. Nothing is run
//   "stop"        the ball touched a stop, in the wait or in the window
//   "saturation"  in the window the command was at its limit, or the servo at its largest speed
//   "low"         the position's amplitude at f' is under LOW_STEPS steps of the sensor (with "quantizer" or "noise" on), or there is no signal at all
//   "transient"   again, and this is the check that counts: the same window opened later, when the slowest pole has left a tenth of what there was, gives another
//                 answer (by more than DRIFT_DB or DRIFT_DEG). What is left of the start is small against the start, and may not be against the answer, which
//                 falls with 1/f²; and it scales with the amplitude, so "half" does not see it
//   "low"         again: the half-amplitude run of the next check is under LOW_STEPS. It cannot confirm the point, so with that check a point needs twice
//                 LOW_STEPS, 10 mm. The servo's travel does not give that much from 2 Hz on
//   "half"        the same point at half the amplitude differs by more than HALF_DB or HALF_DEG, or hits a stop or a limit: the plant is not linear at
//                 this amplitude. This is what shows the servo's dead band (`half: false` skips it)
// The numbers of a refused point are given when there are any: what a refusal hides is worth looking at.
//
// What "half" cannot see: an error that does not change with the amplitude. The servo's dead band makes some. With "deadband" alone and the default gains, over 9
// frequencies from 0.1 to 1.6 Hz and 8 amplitudes from 20 to 200 mm, it refused the points that were off by more than 0.2 dB or 2°, all but two whose command is smaller
// than the dead band itself, at 0.1 Hz. That is what was tried, and no rule for other switches, amplitudes or frequencies: with "saturation" and "quantizer" on too, as they
// are by default, 0.2 Hz with 150 mm is accepted 7.0° late, for at 75 mm the answer is within 0.13 dB and 1° of that one. With the noise on too, the command shakes and carries the servo across the dead
// band all the time, which leaves a lag that is almost the same at both amplitudes: from 0.2 to 0.5 Hz most points are accepted, off by 3° to 5°. The comparison
// with the model is to be made with "deadband" off.
// The sensor's steps can do the same in a short record of a small motion: with "quantizer" on, a "rect" window of 2 or 3 periods at 0.05 Hz and 14 to 16 mm of
// reference, points are accepted 0.63 and 0.54 dB off, with 0.1 dB between the two runs (under 1e-4 dB off without the steps). test_m6_ball_beam.py keeps both, under
// 0.7 dB: the worst known, not a bound. "Accepted" means that a point passed these checks, not that its error was measured.
//
//   MAX_POINTS, DEFAULT_SETTINGS, SETTING_KEYS, LIMITS, REASONS, TRANSIENT, DRIFT_DB, DRIFT_DEG, LOW_STEPS, HALF_DB, HALF_DEG, SUGGESTED_POINTS
//   checkSettings(settings) → { ok, settings, error };   filteredPd({ kp, kd, beta }) → (ref, a0, a1) → u    the example "pd-filter", in JS
//   measure({ freqs, settings, params, half }) → { points }      (freqs: numbers, in Hz, or { f, amp }, amp the reference's amplitude in m)
//     point: { fAsked, f, amp, periods, N, skip, H, db, deg, xAmp, uAmp, peakX, peakU, drift: { ddb, ddeg } | null, accepted, reason,
//              half: { db, deg, ddb, ddeg, reason } | null }   (the numbers are those of the first window)
//   modelCurve({ settings, freqs, params }) → [{ f, db, deg }];   summarize(result) → { points: [flat objects] }
import { snap, correlate } from "./core/measure.js";
import { ballBeam, paramsOf, sampledPlant, pdController, loopVerdict, dbOf, degOf, FS, RAD, RHO_ERROR, MAX_ESTIMATOR, SWITCHES, DEFAULT_SWITCHES } from "./m6-plant.js";
import { evalSs } from "./core/ss.js";

export const TRANSIENT = 0.01;        // of the start, left when the window opens
export const DRIFT_DB = 0.05;         // dB and degrees: the same window, opened later, agrees within these
export const DRIFT_DEG = 0.5;
export const LOW_STEPS = 5;           // of the sensor's step: 5 mm
export const HALF_DB = 0.15;          // dB and degrees: the half-amplitude run agrees within these. The measurement is meant to be within 0.2 dB and 2°, and the
export const HALF_DEG = 1.5;          // dead band's error, which goes with 1/amplitude, is about the difference itself: hence a little less than that
export const MAX_POINTS = 30;
const MIN_PHASOR = 1e-9;              // below this there is no signal to divide (a loop with kp = 0)
export const REASONS = Object.freeze(["unstable", "transient", "stop", "saturation", "low", "half"]);
export const SETTING_KEYS = Object.freeze(["amp", "periods", "wait", "window", "kp", "kd", "beta", "delay", "estimatorN", "tiltDeg", "seed", ...SWITCHES]);
// Gains that hold the ball with room to spare (margins near 40° and 11 dB). A wait of 5 s covers the slower loops of the session on the lead budget
export const DEFAULT_SETTINGS = Object.freeze({ amp: 0.08, periods: 10, wait: 5, window: "hann", kp: 4, kd: 2.5, beta: 0.4, delay: 1, estimatorN: 1, tiltDeg: 0,
  seed: 1, ...DEFAULT_SWITCHES });
export const LIMITS = Object.freeze({
  f: Object.freeze([0.05, 10]),        // Hz
  amp: Object.freeze([0.001, 0.2]),    // m of the reference
  periods: Object.freeze([2, 50]),
  wait: Object.freeze([0, 30]),        // s
  kp: Object.freeze([0, 20]),          // 1/m, as the example's knobs
  kd: Object.freeze([0, 10]),          // s/m
  beta: Object.freeze([0.05, 1]),
  estimatorN: Object.freeze([1, MAX_ESTIMATOR]),
  tiltDeg: Object.freeze([-2, 2]),
  seed: Object.freeze([0, 4294967295]),
});
// Frequencies and amplitudes that keep the ball between 10 and 120 mm of amplitude and the command under 0.95, with the default gains
export const SUGGESTED_POINTS = Object.freeze([[0.2, 0.13], [0.3, 0.08], [0.5, 0.06], [0.7, 0.06], [1, 0.08], [1.4, 0.09], [1.6, 0.12]].map(([f, amp]) => Object.freeze({ f, amp })));

const isNum = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi]) => isNum(v) && v >= lo && v <= hi;

export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m6-measure: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!(Object.keys(s).length === SETTING_KEYS.length && SETTING_KEYS.every(k => Object.hasOwn(s, k)))) return bad(`the settings are exactly ${SETTING_KEYS.join(", ")}`);
  for (const k of ["amp", "wait", "kp", "kd", "beta", "tiltDeg"]) if (!within(s[k], LIMITS[k])) return bad(`${k} is from ${LIMITS[k][0]} to ${LIMITS[k][1]}`);
  for (const k of ["periods", "estimatorN", "seed"]) if (!(Number.isInteger(s[k]) && within(s[k], LIMITS[k]))) return bad(`${k} is a whole number from ${LIMITS[k][0]} to ${LIMITS[k][1]}`);
  if (s.window !== "rect" && s.window !== "hann") return bad('window is "rect" or "hann"');
  if (s.delay !== 0 && s.delay !== 1) return bad("delay is 0 or 1 sample");
  for (const k of SWITCHES) if (typeof s[k] !== "boolean") return bad(`${k} is true or false`);
  return { ok: true, settings: Object.fromEntries(SETTING_KEYS.map(k => [k, s[k]])), error: null };
}
function settingsOf(given) {
  const c = checkSettings({ ...DEFAULT_SETTINGS, ...given });
  if (!c.ok) throw new Error(c.error);
  return c.settings;
}
function checkFrequency(f) { if (!within(f, LIMITS.f)) throw new Error(`m6-measure: the frequency is from ${LIMITS.f[0]} to ${LIMITS.f[1]} Hz`); }

export function filteredPd({ kp, kd, beta }) {
  let vf = 0;
  return (ref, a0, a1) => { vf += beta * (a1 - vf); return kp * (ref - a0) - kd * vf; };
}

const size = H => Math.hypot(H.re, H.im);
const wrap = d => ((d + 180) % 360 + 360) % 360 - 180;

// Y/U at sn.f over the window opened at sample `from`: { Y, U, H }, H null without a signal to divide
function response(y, ua, from, sn, s) {
  const Y = correlate(y, from, sn.N, sn.f, 1 / FS, s.window), U = correlate(ua, from, sn.N, sn.f, 1 / FS, s.window), d = U.re * U.re + U.im * U.im;
  return { Y, U, H: size(Y) > MIN_PHASOR && size(U) > MIN_PHASOR ? { re: (Y.re * U.re + Y.im * U.im) / d, im: (Y.im * U.re - Y.re * U.im) / d } : null };
}

// The loop run for n samples with the reference's amplitude amp: the reading and the servo's command, and what they met from sample skip on (a stop: at any time)
function simulate(n, sn, skip, s, params, amp) {
  const T = 1 / FS, control = filteredPd(s);
  const plant = ballBeam({ params, estimatorN: s.estimatorN, seed: s.seed, tilt: s.tiltDeg * RAD, switches: Object.fromEntries(SWITCHES.map(k => [k, s[k]])) });
  const y = new Float64Array(n), ua = new Float64Array(n);
  let pending = 0, stop = false, limited = false, peakX = 0, peakU = 0;
  for (let k = 0; k < n; k++) {
    const m = plant.sample(), u = control(amp * Math.sin(2 * Math.PI * sn.f * k * T), m.a0, m.a1), a = plant.advance(s.delay ? pending : u);
    if (a.hit !== null) stop = true;
    if (k >= skip) {
      if (a.rate || (s.saturation && Math.abs(a.ua) >= 1)) limited = true;
      peakX = Math.max(peakX, Math.abs(m.x)); peakU = Math.max(peakU, Math.abs(a.ua));
    }
    y[k] = m.a0; ua[k] = a.ua; pending = u;
  }
  return { y, ua, stop, limited, peakX, peakU };
}

// One run at the reference's amplitude amp: the response and the first reason against it (the checks that take another run are not here)
function runPoint(sn, skip, s, params, amp) {
  const { y, ua, stop, limited, peakX, peakU } = simulate(skip + sn.N, sn, skip, s, params, amp), { Y, U, H } = response(y, ua, skip, sn, s), xAmp = size(Y);
  const low = !H || ((s.quantizer || s.noise) && xAmp < LOW_STEPS * params.q);
  return { H, db: H && dbOf(H), deg: H && degOf(H), xAmp, uAmp: size(U), peakX, peakU, reason: stop ? "stop" : limited ? "saturation" : low ? "low" : null };
}

// How much the response still changes if the same window opens `later` samples after. In a run of its own, with the sensor and the servo's dead band ideal: in a
// closed loop the steps and the noise reach the ball, and what they move from one window to the other would pass for a transient
function driftOf(sn, skip, s, params, later) {
  const { y, ua } = simulate(skip + later + sn.N, sn, skip, { ...s, quantizer: false, noise: false, deadband: false }, params, s.amp);
  const [a, b] = [skip, skip + later].map(from => response(y, ua, from, sn, s).H);
  return a && b ? { ddb: dbOf(b) - dbOf(a), ddeg: wrap(degOf(b) - degOf(a)) } : { ddb: null, ddeg: null };
}
const beyond = ({ ddb, ddeg }, db, deg) => ddb === null || Math.abs(ddb) > db || Math.abs(ddeg) > deg;

function measurePoint(f, s, params, half, verdict) {
  checkFrequency(f);
  const sn = snap(f, 1 / FS, s.periods, s.window), skip = Math.ceil(s.wait * FS);
  const base = { fAsked: f, f: sn.f, amp: s.amp, periods: sn.periods, N: sn.N, skip };
  const early = s.kp === 0 || verdict.rho > 1 + RHO_ERROR ? "unstable" : !(verdict.stable && verdict.rho ** skip <= TRANSIENT) ? "transient" : null;
  if (early) return { ...base, H: null, db: null, deg: null, xAmp: null, uAmp: null, peakX: null, peakU: null, drift: null, accepted: false, reason: early, half: null };
  const full = runPoint(sn, skip, s, params, s.amp);
  let { reason } = full, drift = null, check = null;
  if (!reason) {
    drift = driftOf(sn, skip, s, params, Math.ceil(Math.log(10) / -Math.log(verdict.rho)));       // the slowest pole leaves a tenth of what there was
    if (beyond(drift, DRIFT_DB, DRIFT_DEG)) reason = "transient";
  }
  if (!reason && half) {
    const h = runPoint(sn, skip, s, params, s.amp / 2);
    check = { db: h.db, deg: h.deg, ddb: h.H && h.db - full.db, ddeg: h.H && wrap(h.deg - full.deg), reason: h.reason };
    reason = h.reason === "low" ? "low" : h.reason || beyond(check, HALF_DB, HALF_DEG) ? "half" : null;
  }
  return { ...base, ...full, drift, accepted: !reason, reason, half: check };
}

export function measure({ freqs, settings = {}, params, half = true }) {
  if (!Array.isArray(freqs) || freqs.length < 1 || freqs.length > MAX_POINTS) throw new Error(`m6-measure: from 1 to ${MAX_POINTS} frequencies`);
  const s = settingsOf(settings), p = paramsOf(params);
  const verdict = loopVerdict({ controller: pdController(s), delay: s.delay, params: p });
  return { points: freqs.map(q => (object(q) ? measurePoint(q.f, settingsOf({ ...s, amp: q.amp }), p, half, verdict) : measurePoint(q, s, p, half, verdict))) };
}

// The exact sampled plant (ZOH, servo and ball) that Y/U measures: it does not depend on the loop's settings, nor on the computation delay (U is what the servo
// got). settings is taken for the kits' common form, and checked.
export function modelCurve({ settings = {}, freqs, params }) {
  settingsOf(settings);
  const plant = sampledPlant({ params });
  return freqs.map(f => { checkFrequency(f); const H = evalSs(plant, f); return { f, db: dbOf(H), deg: degOf(H) }; });
}

export function summarize(r) {
  const num = v => (isNum(v) ? v : null);
  return { points: r.points.map(p => ({ f: p.fAsked, amp: p.amp, fUsed: p.f, uAmp: num(p.uAmp), db: num(p.db), deg: num(p.deg), xAmp: num(p.xAmp),
    accepted: p.accepted, reason: p.reason })) };
}
