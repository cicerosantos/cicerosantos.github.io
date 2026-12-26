// M6, "the ball and beam": the virtual kit's plant, with no page in it (tests/control_lab/test_m6_ball_beam.py runs it in node). A ball rolls on a beam that a
// hobby servo tilts; a distance sensor reads the ball's position. No physical kit was measured: each parameter below carries a label that says where its
// value comes from, and PLANT_VERSION changes when one does (notes/lab-controle/plano-fase-6.md, "Plantas").
//
// The model, with x the ball's position from the middle of the beam (m), α the beam's angle (rad) and β the base's tilt (rad, a constant):
//     x''  = (5/7)·g·sin(α + β)                      a solid ball that rolls without slipping on a flat track; positive α puts the x > 0 end DOWN
//     α'   = limit(dz(αmax·sat(u) − α, δ)/τ, ±R)     the servo's closed loop, seen at the beam; dz(e, δ) = 0 for |e| ≤ δ, else e − δ·sgn(e)
//     |x| ≤ xMax                                      stops with no rebound: the ball loses its speed there and rests while the beam pushes it on
// The input u is the servo's normalized command (the firmware's pwmWrite, in [-1, 1]); u > 0 takes the ball to x > 0. Left out: the centrifugal term x·α'²,
// the rolling friction, slipping, the beam's inertia, and the sensor's delay.
//
// The switches: "saturation" (sat, and the speed limit R), "quantizer" (the sensor's step), "deadband" (δ) and "noise" (the sensor's). With "saturation" off the
// servo has no end to its travel nor to its speed, which no servo does: it is there to compare with the linear model. The stops are always on.
//
// Integration. u is held over each sample period (ZOH), so the servo has a closed form (a ramp while its speed is limited, then an exponential) and the ball is a
// quadrature in time, by Simpson's rule in SUBSTEPS parts per stretch. The period is cut where the ramp ends and where the slope α + β changes sign, so the
// acceleration keeps its sign inside a part: the ball's speed changes sign once at most, and a touch of the stop is found by bisection even when the
// ball comes and goes inside one part. A ball that gets to the stop just as a part ends touches it there. (With "saturation" off and |α + β| beyond 180° the slope has other zeros, which are not cut.)
//
// The sensors, sampled at the period's start, before the controller runs:
//     A0 = q·round((x + noise)/q)            the position, m
//     A1 = (A0_k − A0_{k−N})/(N·Ts)          the velocity the firmware estimates, m/s, over a window of N samples; before the run the ball was still
//
//   PLANT_VERSION, FS, PARAMS (each { value, unit, label, note }), DEFAULTS (the plain numbers), SWITCHES, DEFAULT_SWITCHES, MAX_ESTIMATOR, SUBSTEPS
//   paramsOf(given) → the checked numbers;  derived(params) → { accel, gain, rateError }
//   advance({ x, v, alpha }, u, h, { params, switches, tilt, steps }) → { x, v, alpha, hit, rate }     one stretch of h seconds with u held
//   ballBeam({ params, switches, estimatorN, seed, x0, tilt }) → { reset, sample, advance, state, ... }
//   linearize(params) → { A, B, C, D };  sampledPlant({ params, delay }) → the exact ZOH plant (core/ss.js discreteTf);
//   continuousResponse(f, params), sampledResponse(f, { params, delay }) → { re, im };  dbOf, degOf (degrees in (−360, 0]: the plant starts at −180)
//   pdController, cascadeController (the examples' laws, in z);  loopVerdict (margins and closed-loop poles);  phaseBudget (what makes the phase margin)
//   lastCrossing(loop, from) → the highest 0 dB crossing of a loop f → { re, im } above from, Hz, or null
//
// Numeric domain of loopVerdict and phaseBudget: the gains of the page's knobs (kp to 20, kd to 10, beta from 0.05, windows to 50), of a loop that is not on the
// edge of stability. Both take the law as polynomials in z, whose coefficients add kp to a multiple of kd:
//   - both refine the crossing by bisection: for a PD with kp = 0, kd = 0 or kp ≥ 1e-10·kd, fc is within 5e-5 (relative) and the margin within 0.002° of the loop
//     calculated with the two terms apart. gainUp, gainDown and Ms are read from the sweep. When kp is less than 1e-10 times kd, rounding the polynomial's
//     coefficients can lose part or all of the proportional term: kp = 1e-32 with kd = 1e-16 gives 90°, and the loop has 63.9°; kp = 5e-23 with kd = 1e-12 keeps some
//   - the crossing is looked for in a sweep of PER_DECADE frequencies per decade, 0.58 % from one to the next. A loop may have several, and the highest is the one given;
//     two crossings closer than that, between two frequencies of the sweep, can be missed: fc is then the next one below, or null. The review's cascade has two at 0.23 %
//     (kx = 2.5249, kv = 9.8689, a window of 50), which the sweep tells apart by where its frequencies happen to be
//   - a crossing under 1e-150 Hz is not looked for: fc and the budget are null, as in a loop that has none (kp = 1e-300 with kd = 0)
//   - `stable` tells the side of the circle only where |rho − 1| > RHO_ERROR. Closer than that it is up to the rounding: kp = 5.25e-14, kd = 0.01, beta = 0.05 decays,
//     with rho = 1 − 1.05e-13, and has stable false. Who has to decide there compares rho with 1 ± RHO_ERROR, as m6-measure.js does
import { rng } from "./core/rng.js";
import { zohExact, discreteTf, evalSs, toStateSpace } from "./core/ss.js";
import { zResponse, product, loopMargins } from "./core/margins.js";
import { polymul, polyadd } from "./core/poly.js";
import { frequencies } from "../assets/pcl/loop.js";

