// M9, "from the digital twin to the kit": the sessions' criteria, in this one place for the page, the delivery and the tests (tests/control_lab/test_m9_criteria.py). No page, no Lua and no
// text for the student in it. Every limit comes from m9-sim.js's CALIBRATION.criteria.
//
// A judge takes records and their profile and gives numbers against limits. The records are m9-sim.js logOf's ({ n, Ts, count, ref, u, flags, t_us }), the kit's and the twin's of the same
// profile; a kit's record may come from the bench, so whatever is wrong with one is told and never thrown. What is thrown is a caller's mistake: a profile the judge does not read, or a twin
// that is not a record.
//
// Before anything is read, a record is looked at whole (isRecord):the five columns, and the same rules for their values as m9-log.js's, but for the 32-bit floats, since a simulated record has
// doubles. Then it must have the profile's number of samples and, in every one of them, the profile's state: the controller running in a closed loop, not running in an open one, the bridge off in
// the coast at the end, where the command is 0. In a stretch, with the samples beside it that the speed's estimator takes, it must have the profile's reference too, and no fault nor late loop (a
// firmware may be stopped at the last sample of the coast, and what came before is good).
//
// Two runs are two when they are not the same acquisition. Two records are of one when both have origin, test and run (m9-log.js's), and a bench's its boot too, and all of them are equal: an
// ESP32 counts its runs from 0 each time it starts, so the number of a bench's record that does not say its boot tells nothing. They are also of one, whatever their headers, their instants or
// their ends say, when they have the same counts and the same commands over the steps, the commands as the 32-bit floats that a record keeps, to the last bit. The same counts with other commands
// are of another run: an exact compensation of the supply gives that, and so do gains a little apart. So a copy whose commands were rounded, or changed by hand, is not known as one: a bench's
// record is the student's word. The numbers alone do not prove that two runs were made: that is for whoever keeps the records. A record that cannot be read is told as such, before it is held
// against another one.
//
//   judgeReserved({ kit, twin, profile })             S1: the steady speed of each of the last steps of the record kept aside. One run
//   judgeSpeed({ kits, twin, profile })               S2: each change of the reference, as a start, a small change of a turning shaft, or a large one. kits: the runs, two of them
//   judgePosition({ kits, twin, profile })            S3: each step of the angle, as it moves and where it stops. Two runs
//   judgeTransfer({ base, run, expected, measured, profile })   the transfer: the kit's run at the new supply against its own run at the old one, and against what was expected of it
//     expected: { lag (counts), overshoots (true or false) }, what the student wrote, or transferReadings of the twin's record; null: nothing was written
//     The run at the old supply is not one at the new: given for both, no reading is made (why: "same-run"). Nor is one when a record says another supply than its run's (why: "supply"): the
//     run's is the new one, to within supplyOff; the first run's is the one measured (measured: V), to within as much, or, when that is not given, one that the session's field takes
//     measured, when given, is a supply that the session's field takes (CALIBRATION.declaredSupply): any other is a caller's mistake
//   transferReadings(log, profile) → { lag (counts), overshoot (fraction of the step), overshoots, why }
//
//   sameRun(a, b, profile) → true or false;   distinctRuns(records, profile) → how many acquisitions a list has. The rule above, the one the judges go by, for whoever keeps the records or
//     shows how many there are; records that a third one links are one acquisition, in any order. profile: the one they were made with. The records are whole, with the header that m9-log.js read (its own run and boot, not a place in a list), or logOf's with
//     none. The counts and the commands are compared from the first change of the profile (the reference in a closed loop, the voltage in an open one) to the end of its last stretch of that
//     kind; a profile at 0 all along has no change, and there the headers alone tell. What is not a record is no run, and the same as no other. One cut or stopped is a record here: whether
//     it can be read is asked before, as the judges do
//   isRecord(log) → whether it is a record at all, whatever its profile;   planFrom(record) → what each sample has to be, by the twin's run of the profile;
//   strayAt(log, plan, from, to) → the first sample there with another reference, or −1;   faultOf(log, plan, { k0, k1, beside }) → why a record cannot be read there (of WHY), or null
//     The judges' own, for m9-fit.js's refitOne
//
//   Every judge → { test, inside, needed, runs: [{ inside, stretches: [{ id, kind, from, to, k0, k1, inside, readings }] }], stretches: [{ id, kind, from, to, inside, why }] }
//     reading: { name, unit, limit, kit, twin, value, inside, why, who }: value is what is held against the limit; for a difference it is kit less twin
//     inside: true, false or null. null is a reading that does not exist, with why (WHY) and in whose record: never a NaN, and never inside for want of a reading. A set is outside when any of
//     its parts is; when none is and one of them has no answer, neither has the set
//     A stretch is inside when it is inside in BOTH runs. One run that is outside is enough to be out; one alone that is inside is not enough to be in (why: "one-run")
//     judgeTransfer's has overshoot: { seen, expected, same } too, which does not enter `inside`: whether there was one, and whether that was expected. And supply: { base, run }, each
//     { value (V, or null), inside, why }: a record that does not say its supply (why: "no-supply") is read all the same, and that is told here
//
//   SPEED_RUN, MENU (both of { id, kind, refs, times, profile }), menuRun(id): S2's record and its ready runs. An id does not change: the deliveries keep it
//   POSITION_PROFILE, transferProfile(supply): S3's record and the transfer's (no supply: the one there is)
import { CALIBRATION, FLAGS, LIMITS, LOG_SERIES, MAX_SAMPLES, angleGap, arrival, finalDuty, finalSpeed, lagCounts, overshoot, reserved, startTime, startsOf, timeTo } from "./m9-sim.js";

