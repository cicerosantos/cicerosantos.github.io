// M6, "the ball and beam": the simulation in time, with no page in it. The kits' worker (kit-worker.js, op "simulate") calls run with the Lua host's
// makeController, and the tests call it in node over the same files (tests/control_lab/run_m6_ball_beam.mjs).
//
// The firmware's contract (prelude.lua and lua-controller.js, unchanged: the kit gives the same two channels other meanings):
//     reference(A0)              optional, at the top: ref is the ball's position, in m. reference(A1) is refused: A1 is an estimate, not a quantity to command
//     function control(ref)      once per sample period (50 Hz), at the sensor's sample
//       analogRead(A0)           the ball's position from the middle of the beam, m, as the sensor reads it (m6-plant.js)
//       analogRead(A1)           the velocity the firmware estimates from A0, m/s: the difference over a window of N samples (settings.estimatorN)
//       pwmWrite(u)              the servo's command, in [-1, 1] for ±15° of the beam (the plant clamps it with the switch "saturation" on); u > 0 takes the
//                                ball to x > 0. A register: the last call wins, none keeps the last value, and it starts at 0. Applied from the next sample
//                                with settings.delay = 1 (the default), at once with 0
//       probe("ud", v)           optional: one internal signal for the plot
//     end
// Ts and fs are defined for the file, knob() works as in the other pages. The code is in English, also on the Portuguese page.
//
//   MODULE, PLANT_VERSION, FS, MAX_SAMPLES, DEFAULT_SETTINGS, SETTING_KEYS, LIMITS, SERIES, SETTLE_BAND, EXAMPLES (id → { title, code, settings })
//   checkSettings(settings) → { ok, settings (clean), error }
//   runWith({ controller, settings, params, probeName }) → result     (controller(ref, a0, a1) → u | { d, p }: synchronous, JS or the Lua host's)
//   run({ makeController, src, settings, knobs, params }) → Promise<result>   (makeController: lua-controller.js maker's; knobs: { names, values })
//   unpack(packed, n) → the series by name;   summarize(result) → a flat JSON object
// Settings: the lengths in m, the base's tilt in degrees (tiltDeg), the times in s.
// result: { packed (Float64Array, SERIES.length × n, series after series), n, T, probeName, knobs, kStep, metrics, tail, stopTime, stopSamples, finalX,
//           diverged, saturatedSamples }
// metrics: core/metrics.js stepMetrics on the true position from the step on, the settling within ±SETTLE_BAND of the final value, peakU over the command
//          the servo got; null when the step is not in the run, or in its last samples. A run whose ball touches a stop after the step has no settling and no overshoot
//          (settlingNote "stop"): resting on a stop is not settling. The overshoot is null too when the ball moved less than the band.
// tail:    the last half of the record after the step (of the whole run without one), which is what a settled run has at rest: { from (sample), error (mean of
//          ref − x), swing (max − min of x), uStd, alphaStd (rad) }; null in a diverged run, and in one that ends within STEP_SAMPLES samples of the step
// stopTime: the instant of the first contact with a stop, s, or null
import { ballBeam, FS, PLANT_VERSION, RAD, MAX_ESTIMATOR, SWITCHES, DEFAULT_SWITCHES } from "./m6-plant.js";
import { stepMetrics } from "./core/metrics.js";

export { FS, PLANT_VERSION };
export const MODULE = "M6";
export const SERIES = Object.freeze(["t", "ref", "a0", "a1", "x", "v", "alpha", "u", "ua", "probe"]);
export const MAX_SAMPLES = 3000;           // 60 s
export const SETTLE_BAND = 0.005;          // m
export const SETTING_KEYS = Object.freeze(["duration", "delay", "stepTime", "refFrom", "refTo", "x0", "tiltDeg", "estimatorN", "seed", ...SWITCHES]);
export const DEFAULT_SETTINGS = Object.freeze({ duration: 10, delay: 1, stepTime: 1, refFrom: 0, refTo: 0.1, x0: 0, tiltDeg: 0, estimatorN: 1, seed: 1, ...DEFAULT_SWITCHES });
// The page's domain, [min, max] both included: a file is accepted only if the page could have run it
export const LIMITS = Object.freeze({
  duration: Object.freeze([1, MAX_SAMPLES / FS]),    // s
  ref: Object.freeze([-0.2, 0.2]),                    // m: 5 cm short of the stops
  x0: Object.freeze([-0.2, 0.2]),
  tiltDeg: Object.freeze([-2, 2]),                    // degrees of the base, positive with the x > 0 end down
  estimatorN: Object.freeze([1, MAX_ESTIMATOR]),
  seed: Object.freeze([0, 4294967295]),
});