export const PLANT_VERSION = 1;
export const FS = 50;                    // Hz: the servo's frame, and what the distance sensor gives. Fixed in this module
export const SUBSTEPS = 8;               // with 4, a ball that hits a stop while the beam already pulls it back misses the 1e-4 mm the tests ask for
export const MAX_ESTIMATOR = 50;
export const RAD = Math.PI / 180;

// Labels: "source" is a published constant; "derived", a computation written in the note; "project", a choice of this virtual kit; "third-party", computed from
// a figure that a third party gives for the part (a dealer or a test, not the maker's sheet); "estimated", a plausible value that nobody measured.
export const PARAMS = Object.freeze({
  g: Object.freeze({ value: 9.80665, unit: "m/s²", label: "source", note: "standard gravity" }),
  rolling: Object.freeze({ value: 5 / 7, unit: "", label: "derived", note: "1/(1 + J/(m·r²)) with J = (2/5)·m·r²: a solid ball on a flat track or a U channel; a V track or two rails give less" }),
  xMax: Object.freeze({ value: 0.25, unit: "m", label: "project", note: "the stops: a beam of 0.5 m" }),
  alphaMax: Object.freeze({ value: 15 * RAD, unit: "rad", label: "project", note: "the beam's travel, ±15°, at u = ±1 (the servo turns ±45° over a ratio of 3)" }),
  rate: Object.freeze({ value: 200 * RAD, unit: "rad/s", label: "third-party", note: "the beam's largest speed: 600°/s of the servo with no load, over the ratio of 3" }),
  tau: Object.freeze({ value: 0.050, unit: "s", label: "estimated", note: "the servo's closed loop as a first order; 30 to 120 ms are plausible" }),
  deadband: Object.freeze({ value: 0.3 * RAD, unit: "rad", label: "third-party", note: "half-width at the beam: 10 µs of the pulse are 1.8° of the servo, half of it, over the ratio of 3" }),
  q: Object.freeze({ value: 0.001, unit: "m", label: "estimated", note: "the distance sensor's step" }),
  noise: Object.freeze({ value: 0.0005, unit: "m", label: "estimated", note: "the distance sensor's noise, rms, one draw per sample" }),
});
export const DEFAULTS = Object.freeze(Object.fromEntries(Object.entries(PARAMS).map(([k, p]) => [k, p.value])));
export const SWITCHES = Object.freeze(["saturation", "quantizer", "deadband", "noise"]);
export const DEFAULT_SWITCHES = Object.freeze({ saturation: true, quantizer: true, deadband: false, noise: false });

const isNum = v => typeof v === "number" && Number.isFinite(v);

