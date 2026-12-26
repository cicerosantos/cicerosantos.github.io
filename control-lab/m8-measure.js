// M8, "the planar drone": F2 in closed loop, on the seesaw only: the frequency response from the differential command to the angle, measured while a PD holds the arm, which on its
// own would go to a stop. No page and no Lua here: the loop is the page's own (the instrument), with its gains in the settings, and core/measure.js correlates the samples. The
// vehicle has no defect and no load: the weight's moment and a weak rotor belong to the runs in time. There is no noise, and so no seed; the encoder's steps are a switch.
//
// The run: v_k = amp·sin(2πf'·kT) − kp·A0 − kd·A1, u1 = u0 + v and u2 = u0 − v, one sample of delay, `wait` seconds for the transient, then a whole number of periods (snap: f'
// the snapped frequency). The sine goes into the command, in its units: it is the same as a reference of amp/kp. The plant is H = Θ/V at f', the phasors of the angle read (A0)
// and of (ua1 − ua2)/2, the commands the rotors got; it is compared with modelCurve, the exact sampled plant at this u0. T1 − T2 is 4·Fmax·w0·w for speeds w0 ± w, exact, so the
// plant is linear in v as long as no rotor stops and none gets to its limit.
//
// A point is accepted, or refused with a reason (the first of these that holds):
//   "unstable"    this PD does not hold the arm: kp = 0, or a pole of the linear loop outside the unit circle (m8-plant.js, attitudeVerdict). Nothing is run
//   "transient"   the wait is too short: the loop's slowest pole leaves more than TRANSIENT of the start when the window opens. Nothing is run
//   "stop"        the arm touched a stop, in the wait or in the window
//   "saturation"  in the window a command was at 1
//   "deadzone"    in the window a command was in the ESC's dead zone, or at zero or below: that rotor was stopping, and T1 − T2 is no longer linear in v
//   "transient"   again: the error that what is left of the start makes is over ERROR
//   "low"         that error and the one of the encoder's steps are over ERROR together, or the angle read never moves: too little movement for the steps, in this window
// The numbers of a refused point are given when there are any. The kits' common `half`, a run at half the amplitude, is not looked at: with the limits out of the way the plant
// is linear in v, and the encoder's steps, the only thing left that could change the answer with the amplitude, have their error worked out here.
//
// The two errors, as parts of |H|, come from a second run of the same loop with the encoder's steps off, never from modelCurve. That run has to pass the same checks:
//   transient     how much its H changes when the window opens later, when the slowest pole has left LATER of what there was
//   sensor        how far the measured H is from that run's, over the same window. The steps act in two ways, and both are in it: in the reading, and in the arm's own motion, for
//                 through the loop they keep a poorly damped arm in a movement that is not periodic in the window
// So their sum estimates the distance from the point to the plant's answer. It is no strict bound: something of the start is left in the later window too (up to about 5 % of it). ERROR, 1.5 %, is 0.13 dB or 0.86°; the measurement
// is meant to be within 0.2 dB and 2°.
//
//   MAX_POINTS, DEFAULT_SETTINGS, SETTING_KEYS, LIMITS, REASONS, TRANSIENT, LATER, ERROR, SUGGESTED_POINTS
//   checkSettings(settings) → { ok, settings, error }
//   measure({ freqs, settings, params }) → { points }      (freqs: numbers, in Hz, or { f, amp }, amp in units of the command)
//     point: { fAsked, f, amp, periods, N, skip, H, db, deg, thAmp, uAmp, peakTheta, peakU, accepted, reason, error: { transient, sensor } }
//            (thAmp and peakTheta in rad; uAmp of (ua1 − ua2)/2, peakU of the larger command; error: null where not worked out)
//   modelCurve({ settings, freqs, params }) → [{ f, db, deg }];   summarize(result) → { points: [flat objects] }
import { snap, correlate } from "./core/measure.js";
import { vehicle, paramsOf, gainOf, sampledPlant, attitudeVerdict, dbOf, degOf, FS } from "./m8-plant.js";
import { evalSs } from "./core/ss.js";

