// M5, "the aeropendulum": F2 in open loop, the frequency response of the arm around an angle. No page and no Lua here. The arm starts at rest at
// settings.theta0, held by the command u0 of m5-plant.js, and the command is u_k = u0 + uAmp·sin(2πf'·kT), held over each sample; after `wait` seconds for the
// arm's own transient (it decays with 2J/b = 1.56 s at any angle, so 11 s are seven times that) a whole number of periods is correlated (core/measure.js's
// snap and correlate; f' the snapped frequency). H = Y/U, U the command the plant applied and Y the angle the firmware reads (A0), against m5-plant.js's
// sampledResponse(f'), the exact sampled chain. The computation delay is outside: H starts at the command applied.
//
// The amplitude is asked as the arm's swing (amp, rad of angle, one for all or one per point), not as the command's. What limits this measurement is the
// swing: above some degrees sin θ and the thrust's square are not straight lines, and below some encoder steps there is nothing to read; while the command
// that gives 1° goes from 0.0009 at the resonance of 60° to more than 0.1 at 4 Hz. The command's amplitude is the swing over the linear model's gain, at most U_MAX. The
// model only sets the size of the excitation: H is the ratio of what was applied and what was read, so a wrong model gives another swing, not another H.
//
// A point is accepted, or refused with a reason (in this order):
//   "operating"   there is no small-signal gain to measure at theta0 = 0 (the thrust's slope is zero there), or the plant cannot hold theta0
//   "transient"   the wait is too short: more than TRANSIENT of the arm's start is left when the window opens (7.2 s, at any angle). Nothing is run
//   "deadzone"    with the dead zone on, the command enters it
//   "saturation"  with the limits on, the command reaches 0 or 1
//   "stop"        the arm touches a stop, at any time of the record
//   "low"         the angle's amplitude at f' is below LOW_COUNTS steps of the encoder (switch "quantizer" on), or nothing was applied or read
//   "transient"   again, and this is the check that counts: the same window opened later, when the transient is a tenth of what it was, gives another answer (by
//                 more than DRIFT_DB or DRIFT_DEG). What is left of the start is small against the start, not against a small answer, so the wait alone proves
//                 nothing; and an error that comes from the start scales with the amplitude, so "half" does not see it
//   "low"         again: the half run of the next check is below LOW_COUNTS. It cannot confirm the point, so with that check a point needs twice LOW_COUNTS
//   "half"        the same point with half the command gives another answer (by more than HALF_DB or HALF_DEG), or touches a stop: not linear at this swing
// The two later windows cost log(10)·1.56 s more of record. They are compared on the arm's true angle, not on the reading: in open loop the encoder's steps and
// noise do not reach the arm, and there would pass for a transient. "half" runs only when the point passed the others, and `half: false` skips it.
//
// The limits of "half": an error that grows with the square of the swing (sin θ and w² bent) is 4/3 of the difference between the two runs, and what the encoder's
// steps do to the half run adds to it. In the linear case the accepted points are within 0.2 dB and 2° of the model.
//
// "Accepted" means that a point passed these checks, not that its error was measured. What they cannot see: an error of the encoder's steps that is about the
// same at both amplitudes. At 3.33 Hz every period has exactly 15 samples, always at the same phases, and the steps of a small swing do not average out: with
// "quantizer" on, 1° at 48° is accepted 0.22 dB off, and 1° at 76.5°, 0.23 dB off (0.005 and 0.016 dB without the steps; 0.02 and 0.01 dB at 3.1 Hz, with
// them). test_m5_aeropendulum.py keeps both, under 0.3 dB: the worst known, not a bound.
//
//   MAX_POINTS, DEFAULT_SETTINGS, SETTING_KEYS, LIMITS, REASONS, TRANSIENT, DRIFT_DB, DRIFT_DEG, LOW_COUNTS, HALF_DB, HALF_DEG, U_MAX
//   checkSettings(settings) → { ok, settings, error }
//   measurePoint({ f, settings, params, half }) → { fAsked, f, periods, N, skip, amp, uAmp, H, db, deg, swing, counts, meanAngle, drift: { ddb, ddeg } | null,
//                 accepted, reason, half: { db, deg, ddb, ddeg, reason } | null }   (the numbers are those of the first window)
//   measure({ freqs, settings, params, half }) → { points }      (freqs: numbers in Hz, or { f, amp }; settings over DEFAULT_SETTINGS)
//   modelCurve({ settings, freqs, params }) → [{ f, db, deg }]   the linear model's sampled response; summarize(result) → { points: [flat objects] }
import { snap, correlate, MAX_EXTRA } from "./core/measure.js";
import { aeropendulum, paramsOf, derived, equilibrium, linearize, sampledResponse, dbOf, degOf, RAD, FS, SWITCHES, DEFAULT_SWITCHES } from "./m5-plant.js";

