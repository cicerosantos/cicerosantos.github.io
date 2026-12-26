// M9, "from the digital twin to the kit": what the page keeps of the sessions, and what is open in them. No page and no text for the student in it: the page has the words, in the two
// languages, by the ids of here (tests/control_lab/test_m9_session.py runs it in node).
//
// THE PAGE'S WAY THROUGH, WITH NO BOARD. mode "simulated" is the whole module, from S1 to the transfer, with nothing to wire: each run is made in the browser, on the kit of the case's number.
//     s = newState({ caseId })                                        load(text, caseId) for one kept in localStorage under keyOf(caseId);  serialize(s) after each action
//     nextOf(s) → { step, why, needs } | null                         what is missing first;  lockOf(s, x) → why x is shut;  blanksOf(s) → what is open and has no answer
//     save(s, id, { value }), measure + declare, setTwin, setGains    for a fit: f = await computePart(s, "fit"); if (f.motor) setTwin(s, f.motor, f.run)
//     a = ask(s, { role, code, knobs }); job = kitJob(s, a.run); log = logOf(runKit(job) or await runKitLua({ ...job, makeController, src, knobs })); s = addRun(s, a.run, log).state
//     computePart(s, id, ...) of m9-delivery.js                       every table, and never the criteria straight;  closesOf(s, x) → what x will shut, to be told before the click
//     build(s, ...) of m9-delivery.js → the file;  s = markDelivered(s).state;  reveal(s)
// The C needs no board either: saveC takes what the same controller.c prints when it is compiled and run on a computer. mode "bench" is for whoever has records of a real kit, read as text
// (m9-log.js parseLog → addRecord); mode "file" is the first session on a ready record. No action asks for a board, and none talks to one. Lua and the parts go in a worker, which can be ended.
//
// A state is plain data and is never changed: each action gives a new one. Every action that writes takes the next number of the state's own counter, `at`: 1, 2, 3, ... That order is all the
// time there is: no clock and nothing about the person. What is open is read from the state each time (lockOf), so a page loaded again is as locked as it was. Nothing stops who opens the code.
//
//   { v, caseId, mode, scope, numbered, clock,
//     answers  { field id: kept },   supplies { SUPPLIES' id: kept of { at, value } },   measured { the same ids: V, what the button of the simulated kit showed },
//     twins    { s1: kept of { at, by, run, K, tau, vPos, vNeg }, s2, s3: kept of { at, parameter, value } (both null: taken back) },   gains { GAINS' id: { at, by, Kp, Ki } },
//     codes    [source, ...],   runs [{ at, role, test, run, supply, scale, u, code, knobs, mark, log, base }],   low { first, answers: { id: at } at first view, seen: [{ at, id }] },   c,
//     hints    { "1-1": at },   resumed { "2": at },   replaced { role: how many },   notice, delivered { at, last }, revealed }
//   kept: { first, later, dropped }: the first one is never lost, and what is written after it goes beside it. What a run was made with stays too; of the others, the last MAX_LATER do (dropped: how many went)
//   base, of a run: what it was authorized with, written then and never again: { answers { id: at }, twins { id: at }, supply: at or null, final }. final, in the transfer: the twin its first run took
//     ("s1", "s2" or "s3"), which is the one of all of it, with that run's gains and code. A revision of a decision after it is a revision, and changes nothing of the runs that were made
//   mode: "simulated" (the kit of the case's number), "bench" (a real kit, whose records come as text), "file" (no kit: the ready record of EXAMPLE_CASE, and the first session alone)
//   scope: "full" or "minimal" (the first two sessions);   numbered: "given" (by a teacher) or "drawn", of a simulated kit; null for the others
//
//   FIELDS: [{ id, session (0: the entry), step, kind, prediction, kept, ... }], in the order they are asked. kind: "number" (unit, min, max), "text" (max, characters) or "choice" (options)
//     prediction: written before something is shown. It is kept, and it takes "I do not know", with the doubt in a sentence
//     kept: the first answer stays. The others are written over, until the case is revealed; after that every change goes beside
//   newState({ caseId, mode, scope, numbered }) → a state;   keyOf(caseId) → the localStorage key
//   lockOf(state, what) → null (open) or { why, needs }. what: a step ("s2-3"), a field's id, "fit", "c", "low" (the twin at the lower supply), "reveal", { hint: session, n },
//     { role, test, code, knobs } (a run: role is one of ROLES; the others when they are known) or { supply: id }
//     why: one of WHY; needs: the ids of what is missing, or of what it is about
//   nextOf(state) → { step, why, needs }, the first thing that is missing for the end, or null;   finished(state): nothing is
//   blanksOf(state) → [{ session, id, kind }]: "field", one that is open and has no answer; "evidence", what the decision asks for and was not made (EVIDENCE). nextOf tells what blocks completion
//   closesOf(state, a field's id | { role }) → what it will shut for good: "answers.<id>" (the first answer stays), "twins.s1", "gains.s2", "twins.s3", "supplies.t", ... [] when nothing more
//   roomOf(state) → { bytes, left, most: [{ part, bytes }] }: the delivery's size, with the most that its results can take, and what weighs in it. An action that does not fit is refused ("big")
//   the actions, → { ok: true, state } or { ok: false, why, needs, detail }: what is wrong with what was given is told, never thrown
//     save(s, id, { value } | { unsure: true, doubt } | null (takes back an answer that is not kept));   declare(s, supply id, volts);   measure(s, supply id) → with value (it does not declare it)
//     setTwin(s, { K, tau, vPos, vNeg }, run), run: the ladder's instant, optional with only one;   refit(s, "s2" | "s3", { parameter, value } | null: taken back);   setGains(s, id, { Kp, Ki })
//     resume(s, session, { twin, gains }), what is supplied. Without supplied values it can only return to an open session
//     ask(s, { role, test, code, knobs }) → { ok, run } of a kit simulated, including its base and budget check. Pass that run unchanged to kitJob and addRun(s, run, log), discard it if the state changes
//     addRecord(s, { role, log, code, knobs }), of a bench;
//     dropRecord(s, at), of a bench, the last ones first;   sawLow(s, { role, code, knobs }): the twin was run at the lower supply;   saveC(s, { source, test, speed, position });   openHint(s, session, n);
//     showNotice(s);   markDelivered(s);   reveal(s)
//   kitJob(s, run) → what m9-sim.js takes for a run that ask gave for this very state, or that is in it. It throws for any other one: there is no other door to the simulated kit
//   motorOf(s, "s1" | "s2" | "s3" | "final"), gainsOf(s, role), latest(kept), valueOf(s, field id), openDuty(s), lowSupply(s), profileOf(run, simulated), stateAt(s, run)
//   serialize(s) → text;   load(text, caseId) → { ok: true, state, lost: [paths] } or { ok: false, why }: a damaged text gives back whatever can be read, the first predictions before anything else.
//     lost has the first predictions that the two lines of the text tell in two ways, too: the first line's stay
//   readState(data, { order }) → { ok: true, state } or { ok: false, at, detail }: strict
//   orderFaults(s) → [{ at (a path), run (its index, or null), why, needs, known }]: what was made while it was locked, or with a supply, gains, a code or a command that are not the ones saved by
//     then. known false: what would tell is not in the state any more, so the order is neither proved nor denied
import * as sim from "./m9-sim.js";
import * as criteria from "./m9-criteria.js";
import { REFIT } from "./m9-fit.js";
import { LIMITS as LOG_LIMITS, recordOf, packLog, unpackLog } from "./m9-log.js";
import { OPEN_MOST, VECTORS, VECTOR_MAGIC, VECTOR_SET, compareC, kitTests, openProfile, testId } from "./m9-vectors.js";
import { DEFAULT_MOTOR, PLANT_VERSION } from "./m9-plant.js";
import { MAX_BYTES, bytesOf } from "./kit-delivery.js";

const C = sim.CALIBRATION, LIMIT = C.criteria;
export const VERSION = 1;
export const MODES = Object.freeze(["simulated", "bench", "file"]), SCOPES = Object.freeze(["full", "minimal"]);
export const EXAMPLE_CASE = 999999;            // the ready record's number: not to be given to a student
export const SUPPLIED_RUN = 99999;             // the simulated kit's run whose fit is the supplied twin (m9-delivery.js): no simulated run of a student gets there. A bench's own number may be this one
export const SUPPLIES = Object.freeze(["s1", "s2", "s3", "t", "t-low"]), GAINS = Object.freeze(["s2", "s2-end", "s3-end"]), PARAMETERS = Object.freeze(["K", "tau", "vPos", "vNeg"]);
export const EVIDENCE = Object.freeze(["s2-contrast", "s2-confirmation"]);      // whoever rejects shows what changing one parameter does; whoever accepts has a new run, made twice
export const MAX_LATER = 3, MAX_CODE = 20000;   // MAX_CODE: lua-host.js MAX_SOURCE
export const TEXT = Object.freeze({ short: 200, normal: 500, long: 800, doubt: 200 });       // characters
const RANGES = Object.freeze({ K: [0.05, 20], tau: [1e-4, 1], vPos: [0, 6], vNeg: [0, 6], Kp: [1e-6, 100], Ki: [1e-6, 10000] });
const LOW_SUPPLY = Object.freeze([-1, 1].map(way => LIMIT.transfer.supply + way * LIMIT.transfer.supplyOff));      // V: beyond it no run of the transfer is read (m9-criteria.js "supply")
const MAX_KNOBS = 8, MAX_CLOCK = 1e7;
export const WHY = Object.freeze([
  "mode",          // not with this kind of kit
  "scope",         // not in the short version
  "answer",        // needs: the fields to save first
  "supply",        // needs: the supply to write first. Of a run too: its supply is not the one saved
  "run",           // needs: the role of the runs to make first
  "twin", "gains", // needs: which. "gains" of a run, too: its gains are not the ones saved
  "new-gains",     // the refit was accepted, and Kp and Ki were not saved again for it;   needs: which
  "duty",          // the open loop of the transfer would ask this twin for a command beyond what the firmware takes: its parameters are to be looked at;   needs: which twin
  "notice",        // the notice of the second session was not shown yet
  "prediction",    // needs: the predictions to write again, for what will be run now
  "done",          // as many runs as there can be;   needs: the role
  "used",          // what already went into a run, or a run that is not new
  "use",           // the run is out of the declared use
  "code",          // the code or its knobs are not the ones of the run it goes with
  "asked",         // the question is not asked with these answers;   needs: the field that decides
  "hint", "delivery", "class", "no-case",
  "big",           // the delivery would not hold it;   needs: what weighs the most in it;   detail: how many bytes are missing
  "base",          // of orderFaults: what a run says it was made with is not what the state had
  // of what was given
  "field", "value", "range", "role", "test", "origin", "record", "same",
]);

const isNum = v => typeof v === "number" && Number.isFinite(v), object = v => v !== null && typeof v === "object" && !Array.isArray(v), within = (v, [lo, hi]) => isNum(v) && v >= lo && v <= hi;
const LONE = /[\ud800-\udfff]/u, isText = (v, max) => typeof v === "string" && v.length <= max && !LONE.test(v);
const need = (why, ...needs) => ({ why, needs }), no = (why, detail = null, needs = []) => ({ ok: false, why, needs, detail }), shut = lock => ({ ok: false, ...lock, detail: null }), done = state => ({ ok: true, state });
export const keyOf = caseId => `pcl-m9-${caseId}`;
const TESTS = new Map(kitTests({ sim, criteria }).map(t => [t.id, t])), MENU_IDS = Object.freeze(criteria.MENU.map(m => m.id));