// The parameters given over the defaults: positive finite numbers (deadband and noise may be 0), and no name the plant does not have
export function paramsOf(given = {}) {
  for (const k of Object.keys(given)) if (!Object.hasOwn(DEFAULTS, k)) throw new Error(`m6-plant: there is no parameter ${k}`);
  const p = { ...DEFAULTS, ...given };
  for (const k of Object.keys(DEFAULTS)) {
    const zeroOk = k === "deadband" || k === "noise";
    if (!(isNum(p[k]) && (zeroOk ? p[k] >= 0 : p[k] > 0))) throw new Error(`m6-plant: ${k} must be a ${zeroOk ? "finite number ≥ 0" : "positive finite number"}`);
  }
  return p;
}
function switchesOf(given = {}) {
  for (const k of Object.keys(given)) if (!SWITCHES.includes(k)) throw new Error(`m6-plant: the switches are ${SWITCHES.join(", ")}`);
  const sw = { ...DEFAULT_SWITCHES, ...given };
  for (const k of SWITCHES) if (typeof sw[k] !== "boolean") throw new Error(`m6-plant: the switch ${k} is true or false`);
  return sw;
}

// The derived constants
export function derived(given) {
  const p = paramsOf(given);
  return {
    accel: p.rolling * p.g,                  // m/s² per rad of the beam, small angle: 7.005
    gain: p.rolling * p.g * p.alphaMax,      // m/s² per unit of u: 1.834
    rateError: p.rate * p.tau,               // rad: the speed limit acts while the servo is farther than this from its target (10°)
  };
}

// The servo over h seconds with the target c held: { at(t), ramp (s of limited speed), zero(level) (the instant α passes a level, or null) }
function servo(alpha, c, { tau, rate }, band) {
  const e = c - alpha, way = Math.abs(e) <= band ? 0 : e - Math.sign(e) * band, s = Math.sign(way);
  const linear = rate * tau, ramp = Math.abs(way) > linear ? (Math.abs(way) - linear) / rate : 0;
  const end = alpha + way, rest = ramp > 0 ? linear : Math.abs(way);
  return {
    ramp, at: t => (t < ramp ? alpha + s * rate * t : end - s * rest * Math.exp(-(t - ramp) / tau)),
    zero(level) {
      if (s === 0) return null;
      const t = s * (level - alpha) / rate;
      if (t > 0 && t < ramp) return t;
      const left = s * (end - level) / rest;                // what is left of the exponential at that level, of 1
      return left > 0 && left < 1 ? ramp - tau * Math.log(left) : null;
    },
  };
}

const TOUCH = 1e-12;                     // m: a position this little beyond a stop is the rounding of a ball that sits on it
// The instant in [lo, hi] where test(t) turns true (false at lo, true at hi)
function bisect(test, lo, hi) {
  for (let i = 0; i < 52; i++) { const m = (lo + hi) / 2; if (test(m)) hi = m; else lo = m; }
  return hi;
}

