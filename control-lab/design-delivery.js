// The design page's part of the M1 delivery file, with no page in it (tests/control_lab/test_m1_design.py runs it in node): the plant (its source, its
// parameters, the modulator), the controller as the student wrote it (the form's values, the ZPK's texts or the expression's text, as written, for the entry
// that is on), the discretization method, and the margins as computed. A teacher opens the file; the page reads the entry again, computes the
// design again (design-core.js analyzeDesign) and compares the margins with the file's: check(). controllerFrom() is what the page uses to read its own fields
// too, so a file and the fields are read by one code.
// The tolerance. In one engine the design is bit for bit the file's. The computation is well conditioned: perturbing every Math function by one ulp moved the
// margins by 1.4e-11 at most, and a relative change of 1e-12 of the plant moved the crossover, the margins and the rho by 6e-13 to 1.7e-12 (measured in the review
// of 2026-12-07), so another engine, whose Math.sin, cos, exp and log differ by an ulp, moves them by that much. The margins are compared to 1e-8 relative, a
// thousand times above that and four orders under the last digit the page shows, so an edited margin is seen; near a margin of zero the absolute 1e-9 takes over.
// The stability, the number of crossings and whether each view has a crossover are compared exactly, and they could flip where the loop only touches 0 dB (a
// tangent crossing) or the spectral radius is about 1; then the check says a difference where another engine would not, and the teacher reads the margins.
// f0 (the prewarping frequency) is null: the page has no field for it, so a file that has one is refused rather than checked with a number the page
// could not show.
// The case (m1-case.js). Version 2 carries { caseId, casesVersion }, the case of the M1 table the design was made for; version 1 (before the table) has none and is case 0.
// The check redoes the design on the TABLE's plant of the case, never on numbers the file declares for it: a design of source "lab" on the case's plant at the operating
// point its numbers name (and the file's numbers that are not the case's plant are a difference, "plant": a classmate's file with only its case number changed is
// caught), a design of source "fit" on the fit with the case's period and duty, and only the sandbox (source "params", no case's plant) on its own numbers. Beside the
// file's margins, the check gives the verdict of the design on the case's sampled plant from the table (tableCheck) and the rubric on it (RUBRIC): for a design on the
// fit, whose own verdict has no closed-loop poles (stability not known), that is where its stability is told.
import * as D from "./design-core.js";
import { quantity, ambiguousComma, rootsList, constants } from "./design-input.js";
import { LAB_VERSION } from "./delivery.js";
import { MODULATORS } from "./design-plant.js";
import { fitPlant, validFit, fitOf, INPUTS } from "./design-fit.js";
import { CASES_VERSION, caseParams } from "./cases.js";
import { FILE_VERSION, LEGACY_FILE_VERSION, fileIdentity, validIdentity, tablePlant } from "./m1-case.js";

export const FORMAT = "pcl-control-lab-design-delivery";
export const VERSION = FILE_VERSION;
export const LEGACY_VERSION = LEGACY_FILE_VERSION;
// The rubric of M1 (notes/lab-controle/casos-m1-2026-12-07/cases9.json, "rubric"): "stable, fc 8000 ± 100 Hz, PM >= 35 deg, GM >= 8 dB (page verdict on the exact
// sampled plant)". A gain margin that is null (no phase crossing of -180°: no finite gain margin) meets it.
export const RUBRIC = Object.freeze({ fc: 8000, fcTolerance: 100, pm: 35, gm: 8 });
export const MAX_FILE = 30000;
export const TOLERANCE = { relative: 1e-8, absolute: 1e-9 };
export const PLANT_KEYS = ["vin", "vout", "load", "L", "rl", "ron", "C", "esr", "fsw", "dt"];
export const ENTRIES = ["forms", "zpk", "expr"];
export const FORMS = { "2p2z": ["fz1", "fz2", "fp", "k"], pi: ["kp", "ki"], pid: ["kp", "ki", "kd", "tf"] };
export const METHODS = ["matched", "tustin", "backward", "forward"];
const GAIN_FORMS = ["normalized", "monic"];
const MAX_TEXT = 2000;

