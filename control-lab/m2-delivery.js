// The delivery file of module M2 ("the cost of digital"), with no page in it (tests/control_lab/test_m2_delivery.py runs it in node). One file, its own format
// (pcl-control-lab-m2), never an M1 one: the settings the student chose on the digital page (the control rate, the delay, the discretization method and its
// pre-warp frequency, the run, the ADC and the DPWM), the student's notes (the prediction and the justification, plain text), and the results the page showed:
// the frequency side (m2-core.js compareMethods, the five methods) and the time side (m2-sim.js simulateDigital's diagnosis, for the chosen method).
//
// The plant is the TABLE's, never the file's: the file names no plant, only a case (caseId, 0 in the MVP: m2-core.js's buckModel and m2-sim.js run case 0's
// parameters from design-plant.js), and verify() makes everything again from the settings alone, on that plant, with the frozen C(s) (m2-core.js
// COURSE_CONTROLLER). The numbers the file carries are only compared, never used.
//
// The tolerance (design-delivery.js's): in one engine the recomputation is bit for bit the file's. Numbers are compared to 1e-8 relative plus 1e-9 absolute
// (an edited margin, ρ or amplitude is seen); verdicts, statuses, booleans and the ADC's code span exactly. A run whose ADC reading sits on a code's edge could
// flip a code in another engine (its Math.exp differs by an ulp) and then the check says a difference where the student did nothing: the teacher reads it.
//
// Nothing here is a signature: anyone can write the file again. What it proves is that its settings, run again on the case's plant, give what it says.
//
//   FORMAT, SCHEMA ("pcl-control-lab-m2"), VERSION (1), MODULE ("M2"), CASES ([0]), TABLE_VERSION (1), MAX_FILE, MAX_NOTES, LIMITS, DEFAULT_SETTINGS, STATUSES
//   checkSettings(settings)                          → { ok, settings (clean), error }
//   summarizeFrequency(compareMethods result)        → { prewarpHz, methods: [{ method, ok, stable, rho, fc, pm, gm, gmFreq, marginAmbiguous } | { method, ok: false, error }] }
//   summarizeTime(simulateDigital result)            → { limitCycle, status, ppMv, codeSpan, peterchev }
//   compute(settings)                                → { frequency, time, raw: { compare, sim } }  (throws what m2-core and m2-sim throw)
//   fileNameOf(caseId, now)                          → "m2-case0-2026-12-16-1055.json" (local time), "m2-2026-12-16-1055.json" for no valid case
//   build({ caseId, settings, notes, frequency, time, now }) → { ok, text, fileName, data, error }
//   parse(text)                                      → { ok: true, data } | { ok: false, why, error, module? }  (why "wrong-module": an M1 file, module "M1")
//   verify(parsed)                                   → { ok, matches, diffs, recomputed: { frequency, time }, warnings, error }
//   isM1Format(format), MESSAGES (the English text of each why, for a page without its own i18n key)
import { compareMethods, METHODS, FS_MAX, DELAYS } from "./m2-core.js";
import { simulateDigital, MAX_DITHER, MAX_SAMPLES } from "./m2-sim.js";

export const FORMAT = "pcl-control-lab-m2";
export const SCHEMA = FORMAT;
export const VERSION = 1;
export const MODULE = "M2";
// The cases M2 runs: only case 0 (the public worked example) in the MVP, the plant of m2-core.js and m2-sim.js. The table's version is the M1 table's
// (1); it is written here, not imported, so that M2 does not load cases.js.
export const CASES = Object.freeze([0]);
export const TABLE_VERSION = 1;
export const MAX_FILE = 100000;      // characters: the notes (8000, escaped at most six to one for control characters) and the summaries fit
export const MAX_NOTES = 8000;
// The longest text read to tell an M1 file from an oversized M2 one: m1-delivery.js's MAX_FILE (its envelope, lab-files.js's cap); never imported, as CASES
const M1_MAX_FILE = 200000;
const MAX_ERROR = 500;
export const TOLERANCE = Object.freeze({ relative: 1e-8, absolute: 1e-9 });

// m2-sim.js diagnose's statuses: two conclusive, the others inconclusive (limitCycle null)
export const STATUSES = Object.freeze(["limit-cycle", "rest", "non-finite", "step-in-window", "settling", "decaying", "growing", "drifting", "saturated", "oscillating"]);