// One stretch of h seconds with the command u held. hit: the instant of the first contact with a stop (0 when the ball starts on it and stays), null without one;
// rate: whether the servo's speed was at its limit.
export function advance({ x, v, alpha }, u, h, { params, switches, tilt = 0, steps = SUBSTEPS } = {}) {
  const p = paramsOf(params), sw = switchesOf(switches);
  return step(x, v, alpha, u, h, p, sw, tilt, steps);
}
function step(x, v, alpha, u, h, p, sw, tilt, steps) {
  const c = p.alphaMax * (sw.saturation ? Math.min(1, Math.max(-1, u)) : u);
  const sv = servo(alpha, c, sw.saturation ? p : { tau: p.tau, rate: Infinity }, sw.deadband ? p.deadband : 0);
  const accel = p.rolling * p.g, acc = t => accel * Math.sin(sv.at(t) + tilt);
  const level = sv.zero(-tilt);
  const cuts = [0, h];
  for (const t of [sv.ramp, level]) if (t !== null && t > 0 && t < h) cuts.push(t);
  cuts.sort((a, b) => a - b);
  let hit = null;
  // the ball after d seconds from t with no stop in the way (Simpson's rule for v = v0 + ∫a and x = x0 + v0·d + ∫(d − s)·a)
  const free = (t, d) => {
    const a0 = acc(t), am = acc(t + d / 2), a1 = acc(t + d);
    return { x: x + v * d + d * d / 6 * (a0 + 2 * am), v: v + d / 6 * (a0 + 4 * am + a1) };
  };
  for (let i = 0; i + 1 < cuts.length; i++) {
    const part = (cuts[i + 1] - cuts[i]) / steps;
    for (let j = 0; j < steps; j++) {
      let t = cuts[i] + j * part, left = part;
      for (let guard = 0; guard < 20 && left > 0; guard++) {           // two rounds at most while |α + β| < 180°
        const side = Math.sign(x);
        if (v === 0 && Math.abs(x) === p.xMax && acc(t + left / 2) * side >= 0) { hit ??= t; break; }      // it rests on the stop: the slope keeps its sign up to the next cut
        const end = free(t, left);
        // the farthest point on the way: at the end, or where the ball turns
        const turn = v * end.v < 0 ? bisect(d => free(t, d).v * v <= 0, 0, left) : left;
        const beyond = d => Math.abs(free(t, d).x) > p.xMax + TOUCH;
        const touch = beyond(turn) ? bisect(beyond, 0, turn) : beyond(left) ? bisect(beyond, turn, left) : null;
        if (touch === null) {
          x = Math.min(p.xMax, Math.max(-p.xMax, end.x)); v = end.v;
          // on the stop as the part ends, still going out: that is the contact, which after the last part of a run nothing else would see
          if (Math.abs(x) >= p.xMax - TOUCH && x * v > 0) { x = Math.sign(x) * p.xMax; v = 0; hit ??= t + left; }
          break;
        }
        x = Math.sign(free(t, touch).x) * p.xMax; v = 0;
        t += touch; left -= touch; hit ??= t;
      }
    }
  }
  return { x, v, alpha: sv.at(h), hit, rate: sv.ramp > 0 };
}

// The plant. options: { params (over DEFAULTS), switches (over DEFAULT_SWITCHES), estimatorN (1..MAX_ESTIMATOR), seed, x0 (m, the ball at rest there, the beam at
// α = 0), tilt (rad, the base's) }.
//   reset({ seed }) back to the start
//   sample() → { a0, a1, x, v, alpha }     the sensors at this sample (call once per period, before advance)
//   advance(u) → { ua, hit, rate }         one period with the command u held; ua: what the servo gets, after the clamp
export function ballBeam({ params, switches, estimatorN = 1, seed = 1, x0 = 0, tilt = 0 } = {}) {
  const p = paramsOf(params), sw = switchesOf(switches), N = estimatorN, Ts = 1 / FS;
  if (!(Number.isInteger(N) && N >= 1 && N <= MAX_ESTIMATOR)) throw new Error(`m6-plant: estimatorN is a whole number from 1 to ${MAX_ESTIMATOR}`);
  if (!(isNum(x0) && Math.abs(x0) <= p.xMax)) throw new Error("m6-plant: x0 is a position between the stops");
  if (!isNum(tilt)) throw new Error("m6-plant: tilt is a finite number");
  let state, noise, history;
  const read = x => { const y = x + (sw.noise ? noise.gauss(p.noise) : 0); return sw.quantizer ? p.q * Math.round(y / p.q) : y; };
  const plant = {
    params: p, switches: Object.freeze({ ...sw }), N, Ts,
    reset({ seed: s = seed } = {}) { state = { x: x0, v: 0, alpha: 0 }; noise = rng(s); history = null; },
    sample() {
      const a0 = read(state.x);
      if (history) { history.shift(); history.push(a0); } else history = new Array(N + 1).fill(a0);
      return { a0, a1: (history[N] - history[0]) / (N * Ts), ...state };
    },
    advance(u) {
      if (typeof u !== "number") throw new TypeError("m6-plant: the command is a number");
      const { x, v, alpha, hit, rate } = step(state.x, state.v, state.alpha, u, Ts, p, sw, tilt, SUBSTEPS);
      state = { x, v, alpha };
      return { ua: sw.saturation ? Math.min(1, Math.max(-1, u)) : u, hit, rate };
    },
    state: () => ({ ...state }),
  };
  plant.reset();
  return plant;
}