// ---- the fields ----
const number = (unit, min, max) => ({ kind: "number", unit, min, max }), text = max => ({ kind: "text", max }), choice = (...options) => ({ kind: "choice", options: Object.freeze(options) });
const foretold = { prediction: true, kept: true }, stays = { kept: true };
// asked: whether the question is asked with the answers so far, or the field that decides;   after: what has to be there first, besides the step's own order
const list = [];
const field = (step, id, type, { prediction = false, kept = false, asked = null, after = null } = {}) =>
  list.push(Object.freeze({ id, session: step[0] === "e" ? 0 : step[0] === "t" ? 4 : Number(step[1]), step, ...type, prediction, kept, unsure: prediction, asked, after }));
const speed = number("rad/s", -100, 100), counts = number("counts", -100000, 100000), friction = number("V", 0, 100), whichRun = choice(...MENU_IDS), judged = choice("accept", "refit", "reject");
const is = (id, ...values) => s => (values.includes(valueOf(s, id)) ? null : need("asked", id)), ran = (role, n = 1) => s => (runsOf(s, role).length >= n ? null : need("run", role)), said = (...ids) => s => unanswered(s, ids);

field("e-1", "e1-k", number("rad/(s·V)", -100, 100)); field("e-1", "e1-v", number("V", -100, 100));
field("e-2", "e2", text(TEXT.normal)); field("e-3", "e3", text(TEXT.normal));
field("e-4", "e4-kp", number("", -100, 100)); field("e-4", "e4-ki", number("", -100, 100));
field("e-5", "e5-acts", number("", 0, 100)); field("e-5", "e5-reads", number("", 0, 100));

field("s1-1", "s1-sign", choice("up", "down"), foretold); field("s1-1", "s1-turn", counts, foretold);
field("s1-1", "s1-zero-seen", counts); field("s1-1", "s1-sign-seen", choice("up", "down")); field("s1-1", "s1-turn-seen", counts);
field("s1-2", "s1-ladder", choice("a", "b"), stays);
for (let i = 1; i <= C.ladder.levels.length; i++) field("s1-2", `s1-step-${i}`, speed, { ...foretold, asked: s => (i <= (valueOf(s, "s1-ladder") === "b" ? C.ladderB : C.ladder).levels.length ? null : need("asked", "s1-ladder")) });
field("s1-2", "s1-peak", number("A", 0, 100), foretold);
field("s1-4", "s1-hand-k", number("rad/(s·V)", -100, 100), foretold); field("s1-4", "s1-hand-vpos", friction, foretold); field("s1-4", "s1-hand-vneg", friction, foretold);
field("s1-4", "s1-expected", text(TEXT.normal), foretold);
field("s1-4", "s1-residual", text(TEXT.normal), { after: s => (s.twins.s1 ? null : need("twin", "s1")) }); field("s1-4", "s1-range", text(TEXT.normal), { after: s => (s.twins.s1 ? null : need("twin", "s1")) });
field("s1-5", "s1-speed", speed, foretold); field("s1-5", "s1-why", text(TEXT.normal), { after: ran("reserved") });

const noticed = s => (s.mode === "simulated" && s.notice === null ? need("notice") : null);
field("s2-0", "s2-route", choice("gains", "complete", "translate")); for (const what of ["gain", "limit", "state"]) field("s2-0", `s2-c-${what}`, text(TEXT.short));
field("s2-2", "s2-gap", text(TEXT.normal), { ...foretold, after: noticed });
field("s2-3", "s2-where", text(TEXT.normal), { ...stays, after: ran("main", 2) });
field("s2-3", "s2-sum", counts, { after: ran("main", 2) }); field("s2-3", "s2-sum-why", text(TEXT.normal), { after: ran("main", 2) });
const afterWhere = s => ran("main", 2)(s) ?? unanswered(s, ["s2-where"]);
field("s2-3", "s2-kit-start", number("ms", 0, 100000), { after: afterWhere }); field("s2-3", "s2-twin-start", number("ms", 0, 100000), { after: afterWhere });
field("s2-4", "s2-kind", choice("cause", "effect"), stays);
field("s2-4", "s2-cause", text(TEXT.normal), { ...foretold, asked: is("s2-kind", "cause") }); field("s2-4", "s2-rival", text(TEXT.normal), { ...foretold, asked: is("s2-kind", "cause") });
field("s2-4", "s2-effect", text(TEXT.normal), { ...foretold, asked: is("s2-kind", "effect") });
field("s2-4", "s2-test-run", whichRun, stays);
// what is expected of a run is written for a run that was chosen
for (const id of ["s2-if-first", "s2-if-second", "s2-keeps"]) field("s2-4", id, text(TEXT.normal), { ...foretold, after: said("s2-kind", "s2-test-run") });
field("s2-4", "s2-fell", text(TEXT.normal), { after: ran("test") });
field("s2-5", "s2-confirm-run", whichRun, stays); field("s2-5", "s2-expected", text(TEXT.normal), { ...foretold, after: said("s2-confirm-run") });
field("s2-5", "s2-decision", judged, stays); field("s2-5", "s2-tested", text(TEXT.long)); field("s2-5", "s2-reject", text(TEXT.normal), { asked: is("s2-decision", "reject") });

for (const i of [1, 2]) field("s3-1", `s3-stop-${i}`, counts, foretold);
for (const i of [1, 2]) field("s3-1", `s3-second-${i}`, counts, { ...foretold, asked: s => (changeOf(s, "s3") ? null : need("asked", "s3")) });
field("s3-1", "s3-risk", text(TEXT.normal), foretold);
field("s3-4", "s3-decision", judged, stays); field("s3-4", "s3-largest", text(TEXT.long)); field("s3-4", "s3-range", text(TEXT.normal));

field("t-2", "t-quantities", text(TEXT.long), foretold); field("t-2", "t-open-speed", speed, foretold); field("t-2", "t-lag", counts, foretold); field("t-2", "t-lag-how", text(TEXT.short), foretold);
field("t-2", "t-plan", text(TEXT.normal), foretold); field("t-2", "t-plan-lag", counts, foretold); field("t-2", "t-plan-how", text(TEXT.normal), foretold); field("t-2", "t-plan-overshoot", choice("yes", "no"), foretold);
field("t-2", "t-final-speed", speed, foretold); field("t-2", "t-final-why", text(TEXT.normal), foretold);
field("t-4", "t-compare", text(TEXT.long)); field("t-4", "t-cost", text(TEXT.normal)); field("t-4", "t-untested", text(TEXT.normal));
export const FIELDS = Object.freeze(list), FIELD = new Map(FIELDS.map(f => [f.id, f]));
const T_ITEMS = FIELDS.filter(f => f.step === "t-2").map(f => f.id), LADDER_STEPS = C.ladder.levels.map((_, i) => `s1-step-${i + 1}`);

// ---- the runs: the session, the step, the supply, how many there can be (each: of one test; every: of them all), and the answers that the lock looks at, whose instants go in the run's base.
// A bench's records, all of them, have to fit in the delivery ----
const role = (session, step, supply, each, every, answers = [], low = false) => Object.freeze({ session, step, supply, each, every, low, answers: Object.freeze(answers) });
export const ROLES = Object.freeze({
  zero: role(1, "s1-1", "s1", 2, 2), small: role(1, "s1-1", "s1", 2, 2), ladder: role(1, "s1-3", "s1", 2, 2, ["s1-ladder", ...LADDER_STEPS]), reserved: role(1, "s1-5", "s1", 1, 1, ["s1-speed"]),
  main: role(2, "s2-3", "s2", 2, 2, ["s2-gap"]), test: role(2, "s2-4", "s2", 2, 6, ["s2-kind", "s2-cause", "s2-rival", "s2-effect", "s2-test-run", "s2-if-first", "s2-if-second"]), confirm: role(2, "s2-5", "s2", 2, 6, ["s2-confirm-run", "s2-expected"]),
  position: role(3, "s3-2", "s3", 2, 2, ["s2-decision", "s3-stop-1", "s3-stop-2", "s3-second-1", "s3-second-2", "s3-risk"]),
  base: role(4, "t-1", "t", 1, 1, ["s2-decision", "s3-decision"]), open: role(4, "t-3", "t", 1, 1, T_ITEMS, true), unchanged: role(4, "t-3", "t", 1, 1, T_ITEMS, true), correction: role(4, "t-3", "t", 4, 4, T_ITEMS, true),
});
const TEST_OF = Object.freeze({ zero: "zero", small: "small", reserved: "reserved", main: testId("main"), position: "s3-position", base: "t-step", open: "open", unchanged: "t-step", correction: "t-step" });
export const menuOf = test => criteria.MENU.find(m => testId(m.id) === test) ?? null;
const fits = (name, test) => (name === "ladder" ? test === "ladder-a" || test === "ladder-b" : name === "test" || name === "confirm" ? menuOf(test) !== null : TEST_OF[name] === test);
export const isClosed = test => test !== "open" && TESTS.get(test).profile.some(p => p.kind === "speed" || p.kind === "position");
const runsOf = (s, name, test) => s.runs.filter(r => r.role === name && (test === undefined || r.test === test));

// ---- reading a state ----
export const latest = kept => (kept ? kept.later.at(-1) ?? kept.first : null);
export const valueOf = (s, id) => latest(s.answers[id])?.value ?? null;          // null: not answered, or not known
const unanswered = (s, ids) => { const lacking = ids.filter(id => !s.answers[id] && !FIELD.get(id).asked?.(s)); return lacking.length ? need("answer", ...lacking) : null; };
const supplyOf = (s, id) => latest(s.supplies[id])?.value ?? null, noSupply = (s, id) => (supplyOf(s, id) === null ? need("supply", id) : null);
export const lowSupply = s => supplyOf(s, "t-low") ?? LIMIT.transfer.supply;
const changeOf = (s, which) => { const e = latest(s.twins[which]); return e?.parameter ? e : null; };       // the second twin of a session, unless it was taken back
const refitted = (s, session) => valueOf(s, `${session}-decision`) === "refit" && changeOf(s, session) !== null;
const firstOfT = s => runsOf(s, "base")[0] ?? null;
const finalOf = s => firstOfT(s)?.base.final ?? (refitted(s, "s3") ? "s3" : refitted(s, "s2") ? "s2" : "s1");       // the first run of the transfer fixes the twin of all of it
// The twin's parameters: the first session's; with the parameter changed in the second or in the third; or the one the decisions left ("final"). null: there is none
export function motorOf(s, which = "s1") {
  const own = latest(s.twins.s1), from = which === "final" ? finalOf(s) : which, change = from === "s1" ? null : changeOf(s, from);
  if (!own || (from !== "s1" && !change)) return null;
  return { K: own.K, tau: own.tau, vPos: own.vPos, vNeg: own.vNeg, ...(change ? { [change.parameter]: change.value } : {}) };
}
// The gains worked out again for the twin that was accepted, or null: they are not there, or they are of a twin before it
const endGains = (s, which) => {
  const g = s.gains[`${which}-end`], refit = changeOf(s, which);
  return g && refit && g.at > refit.at ? g : null;
};
// The gains of a run: the second session's first ones, but for the transfer, which takes the ones of the twin that was accepted. After its first run neither the twin nor any gains can change
// (refit, setGains, resume). null: not saved yet
export function gainsOf(s, name) {
  const from = ROLES[name].session === 4 ? finalOf(s) : "s1", g = from === "s1" ? s.gains.s2 : endGains(s, from);
  return g ? { Kp: g.Kp, Ki: g.Ki } : null;
}
// The open-loop command of the transfer: what the model asks for the reference, with the old supply
const dutyOf = (motor, volts) => Number(((LIMIT.transfer.ref / motor.K + motor.vPos) / volts).toFixed(4));
export function openDuty(s) {
  const m = motorOf(s, "final"), volts = supplyOf(s, "t");
  return m && volts !== null ? dutyOf(m, volts) : null;
}

