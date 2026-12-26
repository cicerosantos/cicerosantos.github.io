// M3, "the DC motor": F2 in closed loop, the frequency response of the motor measured with a velocity loop holding it at an operating point, as a
// network analyzer does on a running machine. No page and no Lua here: the loop is the page's own PI on A1 (the instrument, as the analyzer's sine is the
// analyzer's), and the samples are correlated by core/measure.js's snap and correlate (read only: core/ is not changed).
//
// The run: ref_k = ω0 + amp·sin(2πf'·kT) into the PI (clamp anti-windup, the duty in [-1, 1]), one sample of computation delay (settings.delay) as in the
// simulator, `wait` seconds for the transient (the start from rest included), then a whole number of periods (snap: f' the snapped frequency). The plant
// is H = Y/U at f', U the duty the plant applied (ua) and Y:
//     "a1"     what the firmware estimates (A1), the default: compared with m3-plant.js sampledResponse(f', channel "a1"), the exact sampled chain
//              ZOH → motor → encoder → difference over N samples (not G(jω): the sampling adds ≈ ωT/2 of lag and the window its own)
//     "omega"  the true velocity at the samples (the plot's "clean" curve), against sampledResponse(f', channel "omega") = Kd(1 − a)/(z − a)
// The noise that reaches U through the PI is uncorrelated with the reference's sine, so Y/U tends to the plant's (core/measure.js's header).
// With the friction on, a point is linear only while the shaft never stops: there the friction is a constant voltage −vDead·sgn(ω0), an offset the PI's
// integrator holds, and the small-signal plant is the linear one.
//
// A point is accepted, or refused with a reason (in this order):
//   "operating"   the operating point cannot be held: ω0 = 0 with the friction on (the shaft would stick), or |ω0| + amp beyond the no-load speed
//   "deadzone"    with the friction on, ω reaches 0 (or crosses it, or the shaft sticks) somewhere after the wait: the friction is not an offset there
//   "saturation"  with the clamp on, the duty sits on ±1 somewhere after the wait: the loop's response is not the linear one
//   "low"         with the encoder on, the angle's amplitude at f' is below LOW_COUNTS counts: the encoder's steps would dominate
//   "half"        the same point at half the amplitude gives another answer (by more than HALF_DB or HALF_DEG), or sticks or saturates: the measurement is not
//                 linear at this amplitude (the check runs only when the point passed the others; `half: false` skips it; a half run below LOW_COUNTS is
//                 still compared, and the encoder's steps show there as a difference)
//
//   DEFAULT_SETTINGS, SETTING_KEYS, LIMITS, LOW_COUNTS, HALF_DB, HALF_DEG, REASONS, MAX_POINTS
//   checkSettings(settings) → { ok, settings, error }
//   piController({ kp, ki, Ts }) → (ref, a0, a1) → u      the page's PI on A1, clamp anti-windup
//   measurePoint({ f, settings, params, half }) → { fAsked, f, periods, N, skip, H, db, deg, clean: { db, deg }, model: { db, deg }, modelClean, continuous,
//                                                  accepted, reason, peakU, minOmega, maxOmega, thetaCounts, yAmp, half: { db, deg, ddb, ddeg, reason } | null }
//   measureMotor({ freqs, settings, params, half }) → { points }   (freqs: numbers, or { f, amp })
import { snap, correlate } from "./core/measure.js";
import { motorPlant, paramsOf, derived, sampledResponse, velocityResponse, dbOf, degOf, SWITCHES, MAX_ESTIMATOR } from "./m3-plant.js";

export const LOW_COUNTS = 5;          // counts of the encoder at f: the angle's amplitude below this is "low" (the analyzer's 5 steps of the ADC)
export const HALF_DB = 0.5;           // dB and degrees: the half-amplitude point must agree within these
export const HALF_DEG = 3;
export const MAX_POINTS = 30;
const MIN_U = 1e-7;                   // minimum duty phasor magnitude to divide by U (rejects zero/tiny excitation such as kp = ki = 0)
const MIN_Y = 1e-6;                   // minimum output phasor magnitude (rejects estimator window zeros such as f = fs/N)
export const REASONS = Object.freeze(["operating", "deadzone", "saturation", "low", "half"]);
export const SETTING_KEYS = Object.freeze(["fs", "omega0", "amp", "periods", "wait", "window", "kp", "ki", "delay", "estimatorN", "seed", ...SWITCHES]);
// Defaults: 8 rad/s (45 % of the no-load speed, well outside the dead zone) and ±2 rad/s, the PI of the velocity examples (m3-sim.js EXAMPLES)
export const DEFAULT_SETTINGS = Object.freeze({ fs: 200, omega0: 8, amp: 2, periods: 10, wait: 0.5, window: "hann", kp: 0.043, ki: 2.15, delay: 1,
  estimatorN: 1, seed: 1, deadzone: true, saturation: true, encoder: true, noise: false });