const STEP_SAMPLES = 5;                    // the least, from the step on, for core/metrics.js

const isNum = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi]) => isNum(v) && v >= lo && v <= hi;

// Whether settings are a run of the page: every key, no other, each of its type and in LIMITS. Missing keys are not filled here.
export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m6-sim: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!(Object.keys(s).length === SETTING_KEYS.length && SETTING_KEYS.every(k => Object.hasOwn(s, k)))) return bad(`the settings are exactly ${SETTING_KEYS.join(", ")}`);
  if (!within(s.duration, LIMITS.duration)) return bad(`duration is from ${LIMITS.duration[0]} to ${LIMITS.duration[1]} s`);
  if (s.delay !== 0 && s.delay !== 1) return bad("delay is 0 or 1 sample");
  // after the end of the run there is no step; so late that its sample is not a whole number is not a time
  if (!(s.stepTime === null || (isNum(s.stepTime) && s.stepTime >= 0 && Number.isSafeInteger(Math.round(s.stepTime * FS))))) return bad("stepTime is null or a time ≥ 0 (s)");
  if (!within(s.refFrom, LIMITS.ref) || !within(s.refTo, LIMITS.ref)) return bad(`refFrom and refTo are from ${LIMITS.ref[0]} to ${LIMITS.ref[1]} m`);
  if (!within(s.x0, LIMITS.x0)) return bad(`x0 is from ${LIMITS.x0[0]} to ${LIMITS.x0[1]} m`);
  if (!within(s.tiltDeg, LIMITS.tiltDeg)) return bad(`tiltDeg is from ${LIMITS.tiltDeg[0]} to ${LIMITS.tiltDeg[1]} degrees`);
  if (!(Number.isInteger(s.estimatorN) && within(s.estimatorN, LIMITS.estimatorN))) return bad(`estimatorN is a whole number from ${LIMITS.estimatorN[0]} to ${LIMITS.estimatorN[1]}`);
  if (!(Number.isInteger(s.seed) && within(s.seed, LIMITS.seed))) return bad("seed is a whole number from 0 to 2^32 − 1");
  for (const k of SWITCHES) if (typeof s[k] !== "boolean") return bad(`${k} is true or false`);
  return { ok: true, settings: Object.fromEntries(SETTING_KEYS.map(k => [k, s[k]])), error: null };
}

const mean = a => a.reduce((t, v) => t + v, 0) / a.length;
const deviation = a => { const m = mean(a); return Math.sqrt(a.reduce((t, v) => t + (v - m) ** 2, 0) / a.length); };

