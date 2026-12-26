// M9, "from the digital twin to the kit": the runs in time, with no page in it. The page's worker calls runLua and runKitLua with the Lua host's makeController,
// and the tests call them in node over the same files (tests/control_lab/run_m9_plant.mjs).
//
// The controller's contract is the M3's (m3-sim.js; prelude.lua and lua-controller.js unchanged): reference(A1) for a velocity in rad/s or reference(A0) for an
// angle in rad, control(ref) once per sample, analogRead(A0) the angle by the encoder, analogRead(A1) the velocity estimated from it, pwmWrite(u) the duty in
// [-1, 1], probe(name, value) one signal for the plot. The firmware clamps the duty to [-1, 1] and applies it `delay` samples later (m9-plant.js).
//
// A run is a PROFILE: a list of stretches { kind, time (s), ... }, one after the other, from rest at the angle 0:
//     { kind: "open", volts }  or  { kind: "open", u }     open loop; volts goes to the duty by the MEASURED supply, volts / settings.measured
//     { kind: "speed", ref }                               the controller, with a velocity reference (rad/s)
//     { kind: "position", ref }                            the controller, with an angle reference (rad)
//     { kind: "stop" }                                     a stop by command, armed (D27), with what a firmware has: its command, its delay and the counts. The duty goes down by
//                                                          STOP.slew V/s to STOP.floor V and stays there until the counts of a whole STOP.window, with that voltage already on the
//                                                          motor, tell a mean speed below STOP.speed; then it is 0. It takes no notice of a1. A brake that the stretch before
//                                                          had already asked for is not undone
//     { kind: "disarm" }                                   both inputs low: the shaft runs free. The end of a test and every fault are this. The last stretch alone:
//                                                          the kit arms with the shaft at rest, and no profile can tell that it is (D26)
//     any of them with supply: V                           the supply's true voltage from this stretch on; the measured one stays as it was
// The firmware runs the open, stop and disarm stretches by itself: the controller is called in the closed-loop ones alone, which are all of one kind.
//
// Why the 0 of a stop comes below STOP.speed. With the floor on the motor and the shaft turning to the side s (1 or −1), only what is along the motion makes the speed grow:
//     τ·d|ω|/dt = −|ω| + K·(s·v + s·n − F) ≤ −|ω| + K·(|v| + 3 · 0.2 V − 0.2 V)
// for the kit's ripple at its limit (RIPPLE_LIMIT, m9-plant.js) and a friction of 0.2 V or more. A floor against the motion (s·v < 0) only slows the shaft. |v| is at most
// 0.8 V · 13.2 / 10.8 = 0.978 V, the true supply being up to 13.2/10.8 of the measured one (CALIBRATION.declaredSupply's two ends), and the current limit only takes from it. So, for K up to
// 20 % over the sheet's, a speed above 1.2 · 1.562 rad/s per V · 1.378 V = 2.58 rad/s falls and one below does not get past it, nor does it after the shaft turns back; the PWM's step adds
// 0.007 at the most. The window lets 20 counts through, at 200 Hz and at 1 kHz: less than 21 counts of angle, by the encoder's edges, in 19.9 ms or more, by the clock's variation at its two
// ends. That is a mean below 2.95 rad/s, so at some instant of the window |ω| was below it (0, if the shaft turned back there), and it is below 3 from there on, while the 0 waits for its
// delay too. With the 0 on the motor the brake is then below 0.443 A, for K and R 20 % under the sheet's.
// The current of the RAMP has no such bound. At 200 Hz and at 1 kHz, the two rates it was looked at, from rest, one command held and then the stop, it stays below 0.44 A (K and R ±20 %, τ up to
// 36 ms, a true supply up to 5 % over the measured one, 0.3 V of friction or more). It is not guaranteed at another rate of LIMITS.fs (at 100 Hz one of those motors got to 0.461 A), nor when the stretch before is already braking near 0.45 A (from 0.44995 A the ramp's first step made 0.45026 A), nor with a supply further from
// the measured one or less friction: at 13.2/10.8 and 0.2 V, with the ripple at its limit all along, it gets to 0.52 A.
// All this is of the simulated kit. On the real motor it holds only if the real ripple, as a voltage, fits in those 0.6 V: to be measured.
//
// Two results, by who may see them:
//     the twin's (runWith, runLua) has every series, the current among them (TWIN_SERIES);
//     the simulated kit's (runKit, runKitLua) has what the firmware records and nothing else (LOG_SERIES): t_us, count, ref, u (after the clamp), flags (FLAGS: 1 the bridge armed, 2 the
//     controller running, 4 its command applied at 1 or -1, whoever cut it there).
// Whatever compares the two reads the log's columns, which both have. The simulated kit's parameters come from its case number, and no result carries them.
//
//   CALIBRATION       every size the calibration set: the cases, the kit's effects, the two ladders, the held-out record, the speed estimator, and the criteria's limits (m9-criteria.js)
//   caseOf(n) → { id, type, seed, motor, tauLater };   kitOf(n, session, run) → { motor, effects, seed };   SESSIONS, TYPES
//   checkProfile(profile) → { ok, profile, error };   startsOf(profile, fs) → the first sample of each stretch, and the number of samples
//   ladder({ levels, hold, down, rest, sides, repeats }) → profile;   ladderBounds(spec, fs) → [[k0, k1], ...] of its repetitions;   reserved() → profile
//   runWith({ controller, profile, motor, effects, settings }) → result;   runLua({ makeController, src, knobs, profile, motor, effects, settings }) → Promise<result>
//   runKit({ caseId, session, run, controller, profile, settings }) → result;   runKitLua({ ..., makeController, src, knobs }) → Promise<result>
//   readSupply(n) → what a multimeter reads on the simulated kit's supply, V
//   logOf(result), seriesOf(result) → the named series (views);   speedPi(gains), positionCascade(gains) → controllers in JS, the same sums as the Lua's
//   speedOf(count, Ts, estimator), startTime, timeTo, finalDuty, finalSpeed, overshoot, lagCounts, angleGap, arrival, currentPeaks: the readings (below)
// settings: { fs (Hz), estimatorN (the firmware's own window for A1), measured (V), seed }
import { kitPlant, DEFAULT_MOTOR } from "./m9-plant.js";
import { derived, MAX_ESTIMATOR } from "./m3-plant.js";
import { piController } from "./m3-measure.js";
import { rng } from "./core/rng.js";

