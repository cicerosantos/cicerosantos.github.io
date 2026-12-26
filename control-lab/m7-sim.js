// M7, "the self-balancing robot": the simulation in time, with no page in it. The kits' worker (kit-worker.js, op "simulate") calls run with the makeController of
// kit-multi-controller.js, and the tests call it in node over the same files (tests/control_lab/run_m7_balancing_robot.mjs).
//
// The firmware's contract (kit-multi-prelude.lua), with this kit's ports, io(settings): four channels, one output.
//     reference(A0)              optional, at the top: ref is the robot's position, in m. No other channel takes one
//     function control(ref)      once per sample period (500 Hz), at the sensors' sample
//       analogRead(A0)           the wheels' position, m, by the encoder;  A1: their speed, m/s, over 20 ms (m7-plant.js, "The sensors")
//       analogRead(A2)           the tilt by the accelerometer, rad;  A3: the tilt's rate by the gyroscope, rad/s
//       pwmWrite(u)              the motors' command, in [-1, 1] (the plant clamps it with the switch "saturation" on); u > 0 takes the wheels to x > 0.
//                                pwmWrite(PWM1, u) is the same. A register: it keeps its value until written, and starts at 0. Applied settings.delay samples later (0 to 10)
//       probe("th", v)           optional: up to four signals for the plots. On the bench, the one named PROBE is read against the true tilt
//     end
//
//   MODULE, PLANT_VERSION, FS, MAX_SAMPLES, DEFAULT_SETTINGS, SETTING_KEYS, LIMITS, UNUSED, SERIES, READINGS (the windows of the readings), PROBE, EXAMPLES (id → { title, code, settings })
//   checkSettings(settings) → { ok, settings (clean), error };   io(settings) → { inputs, outputs, refs };   drawsNoise(settings) → boolean
//   runWith({ controller, settings, params, probeNames }) → result     (controller(ref, [a0, a1, a2, a3]) → { u: [u], p: [p1, ...] }: synchronous, JS or the Lua host's; probeNames() its probes)
//   run({ makeController, src, settings, knobs, params }) → Promise<result>   (makeController: kit-multi-controller.js maker's; knobs: { names, values })
//   unpack(packed, n) → the series by name;   summarize(result) → a flat JSON object
// Settings: lengths in m, tilt0Deg in degrees, biasDeg in degrees/s, push in N, times in s. pushTime null: no push; stepTime null, or refTo equal to refFrom: no step (ref stays at refFrom).
// On the bench the motion is m7-plant.js's BENCH: tilt0Deg, the push, "backEmf", "friction", "saturation" and the command itself change nothing in it.
// result: { packed (Float64Array, SERIES.length × n, series after series), n, T, ref (the reference's channel), end, probeNames, unwritten, knobs, kStep, metrics, tail, bench, tilt, peaks,
//           finalX, finalV, diverged, saturatedSamples }
// end:     null for a run that got to its duration; { why: "fell", t } for one whose tilt got to 45°: the last sample is the one before it, finalX and finalV are the fall's own
// metrics: after the step of the reference, on the true position: { past (how far beyond the new reference it went, ≥ 0), back (how far the other way it went first, in the first READINGS.back s,
//          ≥ 0), backTime (s from the step until x is again what it was at the step, or null when it never went back or is not there yet) }; null with no step in the run
// tail:    the last READINGS.tail s of a run that got to its end and is longer than that, with no step in them: { from (sample), error (mean of ref − x), swing (max − min of x), speed (mean) }.
//          tail.late, the largest |ref − x| from READINGS.late s to the end, has its own rule: no step after that instant. A part that cannot be read is null
// bench:   on the bench, of the filter's error, the probe PROBE less the true tilt: { rest, move }; null without that probe, or before the window ends
//            rest   its mean from 8 to 12 s (READINGS.rest), with the body tilted and still
//            move   its largest change from 15 to 17 s (READINGS.move), in size, from its own mean from 14.5 to 15 s (READINGS.before), just before the axle moves. That mean is
//                   what the bias leaves; without it the reading is the error that the acceleration adds. It is not the largest error of the window: with the bias's part
//                   included the two would partly cancel at a small time constant, and the bias would hide the other at a large one
// tilt:    { start, end, peak (largest |θ|), band (the instant from which |θ| stays under READINGS.band, or null) };   peaks: { u, uLate (from READINGS.settle s on), v }, of the command asked for and the speed
import { balancingRobot, FS, PLANT_VERSION, RAD, MOUNTS, SWITCHES, DEFAULT_SWITCHES, GYRO_BIAS } from "./m7-plant.js";

