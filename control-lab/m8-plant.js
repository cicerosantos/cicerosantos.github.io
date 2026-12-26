// M8, "the planar drone": the virtual kit's plant, with no page in it (tests/control_lab/test_m8_drone.py runs it in node). One vehicle, a bar with a rotor at each
// end, in two stages: held by a pivot at its middle ("seesaw", one degree of freedom) or free in the vertical plane ("plane"). No physical kit was measured: each
// parameter below carries a label that says where its value comes from, and PLANT_VERSION changes when one does (notes/lab-controle/plano-fase-7.md, "Plantas").
//
// Signs. x to the right, z up, θ CLOCKWISE (rad): θ > 0 lowers the right end and points the thrust to x > 0. Rotor 1 is on the LEFT, rotor 2 on the right, so
// u1 > u2 takes θ, and then x, to the positive side.
//
// The model, with W = M·g the weight, load included:
//     Ti = Fi·wi·|wi|,  wi' = (wss(ui) − wi)/τ        the thrust and the speed of each rotor, over its speed at u = 1; F1 = Fmax, F2 = Fmax·(1 − weak)
//     wss = 0 for v ≤ ud, (v − ud)/(1 − ud) above     v = u limited to [0, 1] (switch "saturation"); ud the ESC's dead zone (switch "deadzone"; off: wss = v)
//   seesaw:  Jp·θ'' = L·(T1 − T2) − b·θ' + W·(d·cos θ + h·sin θ),  |θ| ≤ stop      stops with no rebound: the arm loses its speed there, and rests while pushed on
//   plane:   M·x'' = T·sin θ − c·x',  M·z'' = T·cos θ − W − c·z',  Jc·θ'' = L·(T1 − T2) + d·T,  T = T1 + T2
//            the run ends at the floor (z < 0), the ceiling, either side (|x| > xMax) or beyond tiltMax: landing and taking off are not modelled
// d and h: the centre of mass of vehicle and load, from the pivot, toward rotor 2 and up. The bare vehicle has its own, `shift` and `comHeight`, and the load sits at the
// pivot: so M = m + load, d = shift·m/M, h = comHeight·m/M, and the weight's moment M·g·d does not change with the load. J is the bare vehicle's inertia about its own
// centre of mass: Jp = J + m·(shift² + comHeight²) about the pivot, Jc = Jp − M·(d² + h²) about the centre of mass (J with no load). x and z are the centre of mass's.
// With "saturation" off a command has no limits and a negative one spins the rotor backwards, as in M5: an idealization, to compare with the linear model.
// Not modelled: dry friction (pivot, rails), the ground effect, the thrust lost to the body's own speed, a rotor slower to stop than to start, the supply's sag, yaw.
//
// Integration. u is held over each period (ZOH), so the rotors have a closed form and the thrusts are functions of time: core/rk4.js takes the body alone, with the time as
// one more state, in SUBSTEPS parts per stretch. With "saturation" off the period is cut where a rotor's speed changes sign, since w·|w| has a bend there. A stop, or an
// end of the run, is found by bisection inside the part, also when the body would touch it and be back before the part ends; the instant the arm leaves a stop, too, also when the
// moment lets go of it only for less than a part.
// Accuracy: within 1e-5° and 1e-4 mm of far finer parts, for commands from −ACCURATE_U to ACCURATE_U; that is every run with "saturation" on. With it off larger commands
// are accepted, with a larger error: 4e-4 mm at 30, 0.3 mm at 1000, where the body goes through the whole travel in a period or two.
// The same error may hide an end of the run: with the commands in [0, 1] the height after a period is within a few 1e-11 m of finer parts, so a flight that goes through the floor
// by less than that and comes back may go on (one that goes 6e-14 m below it does, in tests/control_lab/run_m8_drone.mjs). The sensor's step is 1e-3 m.
//
// The sensors, sampled at the period's start, before the controller runs:
//     A0 = θ, by an absolute encoder (at the pivot, or at the carriage's axle in the plane: an accelerometer in flight does not read the tilt), plus noise, in steps
//     A1 = θ', by a gyroscope, plus noise (no steps, no bias)
//     A2, A4 = z, x (plane only), by distance sensors that do not tilt with the body: noise and steps of q, a new reading every FS/rangeRate samples, held between them
//     A3, A5 = their rates, the difference of the last two readings over their time; 0 until the second one
// The switch "quantizer" is the steps of A0, A2 and A4; "noise", that of all of them.
//
//   PLANT_VERSION, FS, SUBSTEPS, ACCURATE_U, RAD, STAGES, Z0 (m, where a flight starts), PARAMS (each { value, unit, label, note }), DEFAULTS, SWITCHES, DEFAULT_SWITCHES, NO_DEFECT
//   paramsOf(given), bodyOf(given) → checked;  derived({ params, switches, body }) → { mBare, mass, weight, J, Jp, Jc, d, h, hover (nominal command), hoverRotor, quantum }
//   commandOf(thrust, { params, switches }) → the command that gives a steady thrust, N, by a rotor with no defect
//   equilibrium(stage, { theta, thrust, params, switches, body }) → { thrusts, rotors, u }, a pair each: what holds the body at rest;
//       an error when the limits of the commands do not allow it
//   linearize(stage, the same) → { A, B }, B with a column for each command; state [θ, ω, w1, w2], or [θ, ω, z, vz, x, vx, w1, w2]
//   differential({ u0, params, switches }) → { A, B, C, D } from v (u1 = u0 + v, u2 = u0 − v) to θ, seesaw with no defect;  gainOf(u0, ...) → θ''/v once the rotors settle
//   sampledPlant({ u0, params, switches, delay }), sampledResponse(f, the same);  dbOf, degOf (degrees in (−360, 0])
//   attitudeVerdict({ kp, kd, gain, friction, params }) → { fc, pm, gainUp, rho, stable }     the loop of al = kp·(ref − A0) − kd·A1 at FS, one sample of delay
//   advance(stage, state, [u1, u2], seconds, { params, switches, body, steps }) → { state, hit, end }
//   vehicle({ stage, params, switches, body, seed, theta0, x0 }) → { start, reset, sample, advance, state, ... }
import { rk4Step } from "./core/rk4.js";
import { rng } from "./core/rng.js";
import { zohExact, discreteTf, evalSs } from "./core/ss.js";
import { zResponse, loopMargins, stability } from "./core/margins.js";

