// M7, "the self-balancing robot": the virtual kit's plant, with no page in it (tests/control_lab/test_m7_balancing_robot.py runs it in node). A body on two
// wheels, two gearmotors with one command, an encoder and an inertial sensor (IMU). No physical kit was measured: each parameter below carries a label that says
// where its value comes from, and PLANT_VERSION changes when one does (notes/lab-controle/plano-fase-7.md, "Plantas").
//
// The model, with x the axle's position (m) and θ the body's tilt from the vertical (rad, positive towards x > 0). The wheels roll without slipping (x/r), and a
// rotor turns, in absolute terms, at N·x'/r − (N − 1)·θ', for its stator is on the body. Lagrange's equations:
//     M11·x'' + M12·θ'' = M·l·sin θ·θ'² + τ/r + F            M11 = m + J/r² + M + Jr·N²/r²        (m, J, Jr: the two wheels, the two rotors)
//     M12·x'' + M22·θ'' = M·g·l·sin θ − τ + F·h·cos θ        M12 = M·l·cos θ − Jr·N·(N − 1)/r,    M22 = Ib + M·l² + Jr·(N − 1)²
//     τ = kT·(Vbus·sat(u) − w/K) − friction,  w = x'/r − θ'  the two gearmotors at the wheels, on the wheel's speed against the body; F: a push at the height h
// kT = 2·Tstall/(V − Vd), K = w0/(V − Vd), Tf = kT·Vd: the sheet's straight line of torque against speed at its rated V, with the friction as a voltage Vd (as m3-plant.js).
// The input u is the firmware's pwmWrite, in [−1, 1]. u > 0 takes the wheels to x > 0 and tips the body the other way, towards θ < 0.
//
// The switches: "backEmf" (the term w/K), "friction" (Tf, dry, with sticking), "saturation" (sat), "encoder" (its counts), "noise" (the IMU's) and "idealImu" (A2 and
// A3 are θ and θ' themselves, with no noise, bias or acceleration). With "backEmf" off the command is a torque, τ = kT·V·u with the sheet's V, whatever the battery's: what an
// ideal current loop would give, and there is no armature current to work out from it.
//
// Integration. u and F are held over each sample period. RK4 in SUBSTEPS parts, each one cut, by bisection, where the wheel stops against the body (w = 0), where
// the friction lets it go, and where the body gets to thFall. At w = 0 the gearbox holds the wheel to the body while that takes no more than ±Tf, and the two tip as one piece. A wheel that
// passes through w = 0 and comes back inside a part, a held one that the friction lets go for less than a part, or a body that touches thFall and turns back, is found too: the
// part is looked at where what drives it there turns. SUBSTEPS is for a body slower than FAST; a faster one, which only a command far out of [−1, 1] makes, takes more parts, in
// proportion, up to MAX_PARTS. With "saturation" off the error of a period is under 1e-4 mm and 1e-5° for |u| up to U_EXACT, which takes the body from the
// upright to 45° in two periods. Beyond it there is no such promise: the body falls in the first period or so, or, near the largest number there is, the state is not finite.
//
// The mountings. "free": the robot on the floor, held at tilt0 with x = 0 and released at t = 0. "bench": the body is moved by hand, by BENCH's motion, whatever the
// command; what is tested there is the sensors.
//
// The sensors, sampled at the period's start, before the controller runs:
//     A0 = q·round((x − r·θ)/q)              m, the wheels' encoder. It sees the wheel against the body, and is 0 with the robot upright at x = 0
//     A1 = (A0_k − A0_{k−N})/(N·Ts)          m/s, the speed the firmware estimates over N = ESTIMATOR_N samples; before the run nothing moved
//     A2 = atan2(−forward, up)               rad, the tilt an accelerometer at the height hImu gives: gravity and the accelerations, the mean ones of the last period
//     A3 = θ' + bias                         rad/s, the gyroscope
//
//   PLANT_VERSION, FS, PARAMS (each { value, unit, label, note }), GYRO_BIAS (the bias's default, in the same form), DEFAULTS (PARAMS's plain numbers), SWITCHES, DEFAULT_SWITCHES, MOUNTS, ESTIMATOR_N, SUBSTEPS, FAST, MAX_PARTS, U_EXACT
//   paramsOf(given) → the checked numbers;  derived(params) → the constants of the equations, the torque plant { p2, p, k, kpMin }, the speed's cost emf and hStar (see there)
//   accelerations({ v, th, om }, u, { params, switches, push }) → [x'', θ'']                          of the wheel that slides with w's sign, or is held at w = 0
//   advance({ x, v, th, om }, u, h, { params, switches, push, steps }) → { x, v, th, om, fell, stuck }   one stretch of h seconds; fell: the instant θ got to thFall, or null; stuck: s held;
//                                                                                                        steps: the parts, by the body's speed when not given
//   BENCH, benchMotion(t) → { x, v, th, om }
//   balancingRobot({ params, switches, mount, tilt0, gyroBias, seed }) → { reset, sample, advance, state, ... }
//   linearize(params, { backEmf }) → { A, B, C, D }  of [x, v, θ, θ'] about the upright, with no friction, C = x
//   sampledPlant({ params, delay, backEmf, output }) → its exact ZOH plant (core/ss.js discreteTf), output a row over the four states
//   tiltLoop(kp, kd, { params, delay }) → the ZOH plant of kp·θ + kd·θ' by −u, in torque;  tiltResponse(f, { params, delay }) → { re, im } of θ by −u;  dbOf, degOf (in (−360, 0])
import { rng } from "./core/rng.js";
import { zohExact, discreteTf, evalSs } from "./core/ss.js";