const C = CALIBRATION.criteria, LEAD = 0.1;    // s at the reference 0 before the first step
export const WHY = Object.freeze([
  "record",         // not a log, or one with a column or a value that no record has, as a command with the bridge off
  "rate",           // the two records do not have the same sample period
  "short",          // the record ends before the profile does
  "command",        // the record's reference, its open-loop duty or its length is not the one of the profile
  "interrupted",    // somewhere in the record the bridge or the controller is not as in the profile, or in the stretch there is a fault or a late loop
  "no-start",       // the shaft did not move by the counts that tell a start
  "no-crossing",    // the speed did not get to half of the change
  "small-change",   // the change is too small for its half to be timed
  "no-lag",         // the first run's lag is not a positive number, so nothing is a multiple of it
  "no-prediction",  // nothing was written
  "one-run",        // the other run is missing, or it is the same run twice
  "same-run",       // the transfer's run is its first run
  "supply",         // a record of the transfer says another supply than its run's
  "no-supply",      // a record of the transfer does not say its supply: never the why of a reading
]);

const isNum = v => typeof v === "number" && Number.isFinite(v);
const wrong = why => new Error(`m9-criteria: ${why}`);
const SLACK = 1e-9;                            // the readings go in steps (samples, counts) and the limits are on those: the rounding of a subtraction does not decide
const upTo = (value, limit) => value <= limit * (1 + SLACK);

// ---- the profiles ----
const frozen = profile => Object.freeze(profile.map(Object.freeze));
const loopProfile = (kind, refs, times, coast) => frozen([{ kind, ref: refs[0], time: LEAD }, ...refs.slice(1).map((ref, i) => ({ kind, ref, time: times[i] })), { kind: "disarm", time: coast }]);
const speedRun = (id, kind, refs, times) => Object.freeze({ id, kind, refs: Object.freeze([...refs]), times: Object.freeze([...times]), profile: loopProfile("speed", refs, times, 0.3) });
export const SPEED_RUN = speedRun("main", "main", C.speed.refs, C.speed.times);
export const MENU = Object.freeze([
  ...[0.8, 1.5, 3, 5, 8, 11].map(x => speedRun(`start-${x}`, "start", [0, x], [0.8])),
  ...[[0.8, 3], [0.8, 6], [0.8, 11], [2, 4], [3, 5], [3, 7], [5, 9], [8, 11], [9, 11]].map(([x, y]) => speedRun(`change-${x}-${y}`, "change", [0, x, y], [0.6, 0.7])),
  ...[0.8, 3, 6, 11].map(x => speedRun(`long-${x}`, "long", [0, x], [2])),
  ...[0.8, 3, 6, 11].map(x => speedRun(`reverse-${x}`, "reverse", [0, -x], [0.8])),
]);
export const menuRun = id => [SPEED_RUN, ...MENU].find(run => run.id === id) ?? null;
export const POSITION_PROFILE = loopProfile("position", C.position.refs, C.position.times, 0.2);
export const transferProfile = supply => frozen(loopProfile("speed", [0, C.transfer.ref], [C.transfer.time], 0.2).map((s, i) => (i === 0 && supply !== undefined ? { ...s, supply } : { ...s })));