export const TRANSIENT = 0.01;        // of the start, left when the window opens
export const LATER = 0.01;            // of what the slowest pole had there, left when the window opens again
export const ERROR = 0.015;           // of |H|: the most that the two errors may add up to
export const MAX_POINTS = 30;
const RHO_ERROR = 1e-6;               // a pole this near the circle is not told to be outside
export const REASONS = Object.freeze(["unstable", "transient", "stop", "saturation", "deadzone", "low"]);
const SWITCHES = Object.freeze(["deadzone", "saturation", "quantizer"]);
export const SETTING_KEYS = Object.freeze(["amp", "u0", "kp", "kd", "periods", "wait", "window", ...SWITCHES]);
// Gains that hold the arm at every u0 of LIMITS with room to spare, and are no answer to the first session
export const DEFAULT_SETTINGS = Object.freeze({ amp: 0.1, u0: 0.5, kp: 0.06, kd: 0.025, periods: 10, wait: 5, window: "hann", deadzone: true, saturation: true, quantizer: true });
export const LIMITS = Object.freeze({
  f: Object.freeze([0.1, 10]),         // Hz
  amp: Object.freeze([0.001, 0.3]),    // of the command
  u0: Object.freeze([0.1, 0.9]),       // above the dead zone
  kp: Object.freeze([0, 0.5]),         // 1/rad and s/rad, as the knobs of the example "seesaw-pd"
  kd: Object.freeze([0, 0.1]),
  periods: Object.freeze([2, 50]),
  wait: Object.freeze([0, 30]),        // s
});
// Accepted from u0 = 0.4 to 0.75 with the other defaults
export const SUGGESTED_POINTS = Object.freeze([[0.5, 0.03], [0.7, 0.04], [1, 0.05], [1.5, 0.08], [2, 0.12], [3, 0.15], [4, 0.2]].map(([f, amp]) => Object.freeze({ f, amp })));

const isNum = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi]) => isNum(v) && v >= lo && v <= hi;

export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m8-measure: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!(Object.keys(s).length === SETTING_KEYS.length && SETTING_KEYS.every(k => Object.hasOwn(s, k)))) return bad(`the settings are exactly ${SETTING_KEYS.join(", ")}`);
  for (const k of ["amp", "u0", "kp", "kd", "wait"]) if (!within(s[k], LIMITS[k])) return bad(`${k} is from ${LIMITS[k][0]} to ${LIMITS[k][1]}`);
  if (!(Number.isInteger(s.periods) && within(s.periods, LIMITS.periods))) return bad(`periods is a whole number from ${LIMITS.periods[0]} to ${LIMITS.periods[1]}`);
  if (s.window !== "rect" && s.window !== "hann") return bad('window is "rect" or "hann"');
  for (const k of SWITCHES) if (typeof s[k] !== "boolean") return bad(`${k} is true or false`);
  return { ok: true, settings: Object.fromEntries(SETTING_KEYS.map(k => [k, s[k]])), error: null };
}
function settingsOf(given) {
  const c = checkSettings({ ...DEFAULT_SETTINGS, ...given });
  if (!c.ok) throw new Error(c.error);
  return c.settings;
}
function checkFrequency(f) { if (!within(f, LIMITS.f)) throw new Error(`m8-measure: the frequency is from ${LIMITS.f[0]} to ${LIMITS.f[1]} Hz`); }

const switchesOf = s => ({ ...Object.fromEntries(SWITCHES.map(k => [k, s[k]])), noise: false });
const size = H => Math.hypot(H.re, H.im);
const apart = (H, G) => Math.hypot(G.re - H.re, G.im - H.im);

// Θ/V at sn.f over the window opened at sample `from`: { Y, V, H }, H null when the angle read does not move
function response({ y, v }, from, sn, window) {
  const Y = correlate(y, from, sn.N, sn.f, 1 / FS, window), V = correlate(v, from, sn.N, sn.f, 1 / FS, window), d = V.re * V.re + V.im * V.im;
  return { Y, V, H: size(Y) > 0 ? { re: (Y.re * V.re + Y.im * V.im) / d, im: (Y.im * V.re - Y.re * V.im) / d } : null };
}

