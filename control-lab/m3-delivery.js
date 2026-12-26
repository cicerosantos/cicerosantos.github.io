// The delivery file of module M3 ("the DC motor"), with no page in it (tests/control_lab/test_m3_motor.py runs it in node). One file, its own format
// (pcl-control-lab-m3), never an M1, M2 or M4 one, with one or both of two parts:
//   simulation  the student's Lua (the firmware's contract of m3-sim.js), its knobs' values, the run's settings (the switches, the seed, the steps) and a
//               summary of the result the page showed (the mode, the step's metrics, the final state)
//   analyzer    F2 in closed loop (m3-measure.js): the settings (the operating point, the amplitude, the PI, the switches) and each point's result
// and the student's notes (plain text).
//
// The plant is the TABLE's, never the file's: the file names no plant parameter, only a case (caseId, 0: the one virtual kit of m3-plant.js) and the plant's
// version (PLANT_VERSION), and verify() makes everything again from zero on that plant: the Lua run in a fresh state (makeController: the worker's or the
// tests' lua-controller.js maker), the points measured again. The numbers the file carries are only compared, never used.
//
// The tolerance (m2-delivery.js's): numbers to 1e-8 relative plus 1e-9 absolute; booleans, modes, reasons and counts exactly. The noise is drawn through
// Math.log (core/rng.js gauss), which ECMAScript leaves to the engine: a run with the noise on, made in one browser and checked in another, may differ in
// the last digits and then fail the check where the student did nothing; the teacher reads it (warnings say when the noise was on).
//
// Nothing here is a signature: anyone can write the file again. What it proves is that its code and settings, run again on the table's plant, give what it says.
//
//   FORMAT, SCHEMA ("pcl-control-lab-m3"), VERSION (1), MODULE ("M3"), CASES ([0]), PLANT_VERSION, MAX_FILE, MAX_NOTES, MAX_CODE, LIMITS, MESSAGES
//   OTHER_MODULES (format → module of M1, M2 and M4), moduleOfFormat(format)
//   summarizeSimulation(runMotor result), summarizeAnalyzer(measureMotor result) → the file's summaries
//   fileNameOf(caseId, now) → "m3-case0-2026-12-16-1055.json" (local time), "m3-2026-12-16-1055.json" for no valid case
//   build({ caseId, notes, simulation: { code, knobs, settings, result? }, analyzer: { settings, freqs, points? }, now, makeController }) → Promise<{ ok, text, fileName, data, error }>
//   parse(text) → { ok: true, data } | { ok: false, why, error, module? }   (why "wrong-module": a file of M1, M2 or M4, module says which)
//   verify(parsed, { makeController }) → Promise<{ ok, matches, diffs, skipped, recomputed, warnings, error }>
import { runMotor, checkSettings as checkSim, DEFAULT_SETTINGS as SIM_DEFAULTS, MODES } from "./m3-sim.js";
import { measureMotor, checkSettings as checkMeasure, DEFAULT_SETTINGS as MEASURE_DEFAULTS, LIMITS as MEASURE_LIMITS, MAX_POINTS, REASONS } from "./m3-measure.js";
import { PLANT_VERSION } from "./m3-plant.js";

export const FORMAT = "pcl-control-lab-m3";
export const SCHEMA = FORMAT;
export const VERSION = 1;
export const MODULE = "M3";
export const CASES = Object.freeze([0]);
export { PLANT_VERSION };
export const MAX_FILE = 150000;     // characters: the code (20000, escaped at most six to one), the notes and the summaries fit
export const MAX_NOTES = 8000;
export const MAX_CODE = 20000;      // lua-host.js MAX_SOURCE
const MAX_KNOBS = 8, MAX_KNOB_NAME = 24;   // core.lua's
const BIG_FILE = 200000;            // the longest text read to tell another module's file from an oversized M3 one (M1's envelope cap)
export const TOLERANCE = Object.freeze({ relative: 1e-8, absolute: 1e-9 });

export const LIMITS = Object.freeze({ points: Object.freeze([1, MAX_POINTS]), amp: MEASURE_LIMITS.amp });