export { FS, PLANT_VERSION };
export const MODULE = "M7";
export const SERIES = Object.freeze(["t", "ref_x", "a0", "a1", "a2", "a3", "x", "v", "th", "om", "u1", "ua1", "probe1", "probe2", "probe3", "probe4"]);
export const MAX_SAMPLES = 15000;          // 30 s
export const PROBE = "th";
// The windows of the readings: s, and rad for the band
export const READINGS = Object.freeze({ tail: 10, late: 12, settle: 1, back: 1, band: 0.1 * RAD, rest: Object.freeze([8, 12]), before: Object.freeze([14.5, 15]), move: Object.freeze([15, 17]) });
export const PUSH_TIME = 0.1;              // s: how long the push lasts
export const SETTING_KEYS = Object.freeze(["mount", "duration", "delay", "stepTime", "refFrom", "refTo", "tilt0Deg", "biasDeg", "push", "pushTime", "seed", ...SWITCHES]);
export const DEFAULT_SETTINGS = Object.freeze({ mount: "free", duration: 20, delay: 1, stepTime: 5, refFrom: 0, refTo: 0.3, tilt0Deg: 2, biasDeg: GYRO_BIAS.value / RAD, push: 2, pushTime: null, seed: 1, ...DEFAULT_SWITCHES });
// The page's domain, [min, max] both included: a file is accepted only if the page could have run it
export const LIMITS = Object.freeze({
  duration: Object.freeze([1, MAX_SAMPLES / FS]),    // s
  delay: Object.freeze([0, 10]),                      // samples
  ref: Object.freeze([-0.5, 0.5]),                    // m
  tilt0Deg: Object.freeze([-20, 20]),                 // beyond it the wheels would need more grip than a floor gives
  biasDeg: Object.freeze([-5, 5]),
  push: Object.freeze([-6, 6]),                       // N, for PUSH_TIME at the plant's hPush
  time: Object.freeze([0, MAX_SAMPLES / FS]),         // s: the step and the push. At the end of the run or after it they have no effect, so the longest run is far enough
  seed: Object.freeze([0, 4294967295]),
});
// What does nothing on the bench, whatever its value (kit-page.js, "UNUSED"): the page takes these out of the form, and a file has their defaults there. Two more do nothing on it,
// "backEmf" and "friction", and are not here: the example "tilt-filter" goes to both mountings with its own values of them. The page says that the motors are off on the bench
export const UNUSED = Object.freeze({ bench: Object.freeze(["delay", "tilt0Deg", "push", "pushTime", "saturation"]) });
const IO = Object.freeze({ inputs: 4, outputs: Object.freeze(["PWM1"]), refs: Object.freeze(["A0"]) });

const isNum = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi]) => isNum(v) && v >= lo && v <= hi;
const instant = v => v === null || within(v, LIMITS.time);