// The labels of the form's fields (their i18n keys) and the id of their input on the page, for the page to word an error and mark the field
const LABEL = { fz1: "ds.c.fz1", fz2: "ds.c.fz2", fp: "ds.c.fp", k: "ds.c.k", kp: "ds.c.kp", ki: "ds.c.ki", kd: "ds.c.kd", tf: "ds.c.tf" };
export const fieldId = (form, key) => (form === "pi" ? "c-pi-" + key : "c-" + key);
const POSITIVE = new Set(["fz1", "fz2", "fp", "tf"]);

// An error of the entry: key (the i18n key), labelKey or token (its argument) and field (the id of the input on the page)
export class EntryError extends Error {
  constructor(key, { labelKey = null, token } = {}, field = null) { super(key); this.key = key; this.labelKey = labelKey; this.token = token; this.field = field; }
}

// The controller of an entry, { entry, forms: { form, values }, zpk: { zeros, poles, gain, gainForm }, expr: { text, consts } } (texts, as the fields hold them), at
// the sampling period T. Throws EntryError, or design-core's ExprError for a typed expression (the page words it with the caret).
export function controllerFrom(e, T) {
  const number = (text, key, field, labelKey = LABEL[key]) => {
    if (ambiguousComma(text)) throw new EntryError("ds.err.comma", { labelKey }, field);
    const v = quantity(text);
    if (!Number.isFinite(v)) throw new EntryError("ds.c.err.field", { labelKey }, field);
    if (POSITIVE.has(key) && !(v > 0)) throw new EntryError("ds.c.err.positive", { labelKey }, field);
    return v;
  };
  if (e.entry === "forms") {
    const f = e.forms, v = {};
    for (const key of FORMS[f.form]) v[key] = number(f.values[key], key, fieldId(f.form, key));
    return D.formController(f.form, v, T);
  }
  if (e.entry === "zpk") {
    const lists = [];
    for (const [key, field] of [["zeros", "z-zeros"], ["poles", "z-poles"]]) {
      const r = rootsList(e.zpk[key]);
      if (r.error) throw new EntryError("ds.z.err." + r.error.key, { token: r.error.token }, field);
      lists.push(r.list);
    }
    return D.zpkController({ zeros: lists[0], poles: lists[1], gain: number(e.zpk.gain, "gain", "z-gain", "ds.z.gain"), gainForm: e.zpk.gainForm });
  }
  const cs = constants(e.expr.consts);
  if (cs.error) throw new EntryError("ds.e.err." + ({ name: "cname", number: "cnumber", comma: "ccomma" }[cs.error.key] ?? cs.error.key), { token: cs.error.token }, "e-consts");
  return D.exprController(e.expr.text, cs.vars);
}

// The margins of an analysis as the file keeps them: for each view the crossover and its phase margin, the gain margin and where, the number of crossings and
// the stability of the closed loop (null: not known, as when the design view's closed loop has no model), and the verdict's error if it has none
const view = v => v && { fc: v.margins.fc ?? null, pm: v.margins.pm ?? null, gm: v.margins.gm ?? null, gmF: v.margins.gmF ?? null, crossings: v.margins.crossings.length,
  stable: v.closed ? v.closed.stable : null, rho: v.closed && Number.isFinite(v.closed.rho) ? v.closed.rho : null };
export const summaryOf = a => ({ design: view(a.design), verdict: a.verdict ? view(a.verdict) : null, verdictError: a.verdictError ? a.verdictError.code : null });