// The other modules' formats: a file of these is refused as "wrong-module", saying which. M1's are its envelope, its pages' files and those of before them.
export const OTHER_MODULES = Object.freeze({
  "pcl-control-lab-m1": "M1", "pcl-control-lab-design-delivery": "M1", "pcl-control-lab-analyzer-delivery": "M1", "pcl-control-lab-delivery": "M1",
  "pcl-control-lab-design": "M1", "pcl-control-lab-analyzer": "M1", "pcl-control-lab": "M1",
  "pcl-control-lab-m2": "M2",
  "pcl-control-lab-m4": "M4",
});
export const moduleOfFormat = f => (typeof f === "string" && Object.hasOwn(OTHER_MODULES, f) ? OTHER_MODULES[f] : null);

export const MESSAGES = Object.freeze({
  big: `the file is not text, or longer than ${MAX_FILE} characters`,
  json: "the file is not JSON",
  "wrong-module": "this is a file of another module (M1, M2 or M4), not of M3: open it on that module's page",
  format: `this is not an M3 file (format ${FORMAT})`,
  version: `this M3 file has a version this page does not read (it reads version ${VERSION})`,
  module: `this file does not say module ${MODULE}`,
  case: `this M3 file is not for case 0 of plant version ${PLANT_VERSION}, the only kit M3 runs`,
  keys: "the file has fields an M3 file does not have, or lacks some",
  created: "the file's date is not a full UTC time (ISO 8601, ending in Z)",
  notes: `the notes are not text, or longer than ${MAX_NOTES} characters`,
  empty: "the file has neither a simulation nor an analyzer part",
  simulation: "the file's simulation part is missing fields, of the wrong type or out of range",
  analyzer: "the file's analyzer part is missing fields, of the wrong type or out of range",
});

const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = v => typeof v === "number" && Number.isFinite(v);
const orNull = v => v === null || finite(v);
const num = v => (finite(v) ? v : null);
const sameKeys = (o, keys) => Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));

// ---- the knobs: { name: value }, as the page keeps them; to the Lua host as two texts split by \u001f ----

function cleanKnobs(k) {
  if (!object(k)) return null;
  const names = Object.keys(k);
  if (names.length > MAX_KNOBS) return null;
  for (const name of names) {
    if (!(name.length >= 1 && [...name].length <= MAX_KNOB_NAME && !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(name) && finite(k[name]))) return null;
  }
  return Object.fromEntries(names.map(n => [n, k[n]]));
}
export const knobsForHost = k => ({ names: Object.keys(k).join("\u001f"), values: Object.values(k).map(v => String(v)).join("\u001f") });

function parseDeclaredKnobs(text) {
  const map = new Map();
  if (typeof text !== "string" || !text) return map;
  for (const row of text.split("\u001e")) {
    if (!row) continue;
    const [name, def, min, max, unit, scale, integer, current] = row.split("\u001f");
    map.set(name, { name, def: Number(def), min: Number(min), max: Number(max), unit, scale, integer: integer === "1", current: Number(current) });
  }
  return map;
}

function checkKnobsAgainstDeclared(given, declaredText) {
  const declared = parseDeclaredKnobs(declaredText);
  const diffs = [];
  for (const [name, value] of Object.entries(given)) {
    const d = declared.get(name);
    if (!d || !(value >= d.min && value <= d.max) || !near(value, d.current)) diffs.push(`simulation.knobs.${name}`);
  }
  return diffs;
}

// ---- the summaries (the same functions write the file and make the recomputation's) ----