export const PLANT_VERSION = 1;
export const FS = 500;                   // Hz. Fixed in this module
export const SUBSTEPS = 4;
export const FAST = 20;                  // rad/s of the body
export const MAX_PARTS = 400;
export const U_EXACT = 1000;             // the largest |u|, with "saturation" off, for which the integration's error is tested
export const ESTIMATOR_N = 10;           // samples of A1's window, 20 ms: one count of the encoder is 0.013 m/s there
export const RAD = Math.PI / 180;

// Labels, as m6-plant.js's: "source" is a published constant or a figure of the maker's sheet; "third-party", a figure that a third party gives for the part;
// "project", a choice of this virtual kit; "estimated", a plausible value that nobody measured.
const entry = (value, unit, label, note) => Object.freeze({ value, unit, label, note });
export const PARAMS = Object.freeze({
  g: entry(9.80665, "m/s²", "source", "standard gravity"),
  mBody: entry(0.8, "kg", "estimated", "the body, with the motors and the battery"),
  l: entry(0.10, "m", "estimated", "from the axle to the body's centre of mass; 0.08 to 0.15 m are plausible"),
  bodyShape: entry(1, "", "estimated", "the body's inertia about its centre of mass over that of a uniform bar of length 2l (0: a point mass)"),
  r: entry(0.040, "m", "project", "the wheels' radius"),
  mWheel: entry(0.050, "kg", "estimated", "each wheel, a uniform disc"),
  jRotor: entry(5e-7, "kg·m²", "estimated", "each motor's rotor; 1e-7 to 1e-6 are plausible"),
  gear: entry(20.4, "", "source", "the gearbox's ratio (Pololu 25D MP 12 V, 20.4:1, as the three figures below)"),
  cpr: entry(48, "", "source", "the encoder's counts per turn of the motor's shaft"),
  vRated: entry(12, "V", "source", "the voltage of the sheet's speed and torque"),
  w0: entry(380 * 2 * Math.PI / 60, "rad/s", "source", "the wheel's speed with no load: 380 rpm (±20 %)"),
  tStall: entry(0.032 * 9.80665, "N·m", "source", "the stall torque of each gearmotor, extrapolated by the maker: 32 kg·mm"),
  vFriction: entry(0.6, "V", "estimated", "the dry friction of a gearmotor, as the voltage that overcomes it; 0.3 to 1 V are plausible"),
  vBus: entry(12, "V", "project", "the voltage the driver switches"),
  hImu: entry(0.04, "m", "project", "the IMU's height over the axle"),
  accNoise: entry(0.005 * 9.80665, "m/s²", "estimated", "the accelerometer's noise, rms, one draw per axis and sample: 5 mg"),
  gyroNoise: entry(0.05 * RAD, "rad/s", "third-party", "the gyroscope's noise, rms, one draw per sample"),
  thFall: entry(45 * RAD, "rad", "project", "the tilt that ends a run"),
  hPush: entry(0.20, "m", "project", "the height of the push over the axle"),
});
export const GYRO_BIAS = entry(1 * RAD, "rad/s", "estimated", "the gyroscope's bias: what a calibration leaves");
export const DEFAULTS = Object.freeze(Object.fromEntries(Object.entries(PARAMS).map(([k, p]) => [k, p.value])));
export const SWITCHES = Object.freeze(["backEmf", "friction", "saturation", "encoder", "noise", "idealImu"]);
export const DEFAULT_SWITCHES = Object.freeze({ backEmf: true, friction: true, saturation: true, encoder: true, noise: true, idealImu: false });
export const MOUNTS = Object.freeze(["free", "bench"]);
// The bench's motion: the body to tilt and back, then the axle by `distance`, each move of the least jerk (its top speed is 1.875·distance/time). Times in s
export const BENCH = Object.freeze({ tilt: 10 * RAD, tiltAt: 1, backAt: 12, tiltTime: 1, moveAt: 15, moveTime: 0.7, distance: 0.15, duration: 20 });

