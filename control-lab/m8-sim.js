// M8, "the planar drone": the simulation in time, with no page in it. The kits' worker (kit-worker.js, op "simulate") calls run with the Lua host's makeController, and the
// tests call it in node over the same files (tests/control_lab/run_m8_drone.mjs).
//
// The firmware's contract (kit-multi-prelude.lua and kit-multi-controller.js), by the stage of the settings (m8-plant.js):
//     reference(A0)              optional, at the top (the default): ref is an angle, in rad. In the plane also reference(A4): ref is a position, in m
//     function control(ref)      once per sample period (100 Hz), at the sensors' sample
//       analogRead(A0), (A1)     θ (rad, positive with the right end down) and θ' (rad/s)
//       analogRead(A2), (A3)     plane only: the height z (m) and its rate (m/s), a new reading every 20 ms
//       analogRead(A4), (A5)     plane only: the position x (m) and its rate (m/s), the same
//       pwmWrite(PWM1, u)        the command of rotor 1, on the left, in [0, 1] (the plant limits it with the switch "saturation" on); PWM2: rotor 2, on the right. Each
//                                one is a register: the last call wins, none keeps the last value. Applied from the next sample: one sample of delay, fixed
//       probe("sum", v)          optional: up to four internal signals for the plot
//     end
// The registers start at 0 in the seesaw, with the rotors stopped and the arm at rest at theta0, and in the plane at the nominal hover command, the one
// of two rotors with no thrust missing for the total mass, load included, with the rotors already at that speed (with weakPct the first thrust is less than the weight). The height asked for is a constant of the student's code, and no series: the start's, Z0.
//
//   MODULE, PLANT_VERSION, FS, MAX_SAMPLES, DEFAULT_SETTINGS, SETTING_KEYS, UNUSED (stage → the settings that do nothing there), LIMITS, SERIES, STAGES, EXAMPLES (id →
//   { title, code, settings }), SETTLE (the settling band), HOLD_FROM, TAIL (s)
//   checkSettings(settings) → { ok, settings (clean), error }, with { key, args } too, the page's own words, when meanTo is not after meanFrom or one of the
//     two is not the instant of a sample
//   io(settings) → { inputs, outputs, refs } of the stage
//   runWith({ controller, settings, params, ref }) → result     (controller(ref, samples) → { u: [u1, u2], p: [p1, ..., p4] }; ref: "A0" or "A4", what its reference is of)
//   run({ makeController, src, settings, knobs, params }) → Promise<result>   (makeController: kit-multi-controller.js maker's; knobs: { names, values })
//   unpack(packed, n) → the series by name;   summarize(result) → a flat JSON object
// Settings: angles in rad, lengths in m, the load in kg, weakPct in % of rotor 2's thrust, times in s. refTh... is the reference of a code with reference(A0), refX... of one
// with reference(A4); one step for both, at stepTime. meanFrom and meanTo: the window for the mean angle of the summary, of the samples with
// t in [meanFrom, meanTo), kept in the file with the rest. Both are instants of samples, multiples of 1/FS; any other is refused.
// comHeight works in the plane too, but only on the inertia about the centre of mass, and only with a load: the thrusts are along the body's axis and have no moment by it.
// result: { packed (Float64Array, SERIES.length × n, series after series; NaN where the stage or the run has no such series), n, T, stage, ref, end ({ why, t } or null),
//           probeNames, unwritten, knobs, kStep, metrics, tail, final (the state when the run stops), stopTime, stopSamples, meanAngle, diverged, saturatedSamples }
// n: the samples there are: a run that ends has none after its end. end: the drone at the floor, the ceiling, a side, or beyond the largest tilt; the seesaw has none, its
//          stops hold the arm (stopTime: the first contact, s, or null)
// metrics: core/metrics.js stepMetrics on what is commanded, θ or x, true and not as read, from the step to the state when the run stops; the settling within 5 % of the step asked for, or the least of
//          SETTLE; null when the run ended or the step is not in it, or in its last samples. After a contact with a stop there is no settling and no overshoot ("stop")
// tail:    the last TAIL seconds, { from (sample), angle, x (means), errorX (mean of ref − x, with reference(A4)), swing (max − min of what is commanded, `final` included) }; null in a run that
//          ended, and in one that stops within STEP_SAMPLES samples of the step; from the step on when that comes later
import { vehicle, derived, FS, PLANT_VERSION, RAD, STAGES, Z0, SWITCHES, DEFAULT_SWITCHES } from "./m8-plant.js";
import { stepMetrics } from "./core/metrics.js";