const METRIC_KEYS = ["final", "error", "overshoot", "settled", "settling", "settlingNote", "peakU"];
const SIM_RESULT_KEYS = ["mode", "probeName", "diverged", "saturatedSamples", "stuckSamples", "finalTheta", "finalOmega", "metrics"];
export function summarizeSimulation(r) {
  if (!object(r) || !MODES.includes(r.mode)) throw new Error("m3-delivery: the simulation's result has no mode");
  const m = object(r.metrics) ? r.metrics : null;
  return {
    mode: r.mode, probeName: typeof r.probeName === "string" ? r.probeName : "", diverged: r.diverged === true,
    saturatedSamples: Number.isInteger(r.saturatedSamples) ? r.saturatedSamples : 0, stuckSamples: Number.isInteger(r.stuckSamples) ? r.stuckSamples : 0,
    finalTheta: num(r.finalTheta), finalOmega: num(r.finalOmega),
    metrics: m && { final: num(m.final), error: num(m.error), overshoot: num(m.overshoot), settled: m.settled === true, settling: num(m.settling),
      settlingNote: m.settlingNote === "half" || m.settlingNote === "band" ? m.settlingNote : null, peakU: num(m.peakU) },
  };
}

const POINT_KEYS = ["f", "amp", "fUsed", "accepted", "reason", "db", "deg"];
export function summarizeAnalyzer(r) {
  if (!object(r) || !Array.isArray(r.points)) throw new Error("m3-delivery: the analyzer's result has no points");
  return r.points.map(p => ({ f: p.fAsked ?? p.f, amp: p.amp, fUsed: p.fUsed ?? p.f, accepted: p.accepted === true, reason: p.reason ?? null, db: num(p.db), deg: num(p.deg) }));
}

// ---- the computation, on the table's plant ----

async function computeSimulation(sim, makeController) {
  const result = await runMotor({ makeController, src: sim.code, settings: sim.settings, knobs: knobsForHost(sim.knobs) });
  return { summary: summarizeSimulation(result), knobs: result.knobs };
}
function computeAnalyzer(an) {
  const res = measureMotor({ freqs: an.points.map(p => ({ f: p.f, amp: p.amp })), settings: an.settings, half: true });
  return summarizeAnalyzer({ points: res.points.map(p => ({ ...p, fAsked: p.fAsked, fUsed: p.f })) });
}

// ---- the file ----

const validCase = (caseId, plantVersion) => Number.isInteger(caseId) && CASES.includes(caseId) && plantVersion === PLANT_VERSION;