// ---- the steps, in order; lacks: what a step does not have yet, or null ----
// The answers that have to be newer than the instant q
const older = (s, ids, q) => { const old = ids.filter(id => s.answers[id] && !(latest(s.answers[id]).at > q)); return old.length ? need("prediction", ...old) : null; };
// A new run made twice with the twin as it is now: what was run before the parameter was chosen confirms nothing
const confirmed = s => { const at = latest(s.twins.s2)?.at ?? null, own = runsOf(s, "confirm").filter(r => (r.base.twins.s2 ?? null) === at); return own.some(r => own.filter(x => x.test === r.test).length >= 2); };
function decided(s, session) {                 // the decision, and what a refit cannot do without
  const id = `${session}-decision`, lock = unanswered(s, [id]);
  if (lock || valueOf(s, id) === "reject") return lock;
  if (valueOf(s, id) === "refit" && !changeOf(s, session)) return need("twin", session);
  return session === "s2" && !confirmed(s) ? need("run", "confirm") : null;
}
const STEPS = Object.freeze([
  ["s1-1", s => (s.mode === "file" ? null : noSupply(s, "s1"))],
  ["s1-2", s => (s.mode === "bench" ? null : unanswered(s, ["s1-ladder", ...LADDER_STEPS]))],       // on a bench the order is the student's word
  ["s1-3", ran("ladder")], ["s1-4", s => (s.twins.s1 ? null : need("twin", "s1"))], ["s1-5", ran("reserved")],
  ["s2-0", () => null], ["s2-1", s => (s.gains.s2 ? null : need("gains", "s2"))], ["s2-2", s => noticed(s) ?? noSupply(s, "s2") ?? unanswered(s, ["s2-gap"]) ?? older(s, ["s2-gap"], s.notice ?? 0)],
  ["s2-3", s => ran("main", 2)(s) ?? unanswered(s, ["s2-where"])], ["s2-4", ran("test")], ["s2-5", s => decided(s, "s2")],
  ["s3-1", s => noSupply(s, "s3") ?? unanswered(s, ["s3-stop-1", "s3-stop-2", "s3-second-1", "s3-second-2", "s3-risk"])], ["s3-2", ran("position", 2)], ["s3-3", () => null], ["s3-4", s => decided(s, "s3")],
  // the answers of a transfer that was lost (load) are kept, but a new first run asks for them again
  ["t-1", ran("base")], ["t-2", s => unanswered(s, T_ITEMS) ?? older(s, T_ITEMS, firstOfT(s)?.at ?? 0)], ["t-3", ran("correction")], ["t-4", s => unanswered(s, ["t-compare", "t-cost", "t-untested"])],
].map(([id, lacks]) => Object.freeze({ id, session: id[0] === "t" ? 4 : Number(id[1]), lacks })));
export const STEP_IDS = Object.freeze(STEPS.map(x => x.id));
const lacking = (s, steps) => { for (const x of steps) { const l = x.lacks(s); if (l) return { step: x.id, ...l }; } return null; }, bare = l => l && { why: l.why, needs: l.needs };
function sessionLock(s, session) {
  if (session > 1 && s.mode === "file") return need("mode");
  if (session > 2 && s.scope === "minimal") return need("scope");
  // A new S1 fit can invalidate the gains supplied for a later session. Resume it to get a new pair.
  if (session > 2 && s.resumed[session] && !s.gains.s2) return need("gains", "s2");
  // a session that has a run in it stays open, whatever is revised in the ones before
  return session === 1 || s.resumed[session] || s.runs.some(r => ROLES[r.role].session === session) ? null : bare(lacking(s, STEPS.filter(x => x.session === session - 1)));
}
const stepLock = (s, id) => { const at = STEPS.findIndex(x => x.id === id), { session } = STEPS[at]; return sessionLock(s, session) ?? bare(lacking(s, STEPS.slice(0, at).filter(x => x.session === session))); };
const fieldLock = (s, f) => (f.session === 0 ? null : (s.mode === "file" && f.step === "s1-1" ? need("mode") : null) ?? stepLock(s, f.step) ?? f.asked?.(s) ?? f.after?.(s) ?? null);
// The first thing missing for the end, from the session it was resumed at
export function nextOf(s) {
  const from = Math.max(1, ...Object.keys(s.resumed).map(Number));
  if (from > 2 && !s.gains.s2) return { step: from === 3 ? "s3-1" : "t-1", ...need("gains", "s2") };
  return lacking(s, STEPS.filter(x => x.session >= from && x.session <= lastSession(s)));
}
export const finished = s => nextOf(s) === null;
// Completion is the same milestone as in nextOf(), even for an earlier
// session after a resume. A student can still return to optional blanks.
export function sessionStatus(s, n) {
  if (sessionLock(s, n)) return "locked";
  return lacking(s, STEPS.filter(x => x.session === n)) ? "open" : "done";
}
export function blanksOf(s) {
  const decision = valueOf(s, "s2-decision"), lacks = [...(decision === "reject" && !s.twins.s2 ? ["s2-contrast"] : []), ...(decision === "accept" && !confirmed(s) ? ["s2-confirmation"] : [])];
  return [...FIELDS.filter(f => f.session && !s.answers[f.id] && !fieldLock(s, f)).map(f => ({ session: f.session, id: f.id, kind: "field" })), ...lacks.map(id => ({ session: 2, id, kind: "evidence" }))];
}

// ---- the locks ----
export function hash(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return (h >>> 0).toString(16).padStart(8, "0"); }
export const correctionId = (code, knobs) => hash(code + "\u0000" + JSON.stringify(Object.entries(knobs ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))));
const lastAt = list => list.reduce((m, r) => Math.max(m, r.at), 0), whenOf = (s, id) => latest(s.answers[id])?.at ?? 0;

const ofOldTwin = (s, test) => runsOf(s, "confirm", test).some(r => (r.base.twins.s2 ?? null) !== (latest(s.twins.s2)?.at ?? null));       // a confirmation of a twin before the one there is
// A run of the menu: the one that was written, new, and with what is expected of it written after it was chosen, after the last run of another one and, to confirm, after the twin's last change
function chosenRun(s, name, test) {
  const written = name === "test" ? "s2-test-run" : "s2-confirm-run", expects = name === "test" ? ["s2-if-first", "s2-if-second"] : changeOf(s, "s2") ? ["s2-expected"] : [];
  const lock = unanswered(s, [...(name === "test" ? ["s2-kind", "s2-cause", "s2-rival", "s2-effect"] : []), written, ...expects]);
  if (lock) return lock;
  if (test === undefined) return null;
  if (testId(valueOf(s, written)) !== test) return need("answer", written);
  if (s.runs.some(r => r.test === test && r.role !== name) || (name === "confirm" && ofOldTwin(s, test))) return need("used", written);
  if (name === "confirm" && menuOf(test).kind === "reverse") return need("use", written);
  return older(s, expects, Math.max(whenOf(s, written), name === "test" ? whenOf(s, "s2-kind") : latest(s.twins.s2)?.at ?? 0, lastAt(s.runs.filter(r => r.role === name && r.test !== test))));
}
function changedLock(s, id) {                  // a correction that is not the last one seen at the lower supply, on the twin or on the kit
  const seen = lastAt([...s.low.seen, ...runsOf(s, "correction").map(r => ({ at: r.at, id: correctionId(s.codes[r.code], r.knobs) }))].filter(r => r.id !== id));
  return older(s, latest(s.answers["t-plan-lag"])?.unsure ? ["t-plan-lag"] : ["t-plan-lag", "t-plan-how"], seen);
}
function baseLock(s) {                         // what the transfer's first run fixes has to be ready
  const from = finalOf(s);
  return from !== "s1" && !endGains(s, from) ? need("new-gains", `${from}-end`) : Math.abs(openDuty(s)) > OPEN_MOST ? need("duty", from) : null;
}
function runLock(s, { role: name, test, code, knobs }) {
  if (!Object.hasOwn(ROLES, name)) return need("role");
  const r = ROLES[name];
  const lock = (s.mode === "file" && !["ladder", "reserved"].includes(name) ? need("mode") : null) ?? stepLock(s, r.step) ?? (s.mode === "file" ? null : noSupply(s, r.supply));
  if (lock) return lock;
  if (runsOf(s, name).length >= r.every || (test !== undefined && runsOf(s, name, test).length >= r.each && !(name === "confirm" && ofOldTwin(s, test)))) return need("done", name);       // of an old twin: another run is to be chosen
  if (name === "ladder" && s.mode !== "bench" && test !== undefined && test !== `ladder-${valueOf(s, "s1-ladder")}`) return need("answer", "s1-ladder");
  if (name === "reserved") return unanswered(s, ["s1-speed"]) ?? older(s, ["s1-speed"], latest(s.twins.s1).at);       // of the twin as it is now
  if (name === "test" || name === "confirm") return chosenRun(s, name, test);
  if (name === "position") return changeOf(s, "s3") ? older(s, ["s3-second-1", "s3-second-2"], changeOf(s, "s3").at) : null;
  if (name === "base") return baseLock(s);
  if (name === "unchanged") return ran("open")(s);
  if (name === "correction") return ran("open")(s) ?? ran("unchanged")(s) ?? (typeof code === "string" ? changedLock(s, correctionId(code, knobs)) : null);
  return null;
}
function hintLock(s, session, n) {
  if (![1, 2, 3].includes(session) || ![1, 2].includes(n)) return need("hint");
  const lock = sessionLock(s, session);
  if (lock) return lock;
  const entries = FIELDS.filter(f => f.session === session && f.prediction && s.answers[f.id]).flatMap(f => [s.answers[f.id].first, ...s.answers[f.id].later]), first = s.hints[`${session}-1`];
  if (n === 1) return entries.length ? null : need("hint");
  return first && entries.some(e => e.at > first) ? null : need("hint", ...(first ? [] : ["1"]));       // a second attempt: something predicted after the first hint
}
const SUPPLY_STEP = Object.freeze({ s1: "s1-1", s2: "s2-2", s3: "s3-1", t: "t-1", "t-low": "t-3" });
export function lockOf(s, what) {
  if (object(what)) return what.role !== undefined ? runLock(s, what) : what.supply !== undefined ? (Object.hasOwn(SUPPLY_STEP, what.supply) ? stepLock(s, SUPPLY_STEP[what.supply]) : need("field")) : hintLock(s, what.hint, what.n);
  if (STEP_IDS.includes(what)) return stepLock(s, what);
  if (FIELD.has(what)) return fieldLock(s, FIELD.get(what));
  if (what === "fit") return stepLock(s, "s1-4") ?? unanswered(s, ["s1-hand-k", "s1-hand-vpos", "s1-hand-vneg"]);
  if (what === "c") return sessionLock(s, 2) ?? (s.gains.s2 ? null : need("gains", "s2"));
  if (what === "low") return stepLock(s, "t-3");
  if (what === "reveal") return s.mode !== "simulated" ? need("no-case") : s.numbered === "given" ? need("class") : s.delivered?.last && finished(s) ? null : need("delivery");
  throw new Error(`m9-session: nothing is called ${what}`);
}
export function closesOf(s, what) {
  if (typeof what === "string") return FIELD.get(what)?.kept && !s.answers[what] ? [`answers.${what}`] : [];
  const name = what?.role, first = Object.hasOwn(ROLES, name) && !runsOf(s, name).length;
  return [...(first && ROLES[name].step !== "s1-1" && ROLES[name].session > 1 && !looped(s) ? ["twins.s1", "gains.s2"] : []), ...(first && name === "position" ? ["twins.s3"] : []),
    ...(first && name === "base" ? ["twins.s2", "twins.s3", "gains.s2-end", "gains.s3-end", "supplies.t"] : [])];
}