export { FS, PLANT_VERSION, STAGES, Z0 };
export const MODULE = "M8";
export const MAX_SAMPLES = 3000;           // 30 s
export const SETTLE = Object.freeze({ share: 0.05, angle: 0.5 * RAD, x: 0.010 });      // of the step asked for, and the least band: rad, m
export const HOLD_FROM = 8;                // s: from here to the end of the run the summary takes the largest distance to the reference
export const TAIL = 2;                     // s
export const SERIES = Object.freeze(["t", "ref_th", "ref_x", "a0", "a1", "a2", "a3", "a4", "a5", "theta", "omega", "z", "vz", "x", "vx", "thrust1", "thrust2", "u1", "ua1", "u2", "ua2",
  "probe1", "probe2", "probe3", "probe4"]);
export const SETTING_KEYS = Object.freeze(["stage", "duration", "stepTime", "refThFrom", "refThTo", "refXFrom", "refXTo", "theta0", "x0", "shift", "comHeight", "weakPct", "load",
  "meanFrom", "meanTo", "seed", ...SWITCHES]);
export const DEFAULT_SETTINGS = Object.freeze({ stage: "seesaw", duration: 8, stepTime: 1, refThFrom: 0, refThTo: 10 * RAD, refXFrom: 0, refXTo: 0, theta0: 0, x0: 0, shift: 0,
  comHeight: 0, weakPct: 0, load: 0, meanFrom: 6, meanTo: 8, seed: 1, ...DEFAULT_SWITCHES });
export const UNUSED = Object.freeze({ seesaw: Object.freeze(["refXFrom", "refXTo", "x0"]), plane: Object.freeze(["theta0"]) });
// The page's domain, [min, max] both included: a file is accepted only if the page could have run it
export const LIMITS = Object.freeze({
  duration: Object.freeze([1, MAX_SAMPLES / FS]),    // s
  time: Object.freeze([0, MAX_SAMPLES / FS]),         // s: the step. At the end of the run or after it there is none, so the longest run is far enough
  refTh: Object.freeze([-30 * RAD, 30 * RAD]),        // rad: 10° short of the stops
  refX: Object.freeze([-0.5, 0.5]),                   // m: 10 cm short of the ends of the travel
  theta0: Object.freeze([-30 * RAD, 30 * RAD]),
  x0: Object.freeze([-0.5, 0.5]),
  shift: Object.freeze([-0.005, 0.005]),              // m
  comHeight: Object.freeze([-0.03, 0.03]),            // m
  weakPct: Object.freeze([0, 20]),
  load: Object.freeze([0, 0.09]),                     // kg
  mean: Object.freeze([0, MAX_SAMPLES / FS]),         // s
  seed: Object.freeze([0, 4294967295]),
});

const PORTS = Object.freeze({
  seesaw: Object.freeze({ inputs: 2, outputs: Object.freeze(["PWM1", "PWM2"]), refs: Object.freeze(["A0"]) }),
  plane: Object.freeze({ inputs: 6, outputs: Object.freeze(["PWM1", "PWM2"]), refs: Object.freeze(["A0", "A4"]) }),
});
const STEP_SAMPLES = 5;                    // the least, from the step on, for core/metrics.js
const SLACK = 1e-9;                        // rad, m: a number of the page turned into rad or m by another order of operations still fits the limits

const isNum = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi], slack = 0) => isNum(v) && v >= lo - slack && v <= hi + slack;

