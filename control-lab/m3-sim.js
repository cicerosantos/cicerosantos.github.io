// M3, "the DC motor": the simulation in time, with no page in it. The worker (m3-worker.js, op "simulate") runs runMotor with the Lua host's
// makeController, and the tests run it in node over the same files (tests/control_lab/run_m3_motor.mjs).
//
// The firmware's contract (prelude.lua and lua-controller.js, unchanged: the motor gives the same two channels other meanings):
//     reference(A1)              at the top: ref is a velocity, in rad/s at the output shaft ("velocity"); reference(A0), the default: ref is a
//                                position, in rad at the output ("position"); reference(A0) with a read of A1 in the run is the "cascade"
//     function control(ref)      once per sample period, at the encoder's sample
//       analogRead(A0)           the output's angle, rad, as the encoder counts it (m3-plant.js: whole counts; the true angle with the switch "encoder" off)
//       analogRead(A1)           the velocity the firmware estimates from A0, rad/s: the difference over a window of N samples (N = 1: the simple difference)
//       pwmWrite(u)              the H bridge's duty, in [-1, 1] (the plant clamps it with the switch "saturation" on); a register: the last call wins, none
//                                keeps the last value, and it starts at 0. Applied from the next sample with one sample of delay (settings.delay = 1, the
//                                default), at once with 0
//       probe("wref", w)         optional: one internal signal for the plot (the cascade's velocity reference)
//     end
// Ts and fs are defined for the file, knob() works as in the other pages. The code is in English, also on the Portuguese page.
//
//   DEFAULT_SETTINGS, SETTING_KEYS, LIMITS, MAX_SAMPLES, SERIES, EXAMPLES (id → { title, mode, code, settings }), MODES
//   checkSettings(settings) → { ok, settings (clean), error }
//   runMotorWith({ controller, mode, settings, params }) → result     (controller(ref, a0, a1) → u | { d, p }: synchronous, JS or the Lua host's)
//   runMotor({ makeController, src, settings, knobs, params }) → Promise<result>   (makeController: lua-controller.js maker's; knobs: { names, values })
//   unpack(packed, n) → { t, ref, a0, a1, theta, omega, u, ua, probe }
// result: { packed (Float64Array, SERIES.length × n, series after series), n, T, mode, probeName, knobs, kStep, metrics, diverged, saturatedSamples,
//           stuckSamples, finalTheta, finalOmega }
// metrics: core/metrics.js stepMetrics over the record from the step on, on the true value of the controlled quantity (ω in "velocity", θ otherwise; yc,
//          "clean"), with what the firmware read as y, ref the step's target and peakU over the duty applied; null when the step is not in the run.
import { motorPlant, paramsOf, SWITCHES, MAX_ESTIMATOR } from "./m3-plant.js";
import { stepMetrics } from "./core/metrics.js";

export const MODES = Object.freeze(["velocity", "position", "cascade"]);
export const SERIES = Object.freeze(["t", "ref", "a0", "a1", "theta", "omega", "u", "ua", "probe"]);
export const MAX_SAMPLES = 20000;
export const SETTING_KEYS = Object.freeze(["fs", "duration", "delay", "stepTime", "refFrom", "refTo", "loadTime", "loadTorque", "estimatorN", "seed",
  ...SWITCHES]);
export const DEFAULT_SETTINGS = Object.freeze({ fs: 200, duration: 1, delay: 1, stepTime: 0.1, refFrom: 0, refTo: 10, loadTime: null, loadTorque: 0,
  estimatorN: 1, seed: 1, deadzone: true, saturation: true, encoder: true, noise: false });
// The page's domain, [min, max] both included: a file is accepted only if the page could have run it (m3-delivery.js uses the same)
export const LIMITS = Object.freeze({
  fs: Object.freeze([100, 1000]),            // Hz: kits.md's 200 to 1000 Hz, and half of the lowest
  duration: Object.freeze([0.05, 20]),       // s
  ref: Object.freeze([-100, 100]),           // rad/s (velocity) or rad (position, cascade)
  loadTorque: Object.freeze([-0.6, 0.6]),    // N·m at the output: up to about the sheet's stall torque
  seed: Object.freeze([0, 4294967295]),
});

const isNum = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi]) => isNum(v) && v >= lo && v <= hi;