export const fileNameOf = (caseId, now = new Date()) => {
  const p = n => String(n).padStart(2, "0");
  const tag = Number.isInteger(caseId) && caseId >= 0 ? `case${caseId}-` : "";
  return `m3-${tag}${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
};

// The file's text. simulation: { code, knobs ({ name: value }), settings (over m3-sim's DEFAULT_SETTINGS), result (runMotor's, the page's run) } or null;
// without result, makeController must be given and the run is made here. analyzer: { settings (over m3-measure's DEFAULT_SETTINGS), freqs (numbers or
// { f, amp }), points (measureMotor's result, the page's) } or null; without points they are measured here. The text is read back with parse. Never throws.
export async function build({ caseId = 0, notes = "", simulation = null, analyzer = null, now = new Date(), makeController } = {}) {
  const fail = error => ({ ok: false, text: null, fileName: null, data: null, error: String(error && error.message || error) });
  try {
    if (!validCase(caseId, PLANT_VERSION)) return fail(`m3-delivery: M3 runs case ${CASES.join(", ")} only, not ${caseId}`);
    if (typeof notes !== "string" || notes.length > MAX_NOTES) return fail(`m3-delivery: the notes are text of at most ${MAX_NOTES} characters`);
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) return fail("m3-delivery: now is not a date");
    if (!simulation && !analyzer) return fail("m3-delivery: a file has a simulation part, an analyzer part or both");
    let sim = null, an = null;
    if (simulation) {
      if (typeof simulation.code !== "string" || simulation.code.length > MAX_CODE) return fail(`m3-delivery: the code is text of at most ${MAX_CODE} characters`);
      const knobs = cleanKnobs(simulation.knobs ?? {});
      if (!knobs) return fail("m3-delivery: the knobs are { name: number }, at most 8");
      const c = checkSim(object(simulation.settings) ? { ...SIM_DEFAULTS, ...simulation.settings } : simulation.settings);
      if (!c.ok) return fail(c.error);
      const base = { code: simulation.code, knobs, settings: c.settings };
      let result;
      if (simulation.result) {
        let declared = typeof simulation.result.knobs === "string" ? simulation.result.knobs : null;
        if (declared === null && Object.keys(knobs).length > 0) {
          if (makeController) declared = (await computeSimulation(base, makeController)).knobs;
          else return fail("m3-delivery: knob overrides require result.knobs or makeController to validate");
        }
        if (declared !== null) {
          const kDiffs = checkKnobsAgainstDeclared(knobs, declared);
          if (kDiffs.length) return fail(`m3-delivery: knob override not declared or out of range (${kDiffs.join(", ")})`);
        }
        result = summarizeSimulation(simulation.result);
      } else if (makeController) {
        const computed = await computeSimulation(base, makeController);
        const kDiffs = checkKnobsAgainstDeclared(knobs, computed.knobs);
        if (kDiffs.length) return fail(`m3-delivery: knob override not declared or out of range (${kDiffs.join(", ")})`);
        result = computed.summary;
      } else return fail("m3-delivery: the simulation has no result and no makeController to run it");
      sim = { ...base, result };
    }
    if (analyzer) {
      const c = checkMeasure(object(analyzer.settings) ? { ...MEASURE_DEFAULTS, ...analyzer.settings } : analyzer.settings);
      if (!c.ok) return fail(c.error);
      let points;
      if (analyzer.points) points = summarizeAnalyzer(Array.isArray(analyzer.points) ? { points: analyzer.points } : analyzer.points);
      else {
        const freqs = (analyzer.freqs || []).map(x => (object(x) ? { f: x.f, amp: x.amp } : { f: x, amp: c.settings.amp }));
        if (freqs.length < 1 || freqs.length > MAX_POINTS) return fail(`m3-delivery: from 1 to ${MAX_POINTS} frequencies`);
        points = computeAnalyzer({ settings: c.settings, points: freqs });
      }
      an = { settings: c.settings, points };
    }
    const data = { format: FORMAT, version: VERSION, module: MODULE, created: now.toISOString(), caseId, plantVersion: PLANT_VERSION, notes, simulation: sim, analyzer: an };
    const text = JSON.stringify(data, null, 2) + "\n";
    const back = parse(text);
    if (!back.ok) return fail(`m3-delivery: the file would not be read back (${back.why}: ${back.error}${back.detail ? ": " + back.detail : ""})`);
    return { ok: true, text, fileName: fileNameOf(caseId, now), data: back.data, error: null };
  } catch (e) { return fail(e); }
}

const TOP_KEYS = ["format", "version", "module", "created", "caseId", "plantVersion", "notes", "simulation", "analyzer"];
const ISO_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;
function strictCreated(v) {
  const m = typeof v === "string" ? ISO_UTC.exec(v) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return +m[1] >= 1000 && d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[4] < 24 && +m[5] < 60 && +m[6] < 60;
}

function cleanSimulation(s) {
  if (!object(s) || !sameKeys(s, ["code", "knobs", "settings", "result"])) return null;
  if (typeof s.code !== "string" || s.code.length > MAX_CODE) return null;
  const knobs = cleanKnobs(s.knobs);
  if (!knobs) return null;
  const c = checkSim(s.settings);
  if (!c.ok) return null;
  const r = s.result;
  if (!object(r) || !sameKeys(r, SIM_RESULT_KEYS) || !MODES.includes(r.mode) || typeof r.probeName !== "string" || r.probeName.length > 12) return null;
  if (typeof r.diverged !== "boolean" || !Number.isInteger(r.saturatedSamples) || r.saturatedSamples < 0 || !Number.isInteger(r.stuckSamples) || r.stuckSamples < 0) return null;
  if (r.diverged ? (r.finalTheta !== null || r.finalOmega !== null || r.metrics !== null) : (!finite(r.finalTheta) || !finite(r.finalOmega))) return null;
  let metrics = null;
  if (r.metrics !== null) {
    const m = r.metrics;
    if (!object(m) || !sameKeys(m, METRIC_KEYS) || typeof m.settled !== "boolean" || !(m.settlingNote === null || m.settlingNote === "half" || m.settlingNote === "band")) return null;
    if (!["final", "error", "overshoot", "settling", "peakU"].every(k => orNull(m[k]))) return null;
    metrics = Object.fromEntries(METRIC_KEYS.map(k => [k, m[k]]));
  }
  return { code: s.code, knobs, settings: c.settings, result: { ...Object.fromEntries(SIM_RESULT_KEYS.map(k => [k, r[k]])), metrics } };
}

function cleanAnalyzer(a) {
  if (!object(a) || !sameKeys(a, ["settings", "points"])) return null;
  const c = checkMeasure(a.settings);
  if (!c.ok) return null;
  if (!Array.isArray(a.points) || a.points.length < LIMITS.points[0] || a.points.length > LIMITS.points[1]) return null;
  const points = [];
  for (const p of a.points) {
    if (!object(p) || !sameKeys(p, POINT_KEYS)) return null;
    if (!(finite(p.f) && p.f > 0 && p.f < c.settings.fs / 2) || !(finite(p.amp) && p.amp >= LIMITS.amp[0] && p.amp <= LIMITS.amp[1])) return null;
    if (!(finite(p.fUsed) && p.fUsed > 0) || typeof p.accepted !== "boolean" || !(p.reason === null || REASONS.includes(p.reason))) return null;
    if (p.accepted !== (p.reason === null) || !orNull(p.db) || !orNull(p.deg)) return null;
    if (p.accepted && (!finite(p.db) || !finite(p.deg))) return null;
    points.push(Object.fromEntries(POINT_KEYS.map(k => [k, p[k]])));
  }
  return { settings: c.settings, points };
}

// What a text is as an M3 file: { ok: true, data } (a clean copy), or { ok: false, why, error } with why one of MESSAGES's keys. A file of M1, M2 or M4
// (by its format, or any other format saying module "M1", "M2" or "M4") is "wrong-module", with module: the one it is.
export function parse(text) {
  const no = (why, extra = {}) => ({ ok: false, why, error: MESSAGES[why], ...extra });
  const otherModule = d => {
    if (!object(d) || d.format === FORMAT) return null;
    return moduleOfFormat(d.format) ?? (["M1", "M2", "M4"].includes(d.module) ? d.module : null);
  };
  if (typeof text !== "string") return no("big");
  if (text.length > MAX_FILE) {
    if (text.length <= BIG_FILE) {
      let other = null;
      try { other = JSON.parse(text); } catch (error) { /* not JSON: too big */ }
      const m = otherModule(other);
      if (m) return no("wrong-module", { module: m });
    }
    return no("big");
  }
  let data;
  try { data = JSON.parse(text); } catch (error) { return no("json"); }
  if (!object(data)) return no("format");
  const m = otherModule(data);
  if (m) return no("wrong-module", { module: m });
  if (data.format !== FORMAT) return no("format");
  if (data.version !== VERSION) return no("version");
  if (data.module !== MODULE) return no("module");
  if (!sameKeys(data, TOP_KEYS)) return no("keys");
  if (!validCase(data.caseId, data.plantVersion)) return no("case");
  if (!strictCreated(data.created)) return no("created");
  if (typeof data.notes !== "string" || data.notes.length > MAX_NOTES) return no("notes");
  if (data.simulation === null && data.analyzer === null) return no("empty");
  const simulation = data.simulation === null ? null : cleanSimulation(data.simulation);
  if (data.simulation !== null && !simulation) return no("simulation", { detail: object(data.simulation) && object(data.simulation.settings) ? checkSim(data.simulation.settings).error : null });
  const analyzer = data.analyzer === null ? null : cleanAnalyzer(data.analyzer);
  if (data.analyzer !== null && !analyzer) return no("analyzer", { detail: object(data.analyzer) && object(data.analyzer.settings) ? checkMeasure(data.analyzer.settings).error : null });
  return { ok: true, data: { format: FORMAT, version: VERSION, module: MODULE, created: data.created, caseId: data.caseId, plantVersion: data.plantVersion,
    notes: data.notes, simulation, analyzer } };
}

// ---- the check ----

const near = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) <= TOLERANCE.relative * Math.max(Math.abs(a), Math.abs(b)) + TOLERANCE.absolute);

export function compareSimulation(a, b) {
  const diffs = [];
  for (const k of ["mode", "probeName", "diverged", "saturatedSamples", "stuckSamples"]) if (a[k] !== b[k]) diffs.push(`simulation.result.${k}`);
  for (const k of ["finalTheta", "finalOmega"]) if (!near(a[k], b[k])) diffs.push(`simulation.result.${k}`);
  if ((a.metrics === null) !== (b.metrics === null)) diffs.push("simulation.result.metrics");
  else if (a.metrics) {
    for (const k of ["final", "error", "overshoot", "settling", "peakU"]) if (!near(a.metrics[k], b.metrics[k])) diffs.push(`simulation.result.metrics.${k}`);
    for (const k of ["settled", "settlingNote"]) if (a.metrics[k] !== b.metrics[k]) diffs.push(`simulation.result.metrics.${k}`);
  }
  return diffs;
}

export function compareAnalyzer(a, b) {
  const diffs = [];
  if (a.length !== b.length) return ["analyzer.points"];
  a.forEach((p, i) => {
    const q = b[i], at = `analyzer.points.${i}`;
    for (const k of ["accepted", "reason"]) if (p[k] !== q[k]) diffs.push(`${at}.${k}`);
    for (const k of ["fUsed", "db", "deg"]) if (!near(p[k], q[k])) diffs.push(`${at}.${k}`);
  });
  return diffs;
}

// The whole check: the file read again through parse (so a hand-made object is held to the file's rules too), each part made again from zero on the table's
// plant, the summaries compared. parsed: parse's result or its data. makeController: lua-controller.js's maker (the worker's host, or the tests'); without
// it the simulation part is not run (skipped: ["simulation"]) and the file does not match. A Lua error in the run again is diffs ["recompute"].
export async function verify(parsed, { makeController } = {}) {
  const data = object(parsed) && parsed.ok === true && object(parsed.data) ? parsed.data : parsed;
  const fail = (diff, error) => ({ ok: false, matches: false, diffs: [diff], skipped: [], recomputed: null, warnings: [], error: String(error && (error.lua || error.message) || error) });
  let clean;
  try { clean = parse(JSON.stringify(data)); } catch (e) { return fail("file", e); }
  if (!clean.ok) return fail("file", `${clean.why}: ${clean.error}`);
  const d = clean.data, diffs = [], skipped = [], warnings = [], recomputed = { simulation: null, analyzer: null };
  if (d.simulation) {
    if (typeof makeController !== "function") skipped.push("simulation");
    else {
      let computed;
      try { computed = await computeSimulation(d.simulation, makeController); } catch (e) { return fail("recompute", e); }
      recomputed.simulation = computed.summary;
      diffs.push(...checkKnobsAgainstDeclared(d.simulation.knobs, computed.knobs));
      diffs.push(...compareSimulation(d.simulation.result, recomputed.simulation));
      if (d.simulation.settings.noise) warnings.push("the simulation ran with the noise on: its draws go through Math.log, which may differ between engines in the last digits");
      if (recomputed.simulation.diverged) warnings.push("the simulation diverged");
      if (recomputed.simulation.metrics && !recomputed.simulation.metrics.settled) warnings.push("the step's response did not settle in the run");
    }
  }
  if (d.analyzer) {
    try { recomputed.analyzer = computeAnalyzer(d.analyzer); } catch (e) { return fail("recompute", e); }
    diffs.push(...compareAnalyzer(d.analyzer.points, recomputed.analyzer));
    if (d.analyzer.settings.noise) warnings.push("the analyzer ran with the noise on: its draws go through Math.log, which may differ between engines in the last digits");
    const refused = recomputed.analyzer.filter(p => !p.accepted).length;
    if (refused) warnings.push(`${refused} of ${recomputed.analyzer.length} analyzer points are refused (their reasons are in the file)`);
  }
  return { ok: true, matches: diffs.length === 0 && skipped.length === 0, diffs, skipped, recomputed, warnings, error: null };
}