// The file's text. state: { source ("lab", "params" or "fit"), params (numbers and the modulator; the case's for a fit), fit ({ k, f0, q, zero?, delay?, input, trusted }, for
// the source "fit": the numbers the design was made on, so that the check redoes it from the file alone), entry, method, f0, summary, caseId, casesVersion, now }.
// The plant of a "fit" is the case's buck (the analyzer measures the case's plant, at 200 kHz): whatever parameters the caller holds, the file writes the case's from the
// table, and parse refuses a fit beside other parameters (they would set the period and the duty D0 of the code, with a fit measured at another).
export function build({ source, params, fit = null, entry, method, f0 = null, summary, caseId = 0, casesVersion = CASES_VERSION, now = new Date() }) {
  if (!validIdentity({ caseId, casesVersion })) throw new RangeError(`no case ${caseId} in version ${casesVersion} of the table`);
  if (source === "fit") params = caseParams(caseId);
  return JSON.stringify({ format: FORMAT, version: VERSION, lab: LAB_VERSION, caseId, casesVersion, created: now.toISOString(),
    plant: { source, params: { ...Object.fromEntries(PLANT_KEYS.map(k => [k, params[k]])), modulator: params.modulator },
      ...(source === "fit" ? { fit: { ...fitOf(fit), input: fit.input, trusted: fit.trusted === true } } : {}) },
    controller: pick(entry), method, f0, margins: summary }, null, 2) + "\n";
}
// only the entry that is on: the others' fields are not the student's answer
const pick = e => ({ entry: e.entry, ...(e.entry === "forms" ? { forms: { form: e.forms.form, values: Object.fromEntries(FORMS[e.forms.form].map(k => [k, e.forms.values[k]])) } } : {}),
  ...(e.entry === "zpk" ? { zpk: { zeros: e.zpk.zeros, poles: e.zpk.poles, gain: e.zpk.gain, gainForm: e.zpk.gainForm } } : {}), ...(e.entry === "expr" ? { expr: { text: e.expr.text, consts: e.expr.consts } } : {}) });

