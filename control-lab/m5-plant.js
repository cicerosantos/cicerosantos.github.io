// M5, "the aeropendulum": the virtual kit's plant, with no page in it (tests/control_lab/test_m5_aeropendulum.py runs it in node). An arm hangs from a pivot
// and carries a small motor with a propeller at its tip; an absolute magnetic encoder reads its angle. The plan and the origin of each number are in
// notes/lab-controle/plano-fase-6.md, "Plantas". PLANT_VERSION changes when a number or an equation does.
//
// Labels: "source" is a component's sheet, as quoted in notes/lab-controle/kits.md (out of Git); "project" is a choice of this virtual kit; "estimated" is a
// value no source gives, to be measured on the physical kit (F7). Nothing here was measured on hardware.
//
// The model. θ is the arm's angle from the downward vertical, rad, positive the way the propeller pushes; w is the rotor's speed over its speed at u = 1:
//     J·θ'' + b·θ' + mgd·sin θ = arm·Fmax·w·|w|              the thrust goes with the square of the rotor's speed
//     w' = (wss(u) − w)/τ                                    the motor, the ESC and the propeller as one lag on the speed
//     wss = 0 for v ≤ ud, (v − ud)/(1 − ud) above            v = u limited to [0, 1] (switch "saturation"); ud the ESC's dead zone (switch "deadzone"; off: wss = v)
//     thetaMin ≤ θ ≤ thetaMax                                stops with no rebound: the arm that reaches one loses its speed, and rests there while pushed into it
//     J = mMotor·arm² + mRod·arm²/3,  mgd = g·(mMotor·arm + mRod·arm/2),  ωn0 = √(mgd/J),  b = 2·ζ0·ωn0·J
// With "saturation" off the command has no limits and a negative one spins the propeller backwards (F = Fmax·w·|w|, the dead zone on both sides): an
// idealization, which the page says. Not modelled: dry friction at the pivot, the thrust lost to the arm's own speed, a rotor slower to stop than to start,
// vibration, the supply's sag.
//
// Around an angle θ0 held by a constant command u0 (equilibrium), the linear model is (linearize)
//     δθ/δu = K·ωn²/((s² + 2ζωn·s + ωn²)(τs + 1)),   ωn = ωn0·√(cos θ0),   ζ = ζ0/√(cos θ0),   K = 2·arm·Fmax·w0·(dwss/du)/(mgd·cos θ0)
// so the static gain K grows with θ0, by the thrust's slope (∝ √(sin θ0)) and by the gravity's (1/cos θ0). At θ0 = 0 it is zero.
//
// Integration: core/rk4.js on [θ, ω, w], STEPS sub-steps per sample period with u held. The instant a stop is reached is found by bisection inside the
// sub-step (also when the arm would touch it and turn back within the sub-step, from rest or not); the instant it is left comes from the rotor's exponential, in closed form.
//
// The sensors (what the firmware reads, sampled at the period's start, before the controller runs):
//     A0 = the angle: θ plus the noise (switch "noise": Gaussian, one draw per sample, core/rng.js), rounded to whole counts of 2π/2^bits (switch "quantizer")
//     A1 = the velocity the firmware estimates from A0: (A0_k − A0_{k−N})/(N·Ts); before the run the arm is still, at the first reading
//
//   PLANT_VERSION, FS (Hz, fixed), STEPS, RAD, G0, PARAMS (each { value, unit, label, note }), DEFAULTS (the plain numbers), SWITCHES, DEFAULT_SWITCHES
//   paramsOf(given), derived(params) → { J, mgd, wn0, b, reach, rho, quantum }
//   equilibrium(theta0, { params, switches }) → { thrust, rotor, u }        the command that holds θ0 at rest
//   linearize(theta0, { params, switches }) → { A, B, C, D, wn, zeta, K }   input δu, state [δθ, δω, δw], output δθ
//   sampledPlant(theta0, { params, switches, delay }) → core/ss.js's discrete plant; sampledResponse(f, { theta0, params, switches, delay }) → { re, im }
//   advanceArm([θ, ω, w], wss, h, constants, steps) → { x, touched };  aeropendulum(options) → { reset, sample, advance, kick, hold, state, u0, ... }
import { rk4Step } from "./core/rk4.js";
import { rng } from "./core/rng.js";
import { zohExact, discreteTf, evalSs } from "./core/ss.js";