export const LIMITS = Object.freeze({
  fs: Object.freeze([100, 1000]),       // Hz, as m3-sim.js
  omega0: Object.freeze([-17, 17]),     // rad/s: inside the no-load speed (17.8)
  amp: Object.freeze([0.01, 10]),       // rad/s of the reference
  periods: Object.freeze([2, 50]),
  wait: Object.freeze([0.1, 5]),        // s
  kp: Object.freeze([0, 1]),
  ki: Object.freeze([0, 100]),          // 1/s
  seed: Object.freeze([0, 4294967295]),
  samples: 400000,                       // the longest record of one point (the wait and the window)
});

const isNum = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi]) => isNum(v) && v >= lo && v <= hi;

export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m3-measure: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!(Object.keys(s).length === SETTING_KEYS.length && SETTING_KEYS.every(k => Object.hasOwn(s, k)))) return bad(`the settings are exactly ${SETTING_KEYS.join(", ")}`);
  for (const k of ["fs", "omega0", "amp", "wait", "kp", "ki"]) if (!within(s[k], LIMITS[k])) return bad(`${k} is from ${LIMITS[k][0]} to ${LIMITS[k][1]}`);
  if (!(Number.isInteger(s.periods) && within(s.periods, LIMITS.periods))) return bad(`periods is a whole number from ${LIMITS.periods[0]} to ${LIMITS.periods[1]}`);
  if (s.window !== "rect" && s.window !== "hann") return bad('window is "rect" or "hann"');
  if (s.delay !== 0 && s.delay !== 1) return bad("delay is 0 or 1 sample");
  if (!(Number.isInteger(s.estimatorN) && s.estimatorN >= 1 && s.estimatorN <= MAX_ESTIMATOR)) return bad(`estimatorN is a whole number from 1 to ${MAX_ESTIMATOR}`);
  if (!(Number.isInteger(s.seed) && within(s.seed, LIMITS.seed))) return bad("seed is a whole number from 0 to 2^32 − 1");
  for (const k of SWITCHES) if (typeof s[k] !== "boolean") return bad(`${k} is true or false`);
  return { ok: true, settings: Object.fromEntries(SETTING_KEYS.map(k => [k, s[k]])), error: null };
}

// The page's PI on A1, with the clamp anti-windup of m3-sim.js's "velocity-pi-aw" (the same sums, in JS).
// clamp = false disables the internal [-1, 1] clamp so saturation = false is purely linear.
export function piController({ kp, ki, Ts, clamp = true, onClamp = null }) {
  let integ = 0;
  return (ref, a0, a1) => {
    const e = ref - a1;
    let u = kp * e + integ;
    if (clamp) {
      if (u > 1) { u = 1; onClamp?.(); if (e < 0) integ += ki * Ts * e; }
      else if (u < -1) { u = -1; onClamp?.(); if (e > 0) integ += ki * Ts * e; }
      else integ += ki * Ts * e;
    } else {
      integ += ki * Ts * e;
    }
    return u;
  };
}

function point(H) {
  if (!H || !isNum(H.re) || !isNum(H.im) || (H.re === 0 && H.im === 0)) return { H: null, db: null, deg: null };
  const db = dbOf(H), deg = degOf(H);
  return isNum(db) && isNum(deg) ? { H, db, deg } : { H: null, db: null, deg: null };
}
const wrap = d => ((d + 180) % 360 + 360) % 360 - 180;

// Small 4×4 linear solver with partial pivoting (for detrended sinusoidal fit of θ)
function solve4(A, b) {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < 4; col++) {
    let piv = col;
    for (let r = col + 1; r < 4; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (!(Math.abs(M[piv][col]) > 1e-18)) return null;
    if (piv !== col) [M[col], M[piv]] = [M[piv], M[col]];
    const diag = M[col][col];
    for (let r = col + 1; r < 4; r++) {
      const factor = M[r][col] / diag;
      for (let c = col; c < 5; c++) M[r][c] -= factor * M[col][c];
    }
  }
  const x = [0, 0, 0, 0];
  for (let r = 3; r >= 0; r--) {
    let sum = M[r][4];
    for (let c = r + 1; c < 4; c++) sum -= M[r][c] * x[c];
    x[r] = sum / M[r][r];
    if (!Number.isFinite(x[r])) return null;
  }
  return x;
}