// Whether settings are a run of the page: every key, no other, each of its type and in LIMITS. Missing keys are not filled here.
export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m7-sim: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!(Object.keys(s).length === SETTING_KEYS.length && SETTING_KEYS.every(k => Object.hasOwn(s, k)))) return bad(`the settings are exactly ${SETTING_KEYS.join(", ")}`);
  if (!MOUNTS.includes(s.mount)) return bad(`mount is ${MOUNTS.join(" or ")}`);
  if (!within(s.duration, LIMITS.duration)) return bad(`duration is from ${LIMITS.duration[0]} to ${LIMITS.duration[1]} s`);
  for (const k of ["delay", "seed"]) if (!(Number.isInteger(s[k]) && within(s[k], LIMITS[k]))) return bad(`${k} is a whole number from ${LIMITS[k][0]} to ${LIMITS[k][1]}`);
  for (const k of ["stepTime", "pushTime"]) if (!instant(s[k])) return bad(`${k} is null or a time from ${LIMITS.time[0]} to ${LIMITS.time[1]} s`);
  for (const k of ["refFrom", "refTo"]) if (!within(s[k], LIMITS.ref)) return bad(`${k} is from ${LIMITS.ref[0]} to ${LIMITS.ref[1]} m`);
  for (const [k, unit] of [["tilt0Deg", "degrees"], ["biasDeg", "degrees/s"], ["push", "N"]]) if (!within(s[k], LIMITS[k])) return bad(`${k} is from ${LIMITS[k][0]} to ${LIMITS[k][1]} ${unit}`);
  for (const k of SWITCHES) if (typeof s[k] !== "boolean") return bad(`${k} is true or false`);
  return { ok: true, settings: Object.fromEntries(SETTING_KEYS.map(k => [k, s[k]])), error: null };
}
const settingsOf = settings => { const c = checkSettings(settings); if (!c.ok) throw new Error(c.error); return c.settings; };

// Whether a run with these settings takes draws of the noise (kit-delivery.js): the ideal IMU takes none, with the switch "noise" on or off
export const drawsNoise = settings => settings.noise && !settings.idealImu;

// The ports: the same in both mountings
export function io(settings) { settingsOf(settings); return IO; }

const largest = (a, from = 0, to = a.length) => { let m = 0; for (let k = from; k < to; k++) m = Math.max(m, Math.abs(a[k])); return m; };
const mean = (f, from, to) => { let s = 0; for (let k = from; k < to; k++) s += f(k); return s / (to - from); };
const at = t => Math.round(t * FS);

// ---- the readings of a record: rec, the series; n, its samples; end, the plant's state after the last one ----

// The state after the last sample counts as the place n: at tEnd, which is inside the last period when the robot fell
function stepReadings(rec, n, kStep, { refFrom, refTo }, end, tEnd) {
  if (kStep === null || kStep >= n) return null;
  const way = Math.sign(refTo - refFrom), x = k => (k < n ? rec.x[k] : end.x), t = k => (k < n ? k / FS : tEnd), y = k => (x(k) - x(kStep)) * way;
  let past = 0, low = kStep;
  for (let k = kStep; k <= n; k++) past = Math.max(past, (x(k) - refTo) * way);
  for (let k = kStep; k <= Math.min(n, kStep + at(READINGS.back)); k++) if (y(k) < y(low)) low = k;
  let k = low;
  while (k <= n && y(k) < 0) k++;
  return { past, back: Math.max(0, -y(low)), backTime: low > kStep && k <= n ? t(k) - y(k) / (y(k) - y(k - 1)) * (t(k) - t(k - 1)) - t(kStep) : null };
}

function tailReadings(rec, n, kStep, end) {
  const from = n - at(READINGS.tail), late = at(READINGS.late), quiet = since => kStep === null || kStep >= n || kStep <= since, out = { from: null, error: null, swing: null, speed: null, late: null };
  if (from > 0 && quiet(from)) {
    let lo = end.x, hi = end.x;
    for (let k = from; k < n; k++) { lo = Math.min(lo, rec.x[k]); hi = Math.max(hi, rec.x[k]); }
    Object.assign(out, { from, error: mean(k => rec.ref_x[k] - rec.x[k], from, n), swing: hi - lo, speed: (end.x - rec.x[from]) / ((n - from) / FS) });
  }
  if (late < n && quiet(late)) { out.late = Math.abs(rec.ref_x[n - 1] - end.x); for (let k = late; k < n; k++) out.late = Math.max(out.late, Math.abs(rec.ref_x[k] - rec.x[k])); }
  return out;
}