export const PLANT_VERSION = 1;
export const FS = 100;                   // Hz: a faster ESC than a servo's 50 Hz frame. Fixed in this module, in both stages
export const SUBSTEPS = 8;               // 1.25 ms
export const ACCURATE_U = 5;             // the head of the file, "Accuracy"
export const RAD = Math.PI / 180;
export const STAGES = Object.freeze(["seesaw", "plane"]);
export const Z0 = 0.6;                   // m

const param = (value, unit, label, note) => Object.freeze({ value, unit, label, note });
// Labels as in m6-plant.js: "source" is a published constant or a component's sheet; "project", a choice of this virtual kit; "third-party", a figure that a third
// party gives; "estimated", a plausible value that nobody measured
export const PARAMS = Object.freeze({
  g: param(9.80665, "m/s²", "source", "standard gravity"),
  L: param(0.18, "m", "project", "pivot to each rotor's axis: a bar of 0.36 m"),
  mMotor: param(0.034, "kg", "estimated", "motor, propeller and mount at each end; plausible: 20 to 50 g"),
  mBar: param(0.040, "kg", "estimated", "uniform bar as long as the vehicle; plausible: 20 to 60 g"),
  mBody: param(0.042, "kg", "estimated", "electronics at the middle, its own inertia left out; plausible: 30 to 80 g. The four make 150 g"),
  Fmax: param(1.5, "N", "project", "thrust of each rotor at u = 1 (153 gf): twice the weight, the two together"),
  tau: param(0.050, "s", "estimated", "the rotor's lag; plausible: 30 to 150 ms"),
  ud: param(0.08, "", "estimated", "the ESC's dead zone, as a fraction of the command; plausible: 0.04 to 0.15"),
  b: param(1.0e-3, "N·m·s/rad", "estimated", "friction of the pivot, only in the seesaw; no data: plausible, 3e-4 to 3e-3"),
  c: param(0.05, "N·s/m", "estimated", "drag of the air and the rails, only in the plane; no data: plausible, 0 to 0.2"),
  stop: param(40 * RAD, "rad", "project", "the seesaw's stops, ±40°"),
  xMax: param(0.6, "m", "project", "the ends of the travel to each side"),
  zMax: param(1.2, "m", "project", "the ceiling"),
  tiltMax: param(60 * RAD, "rad", "project", "the tilt that ends a flight"),
  bits: param(12, "bits", "source", "AS5600, 4096 counts per turn (0.088°)"),
  angleNoise: param(0.043 * RAD, "rad", "source", "AS5600, 0.043° rms with the fast filter; vibration not included"),
  gyroNoise: param(0.05 * RAD, "rad/s", "third-party", "MPU-6050, 0.05°/s rms; vibration and bias not included"),
  q: param(0.001, "m", "estimated", "the distance sensors' step"),
  rangeNoise: param(0.0005, "m", "estimated", "the distance sensors' noise, rms, one draw per reading"),
  rangeRate: param(50, "Hz", "estimated", "the distance sensors' rate, to be checked; it divides FS"),
});
export const DEFAULTS = Object.freeze(Object.fromEntries(Object.entries(PARAMS).map(([k, p]) => [k, p.value])));
export const SWITCHES = Object.freeze(["deadzone", "saturation", "quantizer", "noise"]);
export const DEFAULT_SWITCHES = Object.freeze({ deadzone: true, saturation: true, quantizer: true, noise: false });
// What a run may change in the vehicle: the bare vehicle's centre of mass (m), the share of thrust rotor 2 lacks (0 to below 1) and the load at the pivot (kg)
export const NO_DEFECT = Object.freeze({ shift: 0, comHeight: 0, weak: 0, load: 0 });