// The profile's steps of the reference, in samples, from rest at the reference 0; a first stretch at 0 is no step
function stepsOf(profile, kind, Ts) {
  if (!Array.isArray(profile)) throw wrong("the profile is a list of stretches");
  const { starts, n } = startsOf(profile, 1 / Ts), steps = [];
  let from = 0;
  profile.forEach((s, i) => {
    if (s.kind !== kind) return;
    if (i > 0 || s.ref !== 0) steps.push({ id: `${from}-${s.ref}`, from, to: s.ref, k0: starts[i], k1: starts[i + 1] ?? n });
    from = s.ref;
  });
  if (!steps.length) throw wrong(`the profile has no step of "${kind}"`);
  return steps;
}
const lasts = ({ id, k0, k1 }, time, Ts) => { if ((k1 - k0) * Ts < time * (1 - SLACK)) throw wrong(`the stretch ${id} is shorter than the ${time} s it is read over`); };

// ---- the readings. A reading is made by a function of its name, unit and limit, called only when the two records can be read in the stretch ----
const none = (name, unit, limit, { why, who }) => ({ name, unit, limit, kit: null, twin: null, value: null, inside: null, why, who });
const told = (name, unit, limit, kit, twin, value, inside) => ({ name, unit, limit, kit, twin, value, inside, why: null, who: null });
const difference = (name, unit, limit, kit, twin, value = kit - twin) => told(name, unit, limit, kit, twin, value, upTo(Math.abs(value), limit));
// The same reading of the two records, less one another; `why` is what it means that one of them does not have it (null)
const compared = ([kit, twin], why, read) => (name, unit, limit) => {
  const a = read(kit), b = read(twin);
  return a === null || b === null ? none(name, unit, limit, { why, who: a === null ? "kit" : "twin" }) : difference(name, unit, limit, a, b);
};
const angles = ([kit, twin], k0, k1) => (name, unit, limit) => { const gap = angleGap(kit, twin, { k0, k1 }); return told(name, unit, limit, null, null, gap, upTo(gap, limit)); };

const all = list => (list.some(x => x === false) ? false : list.length === 0 || list.some(x => x === null) ? null : true);

