// The control lab's delivery file, with no page in it (tests/control_lab/test_page_delivery.py runs it in node): what a student exports and a
// teacher opens. It is JSON: the Lua code, the plant and its settings, the plant's initial state and the list of the changes the student made to it
// (the period, the command, the value), the knobs' values, the noise's seed, the metrics of the whole record and the lab's version. Opening a file is the user's act (the button, the file chosen): the page puts the code in the editor and simulates it at
// once, in the worker (an isolated Web Worker, the same as for any code typed), and says whether the metrics of THAT run are the file's: matchesRun()
// tells whether the finished simulation is the file's (code, knobs, settings, seed, events), compare() whether its metrics are. A file only says what to
// simulate; the plant's numbers are the lab's. Nothing from the address is ever run, and a file is never kept between visits.
import { checkCode } from "../filter-lab/drafts.js";
import { MAX_KNOBS } from "../filter-lab/knobs.js";
import { COMMANDS, MAX_EVENTS } from "./commands.js";

export const FORMAT = "pcl-control-lab-delivery";
export const VERSION = 1;
// The lab's own version, written by hand: the metrics of one version are not promised to another. Raise it when a change in sim.js, core/plants/buck.js,
// switched.js, the core or scenarios.json can change a metric; a file made in another version says so in the verdict, which is where a difference shows.
export const LAB_VERSION = "control-lab 2.0";
// A file's initial state must be the lab's (COMMANDS' first values) and an event's value one of its command's two (commands.js).
export const MAX_FILE = 60000;                  // characters of a file the page reads
export const PERIODS = [400, 1000, 2000, 4000];  // the durations the page offers: 2, 5, 10 and 20 ms of the buck's 200 kHz
// the metrics that are numbers and are compared (the others are flags)
const NUMBERS = ["final", "error", "overshoot", "settling", "deviation", "dutyMin", "dutyMax"];
// Relative. The simulation is deterministic in one engine, but Math.exp, sin, cos, sinh, cosh, log1p (the circuit's intervals) and log (the noise) are left
// by ECMAScript to the implementation, so two browsers may differ in the last digits; a difference of an ulp in a duty does not change an ADC code in
// 4000 periods, and 1e-6 is far above it and far below any change of the controller.
export const TOLERANCE = 1e-6;

const finite = v => typeof v === "number" && Number.isFinite(v);
// the knobs of a draft or a file: up to MAX_KNOBS names (a valid name has 1 to 24 characters and no control character, so none holds the \u001f the worker splits on), each with a number
export const cleanKnobs = knobs => {
  const out = {};
  if (!knobs || typeof knobs !== "object" || Array.isArray(knobs)) return out;
  for (const name of Object.keys(knobs).slice(0, MAX_KNOBS)) {
    if (name && [...name].length <= 24 && !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(name) && finite(knobs[name])) out[name] = knobs[name];
  }
  return out;
};
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);

// The file's text. state: { code, knobs: { name: value }, settings, events: [{ k, key, value }], metrics, plant: { id, name }, now }
export function build({ code, knobs, settings, events, metrics, plant, now = new Date() }) {
  return JSON.stringify({ format: FORMAT, version: VERSION, lab: LAB_VERSION, created: now.toISOString(), plant, code, knobs,
                          settings: { periods: settings.periods, seed: settings.seed },
                          initial: Object.fromEntries(Object.entries(COMMANDS).map(([k, v]) => [k, v[0]])),
                          events: events.map(e => ({ k: e.k, key: e.key, value: e.value })), metrics }, null, 2) + "\n";
}