export const PLANT_VERSION = 1;
export const FS = 50;                 // Hz: the ESC's frame; fixed in M5 and M6
export const STEPS = 20;              // RK4 sub-steps per sample period: with 10, one in 200 random runs against the stops was 2e-5° off
export const RAD = Math.PI / 180;     // rad per degree
export const G0 = 9.80665;            // m/s², the standard gravity
export const MAX_ESTIMATOR = 50;

const param = (value, unit, label, note) => Object.freeze({ value, unit, label, note });
// The parameters with their provenance. Only these feed the model; derived() makes the rest.
export const PARAMS = Object.freeze({
  arm: param(0.25, "m", "project", "pivot to the propeller's axis; kits.md: 0.2 to 0.3 m"),
  mMotor: param(0.034, "kg", "estimated", "motor, propeller and mount, at the tip; plausible: 20 to 50 g"),
  mRod: param(0.010, "kg", "estimated", "uniform rod as long as the arm; plausible: 5 to 20 g"),
  zeta0: param(0.10, "", "estimated", "damping ratio at θ = 0, pivot and air together; plausible: 0.03 to 0.15, to be measured by a free oscillation"),
  tau: param(0.050, "s", "estimated", "the rotor's lag; plausible: 30 to 150 ms"),
  Fmax: param(0.75, "N", "project", "thrust at u = 1 (76 gf), 1.96 times what 90° needs"),
  ud: param(0.08, "", "estimated", "the ESC's dead zone, as a fraction of the command; plausible: 0.04 to 0.15"),
  thetaMin: param(-15 * RAD, "rad", "project", "lower stop, −15°"),
  thetaMax: param(100 * RAD, "rad", "project", "upper stop, 100°"),
  bits: param(12, "bits", "source", "AS5600, 4096 counts per turn (0.088°)"),
  noiseSigma: param(0.043 * RAD, "rad", "source", "AS5600, 0.043° rms with the fast filter; vibration not included"),
});

// The plain numbers of PARAMS ({ arm: 0.25, ... }): the parameters as the functions take them
export const DEFAULTS = Object.freeze(Object.fromEntries(Object.entries(PARAMS).map(([k, p]) => [k, p.value])));
export const SWITCHES = Object.freeze(["deadzone", "saturation", "quantizer", "noise"]);
export const DEFAULT_SWITCHES = Object.freeze({ deadzone: true, saturation: true, quantizer: true, noise: false });

const isNum = v => typeof v === "number" && Number.isFinite(v);
const ZERO_OK = ["mRod", "zeta0", "ud", "noiseSigma"];

// The parameters given over the defaults, checked
export function paramsOf(given = {}) {
  for (const k of Object.keys(given)) if (!Object.hasOwn(DEFAULTS, k)) throw new Error(`m5-plant: ${k} is not a parameter`);
  const p = { ...DEFAULTS, ...given };
  for (const k of Object.keys(DEFAULTS)) {
    if (k === "thetaMin") continue;
    const zeroOk = ZERO_OK.includes(k);
    if (!(isNum(p[k]) && (zeroOk ? p[k] >= 0 : p[k] > 0))) throw new Error(`m5-plant: ${k} must be a ${zeroOk ? "finite number ≥ 0" : "positive finite number"}`);
  }
  if (!(p.ud < 1)) throw new Error("m5-plant: ud must be below 1");
  if (!(isNum(p.thetaMin) && p.thetaMin < 0 && p.thetaMin >= -Math.PI && p.thetaMax <= Math.PI)) throw new Error("m5-plant: the stops are −π ≤ thetaMin < 0 < thetaMax ≤ π");
  if (!(Number.isInteger(p.bits) && p.bits <= 24)) throw new Error("m5-plant: bits is a whole number from 1 to 24");
  return p;
}
function switchesOf(given = {}) {
  const sw = { ...DEFAULT_SWITCHES, ...given };
  if (Object.keys(sw).length !== SWITCHES.length) throw new Error(`m5-plant: the switches are ${SWITCHES.join(", ")}`);
  for (const k of SWITCHES) if (typeof sw[k] !== "boolean") throw new Error(`m5-plant: the switch ${k} is true or false`);
  return sw;
}

