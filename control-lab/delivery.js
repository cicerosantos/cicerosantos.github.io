// The control lab's delivery file, with no page in it (tests/control_lab/test_page_delivery.py runs it in node): what a student exports and a
// teacher opens. It is JSON: the Lua code, the plant and its settings, the plant's initial state and the list of the changes the student made to it
// (the period, the command, the value), the control mode (commands.js MODES: the code's own, which a file only records; a file with none is the voltage mode), the knobs' values, the noise's seed, the metrics of the whole record and the lab's version. Opening a file is the user's act (the button, the file chosen): the page puts the code in the editor and simulates it at
// once, in the worker (an isolated Web Worker, the same as for any code typed), and says whether the metrics of THAT run are the file's: matchesRun()
// tells whether the finished simulation is the file's (code, knobs, settings, seed, events), compare() whether its metrics are. A file only says what to
// simulate; the plant's numbers are the lab's. Nothing from the address is ever run, and a file is never kept between visits.
import { checkCode } from "../filter-lab/drafts.js";
import { MAX_KNOBS } from "../filter-lab/knobs.js";
import { COMMANDS, MAX_EVENTS, MODES, commandsOf } from "./commands.js";
import { CASES_VERSION } from "./cases.js";
import { FILE_VERSION, LEGACY_FILE_VERSION, fileIdentity, validIdentity } from "./m1-case.js";
import { caseHash } from "./m1-delivery.js";

export const FORMAT = "pcl-control-lab-delivery";
// The analyzer's own file (analyzer-delivery.js) is another kind: this page says so instead of calling it malformed, and the analyzer says it of this one's.
export const ANALYZER_FORMAT = "pcl-control-lab-analyzer-delivery";
// The file's version. 2 (m1-case.js FILE_VERSION) carries the case of the M1 table it was made on, { caseId, casesVersion }: the page simulates it on that case's plant
// and checks its initial state and its events against that case's commands (cases.js), never against numbers the file declares. 1 (before the table) has no case and
// is read as case 0, the plant of before; any other is refused ("version"), and a 2 without a valid case, or a 1 with one, is refused as "case". A 2 carries the hash
// of its case's plant (m1-delivery.js caseHash, "plantHash"; refused as "plant" when it is not 8 hex digits), and plantHashOk tells a file whose case number alone was
// changed (4 to 1, two cases with the same switches) even when its run cannot (pwmWrite(0) gives the same metrics on every plant).
export const VERSION = FILE_VERSION;
export const LEGACY_VERSION = LEGACY_FILE_VERSION;
// The lab's own version, written by hand: the metrics of one version are not promised to another. Raise it when a change in sim.js, core/plants/buck.js,
// switched.js, the core or scenarios.json can change a metric, and in the analyzer's file (analyzer-delivery.js) one in analyzer-core.js (ZERO, MIN_LSB, the
// seed of the noise, how the sine rides on the duty) or analyzer-model.js (onModelBranch) too; a file made in another version says so in the verdict, which is where a difference shows.
// Not raised by the M1 table: case 0 is the plant of before bit for bit, and what a case changes is told by the file's case and the table's version.
export const LAB_VERSION = "control-lab 4.0";   // 4.0: the firmware's contract (control(ref), analogRead, pwmWrite, reference, probe); 3.0: the centred pulse in every mode, the iL channel and the three control modes
// The first version of the firmware's contract: a file of an earlier one has code in the old form (control(ref, y) ...), which no longer runs. parse still reads it (the code
// goes to the editor, where the error says how to port it, and nothing crashes); oldContract tells the page to say so beside the verdict.
export const CONTRACT_FROM = 4;
export const oldContract = lab => { const m = /^control-lab (\d+)\./.exec(lab); return !!m && Number(m[1]) < CONTRACT_FROM; };
// A file's initial state must be its case's (the first values of commandsOf(mode, caseId)) and an event's value one of its command's two in the file's mode and case (commands.js).
export const MAX_FILE = 60000;                  // characters of a file the page reads
export const PERIODS = [400, 1000, 2000, 4000];  // the durations the page offers: 2, 5, 10 and 20 ms of the buck's 200 kHz
// the metrics that are numbers and are compared (the others are flags)
const NUMBERS = ["final", "error", "overshoot", "settling", "deviation", "dutyMin", "dutyMax"];
// Relative. The simulation is deterministic in one engine, but Math.exp, sin, cos, sinh, cosh, log1p (the circuit's intervals) and log (the noise) are left
// by ECMAScript to the implementation, so two browsers may differ in the last digits; a difference of an ulp in a duty does not change an ADC code in
// 4000 periods, and 1e-6 is far above it and far below any change of the controller.
export const TOLERANCE = 1e-6;