// ---- whether a record can be read ----
const INT32 = 2147483647, KNOWN = Object.values(FLAGS).reduce((a, b) => a | b), BROKEN = FLAGS.fault | FLAGS.late;
const REF_STEP = 1e-3;                         // rad/s, rad, or duty: a record written with fewer digits is still of its profile. It does not tell two runs apart
const isInt = v => Number.isInteger(v) && Math.abs(v) <= INT32, isColumn = (v, n) => (Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView))) && v.length === n;
// Every value of the five columns, by its index, so that a hole in a list is seen. The instants go by the rules of m9-log.js: from 0, half a period to one and a half between two and, with more
// than 20 samples, a mean rate within 1 % of the one said
export function isRecord(log) {
  if (log === null || typeof log !== "object" || !(Number.isInteger(log.n) && log.n >= 1 && log.n <= MAX_SAMPLES) || !(isNum(log.Ts) && log.Ts > 0)) return false;
  const { n, Ts, t_us, count, ref, u, flags } = log, whole = Math.round(1 / Ts), fs = Math.abs(whole * Ts - 1) <= SLACK ? whole : 1 / Ts;
  if (!(fs >= LIMITS.fs[0] && fs <= LIMITS.fs[1]) || !LOG_SERIES.every(name => isColumn(log[name], n))) return false;
  if (t_us[0] !== 0 || count[0] !== 0) return false;
  for (let k = 0; k < n; k++) {
    if (!(isInt(t_us[k]) && isInt(count[k]) && isNum(ref[k]) && isNum(u[k]) && Math.abs(u[k]) <= 1)) return false;
    if (!(isInt(flags[k]) && flags[k] >= 0 && flags[k] <= KNOWN)) return false;
    const step = k === 0 ? 1 : (t_us[k] - t_us[k - 1]) * fs / 1e6;
    if (step < 0.5 || step > 1.5) return false;
  }
  const last = t_us[n - 1];
  return n <= 20 || 100 * Math.abs((n - 1) * 1e6 - last * fs) <= last * fs;
}
// What the profile asks of each sample: the reference (0 with no loop) and the two flags that go with the kind of stretch
const LOOP = FLAGS.armed | FLAGS.loop, STATE = Object.freeze({ open: FLAGS.armed, stop: FLAGS.armed, disarm: 0, speed: LOOP, position: LOOP });
function planOf(profile, Ts) {
  const { starts, n } = startsOf(profile, 1 / Ts), plan = [];
  profile.forEach((s, i) => { for (let k = starts[i]; k < (starts[i + 1] ?? n); k++) plan.push({ ref: s.ref ?? 0, state: STATE[s.kind] }); });
  return plan;
}
// The same by the record of the twin's run, which has them in each sample
export const planFrom = ({ n, ref, flags }) => Array.from({ length: n }, (_, k) => ({ ref: ref[k], state: flags[k] & LOOP }));
export function strayAt(log, plan, from, to) {
  for (let k = from; k < to; k++) if (Math.abs(log.ref[k] - plan[k].ref) > REF_STEP) return k;
  return -1;
}
// at: { k0, k1, beside }, beside being the samples before and after the stretch that its readings take too
const AROUND = CALIBRATION.estimator.centred ? CALIBRATION.estimator.N / 2 : CALIBRATION.estimator.N;
const spanOf = ({ k0, k1, beside }, n) => [Math.max(0, k0 - beside), Math.min(n, k1 + beside)];
// Why a record cannot be read there, or null
export function faultOf(log, plan, at) {
  if (!isRecord(log)) return "record";
  if (log.n < plan.length) return log.flags.some(v => v & BROKEN) ? "interrupted" : "short";       // a firmware ends its record at the fault
  if (log.n > plan.length) return "command";
  const [a, b] = spanOf(at, log.n);
  if (strayAt(log, plan, a, b) >= 0) return "command";
  for (let k = a; k < b; k++) if (log.flags[k] & BROKEN) return "interrupted";
  for (let k = 0; k < plan.length; k++) if ((log.flags[k] & LOOP) !== plan[k].state) return "interrupted";
  for (let k = 0; k < plan.length; k++) if (plan[k].state === STATE.disarm && (log.u[k] !== 0 || log.flags[k] & FLAGS.clamped)) return "record";
  return null;
}
const unusable = (log, who, plan, at) => { const why = faultOf(log, plan, at); return why === null ? null : { why, who }; };
const sameRate = (a, b) => Math.abs(a.Ts - b.Ts) <= SLACK * Math.max(a.Ts, b.Ts);
function unusablePair([kit, twin], plan, at) {
  if (isRecord(kit) &&!sameRate(kit, twin)) return { why: "rate", who: "kit" };
  const bad = unusable(kit, "kit", plan, at) ?? unusable(twin, "twin", plan, at);
  if (bad) return bad;
  const [a, b] = spanOf(at, plan.length);
  for (let k = a; k < b; k++) if (plan[k].state === STATE.open && Math.abs(kit.u[k] - twin.u[k]) > REF_STEP) return { why: "command", who: "kit" };
  return null;
}