export const LOW_COUNTS = 5;          // steps of the encoder: a swing (amplitude at f) below this is "low", as in M3
export const HALF_DB = 0.12;          // dB and degrees: the point at half the command must agree within these
export const HALF_DEG = 1.2;
export const TRANSIENT = 0.01;        // of the start, left when the window opens, as in M6
export const DRIFT_DB = 0.05;         // dB and degrees: the later window must agree within these
export const DRIFT_DEG = 0.5;
export const U_MAX = 0.1;             // the largest amplitude of the command
export const MAX_POINTS = 30;
const MIN_U = 1e-9, MIN_Y = 1e-9;     // phasors below these are nothing applied and nothing read
export const REASONS = Object.freeze(["operating", "transient", "deadzone", "saturation", "stop", "low", "half"]);
export const SETTING_KEYS = Object.freeze(["theta0", "amp", "periods", "wait", "window", "seed", ...SWITCHES]);
export const DEFAULT_SETTINGS = Object.freeze({ theta0: 15 * RAD, amp: 1 * RAD, periods: 5, wait: 11, window: "hann", seed: 1, ...DEFAULT_SWITCHES });
export const LIMITS = Object.freeze({
  theta0: Object.freeze([0, 85 * RAD]),              // rad, as m5-sim.js
  amp: Object.freeze([0.05 * RAD, 20 * RAD]),        // rad of the arm's swing
  periods: Object.freeze([2, 20]),
  wait: Object.freeze([0, 30]),                       // s
  seed: Object.freeze([0, 4294967295]),
  samples: 30000,                                     // the longest record of one point (the wait and the window): 10 minutes of arm
});

const ANGLE_SLACK = 1e-9;             // rad, as m5-sim.js
const isNum = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi], slack = 0) => isNum(v) && v >= lo - slack && v <= hi + slack;

export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m5-measure: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!(Object.keys(s).length === SETTING_KEYS.length && SETTING_KEYS.every(k => Object.hasOwn(s, k)))) return bad(`the settings are exactly ${SETTING_KEYS.join(", ")}`);
  if (!within(s.theta0, LIMITS.theta0, ANGLE_SLACK)) return bad("theta0 is an angle from 0 to 85° (in rad)");
  if (!within(s.amp, LIMITS.amp, ANGLE_SLACK)) return bad("amp is the arm's swing, from 0.05° to 20° (in rad)");
  if (!within(s.wait, LIMITS.wait)) return bad(`wait is from ${LIMITS.wait[0]} to ${LIMITS.wait[1]} s`);
  if (!(Number.isInteger(s.periods) && within(s.periods, LIMITS.periods))) return bad(`periods is a whole number from ${LIMITS.periods[0]} to ${LIMITS.periods[1]}`);
  if (s.window !== "rect" && s.window !== "hann") return bad('window is "rect" or "hann"');
  if (!(Number.isInteger(s.seed) && within(s.seed, LIMITS.seed))) return bad("seed is a whole number from 0 to 2^32 − 1");
  for (const k of SWITCHES) if (typeof s[k] !== "boolean") return bad(`${k} is true or false`);
  const settings = Object.fromEntries(SETTING_KEYS.map(k => [k, s[k]]));
  settings.theta0 = Math.max(0, settings.theta0);
  return { ok: true, settings, error: null };
}
const clean = settings => { const c = checkSettings({ ...DEFAULT_SETTINGS, ...settings }); if (!c.ok) throw new Error(c.error); return c.settings; };
const switchesOf = s => Object.fromEntries(SWITCHES.map(k => [k, s[k]]));