// The derived constants, each written as it is computed [derived]
export function derived(given) {
  const p = paramsOf(given);
  const J = p.mMotor * p.arm ** 2 + p.mRod * p.arm ** 2 / 3;          // kg·m²: a point mass and a uniform rod about its end
  const mgd = G0 * (p.mMotor * p.arm + p.mRod * p.arm / 2);           // N·m: the weight's torque at 90°
  const wn0 = Math.sqrt(mgd / J);                                     // rad/s: small oscillations about the vertical
  const reach = p.arm * p.Fmax;                                       // N·m: the thrust's torque at u = 1
  return { J, mgd, wn0, b: 2 * p.zeta0 * wn0 * J, reach, rho: mgd / reach, quantum: 2 * Math.PI / 2 ** p.bits };
}

// The rotor's speed whose thrust balances the weight at θ, and the speed a held command settles at
const balanceSpeed = (theta, rho) => { const s = rho * Math.sin(theta); return Math.sign(s) * Math.sqrt(Math.abs(s)); };
function targetSpeed(v, ud, deadzone) {
  if (!deadzone) return v;
  return Math.abs(v) <= ud ? 0 : (v - Math.sign(v) * ud) / (1 - ud);
}

// What holds the arm at rest at θ0: the thrust (N), the rotor's speed (over the one at u = 1) and the command u0. At θ0 = 0 the command is 0.
export function equilibrium(theta0, { params, switches } = {}) {
  const p = paramsOf(params), sw = switchesOf(switches), { rho, mgd } = derived(p);
  if (!(isNum(theta0) && theta0 >= 0 && theta0 < Math.PI / 2)) throw new Error("m5-plant: theta0 is an angle from 0 to below 90° (in rad)");
  const rotor = balanceSpeed(theta0, rho);
  return { thrust: mgd * Math.sin(theta0) / p.arm, rotor, u: rotor === 0 ? 0 : sw.deadzone ? p.ud + (1 - p.ud) * rotor : rotor };
}

// The linear model at θ0 in state space, input δu, state [δθ, δω, δw], with its ωn (rad/s), ζ and static gain K (rad per unit of command). Hanging, with u0 = 0
// inside the dead zone, a small command does not reach the rotor: the input's column is zero. With no dead zone and the limits on, only δu > 0 exists there.
export function linearize(theta0, { params, switches } = {}) {
  const p = paramsOf(params), sw = switchesOf(switches), { J, mgd, b, reach } = derived(p), { rotor } = equilibrium(theta0, { params: p, switches: sw });
  const spring = mgd * Math.cos(theta0), push = 2 * reach * rotor;    // N·m/rad; N·m per unit of rotor speed: d(w·|w|)/dw = 2|w|
  const slope = !sw.deadzone || p.ud === 0 ? 1 : rotor === 0 ? 0 : 1 / (1 - p.ud), wn = Math.sqrt(spring / J);
  return { A: [[0, 1, 0], [-spring / J, -b / J, push / J], [0, 0, -1 / p.tau]], B: [0, 0, slope / p.tau], C: [1, 0, 0], D: 0,
    wn, zeta: b / (2 * J * wn), K: push * slope / spring };
}

// The exact sampled plant (ZOH) at θ0, from the command to θ, with `delay` whole samples of computation; and its response at f Hz, in (0, FS/2)
export function sampledPlant(theta0, { params, switches, delay = 0 } = {}) {
  return discreteTf(zohExact(linearize(theta0, { params, switches }), 1 / FS), 1 / FS, delay);
}
export function sampledResponse(f, { theta0, params, switches, delay = 0 }) {
  if (!(isNum(f) && f > 0 && f < FS / 2)) throw new Error(`m5-plant: the frequency is in (0, ${FS / 2}) Hz`);
  return evalSs(sampledPlant(theta0, { params, switches, delay }), f);
}
export const dbOf = H => 20 * Math.log10(Math.hypot(H.re, H.im));
export const degOf = H => Math.atan2(H.im, H.re) / RAD;