export const LOG_SERIES = Object.freeze(["t_us", "count", "ref", "u", "flags"]);
export const TWIN_SERIES = Object.freeze([...LOG_SERIES, "a0", "a1", "asked", "ua", "probe", "theta", "omega", "i", "drive", "brake"]);
// The log's flags, all known to a firmware: the bridge armed; the controller running in this stretch; the command applied is at 1 or at -1 in the closed loop, whoever cut it there, the
// controller's own code or the limit after it (so a code that limits its u has the same flag as one that does not). A fault and a late loop are the firmware's alone, and no run here sets
// them. The current limit is not one: the DRV8871 does not tell
export const FLAGS = Object.freeze({ armed: 1, loop: 2, clamped: 4, fault: 8, late: 16 });
export const KINDS = Object.freeze(["open", "speed", "position", "stop", "disarm"]);
export const STOP = Object.freeze({ speed: 3, slew: 50, floor: 0.8, window: 0.020 });      // rad/s and V/s (D27); V and s
export const MAX_SAMPLES = 20000;
export const DEFAULT_SETTINGS = Object.freeze({ fs: 200, estimatorN: 1, measured: DEFAULT_MOTOR.supply, seed: 1 });
export const LIMITS = Object.freeze({
  fs: Object.freeze([100, 1000]), stretches: 200, volts: Object.freeze([-15, 15]), u: Object.freeze([-1, 1]), speed: Object.freeze([-20, 20]), position: Object.freeze([-20, 20]),
  supply: Object.freeze([5, 15]), seed: Object.freeze([0, 4294967295]), caseId: Object.freeze([0, 999999]),
});
export const TYPES = Object.freeze(["K-ace", "K-rea", "K-rec"]);
export const SESSIONS = Object.freeze([1, 2, 3, 4]);             // 4 is the transfer
export const COUNT = derived().qTheta;                          // rad of the output per count