// The loop run for n samples: the angle read and the differential command the rotors got, what they got to from sample skip on, and the first reason against the run there (a
// stop: at any time). The rotors start stopped
function simulate(n, sn, skip, s, params) {
  const plant = vehicle({ stage: "seesaw", params, switches: switchesOf(s) }), idle = s.deadzone ? params.ud : 0, y = new Float64Array(n), v = new Float64Array(n);
  let pending = [s.u0, s.u0], stop = false, limited = false, stopped = false, peakTheta = 0, peakU = 0;
  for (let k = 0; k < n; k++) {
    const { samples: [a0, a1], theta } = plant.sample(), w = s.amp * Math.sin(2 * Math.PI * sn.f * k / FS) - s.kp * a0 - s.kd * a1, { ua, hit } = plant.advance(pending);
    if (hit !== null) stop = true;
    if (k >= skip) {
      if (s.saturation && Math.max(...ua) >= 1) limited = true;
      if (Math.min(...ua) <= idle) stopped = true;
      peakTheta = Math.max(peakTheta, Math.abs(theta)); peakU = Math.max(peakU, ...ua);
    }
    y[k] = a0; v[k] = (ua[0] - ua[1]) / 2; pending = [s.u0 + w, s.u0 - w];
  }
  return { y, v, peakTheta, peakU, reason: stop ? "stop" : limited ? "saturation" : stopped ? "deadzone" : null };
}

function measurePoint(f, s, params, verdict) {
  checkFrequency(f);
  const sn = snap(f, 1 / FS, s.periods, s.window), skip = Math.ceil(s.wait * FS), error = { transient: null, sensor: null };
  const base = { fAsked: f, f: sn.f, amp: s.amp, periods: sn.periods, N: sn.N, skip };
  const early = !verdict || verdict.rho > 1 + RHO_ERROR ? "unstable" : !(verdict.rho ** skip <= TRANSIENT) ? "transient" : null;
  if (early) return { ...base, H: null, db: null, deg: null, thAmp: null, uAmp: null, peakTheta: null, peakU: null, accepted: false, reason: early, error };
  const run = simulate(skip + sn.N, sn, skip, s, params), { Y, V, H } = response(run, skip, sn, s.window);
  let { reason } = run;
  if (!reason) {
    const later = skip + Math.ceil(Math.log(LATER) / Math.log(verdict.rho)), smooth = simulate(later + sn.N, sn, skip, { ...s, quantizer: false }, params);
    reason = smooth.reason;
    if (!reason) {
      const [same, far] = [skip, later].map(from => response(smooth, from, sn, s.window).H);
      error.transient = apart(same, far) / size(far);
      if (H) error.sensor = apart(H, same) / size(far);
      reason = !(error.transient <= ERROR) ? "transient" : !(H && error.transient + error.sensor <= ERROR) ? "low" : null;
    }
  }
  return { ...base, H, db: H && dbOf(H), deg: H && degOf(H), thAmp: size(Y), uAmp: size(V), peakTheta: run.peakTheta, peakU: run.peakU, accepted: !reason, reason, error };
}

const poweredGain = (s, params) => {
  const gain = gainOf(s.u0, { params, switches: switchesOf(s) });
  if (!(gain > 0)) throw new Error("m8-measure: at this u0 the rotors do not turn");       // only with a ud of its own: LIMITS.u0 starts above the module's
  return gain;
};

export function measure({ freqs, settings = {}, params }) {
  if (!Array.isArray(freqs) || freqs.length < 1 || freqs.length > MAX_POINTS) throw new Error(`m8-measure: from 1 to ${MAX_POINTS} frequencies`);
  const s = settingsOf(settings), p = paramsOf(params), gain = poweredGain(s, p);
  const verdict = s.kp === 0 ? null : attitudeVerdict({ kp: s.kp, kd: s.kd, gain, friction: true, params: p });      // kp = 0 leaves a pole at z = 1
  return { points: freqs.map(q => (object(q) ? measurePoint(q.f, settingsOf({ ...s, amp: q.amp }), p, verdict) : measurePoint(q, s, p, verdict))) };
}

// The exact sampled plant (ZOH, rotors and arm) that Θ/V measures, at the settings' u0 and with its dead zone or without it. The loop's gains and its delay are not in it: V is
// what the rotors got
export function modelCurve({ settings = {}, freqs, params }) {
  const s = settingsOf(settings), p = paramsOf(params);
  poweredGain(s, p);
  const plant = sampledPlant({ u0: s.u0, params: p, switches: switchesOf(s) });
  return freqs.map(f => { checkFrequency(f); const H = evalSs(plant, f); return { f, db: dbOf(H), deg: degOf(H) }; });
}

export function summarize(r) {
  const num = v => (isNum(v) ? v : null);
  return { points: r.points.map(p => ({ f: p.fAsked, amp: p.amp, fUsed: p.f, uAmp: num(p.uAmp), db: num(p.db), deg: num(p.deg), thAmp: num(p.thAmp), accepted: p.accepted, reason: p.reason })) };
}