const isNum = v => typeof v === "number" && Number.isFinite(v);
const ZERO_OK = new Set(["bodyShape", "jRotor", "vFriction", "hImu", "accNoise", "gyroNoise", "hPush"]);

// The parameters given over the defaults: positive finite numbers (those of ZERO_OK may be 0), and no name the plant does not have
export function paramsOf(given = {}) {
  for (const k of Object.keys(given)) if (!Object.hasOwn(DEFAULTS, k)) throw new Error(`m7-plant: there is no parameter ${k}`);
  const p = { ...DEFAULTS, ...given };
  for (const k of Object.keys(DEFAULTS)) {
    const zeroOk = ZERO_OK.has(k);
    if (!(isNum(p[k]) && (zeroOk ? p[k] >= 0 : p[k] > 0))) throw new Error(`m7-plant: ${k} must be a ${zeroOk ? "finite number ≥ 0" : "positive finite number"}`);
  }
  if (p.gear < 1) throw new Error("m7-plant: gear is 1 or more");
  if (p.vFriction >= p.vRated) throw new Error("m7-plant: vFriction is under vRated");
  if (p.thFall >= Math.PI / 2) throw new Error("m7-plant: thFall is under 90°");
  return p;
}
function switchesOf(given = {}) {
  for (const k of Object.keys(given)) if (!SWITCHES.includes(k)) throw new Error(`m7-plant: the switches are ${SWITCHES.join(", ")}`);
  const sw = { ...DEFAULT_SWITCHES, ...given };
  for (const k of SWITCHES) if (typeof sw[k] !== "boolean") throw new Error(`m7-plant: the switch ${k} is true or false`);
  return sw;
}

// The numbers of the equations, from checked parameters
function constants(p) {
  const { mBody: M, l, r, gear: N } = p, mw = 2 * p.mWheel, jw = mw * r * r / 2, jr = 2 * p.jRotor, ib = p.bodyShape * M * (2 * l) ** 2 / 12, loaded = p.vRated - p.vFriction;
  const kT = 2 * p.tStall / loaded, K = p.w0 / loaded;
  return { r, ml: M * l, mgl: M * p.g * l, hPush: p.hPush, thFall: p.thFall, ib,
    m11: mw + jw / r ** 2 + M + jr * (N / r) ** 2, m12r: jr * N * (N - 1) / r, m22: ib + M * l * l + jr * (N - 1) ** 2,
    kT, K, tf: kT * p.vFriction, damp: kT / K };                                                                     // N·m/V, rad/s per V, N·m, N·m·s/rad
}