// Whether settings are a run of the page: every key, no other, each of its type and in LIMITS, in both stages: what UNUSED names has to be right too. Missing keys are not filled
export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m8-sim: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!(Object.keys(s).length === SETTING_KEYS.length && SETTING_KEYS.every(k => Object.hasOwn(s, k)))) return bad(`the settings are exactly ${SETTING_KEYS.join(", ")}`);
  if (!STAGES.includes(s.stage)) return bad(`stage is ${STAGES.join(" or ")}`);
  if (!within(s.duration, LIMITS.duration)) return bad(`duration is from ${LIMITS.duration[0]} to ${LIMITS.duration[1]} s`);
  if (!(s.stepTime === null || within(s.stepTime, LIMITS.time))) return bad(`stepTime is null or a time from ${LIMITS.time[0]} to ${LIMITS.time[1]} s`);
  const angle = LIMITS.refTh.map(v => Math.round(v / RAD));
  for (const k of ["refThFrom", "refThTo", "theta0"]) if (!within(s[k], LIMITS.refTh, SLACK)) return bad(`${k} is an angle from ${angle[0]}° to ${angle[1]}° (in rad)`);
  for (const [k, limit, unit] of [["refXFrom", LIMITS.refX, "m"], ["refXTo", LIMITS.refX, "m"], ["x0", LIMITS.x0, "m"], ["shift", LIMITS.shift, "m"], ["comHeight", LIMITS.comHeight, "m"], ["load", LIMITS.load, "kg"]]) {
    if (!within(s[k], limit, SLACK)) return bad(`${k} is from ${limit[0]} to ${limit[1]} ${unit}`);
  }
  if (!within(s.weakPct, LIMITS.weakPct)) return bad(`weakPct is from ${LIMITS.weakPct[0]} to ${LIMITS.weakPct[1]} %`);
  if (!(within(s.meanFrom, LIMITS.mean) && within(s.meanTo, LIMITS.mean))) return bad(`meanFrom and meanTo are times from ${LIMITS.mean[0]} to ${LIMITS.mean[1]} s`);
  // the page's fields, each in its range, may still meet this one: it goes with the key and the numbers of the page's own words
  if (!(Math.round(s.meanTo * FS) > Math.round(s.meanFrom * FS))) return { ...bad("meanTo is later than meanFrom by a sample at least"), key: "m8.err.mean", args: [s.meanFrom, s.meanTo] };
  if (![s.meanFrom, s.meanTo].every(v => Math.abs(v * FS - Math.round(v * FS)) < 1e-6)) return { ...bad("meanFrom and meanTo are instants of samples"), key: "m8.err.meangrid", args: [s.meanFrom, s.meanTo] };
  if (!(Number.isInteger(s.seed) && within(s.seed, LIMITS.seed))) return bad("seed is a whole number from 0 to 2^32 − 1");
  for (const k of SWITCHES) if (typeof s[k] !== "boolean") return bad(`${k} is true or false`);
  const settings = Object.fromEntries(SETTING_KEYS.map(k => [k, s[k]]));
  settings.load = Math.max(0, settings.load);         // the slack is for the comparison only
  return { ok: true, settings, error: null };
}
const clean = settings => { const c = checkSettings(settings); if (!c.ok) throw new Error(c.error); return c.settings; };

// The ports of the settings' stage: what makeController takes as io, for a run and for a declaration alike
export const io = settings => PORTS[clean(settings).stage];

function vehicleOf(s, params) {
  const plane = s.stage === "plane", body = { shift: s.shift, comHeight: s.comHeight, weak: s.weakPct / 100, load: s.load };
  return vehicle({ stage: s.stage, params, body, seed: s.seed, theta0: plane ? 0 : s.theta0, x0: plane ? s.x0 : 0, switches: Object.fromEntries(SWITCHES.map(k => [k, s[k]])) });
}

const mean = (a, from, to) => { let sum = 0; for (let k = from; k < to; k++) sum += a[k]; return sum / (to - from); };
const largest = (a, from, size) => { let most = -Infinity; for (let k = from; k < a.length; k++) most = Math.max(most, size(a[k], k)); return most; };