// ---- whether two records are of one run ----
// The samples [from, to) of the profile's changes, or null when it is at 0 all along. The rest at the start is left out, in however many stretches of any kind it is said; a 0 after the shaft was
// turned is not of it
function changesIn(profile, Ts) {
  if (!Array.isArray(profile)) throw wrong("the profile is a list of stretches");
  const { starts, n } = startsOf(profile, 1 / Ts);
  const sampled = i => starts[i] < (starts[i + 1] ?? n);
  const commands = profile.map((s, i) => !sampled(i) ? null : STATE[s.kind] === LOOP ? s.ref : s.kind === "open" ? s.volts ?? s.u : null);
  const moved = commands.findIndex(v => v !== null && v !== 0);
  if (moved < 0) return null;
  // A nonzero open-loop command may be followed by a closed loop at zero reference.
  const closed = profile.some((s, i) => sampled(i) && i >= moved && STATE[s.kind] === LOOP);
  const values = commands.map((v, i) => closed && STATE[profile[i].kind] !== LOOP ? null : v);
  return [starts[values.findIndex((v, i) => v !== null && i >= moved)], starts[values.reduce((last, v, i) => (v === null ? last : i), 0) + 1] ?? n];
}
// The same origin, boot, test and number; or the same counts, counted from the first change, and the same commands. A record in memory may have doubles, and the same one read again has floats
const NAMES = Object.freeze(["origin", "boot", "test", "run"]);
const isNamed = log => typeof log.origin === "string" && typeof log.test === "string" && Number.isInteger(log.run) && (log.origin !== "bench" || typeof log.boot === "string");
export function sameRun(a, b, profile) {
  if (!isRecord(a) || !isRecord(b)) return false;
  // At a half sample the two nominally equal periods can round in opposite directions.
  const span = changesIn(profile, Math.min(a.Ts, b.Ts));
  if (a === b || (isNamed(a) && isNamed(b) && NAMES.every(name => (a[name] ?? null) === (b[name] ?? null)))) return true;
  if (span === null || !sameRate(a, b) || Math.min(a.n, b.n) < span[1]) return false;
  const [from, to] = span;
  for (let k = from; k < to; k++) if (a.count[k] - a.count[from] !== b.count[k] - b.count[from] || Math.fround(a.u[k]) !== Math.fround(b.u[k])) return false;
  return true;
}
// Two records with nothing in common may each be of one run with a third: the three are one acquisition, so what is counted is the groups that sameRun links, and the order of the list is nothing
export function distinctRuns(records, profile) {
  let groups = [];
  for (const log of records.filter(isRecord)) {
    const linked = groups.filter(group => group.some(other => sameRun(log, other, profile)));
    groups = [...groups.filter(group => !linked.includes(group)), [log, ...linked.flat()]];
  }
  return groups.length;
}

// ---- the runs of a judge ----
// list: [name, unit, limit, the function that makes the reading]
function stretch({ id, from, to, k0, k1 }, kind, pair, plan, beside, list) {
  const bad = unusablePair(pair, plan, { k0, k1, beside }), readings = list.map(([name, unit, limit, make]) => (bad ? none(name, unit, limit, bad) : make(name, unit, limit)));
  return { id, kind, from, to, k0, k1, inside: all(readings.map(r => r.inside)), readings };
}
// The runs together: each stretch has to be inside in all of them, and they have to be `needed` at least. The same run given twice is one
function together(test, needed, kits, profile, runs) {
  const few = distinctRuns(kits, profile) < needed;
  const stretches = runs[0].map(({ id, kind, from, to }, i) => {
    const inside = all(runs.map(run => run[i].inside)), alone = few && inside === true;
    return { id, kind, from, to, inside: alone ? null : inside, why: alone ? "one-run" : null };
  });
  return { test, inside: all(stretches.map(s => s.inside)), needed, runs: runs.map(own => ({ inside: all(own.map(s => s.inside)), stretches: own })), stretches };
}
const periodOf = twin => { if (!isRecord(twin)) throw wrong("the twin's record is not a log"); return twin.Ts; };
const runsOf = kits => { if (!(Array.isArray(kits) && kits.length)) throw wrong("kits is the list of the runs, one at least"); return kits; };