// The run with a synchronous controller(ref, a0, a1) → u (a number) or { d: u, p: the probe's value }
export function runWith({ controller, settings, params, probeName = "" }) {
  const c = checkSettings(settings);
  if (!c.ok) throw new Error(c.error);
  const s = c.settings, T = 1 / FS, n = Math.round(s.duration * FS);
  const plant = ballBeam({ params, estimatorN: s.estimatorN, seed: s.seed, x0: s.x0, tilt: s.tiltDeg * RAD, switches: Object.fromEntries(SWITCHES.map(k => [k, s[k]])) });
  const kStep = s.stepTime === null ? null : Math.round(s.stepTime * FS);
  const packed = new Float64Array(SERIES.length * n).fill(NaN), rec = unpack(packed, n);
  let pending = 0, diverged = false, saturatedSamples = 0, stopSamples = 0, stopTime = null, lastStop = -1;
  for (let k = 0; k < n; k++) {
    const r = kStep !== null && k >= kStep ? s.refTo : s.refFrom, m = plant.sample();
    if (!(Number.isFinite(m.x) && Number.isFinite(m.v) && Number.isFinite(m.alpha))) { diverged = true; break; }
    const out = controller(r, m.a0, m.a1), u = object(out) ? out.d : out;
    if (!isNum(u)) throw new Error(`m6-sim: the controller gave ${u} at sample ${k}`);
    const applied = s.delay ? pending : u, a = plant.advance(applied);
    pending = u;
    if (s.saturation && Math.abs(applied) > 1) saturatedSamples++;
    if (a.hit !== null) { stopTime ??= k * T + a.hit; stopSamples++; lastStop = k; }
    const row = { t: k * T, ref: r, a0: m.a0, a1: m.a1, x: m.x, v: m.v, alpha: m.alpha, u, ua: a.ua, probe: object(out) && isNum(out.p) ? out.p : NaN };
    for (const name of SERIES) rec[name][k] = row[name];
  }
  const { x: finalX } = plant.state();
  if (!Number.isFinite(finalX)) diverged = true;
  // the step is in the run, and leaves the samples that stepMetrics needs: without them there is nothing to say of what came after it, nor of what came before
  const stepped = kStep !== null && kStep < n, measured = stepped && n - kStep >= STEP_SAMPLES, start = stepped ? kStep : 0;
  let metrics = null, tail = null;
  if (!diverged && measured) {
    const from = a => Array.from(a.subarray(kStep));
    const m = stepMetrics({ y: from(rec.a0), yc: from(rec.x), u: from(rec.ua), ref: s.refTo, Ts: T, band: 0, floor: SETTLE_BAND });
    if (lastStop >= kStep) Object.assign(m, { overshoot: null, settled: false, settling: null, settlingSamples: null, settlingNote: "stop" });
    else if (Math.abs(m.final - rec.x[kStep]) <= SETTLE_BAND) m.overshoot = null;
    metrics = m;
  }
  if (!diverged && (measured || !stepped)) {
    const from = start + Math.ceil((n - start) / 2), x = Array.from(rec.x.subarray(from)), err = x.map((v, i) => rec.ref[from + i] - v);
    tail = { from, error: mean(err), swing: Math.max(...x) - Math.min(...x), uStd: deviation(rec.ua.subarray(from)), alphaStd: deviation(rec.alpha.subarray(from)) };
  }
  return { packed, n, T, probeName, knobs: "", kStep, metrics, tail, stopTime, stopSamples, finalX: diverged ? NaN : finalX, diverged, saturatedSamples };
}

// The Lua host's run: makes the controller of src (a fresh Lua state: lua-controller.js) and runs it. An error of the student's code carries `lua`,
// "<sample>|<message>": the host's own (ControllerError), or "0|@refa1" for a file that asks for a reference of the velocity.
export async function run({ makeController, src, settings, knobs, params }) {
  const c = checkSettings(settings);
  if (!c.ok) throw new Error(c.error);
  const made = await makeController(src, { Ts: 1 / FS, fs: FS, knobs });
  if (made.mode === "current") throw Object.assign(new Error("m6-sim: reference(A1): A1 is an estimate, the reference is the position"), { lua: "0|@refa1" });
  made.setDuty(0);
  const result = runWith({ controller: made.controller, settings: c.settings, params });
  return { ...result, probeName: made.probeName(), knobs: made.knobs };
}

// The packed record as named Float64Arrays (views, not copies)
export function unpack(packed, n) {
  return Object.fromEntries(SERIES.map((name, i) => [name, packed.subarray(i * n, (i + 1) * n)]));
}

// The run in one flat object for the page's table and the delivery file: finite numbers or null, booleans and texts. Lengths in m, angles in rad.
export function summarize(r) {
  const num = v => (isNum(v) ? v : null), m = r.metrics ?? {}, t = r.tail ?? {};
  return {
    probeName: r.probeName, diverged: r.diverged, finalX: num(r.finalX), finalError: num(t.error), residualSwing: num(t.swing),
    settled: m.settled === true, settling: num(m.settling), settlingNote: m.settlingNote ?? null, overshoot: num(m.overshoot), stopTime: num(r.stopTime),
    uStd: num(t.uStd), alphaStd: num(t.alphaStd), peakU: num(m.peakU), saturatedSamples: r.saturatedSamples,
  };
}

// ---- the examples (English, also on the Portuguese page), in the order of the lesson. The comments say how the code is made and its units, never what a run
// shows nor why. The gains the sessions ask for start at a neutral value: Kp = Kd = 1 hold the ball and are not the design of any session; BETA = 1 is no
// filter; the cascade starts as that same PD (Kx = Kp/Kd, Kv = Kd) with Ki = 0. test_m6_ball_beam.py runs them with designs. ----