export function runWith({ controller, settings, params, ref = "A0" }) {
  const s = clean(settings), T = 1 / FS, planned = Math.round(s.duration * FS), plant = vehicleOf(s, params), byX = ref === "A4";
  if (!PORTS[s.stage].refs.includes(ref)) throw new Error(`m8-sim: the stage ${s.stage} has no reference of ${ref}`);
  const kStep = s.stepTime === null ? null : Math.round(s.stepTime * FS), [before, after] = byX ? [s.refXFrom, s.refXTo] : [s.refThFrom, s.refThTo], asked = k => (kStep !== null && k >= kStep ? after : before);
  const rows = [];
  let pending = [...plant.start], end = null, diverged = false, saturatedSamples = 0, stopSamples = 0, stopTime = null, lastStop = -1;
  for (let k = 0; k < planned && !end; k++) {
    const { samples, w1, w2, ...state } = plant.sample();
    if (![w1, w2, ...Object.values(state)].every(Number.isFinite)) { diverged = true; break; }
    const [thrust1, thrust2] = plant.thrusts(), { u, p } = controller(asked(k), samples), a = plant.advance(pending);
    if (!u.every(isNum)) throw new Error(`m8-sim: the controller gave ${u} at sample ${k}`);
    if (a.ua.some((v, i) => v !== pending[i])) saturatedSamples++;
    if (a.hit !== null) { stopTime ??= k * T + a.hit; stopSamples++; lastStop = k; }
    if (a.end) end = { why: a.end.why, t: k * T + a.end.t };
    rows.push({ t: k * T, [byX ? "ref_x" : "ref_th"]: asked(k), ...Object.fromEntries(samples.map((v, i) => ["a" + i, v])), ...state, thrust1, thrust2, u1: u[0], ua1: a.ua[0], u2: u[1], ua2: a.ua[1],
      ...Object.fromEntries(p.map((v, i) => ["probe" + (i + 1), v])) });
    pending = u;
  }
  const n = rows.length, packed = new Float64Array(SERIES.length * n), rec = unpack(packed, n), final = plant.state();
  SERIES.forEach((name, i) => rows.forEach((row, k) => { packed[i * n + k] = row[name] ?? NaN; }));
  if (!Object.values(final).every(Number.isFinite)) diverged = true;
  const whole = !diverged && !end, stepped = kStep !== null && kStep < n, measured = stepped && n - kStep >= STEP_SAMPLES, main = byX ? rec.x : rec.theta, last = byX ? final.x : final.theta;
  let metrics = null, tail = null;
  if (whole && measured) {
    const from = a => Array.from(a.subarray(kStep)), least = byX ? SETTLE.x : SETTLE.angle, y = [...from(main), last];
    const m = stepMetrics({ y, u: [...from(rec.ua1), ...from(rec.ua2)], ref: after, Ts: T, band: 0, floor: Math.max(SETTLE.share * Math.abs(after - before), least) });
    if (lastStop >= kStep) Object.assign(m, { overshoot: null, settled: false, settling: null, settlingSamples: null, settlingNote: "stop" });
    else if (Math.abs(m.final - main[kStep]) <= least) m.overshoot = null;       // it did not move: a share of nothing
    metrics = m;
  }
  if (whole && (measured || !stepped)) {
    const from = Math.max(0, n - Math.round(TAIL * FS), stepped ? kStep : 0), part = [...main.subarray(from), last];
    tail = { from, angle: mean(rec.theta, from, n), x: s.stage === "plane" ? mean(rec.x, from, n) : null, errorX: byX ? mean(rec.ref_x, from, n) - mean(rec.x, from, n) : null, swing: Math.max(...part) - Math.min(...part) };
  }
  const [a, b] = [s.meanFrom, s.meanTo].map(t => Math.round(t * FS));
  return { packed, n, T, stage: s.stage, ref, end, probeNames: [], unwritten: [], knobs: "", kStep, target: stepped ? { before, after } : null, metrics, tail, final, stopTime, stopSamples,
    meanAngle: !diverged && b <= n ? mean(rec.theta, a, b) : null, diverged, saturatedSamples };
}

// The Lua host's run: makes the controller of src (a fresh Lua state), with the registers at the start's commands, and runs it. An error of the student's code carries `lua`
export async function run({ makeController, src, settings, knobs, params }) {
  const s = clean(settings), made = await makeController(src, { Ts: 1 / FS, fs: FS, knobs, io: io(s) });
  made.start([...vehicleOf(s, params).start]);
  const result = runWith({ controller: made.controller, settings: s, params, ref: made.ref });
  return { ...result, probeNames: made.probeNames(), unwritten: made.unwritten(), knobs: made.knobs };
}