// ---- S1 ----
export function judgeReserved({ kit, twin, profile = reserved() }) {
  const Ts = periodOf(twin), c = C.reserved, plan = planOf(profile, Ts), { starts, n } = startsOf(profile, 1 / Ts), open = profile.map((s, i) => ({ ...s, k0: starts[i], k1: starts[i + 1] ?? n })).filter(s => s.kind === "open");
  if (open.length <= c.steps || open.slice(-c.steps).some(s => !isNum(s.volts) || s.volts === 0)) throw wrong(`the record kept aside ends with ${c.steps} steps of voltage`);
  return together("reserved", 1, [kit], profile, [open.slice(-c.steps).map((s, i) => {
    const { k0, k1 } = s, from = open[open.length - c.steps + i - 1].volts, step = { id: `${from}-${s.volts}`, from, to: s.volts, k0, k1 }, first = k1 - Math.round(c.tail / Ts);
    lasts(step, c.tail, Ts);
    // a twin that does not turn predicts no speed; a kit that does not is at 0, and that is a number
    return stretch(step, "steady", [kit, twin], plan, AROUND, [["speed", "rad/s", c.speed, compared([kit, twin], "no-start", log => (log === twin && log.count[k1 - 1] === log.count[first] ? null : finalSpeed(log, { k0, k1, tail: c.tail })))]]);
  })]);
}

// ---- S2 ----
// A change of the reference is large beyond C.speed.large.above, from rest or not; a smaller one is a start from rest, or running when the shaft turns already
const kindOf = ({ from, to }) => (Math.abs(to - from) > C.speed.large.above * (1 + SLACK) ? "large" : from === 0 ? "start" : "running");
export function judgeSpeed({ kits, twin, profile = SPEED_RUN.profile }) {
  const Ts = periodOf(twin), c = C.speed, steps = stepsOf(profile, "speed", Ts), plan = planOf(profile, Ts);
  return together("speed", c.runs, runsOf(kits), profile, kits.map(kit => steps.map(step => {
    const { from, to, k0, k1 } = step, kind = kindOf(step), pair = [kit, twin], rest = from === 0, limits = kind === "large" ? c.large : c.running, small = Math.abs(to - from) < c.leastChange * (1 - SLACK);
    lasts(step, Math.max(c.tail, rest ? c.start.window : 0), Ts);
    return stretch(step, kind, pair, plan, kind === "start" ? 0 : AROUND, [                    // a start is read from the counts and the duty alone
      ...(rest ? [["start-time", "s", c.start.time, compared(pair, "no-start", log => startTime(log, { k0, k1, counts: c.start.counts, way: Math.sign(to) }))]] : []),
      ...(kind === "start" ? [["start-gap", "counts", c.start.gap, angles(pair, k0, k0 + Math.round(c.start.window / Ts))]] : [
        ["half-time", "s", limits.t50, small ? (...a) => none(...a, { why: "small-change", who: "twin" }) : compared(pair, "no-crossing", log => timeTo(log, { k0, k1, from, to }))],
        ["gap", "counts", limits.gap, angles(pair, k0, k1)],
      ]),
      ["final-duty", "", c.duty, compared(pair, "record", log => finalDuty(log, { k0, k1, tail: c.tail }))],
    ]);
  })));
}

// ---- S3 ----
export function judgePosition({ kits, twin, profile = POSITION_PROFILE }) {
  const Ts = periodOf(twin), c = C.position, steps = stepsOf(profile, "position", Ts), plan = planOf(profile, Ts);
  if (steps.length !== c.gap.length || steps.some((s, i) => Math.abs(s.to - c.refs[i + 1]) > SLACK)) throw wrong(`the steps of the angle are to ${c.refs.slice(1).join(" and ")} rad: the limits are theirs`);
  return together("position", c.runs, runsOf(kits), profile, kits.map(kit => steps.map((step, i) => {
    const { from, to, k0, k1 } = step, pair = [kit, twin], missing = log => arrival(log, { k0, k1, band: 0 }).missing;
    lasts(step, c.window, Ts);
    // a twin that does not move predicts nothing; a kit that does not is far from it, and that is a number
    const moving = make => (...a) => (startTime(twin, { k0, k1, counts: C.speed.start.counts, way: Math.sign(to - from) }) === null ? none(...a, { why: "no-start", who: "twin" }) : make(...a));
    return stretch(step, "step", pair, plan, 0, [
      ["move-gap", "counts", c.gap[i], moving(angles(pair, k0, k0 + Math.round(c.window / Ts)))],
      ["missing", "counts", c.missing[i], moving((...a) => difference(...a, missing(kit), missing(twin), twin.count[k1 - 1] - kit.count[k1 - 1]))],      // the difference of the two is of the counts, which are whole
    ]);
  })));
}