// What the sessions use, about the upright and with no friction:
//   m11, m12, m22, ib            the equations' own, at θ = 0
//   kT, K, tf, torque            N·m/V, (rad/s)/V, N·m, and the torque of u = 1 with "backEmf" off (N·m at the two wheels)
//   p2, p, k, kpMin              θ'' = p²·θ − k·u with "backEmf" off (a torque): p the unstable pole (rad/s), k in rad/s², and the least Kp of u = Kp·θ + Kd·θ', p²/k
//   emf                          the command that a wheel's speed of 1 m/s against the body uses up, 1/(r·K·Vbus), s/m
//   hStar                        the height over the axle where the motors' torque leaves nothing in the accelerometer's sideways reading, x'' + h·θ'' = 0
//   count                        m of A0 for one count of the encoder
export function derived(given) {
  const p = paramsOf(given), c = constants(p), m12 = c.ml - c.m12r, det = c.m11 * c.m22 - m12 * m12, torque = c.kT * p.vRated;
  const p2 = c.m11 * c.mgl / det, k = (c.m11 + m12 / c.r) / det * torque;
  return { m11: c.m11, m12, m22: c.m22, ib: c.ib, kT: c.kT, K: c.K, tf: c.tf, torque, p2, p: Math.sqrt(p2), k, kpMin: p2 / k,
    emf: 1 / (c.r * c.K * p.vBus), hStar: (c.m22 + c.r * m12) / (m12 + c.r * c.m11), count: 2 * Math.PI * p.r / (p.cpr * p.gear) };
}

// ---- the motion ----

const REST = 1e-12;                      // rad/s: what rounding leaves of w = 0

// x'' and θ'' into out[0] and out[1]. mode: the side w slides to, 1 or −1, 0 with no friction, or HELD, with w' = 0. Returns the torque that the friction has to
// give to keep w' = 0 (only for HELD). drive: the motors' torque at w = 0;  damp: what they lose per rad/s
const HELD = 2;
function accel(c, v, th, om, drive, damp, mode, F, out) {
  const cos = Math.cos(th), sin = Math.sin(th), b = c.ml * cos - c.m12r, det = c.m11 * c.m22 - b * b;
  const h1 = c.ml * sin * om * om + F, h2 = c.mgl * sin + F * c.hPush * cos, motor = drive - damp * (v / c.r - om);
  let tau = motor, need = 0;
  if (mode === HELD) {                   // w' = x''/r − θ'' = 0: one row of the inverse of the masses, [g1, g2], over [h1 + τ/r, h2 − τ]
    const g1 = (c.m22 / c.r + b) / det, g2 = -(b / c.r + c.m11) / det;
    tau = -(g1 * h1 + g2 * h2) / (g1 / c.r - g2);
    need = tau - motor;
  } else tau -= c.tf * mode;
  const q1 = h1 + tau / c.r, q2 = h2 - tau;
  out[0] = (c.m22 * q1 - b * q2) / det; out[1] = (c.m11 * q2 - b * q1) / det;
  return need;
}

// The instant in (0, hi] where test turns true (false at 0, true at hi)
function bisect(test, hi) {
  let lo = 0;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (test(m)) hi = m; else lo = m; }
  return hi;
}

const driveOf = (p, c, sw, u) => { const s = sw.saturation ? Math.min(1, Math.max(-1, u)) : u; return c.kT * (sw.backEmf ? p.vBus : p.vRated) * s; };

// The parts of a stretch of h seconds: by the body's speed now, plus what its acceleration now adds in h
function partsOf(c, y, drive, damp, F, h) {
  const a = [0, 0];
  accel(c, y[1], y[2], y[3], drive, damp, 0, F, a);
  const speed = Math.abs(y[3]) + Math.abs(a[1]) * h;
  return speed <= FAST ? SUBSTEPS : speed < FAST * MAX_PARTS / SUBSTEPS ? Math.ceil(SUBSTEPS * speed / FAST) : MAX_PARTS;     // the last one for a speed that is no number too
}