const isNum = v => typeof v === "number" && Number.isFinite(v);
const ZERO_OK = ["mBar", "mBody", "ud", "b", "c", "angleNoise", "gyroNoise", "rangeNoise"];

// The parameters given over the defaults, checked
export function paramsOf(given = {}) {
  for (const k of Object.keys(given)) if (!Object.hasOwn(DEFAULTS, k)) throw new Error(`m8-plant: there is no parameter ${k}`);
  const p = { ...DEFAULTS, ...given };
  for (const k of Object.keys(DEFAULTS)) {
    const zeroOk = ZERO_OK.includes(k);
    if (!(isNum(p[k]) && (zeroOk ? p[k] >= 0 : p[k] > 0))) throw new Error(`m8-plant: ${k} must be a ${zeroOk ? "finite number ≥ 0" : "positive finite number"}`);
  }
  if (!(p.ud < 1)) throw new Error("m8-plant: ud must be below 1");
  if (!(p.stop < Math.PI / 2 && p.tiltMax < Math.PI / 2)) throw new Error("m8-plant: stop and tiltMax are below 90°");
  if (!(Number.isInteger(p.bits) && p.bits <= 24)) throw new Error("m8-plant: bits is a whole number from 1 to 24");
  if (!Number.isInteger(FS / p.rangeRate)) throw new Error(`m8-plant: rangeRate divides ${FS} Hz`);
  if (!(p.zMax > Z0)) throw new Error("m8-plant: zMax is above the start of a flight");
  return p;
}
export function bodyOf(given = {}) {
  for (const k of Object.keys(given)) if (!Object.hasOwn(NO_DEFECT, k)) throw new Error(`m8-plant: the vehicle has no ${k}`);
  const v = { ...NO_DEFECT, ...given };
  for (const k of ["shift", "comHeight"]) if (!isNum(v[k])) throw new Error(`m8-plant: ${k} must be a finite number`);
  if (!(isNum(v.weak) && v.weak >= 0 && v.weak < 1)) throw new Error("m8-plant: weak is from 0 to below 1");
  if (!(isNum(v.load) && v.load >= 0)) throw new Error("m8-plant: load must be a finite number ≥ 0");
  return v;
}
function switchesOf(given = {}) {
  for (const k of Object.keys(given)) if (!SWITCHES.includes(k)) throw new Error(`m8-plant: the switches are ${SWITCHES.join(", ")}`);
  const sw = { ...DEFAULT_SWITCHES, ...given };
  for (const k of SWITCHES) if (typeof sw[k] !== "boolean") throw new Error(`m8-plant: the switch ${k} is true or false`);
  return sw;
}
const checkStage = stage => { if (!STAGES.includes(stage)) throw new Error(`m8-plant: the stage is ${STAGES.join(" or ")}`); };