// The formats of M1 (the envelope and the three pages' files) and those of before them: a file of these is refused as M1's, with its own reason
export const M1_FORMATS = Object.freeze(["pcl-control-lab-m1", "pcl-control-lab-design-delivery", "pcl-control-lab-analyzer-delivery", "pcl-control-lab-delivery",
  "pcl-control-lab-design", "pcl-control-lab-analyzer", "pcl-control-lab"]);
export const isM1Format = f => typeof f === "string" && M1_FORMATS.includes(f);

// The page's domain (m2.js frequencySettings and timeSettings): a file is accepted only if the page could have run its settings, so that every file the
// contract accepts is one the page reproduces. fs from 1 to 200 kHz; the run from 0.1 to 200 ms; the step's target from 0 to the ADC's full scale; the ADC's
// full scale fixed at 20 V in the MVP (the page has no field for it: another value would be a scale the student never saw). Each is [min, max], both included.
export const LIMITS = Object.freeze({
  fs: Object.freeze([1000, 200000]),        // Hz
  duration: Object.freeze([1e-4, 0.2]),     // s
  stepTo: Object.freeze([0, 20]),           // V
  adcVmax: Object.freeze([20, 20]),         // V
});

// The settings, in the file's order, and a default set (case 0, 200 kHz, one sample of delay, matched, 30 ms with a step at 2 ms, no quantizer)
export const SETTING_KEYS = Object.freeze(["fs", "delay", "prewarpHz", "method", "duration", "stepTime", "stepTo", "adcBits", "adcVmax", "dpwmBits", "refOnCode", "ditherM"]);
export const DEFAULT_SETTINGS = Object.freeze({ fs: 200e3, delay: 1, prewarpHz: null, method: "matched", duration: 0.03, stepTime: 0.002, stepTo: 9.5,
  adcBits: null, adcVmax: 20, dpwmBits: null, refOnCode: true, ditherM: 1 });

// The English text of each refusal (the page may word them with its own keys)
export const MESSAGES = Object.freeze({
  big: `the file is not text, or longer than ${MAX_FILE} characters`,
  json: "the file is not JSON",
  "wrong-module": "this is a file of module M1 (the simulator, the analyzer, the design page or the M1 envelope), not of M2: open it on the M1 pages",
  format: `this is not an M2 file (format ${FORMAT})`,
  version: `this M2 file has a version this page does not read (it reads version ${VERSION})`,
  module: `this file does not say module ${MODULE}`,
  case: `this M2 file is not for case 0 of table version ${TABLE_VERSION}, the only case M2 runs`,
  keys: "the file has fields an M2 file does not have",
  created: "the file's date is not a full UTC time (ISO 8601, ending in Z)",
  settings: "the file's settings are missing, of the wrong type or out of range",
  notes: `the notes are not text, or longer than ${MAX_NOTES} characters`,
  frequency: "the file's frequency results are missing or malformed",
  time: "the file's time results are missing or malformed",
});

const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = v => typeof v === "number" && Number.isFinite(v);
const orNull = v => v === null || finite(v);
const boolOrNull = v => v === null || typeof v === "boolean";
const isPow2 = m => Number.isInteger(m) && m >= 1 && (m & (m - 1)) === 0;
const bits = v => v === null || (Number.isInteger(v) && v >= 1 && v <= 24);
const sameKeys = (o, keys) => Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
const num = v => (finite(v) ? v : null);       // a summary keeps a number that is not finite as null (JSON would write null anyway)
const within = (v, [lo, hi]) => finite(v) && v >= lo && v <= hi;   // in LIMITS's [min, max], both included

// ---- the settings ----