// ---- the linear model: x/u = gain/(s²(τs + 1)), away from the stops, for small angles. The base's tilt is an offset of u, −β/αmax, and does not change it ----

export function linearize(given) {
  const p = paramsOf(given);
  return { A: [[0, 1, 0], [0, 0, p.rolling * p.g], [0, 0, -1 / p.tau]], B: [0, 0, p.alphaMax / p.tau], C: [1, 0, 0], D: 0 };
}
export const sampledPlant = ({ params, delay = 0 } = {}) => discreteTf(zohExact(linearize(params), 1 / FS), 1 / FS, delay);

export const dbOf = H => 20 * Math.log10(Math.hypot(H.re, H.im));
export const degOf = H => { const a = Math.atan2(H.im, H.re) / RAD; return a > 0 ? a - 360 : a; };

function checkFrequency(f, top) { if (!(isNum(f) && f > 0 && f < top)) throw new Error(`m6-plant: the frequency is in (0, ${top}) Hz`); }
// G(jω) of u → x, and what a correlation of samples measures: the exact ZOH of it, with z^−delay
export function continuousResponse(f, given) {
  checkFrequency(f, Infinity);
  const w = 2 * Math.PI * f, lag = w * paramsOf(given).tau, k = -derived(given).gain / (w * w * (1 + lag * lag));
  return { re: k, im: -k * lag };
}
export function sampledResponse(f, { params, delay = 0 } = {}) {
  checkFrequency(f, FS / 2);
  return evalSs(sampledPlant({ params, delay }), f);
}

// ---- the examples' laws in z, seen from A0 to the command with the reference at 0 (u = −C(z)·A0): { num, den }, highest power first ----

// The filtered velocity from A0: beta/(1 − (1 − beta)z⁻¹) · (1 − z⁻ᴺ)/(N·Ts)
function velocityZ(beta, N) {
  const num = new Array(N + 1).fill(0);
  num[0] = beta * FS / N; num[N] = -beta * FS / N;
  const den = new Array(N + 1).fill(0);
  den[0] = 1; if (beta !== 1) den[1] = -(1 - beta);
  return { num, den };
}
const scaled = (p, k) => p.map(v => k * v);
const checkBeta = b => { if (!(isNum(b) && b > 0 && b <= 1)) throw new Error("m6-plant: beta is in (0, 1]"); };
// u = kp·(ref − A0) − kd·vf, vf the filtered A1 (beta = 1: no filter)
export function pdController({ kp, kd, beta = 1, estimatorN = 1 }) {
  checkBeta(beta);
  const { num, den } = velocityZ(beta, estimatorN);
  return { num: polyadd(scaled(den, kp), scaled(num, kd)), den };
}
// e = kx·(ref − A0) − vf, u = kv·e + ki·Σ(Ts·e), the sum updated after u is formed
export function cascadeController({ kx, kv, ki, beta = 1, estimatorN = 1 }) {
  checkBeta(beta);
  const { num, den } = velocityZ(beta, estimatorN), outer = polyadd(scaled(den, kx), num);
  return ki === 0 ? { num: scaled(outer, kv), den } : { num: polymul(outer, [kv, ki / FS - kv]), den: polymul(den, [1, -1]) };
}