// ---- the rotor (M5's model) and what follows from the masses ----

function targetSpeed(v, ud, deadzone) {
  if (!deadzone) return v;
  return Math.abs(v) <= ud ? 0 : (v - Math.sign(v) * ud) / (1 - ud);
}
const commandAt = (w, p, sw) => (w === 0 ? 0 : sw.deadzone ? w * (1 - p.ud) + Math.sign(w) * p.ud : w);
const speedFor = (thrust, F) => Math.sign(thrust) * Math.sqrt(Math.abs(thrust) / F);

export function commandOf(thrust, { params, switches } = {}) {
  const p = paramsOf(params);
  return commandAt(speedFor(thrust, p.Fmax), p, switchesOf(switches));
}

function massesOf(p, v) {
  const mBare = 2 * p.mMotor + p.mBar + p.mBody, mass = mBare + v.load;
  const J = 2 * p.mMotor * p.L ** 2 + p.mBar * (2 * p.L) ** 2 / 12;          // two point masses and a uniform bar about its middle
  const d = v.shift * mBare / mass, h = v.comHeight * mBare / mass, Jp = J + mBare * (v.shift ** 2 + v.comHeight ** 2);
  return { mBare, mass, weight: mass * p.g, J, Jp, Jc: Jp - mass * (d * d + h * h), d, h };
}
export function derived({ params, switches, body } = {}) {
  const p = paramsOf(params), m = massesOf(p, bodyOf(body)), hoverRotor = speedFor(m.weight / 2, p.Fmax);
  return { ...m, hoverRotor, hover: commandAt(hoverRotor, p, switchesOf(switches)), quantum: 2 * Math.PI / 2 ** p.bits };
}

// Everything the motion takes, in one object of plain numbers
function constants(p, sw, v) {
  return { ...massesOf(p, v), L: p.L, b: p.b, c: p.c, g: p.g, tau: p.tau, ud: p.ud, F: [p.Fmax, p.Fmax * (1 - v.weak)], stop: p.stop, xMax: p.xMax, zMax: p.zMax, tiltMax: p.tiltMax,
    deadzone: sw.deadzone, saturation: sw.saturation };
}

// At rest at θ. Seesaw: `thrust` is the two rotors' together (N), any; plane: the weight, at θ = 0 only. An error when a rotor cannot give its share with "saturation" on
export function equilibrium(stage, { theta = 0, thrust, params, switches, body } = {}) {
  checkStage(stage);
  const p = paramsOf(params), sw = switchesOf(switches), c = constants(p, sw, bodyOf(body)), plane = stage === "plane", T = plane ? c.weight : thrust ?? c.weight;
  if (plane && (theta !== 0 || (thrust !== undefined && thrust !== c.weight))) throw new Error("m8-plant: in the plane the vehicle rests level, on a thrust equal to its weight");
  const pull = plane ? c.d * T : c.weight * (c.d * Math.cos(theta) + c.h * Math.sin(theta)), thrusts = [(T - pull / c.L) / 2, (T + pull / c.L) / 2];
  const rotors = thrusts.map((t, i) => speedFor(t, c.F[i])), u = rotors.map(w => commandAt(w, p, sw)), out = u.findIndex(v => !(v >= 0 && v <= 1));
  if (sw.saturation && out >= 0) throw new Error(`m8-plant: no rest here: rotor ${out + 1} would take the command ${u[out].toFixed(3)}, out of 0 to 1`);
  return { thrusts, rotors, u };
}

// ---- the linear models ----