// Whether settings are an M2 set: every key present and no other, each of its type and in its domain (m2-core.js checkRate and checkPrewarp, m2-sim.js
// simulateDigital's checks) and in the page's (LIMITS). What depends on the plant (the ADC's range against the reference, the reachable operating point,
// the window) is the computation's to refuse: compute() throws it.
export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m2-delivery: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!sameKeys(s, SETTING_KEYS)) return bad(`the settings are exactly ${SETTING_KEYS.join(", ")}`);
  if (!(within(s.fs, LIMITS.fs) && s.fs <= FS_MAX)) return bad(`fs is a rate from ${LIMITS.fs[0]} to ${Math.min(LIMITS.fs[1], FS_MAX)} Hz`);
  if (!DELAYS.includes(s.delay)) return bad("delay is 0, 1 or 2 samples");
  if (!(s.prewarpHz === null || (finite(s.prewarpHz) && s.prewarpHz > 0))) return bad("prewarpHz is null or a positive finite frequency (Hz)");
  if (!METHODS.includes(s.method)) return bad(`method is one of ${METHODS.join(", ")}`);
  if (!within(s.duration, LIMITS.duration)) return bad(`duration is a time from ${LIMITS.duration[0]} to ${LIMITS.duration[1]} s`);
  const n = Math.round(s.duration * s.fs);
  if (!(n >= 4 && n <= MAX_SAMPLES)) return bad(`the run has ${n} samples: from 4 to ${MAX_SAMPLES}`);
  if (!within(s.adcVmax, LIMITS.adcVmax)) {
    const [lo, hi] = LIMITS.adcVmax;
    return bad(`adcVmax (the ADC's full scale) is ${lo === hi ? `${lo} V` : `from ${lo} to ${hi} V`} in M2's MVP`);
  }
  if ((s.stepTime === null) !== (s.stepTo === null)) return bad("stepTime and stepTo are both null or both numbers");
  if (s.stepTime !== null && !(finite(s.stepTime) && s.stepTime >= 0)) return bad("stepTime is a finite time ≥ 0 (s)");
  if (s.stepTo !== null && !(within(s.stepTo, LIMITS.stepTo) && s.stepTo <= s.adcVmax)) {
    return bad(`stepTo is a voltage from ${LIMITS.stepTo[0]} to ${LIMITS.stepTo[1]} V, at most adcVmax`);
  }
  if (!bits(s.adcBits)) return bad("adcBits is null or an integer from 1 to 24");
  if (!bits(s.dpwmBits)) return bad("dpwmBits is null or an integer from 1 to 24");
  if (typeof s.refOnCode !== "boolean") return bad("refOnCode is true or false");
  if (!(isPow2(s.ditherM) && s.ditherM <= MAX_DITHER)) return bad(`ditherM is a power of two from 1 to ${MAX_DITHER}`);
  return { ok: true, settings: Object.fromEntries(SETTING_KEYS.map(k => [k, s[k]])), error: null };
}

// ---- the summaries (the same function writes the file and makes the recomputation's, so the two are compared field by field) ----

const FREQ_KEYS = ["stable", "rho", "fc", "pm", "gm", "gmFreq", "marginAmbiguous"];
// compareMethods's result (or a summary already: the function keeps its own output) → { prewarpHz (the f0 used: given, or the continuous crossover), methods }
export function summarizeFrequency(c) {
  if (!object(c) || !Array.isArray(c.methods)) throw new Error("m2-delivery: the frequency results have no methods");
  return {
    prewarpHz: num(c.prewarpHz),
    methods: c.methods.map(m => (m.ok
      ? { method: m.method, ok: true, stable: typeof m.stable === "boolean" ? m.stable : null, rho: num(m.rho), fc: num(m.fc), pm: num(m.pm), gm: num(m.gm),
        gmFreq: num(m.gmFreq), marginAmbiguous: m.marginAmbiguous === true }
      : { method: m.method, ok: false, error: String(m.error ?? "").slice(0, MAX_ERROR) })),
  };
}

const PETERCHEV_KEYS = ["rawCondition1", "effectiveCondition1", "rawCondition1G0", "effectiveCondition1G0", "zeroErrorBin"];
// simulateDigital's result (its diagnosis) or a summary already → { limitCycle, status, ppMv, codeSpan, peterchev (its booleans, or null without both quantizers) }
export function summarizeTime(sim) {
  const d = object(sim) && object(sim.diagnosis) ? sim.diagnosis : sim;
  if (!object(d) || typeof d.status !== "string") throw new Error("m2-delivery: the time results have no diagnosis");
  const p = object(d.peterchev) ? Object.fromEntries(PETERCHEV_KEYS.map(k => [k, typeof d.peterchev[k] === "boolean" ? d.peterchev[k] : null])) : null;
  return { limitCycle: typeof d.limitCycle === "boolean" ? d.limitCycle : null, status: d.status, ppMv: num(d.ppMv), codeSpan: num(d.codeSpan), peterchev: p };
}