const finite = v => typeof v === "number" && Number.isFinite(v);
// the knobs of a draft or a file: up to MAX_KNOBS names (a valid name has 1 to 24 characters and no control character, so none holds the \u001f the worker splits on), each with a number.
// Every name the Lua side accepts is kept, "__proto__" too: each goes in as an own property (an assignment out[name] = v would set the prototype instead and drop it).
export const cleanKnobs = knobs => {
  const out = {};
  if (!knobs || typeof knobs !== "object" || Array.isArray(knobs)) return out;
  for (const name of Object.keys(knobs).slice(0, MAX_KNOBS)) {
    if (name && [...name].length <= 24 && !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(name) && finite(knobs[name])) {
      Object.defineProperty(out, name, { value: knobs[name], enumerable: true, writable: true, configurable: true });
    }
  }
  return out;
};
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);

// The file's text. state: { code, knobs: { name: value }, settings, events: [{ k, key, value }], metrics, mode, plant: { id, name }, caseId, casesVersion, now }
export function build({ code, knobs, settings, events, metrics, mode = "voltage", plant, caseId = 0, casesVersion = CASES_VERSION, now = new Date() }) {
  if (!validIdentity({ caseId, casesVersion })) throw new RangeError(`no case ${caseId} in version ${casesVersion} of the table`);
  return JSON.stringify({ format: FORMAT, version: VERSION, lab: LAB_VERSION, caseId, casesVersion, plantHash: caseHash(caseId), created: now.toISOString(), plant, mode, code, knobs,
                          settings: { periods: settings.periods, seed: settings.seed },
                          initial: Object.fromEntries(Object.entries(commandsOf(mode, caseId)).map(([k, v]) => [k, v[0]])),
                          events: events.map(e => ({ k: e.k, key: e.key, value: e.value })), metrics }, null, 2) + "\n";
}

// What a text is as a delivery: { ok: true, file } with the fields cleaned (only those the page knows, each of its type and within range),
// or { ok: false, why } with why one of "big", "json", "analyzer" (the analyzer's file), "format", "version", "case", "mode", "code", "settings", "events", "metrics".
// file.caseId and file.casesVersion are the file's case (case 0 of the first table for a file of version 1, file.legacy true).
// file.mode is the recorded one ("voltage" for a file with none); the page simulates the code and takes its mode from it, and the recorded one only confers (compare).
export function parse(text) {
  if (typeof text !== "string" || text.length > MAX_FILE) return { ok: false, why: "big" };
  let data;
  try { data = JSON.parse(text); } catch (error) { return { ok: false, why: "json" }; }
  if (object(data) && data.format === ANALYZER_FORMAT) return { ok: false, why: "analyzer" };
  if (!object(data) || data.format !== FORMAT) return { ok: false, why: "format" };
  if (data.version !== VERSION && data.version !== LEGACY_VERSION) return { ok: false, why: "version" };
  const id = fileIdentity(data);
  if (!id) return { ok: false, why: "case" };
  // a string of 8 hex digits: the type first (["<hash>"] would pass the regex, an object whose toString is not a function would throw in it)
  if (!id.legacy && (typeof data.plantHash !== "string" || !/^[0-9a-f]{8}$/.test(data.plantHash))) return { ok: false, why: "plant" };
  const mode = data.mode === undefined ? "voltage" : data.mode;
  if (!MODES.includes(mode)) return { ok: false, why: "mode" };
  if (typeof data.code !== "string" || checkCode(data.code)) return { ok: false, why: "code" };   // the editor's own limits: size, lines, a line's length
  const s = data.settings;
  if (!object(s) || !PERIODS.includes(s.periods) 
      || !Number.isInteger(s.seed) || s.seed < 0 || s.seed > 2 ** 32 - 1) return { ok: false, why: "settings" };
  // the plant's initial state is its case's; the events are in time order, within the record, of a command and one of its two values in the case
  const initial = data.initial, cmd = commandsOf(mode, id.caseId);
  if (!object(initial) || Object.keys(COMMANDS).some(k => initial[k] !== cmd[k][0])) return { ok: false, why: "settings" };
  if (!Array.isArray(data.events) || data.events.length > MAX_EVENTS) return { ok: false, why: "events" };
  let before = 1;
  const events = [];
  for (const e of data.events) {
    if (!object(e) || !Number.isInteger(e.k) || e.k < before || e.k >= s.periods || !Object.hasOwn(COMMANDS, e.key) || !cmd[e.key].includes(e.value)) return { ok: false, why: "events" };
    before = e.k;
    events.push({ k: e.k, key: e.key, value: e.value });
  }
  const knobs = cleanKnobs(data.knobs);
  const m = data.metrics, metrics = {};
  if (!object(m) || !["step", "disturbance", "none"].includes(m.kind) || typeof m.settled !== "boolean") return { ok: false, why: "metrics" };
  metrics.kind = m.kind; metrics.settled = m.settled; metrics.mode = mode;
  for (const k of NUMBERS) if (m[k] === null || finite(m[k])) metrics[k] = m[k];
  const plant = object(data.plant) && typeof data.plant.id === "string" ? { id: data.plant.id.slice(0, 40) } : { id: "" };
  return { ok: true, file: { lab: typeof data.lab === "string" ? data.lab.slice(0, 60) : "", created: typeof data.created === "string" ? data.created.slice(0, 40) : "",
                             caseId: id.caseId, casesVersion: id.casesVersion, legacy: id.legacy, plantHash: id.legacy ? null : data.plantHash, plant, mode, code: data.code, knobs, settings: { periods: s.periods, seed: s.seed }, events, metrics } };
}

