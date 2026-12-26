// The delivery file with several runs, shared by the kits' modules (M5 to M8), with no page and no module in it: createDelivery() makes the functions of
// one module from its simulation and its measurement (tests/control_lab/test_kit_bench.py runs it in node over a module of its own). A module's file is
//   import * as sim from "./<m>-sim.js";  import * as measure from "./<m>-measure.js";
//   export const { build, parse, verifyItem, fileNameOf, LIMITS, MESSAGES } =
//     createDelivery({ format, module: sim.MODULE, plantVersion: sim.PLANT_VERSION, sim, measure, worksheet: [{ id, min, max }, ...] });
//
// The file, version 1 (every key present, no other accepted):
//   { format, version: 1, module, created (ISO 8601, UTC), caseId: 0, plantVersion, notes,
//     codes:     [source, ...]                                                          each text once; every one is used by a run
//     runs:      [{ label, prediction, conclusion, code (index in codes), knobs { name: value }, settings, summary (sim.summarize's) }]
//     f2:        [{ label, prediction, conclusion, freqs [f or { f, amp }], settings, summary (measure.summarize's: { points: [...] }) }]
//     worksheet: { id: number or null, ... }                                            the ids the module declares; the student's own values, never checked
//     transfer:  { decision, cites: [label, ...] } }                                    the labels of runs or F2 trials of this file
// At least one run or one F2 trial. Labels are unique in the whole file (runs and trials together), so a citation names one thing. A prediction is never
// blank. The file cannot say that it was written before the run: the page keeps that rule.
// A summary is flat: a module whose result has lists or objects (the probes' names, the outputs never written, the end of the run) writes them there as texts and
// numbers (kit-page.js, "io").
//
// The plant is the TABLE's, never the file's: the file names no plant parameter, only the plant's version, and verifyItem() makes one item again from zero.
// The numbers the file carries are only compared, never used. parse() runs nothing of the file: no Lua, no simulation, no measurement.
// Nothing here is a signature: anyone can write the file again. What it proves is that its code and settings, run again on the table's plant, give the summary
// it says; the texts and the worksheet are the student's word.
//
// What makes an item again may fail in two ways, told apart by the error. The file's: an error of the Lua is an Error with the property lua,
// "<sample>|<message>", and a setting measure() refuses (a record too long, say) is a plain Error whose message starts with this module's own name
// ("m5-measure: ..."), as its checkSettings's does. Any other error, another module's name included, is a mistake of the module: verifyItem lets it through, and
// the page never blames the file for it.
//
// The tolerance (m3-delivery.js's) is of the summaries only; a knob's value is compared exactly.
// Numbers to 1e-8 relative plus 1e-9 absolute, booleans, texts and nulls exactly. A count is a number here (a summary does
// not say which ones are), and one of up to 5e7 still has to be equal: a difference of 1 is beyond the tolerance. The noise goes through Math.log
// (core/rng.js), which may differ between browsers in the last digits: an item that took draws of it has the warning "noise". A sim or a measure may export
// drawsNoise(settings) → boolean, for settings that leave the noise out with its switch on (an ideal sensor); without it the switch, settings.noise, says it.
//
//   VERSION (1), MAX_BYTES (200000, UTF-8), TOLERANCE, knobsForHost({ name: value }) → { names, values }, reservedKnob(name), moduleOfFormat(format), bytesOf(text)
//   MAX_WHOLE (2^52), wholeBeyond(the engine's text of the declared knobs) → the name of the first whole knob with a number beyond it, or null
//   unusedSettings(UNUSED, settings) → the names of the settings that do nothing with these ones
//   repeatedKey(text) → the first name that some object of a JSON text has twice, or null
//   createDelivery({ format, module, plantVersion, sim, measure, worksheet }) → { build, parse, verifyItem, fileNameOf, LIMITS, MESSAGES }
//     fileNameOf(caseId, now)  → "m5-case0-2026-12-23-105503007.json" (local time through milliseconds), without the case for no valid one
//     build({ caseId, notes, runs, f2, worksheet, transfer, now }) → { ok: true, text, fileName, data, bytes } or a refusal (it throws only for a mistake of
//                                                                  the page or the module: a now that is no date, a summarize() that fails)
//       runs: [{ label, prediction, conclusion, code (the SOURCE, not an index), knobs, settings, result (the worker's reply) or summary (a file's) }]
//             with a summary the item is written as the file had it, and its knobs are not looked at: one that verifyItem refuses is preserved, not dropped nor corrected
//       f2:   [{ label, prediction, conclusion, freqs, settings, result (the worker's reply) or summary }]
//     parse(text)              → { ok: true, data (a clean copy), bytes } or a refusal
//     verifyItem(text | parse's result | its data, { kind: "run" | "f2", index }, { makeController }) → Promise<verdict>
//       { ok, matches, kind, index, label, diffs, recomputed (the item's summary made again), knobs (a run's: { name: value } it was made again
//         with, every one that the code declares; null for a trial or with no result), warnings, why, at, detail, lua, module, error } and, for a run made again of a
//         module with io, counts: { n (its samples), kStep (the step's sample, or null) }, which the page reads the step's readings by
//       ok false: the file is refused (why as parse's), there is no such item ("item") or it could not be made again ("recompute"; lua: "<sample>|<message>"
//       when it was the Lua). ok true, matches false: it was made again and differs; diffs has the paths ("runs.2.summary.final", "f2.0.summary.points.3.db").
//   A refusal: { ok: false, why (a key of MESSAGES), at (the path in the file, or null), detail, module (for "wrong-module"), error (the whole sentence) },
//     and for "big" from build also bytes and largest: { part, bytes, item, itemBytes, labels } (labels: the runs that use the code, or the item's own).
export const VERSION = 1;
export const MAX_BYTES = 200000;     // UTF-8 bytes of the file: lab-files.js's MAX_BYTES, the most the page's reader opens (a test holds the two together)
export const TOLERANCE = Object.freeze({ relative: 1e-8, absolute: 1e-9 });