// About equilibrium(stage, options), with its errors. dTi = 2·Fi·|wi|·dwi and dwi/dui = 1/(1 − ud) out of the dead zone. For a rotor with its command exactly at 1 the model is
// the one for commands that come down; for one at 0, with a dead zone, B is 0
export function linearize(stage, options = {}) {
  const { rotors, thrusts } = equilibrium(stage, options), p = paramsOf(options.params), sw = switchesOf(options.switches), c = constants(p, sw, bodyOf(options.body)), theta = options.theta ?? 0;
  const slope = rotors.map((w, i) => 2 * c.F[i] * Math.abs(w)), drive = rotors.map(w => (!sw.deadzone ? 1 : w === 0 ? 0 : 1 / (1 - c.ud)) / c.tau), T = thrusts[0] + thrusts[1];
  const n = stage === "seesaw" ? 4 : 8, w = n - 2, A = Array.from({ length: n }, () => new Array(n).fill(0)), B = Array.from({ length: n }, () => [0, 0]);
  A[0][1] = 1;
  if (stage === "seesaw") {
    A[1][0] = c.weight * (c.h * Math.cos(theta) - c.d * Math.sin(theta)) / c.Jp; A[1][1] = -c.b / c.Jp;
    A[1][2] = c.L * slope[0] / c.Jp; A[1][3] = -c.L * slope[1] / c.Jp;
  } else {
    A[1][6] = (c.d + c.L) * slope[0] / c.Jc; A[1][7] = (c.d - c.L) * slope[1] / c.Jc;
    A[2][3] = 1; A[3][3] = -c.c / c.mass; A[3][6] = slope[0] / c.mass; A[3][7] = slope[1] / c.mass;       // d(T·cos θ)/dθ = 0 at θ = 0
    A[4][5] = 1; A[5][0] = T / c.mass; A[5][5] = -c.c / c.mass;
  }
  for (const i of [0, 1]) { A[w + i][w + i] = -1 / c.tau; B[w + i][i] = drive[i]; }
  return { A, B };
}

// θ''/v (rad/s² per unit of command) once the rotors settle: T1 − T2 = 4·Fmax·w0·dw, exact and not only for a small v, as long as neither rotor stops or gets to its limit
export function gainOf(u0, { params, switches } = {}) {
  const p = paramsOf(params), sw = switchesOf(switches), w0 = targetSpeed(u0, p.ud, sw.deadzone);
  return 4 * p.L * p.Fmax * Math.abs(w0) * (sw.deadzone ? 1 / (1 - p.ud) : 1) / massesOf(p, NO_DEFECT).J;
}
export function differential({ u0, params, switches }) {
  const p = paramsOf(params), J = massesOf(p, NO_DEFECT).J;
  return { A: [[0, 1, 0], [0, -p.b / J, gainOf(u0, { params, switches })], [0, 0, -1 / p.tau]], B: [0, 0, 1 / p.tau], C: [1, 0, 0], D: 0 };
}
export const sampledPlant = ({ u0, params, switches, delay = 0 }) => discreteTf(zohExact(differential({ u0, params, switches }), 1 / FS), 1 / FS, delay);
export function sampledResponse(f, options) {
  if (!(isNum(f) && f > 0 && f < FS / 2)) throw new Error(`m8-plant: the frequency is in (0, ${FS / 2}) Hz`);
  return evalSs(sampledPlant(options), f);
}
export const dbOf = H => 20 * Math.log10(Math.hypot(H.re, H.im));
export const degOf = H => { const a = Math.atan2(H.im, H.re) / RAD; return a > 0 ? a - 360 : a; };

// The attitude's loop with ideal sensors, exact at FS with one sample of delay, broken at the acceleration asked: al → θ'' through the rotor's lag, times `gain` (1 for a law in
// rad/s² that knows the vehicle; gainOf(u0) for one in units of command). friction: the pivot's, as in the seesaw. fc in Hz, pm in degrees
export function attitudeVerdict({ kp, kd, gain = 1, friction = false, params }) {
  const p = paramsOf(params), J = massesOf(p, NO_DEFECT).J, T = 1 / FS;
  const plant = discreteTf(zohExact({ A: [[0, 1, 0], [0, friction ? -p.b / J : 0, gain], [0, 0, -1 / p.tau]], B: [0, 0, 1 / p.tau], C: [kp, kd, 0], D: 0 }, T), T, 1);
  const m = loopMargins(zResponse(plant, T), { from: 0.01, to: 0.499 * FS, perDecade: 400, T }), { rho, stable } = stability({ num: [1], den: [1] }, plant);
  return { fc: m.fc, pm: m.pm, gainUp: m.gainUp, rho, stable };
}

// ---- the motion ----

const BISECTIONS = 50;
// The instant in [lo, hi] where test(t) turns true (false at lo, true at hi)
function bisect(test, lo, hi) {
  for (let i = 0; i < BISECTIONS; i++) { const m = (lo + hi) / 2; if (test(m)) hi = m; else lo = m; }
  return hi;
}