// The largest |pole| of the closed loop of a law { num, den } and a discrete plant (discreteTf's). The window of N samples makes the law of order N, up to 50:
// the roots of such a polynomial in z − 1 (core/margins.js, made for short laws) are lost to rounding from N = 22 on. Here the loop is a matrix A, of the plant's
// states, the delay's and the law's, and ρ = lim ‖A^m‖^(1/m), by repeated squaring with the norm taken out each time. At m = 2^SQUARINGS a pole that sits at
// z = 1 comes out within 4e-14 of it. Two poles at the same place lose more to the rounding: 1.5e-7 at 0.97, under 1e-12 in the slow loops next to z = 1. RHO_ERROR
// is above all of these: a ρ within it of 1 does not tell a loop that decays from one that grows (by a factor e in 5 hours or more).
export const RHO_ERROR = 1e-6;
const SQUARINGS = 50;
function closedRho({ num, den }, { ss: { Phi, Gamma, C }, delay }) {
  const law = toStateSpace({ num, den }), n = Phi.length, at = n + delay, size = at + law.A.length;
  const zeros = () => Array.from({ length: size }, () => new Float64Array(size));
  let A = zeros(), log = 0;
  // the command of a sample, v = −(law.C·xc + law.D·y); the plant gets it at once, or through the delay's states
  const v = new Float64Array(size);
  C.forEach((c, j) => { v[j] = -law.D * c; });
  law.C.forEach((c, j) => { v[at + j] = -c; });
  Phi.forEach((row, i) => {
    A[i].set(row);
    if (delay) A[i][at - 1] = Gamma[i]; else v.forEach((c, j) => { A[i][j] += Gamma[i] * c; });
  });
  for (let i = 0; i < delay; i++) { if (i === 0) A[n].set(v); else A[n + i][n + i - 1] = 1; }
  law.A.forEach((row, i) => { C.forEach((c, j) => { A[at + i][j] = law.B[i] * c; }); A[at + i].set(row, at); });
  for (let k = 0; ; k++) {
    const norm = Math.max(...A.map(row => row.reduce((t, x) => t + Math.abs(x), 0)));       // NaN if any is
    if (norm === 0) return 0;
    log += Math.log(norm) / 2 ** k;
    if (!Number.isFinite(log)) throw new Error("m6-plant: the poles of the closed loop could not be computed");       // an error, never a verdict on the loop
    if (k === SQUARINGS) return Math.exp(log);
    const next = zeros();
    for (let i = 0; i < size; i++) for (let l = 0; l < size; l++) {
      const q = A[i][l] / norm, row = A[l];
      if (q !== 0) for (let j = 0; j < size; j++) next[i][j] += q * (row[j] / norm);
    }
    A = next;
  }
}

// A law { num, den } at e^{j2πf·Ts}, from its polynomials in z as they are: core/margins.js would shift them to z − 1, which is what loses the long ones
const lawResponse = ({ num, den }) => f => {
  const c = Math.cos(2 * Math.PI * f / FS), s = Math.sin(2 * Math.PI * f / FS);
  const value = poly => { let re = 0, im = 0; for (const a of poly) [re, im] = [re * c - im * s + a, re * s + im * c]; return [re, im]; };
  const [a, b] = value(num), [p, q] = value(den), d = p * p + q * q;
  return { re: (a * p + b * q) / d, im: (b * p - a * q) / d };
};

// The sweep for the crossing goes up to SWEEP_TO and starts at 0.01 Hz, or lower for a loop so slow that it is already under 0 dB there: with the two
// integrators |L| → ∞ as f → 0, so the crossing is above any f where |L| ≥ 1. It goes with √kp in the slowest loops: down to 1e-150 Hz, near the smallest number
// whose square is still one, it is found for any kp from 1e-290 on. A loop with no gain is under 0 dB there too, and stays at 0.01.
const SWEEP_TO = 0.499 * FS, PER_DECADE = 400;
function sweepFrom(loop) {
  for (let f = 0.01; f > 1e-150; f /= 10) { const L = loop(f); if (Math.hypot(L.re, L.im) >= 1) return f; }
  return 0.01;
}

// Each frequency of the sweep is on one of two sides, |L| ≥ 1 or |L| < 1, and the crossing is between the last two neighbours that are not on the same one: the
// bisection goes between them with that same test. So |L| = 1 at a frequency of the sweep is no case apart: with |L| < 1 at the next one, the crossing is there or,
// when |L| goes over 1 again in between, after it.
// The convention for a loop that touches 0 dB and comes back follows from which side has the 1, and is not the same for the two: a touch from below (|L| = 1 there and
// under 1 on both sides) counts as a crossing, at the touch; a touch from above (over 1 on both sides) does not, and with nothing else there is no crossing (null). A touch
// from below between two frequencies of the sweep is not seen, as no pair of crossings there is. The interval is not worked out from loopMargins's interpolated
// crossing: with |L| = 1 at one of its ends that is the end of two intervals
export function lastCrossing(loop, from) {
  const freqs = frequencies({ from, to: SWEEP_TO }, PER_DECADE), over = f => { const L = loop(f); return Math.hypot(L.re, L.im) >= 1; };
  let at = freqs.length - 1;
  const last = over(freqs[at]);                            // the side of every frequency from `at` up
  while (at > 0 && over(freqs[at - 1]) === last) at--;
  return at === 0 ? null : bisect(f => over(f) === last, freqs[at - 1], freqs[at]);
}
// That crossing and the phase margin there (degrees, in (−180, 180]), or nulls without one
function crossingOf(loop, from) {
  const fc = lastCrossing(loop, from);
  if (fc === null) return { fc, pm: null };
  const L = loop(fc);
  return { fc, pm: Math.atan2(-L.im, -L.re) / RAD };
}