const MAX_CODE = 20000;                    // lua-host.js MAX_SOURCE
const MAX_KNOBS = 8, MAX_KNOB_NAME = 24;   // core.lua's
const MAX_SUMMARY_KEYS = 64, MAX_SUMMARY_TEXT = 200;

const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = v => typeof v === "number" && Number.isFinite(v);
const sameKeys = (o, keys) => Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
const within = (v, [lo, hi]) => finite(v) && v >= lo && v <= hi;
const near = (a, b) => (finite(a) && finite(b) ? Math.abs(a - b) <= TOLERANCE.relative * Math.max(Math.abs(a), Math.abs(b)) + TOLERANCE.absolute : a === b);
const LONE = /[\ud800-\udfff]/u;                         // half of a surrogate pair: it has no UTF-8 form, so the text would not come back as it was
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;          // in a label or a knob's name (the knobs go to Lua in one text split by control characters)
const ID = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;               // the keys of a summary and of the worksheet: no "__proto__"

const encoder = new TextEncoder();
export const bytesOf = text => encoder.encode(text).length;
const encode = value => JSON.stringify(value, null, 2);

// ---- the other modules' files, refused by name: "pcl-control-lab-m<n>", and M1's formats of before the envelope (its pages' files) ----

const NUMBERED = /^pcl-control-lab-m([1-9]\d?)$/, FIRST = /^pcl-control-lab(?:-design|-analyzer)?(?:-delivery)?$/, NAME = /^M[1-9]\d?$/;
export function moduleOfFormat(format) {
  if (typeof format !== "string") return null;
  const m = NUMBERED.exec(format);
  return m ? "M" + m[1] : FIRST.test(format) ? "M1" : null;
}

// ---- the knobs: { name: value }, as the page keeps them; to the Lua host as two texts split by \u001f ----

export const knobsForHost = k => ({ names: Object.keys(k).join("\u001f"), values: Object.values(k).map(v => String(v)).join("\u001f") });

// The one name Lua's knob() takes and a file does not: in some readers it is not a key like the others
export const reservedKnob = name => name === "__proto__";

// The engine's text of the declared knobs (core.lua knobs_text), read: [name, { initial, min, max, whole, current }] of each one
const declaredKnobs = text => (text || "").split("\u001e").filter(Boolean).map(row => {
  const [name, initial, min, max, , , whole, current] = row.split("\u001f");
  return [name, { initial: Number(initial), min: Number(min), max: Number(max), whole: whole === "1", current: Number(current) }];
});

// The engine rounds a whole knob by floor(value + 0.5) (core.lua, the same for every module), which is exact up to 2^52 in size: 2^52 + 1 becomes 2^52 + 2, and may leave
// its range. So a whole knob has its initial value, its minimum and its maximum up to there; the page refuses the declaration, and the check the item, by this one limit
export const MAX_WHOLE = 2 ** 52;
export const wholeBeyond = declaredText => declaredKnobs(declaredText).find(([, k]) => k.whole && [k.initial, k.min, k.max].some(v => Math.abs(v) > MAX_WHOLE))?.[0] ?? null;