// ---- the room. The delivery is of MAX_BYTES at the most, and what does not fit is known before it is accepted, not at the end ----
const ENTRY = new Set(FIELDS.filter(f => f.session === 0).map(f => f.id));
export const deliverable = s => ({ ...s, answers: Object.fromEntries(Object.entries(s.answers).filter(([id]) => !ENTRY.has(id))) });       // the entry is not graded, and does not go
export const firmwareOf = s => [...new Set([...s.runs.filter(r => r.log).map(r => r.log.source), ...(s.c?.test ? [s.c.test.source] : [])])].sort();
// The most bytes of a part of the results, by the shape of m9-delivery.js's rows. A number of ten digits takes 18 characters at the most ("-0.000001234567891"): THREE of them, with their brackets and
// commas, or ONE and two null; ROW, the stretch, the reading and the limit. A part has rows, or the reason why it has none, with its detail cut to 200 characters (REASON), and never both.
// test_m9_delivery.py holds each part of each walk to it
const REASON = 700, PART = 60, ROW = 48, THREE = 59, ONE = 32, rows = (n, runs = 1, cell = THREE) => n * (ROW + runs * cell);
const ROWS = Object.freeze({ fit: rows(5) + rows(4, C.ladderB.repeats, ONE), reserved: rows(LIMIT.reserved.steps), position: rows(6, 2), transfer: rows(10), open: rows(2), peak: rows(2), c: rows(8), given: rows(6), supplies: rows(SUPPLIES.length), order: 0 });
const stepsIn = test => TESTS.get(test).profile.filter(p => p.kind === "speed" && p.ref !== 0).length;
export const mostOf = (kind, test) => Math.max(REASON, PART + (kind === "speed" ? rows(4 + 3 * stepsIn(test), 2) : ROWS[kind]));       // speed: three readings a step, one more from rest, the lag and the two of the runs
function resultsMost(s) {
  const has = name => runsOf(s, name).length, tests = [...new Set(s.runs.filter(r => ["main", "test", "confirm"].includes(r.role)).map(r => r.test))];
  return mostOf("supplies") + mostOf("given") + mostOf("order") + (has("ladder") ? mostOf("fit") : 0) + has("reserved") * mostOf("reserved") + tests.reduce((n, test) => n + (s.twins.s2 ? 2 : 1) * mostOf("speed", test), 0) + (has("main") ? mostOf("peak") : 0)
    + (has("position") ? (s.twins.s3 ? 2 : 1) * mostOf("position") : 0) + has("base") * (mostOf("peak") + mostOf("transfer")) + has("open") * mostOf("open") + (has("unchanged") + has("correction")) * mostOf("transfer") + (s.c?.test ? mostOf("c") : 0);
}
const ENVELOPE = 600;                          // bytes: the names around the session and the results, the versions, and the marks (a delivery, a hint) that no action refuses
const sizeOf = s => bytesOf(JSON.stringify(deliverable(s))) + resultsMost(s) + ENVELOPE + bytesOf(JSON.stringify(firmwareOf(s)));
export function roomOf(s) {
  const size = v => bytesOf(JSON.stringify(v)), d = deliverable(s), { answers, runs, codes, c, ...rest } = d, bytes = sizeOf(s);
  return { bytes, left: MAX_BYTES - bytes, most: [...Object.entries(answers).map(([id, v]) => [`answers.${id}`, size(v)]), ...runs.map((r, i) => [`runs.${i}`, size(r)]), ...codes.map((v, i) => [`codes.${i}`, size(v)]), ["c", size(c)], ["marks", size(rest)], ["results", resultsMost(s)]]
    .map(([part, n]) => ({ part, bytes: n })).sort((a, b) => b.bytes - a.bytes) };
}
// The most that the questions with no answer yet can take, for a code or a record not to take their place: a text of accented Portuguese has some 5 % more bytes than characters
const lastSession = s => (s.mode === "file" ? 1 : s.scope === "minimal" ? 2 : 4);
const owed = s => FIELDS.filter(f => f.session && f.session <= lastSession(s) && !s.answers[f.id]).reduce((n, f) => n + 60 + (f.kind === "text" ? Math.ceil(1.05 * f.max) : 0), 0);
// The entries that the runs were made with, of each kept thing
function pinsOf(s) {
  const pins = { answers: {}, twins: {}, supplies: {} }, pin = (part, id, at) => (pins[part][id] ??= new Set()).add(at);
  for (const [id, at] of Object.entries(s.low.answers)) pin("answers", id, at);
  for (const { role: name, base, at: runAt } of s.runs) {
    for (const [id, at] of Object.entries(base.answers)) pin("answers", id, at);
    for (const [id, at] of Object.entries(base.twins)) pin("twins", id, at);
    if (base.supply !== null) pin("supplies", ROLES[name].supply, base.supply);
    // The transfer also has a lower supply. base.supply dates the original
    // scaling voltage; setupFault separately replays the low voltage in force
    // at the run. Keep both revisions, without changing the saved format.
    if (ROLES[name].low) {
      const low = latest(keptBefore(s.supplies, runAt)["t-low"]);
      if (low) pin("supplies", "t-low", low.at);
    }
  }
  return pins;
}
// Compare two *read* states of a virtual case before replacing a local copy.
// Clocks alone cannot distinguish two attempts made on different computers.
// Compare pinned revisions themselves, not just their dates. The code pool
// can be renumbered when the optional C comparison is replaced.
export function continuesCase(old, next) {
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (old.clock > next.clock || ["v", "caseId", "scope", "numbered", "mode"].some(k => old[k] !== next[k])) return false;
  if (old.clock === next.clock) return serialize(old) === serialize(next);
  if (["notice", "revealed"].some(k => old[k] !== null && old[k] !== next[k])) return false;
  for (const kind of ["hints", "resumed", "measured"]) {
    if (Object.entries(old[kind]).some(([key, v]) => next[kind][key] !== v)) return false;
  }
  if (old.delivered && (!next.delivered || next.delivered.at < old.delivered.at)) return false;
  for (const f of FIELDS) {
    if (f.kept && old.answers[f.id] && !equal(old.answers[f.id].first, next.answers[f.id]?.first)) return false;
  }
  const run = (s, i) => {
    const r = s.runs[i];
    return r && { ...r, code: r.code === null ? null : s.codes[r.code] };
  };
  if (old.runs.some((_, i) => !equal(run(old, i), run(next, i)))) return false;
  const entry = (k, at) => k && [k.first, ...k.later].find(e => e.at === at);
  for (const [part, ids] of Object.entries(pinsOf(old))) {
    for (const [id, times] of Object.entries(ids)) for (const at of times) {
      if (!equal(entry(old[part][id], at), entry(next[part][id], at))) return false;
    }
  }
  if (old.low.first !== null && (old.low.first !== next.low.first || !equal(old.low.answers, next.low.answers))) return false;
  // sawLow keeps just the two most recent distinct corrections. A repeated
  // view advances its date and can move a correction to the end of the list.
  const seen = old.low.seen.slice();
  for (const item of next.low.seen.filter(x => x.at > old.clock)) {
    const i = seen.findIndex(x => x.id === item.id);
    if (i !== -1) seen.splice(i, 1);
    seen.push(item);
  }
  return equal(seen.slice(-2), next.low.seen);
}
const looseIn = (k, pins) => k.later.filter(e => !pins?.has(e.at)), without = (k, gone) => ({ first: k.first, later: k.later.filter(e => !gone.includes(e)), dropped: k.dropped + gone.length });
const KEPT = Object.freeze(["answers", "twins", "supplies"]);
// Of what no run was made with, the last MAX_LATER stay
function trimmed(s) {
  const pins = pinsOf(s), parts = {};
  for (const part of KEPT) for (const [id, k] of Object.entries(s[part])) { const gone = looseIn(k, pins[part][id]).slice(0, -MAX_LATER); if (gone.length) (parts[part] ??= { ...s[part] })[id] = without(k, gone); }
  return { ...s, ...parts };
}
// The new state of an action, if the delivery holds it. What gives its place first are the revisions that are neither the last one nor of a run, the oldest first
function settled(before, after, reserve = 0) {
  let s = trimmed(after), over = sizeOf(s) + reserve - MAX_BYTES;
  if (over <= 0) return done(s);
  const pins = pinsOf(s), spare = KEPT.flatMap(part => Object.entries(s[part]).flatMap(([id, k]) => looseIn(k, pins[part][id]).filter(e => e !== latest(k)).map(e => ({ part, id, e })))).sort((a, b) => a.e.at - b.e.at);
  for (const { part, id, e } of spare) {
    s = { ...s, [part]: { ...s[part], [id]: without(s[part][id], [e]) } };
    over = sizeOf(s) + reserve - MAX_BYTES;
    if (over <= 0) return done(s);
  }
  if (sizeOf(s) <= sizeOf(before)) return done(s);      // what takes less than what was there is never refused
  return no("big", over, roomOf(after).most.filter(x => x.part !== "results" && x.part !== "marks").slice(0, 3).map(x => x.part));
}

// ---- the actions ----
export function newState({ caseId, mode = "simulated", scope = "full", numbered = mode === "simulated" ? "drawn" : null } = {}) {
  const r = readState({ v: VERSION, caseId: mode === "file" ? EXAMPLE_CASE : caseId, mode, scope, numbered, clock: 0, answers: {}, supplies: {}, measured: {}, twins: {}, gains: {}, codes: [], runs: [], low: { first: null, answers: {}, seen: [] }, c: null,
    hints: {}, resumed: {}, replaced: {}, notice: null, delivered: null, revealed: null });
  if (!r.ok) throw new Error(`m9-session: a new state needs a case number, a mode and a scope (${r.at})`);
  return r.state;
}
const beside = (kept, entry) => (kept ? { ...kept, later: [...kept.later, entry] } : { first: entry, later: [], dropped: 0 });       // trimmed() takes out what is too much
const same = (a, b) => { const { at: _, ...x } = a, { at: __, ...y } = b; return JSON.stringify(x) === JSON.stringify(y); };
const put = (s, part, id, value, more = {}) => ({ ...s, clock: s.clock + 1, [part]: { ...s[part], [id]: value }, ...more });