// ---- The calibration of the sessions: every size chosen on simulated cases and confirmed on others (2026-12-24). None was measured on a motor: the bench phase goes over them. ----
const range = (lo, hi) => Object.freeze([lo, hi]);
export const CALIBRATION = Object.freeze({
  // the motor of a case, by its number: K and R over the sheet's; the friction of the two directions is the drawn one ± half of the drawn difference; ilim is the driver's own average limit, A.
  // The supply starts at the first tenth of a volt from which the PI left as it was is out of the transfer's lagRatio in more than 95 of 100 cases that all have it, in each type (at 10.8 V it was 93 in two)
  motor: Object.freeze({ K: range(0.8, 1.2), R: range(1, 1), tau: range(0.012, 0.020), friction: range(0.3, 0.7), difference: range(0.05, 0.2), supply: range(10.9, 13.2), ilim: range(0.39, 0.45) }),
  // what the student is not told: the volts the friction at rest has over the running one, and τ from the second session on over the first one's
  types: Object.freeze({ "K-ace": Object.freeze({ stick: 0.05, tauLater: 1 }), "K-rea": Object.freeze({ stick: 0, tauLater: 2 }), "K-rec": Object.freeze({ stick: 1.2, tauLater: 1 }) }),
  effects: Object.freeze({ delay: 1, jitter: 50e-6, pwmBits: 11, minPulse: 0.016, ripple: 0.2, rippleHold: 0.005 }),
  // the two ready ladders of the first session: `ladder` is the one taken when none is given
  ladder: Object.freeze({ levels: Object.freeze([2.1, 3.3, 4.5, 5.7]), hold: 0.3, down: 0.3, rest: 0.3, sides: 2, repeats: 6 }),
  ladderB: Object.freeze({ levels: Object.freeze([2.2, 3.4, 4.6]), hold: 0.3, down: 0.3, rest: 0.3, sides: 2, repeats: 8 }),
  reserved: Object.freeze([[0, 0.05], [2.1, 0.2], [2.4, 0.5], [3.6, 0.5], [4.8, 0.5], [2.4, 0.4]].map(Object.freeze)),        // [V, s]; the 2.1 V is only the way up; it ends disarmed (D27)
  estimator: Object.freeze({ N: 6, centred: true }),
  smallCommand: Object.freeze({ volts: 2.2, time: 1 }),        // a first value: the bench confirms it
  stallCut: Object.freeze({ volts: 3, time: 0.1 }),            // a first value: the bench confirms it
  declaredSupply: range(10.8, 13.2),                           // V, what the supply's field takes before the transfer
  // the limits of m9-criteria.js, by session; s, counts, rad/s, and the duty as a fraction. supplyOff: V, how far the supply written in a record of the transfer may be from the one of its run
  criteria: Object.freeze({
    reserved: Object.freeze({ steps: 4, tail: 0.25, speed: 0.13 }),       // the last `steps` of the record, over the last `tail` seconds of each
    speed: Object.freeze({ refs: Object.freeze([0, 0.8, 3, 11]), times: Object.freeze([0.6, 0.6, 0.6]), runs: 2, tail: 0.2, duty: 0.010, leastChange: 2,
      start: Object.freeze({ counts: 3, time: 0.010, window: 0.2, gap: 4 }), running: Object.freeze({ t50: 0.007, gap: 7 }), large: Object.freeze({ above: 4, t50: 0.007, gap: 35 }) }),
    position: Object.freeze({ refs: Object.freeze([0, 0.4, 0.5]), times: Object.freeze([0.8, 0.8]), kpos: 8, runs: 2, window: 0.15, gap: Object.freeze([3, 9]), missing: Object.freeze([3, 3]) }),
    transfer: Object.freeze({ ref: 4, time: 0.6, supply: 9, supplyOff: 0.3, lagRatio: 1.15, lagError: 3, overshootSeen: 0.12, overshootMost: 0.55, openTime: 1.2, openTail: 0.8 }),
  }),
});