function benchReadings(rec, n, names) {
  const i = names.indexOf(PROBE), none = { rest: null, move: null };
  if (i < 0) return none;
  const probe = rec["probe" + (i + 1)], error = k => probe[k] - rec.th[k], over = ([a, b]) => (at(b) <= n ? mean(error, at(a), at(b)) : NaN), rest = over(READINGS.rest), before = over(READINGS.before), [a, b] = READINGS.move.map(at);
  let move = b <= n ? 0 : NaN;
  if (b <= n) for (let k = a; k < b; k++) move = Math.max(move, Math.abs(error(k) - before));
  return { rest: isNum(rest) ? rest : null, move: isNum(move) ? move : null };           // a sample with no probe has NaN there, and the window is then not read
}

function tiltReadings(rec, n, end, whole) {
  let from = n;
  if (whole && Math.abs(end.th) < READINGS.band) while (from > 0 && Math.abs(rec.th[from - 1]) < READINGS.band) from--;
  return { start: rec.th[0], end: end.th, peak: Math.max(largest(rec.th), Math.abs(end.th)), band: from < n ? from / FS : null };
}

// The run with a synchronous controller(ref, samples) → { u: [u], p: [the probes' values, NaN for none] }
export function runWith({ controller, settings, params, probeNames = () => [] }) {
  const s = settingsOf(settings), T = 1 / FS, planned = Math.round(s.duration * FS), bench = s.mount === "bench";
  const plant = balancingRobot({ params, mount: s.mount, tilt0: s.tilt0Deg * RAD, gyroBias: s.biasDeg * RAD, seed: s.seed, switches: Object.fromEntries(SWITCHES.map(k => [k, s[k]])) });
  const kStep = s.stepTime === null || s.refTo === s.refFrom ? null : at(s.stepTime), kPush = s.pushTime === null || s.push === 0 ? Infinity : at(s.pushTime);
  const full = new Float64Array(SERIES.length * planned).fill(NaN), all = unpack(full, planned), waiting = new Array(s.delay).fill(0);
  let n = 0, end = null, diverged = false, saturatedSamples = 0;
  while (n < planned && !end && !diverged) {
    const k = n, r = kStep !== null && k >= kStep ? s.refTo : s.refFrom, m = plant.sample(), { u: [u], p = [] } = controller(r, [m.a0, m.a1, m.a2, m.a3]);
    if (!isNum(u)) throw new Error(`m7-sim: the controller gave ${u} at sample ${k}`);
    waiting.push(u);
    const applied = waiting.shift(), a = plant.advance(applied, k >= kPush && k < kPush + at(PUSH_TIME) ? s.push : 0), next = plant.state();
    if (!bench && s.saturation && Math.abs(applied) > 1) saturatedSamples++;
    const row = { t: k * T, ref_x: r, a0: m.a0, a1: m.a1, a2: m.a2, a3: m.a3, x: m.x, v: m.v, th: m.th, om: m.om, u1: u, ua1: a.ua, probe1: p[0] ?? NaN, probe2: p[1] ?? NaN, probe3: p[2] ?? NaN, probe4: p[3] ?? NaN };
    for (const name of SERIES) all[name][k] = row[name];
    n++;
    if (a.fell !== null) end = { why: "fell", t: k * T + a.fell };
    if (!Object.values(next).every(Number.isFinite)) diverged = true;
  }
  const packed = n === planned ? full : new Float64Array(SERIES.length * n), rec = unpack(packed, n), last = plant.state(), names = [...probeNames()];
  if (n < planned) for (const name of SERIES) rec[name].set(all[name].subarray(0, n));
  const whole = !end && !diverged, free = !diverged && !bench;
  return { packed, n, T, ref: "A0", end, probeNames: names, unwritten: [], knobs: "", kStep,
    metrics: free ? stepReadings(rec, n, kStep, s, last, end ? end.t : n * T) : null, tail: free && whole ? tailReadings(rec, n, kStep, last) : null, bench: bench ? benchReadings(rec, n, names) : null,
    tilt: free ? tiltReadings(rec, n, last, whole) : null, peaks: diverged ? null : { u: largest(rec.u1), uLate: n > at(READINGS.settle) ? largest(rec.u1, at(READINGS.settle)) : null, v: bench ? null : Math.max(largest(rec.v), Math.abs(last.v)) },
    finalX: diverged ? NaN : last.x, finalV: diverged ? NaN : last.v, diverged, saturatedSamples };
}