// ---- the computation, on the table's plant (case 0) ----

// The two sides made from the settings alone: compareMethods at fs, delay and prewarpHz; the chosen method's { b, a } run by simulateDigital. Throws when the
// settings are not an M2 set, when the chosen method gives no controller at this rate (prewarp at or above fs/2), or what m2-sim refuses (the ADC's range...).
export function compute(settings) {
  const c = checkSettings(settings);
  if (!c.ok) throw new Error(c.error);
  const s = c.settings;
  const compare = compareMethods({ fs: s.fs, delay: s.delay, prewarpHz: s.prewarpHz ?? undefined });
  const m = compare.methods.find(x => x.method === s.method);
  if (!m || !m.ok) throw new Error(`m2-delivery: the method ${s.method} gives no controller at ${s.fs} Hz${m && m.error ? ": " + m.error : ""}`);
  const sim = simulateDigital({ b: m.b, a: m.a, fs: s.fs, delay: s.delay, duration: s.duration, stepTime: s.stepTime, stepTo: s.stepTo,
    adcBits: s.adcBits, adcVmax: s.adcVmax, dpwmBits: s.dpwmBits, refOnCode: s.refOnCode, ditherM: s.ditherM });
  return { frequency: summarizeFrequency(compare), time: summarizeTime(sim), raw: { compare, sim } };
}

// ---- the file ----

const validCase = (caseId, casesVersion) => Number.isInteger(caseId) && CASES.includes(caseId) && casesVersion === TABLE_VERSION;