// The settings that do nothing with the others as they are, by the module's UNUSED: { value of a choice (a stage): [settings] }. The page takes them out of the form and gives
// each its default (kit-page.js, "io"), and here a file with any other value in one is refused ("unused"). A module with no UNUSED has none.
// The value is a text. The name of an object's key is always one, so a choice of numbers would never be found here, and as a text its 1 could be the 1 of any other setting:
// createDelivery refuses the module whose UNUSED goes by a number, true, false or null
export const unusedSettings = (UNUSED, settings) => Object.entries(UNUSED ?? {}).flatMap(([value, names]) => (Object.values(settings).includes(value) ? names : []));

// The knobs of the file against the ones the code declares: each one declared, in its range and at the value it ran
// with; and each one declared that is left out ran at its initial value, which is what it will have when it is made again. Equal to the last bit: the host writes
// them with 17 digits, and the code may tell apart two numbers that the tolerance of the results would not
function knobDiffs(given, declaredText, at) {
  const declared = new Map(declaredKnobs(declaredText));
  const wrong = Object.entries(given).filter(([name, value]) => {
    const d = declared.get(name);
    return !d || !within(value, [d.min, d.max]) || value !== d.current;
  });
  const left = [...declared].filter(([name, d]) => !Object.hasOwn(given, name) && d.initial !== d.current);
  return [...wrong, ...left].map(([name]) => `${at}.${name}`);
}

// ---- a name twice in one object: JSON.parse keeps the last one and says nothing, and another reader may keep the first ----

// One pass over a text JSON.parse has accepted, with a stack of its own: a file nested as deep as it can be costs what a flat one does. A name is compared as
// it reads, whatever escapes it is written with.
export function repeatedKey(json) {
  const open = [];                                 // for each object or list still open: the names it has had, or null for a list
  let name = false;                                // whether the next text is a name
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (c === '"') {
      const from = i;
      let escaped = false;
      for (i++; json[i] !== '"'; i++) if (json[i] === "\\") { escaped = true; i++; }
      if (!name) continue;
      const key = escaped ? JSON.parse(json.slice(from, i + 1)) : json.slice(from + 1, i), names = open.at(-1);
      if (names.has(key)) return key;
      names.add(key);
      name = false;
    } else if (c === "{") { open.push(new Set()); name = true; }
    else if (c === "[") { open.push(null); name = false; }
    else if (c === "}" || c === "]") { open.pop(); name = false; }
    else if (c === ",") name = open.at(-1) !== null;
  }
  return null;
}

// ---- whose an error is (see above) ----

const luaOf = e => (e instanceof Error && typeof e.lua === "string" && /^\d+\|./.test(e.lua) ? e.lua : null);   // kit-worker.js's rule
const refusedInput = (e, own) => e instanceof Error && e.name === "Error" && e.message.startsWith(own) && e.message.length > own.length;   // own: createDelivery's OWN

// ---- the comparison of two summaries, by path ----

function compareFlat(a, b, at) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter(k => !Object.hasOwn(a, k) || !Object.hasOwn(b, k) || !near(a[k], b[k])).map(k => `${at}.${k}`);
}
function compareF2(a, b, at) {
  const { points: pa, ...ra } = a, { points: pb, ...rb } = b;
  if (pa.length !== pb.length) return [...compareFlat(ra, rb, at), `${at}.points`];
  return [...compareFlat(ra, rb, at), ...pa.flatMap((p, i) => compareFlat(p, pb[i], `${at}.points.${i}`))];
}

const ISO_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;
function strictCreated(v) {
  const m = typeof v === "string" ? ISO_UTC.exec(v) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return +m[1] >= 1000 && d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[4] < 24 && +m[5] < 60 && +m[6] < 60;
}

class Refusal extends Error {
  constructor(why, at = null, detail = null, extra = {}) { super(why); Object.assign(this, { why, at, detail, extra }); }
}
const refuse = (...args) => { throw new Refusal(...args); };

const TOP_KEYS = ["format", "version", "module", "created", "caseId", "plantVersion", "notes", "codes", "runs", "f2", "worksheet", "transfer"];
const RUN_KEYS = ["label", "prediction", "conclusion", "code", "knobs", "settings", "summary"];
const F2_KEYS = ["label", "prediction", "conclusion", "freqs", "settings", "summary"];