// The Lua host's run: makes the controller of src (a fresh Lua state: kit-multi-controller.js) and runs it. An error of the student's code carries `lua`, "<sample>|<message>"
export async function run({ makeController, src, settings, knobs, params }) {
  const s = settingsOf(settings), made = await makeController(src, { Ts: 1 / FS, fs: FS, knobs, io: io(s) });
  made.start([0]);
  const result = runWith({ controller: made.controller, settings: s, params, probeNames: made.probeNames });
  return { ...result, ref: made.ref, unwritten: made.unwritten(), knobs: made.knobs };
}

// The packed record as named Float64Arrays (views, not copies)
export function unpack(packed, n) {
  return Object.fromEntries(SERIES.map((name, i) => [name, packed.subarray(i * n, (i + 1) * n)]));
}

// The run in one flat object for the page's table and the delivery file: finite numbers or null, booleans and texts. Lengths in m, angles in rad, times in s.
export function summarize(r) {
  const num = v => (isNum(v) ? v : null), m = r.metrics ?? {}, t = r.tail ?? {}, b = r.bench ?? {}, th = r.tilt ?? {}, p = r.peaks ?? {};
  return {
    endWhy: r.end?.why ?? null, endTime: num(r.end?.t), diverged: r.diverged, probeNames: r.probeNames.join(", "), unwritten: r.unwritten.join(", "),
    tiltStart: num(th.start), tiltEnd: num(th.end), tiltPeak: num(th.peak), tiltBandTime: num(th.band),
    finalX: num(r.finalX), finalV: num(r.finalV), peakV: num(p.v), tailError: num(t.error), tailSwing: num(t.swing), tailSpeed: num(t.speed), lateError: num(t.late),
    past: num(m.past), back: num(m.back), backTime: num(m.backTime), benchRest: num(b.rest), benchMove: num(b.move),
    peakU: num(p.u), peakULate: num(p.uLate), saturatedSamples: r.saturatedSamples,
  };
}

// ---- the examples (English, also on the Portuguese page), in the order of the lesson. The comments say how the code is made and its units, never what a run shows nor
// why. The gains the sessions ask for start at zero; the cascade starts with the tilt's proportional term alone. test_m7_balancing_robot.py runs them with designs. ----

const TILT_PD = `-- PD on the tilt: P acts on the tilt (A2), D on its rate (A3).
-- u > 0 drives the wheels towards x > 0, the side of a positive tilt.
-- A2 in rad, A3 in rad/s. reference(A0): ref is a position, in m.
reference(A0)
local Kp = knob("Kp", 0.0, 0.0, 10.0, "1/rad")
local Kd = knob("Kd", 0.0, 0.0, 1.0, "s/rad")

function control(ref)
  pwmWrite(Kp * analogRead(A2) + Kd * analogRead(A3))
end
`;

const TILT_PD_SPEED = `-- PD on the tilt, plus a term on the wheels' speed (A1).
-- A1 in m/s, A2 in rad, A3 in rad/s. The probe records that term, uw.
-- reference(A0): ref is a position, in m.
reference(A0)
local Kp = knob("Kp", 0.0, 0.0, 10.0, "1/rad")
local Kd = knob("Kd", 0.0, 0.0, 1.0, "s/rad")
local Kw = knob("Kw", 0.0, 0.0, 2.0, "s/m")

function control(ref)
  local uw = Kw * analogRead(A1)
  probe("uw", uw)
  pwmWrite(Kp * analogRead(A2) + Kd * analogRead(A3) + uw)
end
`;