// The instant in [lo, hi] where test(t) turns true (false at lo, true at hi)
function bisect(test, lo, hi) {
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (test(m)) hi = m; else lo = m; }
  return hi;
}

// h seconds with the rotor's target speed wss held: { x: [θ, ω, w], touched } (touched: the arm met a stop or rested on one).
// c: { J, b, mgd, reach, rho, tau, thetaMin, thetaMax }
export function advanceArm(x, wss, h, c, steps = STEPS) {
  const f = ([theta, omega, w], target) => [omega, (c.reach * w * Math.abs(w) - c.b * omega - c.mgd * Math.sin(theta)) / c.J, (target - w) / c.tau];
  const beyond = theta => (theta > c.thetaMax ? c.thetaMax : theta < c.thetaMin ? c.thetaMin : null);
  const dt = h / steps;
  let [theta, omega, w] = x, touched = false;
  for (let i = 0; i < steps; i++) {
    let left = dt;
    for (let guard = 0; left > 0; guard++) {
      if (guard > 20) throw new Error("m5-plant: the stops were not resolved within a sub-step");
      const side = theta === c.thetaMax ? 1 : theta === c.thetaMin ? -1 : 0;
      if (side * omega > 0) { omega = 0; touched = true; }                // on a stop, no speed into it
      if (side !== 0 && omega === 0) {
        // at rest on a stop: it stays while the rotor is on the pushing side of the speed that balances the weight there
        const ws = balanceSpeed(theta, c.rho), into = side * (w - ws), toward = side * (wss - ws);
        if (into > 0 || (into === 0 && toward >= 0)) {
          touched = true;
          const leaves = toward < 0 ? c.tau * Math.log((w - wss) / (ws - wss)) : Infinity;   // w(t) = wss + (w − wss)·e^{−t/τ} crosses ws
          if (!(leaves < left)) { w = wss + (w - wss) * Math.exp(-left / c.tau); break; }
          w = ws; left -= leaves;
          if (!(left > 0)) break;
        }
      }
      const from = [theta, omega, w], at = t => rk4Step(f, from, wss, t);
      const next = at(left);
      let end = left, lim = beyond(next[0]);
      // twice as far as it can go in what is left of the sub-step
      const far = 2 * left * (Math.abs(omega) + left * (c.reach * Math.max(w * w, wss * wss) + c.b * Math.abs(omega) + c.mgd) / c.J);
      if (lim !== null || beyond(theta + far) !== null || beyond(theta - far) !== null) {
        // near a stop it may touch it and be back before the end, also from rest. ω rises or falls between the instants where the acceleration changes sign, so
        // it crosses 0 once at most in each of those pieces: the farthest points of the way are there and at the pieces' ends
        const push = t => f(at(t), wss)[1], a0 = push(0), marks = a0 * push(left) < 0 ? [0, bisect(t => push(t) * a0 <= 0, 0, left), left] : [0, left];
        lim = null;
        for (let k = 0; k + 1 < marks.length && lim === null; k++) {
          const [p, q] = [marks[k], marks[k + 1]], before = at(p)[1];
          if (before * at(q)[1] < 0) { end = bisect(t => at(t)[1] * before <= 0, p, q); lim = beyond(at(end)[0]); }
          if (lim === null) { end = q; lim = beyond(at(end)[0]); }
        }
      }
      if (lim === null) {
        [theta, omega, w] = next;
        if ((theta === c.thetaMax && omega > 0) || (theta === c.thetaMin && omega < 0)) { omega = 0; touched = true; }     // it gets there with the end of the sub-step
        break;
      }
      const hit = bisect(t => beyond(at(t)[0]) === lim, 0, end);
      w = at(hit)[2]; theta = lim; omega = 0; left -= hit; touched = true;
    }
  }
  return { x: [theta, omega, w], touched };
}