const OPEN_LOOP = `-- Open loop: a constant command. The code never reads the ball.
-- u = 1 tilts the beam by 15 degrees; u > 0 pushes the ball to x > 0.
-- reference(A0): ref is a position, in m. It is only drawn.
reference(A0)
local U0 = knob("U0", 0, -0.2, 0.2)

function control(ref)
  pwmWrite(U0)
end
`;

const PROPORTIONAL = `-- Proportional control: the command is Kp times the position error.
-- reference(A0): ref and A0 are the ball's position, in m.
reference(A0)
local Kp = knob("Kp", 4, 0.5, 20, "1/m", "log")

function control(ref)
  pwmWrite(Kp * (ref - analogRead(A0)))
end
`;

const PD = `-- PD: P acts on the position error, D on the measured velocity (A1).
-- The probe records the D term, ud.
-- reference(A0): ref and A0 are the ball's position, in m; A1 in m/s.
reference(A0)
local Kp = knob("Kp", 1, 0.5, 20, "1/m", "log")
local Kd = knob("Kd", 1.0, 0, 10, "s/m")

function control(ref)
  local ud = -Kd * analogRead(A1)
  probe("ud", ud)
  pwmWrite(Kp * (ref - analogRead(A0)) + ud)
end
`;

const PD_FILTER = `-- PD with a first-order low-pass filter on the measured velocity: at
-- each sample vf moves by BETA of its distance to A1 (1: no filter).
-- The probe records the D term, ud.
-- reference(A0): ref and A0 are the ball's position, in m; A1 in m/s.
reference(A0)
local Kp = knob("Kp", 1, 0.5, 20, "1/m", "log")
local Kd = knob("Kd", 1.0, 0, 10, "s/m")
local BETA = knob("BETA", 1.0, 0.05, 1)
local vf = 0      -- the filtered velocity, m/s

function control(ref)
  vf = vf + BETA * (analogRead(A1) - vf)
  local ud = -Kd * vf
  probe("ud", ud)
  pwmWrite(Kp * (ref - analogRead(A0)) + ud)
end
`;

const CASCADE = `-- Cascade of two loops:
--   outer, P: the position error gives a velocity reference, up to VMAX;
--   inner, PI: the velocity error gives the command.
-- The integral ui waits while the command is at its limit. The probe
-- records ui. BETA filters the measured velocity (1: no filter).
-- reference(A0): ref and A0 are the ball's position, in m; A1 in m/s.
reference(A0)
local Kx = knob("Kx", 1, 0.2, 5, "1/s")
local Kv = knob("Kv", 1.0, 0, 10, "s/m")
local Ki = knob("Ki", 0.0, 0, 10, "1/m")
local BETA = knob("BETA", 1.0, 0.05, 1)
local VMAX = 0.25      -- m/s
local vf = 0           -- the filtered velocity, m/s
local ui = 0           -- the integral, in units of command

function control(ref)
  vf = vf + BETA * (analogRead(A1) - vf)
  local vref = Kx * (ref - analogRead(A0))
  vref = math.max(-VMAX, math.min(VMAX, vref))
  local e = vref - vf
  local u = Kv * e + ui
  probe("ui", ui)
  if not ((u >= 1 and e > 0) or (u <= -1 and e < 0)) then
    ui = ui + Ki * Ts * e
  end
  pwmWrite(u)
end
`;

const example = (en, pt, code, settings) => Object.freeze({ title: Object.freeze({ en, pt }), code, settings: Object.freeze({ ...DEFAULT_SETTINGS, ...settings }) });
export const EXAMPLES = Object.freeze({
  "open-loop": example("Open loop", "Malha aberta", OPEN_LOOP, { duration: 10, stepTime: null, refTo: 0, tiltDeg: 1 }),
  "proportional": example("Proportional", "Proporcional", PROPORTIONAL, { duration: 20, refTo: 0.05 }),
  "pd": example("PD on the measured velocity", "PD com a velocidade medida", PD, { refTo: 0.05 }),
  "pd-filter": example("PD with a filter", "PD com filtro", PD_FILTER, {}),
  "cascade": example("Cascade with integral action", "Cascata com ação integral", CASCADE, { duration: 20, stepTime: 10, tiltDeg: 0.5 }),
});