// Sinusoidal amplitude of θ over [skip, skip + N), jointly fitting a + b·u + c·cos(φ) + d·sin(φ) weighted by the chosen window
// so the linear ramp from ω0 never leaks into the encoder's count check (in either rect or hann).
function thetaAmplitude(a0, skip, N, f, T, window) {
  const G = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  const b = [0, 0, 0, 0];
  const denom = Math.max(N - 1, 1);
  for (let k = 0; k < N; k++) {
    const w = window === "hann" ? 0.5 - 0.5 * Math.cos(2 * Math.PI * k / N) : 1;
    const u = (2 * k - (N - 1)) / denom;
    const phi = 2 * Math.PI * f * k * T;
    const psi = [1, u, Math.cos(phi), Math.sin(phi)];
    const y = a0[skip + k];
    for (let i = 0; i < 4; i++) {
      const wi = w * psi[i];
      b[i] += wi * y;
      for (let j = i; j < 4; j++) G[i][j] += wi * psi[j];
    }
  }
  for (let i = 1; i < 4; i++) for (let j = 0; j < i; j++) G[i][j] = G[j][i];
  const coeff = solve4(G, b);
  return coeff ? Math.hypot(coeff[2], coeff[3]) : NaN;
}

const cdivSafe = (a, b) => {
  const m2 = b.re * b.re + b.im * b.im;
  if (!(isNum(m2) && m2 > 0)) return null;
  const re = (a.re * b.re + a.im * b.im) / m2, im = (a.im * b.re - a.re * b.im) / m2;
  return isNum(re) && isNum(im) ? { re, im } : null;
};

// One run at amplitude amp: the phasors and the checks (no half here)
function runPoint(f, s, p, amp) {
  const T = 1 / s.fs, d = derived(p);
  const sn = snap(f, T, s.periods, s.window);
  const skip = Math.max(Math.ceil(s.wait / T), 10 * s.estimatorN * s.estimatorN), n = skip + sn.N;
  if (n > LIMITS.samples) throw new Error(`m3-measure: ${f} Hz needs ${n} samples, more than ${LIMITS.samples}: fewer periods, or a higher frequency`);
  const plant = motorPlant({ params: p, fs: s.fs, estimatorN: s.estimatorN, seed: s.seed,
    switches: { deadzone: s.deadzone, saturation: s.saturation, encoder: s.encoder, noise: s.noise } });
  let inWindow = false, saturated = false;
  const ctrl = piController({ kp: s.kp, ki: s.ki, Ts: T, clamp: s.saturation, onClamp: () => { if (inWindow) saturated = true; } });
  const ref = new Float64Array(n), a0 = new Float64Array(n), a1 = new Float64Array(n), om = new Float64Array(n), ua = new Float64Array(n);
  let pending = 0, stuck = false, peakU = 0, minW = Infinity, maxW = -Infinity;
  const sgn = Math.sign(s.omega0);
  let crossed = false;
  for (let k = 0; k < n; k++) {
    inWindow = k >= skip;
    const r = s.omega0 + amp * Math.sin(2 * Math.PI * sn.f * k * T);
    const m = plant.sample();
    const u = ctrl(r, m.a0, m.a1);
    const applied = s.delay ? pending : u;
    pending = u;
    const a = plant.advance(applied, 0);
    ref[k] = r; a0[k] = m.a0; a1[k] = m.a1; om[k] = m.omega; ua[k] = a.ua;
    if (inWindow) {
      peakU = Math.max(peakU, Math.abs(a.ua));
      if (s.saturation && (Math.abs(applied) >= 1 - 1e-12 || Math.abs(a.ua) >= 1 - 1e-12)) saturated = true;
      minW = Math.min(minW, m.omega); maxW = Math.max(maxW, m.omega);
      if (a.stuck) stuck = true;
      if (sgn === 0 || sgn * m.omega <= 0) crossed = true;
    }
  }
  const U = correlate(ua, skip, sn.N, sn.f, T, s.window), Y = correlate(a1, skip, sn.N, sn.f, T, s.window);
  const W = correlate(om, skip, sn.N, sn.f, T, s.window);
  const uAmp = Math.hypot(U.re, U.im), yAmp = Math.hypot(Y.re, Y.im), wAmp = Math.hypot(W.re, W.im);
  const thetaCounts = thetaAmplitude(a0, skip, sn.N, sn.f, T, s.window) / d.qTheta;
  const estZero = s.estimatorN > 1 && Math.abs(Math.sin(Math.PI * sn.f * s.estimatorN / s.fs)) < 1e-3;
  const uOk = isNum(uAmp) && uAmp >= MIN_U, yOk = !estZero && isNum(yAmp) && yAmp >= MIN_Y, wOk = isNum(wAmp) && wAmp >= MIN_Y;
  const H = uOk && yOk ? cdivSafe(Y, U) : null;
  const Hc = uOk && wOk ? cdivSafe(W, U) : null;
  let reason = null;
  if (s.deadzone && (stuck || crossed)) reason = "deadzone";
  else if (s.saturation && (saturated || peakU >= 1 - 1e-12)) reason = "saturation";
  else if (!uOk || !yOk || (s.encoder && !(isNum(thetaCounts) && thetaCounts >= LOW_COUNTS))) reason = "low";
  return { sn, skip, n, H, Hc, peakU, minOmega: minW, maxOmega: maxW, thetaCounts, yAmp, reason };
}

