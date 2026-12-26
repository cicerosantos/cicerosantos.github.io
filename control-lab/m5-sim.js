// M5, "the aeropendulum": the simulation in time, with no page in it. The worker (kit-worker.js) calls run with the Lua host's makeController, and the
// tests run it in node over the same files (tests/control_lab/run_m5_aeropendulum.mjs). m6-sim.js exports the same names.
//
// The firmware's contract (prelude.lua and lua-controller.js, unchanged: the arm gives the same two channels other meanings):
//     reference(A0)              optional, at the top (the default): ref is the arm's angle, in rad from the downward vertical. reference(A1) is refused
//                                (REFERENCE_A1): A1 is an estimate made from A0, not a quantity to command
//     function control(ref)      once per sample period (20 ms), at the encoder's sample
//       analogRead(A0)           the angle, rad, as the encoder gives it
//       analogRead(A1)           the velocity the firmware estimates from A0, rad/s: the difference over a window of N samples
//       pwmWrite(u)              the ESC's command, in [0, 1] (the plant limits it with the switch "saturation" on); a register: the last call wins, none keeps
//                                the last value. Applied from the next sample with one sample of delay (settings.delay = 1, the default), at once with 0
//       probe("Ki", k)           optional: one internal signal for the plot
//     end
// The start is settings.theta0: 0 is the arm hanging with the rotor stopped, any other angle is the arm at rest there, held by the command u0 of
// m5-plant.js's equilibrium. The register starts at u0, so the arm stays where it is until the controller writes something else.
//
//   MODULE, PLANT_VERSION, FS, MAX_SAMPLES, SERIES, EXAMPLES (id → { title, code, settings }), DEFAULT_SETTINGS, SETTING_KEYS, LIMITS, REFERENCE_A1
//   checkSettings(settings) → { ok, settings (clean), error }
//   runWith({ controller, settings, params, probeName }) → result       (controller(ref, a0, a1) → u | { d, p }: synchronous, JS or the Lua host's)
//   run({ makeController, src, settings, knobs, params }) → Promise<result>   (makeController: lua-controller.js maker's; knobs: { names, values })
//   unpack(packed, n) → { t, ref, a0, a1, theta, omega, rotor, u, ua, probe };   summarize(result) → a flat object, see below
// result: { packed (Float64Array, SERIES.length × n, series after series), n, T, probeName, knobs, kStep, metrics, diverged, saturatedSamples, stopSamples, u0 }
// metrics: core/metrics.js stepMetrics over the record from the step on, on the true angle (yc, "clean"), with what the firmware read as y, ref the step's
//          target and peakU over the command applied; null when the step is not in the run or the run diverged.
// An error of the student's code is an Error with the property lua ("<sample>|<message>"); any other error is the page's.
import { aeropendulum, RAD, FS, PLANT_VERSION, SWITCHES, DEFAULT_SWITCHES, MAX_ESTIMATOR } from "./m5-plant.js";
import { stepMetrics } from "./core/metrics.js";

export { FS, PLANT_VERSION };
export const MODULE = "M5";
export const SERIES = Object.freeze(["t", "ref", "a0", "a1", "theta", "omega", "rotor", "u", "ua", "probe"]);
export const MAX_SAMPLES = 6000;      // 120 s at 50 Hz
export const SETTING_KEYS = Object.freeze(["duration", "delay", "stepTime", "refFrom", "refTo", "theta0", "estimatorN", "seed", ...SWITCHES]);
// 50 s: the slowest loop of the sessions (Ki 0.10 or 0.11, designed at 60°, at 15°) settles in 19 to 21 s, and core/metrics.js asks for as much again to call
// it settled. The neutral gain the examples start with (0.05) does not get there at 15°
export const DEFAULT_SETTINGS = Object.freeze({ duration: 50, delay: 1, stepTime: 2, refFrom: 15 * RAD, refTo: 20 * RAD, theta0: 15 * RAD, estimatorN: 1, seed: 1,
  ...DEFAULT_SWITCHES });