export function createDelivery({ format, module, plantVersion, sim, measure, worksheet = [] }) {
  // the module's own mistakes, found when its file is loaded
  if (typeof format !== "string" || !format || !NAME.test(module) || !Number.isInteger(plantVersion)) throw new Error("kit-delivery: format, module (\"M<n>\") and plantVersion are the module's");
  for (const [name, o, fns] of [["sim", sim, ["checkSettings", "run", "summarize"]], ["measure", measure, ["checkSettings", "measure", "summarize"]]]) {
    for (const fn of fns) if (typeof o?.[fn] !== "function") throw new Error(`kit-delivery: ${name} has no ${fn}()`);
  }
  for (const [name, o] of [["sim", sim], ["measure", measure]]) {
    if (!Object.values(o.UNUSED ?? {}).flat().every(k => object(o.DEFAULT_SETTINGS) && Object.hasOwn(o.DEFAULT_SETTINGS, k))) throw new Error(`kit-delivery: ${name}.UNUSED has a name that is no setting of DEFAULT_SETTINGS`);
    const notText = Object.keys(o.UNUSED ?? {}).find(v => !Number.isNaN(Number(v)) || ["true", "false", "null"].includes(v));
    if (notText !== undefined) throw new Error(`kit-delivery: ${name}.UNUSED goes by ${JSON.stringify(notText)}, and the choice it goes by has texts for its values ("bench"), not numbers, true, false or null`);
  }
  for (const [name, o] of [["sim", sim], ["measure", measure]]) if (o.drawsNoise !== undefined && typeof o.drawsNoise !== "function") throw new Error(`kit-delivery: ${name}.drawsNoise is a function of the settings`);
  if (!(finite(sim.FS) && sim.FS > 0) || !(Number.isInteger(measure.MAX_POINTS) && measure.MAX_POINTS > 0)) throw new Error("kit-delivery: sim.FS and measure.MAX_POINTS are numbers");
  if (!Array.isArray(worksheet) || !worksheet.every(w => object(w) && ID.test(w.id) && finite(w.min) && finite(w.max) && w.min < w.max)
    || new Set(worksheet.map(w => w.id)).size !== worksheet.length) throw new Error("kit-delivery: the worksheet is [{ id, min, max }], with no id twice");
  // how the refusals of this measurement start ("m5-measure: "), as its own checkSettings says it: another module's name is no refusal of this one
  const OWN = /^[a-z0-9]+-measure: (?=.)/.exec(measure.checkSettings(null).error)?.[0];
  if (!OWN) throw new Error("kit-delivery: the refusals of measure start with its name, \"<m>-measure: \"");
  const FIELDS = new Map(worksheet.map(w => [w.id, Object.freeze([w.min, w.max])]));

  // Lengths in characters as the page's fields count them (UTF-16 units); bytes: the whole file's, UTF-8
  const LIMITS = Object.freeze({ bytes: MAX_BYTES, runs: 12, f2: 4, points: measure.MAX_POINTS, label: 40, prediction: 2000, conclusion: 2000, decision: 4000, notes: 8000,
    code: MAX_CODE, knobs: MAX_KNOBS, worksheet: Object.freeze(Object.fromEntries(FIELDS)) });

  const MESSAGES = Object.freeze({
    big: `the file has more than ${MAX_BYTES} bytes`,
    json: "the file is not JSON",
    twice: "the file has the same field twice in one place, so two readers may not read the same thing in it",
    "wrong-module": `this is a file of another module, not of ${module}: open it on that module's page`,
    format: `this is not an ${module} file (format ${format})`,
    version: `this ${module} file has a version this page does not read (it reads version ${VERSION})`,
    module: `this file does not say module ${module}`,
    keys: `the file has fields an ${module} file does not have, or lacks some`,
    case: "this file is not for case 0, the only one of this page",
    plant: `this file was made with another version of the plant (this page has version ${plantVersion}): its results cannot be compared`,
    created: "the file's date is not a full UTC time (ISO 8601, ending in Z)",
    empty: "the file has neither a run nor an F2 trial",
    count: "the list is missing or too long",
    text: "the text is missing, too long or has a broken character",
    label: `a label is one line of 1 to ${LIMITS.label} characters, without spaces at the ends`,
    repeated: "two items have the same label",
    prediction: "the prediction is blank: it is written before the run",
    code: "the code is missing, empty, repeated or used by no run",
    knobs: "the knobs are not the code's, or out of their range",
    whole: `a whole-number knob has its initial value, its minimum and its maximum up to ${MAX_WHOLE} in size`,
    settings: "the settings are missing, of the wrong type or out of range",
    unused: "a setting that does nothing in the stage of the item is not at its default, and the page never writes such a file",
    freqs: "a frequency or its amplitude is missing or out of range",
    summary: "the results are missing or malformed",
    worksheet: "a value of the worksheet is not a number in its range",
    cites: "the transfer cites a label the file does not have, or the same one twice",
    item: "the file has no such run or F2 trial",
    recompute: "the item could not be made again",
    noise: "the item ran with the noise on: its draws go through Math.log, which may differ between browsers in the last digits",
  });

  const refusal = ({ why, at, detail, extra = {} }) => {
    const head = why === "wrong-module" ? MESSAGES[why].replace("another module", `module ${extra.module}`) : MESSAGES[why];
    return { ok: false, why, at, detail, module: null, ...extra, error: head + (at ? ` (${at})` : "") + (detail ? `: ${detail}` : "") };
  };

  // ---- the reading of the data, strict: a clean copy with the file's keys and no other, or a Refusal ----

  function text(v, max, at) {
    if (typeof v !== "string") refuse("text", at, "not a text");
    if (v.length > max) refuse("text", at, `${v.length} characters, at most ${max}`);
    if (LONE.test(v)) refuse("text", at, "half of a surrogate pair");
    return v;
  }
  function list(v, [min, max], at) {
    if (!Array.isArray(v) || v.length < min || v.length > max) refuse("count", at, `from ${min} to ${max}`);
    return v;
  }
  function keys(o, names, at) {
    if (!object(o) || !sameKeys(o, names)) refuse("keys", at, `exactly ${names.join(", ")}`);
  }
  // a summary's object: numbers, booleans, texts and nulls under plain names
  function flat(o, at) {
    if (!object(o)) refuse("summary", at);
    const entries = Object.entries(o);
    if (entries.length < 1 || entries.length > MAX_SUMMARY_KEYS) refuse("summary", at, `from 1 to ${MAX_SUMMARY_KEYS} fields`);
    for (const [k, v] of entries) {
      if (!ID.test(k)) refuse("summary", at, "a field's name");
      if (!(v === null || typeof v === "boolean" || finite(v) || (typeof v === "string" && v.length <= MAX_SUMMARY_TEXT && !LONE.test(v)))) refuse("summary", `${at}.${k}`);
    }
    return Object.fromEntries(entries);
  }
  function settingsOf(mod, s, at) {
    const c = mod.checkSettings(s);
    if (!c.ok) refuse("settings", at, c.error);
    const idle = unusedSettings(mod.UNUSED, c.settings).find(k => c.settings[k] !== mod.DEFAULT_SETTINGS[k]);
    if (idle !== undefined) refuse("unused", `${at}.${idle}`, `it is ${JSON.stringify(c.settings[idle])}, and the default is ${JSON.stringify(mod.DEFAULT_SETTINGS[idle])}`);
    return c.settings;
  }
  function knobsOf(k, at) {
    if (!object(k)) refuse("knobs", at);
    const entries = Object.entries(k);
    if (entries.length > MAX_KNOBS) refuse("knobs", at, `at most ${MAX_KNOBS}`);
    for (const [name, v] of entries) {
      if (!name || reservedKnob(name) || [...name].length > MAX_KNOB_NAME || CONTROL.test(name) || LONE.test(name)) refuse("knobs", at, "a knob's name");
      if (!finite(v)) refuse("knobs", `${at}.${name}`, "not a number");
    }
    return Object.fromEntries(entries);
  }
  function wholeOf(declaredText, at) {
    const name = wholeBeyond(declaredText);
    if (name !== null) refuse("whole", `${at}.${name}`);
  }
  function words(o, at) {
    const label = text(o.label, LIMITS.label, `${at}.label`);
    if (!label || CONTROL.test(label) || label !== tidy(label)) refuse("label", `${at}.label`);
    const prediction = text(o.prediction, LIMITS.prediction, `${at}.prediction`);
    if (!prediction.trim()) refuse("prediction", `${at}.prediction`);
    return { label, prediction, conclusion: text(o.conclusion, LIMITS.conclusion, `${at}.conclusion`) };
  }
  function runOf(r, at, codes) {
    keys(r, RUN_KEYS, at);
    const w = words(r, at);
    if (!(Number.isInteger(r.code) && r.code >= 0 && r.code < codes.length)) refuse("code", `${at}.code`);
    return { ...w, code: r.code, knobs: knobsOf(r.knobs, `${at}.knobs`), settings: settingsOf(sim, r.settings, `${at}.settings`), summary: flat(r.summary, `${at}.summary`) };
  }
  function f2Of(a, at) {
    keys(a, F2_KEYS, at);
    const w = words(a, at), settings = settingsOf(measure, a.settings, `${at}.settings`);
    const freqs = list(a.freqs, [1, measure.MAX_POINTS], `${at}.freqs`).map((x, i) => {
      const own = object(x), f = own ? x.f : x, where = `${at}.freqs.${i}`;
      if ((own && !sameKeys(x, ["f", "amp"])) || !finite(f) || !(f > 0 && f < sim.FS / 2)) refuse("freqs", where, `a frequency is in (0, ${sim.FS / 2}) Hz, alone or as { f, amp }`);
      if (!own) return f;
      const c = finite(x.amp) ? measure.checkSettings({ ...settings, amp: x.amp }) : { ok: false, error: "amp is not a number" };   // the module's own range
      if (!c.ok) refuse("freqs", where, c.error);
      return { f, amp: x.amp };
    });
    return { ...w, freqs, settings, summary: f2Summary(a.summary, freqs.length, `${at}.summary`) };
  }
  function f2Summary(s, n, at) {
    if (!object(s) || !Array.isArray(s.points) || s.points.length !== n) refuse("summary", `${at}.points`, "one point for each frequency");
    const { points, ...rest } = s;
    return { ...(Object.keys(rest).length ? flat(rest, at) : {}), points: points.map((p, i) => flat(p, `${at}.points.${i}`)) };
  }

  function otherModule(d) {
    if (d.format === format) return null;
    const named = moduleOfFormat(d.format) ?? (typeof d.module === "string" && NAME.test(d.module) ? d.module : null);
    return named === module ? null : named;
  }

  function inspect(d) {
    if (!object(d)) refuse("format");
    const other = otherModule(d);
    if (other) refuse("wrong-module", null, null, { module: other });
    if (d.format !== format) refuse("format");
    if (d.version !== VERSION) refuse("version");
    if (d.module !== module) refuse("module");
    if (!sameKeys(d, TOP_KEYS)) refuse("keys");
    if (d.caseId !== 0) refuse("case");
    if (d.plantVersion !== plantVersion) refuse("plant");
    if (!strictCreated(d.created)) refuse("created");
    const notes = text(d.notes, LIMITS.notes, "notes");
    list(d.runs, [0, LIMITS.runs], "runs");
    list(d.f2, [0, LIMITS.f2], "f2");
    if (d.runs.length + d.f2.length === 0) refuse("empty");
    const codes = list(d.codes, [0, d.runs.length], "codes").map((c, i) => {
      if (!text(c, LIMITS.code, `codes.${i}`)) refuse("code", `codes.${i}`, "empty");
      return c;
    });
    if (new Set(codes).size !== codes.length) refuse("code", "codes", "the same text twice");
    const runs = d.runs.map((r, i) => runOf(r, `runs.${i}`, codes));
    const unused = codes.findIndex((c, i) => !runs.some(r => r.code === i));
    if (unused >= 0) refuse("code", `codes.${unused}`, "used by no run");
    const f2 = d.f2.map((a, i) => f2Of(a, `f2.${i}`));
    const labels = new Map();
    for (const [at, label] of [...runs.map((r, i) => [`runs.${i}.label`, r.label]), ...f2.map((a, i) => [`f2.${i}.label`, a.label])]) {
      if (labels.has(label)) refuse("repeated", at, label);
      labels.set(label, at);
    }
    keys(d.worksheet, [...FIELDS.keys()], "worksheet");
    const sheet = Object.fromEntries([...FIELDS].map(([id, range]) => {
      const v = d.worksheet[id];
      if (v !== null && !within(v, range)) refuse("worksheet", `worksheet.${id}`, `from ${range[0]} to ${range[1]}, or null`);
      return [id, v];
    }));
    keys(d.transfer, ["decision", "cites"], "transfer");
    const decision = text(d.transfer.decision, LIMITS.decision, "transfer.decision");
    const cites = list(d.transfer.cites, [0, labels.size], "transfer.cites").map((c, i) => {
      if (typeof c !== "string" || !labels.has(c) || d.transfer.cites.indexOf(c) !== i) refuse("cites", `transfer.cites.${i}`);
      return c;
    });
    return { format, version: VERSION, module, created: d.created, caseId: 0, plantVersion, notes, codes, runs, f2, worksheet: sheet, transfer: { decision, cites } };
  }

  const caught = fn => { try { return fn(); } catch (e) { if (e instanceof Refusal) return refusal(e); throw e; } };

  function parse(source) {
    return caught(() => {
      if (typeof source !== "string") refuse("json", null, "not a text");
      if (source.length > MAX_BYTES) refuse("big");   // at least one byte each: no need to encode it
      const bytes = bytesOf(source);
      if (bytes > MAX_BYTES) refuse("big", null, `${bytes} bytes`);
      const json = source.replace(/^\ufeff/, "");      // an editor may have put a byte order mark
      let d;
      try { d = JSON.parse(json); } catch (e) { refuse("json"); }   // a nesting too deep for the browser fails here
      const twice = repeatedKey(json);
      if (twice !== null) refuse("twice", null, JSON.stringify(twice.slice(0, 40)));
      return { ok: true, data: inspect(d), bytes };
    });
  }

  // ---- the writing ----

  const tidy = label => label.trim().normalize("NFC");   // two labels that look the same are the same
  const clean = v => (typeof v === "string" ? tidy(v) : v);
  const each = (v, fn) => (Array.isArray(v) ? v.map((x, i) => (object(x) ? fn(x, i) : x)) : v);

  const fileNameOf = (caseId, now = new Date()) => {
    const p = n => String(n).padStart(2, "0");
    const tag = Number.isInteger(caseId) && caseId >= 0 ? `case${caseId}-` : "";
    const time = p(now.getHours()) + p(now.getMinutes()) + p(now.getSeconds()) + String(now.getMilliseconds()).padStart(3, "0");
    return `${module.toLowerCase()}-${tag}${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${time}.json`;
  };

  // The item's summary: made here from the result, or the one a file already had. The worker's reply calls the record samples; a module calls it packed.
  const summaryOf = (mod, x) => (x.summary !== undefined || !object(x.result) ? x.summary ?? null
    : mod.summarize(x.result.packed === undefined && x.result.samples ? { ...x.result, packed: x.result.samples } : x.result));

  // What takes the most of a file that is too big, for the student to know what to cut
  function largest(d) {
    const size = (key, value) => bytesOf(encode({ [key]: value }));
    const top = pairs => pairs.reduce((a, b) => (b[1] > a[1] ? b : a));
    const [part, bytes] = top(["codes", "runs", "f2", "notes", "transfer", "worksheet"].map(k => [k, size(k, d[k])]));
    if (!Array.isArray(d[part])) return { part, bytes, item: null, itemBytes: null, labels: [] };
    const [i, itemBytes] = top(d[part].map((x, j) => [j, size("x", [x])]));
    return { part, bytes, item: `${part}.${i}`, itemBytes, labels: part === "codes" ? d.runs.filter(r => r.code === i).map(r => r.label) : [d[part][i].label] };
  }

  function build({ caseId = 0, notes = "", runs = [], f2 = [], worksheet: sheet = {}, transfer = {}, now = new Date() } = {}) {
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new Error("kit-delivery: now is not a date");
    return caught(() => {
      const codes = [];
      const indexOf = source => {
        if (typeof source !== "string") return null;
        if (!codes.includes(source)) codes.push(source);
        return codes.indexOf(source);
      };
      const data = { format, version: VERSION, module, created: now.toISOString(), caseId, plantVersion, notes, codes,
        runs: each(runs, (r, i) => {
          if (typeof r.result?.knobs === "string" && object(r.knobs ?? {})) {
            wholeOf(r.result.knobs, `runs.${i}.knobs`);
            const wrong = knobDiffs(r.knobs ?? {}, r.result.knobs, `runs.${i}.knobs`);
            if (wrong.length) refuse("knobs", wrong[0], "not declared by the code, out of its range or not the value of the run");
          }
          return { label: clean(r.label), prediction: r.prediction, conclusion: r.conclusion ?? "", code: indexOf(r.code), knobs: r.knobs ?? {}, settings: r.settings, summary: summaryOf(sim, r) };
        }),
        f2: each(f2, a => ({ label: clean(a.label), prediction: a.prediction, conclusion: a.conclusion ?? "", freqs: a.freqs, settings: a.settings, summary: summaryOf(measure, a) })),
        worksheet: object(sheet) ? { ...Object.fromEntries([...FIELDS.keys()].map(id => [id, null])), ...sheet } : sheet,
        transfer: object(transfer) ? { decision: transfer.decision ?? "", cites: Array.isArray(transfer.cites) ? transfer.cites.map(clean) : transfer.cites ?? [] } : transfer };
      const checked = inspect(data);   // before the text: JSON would turn a NaN into a null, which may mean something else in a setting
      const out = encode(checked) + "\n", bytes = bytesOf(out);
      if (bytes > MAX_BYTES) {
        const most = largest(checked), of = most.labels.length ? ` (${most.labels.join(", ")})` : "";
        refuse("big", null, `${bytes} bytes; ${most.part} takes the most, ${most.bytes} bytes${most.item ? `, and in it ${most.item}${of}, ${most.itemBytes} bytes` : ""}`, { bytes, largest: most });
      }
      const back = parse(out);
      if (!back.ok) throw new Error(`kit-delivery: the file would not be read back: ${back.error}`);
      return { ok: true, text: out, fileName: fileNameOf(caseId, now), data: back.data, bytes };
    });
  }

  // ---- the check, one item at a time ----

  // Throws only for what is the page's failure (no Lua engine, a module that breaks the contract); what the file causes is in the verdict.
  async function verifyItem(source, { kind, index } = {}, { makeController } = {}) {
    const base = { ok: false, matches: false, kind, index, label: null, diffs: [], recomputed: null, knobs: null, warnings: [], why: null, at: null, detail: null, lua: null, module: null, error: null };
    const no = (why, at, detail, more = {}) => ({ ...base, ...refusal({ why, at, detail }), ...more });
    const parsed = typeof source === "string" ? parse(source) : object(source) && source.ok === false && source.why ? source
      : caught(() => ({ ok: true, data: inspect(object(source) && source.ok === true ? source.data : source) }));
    if (!parsed.ok) return { ...base, ...parsed };
    const items = kind === "run" ? parsed.data.runs : kind === "f2" ? parsed.data.f2 : null;
    if (!items || !(Number.isInteger(index) && index >= 0 && index < items.length)) return no("item", null, null);
    const item = items[index], at = `${kind === "run" ? "runs" : "f2"}.${index}`;
    const draws = (kind === "run" ? sim : measure).drawsNoise ?? (s => s.noise === true);
    const known = { label: item.label, warnings: draws(item.settings) ? ["noise"] : [] };
    let recomputed, diffs, knobs = null, counts = {};
    if (kind === "run") {
      if (typeof makeController !== "function") throw new Error("kit-delivery: a run is made again with makeController (lua-controller.js)");
      const checked = async (...args) => { const made = await makeController(...args); wholeOf(made.knobs, `${at}.knobs`); return made; };   // before the run
      let result;
      try {
        result = await sim.run({ makeController: checked, src: parsed.data.codes[item.code], settings: item.settings, knobs: knobsForHost(item.knobs) });
      } catch (e) {
        if (e instanceof Refusal) return no(e.why, e.at, e.detail, known);
        const lua = luaOf(e);
        if (lua === null) throw e;
        return no("recompute", at, lua, { ...known, lua });
      }
      recomputed = own(() => flat(sim.summarize(result), `${at}.summary`));
      knobs = Object.fromEntries(declaredKnobs(result.knobs).map(([name, d]) => [name, d.current]));
      if (sim.io) counts = { counts: { n: result.n, kStep: result.kStep } };
      diffs = [...knobDiffs(item.knobs, result.knobs, `${at}.knobs`), ...compareFlat(item.summary, recomputed, `${at}.summary`)];
    } else {
      let result;
      try { result = measure.measure({ freqs: item.freqs, settings: item.settings, half: true }); }
      catch (e) {
        if (!refusedInput(e, OWN)) throw e;
        return no("recompute", at, e.message, known);
      }
      recomputed = own(() => f2Summary(measure.summarize(result), item.freqs.length, `${at}.summary`));
      diffs = compareF2(item.summary, recomputed, `${at}.summary`);
    }
    return { ...base, ...known, ok: true, matches: diffs.length === 0, diffs, recomputed, knobs, ...counts };
  }
  // a summary made here that is not one is the module's mistake, not the file's
  const own = fn => { try { return fn(); } catch (e) { throw e instanceof Refusal ? new Error(`kit-delivery: ${refusal(e).error}`) : e; } };

  return Object.freeze({ build, parse, verifyItem, fileNameOf, LIMITS, MESSAGES });
}