// The packed record as named Float64Arrays (views, not copies)
export function unpack(packed, n) {
  return Object.fromEntries(SERIES.map((name, i) => [name, packed.subarray(i * n, (i + 1) * n)]));
}

// The run in one flat object for the page's table and the delivery file: finite numbers or null, booleans and texts. Angles in rad, lengths in m, on the true signals.
//   endWhy, endTime    why and when the run ended, both null for one that got to its duration
//   meanAngle          the mean of θ from settings.meanFrom to meanTo (that sample out), null when the run has not all of it;  tailAngle: over the last TAIL seconds, or
//                      since a step within them, as finalError, swingAngle and swingX
//   peakAngle          the farthest θ after the step, on the side the step goes to (reference(A0), with a step)
//   pastTarget         how far what is commanded went beyond the step's target, on that side, in % of the step asked for, 0 if it never did. Not `overshoot`, which is against
//                      the value where it settles;  pastX: the same in m, with reference(A4)
//   finalError         the reference less x, the mean of the last TAIL seconds;  swingAngle, swingX: max − min of what is commanded there, θ or x: the other one is null
//   holdError          the largest |x − reference| from HOLD_FROM to the end, null in a run that ended or is not that long
//   heightError, minZ  the largest |z − Z0| and the least z of the whole run
// Every largest and least value takes the state in which the run stops too, one period after the last sample of the record; the means are of the samples.
export function summarize(r) {
  const num = v => (isNum(v) ? v : null), m = r.metrics ?? {}, t = r.tail ?? {}, s = unpack(r.packed, r.n), fine = !r.diverged && r.n > 0, byX = r.ref === "A4", whole = fine && !r.end;
  const plane = r.stage === "plane", from = Math.round(HOLD_FROM * FS), step = fine && r.target && r.target.after !== r.target.before ? r.target.after - r.target.before : null, side = Math.sign(step);
  const last = byX ? r.final.x : r.final.theta, far = step === null ? null : Math.max(largest(byX ? s.x : s.theta, r.kStep, y => side * y), side * last), past = far === null ? null : Math.max(0, far - side * r.target.after);
  return {
    stage: r.stage, ref: r.ref, probeNames: r.probeNames.join(", "), unwritten: r.unwritten.join(", "), diverged: r.diverged, endWhy: r.end?.why ?? null, endTime: num(r.end?.t),
    meanAngle: num(r.meanAngle), tailAngle: num(t.angle), peakAngle: byX || far === null ? null : num(side * far), pastTarget: past === null ? null : num(100 * past / Math.abs(step)),
    settled: m.settled === true, settling: num(m.settling), settlingNote: m.settlingNote ?? null, overshoot: num(m.overshoot),
    finalX: plane && fine ? num(r.final.x) : null, finalError: num(t.errorX), swingAngle: byX ? null : num(t.swing), swingX: byX ? num(t.swing) : null, pastX: byX ? past : null,
    holdError: byX && whole && r.n >= from ? num(Math.max(largest(s.x, from, (x, k) => Math.abs(x - s.ref_x[k])), Math.abs(r.final.x - s.ref_x[r.n - 1]))) : null,
    heightError: plane && fine ? num(Math.max(largest(s.z, 0, z => Math.abs(z - Z0)), Math.abs(r.final.z - Z0))) : null, minZ: plane && fine ? num(Math.min(-largest(s.z, 0, z => -z), r.final.z)) : null,
    peakU: num(m.peakU), saturatedSamples: r.saturatedSamples, stopTime: num(r.stopTime),
  };
}

// ---- the examples (English, also on the Portuguese page), in the order of the lesson. The comments say how the code is made and its units, never what a run shows nor why.
// The gains the sessions ask for start at neutral values: Kp = 10 and Kd = 5 cross at 5.3 rad/s, and KpU = 0.03 and KdU = 0.015 at 3.5 rad/s with U0 = 0.5, both under the range
// the first session asks for (on a double integrator, by hand); the position loop, the trim and the integral start at zero. test_m8_drone.py runs them with a design. ----