// The page's domain, [min, max] both included: a file is accepted only if the page could have run it
export const LIMITS = Object.freeze({
  duration: Object.freeze([0.1, 120]),       // s
  ref: Object.freeze([0, 85 * RAD]),         // rad: near 90° the static gain has no limit
  theta0: Object.freeze([0, 85 * RAD]),
  seed: Object.freeze([0, 4294967295]),
});
export const REFERENCE_A1 = "@refa1";        // the message of a reference(A1): a code, as the prelude's, which the page puts in words

const TAIL = 5;                              // s: the summary's window at the end of the run
const PEAK_MIN = 0.1 * RAD;                  // rad: a peak counts when the angle rises and falls by at least this around it
const ANGLE_SLACK = 1e-9;                    // rad: degrees turned into rad by another order of operations still fit the limits

const isNum = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi], slack = 0) => isNum(v) && v >= lo - slack && v <= hi + slack;

// Whether settings are a run of the page: every key, no other, each of its type and in LIMITS. Missing keys are not filled here.
export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m5-sim: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!(Object.keys(s).length === SETTING_KEYS.length && SETTING_KEYS.every(k => Object.hasOwn(s, k)))) return bad(`the settings are exactly ${SETTING_KEYS.join(", ")}`);
  if (!within(s.duration, LIMITS.duration)) return bad(`duration is from ${LIMITS.duration[0]} to ${LIMITS.duration[1]} s`);
  if (s.delay !== 0 && s.delay !== 1) return bad("delay is 0 or 1 sample");
  // after the end of the run there is no step; so late that its sample is not a whole number is not a time
  if (!(s.stepTime === null || (isNum(s.stepTime) && s.stepTime >= 0 && Number.isSafeInteger(Math.round(s.stepTime * FS))))) return bad("stepTime is null or a time ≥ 0 (s)");
  for (const [k, limit] of [["refFrom", LIMITS.ref], ["refTo", LIMITS.ref], ["theta0", LIMITS.theta0]]) {
    if (!within(s[k], limit, ANGLE_SLACK)) return bad(`${k} is an angle from 0 to 85° (${limit[1].toFixed(4)} rad)`);
  }
  if (!(Number.isInteger(s.estimatorN) && s.estimatorN >= 1 && s.estimatorN <= MAX_ESTIMATOR)) return bad(`estimatorN is a whole number from 1 to ${MAX_ESTIMATOR}`);
  if (!(Number.isInteger(s.seed) && within(s.seed, LIMITS.seed))) return bad("seed is a whole number from 0 to 2^32 − 1");
  for (const k of SWITCHES) if (typeof s[k] !== "boolean") return bad(`${k} is true or false`);
  // the slack is for the comparison only: a −1e-10 becomes the 0 it stands for
  const settings = Object.fromEntries(SETTING_KEYS.map(k => [k, s[k]]));
  for (const k of ["refFrom", "refTo", "theta0"]) settings[k] = Math.max(0, settings[k]);
  return { ok: true, settings, error: null };
}

const plantOf = (s, params) => aeropendulum({ params, theta0: s.theta0, estimatorN: s.estimatorN, seed: s.seed,
  switches: { deadzone: s.deadzone, saturation: s.saturation, quantizer: s.quantizer, noise: s.noise } });

