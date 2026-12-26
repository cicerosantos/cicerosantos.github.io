// The delivery file of module M9, "from the digital twin to the kit", with no page in it (tests/control_lab/test_m9_delivery.py runs it in node). Its own format, pcl-control-lab-m9:
//   { format, version: 1, module: "M9",
//     versions: { plant, calibration, vectors, firmware: [the sources that the bench's texts name] },
//     session:  the state of m9-session.js, without the answers of the entry, which is not graded,
//     results:  [{ id, rows } | { id, why, detail }] }          one for each part that is worked out (partsOf), as it was on the student's page
// It may be of a part of the work. Nothing in it needs a board: a simulated kit's runs are made again here, and the C's test is a text, printed by the same C wherever it was run.
// It has no date (the session has an order, and no clock); the file's name has one, as the other modules' do.
//
// What verify() makes again, from zero, on the twin and on the kit of the case's number: each run of a simulated kit, from its recipe (the session, the number, the code, the knobs), against
// the mark that the file has of its record; the fit; the twin's runs and the readings of the criteria; the peaks of current; the C's comparison, with the Lua. The numbers of the file are
// compared and never used, but for what is the student's to say: the supply declared, the twin and the gains that were saved, the answers, a bench's records and what the C printed.
// Those are the student's word (word), and the check says so. Nothing here is a signature, and nothing here grades: a part is the same, near (a fit whose last digits are another engine's), different
// (where, and by how much) or not made again (why). Each run is held against the twin it was authorized with, which the run itself says (m9-session.js "base"), and never against a later one.
//
//   FORMAT, VERSION, MODULE, MAX_BYTES, TOLERANCE, MESSAGES, versionsHere(), fileNameOf(caseId, now) → "m9-case123-2026-12-24-1055.json"
//   partsOf(session) → [{ id, kind, lua, runs }], in order: the ones that are open to the student (the fit is not, before the estimate by hand). kind: "supplies", "run" (one of a simulated kit), "fit", "given" (the supplied twin and gains), "reserved", "speed", "position", "open", "transfer", "peak", "c", "order"
//   computePart(session, id, { makeController, cache, saved }) → Promise<{ id, rows } | { id, why, detail }>        what the page shows of a part (why: "locked": it is not open yet). cache: a Map, for the
//     runs not to be made twice; it goes by the whole recipe of each run, so the same one serves a session that changes
//     A successful "fit" also gives { run, motor } for setTwin(session, motor, run). The page fits the latest ladder. Until that fit is saved the file keeps checking the one already saved
//     Pass { saved: true } to both partsOf and computePart to select the same ladder as the delivery.
//     rows: [stretch, reading, limit, ...the runs], a run being [kit, twin, value] (value: what is held against the limit) or the text of why there is none (m9-criteria.js WHY)
//     of the records of the second session: ["runs", "distinct"], how many acquisitions they are (m9-criteria.js distinctRuns), and ["runs", "confirms"], whether each one was predicted with the parameter of now; of the
//     transfer: ["supply", "base" | "run"], the supply that each record says, or "no-supply", which is to be told to the student; of the C: [kind, "covered"], whether the command got to both of its
//     limits. When it did not, the comparison says nothing of the anti-windup, and that is to be told beside `largest`
//   suppliedTwin(caseId) → the parameters to resume with: the fit of a ladder of that kit that is no one's;   suppliedGains(motor, volts) → { Kp, Ki }, the example's for this motor
//   build(state, { now, makeController, progress, cancelled }) → Promise<{ ok: true, text, fileName, data, bytes } | a refusal>
//   parse(text) → { ok: true, data, bytes } | a refusal: { ok: false, why (a key of MESSAGES), at, detail, module, error }; "big" from build has bytes and largest too: [{ part, bytes }, ...]
//   verify(text | parse's result, { makeController, progress, cancelled }) → Promise<{ ok: true, parts: [{ id, status, why, detail, diffs: [{ at, said, again }], beside }], same, near, different, skipped, word } | a refusal>
//     why, of a part that is different: "engine", a simulated record that is not the same to the last bit, which another browser may give (beside: [{ id, status }], the readings made from that run,
//       to be looked at before anything is said of it). Of one that is skipped: "not-worked-out", the file has no result, as it was made with no Lua engine (detail); "unknown", the order of the runs
//       is neither proved nor denied by what the file has; "no-lua", "version", "cancelled", or the reason that the file gives too
//     progress({ done, total, id }) is called before each part, and cancelled() is asked after the turn of the event loop that follows, in which a worker hears a message: the parts that are left are "skipped", why
//     "cancelled". A part is not stopped in the middle: for a long one, end the worker
//   sections(data) → [{ id, rows: [[id, value], ...] }], for printing: the ids are the ones of the fields, the parts and the marks, and the page has their names
import * as sim from "./m9-sim.js";
import * as criteria from "./m9-criteria.js";
import { fitMotor } from "./m9-fit.js";
import { unpackLog } from "./m9-log.js";
import { TOLERANCE as C_TOLERANCE, VECTOR_SET, compareC, runVector, vectorsOf } from "./m9-vectors.js";
import { DEFAULT_MOTOR, PLANT_VERSION } from "./m9-plant.js";
import { MAX_BYTES, bytesOf, knobsForHost, moduleOfFormat, repeatedKey } from "./kit-delivery.js";
import { FIELDS, ROLES, SUPPLIED_RUN, SUPPLIES, EXAMPLE_CASE, deliverable, firmwareOf, gainsOf, hash, isClosed, kitJob, latest, lockOf, markOf, menuOf, motorOf, orderFaults, profileOf, readState, recordFor, roomOf, stateAt, unpackTest } from "./m9-session.js";