function answerFault(f, a) {
  if (!object(a)) return "an answer";
  if (Object.hasOwn(a, "unsure")) return f.unsure && a.unsure === true && isText(a.doubt, TEXT.doubt) && a.doubt.trim() !== "" ? null : "the doubt, in a sentence, of a prediction";
  if (f.kind === "number") return within(a.value, [f.min, f.max]) ? null : `a number from ${f.min} to ${f.max}`;
  if (f.kind === "choice") return f.options.includes(a.value) ? null : `one of ${f.options.join(", ")}`;
  return isText(a.value, f.max) && a.value.trim() !== "" ? null : `a text of 1 to ${f.max} characters`;
}
export function save(s, id, answer) {
  const f = FIELD.get(id), old = s.answers[id];
  if (!f) return no("field", id);
  const lock = fieldLock(s, f);
  if (lock) return shut(lock);
  const stays = f.kept || s.revealed !== null;
  if (answer === null) { if (stays || !old || old.later.length) return no("value", "this answer is kept"); const { [id]: _, ...answers } = s.answers; return done({ ...s, clock: s.clock + 1, answers }); }
  const bad = answerFault(f, answer);
  if (bad) return no("value", bad);
  const entry = { at: s.clock + 1, ...(answer.unsure ? { unsure: true, doubt: answer.doubt } : { value: answer.value }) };
  // the same button twice. Later on, the same prediction is a new one, which answers for what changed since; the same choice changes nothing
  if (old && same(latest(old), entry) && (!f.prediction || latest(old).at === s.clock)) return done(s);
  return settled(s, put(s, "answers", id, beside(stays || old?.later.length ? old : null, entry)));
}
export function declare(s, id, volts) {
  if (!SUPPLIES.includes(id) || s.mode === "file") return no("field", id);
  const lock = stepLock(s, SUPPLY_STEP[id]), range = id === "t-low" ? LOW_SUPPLY : C.declaredSupply;
  if (lock) return shut(lock);
  if (!within(volts, range)) return no("range", `from ${range[0]} to ${range[1]} V`, [id]);
  if (volts === supplyOf(s, id)) return done(s);
  return id === "t" && firstOfT(s) ? no("used") : settled(s, put(s, "supplies", id, beside(s.supplies[id], { at: s.clock + 1, value: volts })));
}
const meter = (s, id) => (id === "t-low" ? LIMIT.transfer.supply : sim.readSupply(s.caseId));
export function measure(s, id) {
  if (s.mode !== "simulated") return no("mode");
  if (!SUPPLIES.includes(id)) return no("field", id);
  const lock = stepLock(s, SUPPLY_STEP[id]), value = meter(s, id);
  return lock ? shut(lock) : { ...done(put(s, "measured", id, value)), value };
}

function looped(s) { return s.runs.some(r => isClosed(r.test)); }       // a run in a closed loop has used the gains, and is held against the twin
const motorFault = m => (object(m) ? PARAMETERS.find(k => !within(m[k], RANGES[k])) ?? null : "K");
// A first twin cannot change after a closed loop, so one with which the transfer could never be run is refused when it is given. The least supply that can be declared asks for the largest command
function beyondDuty(s, motor) {
  const u = s.scope === "full" ? dutyOf(motor, C.declaredSupply[0]) : 0;
  return u > OPEN_MOST ? no("duty", `the open loop of the transfer would be of ${u}, and the firmware takes up to ${OPEN_MOST}`, ["s1"]) : null;
}
const twinEntry = (at, by, run, m) => ({ at, by, run, K: m.K, tau: m.tau, vPos: m.vPos, vNeg: m.vNeg });
export function setTwin(s, motor, run) {
  const lock = lockOf(s, "fit"), ladders = runsOf(s, "ladder"), ladder = run === undefined && ladders.length === 1 ? ladders[0] : ladders.find(r => r.at === run);
  if (lock) return shut(lock);
  if (!ladder) return shut(need("run", "ladder"));
  if (looped(s)) return no("used");
  const bad = motorFault(motor);
  if (bad) return no("value", bad);
  const before = motorOf(s), next = put(s, "twins", "s1", beside(s.twins.s1, twinEntry(s.clock + 1, "fit", ladder.at, motor)));
  // Only supplied gains were computed from the old K and tau. Preserve the student's own choice.
  if (s.mode === "simulated" && s.gains.s2?.by === "given" && (before?.K !== motor.K || before?.tau !== motor.tau)) {
    const { s2, ...gains } = s.gains;
    next.gains = gains;
  }
  return beyondDuty(s, motor) ?? settled(s, next);
}
// A twin taken back is an entry like the others, with no parameter: what was predicted with the ones before it stays where it is
export function refit(s, which, change) {
  if (which !== "s2" && which !== "s3") return no("field", which);
  const lock = stepLock(s, which === "s2" ? "s2-5" : "s3-1");
  if (lock) return shut(lock);
  if (firstOfT(s) || (which === "s3" && runsOf(s, "position").length)) return no("used");
  if (change === null) return changeOf(s, which) ? settled(s, put(s, "twins", which, beside(s.twins[which], { at: s.clock + 1, parameter: null, value: null }))) : no("value", "there is no second twin");
  if (!object(change) || typeof change.parameter !== "string" || !Object.hasOwn(REFIT, change.parameter)) return no("value", `parameter: one of ${Object.keys(REFIT).join(", ")}`);
  if (!within(change.value, RANGES[change.parameter])) return no("value", `${change.parameter} from ${RANGES[change.parameter].join(" to ")}`);
  return settled(s, put(s, "twins", which, beside(s.twins[which], { at: s.clock + 1, parameter: change.parameter, value: change.value })));
}
const gainsFault = g => (object(g) && within(g.Kp, RANGES.Kp) && within(g.Ki, RANGES.Ki) ? null : "Kp and Ki are positive numbers");
export function setGains(s, id, gains) {
  if (!GAINS.includes(id)) return no("field", id);
  const session = id.slice(0, 2), lock = id === "s2" ? stepLock(s, "s2-1") : stepLock(s, session === "s2" ? "s2-5" : "s3-4") ?? (refitted(s, session) ? null : need("asked", `${session}-decision`));
  if (lock) return shut(lock);
  if (id === "s2" ? looped(s) : firstOfT(s)) return no("used");
  const bad = gainsFault(gains);
  return bad ? no("value", bad) : done(put(s, "gains", id, { at: s.clock + 1, by: "own", Kp: gains.Kp, Ki: gains.Ki }));
}
// To begin a session with what the ones before did not give: supplied, and marked so. What is the student's own is never replaced
export function resume(s, session, { twin = null, gains = null } = {}) {
  if (![2, 3, 4].includes(session)) return no("field", String(session));
  if (s.mode === "file") return no("mode");
  if (session > 2 && s.scope === "minimal") return no("scope");
  const at = s.clock + 1;
  if ((looped(s) && (twin || gains)) || (twin && latest(s.twins.s1)?.by === "fit") || (gains && s.gains.s2?.by === "own")) return no("used");
  if (twin && motorFault(twin)) return no("value", motorFault(twin));
  if (gains && gainsFault(gains)) return no("value", gainsFault(gains));
  if (!twin && !s.twins.s1) return shut(need("twin", "s1"));
  if (session > 2 && !gains && !s.gains.s2) return shut(need("gains", "s2"));
  if (!twin && !gains) {
    const lock = sessionLock(s, session);
    return lock && !Object.keys(s.resumed).some(n => Number(n) >= session) ? shut(lock) : done(s);
  }
  return (twin && beyondDuty(s, twin)) || settled(s, put(s, "resumed", session, s.resumed[session] ?? at, {
    twins: twin ? { ...s.twins, s1: beside(s.twins.s1, twinEntry(at, "given", null, twin)) } : s.twins, gains: gains ? { ...s.gains, s2: { at, by: "given", Kp: gains.Kp, Ki: gains.Ki } } : s.gains }));
}

// ---- the runs ----
const withCode = (codes, source) => (codes.includes(source) ? [codes, codes.indexOf(source)] : [[...codes, source], codes.length]);
const codeFault = code => (isText(code, MAX_CODE) && code.trim() !== "" ? null : `a text of 1 to ${MAX_CODE} characters`);
function knobsFault(k) {
  if (!object(k)) return "{ name: number }";
  const names = Object.keys(k);
  return names.length <= MAX_KNOBS && names.every(n => n !== "" && n !== "__proto__" && [...n].length <= 24 && !/[\u0000-\u001f\u007f-\u009f]/.test(n) && !LONE.test(n) && isNum(k[n])) ? null : `{ name: number }, at most ${MAX_KNOBS}`;
}
const alike = (a, b) => a.code === b.code && JSON.stringify(Object.entries(a.knobs ?? {}).sort()) === JSON.stringify(Object.entries(b.knobs ?? {}).sort());
// The code and the knobs of a run in a closed loop, against the gains saved and the run it goes with. null: nothing wrong
function loopFault(s, name, test, code, knobs) {
  const bad = codeFault(code) ?? knobsFault(knobs);
  if (bad) return no("value", bad);
  if (name === "correction") return null;
  const want = { ...gainsOf(s, name), ...(name === "position" ? { Kpos: LIMIT.position.kpos } : {}) }, off = Object.keys(want).find(k => knobs[k] !== want[k]);
  if (off) return no("gains", `${off} is ${knobs[off]}, and the one saved is ${want[off]}`, [off]);
  const pair = name === "unchanged" ? firstOfT(s) : runsOf(s, name, test)[0];
  return pair && !alike({ code: s.codes[pair.code], knobs: pair.knobs }, { code, knobs }) ? no("code", null, [pair.role]) : null;
}
const nextRun = (s, session) => s.runs.reduce((m, r) => (ROLES[r.role].session === session ? Math.max(m, r.run + 1) : m), 0);

export function ask(s, { role: name, test: given, code = null, knobs = null }) {
  if (s.mode === "bench") return no("mode");
  const test = given ?? (name === "ladder" ? `ladder-${valueOf(s, "s1-ladder")}` : name === "test" || name === "confirm" ? testId(valueOf(s, name === "test" ? "s2-test-run" : "s2-confirm-run") ?? "") : TEST_OF[name]);
  const lock = runLock(s, { role: name, test, code, knobs });
  if (lock) return shut(lock);
  if (!fits(name, test)) return no("test", test);
  const closed = isClosed(test), bad = closed ? loopFault(s, name, test, code, knobs) : null;
  if (bad) return bad;
  const { session, supply, low } = ROLES[name], volts = s.mode === "file" ? sim.readSupply(EXAMPLE_CASE) : supplyOf(s, supply);
  const run = { caseId: s.caseId, mode: s.mode, clock: s.clock, role: name, test, run: nextRun(s, session), supply: low ? lowSupply(s) : volts, scale: volts, u: name === "open" ? openDuty(s) : null, code: closed ? code : null, knobs: closed ? { ...knobs } : null, base: baseOf(s, name) };
  // Price the entire run before showing anything. The count is a signed integer and the CRC always has eight digits.
  const room = added(s, run, { n: sim.startsOf(profileOf(run), sim.DEFAULT_SETTINGS.fs).n, end: Number.MIN_SAFE_INTEGER, crc: "00000000" }, null);
  return room.ok ? { ok: true, run } : room;
}
// The run's profile; on the simulated kit, with the supply that the transfer puts on it. For the twin and for a bench, the supply is a number beside it
export function profileOf(run, simulated = false) {
  const profile = run.test === "open" ? openProfile(run.u, sim) : TESTS.get(run.test).profile;
  return simulated && ROLES[run.role].low ? profile.map((p, i) => (i === 0 ? { ...p, supply: LIMIT.transfer.supply } : p)) : profile;
}
const asked = (s, run) => { const r = ask(s, run); return r.ok ? (JSON.stringify(r.run) === JSON.stringify(run) ? r : no("test", "the run is not the one that ask gave for this state")) : r; };
// What m9-sim.js's runKit or runKitLua takes for a run of a kit simulated, but for the controller
export function kitJob(s, run) {
  const own = s.mode === "bench" ? no("mode") : s.runs.includes(run) ? done(s) : asked(s, run);
  if (!own.ok) throw new Error(`m9-session: this run is not authorized (${[own.why, ...own.needs].join(" ")})`);
  return { caseId: s.caseId, session: ROLES[run.role].session, run: run.run, profile: profileOf(run, true), settings: { measured: run.scale } };
}
// The record of a kit simulated, as the page saves it (the CSV) and as the delivery makes it again
export function recordFor(run, log) {
  const gains = Object.fromEntries(["Kp", "Ki", "Kpos"].filter(k => isNum(run.knobs?.[k])).map(k => [k, run.knobs[k]]));
  return recordOf({ origin: "simulated", source: `m9-plant ${PLANT_VERSION}`, supply: run.supply, test: run.test, run: run.run, gains }, log);
}
export const markOf = record => ({ n: record.n, end: record.count[record.n - 1], crc: packLog(record).crc });
const whens = (kept, ids) => Object.fromEntries(ids.filter(id => kept[id]).map(id => [id, latest(kept[id]).at]));
const baseOf = (s, name) => ({ answers: whens(s.answers, ROLES[name].answers), twins: whens(s.twins, ["s1", "s2", "s3"]), supply: latest(s.supplies[ROLES[name].supply])?.at ?? null, final: ROLES[name].session === 4 ? finalOf(s) : null });
function added(s, run, mark, log) {
  const [codes, code] = run.code === null ? [s.codes, null] : withCode(s.codes, run.code);
  const after = { ...s, clock: s.clock + 1, codes, runs: [...s.runs, { at: s.clock + 1, role: run.role, test: run.test, run: run.run, supply: run.supply, scale: run.scale, u: run.u, code, knobs: run.knobs, mark, log, base: run.base }] };
  return settled(s, after, owed(s));
}
export function addRun(s, run, log) {
  const own = asked(s, run);
  return own.ok ? added(s, own.run, markOf(recordFor(own.run, log)), null) : own;
}