// The loop of a law and the linear plant, broken at the command. fc (Hz) and pm (degrees) are those of the highest 0 dB crossing (null without one); gainUp and
// gainDown (dB) are the changes of gain that reach the critical point, a margin only when `stable`; Ms = max |1/(1 + L)|; rho: the largest |pole| of the
// closed loop; growth = ln(rho)·FS, in 1/s: positive in an unstable loop, and minus the slowest decay in a stable one. stable: rho < 1 by more than ON_CIRCLE,
// the rounding of a pole that sits on the circle (kp = 0 leaves one at z = 1).
const ON_CIRCLE = 1e-13;
export function loopVerdict({ controller, delay = 1, params }) {
  const plant = sampledPlant({ params, delay }), loop = product(lawResponse(controller), zResponse(plant, 1 / FS)), rho = closedRho(controller, plant);
  const from = sweepFrom(loop), m = loopMargins(loop, { from, to: SWEEP_TO, perDecade: PER_DECADE, T: 1 / FS });
  const points = Math.ceil(4000 * Math.log(SWEEP_TO / from) / Math.log(SWEEP_TO / 0.01));
  let least = Infinity;
  for (let k = 0; k <= points; k++) { const L = loop(from * (SWEEP_TO / from) ** (k / points)); least = Math.min(least, Math.hypot(1 + L.re, L.im)); }
  return { ...crossingOf(loop, from), gainUp: m.gainUp, gainDown: m.gainDown, Ms: 1 / least, rho, stable: rho < 1 - ON_CIRCLE, growth: Math.log(rho) * FS };
}

// What makes the phase margin of the PD (degrees, at the highest 0 dB crossing fc of the exact sampled loop). The two integrators take all of the 180° there
// are, so the margin is what the controller gives minus what the rest takes:
//     lead         atan(ωkd/kp), the continuous PD's
//     estimate     what the difference over N samples and the filter take from it (negative)
//     controller   lead + estimate = arg C(e^{jωTs}), exact
//     servo        −atan(ωτ);  zoh  −ωTs/2, half a period;  delay  −ωTs per sample of computation
//     sum          controller + servo + zoh + delay
//     margin       180° + arg L(e^{jωTs}), exact;  residual = margin − sum: the ZOH of this plant is not exactly half a period of delay (the images of the
//                  sampling); 0.001° at a crossing of 2.4 Hz, and less below it
// null when the loop has no 0 dB crossing.
export function phaseBudget({ kp, kd, beta = 1, estimatorN = 1, delay = 1, params }) {
  const Ts = 1 / FS, c = lawResponse(pdController({ kp, kd, beta, estimatorN })), loop = product(c, zResponse(sampledPlant({ params, delay }), Ts));
  const { fc, pm: margin } = crossingOf(loop, sweepFrom(loop));
  if (fc === null) return null;
  const w = 2 * Math.PI * fc, arg = H => Math.atan2(H.im, H.re) / RAD;
  const lead = Math.atan2(w * kd, kp) / RAD, controller = arg(c(fc)), servoLag = -Math.atan(w * paramsOf(params).tau) / RAD;
  const zoh = -w * Ts / 2 / RAD, wait = delay === 0 ? 0 : -w * Ts * delay / RAD, sum = controller + servoLag + zoh + wait;
  return { fc, lead, estimate: controller - lead, controller, servo: servoLag, zoh, delay: wait, sum, margin, residual: margin - sum };
}