const VEHICLE = `local J, L = 2.6352e-3, 0.18         -- inertia, kg*m^2; arm, m
local FMAX, UD = 1.5, 0.08           -- N; dead zone of the ESC (0 with
                                     -- the switch "deadzone" off)
`;
const COMMAND = `
-- the command that gives a steady thrust f, in N, to one rotor
local function command(f)
  f = math.max(0, math.min(FMAX, f))
  if f == 0 then return 0 end
  return UD + (1 - UD) * math.sqrt(f / FMAX)
end
`;

const SEESAW_PD = `-- Seesaw: PD on the two commands. Rotor 1 (left) gets U0 + v and
-- rotor 2 (right) gets U0 - v. The probe records v.
-- reference(A0): ref and A0 are the angle, in rad (positive: right end
-- down); A1 is the angular velocity, in rad/s.
reference(A0)
local U0 = knob("U0", 0.5, 0, 1)
local KpU = knob("KpU", 0.03, 0, 0.5, "1/rad")
local KdU = knob("KdU", 0.015, 0, 0.1, "s/rad")

function control(ref)
  local v = KpU * (ref - analogRead(A0)) - KdU * analogRead(A1)
  probe("v", v)
  pwmWrite(PWM1, U0 + v)
  pwmWrite(PWM2, U0 - v)
end
`;

const SEESAW_MIXER = `-- Seesaw: PD with thrust and moment.
--   al: the angular acceleration asked for, in rad/s^2; M = J * al
--   T:  the thrust of the two rotors together, in N: TA up to TSW, TB after
-- TRIM is a constant added to al. The integral, sum, waits while the
-- moment is at the most that T allows. The probes record T and sum.
-- reference(A0): ref and A0 are the angle, in rad; A1 in rad/s.
reference(A0)
local TA = knob("TA", 1.0, 0, 3, "N")
local TB = knob("TB", 1.0, 0, 3, "N")
local Kp = knob("Kp", 10.0, 0, 100, "1/s2")
local Kd = knob("Kd", 5.0, 0, 30, "1/s")
local TRIM = knob("TRIM", 0.0, -5, 5, "rad/s2")
local Ki = knob("Ki", 0.0, 0, 100, "1/s3")
local TSW = 8.0                      -- s
${VEHICLE}local sum = 0                        -- the integral, in rad/s^2
local k = 0                          -- samples since the start
${COMMAND}
function control(ref)
  local T = TA
  if k >= TSW * fs then T = TB end
  k = k + 1
  local e = ref - analogRead(A0)
  local al = Kp * e - Kd * analogRead(A1) + TRIM + sum
  probe("T", T)
  probe("sum", sum)
  local top = L * math.min(T, 2 * FMAX - T) / J
  if not ((al >= top and e > 0) or (al <= -top and e < 0)) then
    sum = sum + Ki * Ts * e
  end
  local M = J * al
  pwmWrite(PWM1, command(T / 2 + M / (2 * L)))
  pwmWrite(PWM2, command(T / 2 - M / (2 * L)))
end
`;