export { MAX_BYTES, kitRecord, twinResult };
export const FORMAT = "pcl-control-lab-m9", VERSION = 1, MODULE = "M9";
// Numbers to 1e-8 relative plus 1e-9 absolute, as the other modules'. The fit is a search that goes through Math.exp and Math.log, which differ between engines in the last digits:
// within `fit` it is the same, and within `near` it is told apart as near. The case 66, whose Math.log were perturbed in the last digit, gave a τ 1.8e-6 away (codex-b2, section 3)
export const TOLERANCE = Object.freeze({ relative: 1e-8, absolute: 1e-9, fit: 1e-6, near: 1e-5 });
const C = sim.CALIBRATION, LIMIT = C.criteria, FS = sim.DEFAULT_SETTINGS.fs, DIGITS = 10;

const object = v => v !== null && typeof v === "object" && !Array.isArray(v), isNum = v => typeof v === "number" && Number.isFinite(v);
const sameKeys = (o, keys) => Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
const CALIBRATED = hash(JSON.stringify([C, criteria.MENU]));
export const versionsHere = () => ({ plant: PLANT_VERSION, calibration: CALIBRATED, vectors: VECTOR_SET });

export const MESSAGES = Object.freeze({
  big: `the file has more than ${MAX_BYTES} bytes`,
  json: "the file is not JSON",
  twice: "the file has the same field twice in one place, so two readers may not read the same thing in it",
  "wrong-module": "this is a file of another module, not of M9: open it on that module's page",
  format: `this is not an M9 file (format ${FORMAT})`,
  version: `this M9 file has a version this page does not read (it reads version ${VERSION})`,
  module: "this file does not say module M9",
  keys: "the file has fields an M9 file does not have, or lacks some",
  versions: "the versions of the plant, of the calibration, of the test inputs or of the firmware are missing or are not the ones of what the file has",
  session: "a part of the session is missing, out of its range or not in agreement with the rest",
  results: "the results are not the ones of the session's parts, or are malformed",
});
class Refusal extends Error { constructor(why, at = null, detail = null, more = {}) { super(why); Object.assign(this, { why, at, detail, more }); } }
const refuse = (...a) => { throw new Refusal(...a); };
const caught = fn => { try { return fn(); } catch (e) { if (e instanceof Refusal) return refusal(e); throw e; } };
const refusal = ({ why, at, detail, more }) => ({ ok: false, why, at, detail, module: null, ...more, error: (why === "wrong-module" ? MESSAGES[why].replace("another module", `module ${more.module}`) : MESSAGES[why]) + (at ? ` (${at})` : "") + (detail ? `: ${detail}` : "") });