// The plant, at FS. options: { params (over DEFAULTS), switches (over DEFAULT_SWITCHES), estimatorN (1..MAX_ESTIMATOR), seed, steps (RK4's sub-steps),
// theta0: the start, at rest with the rotor already at the speed that holds the arm there (0: hanging, the rotor stopped) }. u0 is the command of that start.
//   reset({ seed }) back to the start
//   sample() → { a0, a1, theta, omega, rotor }   the sensors at this sample (once per period, before advance)
//   advance(u) → { ua, touched }                 one period with the command u held (ua: after the limits)
// A hand on the arm (m5-live.js; a run that calls neither is the plant alone). Both act at the instant of the call, between two periods:
//   hold(θ)     the hand puts the arm at θ, from stop to stop, and keeps it there at rest until hold(null). Only the rotor moves meanwhile, by its lag; the
//               sensors go on reading. Let go, the arm starts from rest at that angle. An arm held at a stop's angle touches it
//   kick(Δω)    an impulse: the arm's speed changes by Δω, rad/s, at once. An arm in the hand does not take it
export function aeropendulum({ params, switches, estimatorN = 1, seed = 1, theta0 = 0, steps = STEPS } = {}) {
  const p = paramsOf(params), sw = switchesOf(switches), d = derived(p), N = estimatorN, Ts = 1 / FS;
  if (!(Number.isInteger(N) && N >= 1 && N <= MAX_ESTIMATOR)) throw new Error(`m5-plant: estimatorN is a whole number from 1 to ${MAX_ESTIMATOR}`);
  if (!(Number.isInteger(steps) && steps >= 1)) throw new Error("m5-plant: steps is a whole number ≥ 1");
  const start = equilibrium(theta0, { params: p, switches: sw });
  if (theta0 > p.thetaMax) throw new Error("m5-plant: theta0 is beyond the upper stop");
  if (sw.saturation && start.u > 1) throw new Error("m5-plant: the thrust at u = 1 does not hold theta0");
  const constants = { ...d, tau: p.tau, thetaMin: p.thetaMin, thetaMax: p.thetaMax };
  let x, noise, history, held;
  const measure = theta => {
    const v = theta + (sw.noise ? noise.gauss(p.noiseSigma) : 0);
    return sw.quantizer ? Math.round(v / d.quantum) * d.quantum + 0 : v;    // + 0: no −0
  };
  const plant = {
    params: p, derived: d, switches: Object.freeze({ ...sw }), N, Ts, u0: start.u,
    reset({ seed: s = seed } = {}) { x = [theta0, 0, start.rotor]; noise = rng(s); history = null; held = false; },
    sample() {
      const a0 = measure(x[0]);
      if (history === null) history = new Array(N + 1).fill(a0); else { history.shift(); history.push(a0); }
      return { a0, a1: (history[N] - history[0]) / (N * Ts), theta: x[0], omega: x[1], rotor: x[2] };
    },
    advance(u) {
      if (typeof u !== "number") throw new TypeError("m5-plant: the command is a number");
      const ua = sw.saturation ? Math.min(1, Math.max(0, u)) : u;
      const wss = targetSpeed(ua, p.ud, sw.deadzone);
      if (held) {
        x = [x[0], 0, wss + (x[2] - wss) * Math.exp(-Ts / p.tau)];
        return { ua, touched: x[0] === p.thetaMin || x[0] === p.thetaMax };
      }
      const r = advanceArm(x, wss, Ts, constants, steps);
      x = r.x;
      return { ua, touched: r.touched };
    },
    hold(theta) {
      if (theta === null) { held = false; return; }
      if (!(isNum(theta) && theta >= p.thetaMin && theta <= p.thetaMax)) throw new Error("m5-plant: the arm is held at an angle from stop to stop (in rad), or null");
      held = true; x = [theta, 0, x[2]];
    },
    kick(dw) {
      if (!isNum(dw)) throw new Error("m5-plant: a kick is a finite change of speed (rad/s)");
      if (!held && dw !== 0) x = [x[0], x[1] + dw, x[2]];
    },
    state: () => ({ theta: x[0], omega: x[1], rotor: x[2] }),
  };
  plant.reset();
  return plant;
}