const isCase = (q, caseId) => { const c = caseParams(caseId); return PLANT_KEYS.every(k => q[k] === c[k]) && q.modulator === c.modulator; };
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const text = v => typeof v === "string" && v.length <= MAX_TEXT;
const finite = v => typeof v === "number" && Number.isFinite(v);
const orNull = v => v === null || finite(v);
// What a text is as a design part: { ok: true, file } cleaned (with its case: file.caseId, file.casesVersion, file.legacy), or { ok: false, why: "big", "json", "format",
// "version", "case", "plant", "controller", "method" or "margins" }
export function parse(source) {
  if (typeof source !== "string" || source.length > MAX_FILE) return { ok: false, why: "big" };
  let data;
  try { data = JSON.parse(source); } catch (error) { return { ok: false, why: "json" }; }
  if (!object(data) || data.format !== FORMAT) return { ok: false, why: "format" };
  if (data.version !== VERSION && data.version !== LEGACY_VERSION) return { ok: false, why: "version" };
  const id = fileIdentity(data);
  if (!id) return { ok: false, why: "case" };
  const p = data.plant;
  if (!object(p) || !["lab", "params", "fit"].includes(p.source) || !object(p.params) || !PLANT_KEYS.every(k => finite(p.params[k])) || !MODULATORS.includes(p.params.modulator)) return { ok: false, why: "plant" };
  if (p.source === "fit" && !(object(p.fit) && validFit(p.fit) && INPUTS.includes(p.fit.input) && isCase(p.params, id.caseId))) return { ok: false, why: "plant" };
  const c = data.controller;
  if (!object(c) || !ENTRIES.includes(c.entry)) return { ok: false, why: "controller" };
  const entry = { entry: c.entry };
  if (c.entry === "forms") {
    if (!object(c.forms) || !Object.hasOwn(FORMS, c.forms.form) || !object(c.forms.values) || !FORMS[c.forms.form].every(k => text(c.forms.values[k]))) return { ok: false, why: "controller" };
    entry.forms = { form: c.forms.form, values: Object.fromEntries(FORMS[c.forms.form].map(k => [k, c.forms.values[k]])) };
  } else if (c.entry === "zpk") {
    if (!object(c.zpk) || !["zeros", "poles", "gain"].every(k => text(c.zpk[k])) || !GAIN_FORMS.includes(c.zpk.gainForm)) return { ok: false, why: "controller" };
    entry.zpk = { zeros: c.zpk.zeros, poles: c.zpk.poles, gain: c.zpk.gain, gainForm: c.zpk.gainForm };
  } else {
    if (!object(c.expr) || !text(c.expr.text) || !text(c.expr.consts)) return { ok: false, why: "controller" };
    entry.expr = { text: c.expr.text, consts: c.expr.consts };
  }
  if (!METHODS.includes(data.method) || data.f0 !== null) return { ok: false, why: "method" };
  const m = data.margins, cleanView = v => (v === null ? null : object(v) && ["fc", "pm", "gm", "gmF", "rho"].every(k => orNull(v[k])) && Number.isInteger(v.crossings) && v.crossings >= 0 && (v.stable === null || typeof v.stable === "boolean")
    ? { fc: v.fc, pm: v.pm, gm: v.gm, gmF: v.gmF, crossings: v.crossings, stable: v.stable, rho: v.rho } : undefined);
  if (!object(m) || m.design === null || !(m.verdictError === null || typeof m.verdictError === "string")) return { ok: false, why: "margins" };
  const design = cleanView(m.design), verdict = cleanView(m.verdict);
  if (!design || verdict === undefined || (verdict === null) === (m.verdictError === null)) return { ok: false, why: "margins" };
  return { ok: true, file: { lab: typeof data.lab === "string" ? data.lab.slice(0, 60) : "", created: typeof data.created === "string" ? data.created.slice(0, 40) : "",
    caseId: id.caseId, casesVersion: id.casesVersion, legacy: id.legacy, source: p.source, ...(p.source === "fit" ? { fit: { ...fitOf(p.fit), input: p.fit.input, trusted: p.fit.trusted === true } } : {}), params: { ...Object.fromEntries(PLANT_KEYS.map(k => [k, p.params[k]])), modulator: p.params.modulator }, entry, method: data.method, f0: data.f0, margins: { design, verdict, verdictError: m.verdictError } } };
}

// What the design page restores in its form, once, on loading, from the design part kept for the case (UX 3 of the M1 user test, 2026-12-15): null (nothing: the
// page starts as before) on case 0 (the public worked example starts from the course's design), on a temporary scope (a file of another case shown apart, scope.view),
// for no part, a part whose file parse refuses, or a part of another case or version of the table than the scope's. Else { mode, parsed } (parsed: parse's file):
//   "full"            a design on the lab's plant or the sandbox's ("lab", "params"): the plant's fields and the controller;
//   "fit"             a design on the analyzer's fit when it is the analyzer part's (fitMatch "same", m1-delivery.js): the page loads that part's fit (its points too),
//                     never pins the file's numbers, and the controller;
//   "controller-only" a design on a fit that is not the analyzer part's (refitted, removed, of another case): the controller and the method only, the plant left
//                     on the lab's, so that the student is not held on an old fit with no measurement behind it.
export function restorePlan(part, scope, fitMatch = null) {
  if (!object(part) || !object(part.file) || !object(scope) || scope.view === true || scope.caseId === 0) return null;
  let r;
  try { r = parse(JSON.stringify(part.file)); } catch (error) { return null; }
  if (!r.ok || r.file.caseId !== scope.caseId || r.file.casesVersion !== scope.casesVersion) return null;
  if (r.file.source !== "fit") return { mode: "full", parsed: r.file };
  return { mode: fitMatch === "same" ? "fit" : "controller-only", parsed: r.file };
}