// The two rotors over a period with the commands held: { speed(i, t), thrust(i, t), thrustRate(i, t) (N/s), top (the largest |thrust| of each in the period), cuts (where a speed changes sign) }
function rotorsOf(w, u, c) {
  const to = u.map(v => targetSpeed(c.saturation ? Math.min(1, Math.max(0, v)) : v, c.ud, c.deadzone));
  const speed = (i, t) => to[i] + (w[i] - to[i]) * Math.exp(-t / c.tau);
  return {
    speed, thrust: (i, t) => { const s = speed(i, t); return c.F[i] * s * Math.abs(s); }, thrustRate: (i, t) => { const s = speed(i, t); return 2 * c.F[i] * Math.abs(s) * (to[i] - s) / c.tau; },
    top: w.map((s, i) => c.F[i] * Math.max(s * s, to[i] * to[i])), cuts: w.flatMap((s, i) => (s * to[i] < 0 ? [c.tau * Math.log((s - to[i]) / -to[i])] : [])),
  };
}

// Where g stops rising, or falling, between lo and hi (once at most), by its increments; null when it does not
function turnOf(g, lo, hi) {
  const d = (hi - lo) / 1000, rise = t => g(t + d) - g(t), first = rise(lo);
  return first * rise(hi - d) < 0 ? bisect(t => rise(t) * first <= 0, lo, hi - d) + d / 2 : null;
}
// The first instant in (0, left] when coordinate i of at(t) is out of [lo, hi], or null. Its rate, i + 1, goes up or down between the instants where the acceleration changes
// sign, so it crosses 0 once at most in each of those pieces: the farthest points of the way are there and at the pieces' ends (m5-plant.js's search). The acceleration may
// turn once within the part, and then it changes sign twice at most. That it turns twice in 1.25 ms and hides a crossing between is not looked for
function firstBeyond(at, f, i, [lo, hi], left) {
  const out = t => { const q = at(t)[i]; return q > hi || q < lo; }, push = t => f(at(t))[i + 1], turn = turnOf(push, 0, left), knots = turn === null ? [0, left] : [0, turn, left];
  const marks = knots.flatMap((q, k) => { const a = k && push(knots[k - 1]); return a * push(q) < 0 ? [bisect(t => push(t) * a <= 0, knots[k - 1], q), q] : [q]; });
  for (let k = 0; k + 1 < marks.length; k++) {
    const [p, q] = [marks[k], marks[k + 1]], before = at(p)[i + 1];
    const turn = before * at(q)[i + 1] < 0 ? bisect(t => at(t)[i + 1] * before <= 0, p, q) : q;
    if (out(turn)) return bisect(out, p, turn);
    if (turn < q && out(q)) return bisect(out, turn, q);
  }
  return null;
}
// Whether coordinate q, at the rate v and with no more than `most` of acceleration, may get to a limit in `left` seconds (twice as far as it can go)
const near = (q, v, most, [lo, hi], left) => { const far = 2 * left * (Math.abs(v) + left * most); return q + far > hi || q - far < lo; };

// Each stretch between cuts, in `steps` parts: part(t, left) moves the state and says whether to go on
function stretches(cuts, h, steps, part) {
  const marks = [0, ...cuts.filter(t => t > 0 && t < h).sort((a, b) => a - b), h];
  for (let i = 0; i + 1 < marks.length; i++) {
    const dt = (marks[i + 1] - marks[i]) / steps;
    for (let j = 0; j < steps; j++) if (part(marks[i] + j * dt, dt) === false) return;
  }
}