// Whether the record of a run and another one are of one acquisition: the criteria's rule (m9-criteria.js sameRun), which is the only one, with the profile of the run
const sameRun = (run, own, log) => own.test === log.test && criteria.sameRun(own, log, profileOf(run));
const unpacked = new WeakMap(), logOf = p => { if (!unpacked.has(p)) unpacked.set(p, unpackLog(p).log); return unpacked.get(p); };       // of a state's own packed records, which never change
// Why a bench's record is not of its run, or null: its supply, its length, its rate, its commands and the gains it says. What happened in the run (a fault, a late loop) is for the criteria to tell
function recordFault(log, run) {
  const { supply: id, low } = ROLES[run.role], range = low ? LOW_SUPPLY : C.declaredSupply, profile = profileOf(run), { starts, n } = sim.startsOf(profile, sim.DEFAULT_SETTINGS.fs);
  if (!within(run.supply, range)) return no("range", `the supply is of ${run.supply} V, and here it is from ${range[0]} to ${range[1]} V`, [low ? "t-low" : id]);
  if (log.fs !== sim.DEFAULT_SETTINGS.fs) return no("record", `${log.fs} Hz, not ${sim.DEFAULT_SETTINGS.fs}`);
  if (log.n !== n) return no("record", `${log.n} samples, not ${n}`);
  for (const [i, p] of profile.entries()) {
    const open = p.kind === "open", want = open ? p.u ?? p.volts / run.scale : p.ref ?? 0, column = open ? log.u : log.ref;
    for (let k = starts[i]; k < (starts[i + 1] ?? n); k++) if (Math.abs(column[k] - want) > 1e-3) return no("record", `sample ${k}: ${open ? "u" : "ref"} is ${column[k]}, not ${want}`);
  }
  // a correction may have gains of its own, and they are the ones of the page all the same
  const keys = run.knobs ? ["Kp", "Ki", ...(run.role === "position" ? ["Kpos"] : [])] : [];
  const off = keys.find(k => Object.hasOwn(run.knobs, k) !== Object.hasOwn(log.gains ?? {}, k) ||
    (Object.hasOwn(run.knobs, k) && Math.fround(log.gains[k]) !== Math.fround(run.knobs[k])));
  return off ? no("gains", `${off} is ${log.gains?.[off]} in the record, and ${run.knobs[off]} on the page`, [off]) : null;
}
export function addRecord(s, { role: name, log, code = null, knobs = null }) {
  if (s.mode !== "bench") return no("mode");
  if (!Object.hasOwn(ROLES, name)) return no("role");
  if (log?.origin !== "bench") return no("origin", log?.origin ?? null);
  if (!fits(name, log.test)) return no("test", log.test);
  const lock = runLock(s, { role: name, test: log.test, code, knobs });
  if (lock) return shut(lock);
  const closed = isClosed(log.test), bad = closed ? loopFault(s, name, log.test, code, knobs) : null;
  if (bad) return bad;
  const { supply, low } = ROLES[name], declared = low ? lowSupply(s) : supplyOf(s, supply);
  // with no supply in the header, the firmware turned volts into duty by its nominal one, and the supply is the one written on the page
  const run = { role: name, test: log.test, run: log.run, supply: log.supply ?? declared, scale: log.supply ?? DEFAULT_MOTOR.supply, u: name === "open" ? openDuty(s) : null, code: closed ? code : null, knobs: closed ? { ...knobs } : null };
  const wrong = recordFault(log, run);
  if (wrong) return wrong;
  const packed = packLog(log);
  if (s.runs.some(r => r.mark.crc === packed.crc || sameRun(r, logOf(r.log), log))) return no("same");
  return added(s, { ...run, base: baseOf(s, name) }, { n: log.n, end: log.count[log.n - 1], crc: packed.crc }, packed);
}
// The codes that something uses, and their new places
function tidy(s) {
  const used = [...new Set([...s.runs.map(r => r.code), ...(s.c ? [s.c.source, s.c.speed, s.c.position] : [])].filter(i => i !== null))].sort((a, b) => a - b), at = i => (i === null ? null : used.indexOf(i));
  return used.length === s.codes.length ? s : { ...s, codes: used.map(i => s.codes[i]), runs: s.runs.map(r => ({ ...r, code: at(r.code) })), c: s.c && { ...s.c, source: at(s.c.source), speed: at(s.c.speed), position: at(s.c.position) } };
}
// A bench's record that did not serve (a wire, a fault) gives its place to another one, and the state says how many did. One that opened a later step stays while there is a run of that step: a
// new record in its place would be after what it opened. So the last ones go first. The zero and the small command open nothing
export function dropRecord(s, at) {
  // The three runs of t-3 are ordered even though they share a step.
  const run = s.runs.find(r => r.at === at), place = r => 3 * STEP_IDS.indexOf(ROLES[r.role].step) + ({ unchanged: 1, correction: 2 }[r.role] ?? 0);
  if (s.mode !== "bench") return no("mode");
  if (!run) return no("field", String(at));
  const after = run.role === "zero" || run.role === "small" ? [] : [...new Set(s.runs.filter(r => place(r) > place(run)).map(r => r.role))];
  if (after.length || latest(s.twins.s1)?.run === at) return no("used", null, after);
  return done(trimmed(tidy({ ...s, clock: s.clock + 1, runs: s.runs.filter(r => r !== run), replaced: { ...s.replaced, [run.role]: (s.replaced[run.role] ?? 0) + 1 } })));
}
// Of the corrections seen on the twin at the lower supply, the last instant of each of the last two: that is enough to tell, of any correction, when another one was last seen
export function sawLow(s, { role: name, code = null, knobs = null }) {
  const lock = stepLock(s, "t-3");
  if (lock) return shut(lock);
  if (!ROLES[name]?.low) return no("role", name);
  const at = s.clock + 1, id = name === "correction" ? correctionId(code, knobs) : null;
  const answers = s.low.first === null ? whens(s.answers, T_ITEMS) : s.low.answers;
  return settled(s, { ...s, clock: at, low: { first: s.low.first ?? at, answers, seen: id === null ? s.low.seen : [...s.low.seen.filter(x => x.id !== id), { at, id }].slice(-2) } });
}