const wrap = d => ((d + 180) % 360 + 360) % 360 - 180;
function ratio(a, b) {
  const m = b.re * b.re + b.im * b.im;
  const H = { re: (a.re * b.re + a.im * b.im) / m, im: (a.im * b.re - a.re * b.im) / m };
  return isNum(H.re) && isNum(H.im) && (H.re !== 0 || H.im !== 0) ? { H, db: dbOf(H), deg: degOf(H) } : { H: null, db: null, deg: null };
}
const NOTHING = { H: null, db: null, deg: null };

// The slowest decay of the linear model at theta0, 1/s: the arm's (b/2J while it oscillates, at any angle) or the rotor's
function slowest(s, p) {
  const { A } = linearize(s.theta0, { params: p, switches: switchesOf(s) }), half = -A[1][1] / 2, root = half * half + A[1][0];
  return Math.min(root > 0 ? half - Math.sqrt(root) : half, 1 / p.tau);
}
const differs = (a, b, db, deg) => !a.H || !b.H || Math.abs(b.db - a.db) > db || Math.abs(wrap(b.deg - a.deg)) > deg;

// One record at the command amplitude uAmp: the phasors and the checks (no half here), and with `later` samples more the same window opened that much later
function record(sn, skip, s, p, uAmp, later = 0) {
  const T = 1 / FS, n = skip + sn.N, plant = aeropendulum({ params: p, switches: switchesOf(s), theta0: s.theta0, seed: s.seed });
  const y = new Float64Array(n), u = new Float64Array(n + later), angle = new Float64Array(n + later);
  let dead = false, limited = false, touched = false, sum = 0;
  for (let k = 0; k < n + later; k++) {
    const m = plant.sample(), command = plant.u0 + uAmp * Math.sin(2 * Math.PI * sn.f * k * T), a = plant.advance(command);
    u[k] = a.ua; angle[k] = m.theta;
    if (s.deadzone && command <= p.ud) dead = true;
    if (s.saturation && (command <= 0 || command >= 1)) limited = true;
    if (a.touched) touched = true;
    if (k < n) y[k] = m.a0;
    if (k >= skip && k < n) sum += m.a0;
  }
  const Y = correlate(y, skip, sn.N, sn.f, T, s.window), U = correlate(u, skip, sn.N, sn.f, T, s.window);
  const swing = Math.hypot(Y.re, Y.im), applied = Math.hypot(U.re, U.im), counts = swing / derived(p).quantum;
  const nothing = !(applied >= MIN_U && swing >= MIN_Y);
  const reason = dead ? "deadzone" : limited ? "saturation" : touched ? "stop" : nothing || (s.quantizer && !(counts >= LOW_COUNTS)) ? "low" : null;
  let drift = null, drifts = false;
  if (later && !reason) {
    const at = from => ratio(correlate(angle, from, sn.N, sn.f, T, s.window), correlate(u, from, sn.N, sn.f, T, s.window)), a = at(skip), b = at(skip + later);
    drift = a.H && b.H ? { ddb: b.db - a.db, ddeg: wrap(b.deg - a.deg) } : { ddb: null, ddeg: null };
    drifts = differs(a, b, DRIFT_DB, DRIFT_DEG);
  }
  return { ...(nothing ? NOTHING : ratio(Y, U)), swing, counts, meanAngle: sum / sn.N, drift, reason: reason ?? (drifts ? "transient" : null) };
}