const TILT_FILTER = `-- The tilt from two sensors: at each sample the gyroscope (A3) moves the
-- estimate th, and the accelerometer (A2) corrects it with the time
-- constant TAU. It starts at the first reading of the accelerometer.
-- The probe records th. The command is a PD on th, plus the speed's term.
-- A1 in m/s, A2 and th in rad, A3 in rad/s.
reference(A0)
local Kp = knob("Kp", 0.0, 0.0, 10.0, "1/rad")
local Kd = knob("Kd", 0.0, 0.0, 1.0, "s/rad")
local Kw = knob("Kw", 0.0, 0.0, 2.0, "s/m")
local TAU = knob("TAU", 0.0, 0.0, 10.0, "s")
local a = TAU / (TAU + Ts)
local th = nil        -- the estimated tilt, rad

function control(ref)
  local acc, gyro = analogRead(A2), analogRead(A3)
  th = th or acc
  th = a * (th + Ts * gyro) + (1 - a) * acc
  probe("th", th)
  pwmWrite(Kp * th + Kd * gyro + Kw * analogRead(A1))
end
`;

const CASCADE = `-- Cascade of three loops:
--   position: its error gives a speed reference, vref, up to VMAX;
--   speed:    its error gives a tilt reference, thref, up to THMAX;
--   tilt:     a PD on the estimated tilt gives the command.
-- UC is added to the command, with its sign, against the dry friction.
-- The probes record the estimated tilt, th, and its reference, thref.
-- A0 and ref in m, A1 in m/s, A2 in rad, A3 in rad/s.
reference(A0)
local Kp = knob("Kp", 1.0, 0.0, 20.0, "1/rad")
local Kd = knob("Kd", 0.0, 0.0, 1.0, "s/rad")
local Kv = knob("Kv", 0.0, 0.0, 1.0, "rad s/m")
local Kx = knob("Kx", 0.0, 0.0, 5.0, "1/s")
local TAU = knob("TAU", 0.0, 0.0, 10.0, "s")
local VMAX = 0.4                    -- m/s
local THMAX = 10 * math.pi / 180    -- rad
local UC = 0.05                     -- command
local a = TAU / (TAU + Ts)
local th = nil                      -- the estimated tilt, rad

local function limit(v, m) return math.max(-m, math.min(m, v)) end

function control(ref)
  local acc, gyro = analogRead(A2), analogRead(A3)
  th = th or acc
  th = a * (th + Ts * gyro) + (1 - a) * acc
  local vref = limit(Kx * (ref - analogRead(A0)), VMAX)
  local thref = limit(Kv * (vref - analogRead(A1)), THMAX)
  local u = Kp * (th - thref) + Kd * gyro
  if u > 0 then u = u + UC elseif u < 0 then u = u - UC end
  probe("th", th)
  probe("thref", thref)
  pwmWrite(u)
end
`;

const example = (en, pt, code, settings) => Object.freeze({ title: Object.freeze({ en, pt }), code, settings: Object.freeze({ ...DEFAULT_SETTINGS, ...settings }) });
const FIRST = { duration: 5, tilt0Deg: 1, stepTime: null, refTo: 0, friction: false, encoder: false, noise: false, idealImu: true };
export const EXAMPLES = Object.freeze({
  "tilt-pd": example("PD on the tilt", "PD na inclinação", TILT_PD, { ...FIRST, backEmf: false }),
  "tilt-pd-speed": example("PD with a wheel-speed term", "PD com termo de velocidade das rodas", TILT_PD_SPEED, FIRST),
  "tilt-filter": example("Tilt from two sensors", "Inclinação por dois sensores", TILT_FILTER, { mount: "bench", stepTime: null, refTo: 0, friction: false }),
  "cascade": example("Cascade: position, speed, tilt", "Cascata: x, velocidade, inclinação", CASCADE, {}),
});