// The plant numbers a file's design is made again on: { params, matched }. "lab": the table's plant of the file's case at the operating point the file's numbers name
// (matched false when they are not that case's plant); "fit": the case's numbers (the period and the duty; the plant itself is the fit); "params": the file's own (the sandbox).
export function recomputedParams(file) {
  const caseId = file.caseId ?? 0;
  if (file.source === "lab") return tablePlant(caseId, file.params);
  if (file.source === "fit") return { params: caseParams(caseId), matched: true };
  return { params: file.params, matched: true };
}
// The design of a file, made again: { analysis, summary, matched }. Throws what controllerFrom and analyzeDesign throw (a file that does not give a design).
export function compute(file) {
  const caseId = file.caseId ?? 0, { params, matched } = recomputedParams(file);
  const plant = file.source === "fit" ? fitPlant(file.fit, { input: file.fit.input, caseId }) : D.plantFrom(params, { caseId }), controller = controllerFrom(file.entry, plant.T);   // a fit: the case's period, never the file's parameters
  const analysis = D.analyzeDesign({ params: plant.params, controller, method: file.method, ...(file.f0 !== null ? { f0: file.f0 } : {}), corners: false, caseId, ...(file.source === "fit" ? { plant } : {}) });
  return { analysis, plant, controller, summary: summaryOf(analysis), matched };
}
// What the rubric says of a view (summaryOf's): { stable, fc, pm, gm, ok }, each true or false
export function rubricOf(v) {
  const R = RUBRIC;
  if (!v) return { stable: false, fc: false, pm: false, gm: false, ok: false };
  const out = { stable: v.stable === true, fc: v.fc !== null && Math.abs(v.fc - R.fc) <= R.fcTolerance, pm: v.pm !== null && v.pm >= R.pm, gm: v.gm === null || v.gm >= R.gm };
  return { ...out, ok: out.stable && out.fc && out.pm && out.gm };
}
// The file's controller on the case's sampled plant from the table (its initial operating point), with the file's method: { summary, rubric } (rubric: rubricOf the
// verdict), or { error } when it gives no design. The rubric is the case's: a sandbox design is told against it too, since the file is delivered for that case.
export function tableCheck(file) {
  try {
    const caseId = file.caseId ?? 0, params = caseParams(caseId), plant = D.plantFrom(params, { caseId }), controller = controllerFrom(file.entry, plant.T);
    const summary = summaryOf(D.analyzeDesign({ params, controller, method: file.method, ...(file.f0 !== null ? { f0: file.f0 } : {}), corners: false, caseId }));
    return { summary, rubric: rubricOf(summary.verdict) };
  } catch (e) { return { error: String(e && e.message || e) }; }
}
const near = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) <= TOLERANCE.relative * Math.max(Math.abs(a), Math.abs(b)) + TOLERANCE.absolute);
// The margins of a run against the file's: { match, differ: ["design.pm", "verdict.fc", ...] }
export function compare(recorded, got) {
  const differ = [];
  if (recorded.verdictError !== got.verdictError) differ.push("verdictError");
  for (const name of ["design", "verdict"]) {
    const a = recorded[name], b = got[name];
    if ((a === null) !== (b === null)) { differ.push(name); continue; }
    if (a === null) continue;
    for (const k of ["fc", "pm", "gm", "gmF", "rho"]) if (!near(a[k], b[k])) differ.push(`${name}.${k}`);
    if (a.crossings !== b.crossings) differ.push(`${name}.crossings`);
    if (a.stable !== b.stable) differ.push(`${name}.stable`);
  }
  return { match: differ.length === 0, differ };
}
// The whole check of a file: { match, differ, error, table } (error: the message when the file gives no design; table: tableCheck's). A design of source "lab" whose numbers
// are not its case's plant differs at "plant", whatever its margins.
export function check(file) {
  const table = tableCheck(file);
  try {
    const got = compute(file), c = compare(file.margins, got.summary);
    const differ = got.matched ? c.differ : ["plant", ...c.differ];
    return { match: differ.length === 0, differ, error: null, table };
  } catch (e) { return { match: false, differ: ["design"], error: String(e && e.message || e), table }; }
}