// The name a saved file gets, the same in every language: "m2-case<N>-" (no leading zeros), the local date and the time to the minute, as m1-delivery.js
// names M1's ("m1-case0-…"), so that the two modules' files are told apart in a folder of downloads. A caseId that is not a whole number ≥ 0: "m2-<date>.json".
export const fileNameOf = (caseId, now = new Date()) => {
  const p = n => String(n).padStart(2, "0");
  const tag = Number.isInteger(caseId) && caseId >= 0 ? `case${caseId}-` : "";
  return `m2-${tag}${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
};

// The file's text. settings: an M2 set (missing keys are taken from DEFAULT_SETTINGS); frequency and time: the page's results (compareMethods's and
// simulateDigital's, or their summaries), else made here. The settings are always run (compute) before the file is written, so a set the page could not
// have run is refused; the text is read back with parse. Never throws: { ok: false, error } instead.
export function build({ caseId = 0, settings = {}, notes = "", frequency, time, now = new Date() } = {}) {
  const fail = error => ({ ok: false, text: null, fileName: null, data: null, error: String(error && error.message || error) });
  try {
    if (!validCase(caseId, TABLE_VERSION)) return fail(`m2-delivery: M2 runs case ${CASES.join(", ")} only, not ${caseId}`);
    if (typeof notes !== "string" || notes.length > MAX_NOTES) return fail(`m2-delivery: the notes are text of at most ${MAX_NOTES} characters`);
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) return fail("m2-delivery: now is not a date");
    const c = checkSettings(object(settings) ? { ...DEFAULT_SETTINGS, ...settings } : settings);
    if (!c.ok) return fail(c.error);
    const got = compute(c.settings);
    const data = { format: FORMAT, version: VERSION, module: MODULE, created: now.toISOString(), caseId, casesVersion: TABLE_VERSION, settings: c.settings, notes,
      frequency: frequency === undefined ? got.frequency : summarizeFrequency(frequency), time: time === undefined ? got.time : summarizeTime(time) };
    const text = JSON.stringify(data, null, 2) + "\n";
    const back = parse(text);
    if (!back.ok) return fail(`m2-delivery: the file would not be read back (${back.why}: ${back.error})`);
    return { ok: true, text, fileName: fileNameOf(caseId, now), data: back.data, error: null };
  } catch (e) { return fail(e); }
}

const TOP_KEYS = ["format", "version", "module", "created", "caseId", "casesVersion", "settings", "notes", "frequency", "time"];
const ISO_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;
function strictCreated(v) {
  const m = typeof v === "string" ? ISO_UTC.exec(v) : null;
  if (!m) return false;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]), d = new Date(t);
  return +m[1] >= 1000 && d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[4] < 24 && +m[5] < 60 && +m[6] < 60;
}

// a frequency summary as written by summarizeFrequency, the five methods in METHODS's order; else null
function cleanFrequency(f) {
  if (!object(f) || !sameKeys(f, ["prewarpHz", "methods"]) || !(f.prewarpHz === null || (finite(f.prewarpHz) && f.prewarpHz > 0))) return null;
  if (!Array.isArray(f.methods) || f.methods.length !== METHODS.length) return null;
  const methods = [];
  for (let i = 0; i < METHODS.length; i++) {
    const m = f.methods[i];
    if (!object(m) || m.method !== METHODS[i] || typeof m.ok !== "boolean") return null;
    if (m.ok) {
      if (!sameKeys(m, ["method", "ok", ...FREQ_KEYS]) || !boolOrNull(m.stable) || typeof m.marginAmbiguous !== "boolean"
        || !["rho", "fc", "pm", "gm", "gmFreq"].every(k => orNull(m[k]))) return null;
      methods.push({ method: m.method, ok: true, ...Object.fromEntries(FREQ_KEYS.map(k => [k, m[k]])) });
    } else {
      if (!sameKeys(m, ["method", "ok", "error"]) || typeof m.error !== "string" || m.error.length > MAX_ERROR) return null;
      methods.push({ method: m.method, ok: false, error: m.error });
    }
  }
  return { prewarpHz: f.prewarpHz, methods };
}

// a time summary as written by summarizeTime; else null
function cleanTime(t) {
  if (!object(t) || !sameKeys(t, ["limitCycle", "status", "ppMv", "codeSpan", "peterchev"])) return null;
  if (!boolOrNull(t.limitCycle) || !STATUSES.includes(t.status) || !(t.ppMv === null || (finite(t.ppMv) && t.ppMv >= 0))) return null;
  if (!(t.codeSpan === null || (Number.isInteger(t.codeSpan) && t.codeSpan >= 0))) return null;
  const conclusive = t.status === "limit-cycle" || t.status === "rest";
  if (conclusive ? t.limitCycle !== (t.status === "limit-cycle") : t.limitCycle !== null) return null;
  let p = null;
  if (t.peterchev !== null) {
    if (!object(t.peterchev) || !sameKeys(t.peterchev, PETERCHEV_KEYS) || !PETERCHEV_KEYS.every(k => boolOrNull(t.peterchev[k]))) return null;
    p = Object.fromEntries(PETERCHEV_KEYS.map(k => [k, t.peterchev[k]]));
  }
  return { limitCycle: t.limitCycle, status: t.status, ppMv: t.ppMv, codeSpan: t.codeSpan, peterchev: p };
}

// What a text is as an M2 file: { ok: true, data } (a clean copy, every field of its type and domain), or { ok: false, why, error } with why one of
// MESSAGES's keys. An M1 file (its envelope or a page's file, by its format, or any file saying module "M1") is "wrong-module", with module: "M1".
export function parse(text) {
  const no = (why, extra = {}) => ({ ok: false, why, error: MESSAGES[why], ...extra });
  if (typeof text !== "string") return no("big");
  if (text.length > MAX_FILE) {
    // too long for M2, but maybe an M1 file (M1's envelope may reach 200000 characters): say so, rather than "too big"
    if (text.length <= M1_MAX_FILE) {
      let other = null;
      try { other = JSON.parse(text); } catch (error) { /* not JSON: too big */ }
      if (object(other) && (isM1Format(other.format) || (other.format !== FORMAT && other.module === "M1"))) return no("wrong-module", { module: "M1" });
    }
    return no("big");
  }
  let data;
  try { data = JSON.parse(text); } catch (error) { return no("json"); }
  if (!object(data)) return no("format");
  // an M1 format, or another format with module "M1"; an M2 format saying module "M1" is an M2 file edited ("module" below)
  if (isM1Format(data.format) || (data.format !== FORMAT && data.module === "M1")) return no("wrong-module", { module: "M1" });
  if (data.format !== FORMAT) return no("format");
  if (data.version !== VERSION) return no("version");
  if (data.module !== MODULE) return no("module");
  if (!sameKeys(data, TOP_KEYS)) return no("keys");
  if (!validCase(data.caseId, data.casesVersion)) return no("case");
  if (!strictCreated(data.created)) return no("created");
  const s = checkSettings(data.settings);
  if (!s.ok) return no("settings", { detail: s.error });
  if (typeof data.notes !== "string" || data.notes.length > MAX_NOTES) return no("notes");
  const frequency = cleanFrequency(data.frequency);
  if (!frequency) return no("frequency");
  const time = cleanTime(data.time);
  if (!time) return no("time");
  return { ok: true, data: { format: FORMAT, version: VERSION, module: MODULE, created: data.created, caseId: data.caseId, casesVersion: data.casesVersion,
    settings: s.settings, notes: data.notes, frequency, time } };
}

// ---- the check ----

const near = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) <= TOLERANCE.relative * Math.max(Math.abs(a), Math.abs(b)) + TOLERANCE.absolute);

// The differences between two frequency summaries and two time summaries, as paths ("frequency.methods.tustin.pm", "time.limitCycle", ...)
export function compare(recorded, got) {
  const diffs = [];
  const f = recorded.frequency, g = got.frequency;
  if (!near(f.prewarpHz, g.prewarpHz)) diffs.push("frequency.prewarpHz");
  for (const method of METHODS) {
    const a = f.methods.find(m => m.method === method), b = g.methods.find(m => m.method === method), at = `frequency.methods.${method}`;
    if (!a || !b || a.ok !== b.ok) { diffs.push(`${at}.ok`); continue; }
    if (!a.ok) { if (a.error !== b.error) diffs.push(`${at}.error`); continue; }   // the method's refusal is a result too (prewarp at f0 ≥ fs/2)
    for (const k of ["rho", "fc", "pm", "gm", "gmFreq"]) if (!near(a[k], b[k])) diffs.push(`${at}.${k}`);
    for (const k of ["stable", "marginAmbiguous"]) if (a[k] !== b[k]) diffs.push(`${at}.${k}`);
  }
  const t = recorded.time, u = got.time;
  for (const k of ["limitCycle", "status", "codeSpan"]) if (t[k] !== u[k]) diffs.push(`time.${k}`);
  if (!near(t.ppMv, u.ppMv)) diffs.push("time.ppMv");
  if ((t.peterchev === null) !== (u.peterchev === null)) diffs.push("time.peterchev");
  else if (t.peterchev) for (const k of PETERCHEV_KEYS) if (t.peterchev[k] !== u.peterchev[k]) diffs.push(`time.peterchev.${k}`);
  return diffs;
}

// The whole check: the file's settings run again from nothing on the table's plant (compute), the results compared with the file's. parsed: parse's result
// or its data. { ok (the check ran), matches, diffs, recomputed: { frequency, time } | null, warnings, error }. A file that parse refuses, or whose settings
// cannot be run, does not match (diffs ["file"] or ["recompute"], with the error).
export function verify(parsed) {
  const data = object(parsed) && parsed.ok === true && object(parsed.data) ? parsed.data : parsed;
  const fail = (diff, error) => ({ ok: false, matches: false, diffs: [diff], recomputed: null, warnings: [], error: String(error && error.message || error) });
  // the data is read again through parse, so that a hand-made object is held to the file's rules too
  let clean;
  try { clean = parse(JSON.stringify(data)); } catch (e) { return fail("file", e); }
  if (!clean.ok) return fail("file", `${clean.why}: ${clean.error}`);
  const d = clean.data;
  let got;
  try { got = compute(d.settings); } catch (e) { return fail("recompute", e); }
  const recomputed = { frequency: got.frequency, time: got.time }, diffs = compare(d, recomputed);
  // what the teacher should read beside a match (case 0's loop always crosses 0 dB three times, so marginAmbiguous is not repeated here: the page shows it)
  const warnings = [];
  const chosen = recomputed.frequency.methods.find(m => m.method === d.settings.method);
  if (chosen && chosen.ok && chosen.stable === false) warnings.push(`the closed loop of ${chosen.method} is unstable (ρ = ${chosen.rho}): its margins are no slack`);
  if (recomputed.time.limitCycle === null) warnings.push(`the time diagnosis is inconclusive (${recomputed.time.status})`);
  return { ok: true, matches: diffs.length === 0, diffs, recomputed, warnings, error: null };
}