const isNum = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi]) => isNum(v) && v >= lo && v <= hi;
const wrong = why => new Error(`m9-sim: ${why}`);

// ---- the cases ----
// Each three numbers in a row (0 to 2, 3 to 5, ...) have the three types, in an order drawn for them
export function caseOf(n, sizes = CALIBRATION) {
  if (!(Number.isInteger(n) && within(n, LIMITS.caseId))) throw wrong(`the case is a whole number from ${LIMITS.caseId[0]} to ${LIMITS.caseId[1]}`);
  const order = [...TYPES], g = rng(0x4d390000 + Math.floor(n / 3));
  for (let i = 2; i > 0; i--) { const j = Math.floor(g.uniform() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const type = order[n % 3], d = rng(0x39c50000 + n), draw = ([lo, hi]) => lo + (hi - lo) * d.uniform(), r = sizes.motor, own = sizes.types[type];
  const K = DEFAULT_MOTOR.K * draw(r.K), R = DEFAULT_MOTOR.R * draw(r.R), tau = draw(r.tau), friction = draw(r.friction), half = draw(r.difference) / 2 * (d.uniform() < 0.5 ? -1 : 1);
  const supply = Math.round(draw(r.supply) * 100) / 100, ilim = draw(r.ilim), vPos = friction + half, vNeg = friction - half;
  return Object.freeze({ id: n, type, seed: Math.floor(d.uniform() * 4294967296), tauLater: tau * own.tauLater,
    motor: Object.freeze({ ...DEFAULT_MOTOR, K, R, tau, vPos, vNeg, breakPos: vPos + own.stick, breakNeg: vNeg + own.stick, supply, ilim }) });
}
// The kit of a case in a session, for its run number `run` (0, 1, ...): each run has its own seed, and with it its ripple, its clock and the encoder's place at the start
export function kitOf(n, session, run = 0, sizes = CALIBRATION) {
  if (!SESSIONS.includes(session)) throw wrong(`the session is ${SESSIONS.join(", ")}`);
  if (!(Number.isInteger(run) && run >= 0 && run < 100000)) throw wrong("the run is a whole number from 0");
  const c = caseOf(n, sizes), g = rng((c.seed + session * 100000 + run) >>> 0), seed = Math.floor(g.uniform() * 4294967296);
  return { motor: { ...c.motor, tau: session === 1 ? c.motor.tau : c.tauLater }, effects: { ...sizes.effects, phase: g.uniform() - 0.5 }, seed };
}
export const readSupply = n => caseOf(n).motor.supply;           // two decimals, as a multimeter

// ---- the profiles ----
export function checkProfile(profile) {
  const bad = why => ({ ok: false, profile: null, error: `m9-sim: ${why}` });
  if (!(Array.isArray(profile) && profile.length >= 1 && profile.length <= LIMITS.stretches)) return bad(`the profile is a list of 1 to ${LIMITS.stretches} stretches`);
  const clean = [], loops = new Set();
  for (const [i, s] of profile.entries()) {
    const at = `stretch ${i}: `;
    if (!object(s) || !KINDS.includes(s.kind)) return bad(`${at}kind is one of ${KINDS.join(", ")}`);
    const value = s.kind === "open" ? (Object.hasOwn(s, "u") ? "u" : "volts") : s.kind === "speed" || s.kind === "position" ? "ref" : null;
    for (const k of Object.keys(s)) if (!["kind", "time", "supply", value].includes(k)) return bad(`${at}${k} is not of a stretch "${s.kind}"`);
    if (!(isNum(s.time) && s.time > 0)) return bad(`${at}time is a positive number of seconds`);
    const limits = value === "ref" ? LIMITS[s.kind] : LIMITS[value];
    if (value !== null && !within(s[value], limits)) return bad(`${at}${value} is from ${limits[0]} to ${limits[1]}`);
    if (s.supply !== undefined && !within(s.supply, LIMITS.supply)) return bad(`${at}supply is from ${LIMITS.supply[0]} to ${LIMITS.supply[1]} V`);
    if (s.kind === "disarm" && i + 1 < profile.length) return bad(`${at}disarm is the last stretch of a run`);
    if (value === "ref") loops.add(s.kind);
    clean.push({ ...s });
  }
  if (loops.size > 1) return bad("the closed-loop stretches of a run are all of speed or all of position: one controller has one reference");
  return { ok: true, profile: clean, error: null };
}
export function startsOf(profile, fs) {
  const starts = [];
  let t = 0, k = 0;
  for (const s of profile) { starts.push(k); t += s.time; k = Math.round(t * fs); }
  return { starts, n: k };
}
// Steps of voltage up and down from rest, `repeats` times; sides 2: each time to the positive side and then to the negative one. Between the sides the shaft stops, at 0 V
export function ladder({ levels, hold, down, rest, sides, repeats } = CALIBRATION.ladder) {
  const one = way => [...levels.map(v => [v, hold]), ...levels.slice(0, -1).reverse().map(v => [v, down]), [0, rest]].map(([v, time]) => ({ kind: "open", volts: v === 0 ? 0 : way * v, time }));
  const both = [{ kind: "open", volts: 0, time: LEAD }, ...one(1), ...(sides === 2 ? one(-1) : [])];
  return Array.from({ length: repeats }, () => both.map(s => ({ ...s }))).flat();
}
const LEAD = 0.05;                              // s at rest before each repetition
export function ladderBounds(spec = CALIBRATION.ladder, fs = DEFAULT_SETTINGS.fs) {
  const profile = ladder(spec), { starts, n } = startsOf(profile, fs), each = profile.length / spec.repeats;
  return Array.from({ length: spec.repeats }, (_, i) => [starts[i * each], i + 1 < spec.repeats ? starts[(i + 1) * each] : n]);
}
export const reserved = (steps = CALIBRATION.reserved, coast = 0.25) => [...steps.map(([volts, time]) => ({ kind: "open", volts, time })), { kind: "disarm", time: coast }];

// ---- the runs ----
function settingsOf(given = {}) {
  const s = { ...DEFAULT_SETTINGS, ...given };
  for (const k of Object.keys(s)) if (!Object.hasOwn(DEFAULT_SETTINGS, k)) throw wrong(`${k} is not a setting`);
  if (!within(s.fs, LIMITS.fs)) throw wrong(`fs is from ${LIMITS.fs[0]} to ${LIMITS.fs[1]} Hz`);
  if (!(Number.isInteger(s.estimatorN) && within(s.estimatorN, [1, MAX_ESTIMATOR]))) throw wrong(`estimatorN is a whole number from 1 to ${MAX_ESTIMATOR}`);
  if (!within(s.measured, LIMITS.supply)) throw wrong(`the measured supply is from ${LIMITS.supply[0]} to ${LIMITS.supply[1]} V`);
  if (!(Number.isInteger(s.seed) && within(s.seed, LIMITS.seed))) throw wrong("the seed is a whole number from 0 to 2^32 − 1");
  return s;
}
const loopOf = profile => profile.find(s => s.kind === "speed" || s.kind === "position")?.kind ?? null;

// The run of a profile with a synchronous controller(ref, a0, a1) → u or { d: u, p: the probe's value } (none is needed with no closed-loop stretch)
// result: { packed (series after series), series (their names), n, Ts, starts (the first sample of each stretch), mode ("speed", "position" or null), probeName, knobs }
export function runWith({ controller = null, profile, motor, effects, settings, probeName = "", knobs = "" }) {
  return record({ controller, profile, motor, effects, settings, probeName, knobs, names: TWIN_SERIES });
}
function record({ controller, profile, motor, effects, settings, probeName = "", knobs = "", names }) {
  const c = checkProfile(profile);
  if (!c.ok) throw new Error(c.error);
  const s = settingsOf(settings), Ts = 1 / s.fs, { starts, n } = startsOf(c.profile, s.fs), mode = loopOf(c.profile);
  if (!(n >= 4 && n <= MAX_SAMPLES)) throw wrong(`the run has ${n} samples: from 4 to ${MAX_SAMPLES}`);
  if (mode !== null && typeof controller !== "function") throw wrong("the profile has a closed loop and there is no controller");
  const plant = kitPlant({ motor, effects, fs: s.fs, estimatorN: s.estimatorN, seed: s.seed });
  const packed = new Float64Array(names.length * n), col = Object.fromEntries(names.map((name, i) => [name, packed.subarray(i * n, (i + 1) * n)])), whole = names.length > LOG_SERIES.length;
  const low = STOP.floor / s.measured, fall = STOP.slew / s.measured * Ts, span = Math.max(1, Math.round(STOP.window / Ts)), few = Math.floor(STOP.speed * span * Ts / COUNT) - 1;      // few: one count more is still below STOP.speed
  let at = -1, stretch = null, last = 0, stopping = false, since = 0;                      // since: the sample that asked for the floor of a stop
  for (let k = 0; k < n; k++) {
    while (at + 1 < starts.length && starts[at + 1] <= k) {
      stretch = c.profile[++at];
      if (stretch.supply !== undefined) plant.setSupply(stretch.supply);
      stopping = stretch.kind === "stop";
      since = k;
    }
    const m = plant.sample(), loop = stretch.kind === "speed" || stretch.kind === "position", armed = stretch.kind !== "disarm";
    let asked = 0, probe = NaN;
    col.count[k] = m.count;
    if (loop) {
      const out = controller(stretch.ref, m.a0, m.a1);
      asked = typeof out === "number" ? out : object(out) ? out.d : NaN;
      if (!Number.isFinite(asked)) throw wrong(`the controller gave ${asked} at sample ${k}`);
      if (object(out) && isNum(out.p)) probe = out.p;
    } else if (stretch.kind === "open") asked = stretch.u ?? stretch.volts / s.measured;
    else if (stretch.kind === "stop" && stopping) {
      const size = Math.max(Math.min(Math.abs(last), low), Math.abs(last) - fall), first = since + plant.effects.delay;      // first: the sample from which the floor is on the motor
      if (size > low) since = k + 1;
      else if (last === 0 || (k - span >= first && Math.abs(m.count - col.count[k - span]) <= few)) stopping = false;
      asked = stopping ? Math.sign(last) * size : 0;
    }
    const u = Math.max(-1, Math.min(1, asked)), a = plant.advance(u, armed);
    last = u;
    col.t_us[k] = Math.round(m.t * 1e6); col.ref[k] = loop ? stretch.ref : 0; col.u[k] = u;
    col.flags[k] = (armed ? FLAGS.armed : 0) + (loop ? FLAGS.loop : 0) + (loop && Math.abs(u) === 1 ? FLAGS.clamped : 0);
    if (whole) {
      col.a0[k] = m.a0; col.a1[k] = m.a1; col.asked[k] = asked; col.ua[k] = a.ua; col.probe[k] = probe; col.theta[k] = m.theta; col.omega[k] = m.omega;
      col.i[k] = a.i; col.drive[k] = a.drive; col.brake[k] = a.brake;
    }
  }
  return { packed, series: names, n, Ts, starts, mode, probeName, knobs };
}

// The simulated kit's run: the log alone. session and run choose the kit of the day and its seed (settings.seed is not used)
export function runKit({ caseId, session, run = 0, controller = null, profile, settings, probeName, knobs }) {
  const kit = kitOf(caseId, session, run);
  return record({ controller, profile, motor: kit.motor, effects: kit.effects, settings: { ...settings, seed: kit.seed }, probeName, knobs, names: LOG_SERIES });
}

// The Lua host's runs: the controller of src in a fresh Lua state (lua-controller.js), whose reference must be of the profile's kind
async function withLua({ makeController, src, knobs, profile, settings }, go) {
  const s = settingsOf(settings), c = checkProfile(profile);
  if (!c.ok) throw new Error(c.error);
  const made = await makeController(src, { Ts: 1 / s.fs, fs: s.fs, knobs }), mode = loopOf(c.profile), own = made.mode === "current" ? "speed" : "position";
  if (mode !== null && mode !== own) throw Object.assign(wrong(`the code's reference is of ${own} and the profile's is of ${mode}`), { why: "mode" });
  made.setDuty(0);
  const result = go(made.controller);
  return { ...result, probeName: made.probeName(), knobs: made.knobs };
}
export const runLua = ({ motor, effects, ...o }) => withLua(o, controller => runWith({ controller, profile: o.profile, motor, effects, settings: o.settings }));
export const runKitLua = ({ caseId, session, run, ...o }) => withLua(o, controller => runKit({ caseId, session, run, controller, profile: o.profile, settings: o.settings }));

export const seriesOf = ({ packed, series, n }) => Object.fromEntries(series.map((name, i) => [name, packed.subarray(i * n, (i + 1) * n)]));
// What a firmware's record has, of a twin's result or a kit's: { n, Ts, t_us, count, ref, u, flags }
export function logOf(result) {
  const all = seriesOf(result);
  return { n: result.n, Ts: result.Ts, ...Object.fromEntries(LOG_SERIES.map(name => [name, all[name]])) };
}

// The examples' sums, in JS: for a campaign of many runs, and to check the Lua
export const speedPi = ({ kp, ki, fs = DEFAULT_SETTINGS.fs }) => piController({ kp, ki, Ts: 1 / fs });
export function positionCascade({ kpos, kp, ki, wmax = 15, fs = DEFAULT_SETTINGS.fs }) {
  const inner = speedPi({ kp, ki, fs });
  return (ref, a0, a1) => inner(Math.max(-wmax, Math.min(wmax, kpos * (ref - a0))), a0, a1);
}

// ---- the readings. log: logOf's. They take a window of samples, k0 (the step's) to k1 (not in it; the record's end when not given); times in s from k0. ----
// null: the record does not have the reading. The same estimator serves the twin and the kit.

// The speed at each sample from the counts, rad/s: the difference over N samples, those before the sample (centred: false, what a firmware can do) or N/2 to each side
// (N even). Before the record the shaft was at rest; after its end there is nothing, so the last centred ones are over fewer samples.
export function speedOf(count, Ts, { N, centred } = CALIBRATION.estimator) {
  if (!(Number.isInteger(N) && N >= 1 && (!centred || N % 2 === 0))) throw wrong("the estimator's N is a whole number from 1, and even when centred");
  const n = count.length, ahead = centred ? N / 2 : 0, out = new Float64Array(n);
  for (let k = 0; k < n; k++) { const b = Math.min(n - 1, k + ahead), a = k + ahead - N; out[k] = (count[b] - count[Math.max(0, a)]) * COUNT / ((b - a) * Ts); }
  return out;
}
// From the step until the count has moved by `counts` toward `way` (1 or −1)
export function startTime(log, { k0, k1 = log.n, counts, way = 1 }) {
  for (let k = k0; k < k1; k++) if ((log.count[k] - log.count[k0]) * way >= counts) return (k - k0) * log.Ts;
  return null;
}
// From the step until the speed has done the fraction q of the way from `from` to `to`, between samples by a straight line (q = 0.5: t50; from = −to: the crossing of 0)
export function timeTo(log, { k0, k1 = log.n, from, to, q = 0.5, estimator }) {
  const w = speedOf(log.count, log.Ts, estimator), part = k => (w[k] - from) / (to - from);
  for (let k = k0; k < k1; k++) if (part(k) >= q) return k === k0 ? 0 : (k - (part(k) - q) / (part(k) - part(k - 1)) - k0) * log.Ts;
  return null;
}
const meanOver = (v, a, b) => { let s = 0; for (let k = a; k < b; k++) s += v[k]; return s / (b - a); };
const tailFrom = (log, k0, k1, tail) => { const a = k1 - Math.round(tail / log.Ts); if (!(a >= k0 && a < k1)) throw wrong("the tail does not fit in the window"); return a; };
export const finalDuty = (log, { k0 = 0, k1 = log.n, tail = 0.2 } = {}) => meanOver(log.u, tailFrom(log, k0, k1, tail), k1);
export const finalSpeed = (log, { k0 = 0, k1 = log.n, tail = 0.2, estimator } = {}) => meanOver(speedOf(log.count, log.Ts, estimator), tailFrom(log, k0, k1, tail), k1);
// How far beyond `to` the speed went, as a fraction of the step (0 for none)
export function overshoot(log, { k0, k1 = log.n, from, to, estimator }) {
  const w = speedOf(log.count, log.Ts, estimator);
  let most = 0;
  for (let k = k0; k < k1; k++) most = Math.max(most, (w[k] - to) / (to - from));
  return most;
}
// The lag angle, in counts: the reference's angle from the sample k0 + first to the last one, less the counts the shaft made in as many periods, which start one sample earlier. It has no
// speed estimator, and it is the sum of the errors (ref − a1) · Ts that a controller took in those samples, a1 being the difference over one sample
export function lagCounts(log, { k0, k1 = log.n, first = 0 }) {
  const from = k0 + first;
  let sum = 0;
  for (let k = from; k < k1; k++) sum += log.ref[k];
  return sum * log.Ts / COUNT - (log.count[k1 - 1] - log.count[Math.max(0, from - 1)]);
}
// The largest difference of the angle between two records of the same profile, in counts, both counted from the step
export function angleGap(a, b, { k0, k1 = Math.min(a.n, b.n) }) {
  let most = 0;
  for (let k = k0; k < k1; k++) most = Math.max(most, Math.abs(a.count[k] - a.count[k0] - b.count[k] + b.count[k0]));
  return most;
}
// Of an angle reference: the counts missing at the end (reference − angle) and the time from which the angle stays within `band` counts of it
export function arrival(log, { k0, k1 = log.n, band }) {
  const miss = k => log.ref[k1 - 1] / COUNT - log.count[k];
  let k = k1;
  while (k > k0 && Math.abs(miss(k - 1)) <= band) k--;
  return { missing: miss(k1 - 1), time: k < k1 ? (k - k0) * log.Ts : null };
}
// The largest currents in the window, A, of a twin's result alone: with the motion, or at rest, and against it
export function currentPeaks(result, { k0 = 0, k1 = result.n } = {}) {
  if (!result.series.includes("drive")) throw wrong("the kit's record has no current");
  const { drive, brake } = seriesOf(result), most = v => { let m = 0; for (let k = k0; k < k1; k++) m = Math.max(m, v[k]); return m; };
  return { drive: most(drive), brake: most(brake) };
}

// ---- the examples (English, also on the Portuguese page): the M3's PI with anti-windup and its cascade, with every gain a knob ----
const SPEED_PI = `-- Speed PI with anti-windup, for the kit's motor.
-- reference(A1): ref and A1 are the output shaft's speed, in rad/s.
-- The duty is limited to [-1, 1]; at a limit the integrator takes
-- only the errors that bring the duty back.
reference(A1)
local Kp = knob("Kp", 0.043, 0.005, 0.3, "", "log")
local Ki = knob("Ki", 2.15, 0.1, 30, "", "log")
local integ = 0

function control(ref)
  local e = ref - analogRead(A1)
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
const POSITION_CASCADE = `-- Position by cascade: a P on the angle (A0) gives the speed
-- reference, up to WMAX, of the speed PI with anti-windup (A1).
-- reference(A0): ref and A0 are the output shaft's angle, in rad.
-- The probe records the speed reference, wref, in rad/s.
reference(A0)
local Kpos = knob("Kpos", 8, 1, 30, "1/s", "log")
local Kp = knob("Kp", 0.043, 0.005, 0.3, "", "log")
local Ki = knob("Ki", 2.15, 0.1, 30, "", "log")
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
  "speed-pi": Object.freeze({ title: Object.freeze({ en: "Speed PI", pt: "PI de velocidade" }), mode: "speed", code: SPEED_PI,
    profile: Object.freeze([Object.freeze({ kind: "speed", ref: 0, time: 0.1 }), Object.freeze({ kind: "speed", ref: 3, time: 0.7 })]) }),
  "position-cascade": Object.freeze({ title: Object.freeze({ en: "Position by cascade", pt: "Posição em cascata" }), mode: "position", code: POSITION_CASCADE,
    profile: Object.freeze([Object.freeze({ kind: "position", ref: 0, time: 0.1 }), Object.freeze({ kind: "position", ref: 0.4, time: 1.1 })]) }),
});