// ---- the C: its source, what its test printed, and the Lua it is held against ----
const COUNT_OF_TEST = VECTORS.reduce((n, v) => n + v.n, 0), FLOATS = 4 * COUNT_OF_TEST, STILL = Object.fromEntries(VECTORS.map(v => [v.id, new Float64Array(v.n)]));
const valueIn = w => (/nan/i.test(w) ? NaN : /inf/i.test(w) ? (w[0] === "-" ? -Infinity : Infinity) : Number(w) + 0);
// The numbers of a printed test as the floats they are, in base64: half of the text. → { ok: true, test } or { ok: false, why, line, detail }, the reader's of m9-vectors.js: compareC reads the text,
// here against its own gains and a Lua that does nothing, so what is kept is what the comparison takes, and there is no second reader
export function packTest(printed) {
  const lines = typeof printed === "string" ? printed.split("\n").map(l => l.trim()) : [], from = lines.indexOf(VECTOR_MAGIC), body = lines.slice(from + 1), lineOf = name => body.map(l => /^# (\w+)(?:: |\s)(.*)$/.exec(l)).find(m => m?.[1] === name)?.[2] ?? "";
  const own = Object.fromEntries(lineOf("gains").split(" ").map(p => p.split("=")).map(([k, v]) => [k, Number(v)])), gains = Object.fromEntries(["Kp", "Ki", "Kpos"].map(k => [k, isNum(own[k]) ? own[k] : 1]));
  const read = compareC(STILL, printed, { gains, kind: "position" });
  if (!read.ok && read.why !== "no-spare") return { ok: false, why: read.why, line: read.line, detail: read.detail };
  const head = { source: lineOf("source"), gains: lineOf("gains"), set: lineOf("set") };
  return { ok: true, test: { ...head, data: bytesToText(new Uint8Array(floatBytes(body.filter(l => l !== "" && l[0] !== "#").flatMap(l => l.split(/\s+/).map(valueIn))))) } };
}
const floatBytes = v => { const b = new DataView(new ArrayBuffer(4 * v.length)); v.forEach((x, i) => b.setFloat32(4 * i, x)); return b.buffer; };
const bytesToText = b => { let t = ""; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(t); };
// A test that is kept is one that would be kept again as it is. The set may be of an older page: whether it is this one's is for the comparison to tell
function testFault(p) {
  if (!object(p) || Object.keys(p).sort().join() !== "data,gains,set,source" || ![p.source, p.gains, p.set].every(x => typeof x === "string" && !x.includes("\n")) || !/^[0-9a-f]{8}$/.test(p.set)) return "the test's heading";
  if (typeof p.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(p.data) || p.data.length !== 4 * Math.ceil(FLOATS / 3) || atob(p.data).length !== FLOATS) return "the test's numbers";
  const again = packTest(unpackTest({ ...p, set: VECTOR_SET }));
  return again.ok && again.test.data === p.data && again.test.gains === p.gains && again.test.source === p.source ? null : `the test's ${again.why ?? "numbers"}`;
}
// The test's text again, with nine digits, which give the same floats back
export function unpackTest(p) {
  const s = atob(p.data), b = new DataView(new ArrayBuffer(s.length)), lines = [VECTOR_MAGIC, `# source: ${p.source}`, `# gains: ${p.gains}`, `# set: ${p.set}`];
  for (let i = 0; i < s.length; i++) b.setUint8(i, s.charCodeAt(i));
  let at = 0;
  for (const v of VECTORS) {
    lines.push(`# vector: ${v.id} ${v.n}`);
    for (let k = 0; k < v.n; k++) { const x = b.getFloat32(4 * at++); lines.push(Number.isNaN(x) ? "nan" : x === Infinity ? "inf" : x === -Infinity ? "-inf" : String(Number(x.toPrecision(9)))); }
  }
  return [...lines, `# end n=${at}`, ""].join("\n");
}
// source: the C, or null;   test: what it printed, or null (not done);   speed, position: the Lua of each loop, or null
export function saveC(s, { source = null, test = null, speed: a = null, position: b = null }) {
  const lock = lockOf(s, "c"), bad = [source, a, b].find(x => x !== null && codeFault(x));
  if (lock) return shut(lock);
  if (bad !== undefined) return no("value", codeFault(bad));
  const packed = test === null ? null : packTest(test);
  if (packed && !packed.ok) return no("record", `not a whole test of these inputs: ${packed.why}${packed.line === null ? "" : `, line ${packed.line}`}`, [packed.why]);
  let codes = s.codes;
  const place = x => { if (x === null) return null; const [list, i] = withCode(codes, x); codes = list; return i; }, c = { at: s.clock + 1, source: place(source), test: packed?.test ?? null, speed: place(a), position: place(b) };
  return settled(s, tidy({ ...s, clock: s.clock + 1, codes, c }), owed(s));
}

// ---- the marks ----
export function openHint(s, session, n) {
  const lock = hintLock(s, session, n), id = `${session}-${n}`;
  return lock ? shut(lock) : s.hints[id] ? done(s) : done(put(s, "hints", id, s.clock + 1));
}
export function showNotice(s) {
  const lock = s.mode !== "simulated" ? need("mode") : sessionLock(s, 2);
  return lock ? shut(lock) : done(s.notice !== null ? s : { ...s, clock: s.clock + 1, notice: s.clock + 1 });
}
// A delivery may be of a part of the work; it is the last one when nothing was missing
export const markDelivered = s => done({ ...s, clock: s.clock + 1, delivered: { at: s.clock + 1, last: finished(s) } });
export function reveal(s) {
  const lock = lockOf(s, "reveal");
  return lock ? shut(lock) : done(s.revealed !== null ? s : { ...s, clock: s.clock + 1, revealed: s.clock + 1 });
}

// ---- the order of what was done ----
const keptBefore = (parts, at) => Object.fromEntries(Object.entries(parts).filter(([, k]) => k.first.at < at).map(([id, k]) => [id, { ...k, later: k.later.filter(e => e.at < at) }]));
const marksBefore = (parts, at, of = v => v) => Object.fromEntries(Object.entries(parts).filter(([, v]) => of(v) < at));
// The state that a run was authorized with. What the runs were made with is never dropped, so nothing has to be guessed
export function stateAt(s, { at }) {
  return { ...s, clock: at - 1, answers: keptBefore(s.answers, at), supplies: keptBefore(s.supplies, at), twins: keptBefore(s.twins, at), gains: marksBefore(s.gains, at, g => g.at), runs: s.runs.filter(r => r.at < at),
    low: { ...s.low, seen: s.low.seen.filter(r => r.at < at) }, hints: marksBefore(s.hints, at), resumed: marksBefore(s.resumed, at), notice: s.notice !== null && s.notice < at ? s.notice : null };
}
export function orderFaults(s) {
  const fits = [s.twins.s1?.first, ...(s.twins.s1?.later ?? [])].filter(e => e?.by === "fit"), hands = ["s1-hand-k", "s1-hand-vpos", "s1-hand-vneg"].filter(id => fits.length && !(s.answers[id]?.first.at < fits[0].at));
  return [...(hands.length ? [{ at: "twins.s1", run: null, ...need("answer", ...hands), known: true }] : []), ...s.runs.flatMap((r, i) => {
    const was = stateAt(s, r), loop = r.code === null ? null : { code: s.codes[r.code], knobs: r.knobs }, lock = runLock(was, { role: r.role, test: r.test, ...loop }), { gone, off } = baseFault(s, r, was);
    // a reason that hangs on what is gone proves nothing; any other one that is there does
    const all = [lock, setupFault(was, r, loop), off.length ? need("base", ...off) : null].filter(Boolean).map(f => ({ at: `runs.${i}`, run: i, ...f, known: !(f.needs.length && f.needs.every(id => gone.includes(id))) }));
    return all.length ? [all.find(f => f.known) ?? all[0]] : [];
  })];
}
// What the run says it was made with, against what the state had then. off: the ids of what is not the same;   gone: of these, the ones whose own entry is not in the state any more, some having been dropped
function baseFault(s, r, was) {
  const had = baseOf(was, r.role), id = ROLES[r.role].supply, gone = [], off = [];
  const look = (kept, name, mine, theirs) => {
    if ((mine ?? null) === (theirs ?? null)) return;
    off.push(name);
    if (mine && kept?.dropped > 0 && kept.first.at < mine && mine < r.at && !kept.later.some(e => e.at === mine)) gone.push(name);
  };
  for (const part of ["answers", "twins"]) for (const name of new Set([...Object.keys(had[part]), ...Object.keys(r.base[part])])) look(s[part][name], name, r.base[part][name], had[part][name]);
  look(s.supplies[id], id, r.base.supply, had.supply);
  if (r.base.final !== had.final) off.push("final");
  return { gone, off };
}
// A run whose supply, gains or command are not the ones that the state had saved by then
function setupFault(was, r, loop) {
  const { supply: id, low } = ROLES[r.role];
  if (!(r.log && r.log.supply !== null)) {     // a bench's header has its own supply, which recordFault looks at
    const volts = was.mode === "file" ? sim.readSupply(EXAMPLE_CASE) : supplyOf(was, id);
    if (r.supply !== (low ? lowSupply(was) : volts) || r.scale !== (r.log ? DEFAULT_MOTOR.supply : volts)) return need("supply", low && (r.log || r.scale === volts) ? "t-low" : id);
  }
  if (r.role === "open") return r.u === openDuty(was) ? null : need("value", "u");
  const f = loop && loopFault(was, r.role, r.test, loop.code, loop.knobs);
  return f && need(f.why, ...f.needs);
}

// ---- strict reading. Each piece is read by itself, so a damaged state gives back the ones that are whole ----
class Bad extends Error { constructor(at, detail = null) { super(at); Object.assign(this, { at, detail }); } }
const bad = (at, detail) => { throw new Bad(at, detail); };
const exactly = (o, names, at) => { if (!object(o) || Object.keys(o).length !== names.length || !names.every(k => Object.hasOwn(o, k))) bad(at, `exactly ${names.join(", ")}`); return o; };
const PARTS = ["v", "caseId", "mode", "scope", "numbered", "clock", "answers", "supplies", "measured", "twins", "gains", "codes", "runs", "low", "c", "hints", "resumed", "replaced", "notice", "delivered", "revealed"];

function reading(clock) {
  const when = (v, at) => (Number.isInteger(v) && v >= 1 && v <= clock ? v : bad(at, "not an instant of this state"));
  const mark = (v, at) => (v === null ? null : when(v, at));
  const count = (v, at, most = MAX_CLOCK) => (Number.isInteger(v) && v >= 0 && v <= most ? v : bad(at, "not a count"));
  function kept(o, at, entry) {
    exactly(o, ["first", "later", "dropped"], at);
    if (!Array.isArray(o.later)) bad(`${at}.later`);
    const first = entry(o.first, `${at}.first`), later = o.later.map((e, i) => entry(e, `${at}.later.${i}`));
    [first, ...later].reduce((a, b) => (b.at > a.at ? b : bad(`${at}.later`, "out of order")));
    return { first, later, dropped: count(o.dropped, `${at}.dropped`) };
  }
  const answer = f => (e, at) => {
    const unsure = object(e) && Object.hasOwn(e, "unsure");
    exactly(e, unsure ? ["at", "unsure", "doubt"] : ["at", "value"], at);
    when(e.at, `${at}.at`);
    const wrong = answerFault(f, e);
    return wrong ? bad(at, wrong) : { ...e };
  };
  const volts = id => (e, at) => { exactly(e, ["at", "value"], at); when(e.at, `${at}.at`); return within(e.value, id === "t-low" ? LOW_SUPPLY : C.declaredSupply) ? { ...e } : bad(`${at}.value`, "out of range"); };
  const twin = (e, at) => {
    exactly(e, ["at", "by", "run", ...PARAMETERS], at); when(e.at, `${at}.at`);
    if (!["fit", "given"].includes(e.by) || (e.by === "given") !== (e.run === null)) bad(`${at}.by`);
    if (e.run !== null) when(e.run, `${at}.run`);
    return motorFault(e) ? bad(`${at}.${motorFault(e)}`, "out of range") : { ...e };
  };
  const change = (e, at) => { exactly(e, ["at", "parameter", "value"], at); when(e.at, `${at}.at`); return (e.parameter === null && e.value === null) || (typeof e.parameter === "string" && Object.hasOwn(REFIT, e.parameter) && within(e.value, RANGES[e.parameter])) ? { ...e } : bad(at); };
  const gains = (g, at) => { exactly(g, ["at", "by", "Kp", "Ki"], at); when(g.at, `${at}.at`); return ["own", "given"].includes(g.by) && !gainsFault(g) ? { ...g } : bad(at); };
  function base(b, at, r) {
    exactly(b, ["answers", "twins", "supply", "final"], at);
    const before = (v, where) => (when(v, where) < r.at ? v : bad(where, "not before the run")), { answers, session } = ROLES[r.role];
    const each = (part, known) => { if (!object(b[part]) || !Object.keys(b[part]).every(id => known.includes(id))) bad(`${at}.${part}`); return Object.fromEntries(Object.entries(b[part]).map(([id, v]) => [id, before(v, `${at}.${part}.${id}`)])); };
    if (session === 4 ? !["s1", "s2", "s3"].includes(b.final) : b.final !== null) bad(`${at}.final`);
    return { answers: each("answers", answers), twins: each("twins", ["s1", "s2", "s3"]), supply: b.supply === null ? null : before(b.supply, `${at}.supply`), final: b.final };
  }
  function run(r, at, codes, mode) {
    exactly(r, ["at", "role", "test", "run", "supply", "scale", "u", "code", "knobs", "mark", "log", "base"], at); when(r.at, `${at}.at`);
    if (!Object.hasOwn(ROLES, r.role) || typeof r.test !== "string" || !fits(r.role, r.test)) bad(`${at}.role`);
    if (!Number.isInteger(r.run) || !within(r.run, LOG_LIMITS.run) || (mode !== "bench" && r.run === SUPPLIED_RUN)) bad(`${at}.run`);
    for (const k of ["supply", "scale"]) if (!within(r[k], sim.LIMITS.supply)) bad(`${at}.${k}`);
    if (r.role === "open" ? !within(r.u, [-OPEN_MOST, OPEN_MOST]) : r.u !== null) bad(`${at}.u`);
    if (isClosed(r.test) ? !(Number.isInteger(r.code) && r.code >= 0 && r.code < codes.length) || knobsFault(r.knobs) : r.code !== null || r.knobs !== null) bad(`${at}.code`);
    exactly(r.mark, ["n", "end", "crc"], `${at}.mark`);
    if (!(Number.isInteger(r.mark.n) && Number.isInteger(r.mark.end) && typeof r.mark.crc === "string" && /^[0-9a-f]{8}$/.test(r.mark.crc))) bad(`${at}.mark`);
    const clean = { ...r, knobs: r.knobs && { ...r.knobs }, mark: { ...r.mark }, base: base(r.base, `${at}.base`, r) };
    if (mode !== "bench") return r.log === null ? clean : bad(`${at}.log`);
    const log = unpackLog(r.log);
    if (!log.ok) bad(`${at}.log`, log.why);
    if (log.log.origin !== "bench" || log.log.test !== r.test || log.log.run !== r.run || r.mark.crc !== r.log.crc || r.mark.n !== log.log.n || r.mark.end !== log.log.count[log.log.n - 1] || (log.log.supply !== null && (r.supply !== log.log.supply || r.scale !== log.log.supply))
      || recordFault(log.log, r)) bad(`${at}.log`, recordFault(log.log, r)?.detail ?? "not the record of this run");
    return { ...clean, log: { ...r.log } };
  }
  function c(o, at, codes) {
    if (o === null) return null;
    exactly(o, ["at", "source", "test", "speed", "position"], at); when(o.at, `${at}.at`);
    for (const k of ["source", "speed", "position"]) if (!(o[k] === null || (Number.isInteger(o[k]) && o[k] >= 0 && o[k] < codes.length))) bad(`${at}.${k}`);
    const wrong = o.test === null ? null : testFault(o.test);
    return wrong ? bad(`${at}.test`, wrong) : { ...o, test: o.test && { ...o.test } };
  }
  return { when, mark, count, kept, answer, volts, twin, change, gains, run, c };
}

// lost: null (strict: the first thing wrong is thrown) or the list where the paths of what is left out go
function readAll(o, lost, order) {
  const piece = (fn, at, otherwise) => { try { return fn(); } catch (e) { if (!(e instanceof Bad) || !lost) throw e; lost.push(e.at ?? at); return otherwise; } };
  const heading = headOf(o);
  if (!lost) exactly(o, PARTS, "state");
  const clock = Number.isInteger(o.clock) && o.clock >= 0 && o.clock <= MAX_CLOCK ? o.clock : lost ? MAX_CLOCK : bad("clock"), read = reading(clock);
  // an object of pieces by name: each name known, each piece whole
  const each = (part, known, fn) => {
    const from = piece(() => (object(o[part]) ? o[part] : bad(part)), part, {});
    return Object.fromEntries(Object.keys(from).flatMap(id => piece(() => [[id, known(id) ? fn(from[id], `${part}.${id}`, id) : bad(`${part}.${id}`, "not known")]], part, [])));
  };
  const rows = part => piece(() => (Array.isArray(o[part]) ? o[part] : bad(part)), part, []);
  let s = { ...heading, clock,
    answers: each("answers", id => FIELD.has(id), (v, at, id) => read.kept(v, at, read.answer(FIELD.get(id)))),
    supplies: each("supplies", id => SUPPLIES.includes(id) && heading.mode !== "file", (v, at, id) => read.kept(v, at, read.volts(id))),
    measured: each("measured", id => SUPPLIES.includes(id) && heading.mode === "simulated", (v, at) => (within(v, sim.LIMITS.supply) ? v : bad(at))),
    twins: each("twins", id => ["s1", "s2", "s3"].includes(id), (v, at, id) => read.kept(v, at, id === "s1" ? read.twin : read.change)),
    gains: each("gains", id => GAINS.includes(id), read.gains) };
  s.codes = piece(() => { if (new Set(rows("codes")).size !== rows("codes").length) bad("codes", "twice"); return rows("codes").map((c, i) => (codeFault(c) ? bad(`codes.${i}`, codeFault(c)) : c)); }, "codes", []);
  s.runs = [];
  (lost ? [...rows("runs")].sort((a, b) => (a?.at ?? 0) - (b?.at ?? 0)) : rows("runs")).forEach((r, i) => piece(() => {
    const run = read.run(r, `runs.${i}`, s.codes, heading.mode), of = ROLES[run.role];
    if (run.at <= (s.runs.at(-1)?.at ?? 0)) bad(`runs.${i}.at`, "out of order");
    if (runsOf(s, run.role).length >= of.every || runsOf(s, run.role, run.test).length >= of.each) bad(`runs.${i}`, "too many");
    if (heading.mode !== "bench" && s.runs.some(x => ROLES[x.role].session === of.session && x.run === run.run)) bad(`runs.${i}.run`, "twice");
    if (s.runs.some(x => x.mark.crc === run.mark.crc || (run.log && sameRun(x, logOf(x.log), logOf(run.log))))) bad(`runs.${i}.mark`, "twice");
    s.runs.push(run);
  }, "runs"));
  s.low = piece(() => {
    const l = exactly(o.low, ["first", "answers", "seen"], "low"), first = read.mark(l.first, "low.first");
    const answers = exactly(l.answers, first === null ? [] : T_ITEMS, "low.answers");
    const before = keptBefore(s.answers, first);
    for (const [id, at] of Object.entries(answers)) if (read.when(at, `low.answers.${id}`) !== latest(before[id])?.at) bad(`low.answers.${id}`, "not the prediction at the first view");
    if (!Array.isArray(l.seen) || l.seen.length > 2 || (first === null && l.seen.length)) bad("low.seen");
    const seen = l.seen.map((r, i) => { exactly(r, ["at", "id"], `low.seen.${i}`); read.when(r.at, `low.seen.${i}.at`); return typeof r.id === "string" && /^[0-9a-f]{8}$/.test(r.id) ? { ...r } : bad(`low.seen.${i}.id`); });
    if (seen.some((r, i) => r.at < (i ? seen[i - 1].at + 1 : first)) || (seen.length === 2 && seen[0].id === seen[1].id)) bad("low.seen", "out of order");
    return { first, answers: { ...answers }, seen };
  }, "low", { first: null, answers: {}, seen: [] });
  s.c = piece(() => read.c(o.c, "c", s.codes), "c", null);
  s.hints = each("hints", id => /^[123]-[12]$/.test(id), read.when);
  s.resumed = each("resumed", id => /^[234]$/.test(id), read.when);
  s.replaced = each("replaced", id => Object.hasOwn(ROLES, id) && heading.mode === "bench", (v, at) => read.count(v, at));
  s.notice = piece(() => read.mark(o.notice, "notice"), "notice", null);
  s.delivered = piece(() => (o.delivered === null ? null : typeof exactly(o.delivered, ["at", "last"], "delivered").last === "boolean" ? { at: read.when(o.delivered.at, "delivered.at"), last: o.delivered.last } : bad("delivered.last")), "delivered", null);
  // a mark that cannot be read counts as made: what was seen cannot be unseen
  s.revealed = piece(() => read.mark(o.revealed, "revealed"), "revealed", Math.max(1, clock));
  const orphan = () => { const run = latest(s.twins.s1)?.run ?? null; return run !== null && !s.runs.some(x => x.at === run && x.role === "ladder"); }, noTwin = () => { lost.push("twins.s1"); const { s1: _, ...twins } = s.twins; s = { ...s, twins }; };
  if (lost) {
    // the counter goes on from the last instant there is
    if (clock === MAX_CLOCK) s.clock = Math.max(0, ...instants(s));
    // a run whose lock was closed goes, and so does a fit with no record; and with them what only they had opened
    for (;;) {
      if (orphan()) noTwin();
      const [f] = orderFaults(s);
      if (!f) return trimmed(tidy(s));
      if (f.run === null) noTwin(); else { lost.push(f.at); s = { ...s, runs: s.runs.filter((_, i) => i !== f.run) }; }
    }
  }
  if (orphan()) bad("twins.s1", "of no record");
  if (tidy(s) !== s) bad("codes", "used by nothing");
  const pins = pinsOf(s);
  for (const part of KEPT) for (const [id, k] of Object.entries(s[part])) if (looseIn(k, pins[part][id]).length > MAX_LATER) bad(`${part}.${id}.later`, `more than ${MAX_LATER} that no run was made with`);
  if (order) { const [f] = orderFaults(s); if (f) bad(f.at, `made while it was locked: ${f.why} ${f.needs.join(", ")}`); }
  return s;
}
function instants(s) {
  const found = [];
  (function walk(v, name) { if (typeof v === "number") { if (["at", "first", "notice", "revealed", "hint", "resumed"].includes(name) && Number.isInteger(v)) found.push(v); } else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, name === "hints" ? "hint" : name === "resumed" ? "resumed" : k); })({ ...s, codes: null, runs: s.runs.map(r => ({ at: r.at })), c: s.c && { at: s.c.at }, clock: null }, "");
  return found.filter(v => v < MAX_CLOCK);
}
function headOf(o) {
  if (!object(o)) bad("state");
  if (o.v !== VERSION) bad("v");
  if (!MODES.includes(o.mode)) bad("mode");
  if (!SCOPES.includes(o.scope)) bad("scope");
  if (!(Number.isInteger(o.caseId) && within(o.caseId, sim.LIMITS.caseId)) || (o.mode === "file") !== (o.caseId === EXAMPLE_CASE)) bad("caseId");
  if (o.mode === "simulated" ? !["given", "drawn"].includes(o.numbered) : o.numbered !== null) bad("numbered");
  return { v: VERSION, caseId: o.caseId, mode: o.mode, scope: o.scope, numbered: o.numbered };
}
export function readState(data, { order = true } = {}) {
  try { return { ok: true, state: readAll(data, null, order) }; } catch (e) { if (e instanceof Bad) return { ok: false, at: e.at, detail: e.detail }; throw e; }
}