// What a text is as a delivery: { ok: true, file } with the fields cleaned (only those the page knows, each of its type and within range),
// or { ok: false, why } with why one of "big", "json", "format", "version", "code", "settings", "events", "metrics".
export function parse(text) {
  if (typeof text !== "string" || text.length > MAX_FILE) return { ok: false, why: "big" };
  let data;
  try { data = JSON.parse(text); } catch (error) { return { ok: false, why: "json" }; }
  if (!object(data) || data.format !== FORMAT) return { ok: false, why: "format" };
  if (data.version !== VERSION) return { ok: false, why: "version" };
  if (typeof data.code !== "string" || checkCode(data.code)) return { ok: false, why: "code" };   // the editor's own limits: size, lines, a line's length
  const s = data.settings;
  if (!object(s) || !PERIODS.includes(s.periods) 
      || !Number.isInteger(s.seed) || s.seed < 0 || s.seed > 2 ** 32 - 1) return { ok: false, why: "settings" };
  // the plant's initial state is the lab's; the events are in time order, within the record, of a command and one of its two values
  const initial = data.initial;
  if (!object(initial) || Object.keys(COMMANDS).some(k => initial[k] !== COMMANDS[k][0])) return { ok: false, why: "settings" };
  if (!Array.isArray(data.events) || data.events.length > MAX_EVENTS) return { ok: false, why: "events" };
  let before = 1;
  const events = [];
  for (const e of data.events) {
    if (!object(e) || !Number.isInteger(e.k) || e.k < before || e.k >= s.periods || !Object.hasOwn(COMMANDS, e.key) || !COMMANDS[e.key].includes(e.value)) return { ok: false, why: "events" };
    before = e.k;
    events.push({ k: e.k, key: e.key, value: e.value });
  }
  const knobs = cleanKnobs(data.knobs);
  const m = data.metrics, metrics = {};
  if (!object(m) || !["step", "disturbance", "none"].includes(m.kind) || typeof m.settled !== "boolean") return { ok: false, why: "metrics" };
  metrics.kind = m.kind; metrics.settled = m.settled;
  for (const k of NUMBERS) if (m[k] === null || finite(m[k])) metrics[k] = m[k];
  const plant = object(data.plant) && typeof data.plant.id === "string" ? { id: data.plant.id.slice(0, 40) } : { id: "" };
  return { ok: true, file: { lab: typeof data.lab === "string" ? data.lab.slice(0, 60) : "", created: typeof data.created === "string" ? data.created.slice(0, 40) : "",
                             plant, code: data.code, knobs, settings: { periods: s.periods, seed: s.seed }, events, metrics } };
}

// The metrics of a run against the file's: { match, differ: [names] }. Numbers within TOLERANCE of each other (relative, with a floor
// of 1e-12 for those near zero); the kind and the flag must be equal; a number one has and the other has not differs.
export function compare(recorded, got) {
  const differ = [];
  for (const k of ["kind", "settled"]) if (recorded[k] !== got[k]) differ.push(k);
  for (const k of NUMBERS) {
    const a = recorded[k] ?? null, b = got[k] ?? null;
    if (a === null || b === null) { if (a !== b && !(a === undefined && b === undefined)) differ.push(k); continue; }
    if (Math.abs(a - b) > TOLERANCE * Math.max(Math.abs(a), Math.abs(b)) + 1e-12) differ.push(k);
  }
  return { match: differ.length === 0, differ };
}

// The metrics kept in a file: the numbers, as the run gave them
export const metricsOf = m => Object.fromEntries(["kind", "settled", ...NUMBERS].filter(k => m[k] !== undefined).map(k => [k, m[k]]));

// Whether a finished simulation is the one a file asked for: the same code, the same knobs (by name), the same settings (duration, seed) and the same events, in the same order.
// want is the file as parse gave it; used is what the page sent: { code, knobs, settings, events }. A simulation that was already running when the file was opened is not it.
export function matchesRun(want, used) {
  const keys = o => Object.keys(o).sort();
  const same = (a, b) => keys(a).length === keys(b).length && keys(a).every((k, i) => k === keys(b)[i] && a[k] === b[k]);
  const a = want.settings, b = used.settings;
  return want.code === used.code && same(want.knobs, used.knobs) && a.periods === b.periods
    && a.seed === b.seed && want.events.length === used.events.length && want.events.every((e, i) => e.k === used.events[i].k && e.key === used.events[i].key && e.value === used.events[i].value);
}