// The metrics of a run against the file's: { match, differ: [names] }. Numbers within TOLERANCE of each other (relative, with a floor
// of 1e-12 for those near zero); the kind and the flag must be equal; a number one has and the other has not differs.
export function compare(recorded, got) {
  const differ = [];
  for (const k of ["kind", "settled", "mode"]) if ((recorded[k] ?? "voltage") !== (got[k] ?? "voltage")) differ.push(k);
  for (const k of NUMBERS) {
    const a = recorded[k] ?? null, b = got[k] ?? null;
    if (a === null || b === null) { if (a !== b && !(a === undefined && b === undefined)) differ.push(k); continue; }
    if (Math.abs(a - b) > TOLERANCE * Math.max(Math.abs(a), Math.abs(b)) + 1e-12) differ.push(k);
  }
  return { match: differ.length === 0, differ };
}

// Whether the plant hash a file declares is its case's (a file of version 1 has none: true)
export const plantHashOk = file => file.legacy === true || file.plantHash === caseHash(file.caseId);

// The metrics kept in a file: the numbers, as the run gave them
export const metricsOf = m => Object.fromEntries(["kind", "settled", "mode", ...NUMBERS].filter(k => m[k] !== undefined).map(k => [k, m[k]]));

// Whether a finished simulation is the one a file asked for: the same case (the same plant), the same code, the same knobs (by name), the same settings (duration, seed)
// and the same events, in the same order. want is the file as parse gave it; used is what the page sent: { caseId, casesVersion, code, knobs, settings, events }. A
// simulation that was already running when the file was opened, or that ran on another case's plant, is not it.
// Whom a finished run answers (control-lab.js show): "file" (the check of the opened file awaited: expected, the request having been sent for that same file, want,
// and being its own code, knobs, switches and seed), "student" (a run of the page's, sent with no file awaited and none awaited now: the M1 file's part) or "none"
// (a run sent for a file that is no longer the one awaited, or one that came while a file waits for its own run: neither the file's check nor the student's part).
// The file is told by the object the page holds, never by its inputs: A.json and B.json with the same inputs are two files.
export function runFor(expected, want, used) {
  if (expected && want === expected && matchesRun(expected, used)) return "file";
  return !want && !expected ? "student" : "none";
}
export function matchesRun(want, used) {
  const keys = o => Object.keys(o).sort();
  const same = (a, b) => keys(a).length === keys(b).length && keys(a).every((k, i) => k === keys(b)[i] && a[k] === b[k]);
  const a = want.settings, b = used.settings;
  return want.caseId === used.caseId && want.casesVersion === used.casesVersion && want.code === used.code && same(want.knobs, used.knobs) && a.periods === b.periods
    && a.seed === b.seed && want.events.length === used.events.length && want.events.every((e, i) => e.k === used.events[i].k && e.key === used.events[i].key && e.value === used.events[i].value);
}