function moveSeesaw(s, u, h, c, steps) {
  const r = rotorsOf([s.w1, s.w2], u, c), range = [-c.stop, c.stop];
  const moment = (th, om, t) => c.L * (r.thrust(0, t) - r.thrust(1, t)) - c.b * om + c.weight * (c.d * Math.cos(th) + c.h * Math.sin(th));
  const f = ([th, om, t]) => [om, moment(th, om, t) / c.Jp, 1];
  const most = om => (c.L * (r.top[0] + r.top[1]) + c.b * Math.abs(om) + c.weight * (Math.abs(c.d) + Math.abs(c.h))) / c.Jp;
  let th = s.theta, om = s.omega, hit = null;
  const touch = t => { hit ??= t; };
  stretches(r.cuts, h, steps, (from, dt) => {
    let t = from, left = dt;
    for (let guard = 0; left > 0; guard++) {
      if (guard > 20) throw new Error("m8-plant: the stops were not resolved within a part");
      const side = th >= c.stop ? 1 : th <= -c.stop ? -1 : 0;
      if (side * om > 0) { om = 0; touch(t); }                            // on a stop, no speed into it
      if (side !== 0 && om === 0) {
        // The moment into the stop. The weight's is constant here and, between the cuts, T1 − T2 is a quadratic of e^(−t/τ): it turns once at most, so the least moment is at
        // that turn or at the part's end
        const into = x => side * moment(th, 0, x), rate = x => r.thrustRate(0, x) - r.thrustRate(1, x), end = t + left, first = rate(t);
        const turn = first * rate(end) < 0 ? bisect(x => rate(x) * first <= 0, t, end) : end;
        if (into(t) > 0 || (into(t) === 0 && into(turn) > 0)) {
          touch(t);
          const gone = [turn, end].find(x => into(x) < 0);
          if (gone === undefined) return true;                            // it rests there to the end of the part
          const leaves = bisect(x => into(x) <= 0, t, gone);
          left -= leaves - t; t = leaves;
          if (!(left > 0)) return true;
        }
      }
      const y = [th, om, t], at = x => rk4Step(f, y, null, x), next = at(left), when = near(th, om, most(om), range, left) ? firstBeyond(at, f, 0, range, left) : null;
      if (when === null) {
        [th, om] = next;
        if (Math.abs(th) >= c.stop && th * om > 0) { om = 0; touch(t + left); }      // it gets there as the part ends
        return true;
      }
      th = Math.sign(at(when)[0]) * c.stop; om = 0; t += when; left -= when; touch(t);
    }
    return true;
  });
  return { state: { theta: th, omega: om, w1: r.speed(0, h), w2: r.speed(1, h) }, hit, end: null };
}

function movePlane(s, u, h, c, steps) {
  const r = rotorsOf([s.w1, s.w2], u, c), top = r.top[0] + r.top[1];
  const f = ([th, om, , vz, , vx, t]) => {
    const T1 = r.thrust(0, t), T2 = r.thrust(1, t), T = T1 + T2;
    return [om, (c.L * (T1 - T2) + c.d * T) / c.Jc, vz, (T * Math.cos(th) - c.c * vz) / c.mass - c.g, vx, (T * Math.sin(th) - c.c * vx) / c.mass, 1];
  };
  // each coordinate's place in the state, its range, the reason of an end at each side, and its largest acceleration
  const limits = [
    { i: 2, range: [0, c.zMax], why: ["floor", "ceiling"], most: v => (top + c.c * Math.abs(v)) / c.mass + c.g },
    { i: 4, range: [-c.xMax, c.xMax], why: ["side", "side"], most: v => (top + c.c * Math.abs(v)) / c.mass },
    { i: 0, range: [-c.tiltMax, c.tiltMax], why: ["tilt", "tilt"], most: () => (c.L + Math.abs(c.d)) * top / c.Jc },
  ];
  let y = [s.theta, s.omega, s.z, s.vz, s.x, s.vx, 0], end = null, time = h;
  stretches(r.cuts, h, steps, (t, dt) => {
    y[6] = t;
    const from = y, at = x => rk4Step(f, from, null, x);
    for (const l of limits) {
      if (!near(from[l.i], from[l.i + 1], l.most(from[l.i + 1]), l.range, dt)) continue;
      const when = firstBeyond(at, f, l.i, l.range, dt);
      if (when !== null && (end === null || t + when < end.t)) end = { why: l.why[at(when)[l.i] > l.range[1] ? 1 : 0], t: t + when, l };
    }
    y = at(end ? end.t - t : dt);
    if (!end) return true;
    y[end.l.i] = Math.min(end.l.range[1], Math.max(end.l.range[0], y[end.l.i]));      // the end is at the limit, and not a rounding beyond it
    time = end.t; end = { why: end.why, t: end.t };
    return false;
  });
  return { state: { theta: y[0], omega: y[1], z: y[2], vz: y[3], x: y[4], vx: y[5], w1: r.speed(0, time), w2: r.speed(1, time) }, hit: null, end };
}
const move = (stage, ...args) => (stage === "seesaw" ? moveSeesaw : movePlane)(...args);