// One point at f Hz, from rest at theta0
export function measurePoint({ f, settings = {}, params, half = true }) {
  const s = clean(settings), p = paramsOf(params), T = 1 / FS, switches = switchesOf(s);
  if (!(isNum(f) && f > 0 && f < FS / 2)) throw new Error(`m5-measure: the frequency is in (0, ${FS / 2}) Hz`);
  // near FS/2 the image at FS − f is so close that telling it apart takes a long record. Where snap would find none (its own conditions: the periods needed, or the
  // ones asked, against the most it tries) it is not called, for it would refuse in its own words. Anywhere else the record it gives decides, by its whole number of
  // samples. The most it tries is under the periods asked only for a frequency so low (1e-22 Hz) that the rounding of the record's length takes some away
  const skip = Math.ceil(s.wait * FS), basic = Math.ceil(s.periods / (f * T)), needed = Math.ceil((s.window === "hann" ? 2 : 1) / (1 / T / f - 2));
  const most = Math.floor((basic + MAX_EXTRA) * f * T), sn = needed > most || s.periods > most ? null : snap(f, T, s.periods, s.window);
  if (!sn || skip + sn.N > LIMITS.samples) {
    // up to FS/4 the image asks for no period more than one: the record is long for the periods alone (snap may take more of them than asked, to come nearer to f)
    if (f <= FS / 4) throw new Error(`m5-measure: ${f} Hz needs ${skip + (sn ? sn.N : basic)} samples, more than ${LIMITS.samples}: fewer periods, or a higher frequency`);
    throw new Error(`m5-measure: ${f} Hz is too close to ${FS / 2} Hz, half the sampling rate: a window that measures it does not fit in the ${LIMITS.samples} samples a point may take. Use a lower frequency`);
  }
  const at = { fAsked: f, f: sn.f, periods: sn.periods, N: sn.N, skip, amp: s.amp };
  const start = equilibrium(s.theta0, { params: p, switches }), decay = slowest(s, p);
  const early = start.rotor === 0 || (s.saturation && start.u >= 1) ? "operating" : !(Math.exp(-decay * skip * T) <= TRANSIENT) ? "transient" : null;
  if (early) return { ...at, uAmp: 0, ...NOTHING, swing: 0, counts: 0, meanAngle: null, drift: null, accepted: false, reason: early, half: null };
  const G = sampledResponse(sn.f, { theta0: s.theta0, params: p, switches }), uAmp = Math.min(U_MAX, s.amp / Math.hypot(G.re, G.im));
  const r = record(sn, skip, s, p, uAmp, Math.ceil(Math.log(10) / decay * FS));
  let reason = r.reason ?? (r.H === null ? "low" : null), check = null;
  if (!reason && half) {
    const h = record(sn, skip, s, p, uAmp / 2);
    check = { db: h.db, deg: h.deg, ddb: h.H ? h.db - r.db : null, ddeg: h.H ? wrap(h.deg - r.deg) : null, reason: h.reason };
    reason = h.reason === "low" ? "low" : h.reason || differs(r, h, HALF_DB, HALF_DEG) ? "half" : null;
  }
  return { ...at, uAmp, H: r.H, db: r.db, deg: r.deg, swing: r.swing, counts: r.counts, meanAngle: r.meanAngle, drift: r.drift, accepted: reason === null, reason, half: check };
}

// The points of a list (at most MAX_POINTS), each from rest: a frequency in Hz (at settings.amp), or { f, amp } with its own swing
export function measure({ freqs, settings = {}, params, half = true }) {
  if (!Array.isArray(freqs) || freqs.length < 1 || freqs.length > MAX_POINTS) throw new Error(`m5-measure: from 1 to ${MAX_POINTS} frequencies`);
  return { points: freqs.map(x => measurePoint({ f: object(x) ? x.f : x, settings: object(x) && x.amp !== undefined ? { ...settings, amp: x.amp } : settings, params, half })) };
}

// The linear model at theta0, sampled as the points are (deg in (−180, 180], as theirs; db and deg null at theta0 = 0, where the gain is zero)
export function modelCurve({ settings = {}, freqs, params }) {
  const s = clean(settings), p = paramsOf(params), switches = switchesOf(s);
  if (!Array.isArray(freqs)) throw new Error("m5-measure: the curve needs a list of frequencies");
  const none = equilibrium(s.theta0, { params: p, switches }).rotor === 0;
  return freqs.map(x => {
    const f = object(x) ? x.f : x, H = sampledResponse(f, { theta0: s.theta0, params: p, switches });
    return none ? { f, db: null, deg: null } : { f, db: dbOf(H), deg: degOf(H) };
  });
}

// What the file keeps of each point: flat, finite numbers or null. f is the one asked (measured again it gives the same record), fUsed the snapped one.
export function summarize(result) {
  const num = v => (isNum(v) ? v : null);
  return { points: result.points.map(p => ({ f: p.fAsked, amp: p.amp, fUsed: p.f, uAmp: num(p.uAmp), db: num(p.db), deg: num(p.deg), swing: num(p.swing),
    counts: num(p.counts), accepted: p.accepted === true, reason: p.reason ?? null })) };
}