// The run with a synchronous controller(ref, a0, a1) → u (a number) or { d: u, p: the probe's value }
export function runWith({ controller, settings, params, probeName = "" }) {
  const c = checkSettings(settings);
  if (!c.ok) throw new Error(c.error);
  const s = c.settings, T = 1 / FS, n = Math.round(s.duration * FS), plant = plantOf(s, params);
  const kStep = s.stepTime === null ? null : Math.round(s.stepTime * FS);
  const packed = new Float64Array(SERIES.length * n).fill(NaN);
  const [cT, cR, cA0, cA1, cTh, cOm, cW, cU, cUa, cP] = SERIES.map((_, i) => i * n);
  let pending = plant.u0, diverged = false, saturated = 0, stops = 0;
  for (let k = 0; k < n; k++) {
    const r = kStep !== null && k >= kStep ? s.refTo : s.refFrom;
    const m = plant.sample();
    if (![m.theta, m.omega, m.rotor].every(Number.isFinite)) { diverged = true; break; }
    const out = controller(r, m.a0, m.a1);
    const u = typeof out === "number" ? out : object(out) ? out.d : NaN;
    if (!Number.isFinite(u)) throw new Error(`m5-sim: the controller gave ${u} at sample ${k}`);
    const applied = s.delay ? pending : u;
    pending = u;
    const a = plant.advance(applied);
    if (a.ua !== applied) saturated++;
    if (a.touched) stops++;
    packed[cT + k] = k * T; packed[cR + k] = r; packed[cA0 + k] = m.a0; packed[cA1 + k] = m.a1;
    packed[cTh + k] = m.theta; packed[cOm + k] = m.omega; packed[cW + k] = m.rotor;
    packed[cU + k] = u; packed[cUa + k] = a.ua; packed[cP + k] = object(out) && isNum(out.p) ? out.p : NaN;
  }
  if (!Object.values(plant.state()).every(Number.isFinite)) diverged = true;
  let metrics = null;
  if (!diverged && kStep !== null && kStep < n - 4) {
    const from = col => Array.from(packed.subarray(col + kStep, col + n));
    metrics = stepMetrics({ y: from(cA0), yc: from(cTh), u: from(cUa), ref: s.refTo, Ts: T });
  }
  return { packed, n, T, probeName, knobs: null, kStep, metrics, diverged, saturatedSamples: saturated, stopSamples: stops, u0: plant.u0 };
}

// The Lua host's run: makes the controller of src (a fresh Lua state: lua-controller.js), with the register at the start's u0, and runs
export async function run({ makeController, src, settings, knobs, params }) {
  const c = checkSettings(settings);
  if (!c.ok) throw new Error(c.error);
  const u0 = plantOf(c.settings, params).u0;
  const made = await makeController(src, { Ts: 1 / FS, fs: FS, knobs });
  if (made.mode === "current") throw Object.assign(new Error("m5-sim: reference(A1) is not available: A1 is an estimate"), { lua: `0|${REFERENCE_A1}` });
  made.setDuty(u0);
  const result = runWith({ controller: made.controller, settings: c.settings, params });
  return { ...result, probeName: made.probeName(), knobs: made.knobs };
}

// The packed record as named Float64Arrays (views, not copies)
export function unpack(packed, n) {
  return Object.fromEntries(SERIES.map((name, i) => [name, packed.subarray(i * n, (i + 1) * n)]));
}

// The times and angles of the peaks (local maxima) of y from sample `from` on. A maximum counts when y rose to it and fell from it by at least PEAK_MIN,
// which leaves out the encoder's steps; the time is refined by the parabola through the three samples around it.
function peaksOf(y, from, T) {
  const peaks = [];
  let rising = false, low = y[from], high = -Infinity, at = from;
  for (let k = from; k < y.length; k++) {
    const v = y[k];
    if (!rising) {
      if (v < low) low = v;
      if (v - low >= PEAK_MIN) { rising = true; high = v; at = k; }
    } else if (v > high) { high = v; at = k; }
    else if (high - v >= PEAK_MIN) {
      const a = y[at - 1], c = y[at + 1], bend = a - 2 * high + c, shift = bend < 0 ? (a - c) / (2 * bend) : 0;
      peaks.push({ t: (at + shift) * T, y: high });
      rising = false; low = v;
    }
  }
  return peaks;
}