// One point of F2 in closed loop at f Hz. settings: over DEFAULT_SETTINGS (checked); params: the plant's (m3-plant.js DEFAULTS by default).
export function measurePoint({ f, settings = {}, params, half = true }) {
  const c = checkSettings({ ...DEFAULT_SETTINGS, ...settings });
  if (!c.ok) throw new Error(c.error);
  const s = c.settings, p = paramsOf(params), T = 1 / s.fs;
  if (!(isNum(f) && f > 0 && f < s.fs / 2)) throw new Error("m3-measure: the frequency is in (0, fs/2)");
  const base = { fAsked: f };
  // the operating point first: the friction's stick at ω0 = 0, the reference beyond what 12 V gives
  const maxW = derived(p).maxSpeed;
  let refusal = null;
  if (s.deadzone && s.omega0 === 0) refusal = "operating";
  else if (Math.abs(s.omega0) + s.amp >= maxW) refusal = "operating";
  const r = runPoint(f, s, p, s.amp);
  const fUsed = r.sn.f;
  const at = { ...base, f: fUsed, periods: r.sn.periods, N: r.sn.N, skip: r.skip, T,
    ...point(r.H), clean: point(r.Hc),
    model: point(sampledResponse(fUsed, { params: p, fs: s.fs, channel: "a1", estimatorN: s.estimatorN })),
    modelClean: point(sampledResponse(fUsed, { params: p, fs: s.fs, channel: "omega" })),
    continuous: point(velocityResponse(fUsed, p)),
    peakU: r.peakU, minOmega: r.minOmega, maxOmega: r.maxOmega, thetaCounts: r.thetaCounts, yAmp: r.yAmp, half: null };
  let reason = refusal ?? r.reason;
  if (!reason && (!isNum(at.db) || !isNum(at.deg))) reason = "low";
  if (!reason && half) {
    const h = runPoint(f, s, p, s.amp / 2), hp = point(h.H);
    const ddb = isNum(hp.db) && isNum(at.db) ? hp.db - at.db : null;
    const ddeg = isNum(hp.deg) && isNum(at.deg) ? wrap(hp.deg - at.deg) : null;
    at.half = { db: hp.db, deg: hp.deg, ddb, ddeg, reason: h.reason };
    // a half run that is low is still compared (the encoder's steps are a nonlinearity this check exists to see); one that sticks, saturates or has non-finite H fails it
    if ((h.reason && h.reason !== "low") || !isNum(ddb) || !isNum(ddeg) || Math.abs(ddb) > HALF_DB || Math.abs(ddeg) > HALF_DEG) reason = "half";
  }
  return { ...at, accepted: reason === null, reason };
}

// The points of a list (at most MAX_POINTS), each measured from rest: a frequency in Hz (at settings.amp), or { f, amp } with its own amplitude (the
// analyzer's f@amp: the closed loop passes less of the reference at high frequency, and the angle's amplitude falls with it)
export function measureMotor({ freqs, settings = {}, params, half = true }) {
  if (!Array.isArray(freqs) || freqs.length < 1 || freqs.length > MAX_POINTS) throw new Error(`m3-measure: from 1 to ${MAX_POINTS} frequencies`);
  return { points: freqs.map(x => (object(x) ? { ...measurePoint({ f: x.f, settings: { ...settings, amp: x.amp }, params, half }), amp: x.amp }
    : { ...measurePoint({ f: x, settings, params, half }), amp: settings.amp ?? DEFAULT_SETTINGS.amp })) };
}