// ---- what is supplied to a student who begins in the middle ----
export function suppliedTwin(caseId) {
  const measured = sim.readSupply(caseId), log = sim.logOf(sim.runKit({ caseId, session: 1, run: SUPPLIED_RUN, profile: sim.ladder(C.ladder), settings: { measured } })), f = fitMotor(log, { measured, bounds: sim.ladderBounds(C.ladder) });
  if (!f.ok) throw new Error(`m9-delivery: the supplied twin of the case ${caseId} has no fit (${f.why})`);
  return Object.fromEntries(["K", "tau", "vPos", "vNeg"].map(k => [k, Number(f[k].toPrecision(4))]));
}
// The example's gains with another K, τ and supply: the same crossover by the note's approximate formula, and Ki = Kp/τ (motor-cascade-control)
const NOMINAL_KI = Number(/knob\("Ki", ([\d.]+),/.exec(sim.EXAMPLES["speed-pi"].code)[1]);
export function suppliedGains({ K, tau }, volts) {
  const Ki = NOMINAL_KI * DEFAULT_MOTOR.K * DEFAULT_MOTOR.supply / (K * volts);
  return { Kp: Number((Ki * tau).toPrecision(4)), Ki: Number(Ki.toPrecision(4)) };
}

// ---- the parts ----
// The twin that a run is held against: the one it was authorized with. A run made before there was a second one is also shown with the second one of now, which is not a prediction of it ("confirms")
const motorFor = (s, i, which) => motorOf(stateAt(s, s.runs[i]), which) ?? (which === "s2" ? motorOf(s, "s2") : null);
const pairsOf = s => { const tests = new Map(); s.runs.forEach((r, i) => { if (["main", "test", "confirm"].includes(r.role)) tests.set(r.test, [...(tests.get(r.test) ?? []), i]); }); return tests; };
const placesOf = (s, role) => s.runs.flatMap((r, i) => (r.role === role ? [i] : []));
const ladderOf = (s, saved) => {
  const at = saved ? latest(s.twins.s1)?.run : null;
  return at ? s.runs.findIndex(r => r.at === at && r.role === "ladder") : placesOf(s, "ladder").at(-1) ?? -1;
};
export const partsOf = (s, { saved = false } = {}) => listParts(s, saved);
function listParts(s, saved) {
  const parts = [], add = (id, kind, lua = false, more = {}) => parts.push({ id, kind, lua, ...more }), twin = motorOf(s) !== null;
  if (Object.keys(s.measured).length) add("supplies", "supplies");
  if (s.mode !== "bench") s.runs.forEach((r, i) => add(`run-${i}`, "run", isClosed(r.test), { runs: [i] }));
  const ladder = ladderOf(s, saved);
  if (ladder >= 0 && lockOf(s, "fit") === null) add("fit", "fit", false, { runs: [ladder] });
  if (s.mode === "simulated" && (latest(s.twins.s1)?.by === "given" || s.gains.s2?.by === "given")) add("given", "given");
  if (twin) {
    for (const i of placesOf(s, "reserved")) add("s1-reserved", "reserved", false, { runs: [i] });
    if (placesOf(s, "main").length) add("s2-peak", "peak", true, { runs: placesOf(s, "main").slice(0, 1), motor: "s1" });
    for (const [test, runs] of pairsOf(s)) for (const which of runs.some(i => motorFor(s, i, "s2")) ? ["s1", "s2"] : ["s1"]) add(`${test}${which === "s1" ? "" : "+refit"}`, "speed", true, { runs, motor: which });
    if (placesOf(s, "position").length) for (const which of placesOf(s, "position").some(i => motorFor(s, i, "s3")) ? ["s1", "s3"] : ["s1"]) add(`s3-position${which === "s1" ? "" : "+refit"}`, "position", true, { runs: placesOf(s, "position"), motor: which });
    for (const i of placesOf(s, "base")) { add("t-peak", "peak", true, { runs: [i], motor: "final" }); add("t-base", "transfer", true, { runs: [i], motor: "final" }); }
    for (const i of placesOf(s, "open")) add("t-open", "open", false, { runs: [i], motor: "final" });
    for (const i of placesOf(s, "unchanged")) add("t-unchanged", "transfer", true, { runs: [i], motor: "final" });
    placesOf(s, "correction").forEach((i, n) => add(`t-correction-${n + 1}`, "transfer", true, { runs: [i], motor: "final" }));
  }
  if (s.c?.test) add("c", "c", true);
  if (s.runs.length) add("order", "order");
  return parts;
}

// ---- the runs. An error of the student's code ends the part, and is told; any other one is ours ----
class NotMade extends Error { constructor(why, detail = null) { super(why); Object.assign(this, { why, detail }); } }
async function guarded(knobs, go) {
  let result;
  try { result = await go(); } catch (e) {
    if (typeof e?.lua === "string") throw new NotMade("lua", e.lua);
    if (e?.why === "mode") throw new NotMade("mode", e.message);
    if (e instanceof Error && /^m9-sim: the controller gave /.test(e.message)) throw new NotMade("lua", e.message);
    throw e;
  }
  // every knob of the file is one that the code declares, and at the value it ran with
  const declared = new Map((result.knobs || "").split("\u001e").filter(Boolean).map(row => { const f = row.split("\u001f"); return [f[0], Number(f[7])]; })), off = Object.keys(knobs ?? {}).find(k => declared.get(k) !== knobs[k]);
  if (off !== undefined) throw new NotMade("knobs", off);
  return result;
}
const kept = (cache, key, make) => {
  if (!cache.has(key)) {
    const pending = make();
    cache.set(key, pending);
    pending.catch(() => { if (cache.get(key) === pending) cache.delete(key); });
  }
  return cache.get(key);
};
const loop = (s, r, makeController) => { if (typeof makeController !== "function") throw new NotMade("no-lua"); return { makeController, src: s.codes[r.code], knobs: knobsForHost(r.knobs) }; };
// The record of a run: a bench's as the file has it, a simulated kit's made again
const recipe = (s, i, ...more) => { const { role, test, run, supply, scale, u, code, knobs, mark } = s.runs[i]; return JSON.stringify([s.caseId, s.mode, role, test, run, supply, scale, u, code === null ? null : s.codes[code], knobs, mark, ...more]); };
const kitRecord = (s, i, { makeController, cache }) => kept(cache, recipe(s, i, "kit"), async () => {
  const r = s.runs[i];
  if (r.log) { const u = unpackLog(r.log); if (!u.ok) throw new NotMade("record", u.why); return u.log; }
  const job = kitJob(s, r), result = isClosed(r.test) ? await guarded(r.knobs, () => sim.runKitLua({ ...job, ...loop(s, r, makeController) })) : sim.runKit(job);
  return recordFor(r, sim.logOf(result));
});
// The twin's result for the same run, with the parameters of `which`
const twinResult = (s, i, which, { makeController, cache }, profile = profileOf(s.runs[i])) => kept(cache, recipe(s, i, motorFor(s, i, which), profile), async () => {
  const r = s.runs[i], o = { motor: { ...motorFor(s, i, which), supply: r.supply }, profile, settings: { measured: r.scale } };
  return isClosed(r.test) ? guarded(r.knobs, () => sim.runLua({ ...o, ...loop(s, r, makeController) })) : sim.runWith(o);
});

const tidy = v => (isNum(v) ? Number(v.toPrecision(DIGITS)) : v === undefined || typeof v === "number" ? null : v);
const readingsOf = judged => judged.runs[0].stretches.flatMap((x, i) => x.readings.map((r, j) => [x.id, r.name, r.limit, ...judged.runs.map(run => { const y = run.stretches[i].readings[j]; return y.why ? `${y.why} ${y.who}` : [tidy(y.kit), tidy(y.twin), tidy(y.value)]; })]));

const WORK = {
  supplies: s => Object.entries(s.measured).map(([id]) => [id, "supply", null, [id === "t-low" ? LIMIT.transfer.supply : sim.readSupply(s.caseId), null, null]]),
  async run(s, p, o) { const m = markOf(await kitRecord(s, p.runs[0], o)); return [[s.runs[p.runs[0]].test, "mark", null, [m.n, m.end, m.crc]]]; },
  async fit(s, p, o) {
    const r = s.runs[p.runs[0]], spec = r.test === "ladder-b" ? C.ladderB : C.ladder, f = fitMotor(await kitRecord(s, p.runs[0], o), { measured: r.supply, bounds: sim.ladderBounds(spec, FS) });
    if (!f.ok) throw new NotMade("fit", f.why);
    return [...["K", "tau", "vPos", "vNeg"].map(k => ["fit", k, null, [tidy(f[k]), ...(f.spread?.[k] ?? [null, null]).map(tidy)]]), ["fit", "rms", null, [tidy(f.rms), null, null]],
      ...["K", "tau", "vPos", "vNeg"].map(k => ["repeats", k, null, ...f.repeats.map(x => (x.ok ? [tidy(x[k]), null, null] : x.why))])];
  },
  given(s) {
    const motor = suppliedTwin(s.caseId), t = latest(s.twins.s1), g = s.gains.s2;
    return [...(t?.by === "given" ? Object.entries(motor).map(([k, v]) => ["twin", k, null, [v, null, null]]) : []),
      ...(g?.by === "given" ? Object.entries(suppliedGains(motorOf(s), sim.readSupply(s.caseId))).map(([k, v]) => ["gains", k, null, [v, null, null]]) : [])];
  },
  async reserved(s, p, o) { const [i] = p.runs; return readingsOf(criteria.judgeReserved({ kit: await kitRecord(s, i, o), twin: sim.logOf(await twinResult(s, i, "s1", o)) })); },
  async speed(s, p, o) { return pair(s, p, o, criteria.judgeSpeed); },
  async position(s, p, o) { return pair(s, p, o, criteria.judgePosition); },
  async open(s, p, o) {
    const [i] = p.runs, starts = sim.startsOf(profileOf(s.runs[i]), FS).starts, read = log => tidy(sim.finalSpeed(log, { k0: starts[1], k1: starts[2], tail: LIMIT.transfer.openTail }));
    return [["open", "speed", null, [read(await kitRecord(s, i, o)), read(sim.logOf(await twinResult(s, i, "final", o))), null]], ["open", "duty", null, [s.runs[i].u, null, null]]];
  },
  async transfer(s, p, o) {
    const [i] = p.runs, name = s.runs[i].role, log = await kitRecord(s, i, o), mine = criteria.transferReadings(log), twin = criteria.transferReadings(sim.logOf(await twinResult(s, i, "final", o)));
    const rows = ["lag", "overshoot"].map(k => ["step", k, null, [tidy(mine[k]), tidy(twin[k]), null]]);
    if (name === "base") return rows;
    // what was written before the run, which the run says: of the unchanged PI, the lag alone
    const before = id => { const k = s.answers[id], at = s.runs[i].base.answers[id]; return k ? [k.first, ...k.later].find(e => e.at === at)?.value ?? null : null; };
    const base = placesOf(s, "base")[0], said = name === "correction" ? before("t-plan-overshoot") : null, expected = { lag: before(name === "correction" ? "t-plan-lag" : "t-lag"), overshoots: said === null ? null : said === "yes" };
    if (base === undefined) return rows;
    const declared = s.supplies.t, at = s.runs[base].base.supply, measured = declared ? [declared.first, ...declared.later].find(e => e.at === at)?.value ?? null : null;
    const j = criteria.judgeTransfer({ base: await kitRecord(s, base, o), run: log, expected, measured });
    return [...rows, ...readingsOf(j), ["0-4", "overshoot-seen", LIMIT.transfer.overshootSeen, [j.overshoot.seen, j.overshoot.expected, null]],
      ...["base", "run"].map(k => ["supply", k, null, j.supply[k].why ?? [tidy(j.supply[k].value), null, j.supply[k].inside]])];
  },
  // the peaks of current of the twin, in the second session's own record: there the limit is reached
  async peak(s, p, o) { const c = sim.currentPeaks(await twinResult(s, p.runs[0], p.motor, o, criteria.SPEED_RUN.profile)); return [["main", "drive", DEFAULT_MOTOR.ilim, [null, tidy(c.drive), null]], ["main", "brake", null, [null, tidy(c.brake), null]]]; },
  async c(s, p, { makeController }) {
    const { c } = s, text = unpackTest(c.test), g = { ...gainsOf(s, "main"), Kpos: LIMIT.position.kpos }, rows = [];
    if (c.speed === null && c.position === null) throw new NotMade("no-controller", "speed position");
    if (!s.gains.s2) throw new NotMade("gains", "s2"); // a new S1 fit retired the supplied gains, while the student's C remains
    for (const kind of ["speed", "position"]) {
      if (c[kind] === null) { rows.push([kind, "largest", C_TOLERANCE, "no-controller"]); continue; }       // not compared, and said so
      if (typeof makeController !== "function") throw new NotMade("no-lua");
      const names = kind === "speed" ? ["Kp", "Ki"] : ["Kpos", "Kp", "Ki"], knobs = Object.fromEntries(names.map(k => [k, g[k]])), lua = {};
      const made = await guarded(knobs, () => makeController(s.codes[c[kind]], { Ts: 1 / FS, fs: FS, knobs: knobsForHost(knobs) }));
      await guarded(null, () => { for (const v of vectorsOf(kind)) { made.reset(); made.setDuty(0); lua[v.id] = runVector(v, made.controller); if (!lua[v.id].every(isNum)) throw new NotMade("lua", v.id); } return {}; });
      const r = compareC(lua, text, { gains: g, kind });
      rows.push(r.ok ? [kind, "largest", C_TOLERANCE, [Number.isFinite(r.largest) ? tidy(r.largest) : "infinite", null, r.same]] : [kind, "largest", C_TOLERANCE, `${r.why} ${r.detail?.name ?? ""}`.trim()]);
      if (r.ok) rows.push([kind, "used", null, r.used.join(" ")], [kind, "covered", null, [r.covered, null, null]], ...(r.first ? [[kind, "first", null, [r.first.vector, r.first.sample, `${tidy(r.first.lua)} ${Number.isFinite(r.first.c) ? tidy(r.first.c) : r.first.c}`]]] : []));
    }
    return rows;
  },
  order: s => orderFaults(s).map(f => [f.run === null ? f.at : `run-${f.run}`, f.why, null, `${f.known ? "" : "unknown "}${f.needs.join(" ")}`.trim()]),
};
async function pair(s, p, o, judge) {
  const kits = [], profile = profileOf(s.runs[p.runs[0]]);
  for (const i of p.runs) kits.push(await kitRecord(s, i, o));
  // each run is held against the twin at that run's own supply: on a bench the header may say another one
  const parts = [];
  for (const [n, i] of p.runs.entries()) parts.push(readingsOf(judge({ kits: [kits[n]], twin: sim.logOf(await twinResult(s, i, p.motor, o)), profile })));
  const distinct = criteria.distinctRuns(kits, profile), now = latest(s.twins.s2)?.at ?? null;
  return [...parts[0].map((row, k) => [...row.slice(0, 3), ...parts.map(rows => rows[k][3])]), ...await lagRows(s, p, o, kits, profile, parts), ["runs", "distinct", null, [distinct, null, null]],
    ...(p.kind === "speed" && p.motor === "s2" ? [["runs", "confirms", null, ...p.runs.map(i => [s.runs[i].role === "confirm" && s.runs[i].base.twins.s2 === now, null, null])]] : [])];
}
// The lag angle of the first step, from rest: in the main record, from the step to the last sample before the second one
async function lagRows(s, p, o, kits, profile, parts) {
  if (p.kind !== "speed") return [];
  const i0 = profile.findIndex(x => x.kind === "speed" && x.ref !== 0), { starts, n } = sim.startsOf(profile, FS), at = { k0: starts[i0], k1: starts[i0 + 1] ?? n }, id = `0-${profile[i0].ref}`, cells = [];
  for (const [j, i] of p.runs.entries()) {
    const read = parts[j].find(row => row[0] === id && row[1] === "final-duty")[3];       // this one is there whenever the two records can be read in the stretch
    cells.push(typeof read === "string" ? read : [tidy(sim.lagCounts(kits[j], at)), tidy(sim.lagCounts(sim.logOf(await twinResult(s, i, p.motor, o)), at)), null]);
  }
  return [[id, "lag", null, ...cells]];
}
async function calculate(session, p, options) {
  const { id } = p;
  try { return { id, rows: await WORK[p.kind](session, p, options) }; } catch (e) { if (e instanceof NotMade) return { id, why: e.why, detail: brief(e.detail) }; throw e; }
}
export async function computePart(session, id, { makeController, cache = new Map(), saved = false } = {}) {
  const p = partsOf(session, { saved }).find(x => x.id === id), lock = id === "fit" ? lockOf(session, "fit") : null;
  if (lock) return { id, why: "locked", detail: [lock.why, ...lock.needs].join(" ") };
  if (!p) throw new Error(`m9-delivery: the session has no part ${id}`);
  const result = await calculate(session, p, { makeController, cache });
  if (id !== "fit" || !result.rows) return result;
  return { ...result, run: session.runs[p.runs[0]].at, motor: Object.fromEntries(result.rows.filter(([kind, k]) => kind === "fit" && k !== "rms").map(([, k, , [value]]) => [k, value])) };
}
// A reason is of one line and of 200 characters at the most: the room that m9-session.js keeps for it
const brief = v => (v === null ? null : [...String(v).replace(/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/gu, " ")].slice(0, 200).join(""));
const breath = () => new Promise(go => setTimeout(go, 0));      // a worker hears a cancel between two parts

// ---- the file ----
export const fileNameOf = (caseId, now = new Date()) => {
  const p = n => String(n).padStart(2, "0"), tag = Number.isInteger(caseId) && caseId >= 0 && caseId !== EXAMPLE_CASE ? `case${caseId}-` : "";
  return `m9-${tag}${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
};
const entry = new Set(FIELDS.filter(f => f.session === 0).map(f => f.id));
// What takes the most, the heaviest first, with what the results took. The session refuses before what would not fit (roomOf), so this is of a state that was not made by its actions
const weights = data => roomOf(data.session).most.map(x => (x.part === "results" ? { ...x, bytes: bytesOf(JSON.stringify(data.results)) } : x)).sort((a, b) => b.bytes - a.bytes);
const STOPPED = Object.freeze({ ok: false, why: "cancelled", at: null, detail: null, module: null, error: "cancelled" });
export async function build(state, { now = new Date(), makeController, progress, cancelled } = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new Error("m9-delivery: now is not a date");
  const session = deliverable(state), results = [], parts = listParts(session, true), cache = new Map();
  for (const [i, p] of parts.entries()) {
    progress?.({ done: i, total: parts.length, id: p.id });
    await breath();
    if (cancelled?.()) return STOPPED;
    // the marks of the runs are in the session already
    if (p.kind !== "run") results.push(await calculate(session, p, { makeController, cache }));
  }
  return caught(() => {
    const data = inspect({ format: FORMAT, version: VERSION, module: MODULE, versions: { ...versionsHere(), firmware: firmwareOf(session) }, session, results }), text = JSON.stringify(data) + "\n", bytes = bytesOf(text);
    if (bytes > MAX_BYTES) { const largest = weights(data); refuse("big", null, `${bytes} bytes; the most are of ${largest.slice(0, 3).map(x => `${x.part} (${x.bytes})`).join(", ")}`, { bytes, largest }); }
    const back = parse(text);
    if (!back.ok) throw new Error(`m9-delivery: the file would not be read back: ${back.error}`);
    return { ok: true, text, fileName: fileNameOf(session.caseId, now), data: back.data, bytes };
  });
}

const cell = v => v === null || typeof v === "boolean" || isNum(v) || (typeof v === "string" && v.length <= 400), short = v => typeof v === "string" && v.length <= 60;
const isRow = r => Array.isArray(r) && r.length >= 4 && r.length <= 20 && short(r[0]) && short(r[1]) && (r[2] === null || isNum(r[2])) && r.slice(3).every(v => (Array.isArray(v) ? v.length === 3 && v.every(cell) : typeof v === "string" && cell(v)));
function inspect(d) {
  if (!object(d)) refuse("format");
  const other = d.format === FORMAT ? null : moduleOfFormat(d.format) ?? (typeof d.module === "string" && /^M[1-9]\d?$/.test(d.module) ? d.module : null);
  if (other && other !== MODULE) refuse("wrong-module", null, null, { module: other });
  if (d.format !== FORMAT) refuse("format");
  if (d.version !== VERSION) refuse("version");
  if (d.module !== MODULE) refuse("module");
  if (!sameKeys(d, ["format", "version", "module", "versions", "session", "results"])) refuse("keys");
  const v = d.versions;
  if (!object(v) || !sameKeys(v, ["plant", "calibration", "vectors", "firmware"]) || !Number.isInteger(v.plant) || ![v.calibration, v.vectors].every(x => typeof x === "string" && /^[0-9a-f]{8}$/.test(x)) || !Array.isArray(v.firmware)) refuse("versions");
  const read = readState(d.session, { order: false });
  if (!read.ok) refuse("session", `session.${read.at}`, read.detail);
  const session = read.state, odd = Object.keys(session.answers).find(id => entry.has(id));
  if (odd) refuse("session", `session.answers.${odd}`, "the entry is not delivered");
  if (JSON.stringify(v.firmware) !== JSON.stringify(firmwareOf(session))) refuse("versions", "versions.firmware");
  const ids = listParts(session, true).filter(p => p.kind !== "run").map(p => p.id);
  if (!Array.isArray(d.results) || d.results.length !== ids.length) refuse("results", "results", `${ids.length} parts`);
  const results = d.results.map((r, i) => {
    const at = `results.${i}`;
    if (!object(r) || r.id !== ids[i]) refuse("results", at, ids[i]);
    if (sameKeys(r, ["id", "why", "detail"])) return typeof r.why === "string" && /^[a-z-]{1,20}$/.test(r.why) && (r.detail === null || (typeof r.detail === "string" && r.detail.length <= 1000)) ? { ...r } : refuse("results", at);
    if (!sameKeys(r, ["id", "rows"]) || !Array.isArray(r.rows) || r.rows.length > 100 || !r.rows.every(isRow)) refuse("results", at);
    return { id: r.id, rows: r.rows.map(row => row.map(x => (Array.isArray(x) ? [...x] : x))) };
  });
  return { format: FORMAT, version: VERSION, module: MODULE, versions: { plant: v.plant, calibration: v.calibration, vectors: v.vectors, firmware: [...v.firmware] }, session, results };
}
export function parse(text) {
  return caught(() => {
    if (typeof text !== "string") refuse("json", null, "not a text");
    if (text.length > MAX_BYTES) refuse("big");
    const bytes = bytesOf(text), json = text.replace(/^\ufeff/, "");
    if (bytes > MAX_BYTES) refuse("big", null, `${bytes} bytes`);
    let d;
    try { d = JSON.parse(json); } catch (e) { refuse("json"); }
    const twice = repeatedKey(json);
    if (twice !== null) refuse("twice", null, JSON.stringify(twice.slice(0, 40)));
    return { ok: true, data: inspect(d), bytes };
  });
}

// ---- the check ----
const near = (a, b, relative) => (isNum(a) && isNum(b) ? Math.abs(a - b) <= relative * Math.max(Math.abs(a), Math.abs(b)) + TOLERANCE.absolute : a === b);
const COLUMN = Object.freeze(["kit", "twin", "value"]);
function differences(said, again, relative) {
  const key = r => JSON.stringify([r[0], r[1]]), diffs = [], theirs = new Map(said.map(r => [key(r), r])), ours = new Map(again.map(r => [key(r), r]));
  for (const id of new Set([...theirs.keys(), ...ours.keys()])) {
    const a = theirs.get(id), b = ours.get(id), name = (a ?? b).slice(0, 2).join(".");
    if (!a || !b) { diffs.push({ at: name, said: a ? "present" : null, again: b ? "present" : null }); continue; }
    if (!near(a[2], b[2], relative)) diffs.push({ at: `${name}.limit`, said: a[2], again: b[2] });
    for (let n = 3; n < Math.max(a.length, b.length); n++) {
      const x = a[n] ?? null, y = b[n] ?? null, at = `${name}.${n - 2}`;
      if (Array.isArray(x) && Array.isArray(y)) x.forEach((v, i) => { if (!near(v, y[i], relative)) diffs.push({ at: `${at}.${COLUMN[i]}`, said: v, again: y[i] }); });
      else if (JSON.stringify(x) !== JSON.stringify(y)) diffs.push({ at, said: Array.isArray(x) ? x.join(" ") : x, again: Array.isArray(y) ? y.join(" ") : y });
    }
  }
  if (theirs.size !== said.length) diffs.push({ at: "rows", said: said.length, again: again.length });
  return diffs;
}
// What the file says of a part, where the numbers are the session's own
function saidOf(d, p) {
  const s = d.session;
  if (p.kind === "run") { const r = s.runs[p.runs[0]]; return { id: p.id, rows: [[r.test, "mark", null, [r.mark.n, r.mark.end, r.mark.crc]]] }; }
  return d.results.find(r => r.id === p.id);
}
// What was saved in the session and is also what a part works out: it is held against it too
function savedOf(s, p, again) {
  const row = (at, k, v) => { const r = again.find(x => x[0] === at && x[1] === k); return r ? [[at, k, null, [v, ...r[3].slice(1)]]] : []; };
  if (p.kind === "supplies") return SUPPLIES.filter(id => id in s.measured).map(id => [id, "supply", null, [s.measured[id], null, null]]);
  const t = latest(s.twins.s1), g = s.gains.s2, four = ["K", "tau", "vPos", "vNeg"];
  if (p.kind === "fit" && t?.by === "fit") return four.flatMap(k => row("fit", k, t[k]));
  if (p.kind === "given") return [...(t?.by === "given" ? four.flatMap(k => row("twin", k, t[k])) : []), ...(g?.by === "given" ? ["Kp", "Ki"].flatMap(k => row("gains", k, g[k])) : [])];
  return null;
}
export async function verify(source, { makeController, progress, cancelled } = {}) {
  const read = typeof source === "string" ? parse(source) : object(source) && source.ok === false ? source : caught(() => ({ ok: true, data: inspect(object(source) && source.ok === true ? source.data : source) }));
  if (!read.ok) return read;
  const d = read.data, s = d.session, here = versionsHere(), parts = [], cache = new Map(), all = listParts(s, true);
  let stopped = false;
  for (const [i, p] of all.entries()) {
    const tell = (status, more = {}) => parts.push({ id: p.id, status, why: null, detail: null, diffs: [], beside: [], ...more });
    if (!stopped) { progress?.({ done: i, total: all.length, id: p.id }); await breath(); stopped = cancelled?.() === true; }
    if (stopped) { tell("skipped", { why: "cancelled" }); continue; }
    const old = ["plant", "calibration", ...(p.kind === "c" ? ["vectors"] : [])].find(k => d.versions[k] !== here[k]);
    if (old && p.kind !== "order") { tell("skipped", { why: "version", detail: old }); continue; }
    const said = saidOf(d, p), again = await calculate(s, p, { makeController, cache });
    if (again.why) {                           // it cannot be made here: with the same reason as in the file, there is nothing to compare; with another, or none, that is told
      const match = said.why === again.why || again.why === "no-lua";
      tell(match ? "skipped" : "different", { why: again.why, detail: again.detail, diffs: match ? [] : [{ at: "why", said: said.why ?? null, again: again.why }] });
      continue;
    }
    if (said.why === "no-lua") { tell("skipped", { why: "not-worked-out", detail: said.why }); continue; }       // there is no number in the file to be held against these
    if (said.why) { tell("different", { diffs: [{ at: "why", said: said.why, again: null }] }); continue; }
    const saved = savedOf(s, p, again.rows), against = relative => {
      const diffs = differences(said.rows, again.rows, relative), seen = new Set(diffs.map(x => x.at));
      return saved ? [...diffs, ...differences(saved, again.rows.filter(r => saved.some(x => x[0] === r[0] && x[1] === r[1])), relative).filter(x => !seen.has(x.at)).map(x => ({ ...x, at: `session.${x.at}` }))] : diffs;
    };
    const diffs = against(p.kind === "fit" ? TOLERANCE.fit : TOLERANCE.relative);
    if (p.kind === "order") {                  // proved, denied, or neither: only the first is the same
      const denied = again.rows.filter(r => !/^unknown\b/.test(r[3]));
      tell(denied.length || diffs.length ? "different" : again.rows.length ? "skipped" : "same", { why: again.rows.length && !denied.length && !diffs.length ? "unknown" : null, diffs: [...diffs, ...again.rows.map(r => ({ at: r[0], said: null, again: `${r[1]} ${r[3]}`.trim() }))] });
    } else if (p.kind === "fit" && diffs.length && !against(TOLERANCE.near).length) tell("near", { diffs });
    else tell(diffs.length ? "different" : "same", { diffs, why: p.kind === "run" && diffs.every(x => /\.mark\.1\.(twin|value)$/.test(x.at)) && diffs.length ? "engine" : null });
  }
  for (const part of parts) if (part.why === "engine") { const [run] = all.find(p => p.id === part.id).runs; part.beside = all.filter(p => p.kind !== "run" && p.runs?.includes(run)).map(p => ({ id: p.id, status: parts.find(x => x.id === p.id).status })); }
  const count = status => parts.filter(p => p.status === status).length;
  const word = ["answers", ...(Object.keys(s.supplies).length ? ["supplies"] : []), ...(s.mode === "bench" && s.runs.length ? ["records", "order"] : []), ...(s.c?.test ? ["c-test"] : []), ...(s.mode === "bench" && latest(s.twins.s1)?.by === "given" ? ["given"] : [])];
  return { ok: true, parts, same: count("same"), near: count("near"), different: count("different"), skipped: count("skipped"), word };
}

// ---- for printing ----
export function sections(data) {
  const s = data.session, out = [], add = (id, rows) => { if (rows.length) out.push({ id, rows }); }, containers = (part, of) => Object.entries(part).flatMap(([id, k]) => [[id, of(k.first)], ...k.later.map((e, i) => [`${id}@${e.at}`, of(e)])]);
  const told = e => (e.unsure ? { unsure: true, doubt: e.doubt } : e.value);
  add("case", [["caseId", s.caseId], ["mode", s.mode], ["scope", s.scope], ["numbered", s.numbered]]);
  add("versions", Object.entries(data.versions).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : v]));
  add("supplies", [...containers(s.supplies, e => e.value), ...Object.entries(s.measured).map(([id, v]) => [`measured-${id}`, v])]);
  add("twins", containers(s.twins, e => (Object.hasOwn(e, "parameter") ? { parameter: e.parameter, value: e.value } : { by: e.by, K: e.K, tau: e.tau, vPos: e.vPos, vNeg: e.vNeg })));
  add("gains", Object.entries(s.gains).map(([id, g]) => [id, { by: g.by, Kp: g.Kp, Ki: g.Ki }]));
  add("use", [["speed", { from: LIMIT.speed.refs[1], to: LIMIT.speed.refs.at(-1) }]]);
  for (const step of [...new Set(FIELDS.map(f => f.step))]) add(step, FIELDS.filter(f => f.step === step && s.answers[f.id]).flatMap(f => containers({ [f.id]: s.answers[f.id] }, told)));
  add("runs", s.runs.map(r => [`${r.at}`, { role: r.role, test: r.test, menu: menuOf(r.test)?.id ?? null, session: ROLES[r.role].session, run: r.run, supply: r.supply, u: r.u, code: r.code, knobs: r.knobs, base: r.base }]));
  add("results", data.results.map(r => [r.id, r.why ? { why: r.why, detail: r.detail } : r.rows]));
  add("marks", [...Object.entries(s.hints).map(([id, at]) => [`hint-${id}`, at]), ...Object.entries(s.resumed).map(([id, at]) => [`resumed-${id}`, at]), ...Object.entries(s.replaced).map(([id, n]) => [`replaced-${id}`, n]),
    ...["notice", "revealed"].filter(k => s[k] !== null).map(k => [k, s[k]]), ...(s.delivered ? [["delivered", s.delivered.at], ["last", s.delivered.last]] : []), ...(s.low.first !== null ? [["low", s.low.first]] : [])]);
  add("c", s.c ? [["done", s.c.test !== null && (s.c.speed !== null || s.c.position !== null)], ["printed", s.c.test !== null], ["source", s.c.source], ["speed", s.c.speed], ["position", s.c.position], ...(s.c.test ? [["gains", s.c.test.gains]] : [])] : [["done", false]]);
  add("codes", s.codes.map((text, i) => [String(i), text]));
  return out;
}