const PLANE_CASCADE = `-- Plane: position over tilt, and height by the total thrust.
--   position:  the error in x asks for a tilt, up to THMAX
--   attitude:  the error in tilt asks for an angular acceleration, al;
--              TRIM is a constant added to it
--   height:    the error in z asks for a thrust, at the constant Z0
-- The probe records the tilt asked for, thref, in rad.
-- reference(A4): ref and A4 are the position x, in m; A5 its velocity.
-- A0, A1: tilt (rad) and its velocity. A2, A3: height and its velocity.
reference(A4)
local Kx = knob("Kx", 0.0, 0, 30, "1/s2")
local Kvx = knob("Kvx", 0.0, 0, 8, "1/s")
local TRIM = knob("TRIM", 0.0, -5, 5, "rad/s2")
local Kp = knob("Kp", 10.0, 0, 100, "1/s2")
local Kd = knob("Kd", 5.0, 0, 30, "1/s")
local THMAX = math.rad(20)
local Kz, Kvz, Z0 = 6, 4.5, 0.6      -- height: 1/s^2, 1/s, m
local mass, g = 0.150, 9.80665       -- kg, m/s^2
${VEHICLE}
local function limit(v, lo, hi) return math.max(lo, math.min(hi, v)) end
${COMMAND}
-- T (N) and M (N*m) to the two rotors. When both do not fit, M is kept
local function mixer(T, M)
  M = limit(M, -L * FMAX, L * FMAX)
  T = limit(T, math.abs(M) / L, 2 * FMAX - math.abs(M) / L)
  pwmWrite(PWM1, command(T / 2 + M / (2 * L)))
  pwmWrite(PWM2, command(T / 2 - M / (2 * L)))
end

function control(ref)
  local th = analogRead(A0)
  local ax = Kx * (ref - analogRead(A4)) - Kvx * analogRead(A5)
  local thref = limit(ax / g, -THMAX, THMAX)
  probe("thref", thref)
  local al = Kp * (thref - th) - Kd * analogRead(A1) + TRIM
  local az = Kz * (Z0 - analogRead(A2)) - Kvz * analogRead(A3)
  mixer(mass * (g + az) / math.cos(th), J * al)
end
`;

const PLANE_TILT = `-- Plane: tilting on command. The code adds to ref its own sequence:
--   from t =     0 s   1 s    1.5 s   2.5 s   3 s
--   tilt         0     +AMP   -AMP    +AMP    0
-- HOLD = 1 closes the height loop; 0 leaves the thrust at the weight.
-- COS = 1 divides the thrust by the cosine of the measured tilt.
-- The probe records the tilt asked for, thref, in rad.
-- reference(A0): ref and A0 are the tilt, in rad (positive: to the
-- right); A1 in rad/s. A2, A3: height, in m, and its velocity.
reference(A0)
local AMP = knob("AMP", 5.0, 0, 15, "deg")
local HOLD = knob("HOLD", 0, 0, 1)
local COS = knob("COS", 0, 0, 1)
local Kp = knob("Kp", 10.0, 0, 100, "1/s2")
local Kd = knob("Kd", 5.0, 0, 30, "1/s")
local Kz, Kvz, Z0 = 6, 4.5, 0.6      -- height: 1/s^2, 1/s, m
local mass, g = 0.150, 9.80665       -- kg, m/s^2
${VEHICLE}local k = 0                          -- samples since the start
${COMMAND}
local function sequence(t)
  if t < 1 * fs or t >= 3 * fs then return 0 end
  if t >= 1.5 * fs and t < 2.5 * fs then return -AMP end
  return AMP
end

function control(ref)
  local th = analogRead(A0)
  local thref = ref + math.rad(sequence(k))
  k = k + 1
  probe("thref", thref)
  local az = 0
  if HOLD == 1 then az = Kz * (Z0 - analogRead(A2)) - Kvz * analogRead(A3) end
  local T = mass * (g + az)
  if COS == 1 then T = T / math.cos(th) end
  local M = J * (Kp * (thref - th) - Kd * analogRead(A1))
  pwmWrite(PWM1, command(T / 2 + M / (2 * L)))
  pwmWrite(PWM2, command(T / 2 - M / (2 * L)))
end
`;

// All with the noise on: it is what the sessions run with. In the page's own defaults it is off
const example = (en, pt, code, settings) => Object.freeze({ title: Object.freeze({ en, pt }), code, settings: Object.freeze({ ...DEFAULT_SETTINGS, noise: true, ...settings }) });
export const EXAMPLES = Object.freeze({
  "seesaw-pd": example("PD on the two commands", "PD nos dois comandos", SEESAW_PD, {}),
  "seesaw-mixer": example("PD with thrust and moment", "PD com empuxo e momento", SEESAW_MIXER, {}),
  "plane-cascade": example("Position over tilt", "Posição sobre inclinação", PLANE_CASCADE, { stage: "plane", duration: 10, stepTime: null, refThTo: 0 }),
  "plane-tilt": example("Tilting on command", "Inclinando por comando", PLANE_TILT, { stage: "plane", duration: 4, stepTime: null, refThTo: 0, x0: -0.4, meanFrom: 1, meanTo: 3 }),
});