// Whether settings are a run of the page: every key, no other, each of its type and in LIMITS. Missing keys are not filled here (m3-delivery's build does it).
export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m3-sim: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!(Object.keys(s).length === SETTING_KEYS.length && SETTING_KEYS.every(k => Object.hasOwn(s, k)))) return bad(`the settings are exactly ${SETTING_KEYS.join(", ")}`);
  if (!within(s.fs, LIMITS.fs)) return bad(`fs is a rate from ${LIMITS.fs[0]} to ${LIMITS.fs[1]} Hz`);
  if (!within(s.duration, LIMITS.duration)) return bad(`duration is from ${LIMITS.duration[0]} to ${LIMITS.duration[1]} s`);
  const n = Math.round(s.duration * s.fs);
  if (!(n >= 4 && n <= MAX_SAMPLES)) return bad(`the run has ${n} samples: from 4 to ${MAX_SAMPLES}`);
  if (s.delay !== 0 && s.delay !== 1) return bad("delay is 0 or 1 sample");
  if (!(s.stepTime === null || (isNum(s.stepTime) && s.stepTime >= 0))) return bad("stepTime is null or a time ≥ 0 (s)");
  if (!within(s.refFrom, LIMITS.ref) || !within(s.refTo, LIMITS.ref)) return bad(`refFrom and refTo are from ${LIMITS.ref[0]} to ${LIMITS.ref[1]}`);
  if (!(s.loadTime === null || (isNum(s.loadTime) && s.loadTime >= 0))) return bad("loadTime is null or a time ≥ 0 (s)");
  if (!within(s.loadTorque, LIMITS.loadTorque)) return bad(`loadTorque is from ${LIMITS.loadTorque[0]} to ${LIMITS.loadTorque[1]} N·m`);
  if (!(Number.isInteger(s.estimatorN) && s.estimatorN >= 1 && s.estimatorN <= MAX_ESTIMATOR)) return bad(`estimatorN is a whole number from 1 to ${MAX_ESTIMATOR}`);
  if (!(Number.isInteger(s.seed) && within(s.seed, LIMITS.seed))) return bad("seed is a whole number from 0 to 2^32 − 1");
  for (const k of SWITCHES) if (typeof s[k] !== "boolean") return bad(`${k} is true or false`);
  return { ok: true, settings: Object.fromEntries(SETTING_KEYS.map(k => [k, s[k]])), error: null };
}

// The run with a synchronous controller(ref, a0, a1) → u (a number) or { d: u, p: the probe's value }. mode: one of MODES (the Lua host's reading of the code).
export function runMotorWith({ controller, mode = "velocity", settings, params, probeName = "" }) {
  if (!MODES.includes(mode)) throw new Error(`m3-sim: mode is one of ${MODES.join(", ")}`);
  const c = checkSettings(settings);
  if (!c.ok) throw new Error(c.error);
  const s = c.settings, T = 1 / s.fs, n = Math.round(s.duration * s.fs);
  const plant = motorPlant({ params: paramsOf(params), fs: s.fs, estimatorN: s.estimatorN, seed: s.seed,
    switches: { deadzone: s.deadzone, saturation: s.saturation, encoder: s.encoder, noise: s.noise } });
  const kStep = s.stepTime === null ? null : Math.round(s.stepTime * s.fs);
  const kLoad = s.loadTime === null ? null : Math.round(s.loadTime * s.fs);
  const packed = new Float64Array(SERIES.length * n).fill(NaN);
  const col = name => SERIES.indexOf(name) * n;
  const [cT, cR, cA0, cA1, cTh, cW, cU, cUa, cP] = SERIES.map(col);
  let pending = 0, diverged = false, saturated = 0, stuck = 0;
  for (let k = 0; k < n; k++) {
    const r = kStep !== null && k >= kStep ? s.refTo : s.refFrom;
    const m = plant.sample();
    if (!(Number.isFinite(m.theta) && Number.isFinite(m.omega))) { diverged = true; break; }
    const out = controller(r, m.a0, m.a1);
    const u = typeof out === "number" ? out : out && typeof out === "object" ? out.d : NaN;
    if (!Number.isFinite(u)) throw new Error(`m3-sim: the controller gave ${u} at sample ${k}`);
    const applied = s.delay ? pending : u;
    pending = u;
    const torque = kLoad !== null && k >= kLoad ? s.loadTorque : 0;
    const a = plant.advance(applied, torque);
    if (s.saturation && Math.abs(applied) > 1) saturated++;
    if (a.stuck) stuck++;
    packed[cT + k] = k * T; packed[cR + k] = r; packed[cA0 + k] = m.a0; packed[cA1 + k] = m.a1; packed[cTh + k] = m.theta; packed[cW + k] = m.omega;
    packed[cU + k] = u; packed[cUa + k] = a.ua; packed[cP + k] = typeof out === "object" && out && isNum(out.p) ? out.p : NaN;
  }
  const x = plant.state();
  if (!(Number.isFinite(x.theta) && Number.isFinite(x.omega))) diverged = true;
  let metrics = null;
  if (!diverged && kStep !== null && kStep < n - 4) {
    const velocity = mode === "velocity";
    const yc = Array.from(packed.subarray((velocity ? cW : cTh) + kStep, (velocity ? cW : cTh) + n));
    const y = Array.from(packed.subarray((velocity ? cA1 : cA0) + kStep, (velocity ? cA1 : cA0) + n));
    const u = Array.from(packed.subarray(cUa + kStep, cUa + n));
    metrics = stepMetrics({ y, yc, u, ref: s.refTo, Ts: T });
  }
  return { packed, n, T, mode, probeName, kStep, metrics, diverged, saturatedSamples: saturated, stuckSamples: stuck,
    finalTheta: diverged ? NaN : x.theta, finalOmega: diverged ? NaN : x.omega };
}