// ---- the text kept in localStorage: the first predictions in a line of their own, and then the whole state. Whatever happens to the second line, the first ones are there ----
// Whoever writes it (the page) keeps the text of before until the new one is written: a quota, or a browser that does not keep anything, is told by setItem alone
export function serialize(s) {
  const first = Object.fromEntries(FIELDS.filter(f => f.prediction && s.answers[f.id]).map(f => [f.id, s.answers[f.id].first]));
  return `${JSON.stringify({ v: s.v, caseId: s.caseId, mode: s.mode, scope: s.scope, numbered: s.numbered, clock: s.clock, revealed: s.revealed, first })}\n${JSON.stringify(s)}`;
}
const jsonOf = t => { try { return JSON.parse(t); } catch (e) { return undefined; } };
export function load(kept, caseId) {
  if (typeof kept !== "string" || kept === "") return { ok: false, why: "empty" };
  const cut = kept.indexOf("\n"), firsts = jsonOf(cut < 0 ? kept : kept.slice(0, cut)), whole = cut < 0 ? undefined : jsonOf(kept.slice(cut + 1));
  const right = o => { try { return headOf(o).caseId === caseId; } catch (e) { if (e instanceof Bad) return false; throw e; } };
  if (!right(whole) && !right(firsts)) return { ok: false, why: object(whole) || object(firsts) ? "other" : "damaged" };
  const lost = [], clock = right(firsts) && Number.isInteger(firsts.clock) && firsts.clock >= 0 && firsts.clock <= MAX_CLOCK ? firsts.clock : null, from = right(whole) ? { ...whole } : { ...newState(headOf(firsts)), clock: clock ?? 0 };
  if (!right(whole)) lost.push("state");
  // The two lines were written together, so where they differ one of them was damaged, and that is told. The first one is there for the first predictions, and it has the word on them, unless the
  // second one has one that is older
  if (clock !== null && object(firsts.first)) {
    const read = reading(Number.isInteger(from.clock) && from.clock >= 0 && from.clock <= MAX_CLOCK ? from.clock : clock), readable = fn => { try { return fn(); } catch (e) { if (e instanceof Bad) return null; throw e; } };
    from.answers = object(from.answers) ? { ...from.answers } : {};
    for (const f of FIELDS.filter(x => x.prediction)) {
      const first = readable(() => read.answer(f)(firsts.first[f.id], "")), own = readable(() => read.kept(from.answers[f.id], "", read.answer(f)));
      if (right(whole) && JSON.stringify(first) !== JSON.stringify(own?.first ?? null)) lost.push(`answers.${f.id}`);
      if (first && !(own && own.first.at < first.at)) from.answers[f.id] = { first, later: own ? own.later.filter(e => e.at > first.at) : [], dropped: own ? own.dropped : 0 };
    }
    if (firsts.revealed !== null && from.revealed === null) { from.revealed = firsts.revealed; if (right(whole)) lost.push("revealed"); }
  }
  const strict = lost.length ? null : readState(from);
  return strict?.ok ? { ok: true, state: strict.state, lost: [] } : { ok: true, state: readAll(from, lost, true), lost: [...new Set(lost)] };
}