function step(c, y, drive, damp, friction, F, h, steps = partsOf(c, y, drive, damp, F, h)) {
  const a = [0, 0], w = s => s[1] / c.r - s[3], rate = (s, mode) => { accel(c, s[1], s[2], s[3], drive, damp, mode, F, a); return a[0] / c.r - a[1]; };
  const need = s => accel(c, s[1], s[2], s[3], drive, damp, HELD, F, a);
  const needRate = s => {                // N·m/s, along the held motion: a central difference over ±1 µs
    need(s);
    const f = [s[1], a[0], s[3], a[1]], at = q => need(s.map((v, i) => v + q * f[i]));
    return (at(1e-6) - at(-1e-6)) / 2e-6;
  };
  const go = (s, mode, d) => {           // RK4 over d seconds
    const [x, v, th, om] = s;
    accel(c, v, th, om, drive, damp, mode, F, a);
    const v1 = a[0], o1 = a[1], v2 = v + d / 2 * v1, om2 = om + d / 2 * o1;
    accel(c, v2, th + d / 2 * om, om2, drive, damp, mode, F, a);
    const a2 = a[0], o2 = a[1], v3 = v + d / 2 * a2, om3 = om + d / 2 * o2;
    accel(c, v3, th + d / 2 * om2, om3, drive, damp, mode, F, a);
    const a3 = a[0], o3 = a[1], v4 = v + d * a3, om4 = om + d * o3;
    accel(c, v4, th + d * om3, om4, drive, damp, mode, F, a);
    const z = [x + d / 6 * (v + 2 * v2 + 2 * v3 + v4), v + d / 6 * (v1 + 2 * a2 + 2 * a3 + a[0]), th + d / 6 * (om + 2 * om2 + 2 * om3 + om4), om + d / 6 * (o1 + 2 * o2 + 2 * o3 + a[1])];
    if (mode === HELD) z[1] = c.r * z[3];
    return z;
  };
  // the first instant in (0, d] where beyond(state) holds, or null. When speed(state), what drives it there, changes sign on the way, the farthest point is where it turns
  const reached = (s, mode, d, end, beyond, speed) => {
    if (beyond(end)) return bisect(q => beyond(go(s, mode, q)), d);
    const before = speed(s), after = speed(end);
    if (!(before > 0 && after < 0)) return null;
    const turn = bisect(q => speed(go(s, mode, q)) <= 0, d);
    return beyond(go(s, mode, turn)) ? bisect(q => beyond(go(s, mode, q)), turn) : null;
  };
  const part = h / steps;
  let stuck = 0;
  for (let i = 0; i < steps; i++) {
    let left = part;
    // the rounds are two or three; the last one goes to the end of the part whatever it meets, so no time is ever lost
    for (let round = 0; left > 0; round++) {
      const free = round >= 40;
      let mode = 0;
      if (friction) {
        const now = w(y);
        if (Math.abs(now) > REST) mode = Math.sign(now); else { const n = need(y); mode = Math.abs(n) <= c.tf ? HELD : -Math.sign(n); }
      }
      let d = left, z = go(y, mode, d);
      if (mode === HELD) {
        const towards = Math.sign(needRate(y)), t = free ? null : reached(y, HELD, left, z, s => Math.abs(need(s)) > c.tf, s => needRate(s) * towards);
        if (t !== null) { d = t; z = go(y, HELD, d); }
      } else if (mode !== 0 && !free) {
        const t = reached(y, mode, left, z, s => w(s) * mode < 0, s => -rate(s, mode) * mode);
        if (t !== null) { d = t; z = go(y, mode, d); z[1] = c.r * z[3]; }
      }
      const side = Math.sign(z[2]) || 1, fall = reached(y, mode, d, z, s => Math.abs(s[2]) >= c.thFall, s => s[3] * side);
      if (fall !== null) return { y: go(y, mode, fall), stuck: stuck + (mode === HELD ? fall : 0), fell: i * part + (part - left) + fall };
      if (mode === HELD) stuck += d;
      y = z; left = d === left ? 0 : left - d;
    }
  }
  return { y, stuck, fell: null };
}