// ---- the transfer ----
const nothing = why => ({ lag: null, overshoot: null, overshoots: null, why });
export function transferReadings(log, profile = transferProfile()) {
  if (!isRecord(log)) return nothing("record");
  const steps = stepsOf(profile, "speed", log.Ts), { from, to, k0, k1 } = steps[0];
  if (steps.length > 1) throw wrong("the transfer's profile is one step from rest");
  const bad = unusable(log, "kit", planOf(profile, log.Ts), { k0, k1, beside: AROUND });       // the lag takes the sample before the step, and the overshoot the estimator's
  if (bad) return nothing(bad.why);
  const lag = lagCounts(log, { k0, k1 });
  // a shaft that does not get to half of the reference has a lag, the reference's own angle at the most, and no overshoot to speak of
  if (timeTo(log, { k0, k1, from, to }) === null) return { lag, overshoot: null, overshoots: null, why: "no-crossing" };
  const over = overshoot(log, { k0, k1, from, to });
  return { lag, overshoot: over, overshoots: over > C.transfer.overshootSeen, why: null };
}
const supplyIn = (log, fits) => (isNum(log?.supply) ? { value: log.supply, inside: fits(log.supply), why: null } : { value: null, inside: null, why: "no-supply" });
export function judgeTransfer({ base, run, expected = null, measured = null, profile = transferProfile() }) {
  const [least, most] = CALIBRATION.declaredSupply;
  if (measured !== null && !(isNum(measured) && measured >= least && measured <= most)) throw wrong(`the measured supply is a number of volts from ${least} to ${most}, or null`);
  const c = C.transfer, [step] = stepsOf(profile, "speed", isRecord(run) ? run.Ts : 1 / 200), a = transferReadings(base, profile), own = transferReadings(run, profile), written = expected?.overshoots;
  const near = volts => v => upTo(Math.abs(v - volts), c.supplyOff);
  const supply = { base: supplyIn(base, measured === null ? v => v >= least && v <= most : near(measured)), run: supplyIn(run, near(c.supply)) };
  // what cannot be read is told first, then a copy, then the supply. There is a lag whenever the record can be read
  const again = a.lag !== null && own.lag !== null && sameRate(run, base) && sameRun(base, run, profile), b = own.lag === null ? own : again ? nothing("same-run") : supply.run.inside === false ? nothing("supply") : own;
  const noLag = b.lag === null ? { why: b.why, who: "kit" } : null, noBase = a.why ? { why: a.why, who: "base" } : supply.base.inside === false ? { why: "supply", who: "base" } : isRecord(run) && !sameRate(run, base) ? { why: "rate", who: "base" } : a.lag > 0 ? null : { why: "no-lag", who: "base" };
  const ratio = b.lag / a.lag, over = b.overshoot, readings = [
    { ...(noLag || noBase ? none("lag-ratio", "", c.lagRatio, noLag ?? noBase) : told("lag-ratio", "", c.lagRatio, b.lag, null, ratio, upTo(ratio, c.lagRatio))), base: a.lag },      // base: the first run's lag, counts
    over === null ? none("overshoot", "", c.overshootMost, { why: b.why, who: "kit" }) : told("overshoot", "", c.overshootMost, over, null, over, upTo(over, c.overshootMost)),
    noLag || !isNum(expected?.lag) ? none("lag-error", "counts", c.lagError, noLag ?? { why: "no-prediction", who: "twin" }) : difference("lag-error", "counts", c.lagError, b.lag, expected.lag),
  ];
  const said = typeof written === "boolean" ? written : null, seen = b.overshoots;
  return { ...together("transfer", 1, [run], profile, [[{ ...step, kind: "transfer", inside: all(readings.map(r => r.inside)), readings }]]), overshoot: { seen, expected: said, same: seen === null || said === null ? null : seen === said }, supply };
}