// The run in numbers, flat: finite numbers or null, booleans and texts. Angles in rad, on the true angle; commands as applied (ua).
//   The two readings of a local gain: startAngle and startU (the first sample, the arm still at rest) against endAngle and endU (the means over the last 5 s).
//   The two readings of a period: firstPeakTime and lastPeakTime, with peaks the number of maxima from one to the other, both included: the period is
//   (lastPeakTime − firstPeakTime)/(peaks − 1). The student does both divisions.
//   swing is the peak-to-peak angle over the last 5 s: what remains of an oscillation. maxAngle and minAngle are over the run from the step on; peakU is the
//   largest |command| of the whole run. A run shorter than 5 s has its means and its swing over all of it.
//   overshoot (%), settling (s) and error (rad, ref − final) are the step metrics'; overshoot and settling are null when the run did not settle.
export function summarize(result) {
  const { packed, n, T, kStep, metrics: m, diverged } = result, s = unpack(packed, n), num = v => (isNum(v) ? v : null);
  const tail = Math.max(0, n - Math.round(TAIL / T)), from = kStep !== null && kStep < n ? kStep : 0;
  const stats = (x, a) => {
    let sum = 0, lo = Infinity, hi = -Infinity;
    for (let k = a; k < n; k++) { sum += x[k]; if (x[k] < lo) lo = x[k]; if (x[k] > hi) hi = x[k]; }
    return { mean: sum / (n - a), lo, hi };
  };
  const applied = stats(s.ua, 0), peakU = Math.max(Math.abs(applied.lo), Math.abs(applied.hi));      // without the limits a command may be negative
  const end = diverged ? null : { theta: stats(s.theta, tail), u: stats(s.ua, tail), all: stats(s.theta, from), peakU };
  const peaks = diverged ? [] : peaksOf(s.theta, from, T);
  return {
    diverged: diverged === true, settled: m?.settled === true,
    startAngle: num(s.theta[0]), startU: num(s.ua[0]), endAngle: num(end?.theta.mean), endU: num(end?.u.mean),
    lastAngle: diverged ? null : num(s.theta[n - 1]), swing: end ? num(end.theta.hi - end.theta.lo) : null,
    maxAngle: num(end?.all.hi), minAngle: num(end?.all.lo),
    peaks: peaks.length, firstPeakTime: num(peaks[0]?.t), lastPeakTime: num(peaks.at(-1)?.t),
    overshoot: num(m?.overshoot), settling: num(m?.settling), error: num(m?.error),
    peakU: num(end?.peakU), saturatedSamples: result.saturatedSamples, touchedStop: result.stopSamples > 0, stopSamples: result.stopSamples,
    probeName: typeof result.probeName === "string" ? result.probeName : "",
  };
}

// ---- the examples (English, also on the Portuguese page). The comments say how the code is made and its units, never what a run shows nor why. The gains
// the sessions ask for start at a neutral value: 0.05 is stable at 15° and at 60°, and is not half of either limit. The schedule starts with the same value
// in its two rows, which is a fixed gain. test_m5_aeropendulum.py runs them with the gains designed at 15° and at 60°.
//
// How the integral starts without a jump: the prelude gives the code no way to read the register, so at its first sample the firmware works out the command
// that balances the angle it reads (hold), and starts the sum there. It needs no knob to keep in step with the page's start, and an arm that hangs gives 0.
// What is left is the encoder's half step (0.04°) and any error of the formula, which the integral takes out: with the switch "deadzone" off and UD left at
// 0.08 the arm does jump, by 8° at 15° and 15° at 60°.
//
// The integral gains are in 1/(rad·s). Their knobs say 1/rad/s, the same unit: a knob's unit has 8 characters at most (core.lua, MAX_UNIT), and the code is ASCII. ----

const HOLD = `-- hold(angle): a command that balances the weight at that angle, used
-- once, to start the sum without a jump. UD is the ESC's dead zone: set
-- it to 0 when the switch "deadzone" is off. RHO is the weight's torque
-- at 90 degrees over the propeller's largest torque.
local UD = knob("UD", 0.08, 0, 0.2)
local RHO = 0.50995
local function hold(angle)
  if angle <= 0 then return 0 end
  return UD + (1 - UD) * math.sqrt(RHO * math.sin(angle))
end
`;

const OPEN_LOOP = `-- Open loop: a fixed program of commands. The code never reads the arm.
--   from t =   0 s   10 s      20 s      30 s
--   command    U0    U0 + DU   U0 - DU   U0 + DU/2
-- U0 and DU are fractions of the full command (1 is the maximum).
-- reference(A0): ref is an angle, in rad (0 = hanging). It is only drawn.
reference(A0)
local U0 = knob("U0", 0.3, 0, 0.8)
local DU = knob("DU", 0.02, 0, 0.05)
local k = 0      -- samples since the start; fs is the number per second

function control(ref)
  local u = U0
  if k >= 30 * fs then u = U0 + DU / 2
  elseif k >= 20 * fs then u = U0 - DU
  elseif k >= 10 * fs then u = U0 + DU end
  k = k + 1
  pwmWrite(u)
end
`;