const pushOf = F => { if (!isNum(F)) throw new Error("m7-plant: push is a finite number (N)"); return F; };
// x'' and θ'' of a state, with the wheel's friction on the side it slides to; at w = 0, held or on the side it lets go to
export function accelerations({ v, th, om }, u, { params, switches, push = 0 } = {}) {
  const p = paramsOf(params), sw = switchesOf(switches), c = constants(p), drive = driveOf(p, c, sw, u), damp = sw.backEmf ? c.damp : 0, out = [0, 0], F = pushOf(push), w = v / c.r - om;
  let mode = 0;
  if (sw.friction) {
    if (Math.abs(w) > REST) mode = Math.sign(w);
    else { const n = accel(c, v, th, om, drive, damp, HELD, F, out); mode = Math.abs(n) <= c.tf ? HELD : -Math.sign(n); }
  }
  accel(c, v, th, om, drive, damp, mode, F, out);
  return out;
}
export function advance({ x, v, th, om }, u, h, { params, switches, push = 0, steps } = {}) {
  const p = paramsOf(params), sw = switchesOf(switches), c = constants(p), r = step(c, [x, v, th, om], driveOf(p, c, sw, u), sw.backEmf ? c.damp : 0, sw.friction, pushOf(push), h, steps), y = r.y;
  return { x: y[0], v: y[1], th: y[2], om: y[3], fell: r.fell, stuck: r.stuck };
}

// ---- the bench ----

// A move of the least jerk, from 0 to 1 in one unit of time: [place, speed]
const move = u => (u <= 0 ? [0, 0] : u >= 1 ? [1, 0] : [u * u * u * (10 - 15 * u + 6 * u * u), 30 * u * u * (1 - u) * (1 - u)]);
export function benchMotion(t) {
  const { tilt, tiltAt, backAt, tiltTime, moveAt, moveTime, distance } = BENCH, there = move((t - tiltAt) / tiltTime), back = move((t - backAt) / tiltTime), go = move((t - moveAt) / moveTime);
  return { x: distance * go[0], v: distance * go[1] / moveTime, th: tilt * (there[0] - back[0]), om: tilt * (there[1] - back[1]) / tiltTime };
}

// ---- the kit ----

// The plant. options: { params (over DEFAULTS), switches (over DEFAULT_SWITCHES), mount ("free" or "bench"), tilt0 (rad, the body held there until t = 0; free only),
// gyroBias (rad/s), seed }.
//   reset({ seed }) back to the start
//   sample() → { a0, a1, a2, a3, x, v, th, om }     the sensors at this sample (call once per period, before advance)
//   advance(u, push) → { ua, fell, stuck }          one period with the command u and the push (N) held; ua: what the motors get, after the limit; NaN on the bench, where they are
//                                                   off;  fell: s into the period, or null, and the state is then that of the fall
export function balancingRobot({ params, switches, mount = "free", tilt0 = 0, gyroBias = GYRO_BIAS.value, seed = 1 } = {}) {
  const p = paramsOf(params), sw = switchesOf(switches), c = constants(p), Ts = 1 / FS, N = ESTIMATOR_N, bench = mount === "bench", count = 2 * Math.PI * p.r / (p.cpr * p.gear), damp = sw.backEmf ? c.damp : 0;
  if (!MOUNTS.includes(mount)) throw new Error(`m7-plant: mount is ${MOUNTS.join(" or ")}`);
  if (!(isNum(tilt0) && Math.abs(tilt0) < p.thFall)) throw new Error("m7-plant: tilt0 is an angle under thFall");
  if (!isNum(gyroBias)) throw new Error("m7-plant: gyroBias is a finite number");
  let y, before, k, noise, history;
  const benchAt = i => { const m = benchMotion(i * Ts); return [m.x, m.v, m.th, m.om]; };
  function imu() {
    const [, v, th, om] = y;
    if (sw.idealImu) return [th, om];
    const cos = Math.cos(th), sin = Math.sin(th), ax = (v - before[0]) / Ts, turn = (om - before[1]) / Ts, draw = s => (sw.noise ? noise.gauss(s) : 0);
    // the specific force in the body's axes
    const forward = ax * cos + p.hImu * turn - p.g * sin + draw(p.accNoise), up = p.g * cos + ax * sin - p.hImu * om * om + draw(p.accNoise);
    return [Math.atan2(-forward, up), om + gyroBias + draw(p.gyroNoise)];
  }
  const plant = {
    params: p, switches: Object.freeze({ ...sw }), mount, Ts,
    reset({ seed: s = seed } = {}) { k = 0; y = bench ? benchAt(0) : [0, 0, tilt0, 0]; before = [y[1], y[3]]; noise = rng(s); history = null; },
    sample() {
      const raw = y[0] - p.r * y[2], a0 = sw.encoder ? count * Math.round(raw / count) : raw;
      if (history) { history.shift(); history.push(a0); } else history = new Array(N + 1).fill(a0);
      const [a2, a3] = imu();
      before = [y[1], y[3]];
      return { a0, a1: (history[N] - history[0]) / (N * Ts), a2, a3, ...plant.state() };
    },
    advance(u, push = 0) {
      if (typeof u !== "number") throw new TypeError("m7-plant: the command is a number");
      k++;
      if (bench) { y = benchAt(k); return { ua: NaN, fell: null, stuck: 0 }; }
      const r = step(c, y, driveOf(p, c, sw, u), damp, sw.friction, pushOf(push), Ts);
      y = r.y;
      return { ua: sw.saturation ? Math.min(1, Math.max(-1, u)) : u, fell: r.fell, stuck: r.stuck };
    },
    state: () => ({ x: y[0], v: y[1], th: y[2], om: y[3] }),
  };
  plant.reset();
  return plant;
}