// h seconds with the two commands held. state: { theta, omega, w1, w2 }, and z, vz, x, vx in the plane. hit: the seesaw's first contact with a stop (0 for an arm that starts
// at rest on it, pushed on), or null; end: the plane's { why, t }, "floor", "ceiling", "side" or "tilt", with the state at that instant, or null. Times from the start
export function advance(stage, state, u, h, { params, switches, body, steps = SUBSTEPS } = {}) {
  checkStage(stage);
  return move(stage, state, u, h, constants(paramsOf(params), switchesOf(switches), bodyOf(body)), steps);
}

// The plant. options: { stage, params (over DEFAULTS), switches (over DEFAULT_SWITCHES), body (over NO_DEFECT), seed, theta0 (rad), x0 (m) }.
//   start     the commands before the first one of the code gets there. Seesaw: zero, the rotors stopped and the arm at rest at theta0. Plane: the hover command of a
//             vehicle with no defect that weighs what this one does, load included, on both rotors, which already turn at that speed; level, at rest, at (x0, Z0)
//   reset({ seed }) back to the start
//   sample()  → { samples: [a0, a1, ...], ...state }     the sensors at this sample (once per period, before advance)
//   advance([u1, u2]) → { ua, hit, end }                 one period with the commands held; ua: after the limits. Nothing moves after an end
export function vehicle({ stage = "seesaw", params, switches, body, seed = 1, theta0 = 0, x0 = 0 } = {}) {
  checkStage(stage);
  const p = paramsOf(params), sw = switchesOf(switches), v = bodyOf(body), c = constants(p, sw, v), info = derived({ params: p, switches: sw, body: v }), plane = stage === "plane", Ts = 1 / FS;
  if (!(isNum(theta0) && Math.abs(theta0) <= p.stop)) throw new Error("m8-plant: theta0 is an angle between the stops");
  if (plane && theta0 !== 0) throw new Error("m8-plant: a flight starts level");
  if (!(isNum(x0) && Math.abs(x0) < p.xMax)) throw new Error("m8-plant: x0 is a position inside the travel");
  const start = Object.freeze(plane ? [info.hover, info.hover] : [0, 0]), hold = FS / p.rangeRate;
  let state, noise, ended, k, ranges;
  const read = (value, sigma, step) => { const y = value + (sw.noise ? noise.gauss(sigma) : 0); return step && sw.quantizer ? step * Math.round(y / step) + 0 : y; };      // + 0: no −0
  const plant = {
    stage, params: p, switches: Object.freeze({ ...sw }), body: Object.freeze({ ...v }), derived: info, Ts, start,
    reset({ seed: s = seed } = {}) {
      state = plane ? { theta: 0, omega: 0, z: Z0, vz: 0, x: x0, vx: 0, w1: info.hoverRotor, w2: info.hoverRotor } : { theta: theta0, omega: 0, w1: 0, w2: 0 };
      noise = rng(s); ended = false; k = 0; ranges = null;
    },
    sample() {
      const samples = [read(state.theta, p.angleNoise, info.quantum), read(state.omega, p.gyroNoise)];
      if (plane) {
        if (k++ % hold === 0) {
          const now = [read(state.z, p.rangeNoise, p.q), read(state.x, p.rangeNoise, p.q)];
          ranges = { now, rate: now.map((y, i) => (ranges ? (y - ranges.now[i]) * p.rangeRate : 0)) };
        }
        samples.push(ranges.now[0], ranges.rate[0], ranges.now[1], ranges.rate[1]);
      }
      return { samples, ...state };
    },
    advance(u) {
      if (!(Array.isArray(u) && u.length === 2 && u.every(x => typeof x === "number"))) throw new TypeError("m8-plant: the commands are two numbers");
      if (ended) throw new Error("m8-plant: the flight has ended");
      const r = move(stage, state, u, Ts, c, SUBSTEPS);
      state = r.state; ended = r.end !== null;
      return { ua: sw.saturation ? u.map(x => Math.min(1, Math.max(0, x))) : [...u], hit: r.hit, end: r.end };
    },
    state: () => ({ ...state }),
    thrusts: () => [state.w1, state.w2].map((w, i) => c.F[i] * w * Math.abs(w)),
  };
  plant.reset();
  return plant;
}