const INTEGRAL = `-- Integral control with one fixed gain, Ki, in 1/(rad*s): the command's
-- change per second for each rad of error.
-- reference(A0): ref and A0 are the arm's angle, in rad.
reference(A0)
local Ki = knob("Ki", 0.05, 0.01, 2, "1/rad/s", "log")
${HOLD}local integ     -- the sum, in units of command; empty until the first sample

function control(ref)
  local y = analogRead(A0)
  if not integ then integ = hold(y) end
  local u = integ
  local e = ref - y
  -- anti-windup: at a limit of [0, 1], do not integrate further out
  if not ((u >= 1 and e > 0) or (u <= 0 and e < 0)) then
    integ = integ + Ki * Ts * e
  end
  pwmWrite(u)
end
`;

const SCHEDULED = `-- Integral control with the gain read from a table of two rows:
--   KI15 at 15 degrees and KI60 at 60 degrees, in 1/(rad*s),
-- a straight line between them, and the nearest row outside.
-- BY_REF = 0 reads the table at the measured angle, 1 at ref.
-- The probe records the gain in use.
-- reference(A0): ref and A0 are the arm's angle, in rad.
reference(A0)
local KI15 = knob("KI15", 0.05, 0.01, 2, "1/rad/s", "log")
local KI60 = knob("KI60", 0.05, 0.01, 2, "1/rad/s", "log")
local BY_REF = knob("BY_REF", 0, 0, 1)
${HOLD}local integ     -- the sum, in units of command; empty until the first sample

local function gain(deg)
  local s = (deg - 15) / (60 - 15)
  s = math.max(0, math.min(1, s))
  return KI15 + s * (KI60 - KI15)
end

function control(ref)
  local y = analogRead(A0)
  if not integ then integ = hold(y) end
  local Ki = gain(math.deg(BY_REF == 1 and ref or y))
  probe("Ki", Ki)
  local u = integ
  local e = ref - y
  -- anti-windup: at a limit of [0, 1], do not integrate further out
  if not ((u >= 1 and e > 0) or (u <= 0 and e < 0)) then
    integ = integ + Ki * Ts * e
  end
  pwmWrite(u)
end
`;

const PI_D = `-- PI-D with fixed gains: P and I act on the error, D on the measured
-- velocity (A1). Kp is in 1/rad, Ki in 1/(rad*s) and Kd in s/rad.
-- reference(A0): ref and A0 are the arm's angle, in rad; A1 in rad/s.
reference(A0)
local Kp = knob("Kp", 0.15, 0, 1, "1/rad")
local Ki = knob("Ki", 1.1, 0, 3, "1/rad/s")
local Kd = knob("Kd", 0.07, 0, 0.3, "s/rad")
${HOLD}local integ     -- the sum, in units of command; empty until the first sample

function control(ref)
  local y = analogRead(A0)
  local e = ref - y
  if not integ then integ = hold(y) - Kp * e end
  local u = Kp * e + integ - Kd * analogRead(A1)
  -- anti-windup: at a limit of [0, 1], do not integrate further out
  if not ((u >= 1 and e > 0) or (u <= 0 and e < 0)) then
    integ = integ + Ki * Ts * e
  end
  pwmWrite(u)
end
`;

const example = (en, pt, code, settings) => Object.freeze({ title: Object.freeze({ en, pt }), code, settings: Object.freeze({ ...DEFAULT_SETTINGS, ...settings }) });
export const EXAMPLES = Object.freeze({
  // from hanging; the step time marks the first change of the command, from which the summary looks for peaks
  "open-loop": example("Open loop, several commands", "Malha aberta, vários comandos", OPEN_LOOP, { duration: 40, stepTime: 10, refTo: 15 * RAD, theta0: 0 }),
  integral: example("Integral, fixed gain", "Integral com ganho fixo", INTEGRAL, {}),
  scheduled: example("Integral, scheduled gain", "Integral com ganho escalonado", SCHEDULED, {}),
  "pi-d": example("PI-D, fixed gains", "PI-D com ganhos fixos", PI_D, { duration: 20 }),
});