// ---- the linear model about the upright: small angles, no friction, no limit ----

export function linearize(given, { backEmf = true } = {}) {
  const p = paramsOf(given), c = constants(p), m12 = c.ml - c.m12r, det = c.m11 * c.m22 - m12 * m12;
  const bx = (c.m22 / c.r + m12) / det, bt = -(m12 / c.r + c.m11) / det, gx = -m12 * c.mgl / det, gt = c.m11 * c.mgl / det;       // x'' and θ'' per N·m of τ, and per rad of θ
  const d = backEmf ? c.damp : 0, k = c.kT * (backEmf ? p.vBus : p.vRated);
  return { A: [[0, 1, 0, 0], [0, -bx * d / c.r, gx, bx * d], [0, 0, 0, 1], [0, -bt * d / c.r, gt, bt * d]], B: [0, bx * k, 0, bt * k], C: [1, 0, 0, 0], D: 0 };
}
export const sampledPlant = ({ params, delay = 0, backEmf = true, output = [1, 0, 0, 0] } = {}) => discreteTf(zohExact({ ...linearize(params, { backEmf }), C: output }, 1 / FS), 1 / FS, delay);

// The tilt alone, in torque: θ'' = p²·θ + k·(−u) through its exact ZOH. x and x' do not reach it there. kp·θ + kd·θ' by −u is the loop gain of the law u = kp·θ + kd·θ',
// and θ by −u (kp = 1, kd = 0) is k/(s² − p²): the sign is the one that gives −180° at low frequency, as the double integrator's of the M6
export function tiltLoop(kp, kd, { params, delay = 0 } = {}) {
  const { p2, k } = derived(params);
  return discreteTf(zohExact({ A: [[0, 1], [p2, 0]], B: [0, k], C: [kp, kd], D: 0 }, 1 / FS), 1 / FS, delay);
}
export function tiltResponse(f, { params, delay = 0 } = {}) {
  if (!(isNum(f) && f > 0 && f < FS / 2)) throw new Error(`m7-plant: the frequency is in (0, ${FS / 2}) Hz`);
  return evalSs(tiltLoop(1, 0, { params, delay }), f);
}
export const dbOf = H => 20 * Math.log10(Math.hypot(H.re, H.im));
export const degOf = H => { const a = Math.atan2(H.im, H.re) / RAD; return a > 0 ? a - 360 : a; };       // in (−360, 0]