// The Lua host's run: makes the controller of src (a fresh Lua state: lua-controller.js), reads its mode, runs, and names the cascade.
// The Lua's "current" (reference(A1)) is the velocity; "voltage" (reference(A0), the default) the position, and the cascade when the code read A1.
export async function runMotor({ makeController, src, settings, knobs, params }) {
  const c = checkSettings(settings);
  if (!c.ok) throw new Error(c.error);
  const made = await makeController(src, { Ts: 1 / c.settings.fs, fs: c.settings.fs, knobs });
  made.setDuty(0);
  const base = made.mode === "current" ? "velocity" : "position";
  const result = runMotorWith({ controller: made.controller, mode: base, settings: c.settings, params });
  const mode = base === "position" && made.readsA1() ? "cascade" : base;
  return { ...result, mode, probeName: made.probeName(), knobs: made.knobs };
}

// The packed record as named Float64Arrays (views, not copies)
export function unpack(packed, n) {
  return Object.fromEntries(SERIES.map((name, i) => [name, packed.subarray(i * n, (i + 1) * n)]));
}

// ---- the examples (English, also on the Portuguese page). The gains come from the plant's own model (m3-plant.js): the duty → ω gain Kd = 18.74 rad/s and
// τ = 20 ms. The velocity PI puts its zero on the plant's pole (Ki/Kp = 1/τ) and the crossover at Kp·Kd/τ = 40 rad/s by design (Kp = 0.043): the delays of the
// loop (one sample of computation, the estimate's half sample and the ZOH's) are not in that figure. ----

const VELOCITY_PI = `-- Velocity PI on the encoder's estimate, for the DC motor.
-- reference(A1): ref and A1 are the output shaft's velocity, rad/s.
-- The zero of the PI sits on the motor's pole (Ki = Kp / tau, with
-- tau = 20 ms) and Kp sets the crossover near Kp * 18.74 / tau.
-- No anti-windup: in saturation the integrator keeps growing.
reference(A1)
local Kp = knob("Kp", 0.043, 0.005, 0.3, "", "log")
local Ki = Kp / 0.020
local integ = 0

function control(ref)
  local e = ref - analogRead(A1)
  local u = Kp * e + integ
  integ = integ + Ki * Ts * e
  pwmWrite(u)
end
`;

const VELOCITY_PI_AW = `-- The same velocity PI with anti-windup by clamping: the duty is
-- limited to [-1, 1] and the integrator stops when the output is
-- saturated and the error would push it further.
-- reference(A1): ref and A1 are in rad/s at the output shaft.
reference(A1)
local Kp = knob("Kp", 0.043, 0.005, 0.3, "", "log")
local Ki = Kp / 0.020
local UMAX = 1
local integ = 0

function control(ref)
  local e = ref - analogRead(A1)
  local u = Kp * e + integ
  if u > UMAX then
    u = UMAX
    if e < 0 then integ = integ + Ki * Ts * e end
  elseif u < -UMAX then
    u = -UMAX
    if e > 0 then integ = integ + Ki * Ts * e end
  else
    integ = integ + Ki * Ts * e
  end
  pwmWrite(u)
end
`;

const POSITION_CASCADE = `-- Position by cascade: an outer P on the angle (A0) gives the
-- velocity reference of the inner PI (A1), which is the velocity
-- example with anti-windup. The outer loop is slower than the inner
-- one (Kpos well below the inner crossover). The velocity reference
-- is limited to WMAX and drawn with probe.
-- reference(A0): ref and A0 are the output shaft's angle, in rad.
reference(A0)
local Kpos = knob("Kpos", 8, 1, 30, "1/s", "log")
local Kp = knob("Kp", 0.043, 0.005, 0.3, "", "log")
local Ki = Kp / 0.020
local WMAX = 15
local integ = 0

function control(ref)
  local wref = Kpos * (ref - analogRead(A0))
  wref = math.max(-WMAX, math.min(WMAX, wref))
  probe("wref", wref)
  local e = wref - analogRead(A1)
  local u = Kp * e + integ
  if u > 1 then
    u = 1
    if e < 0 then integ = integ + Ki * Ts * e end
  elseif u < -1 then
    u = -1
    if e > 0 then integ = integ + Ki * Ts * e end
  else
    integ = integ + Ki * Ts * e
  end
  pwmWrite(u)
end
`;

export const EXAMPLES = Object.freeze({
  "velocity-pi": Object.freeze({ title: { en: "Velocity PI", pt: "PI de velocidade" }, mode: "velocity", code: VELOCITY_PI,
    settings: Object.freeze({ ...DEFAULT_SETTINGS, refTo: 10 }) }),
  "velocity-pi-aw": Object.freeze({ title: { en: "Velocity PI with anti-windup", pt: "PI de velocidade com anti-windup" }, mode: "velocity", code: VELOCITY_PI_AW,
    settings: Object.freeze({ ...DEFAULT_SETTINGS, refTo: 10 }) }),
  "position-cascade": Object.freeze({ title: { en: "Position by cascade", pt: "Posição em cascata" }, mode: "cascade", code: POSITION_CASCADE,
    settings: Object.freeze({ ...DEFAULT_SETTINGS, duration: 1.5, refTo: Math.PI }) }),
});
