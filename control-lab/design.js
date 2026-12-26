// The design page, /control-lab/design/: the plant from the buck's parameters, a controller written as a form, as zeros and poles or as an expression, the
// loop on two views (the design view on the averaged model with the modulator's delay, the verdict on the exact sampled plant), the margins, the four corners
// and the Lua for the simulator. The computation is design-core.js's (and design-input.js's for what the fields hold); this file is the page: the fields, the
// Bode chart (assets/pcl/plot.js drawBode), the tables and the code. Everything is synchronous: an analysis takes about 15 ms, so the page recomputes after
// the student stops typing (a short debounce), with no worker. The texts follow the page's language (i18n.js).
// "Open in the simulator" writes the code as the simulator's draft "My controller" in localStorage (the simulator's own store, store.js) and goes to
// /control-lab/?plant=buck&preset=mine: the address names an example of the site and never carries code. The simulator's store is per case (m1-case.js): the draft
// goes to the case the page is on, the one the simulator opens on; a page showing a file of another case (the temporary scope), or one whose case is no longer the
// stored one (changed in another tab: the simulator would open on that one), writes none.
import { t, num, LANG } from "/assets/pcl/i18n.js";
import { el, canvasPlot, choice } from "/assets/notes/widgets/common.js";
import { drawBode, bodeLegend, hzText, css } from "/assets/pcl/plot.js";
import { frequencies } from "/assets/pcl/loop.js";
import { download, readText } from "/assets/lua/lab-files.js";
import { LAB_VERSION } from "./delivery.js";
import { formatZpk } from "./core/codegen.js";
import * as D from "./design-core.js";
import * as DD from "./design-delivery.js";
import { read as readM1, plantHash, fitMatch, analyzerTrust, openIdentity, partKey } from "./m1-delivery.js";
import { mountM1, startCase } from "./m1-panel.js";
import { mountCase } from "./case-view.js";
import { createStore } from "./m1-store.js";
import { sameCase, scopeOf, readScoped, writeScoped, tablePlant, activeCase } from "./m1-case.js";
import * as FIT from "./design-fit.js";
import { quantity, siText, fieldText, rootsList, constants, describeExprError, gapAt, ambiguousComma } from "./design-input.js";
import { parseStore, buildStore } from "./store.js";
import { caseParams, caseExamples, caseCommands } from "./cases.js";

const $ = id => document.getElementById(id);
const fmt = v => num(String(v));
const sig = (v, d = 4) => fmt(Number(v.toPrecision(d)));
const fix = (v, d) => fmt(Number(v.toFixed(d)) === 0 ? (0).toFixed(d) : v.toFixed(d));
const hz = f => hzText(f, fmt);
const STORE = "pcl-control-lab";            // the simulator's store (control-lab.js)
const PLANT_KEYS = ["vin", "vout", "load", "L", "rl", "ron", "C", "esr", "fsw", "dt"];
const COURSE = { fz1: 2000, fz2: 2000, fp: 60000, k: 0.23114164305307777 };     // the course's 2p2z (case 0 only; converters/buck/scenarios.json)
const STARTER = { fz1: 2000, fz2: 2000, fp: 60000, k: 0.05 };                  // neutral starting gain for student cases (1..30)
const DEBOUNCE = 120;
// the case the page is on (m1-case.js): ?case=N, else the stored case, else case 0; a file of another case opened here is designed on its own case until the page is reloaded
const START = startCase();
let caseId = START.caseId, casesVersion = START.casesVersion;
let scope = scopeOf(START);   // where the page's keys are: the panel's scope (the temporary one while it shows a file of another case)
const activeParams = () => caseParams(caseId);

class PageError extends Error {
  constructor(where, text, field = null, caret = null) { super(text); this.where = where; this.field = field; this.caret = caret; }
}

// ---- the fields ----
const labelOf = key => t("ds.f." + key).replace(/ \(.*$/, "");
const plain = v => String(Number(v.toPrecision(12)));
// The fields from a plant's numbers, written so that readPlant gives them back exactly (design-input.js fieldText): the active case's own values show as siText
// writes them, any other number with no loss (an opened file's 47.00047 µH is not shown, nor saved again, as the table's 47 µH).
function fillPlant(p) {
  const active = activeParams();
  for (const k of PLANT_KEYS) $("p-" + k).value = fieldText(p[k], active[k]);
  $("p-modulator").value = p.modulator;
}
function fillController(T) {
  const init = caseId === 0 ? COURSE : STARTER;
  const g = D.pidEquivalent({ form: "2p2z", ...init }, T), ki = g[1];     // the 2p2z as a PID, the same loop
  $("c-form").value = "2p2z";
  for (const [id, v] of [["c-fz1", init.fz1], ["c-fz2", init.fz2], ["c-fp", init.fp], ["c-k", init.k], ["c-pi-kp", 0.002], ["c-pi-ki", 50]]) $(id).value = plain(v);
  for (const [id, v] of [["c-kp", g[0]], ["c-ki", g[1]], ["c-kd", g[2]], ["c-tf", g[3]]]) $(id).value = String(Number(v.toPrecision(8)));
  $("z-zeros").value = "2k 2k"; $("z-poles").value = "0 60k"; $("z-gain").value = plain(ki); $("z-form").value = "normalized";
  $("e-text").value = "K*(1+s/wz)^2/(s*(1+s/wp))";
  $("e-consts").value = `K=${plain(ki)} wz=${plain(2 * Math.PI * init.fz1)} wp=${plain(2 * Math.PI * init.fp)}`;
  $("method").value = "matched"; $("fc").value = "8k";
  showForm();
}
// A field that still shows the active case's value as fillPlant wrote it gives that exact number, not the text read back (si("33u") is 1 ULP
// off 33e-6): the simulator's buck, as the source "lab" leaves it, is then the table's plant bit for bit, and so are its parts when only Vin or the load moved.
function readPlant() {
  const p = {}, active = activeParams();
  for (const k of PLANT_KEYS) {
    if ($("p-" + k).value === siText(active[k])) { p[k] = active[k]; continue; }
    const v = quantity($("p-" + k).value);
    if (ambiguousComma($("p-" + k).value)) throw new PageError("plant", t("ds.err.comma", labelOf(k)), "p-" + k);
    if (!Number.isFinite(v)) throw new PageError("plant", t("ds.perr.number", labelOf(k)), "p-" + k);
    p[k] = v;
  }
  p.modulator = $("p-modulator").value;
  return p;
}
function plantError(e) {
  const m = e.message, label = e.field ? labelOf(e.field) : "";
  const text = /dead time/.test(m) ? t("ds.perr.dt") : /below vin/.test(m) ? t("ds.perr.vout") : /duty ceiling/.test(m) ? t("ds.perr.duty", m.match(/is ([0-9.]+),/)?.[1] ?? "") :
    /zero or positive/.test(m) ? t("ds.perr.nonneg", label) : /positive/.test(m) ? t("ds.perr.positive", label) : t("ds.perr.number", label || m);
  return new PageError("plant", text, e.field ? "p-" + e.field : null);
}

// the entry that is on, as the fields hold it (design-delivery.js reads it, here and in a file)
function readEntry() {
  const form = $("c-form").value;
  return { entry, forms: { form, values: Object.fromEntries(DD.FORMS[form].map(k => [k, $(DD.fieldId(form, k)).value])) },
    zpk: { zeros: $("z-zeros").value, poles: $("z-poles").value, gain: $("z-gain").value, gainForm: $("z-form").value }, expr: { text: $("e-text").value, consts: $("e-consts").value } };
}
// the controller of the entry that is on, as design-core's { zpk, ... }
function readController(T) {
  const e = readEntry();
  try { return DD.controllerFrom(e, T); } catch (error) {
    if (error instanceof DD.EntryError) throw new PageError("controller", t(error.key, ...(error.labelKey ? [t(error.labelKey)] : error.token !== undefined ? [error.token] : [])), error.field);
    if (!(error instanceof D.ExprError)) throw error;
    const d = describeExprError(error, e.expr.text);
    throw new PageError("controller", t(d.key, ...d.args) + ` (${t("ds.e.pos", d.pos + 1)})`, "e-text", { text: e.expr.text, caret: d.caret });
  }
}
function discretizeError(e) {
  const m = e.message;
  return new PageError("controller", /proper|zero\(s\) more than poles/.test(m) ? t("ds.d.err.proper") : /singular/.test(m) ? t("ds.d.err.singular") : t("ds.d.err.generic"), "method");
}

// ---- state ----
let entry = "forms", data = null, timer = 0, copied = 0, entryChoice = null;
let fitSel = null, fitPinned = false;   // the analyzer's fit (design-fit.js fromEntry's shape, or a file's: numbers only); a file's stays until the student picks the source again
let m1 = null, banner = null, fileKey = null;   // the M1 panel; the case's banner; the form as the opened file left it (the stored part's, when it comes from a file: it has no key of its own)
let filePart = null;   // the part fileKey is of (m1-delivery.js partKey): another part (another tab opened another file) is not the form's
// The form as restoreForm left it from the stored design part (once, on loading): { key: formKey() then, inputs: the part's own key, part: partKey of that part }.
// formKey reads every field, the inactive entries' too, which the part does not keep, so the form restored is told the part's by this, not by formKey; any change
// of the form ends it, and so does another part (another tab saved one: partKey differs), which is then compared with formKey as any part. Declared before the
// panel is mounted: mountM1 reads current() (currentKey) as it draws.
let restored = null;
// The stored design part (partKey) whose lab plant, as the file declares it, is not its case's plant from the table (DD.recomputedParams matched false: the check
// says "plant"): the form shows the table's plant, so it is never "the design kept", whatever the keys say.
let unmatched = null;
let charts = null;

function showForm() {
  const form = $("c-form").value;
  for (const f of document.querySelectorAll(".ds-fields")) f.hidden = f.dataset.form !== form;
  for (const [id, e] of [["entry-forms", "forms"], ["entry-zpk", "zpk"], ["entry-expr", "expr"]]) $(id).hidden = entry !== e;
}

function clearErrors() {
  for (const id of ["plant-error", "c-error", "code-error"]) { $(id).hidden = true; $(id).textContent = ""; }
  $("c-caret").hidden = true; $("c-caret").textContent = "";
  for (const input of document.querySelectorAll("[aria-invalid]")) input.removeAttribute("aria-invalid");
}
function showError(error) {
  const box = $(error.where === "plant" ? "plant-error" : "c-error");
  box.textContent = error.message; box.hidden = false;
  if (error.field && $(error.field)) $(error.field).setAttribute("aria-invalid", "true");
  if (error.caret) { $("c-caret").textContent = error.caret.text + "\n" + error.caret.caret; $("c-caret").hidden = false; }
}

// ---- the computation, and the page from it ----
function update() {
  clearTimeout(timer); timer = 0;
  clearErrors();
  $("c-note").textContent = "";
  let plant = null, controller = null, analysis = null, error = null, params = null;
  try {
    // a fit is of the active case's buck at 200 kHz: its period, duty and code are the case's, whatever the hidden fields hold
    try {
      if (onFit()) { params = activeParams(); plant = FIT.fitPlant(fitSel.fit, { input: fitSel.input, caseId }); }
      else {
        params = readPlant(); plant = D.plantFrom(params, { caseId });
        // the case's plant (at one of its operating points): computed, saved and hashed on the table's numbers, the ones the check redoes (DD.recomputedParams), not
        // the fields' (a value typed as 33u, or a file's, may be within the badge's tolerance and not the table's bit for bit)
        if (plant.lab) { params = tablePlant(caseId, params).params; plant = D.plantFrom(params, { caseId }); }
      }
    } catch (e) { throw e instanceof PageError ? e : plantError(e); }
    renderPlant(plant);
    controller = readController(plant.T);
    try { analysis = D.analyzeDesign({ params: plant.params, controller, method: $("method").value, noDelay: $("nodelay").checked, caseId, ...(plant.fit ? { plant } : {}) }); } catch (e) { throw e instanceof PageError ? e : discretizeError(e); }
    if (analysis.verdictError) showError(new PageError("controller", verdictMessage(analysis.verdictError), "method"));   // the design view is still there
  } catch (e) {
    if (!(e instanceof PageError)) { error = new PageError("controller", t("ds.c.err.generic")); } else error = e;
    showError(error);
  }
  data = analysis ? { plant, controller, analysis } : null;
  if (data && plant.fit) fitNote();
  if (error && error.where === "plant") { $("badge").textContent = ""; $("gvd").replaceChildren(); $("plant-warn").replaceChildren(); }
  renderController(controller, analysis);
  renderMargins(analysis);
  renderCode(analysis, plant);
  $("summary").textContent = analysis ? summary(analysis) + (plant.fit && fitSel.verdict !== "trust" ? " " + t(fitSel.verdict === "unchecked" ? (fitSel.differs ? "ds.fit.differs.short" : "ds.fit.unchecked.short") : "ds.fit.untrusted") : "") : t("ds.status.error");
  charts.render();
  if (data) data.params = params;
  renderUse();
}
// The design part of the M1 file is the student's decision, made with the button: the page stores nothing by itself, so a design tried on the way (K = 3, then K = 1)
// is never delivered without being chosen. The note says whether the design on screen is the stored one.
function useDesign() {
  settle();
  if (data && data.plant.fit && !onFit()) update();   // the fit went away (another tab) since the last computation: the design is made again on what the page shows
  if (!data || !data.analysis.verdict || !m1) return;
  restored = null; unmatched = null;   // the part made now keeps the form's own key
  m1.offer(JSON.parse(fileText(data.params, data.analysis)), plantHash(data.params, data.plant.fit ? { ...data.plant.fit, input: data.plant.input } : null), null, renderUse);
  renderUse();
}
function renderUse() {
  if (!m1) return;
  const ready = !!(data && data.analysis.verdict), e = m1.parts().design;
  $("m1-use").disabled = !ready;
  const same = e && !(unmatched !== null && unmatched === partKey(e)) && (e.inputs !== null ? e.inputs === currentKey() : fileKey !== null && fileKey === formKey() && filePart === partKey(e));
  $("m1-use-note").textContent = t(!ready ? "ds.use.nodesign" : !e ? "ds.use.none" : same ? "ds.use.same" : "ds.use.differs");
  $("m1-use-note").className = "an-help" + (ready && e && !same ? " m1-older" : "");
}
// the form as the part is made from it, to tell a part older than the form (m1-panel.js)
const formKey = () => JSON.stringify([...document.querySelectorAll(".ds-lab input[type=text], .ds-lab select")].map(x => x.value).concat(entry, onFit() ? [JSON.stringify(FIT.fitOf(fitSel.fit)), fitSel.input] : []));   // a fit on screen is part of the form: another fit is another design
// the form's key as the panel and the note compare it with the part's: the part's own while the form is as restoreForm left it and the stored part is still that one
const currentKey = () => {
  const k = formKey();
  if (restored === null || restored.key !== k) return k;
  const e = m1 ? m1.parts().design : null;
  return e && partKey(e) === restored.part ? restored.inputs : k;
};
const fileText = (params, analysis) => DD.build({ source: data && data.plant.fit ? "fit" : data && data.plant.lab ? "lab" : "params", params, fit: data && data.plant.fit ? { ...data.plant.fit, input: data.plant.input, trusted: fitSel.verdict === "trust" } : null, entry: readEntry(), method: $("method").value, summary: DD.summaryOf(analysis), caseId, casesVersion });

function verdictMessage(e) {
  const key = { improper: "ds.d.err.proper", singular: "ds.d.err.singular" }[e.code];
  return key ? t(key) : t("ds.d.err.failed");
}
function summary(a) {
  if (!a.verdict) return t("ds.m.verdict.none");
  const v = a.verdict.margins;
  return v.main ? t("ds.status.ok", fix(v.pm, 1), hz(v.fc), a.verdict.closed ? a.verdict.closed.stable : null) : t("ds.aria.nocross");
}

function plantWarning(w) {
  if (w.code === "reversal") return t("ds.warn.reversal", fix(w.valley, 2), fix(w.ripple, 2));
  if (w.code === "near") return t("ds.warn.near", fix(w.valley, 2), fix(w.iout, 2));
  if (w.code === "unreachable") return t("ds.warn.unreachable", Number.isFinite(w.duty) ? fix(w.duty, 3) : "—");
  return w.text;
}
// ---- the analyzer's fit as the plant's source ----
const onFit = () => $("source").value === "fit" && fitSel !== null;
// the analyzer's part in the M1 store (the entry as m1-store.js keeps it), unless the student works on a file's fit
function loadFit() {
  if (fitPinned) return;
  let entry = null;
  try { entry = createStore(window.localStorage, scope).get("analyzer"); } catch (e) { /* no storage: no fit */ }
  const r = FIT.fromEntry(entry, activeParams().fsw, caseId);   // only the measurement of this case's plant
  fitSel = r.ok ? { ...r, verdict: r.trusted ? "trust" : "notrust" } : null;
  const src = $("source");
  src.querySelector('option[value="fit"]').disabled = fitSel === null;
  $("fit-hint").hidden = fitSel !== null;
  if (!fitSel && src.value === "fit") src.value = "params";
}
// the fields give way to the fit, and the fit's facts take their place
function showFit(plant) {
  const on = !!plant.fit;
  for (const f of document.querySelectorAll("#plant-box .an-grid > .an-field")) if (!f.querySelector("#source") && f.id !== "fit-box") f.hidden = on;
  $("fit-box").hidden = !on;
  $("reset").hidden = on;
  $("gvd-title").textContent = t(on ? "ds.fit.title" : "ds.gvd.title"); $("gvd-formula").textContent = t(on ? "ds.fit.formula" : "ds.gvd.formula");
  if (!on) return;
  const s = fitSel, when = s.created ? new Date(s.created) : null;
  const rows = [[t("ds.fit.date"), when && !isNaN(when) ? when.toLocaleString(LANG === "pt" ? "pt-BR" : "en-GB") : "—"], [t("an.input"), t(s.input === "applied" ? "an.input.applied" : "an.input.written")],
    ...(s.points ? [[t("ds.fit.pts"), t("ds.fit.points", s.points.length, s.accepted)]] : []), [t("ds.fit.verdict"), t("ds.fit." + (s.verdict === "trust" ? "trust" : s.verdict === "unchecked" ? "unchecked" : "notrust"))]];
  $("fit-info").replaceChildren(...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v, class: k === t("ds.fit.verdict") && s.verdict === "notrust" ? "bad" : "" })]));
}
// the note under the facts, once the analysis is made (the applied fit's note says what the verdict would read without the latency)
function fitNote() {
  const s = fitSel, applied = s.input === "applied", asis = applied ? asIsPm() : null, nodelay = s.fit.delay === undefined;
  // over the duty written the fit holds the latency only if it has a delay term: a fit with none holds neither that nor the modulator's delay
  $("fit-note").textContent = [t("ds.fit.model"), nodelay ? t("ds.fit.nodelay", !applied) : applied ? "" : t("ds.fit.written"), asis ? t("ds.fit.applied", fix(asis.now, 1), fix(asis.asis, 1)) : "",
    s.points ? "" : t("ds.fit.file"), s.differs ? t("m1.fit.differs") : ""].filter(Boolean).join(" ");
}
// the verdict's margin with the latency, and as it would read without it (the fit used as it is)
function asIsPm() {
  if (!data || !data.analysis.verdict || !data.analysis.verdict.margins.main) return null;
  try {
    const p = FIT.fitPlant(fitSel.fit, { input: "written", caseId });
    const a = D.analyzeDesign({ params: p.params, controller: data.controller, method: $("method").value, plant: p, corners: false, caseId });
    return a.verdict && a.verdict.margins.main ? { now: data.analysis.verdict.margins.pm, asis: a.verdict.margins.pm } : null;
  } catch (e) { return null; }
}

function renderPlant(plant) {
  const g = plant.gvd, p = plant.params;
  $("badge").textContent = t(plant.fit ? "ds.badge.fit" : plant.lab ? "ds.badge.lab" : "ds.badge.sandbox");
  $("badge").className = "ds-badge " + (plant.fit ? "lab" : plant.lab ? "lab" : "sandbox");
  const src = $("source");
  if (!plant.fit) src.value = plant.lab ? "lab" : "params";
  showFit(plant);
  if (plant.fit) {
    const f = plant.fit, rows = [["ds.gvd.gain", `${sig(f.k)} (${fix(20 * Math.log10(f.k), 1)} dB)`], ["ds.gvd.f0", hz(f.f0)], ["ds.gvd.q", sig(f.q)], ["ds.gvd.fz", f.zero === undefined ? "—" : hz(f.zero)],
      ["ds.gvd.delay", f.delay === undefined ? "—" : `${sig(f.delay * 1e6)} µs`]];
    $("gvd").replaceChildren(...rows.flatMap(([k, v]) => [el("dt", { text: t(k) }), el("dd", { text: v })]));
    $("plant-warn").replaceChildren();
    return;
  }
  const rows = [["ds.gvd.gain", `${sig(g.gain)} V (${fix(20 * Math.log10(g.gain), 1)} dB)`], ["ds.gvd.f0", hz(g.f0)], ["ds.gvd.q", sig(g.q)],
    ["ds.gvd.fz", g.fz === null ? t("ds.gvd.none") : hz(g.fz)], ["ds.gvd.tau", `${sig(plant.tau * 1e6)} µs`], ["ds.gvd.duty", fix(p.duty, 3)]];
  $("gvd").replaceChildren(...rows.flatMap(([k, v]) => [el("dt", { text: t(k) }), el("dd", { text: v })]));
  $("plant-warn").replaceChildren(...plant.warnings.map(w => el("li", { text: plantWarning(w) })));
}

function renderController(c, a) {
  const warn = [];
  if (c) for (const w of c.warnings) if (w.code === "improper" || w.code === "rhp") warn.push(t("ds.warn." + w.code));
  if (c && c.warnings.some(w => w.code === "zero")) warn.push(t("ds.warn.zero"));
  if (c && c.warnings.some(w => w.code === "cancelled")) warn.push(t("ds.warn.cancelled", c.warnings.find(w => w.code === "cancelled").count));
  if (a && a.cz && a.cz.warnings.length) warn.push(t("ds.warn.ringing"));
  $("c-warn").replaceChildren(...warn.map(text => el("li", { text })));
  $("c-text").textContent = a && a.cz ? `C(s) = ${formatZpk(c.zpk, "s")}\nC(z) = ${formatZpk(a.cz.zpk, "z")}${a.cz.text ? "\n" + a.cz.text : ""}` : c ? `C(s) = ${formatZpk(c.zpk, "s")}` : "";
}

// ---- the Bode chart ----
let points = [], freqs = frequencies({ from: 100, to: 98e3 }, 160), curves = null, range = { from: 100, to: 98e3 };
function computeCurves() {
  if (!data) { curves = null; return; }
  const { plant, analysis: a } = data;
  range = { from: 100, to: 0.49 / plant.T };
  freqs = frequencies(range, 160);
  curves = { plant: D.bode(plant.gvdAt, freqs), running: D.bode(a.design.loop, freqs), design: a.verdict ? D.bode(a.verdict.loop, freqs) : null, nodelay: a.noDelay ? D.bode(a.noDelay.loop, freqs) : null };
  // the measured points, with the phase on the fit's turn; drawBode takes every curve of `curves` into its y range and draws only the ones it knows, so this one only widens the axes
  // (a point far from the fit, a bad fit, is then on the chart and never over the axis labels)
  points = [];
  if (plant.fit && fitSel && fitSel.points) {
    for (const p of fitSel.points) if (p.f >= range.from && p.f <= range.to && Number.isFinite(p.db) && Number.isFinite(p.deg) && p.db <= 100 && p.db >= -80) { const near = at(curves.plant.phase, p.f); points.push({ ...p, phase: p.deg + 360 * Math.round((near - p.deg) / 360) }); }
    points = points.filter(p => p.phase <= 180 && p.phase >= -630);   // the chart's own limits (drawBode): a point past them is not drawn and does not widen the axes
    if (points.length) curves.measured = { db: points.map(p => p.db), phase: points.map(p => p.phase) };
  }
}
// a curve's value at f Hz, by log interpolation on the grid
function at(values, f) {
  const x = Math.log(f / freqs[0]) / Math.log(freqs[freqs.length - 1] / freqs[0]) * (freqs.length - 1), i = Math.max(0, Math.min(freqs.length - 2, Math.floor(x))), r = x - i;
  return values[i] + r * (values[i + 1] - values[i]);
}
function bodeMargin() {
  if (!data.analysis.verdict) return null;
  const v = data.analysis.verdict.margins;
  if (!v.main) return null;
  return { fc: v.fc, pm: v.pm, cross: { phase: at(curves.design.phase, v.fc) }, gain: v.gm !== null ? { f: v.gmF, db: -v.gm } : null, gm: v.gm };
}
// the analyzer's measured points over the fit's curve: the phase (wrapped in the file) on the turn the fit's curve is on; hollow when the analyzer did not accept the point
function measured(g, { x, yDb, yPh }) {
  if (!points.length) return;
  g.save(); g.lineWidth = 1.4; g.strokeStyle = g.fillStyle = css("--plant");
  for (const p of points) {
    // the axes take the points in (computeCurves), up to the chart's own limits (drawBode: 100 to −80 dB, 180° to −630°); past them a point is not drawn, not drawn over the labels
    const ys = [[p.db, yDb, 100, -80], [p.phase, yPh, 180, -630]];
    for (const [v, y, hi, lo] of ys) {
      if (v > hi || v < lo) continue;
      g.beginPath(); g.arc(x(p.f), y(v), 3, 0, 7);
      if (p.ok) g.fill(); else { g.fillStyle = css("--panel"); g.fill(); g.stroke(); g.fillStyle = css("--plant"); }
    }
  }
  g.restore();
}
function marks(g, { x, yDb, yPh }) {
  const inside = f => f >= range.from && f <= range.to;
  measured(g, { x, yDb, yPh });
  g.save(); g.lineWidth = 1.6;
  const { design, verdict } = data.analysis;
  g.strokeStyle = css("--running");
  for (const c of design.margins.crossings) if (inside(c.f)) { g.beginPath(); g.arc(x(c.f), yDb(0), 4, 0, 7); g.stroke(); }
  g.strokeStyle = g.fillStyle = css("--loop");
  if (!verdict) { g.restore(); return; }
  for (const c of verdict.margins.crossings) if (inside(c.f)) { g.beginPath(); g.arc(x(c.f), yDb(0), 3.4, 0, 7); g.fill(); }
  g.fillStyle = css("--panel");
  for (const c of verdict.margins.phaseCrossings) {
    if (!inside(c.f) || c.at === "dc") continue;
    const px = x(c.f), py = yPh(at(curves.design.phase, c.f));
    g.beginPath(); g.moveTo(px, py - 5); g.lineTo(px + 5, py); g.lineTo(px, py + 5); g.lineTo(px - 5, py); g.closePath(); g.fill(); g.stroke();
  }
  g.restore();
}
function drawChart(g, w, h, pointer) {
  if (!curves) { g.fillStyle = css("--muted"); g.fillText(t("ds.status.error"), 12, 24); return; }
  const i = drawBode(g, w, h, { freqs, range, curves, margin: bodeMargin(), hover: pointer ? pointer.x : null, labels: { pm: t("ds.PM"), gm: t("ds.GM") }, fmt, extra: marks, labelsOutside: true });
  const items = [["--plant", t(data.plant.fit ? "ds.legend.fit" : "ds.legend.plant"), "dashed", curves.plant], ...(curves.design ? [["--loop", t(data.plant.fit ? "ds.legend.verdict.fit" : "ds.legend.verdict"), "solid", curves.design]] : []), ["--running", t("ds.legend.design"), "solid", curves.running]];
  if (curves.nodelay) items.push(["--vds", t("ds.legend.nodelay"), "dotted", curves.nodelay]);
  $("legend").innerHTML = bodeLegend(items, i, freqs, fmt, LANG);
  const v = (data.analysis.verdict ?? data.analysis.design).margins;
  charts.label(t("ds.aria.bode", v.main ? t("ds.aria.summary", hz(v.fc), fix(v.pm, 1), v.gm === null ? "—" : fix(v.gm, 1) + " dB") : t("ds.aria.nocross"), !!curves.nodelay));
}

// ---- the margins ----
const cell = (text, attrs = {}) => el("td", { text, ...attrs });
const head = (...texts) => el("thead", {}, el("tr", {}, ...texts.map(x => el("th", { scope: "col", text: x }))));
const table = (caption, header, rows) => el("div", { class: "an-table-wrap" }, el("table", { class: "an-table ds-table" }, el("caption", { text: caption }), header, el("tbody", {}, ...rows)));

function stableText(closed) { return closed ? t(closed.stable ? "ds.m.stable" : "ds.m.unstable") : t(data && data.plant.fit ? "ds.m.notcomputed" : "ds.m.unknown"); }
function gmText(m) {
  const where = f => (f === 0 ? t("ds.m.dc") : hz(f));
  if (m.gm !== null) return t("ds.m.gm", fix(m.gm, 1), where(m.gmF));
  return m.gainDown !== null ? t("ds.m.gm.down", fix(m.gainDown, 1), where(m.gainDownF)) : t("ds.m.gm.none");
}
function dmText(m, T) {
  if (!m.delayMargin) return "—";
  const us = fix(m.delayMargin.seconds * 1e6, 1);
  return T ? t("ds.m.dm", us, fix(m.delayMargin.seconds / T, 2)) : t("ds.m.dm.us", us);
}
function polesTable(caption, poles) {
  return table(caption, head(t("ds.m.pcol.f"), t("ds.m.pcol.zeta"), t("ds.m.pcol.sigma")),
    poles.map(p => el("tr", {}, cell(hz(p.f) + (p.approx ? ` (${t("ds.m.approx")})` : "")), cell(p.si < 1e-6 * Math.max(1, p.f) ? t("ds.m.real") : fix(p.zeta, 3)), cell(`${fix(p.sr, 0)} Hz`))));
}
function cornersTable(corners) {
  return table(t("ds.m.corners"), head(t("ds.m.ccol.vin"), t("ds.m.ccol.load"), t("ds.m.ccol.f"), t("ds.m.ccol.pm"), t("ds.m.ccol.gm"), t("ds.m.ccol.stable")),
    corners.map(c => c.error ? el("tr", {}, cell(`${fmt(c.vin)} V`), cell(`${fmt(c.load)} Ω`), el("td", { colspan: 4, text: t("ds.m.corner.error") })) :
      el("tr", {}, cell(`${fmt(c.vin)} V`), cell(`${fmt(c.load)} Ω`), cell(c.margins.main ? hz(c.margins.fc) : "—"), cell(c.margins.main ? `${fix(c.margins.pm, 1)}°` : "—", { class: c.margins.main && c.margins.pm <= 0 ? "bad" : "" }),
        cell(c.margins.gm !== null ? `${fix(c.margins.gm, 1)} dB` : "—"), cell(stableText(c.closed), { class: c.closed.stable ? "" : "bad" }))));
}
// the two values of Vin and of the load of the case's switches, for the corners' note
const cornerSteps = () => { const c = caseCommands(caseId); return [...c.vin, ...c.load].map(fmt); };
function renderMargins(a) {
  const box = $("margins");
  if (!a) { box.replaceChildren(el("p", { class: "an-help", text: t("ds.status.error") })); return; }
  const { plant } = data, T = plant.T, v = a.verdict, d = a.design;
  const rows = [];
  const views = [["design", d], ...(v ? [["verdict", v]] : []), ...(a.noDelay ? [["nodelay", a.noDelay]] : [])];   // the curve without the delay, when its switch is on: the guide reads its margin here
  for (const [name, view] of views) {
    const list = view.margins.crossings;
    if (!list.length) rows.push(el("tr", {}, cell(t("ds.m.view." + name)), el("td", { colspan: 3, text: t("ds.m.none") })));
    for (const c of list) {
      const main = c === view.margins.main;
      rows.push(el("tr", { class: main ? "main" : "" }, cell(t("ds.m.view." + name)), cell(hz(c.f) + (main ? ` (${t("ds.m.main")})` : "")), cell(`${fix(c.pm, 1)}°`, { class: c.pm <= 0 && main ? "bad" : "" }), cell(t("ds.m.dir." + c.direction))));
    }
  }
  const crossings = table(t("ds.m.cross"), head(t("ds.m.col.view"), t("ds.m.col.f"), t("ds.m.col.pm"), t("ds.m.col.dir")), rows);
  const summary = table(t("ds.m.col.closed"), head(t("ds.m.col.view"), t("ds.m.col.gm"), t("ds.m.col.dm"), t("ds.m.col.closed")), [
    el("tr", {}, cell(t("ds.m.view.design")), cell(gmText(d.margins)), cell(dmText(d.margins, T)), cell(stableText(d.closed))),
    ...(v ? [el("tr", { class: "main" }, cell(t("ds.m.view.verdict")), cell(gmText(v.margins)), cell(dmText(v.margins, T)), cell(stableText(v.closed)))] : [])]);
  const out = [];
  if (v && v.closed) out.push(el("p", { class: "ds-stab " + (v.closed.stable ? "ok" : "bad"), text: `${t("ds.m.col.closed")}: ${stableText(v.closed)} (ρ = ${fix(v.closed.rho, 4)})` }));
  else if (v) out.push(el("p", { class: "an-help", text: t(plant.tau === 0 ? "ds.m.closed.fit.exact" : "ds.m.closed.fit") }));
  else out.push(el("p", { class: "an-error", text: t("ds.m.verdict.none") }));
  out.push(crossings);
  for (const [name, view] of v ? [["design", d], ["verdict", v]] : [["design", d]])
    if (view.margins.belowSweep && view.margins.main) out.push(el("p", { class: "an-help", text: `${t("ds.m.view." + name)}: ${t("ds.m.below", hz(view.margins.main.f))}` }));
  out.push(summary);
  if (v && v.closed) out.push(polesTable(t("ds.m.poles"), v.closed.poles));
  if (d.closed) {
    out.push(el("details", { class: "cheat ds-help" }, el("summary", { text: t(d.closed.pade === 0 ? "ds.m.poles.design.exact" : "ds.m.poles.design") }), el("div", { class: "cheat-body" }, polesTable(t(d.closed.pade === 0 ? "ds.m.poles.design.exact" : "ds.m.poles.design"), d.closed.poles),
      d.closed.poles.some(p => p.approx) ? el("p", { class: "an-help", text: t("ds.m.approx.note") }) : "")));
  }
  if (a.corners) out.push(cornersTable(a.corners));
  else if (a.cornersWhy) out.push(el("p", { class: "an-help", text: t(a.cornersWhy === "fit" ? "ds.m.corners.fit" : "ds.m.corners.notlab", ...cornerSteps()) }));
  if (v) out.push(gapText(a));
  if (v && !plant.fit && plant.params.modulator === "trailing" && v.margins.main && d.margins.main) out.push(el("p", { class: "an-help", text: t("ds.m.trailing", fix(d.margins.pm, 1), fix(v.margins.pm, 1)) }));
  if (v && v.closed && v.closed.warnings.length) out.push(el("p", { class: "an-error", text: t("ds.warn.closedringing") }));
  box.replaceChildren(...out);
}
function gapText(a) {
  const v = a.verdict.margins, d = a.design.margins;
  if (!v.main) return el("p", { class: "an-help", text: t("ds.m.nocross") });
  if (!d.main) return el("p", { class: "an-help", text: "" });
  const dpm = Math.round((v.pm - d.pm) * 10) / 10;
  const g = gapAt(v.fc, data.plant, data.controller, a.cz);
  if (data.plant.fit) {   // one Gfit in both views: the gap is the controller's alone
    if (Math.abs(dpm) < 0.1 && Math.abs(g.controllerDb) < 0.05 && Math.abs(g.controllerDeg) < 0.1) return el("p", { class: "an-help", text: t("ds.m.gap.same") });
    return el("p", { class: "an-help ds-gap", text: t("ds.m.gap.fit", dpm, hz(v.fc), fix(g.controllerDb, 4), fix(g.controllerDeg, 2)) });
  }
  if (Math.abs(dpm) < 0.1 && Math.abs(g.plantDb) < 0.05 && Math.abs(g.plantDeg) < 0.1) return el("p", { class: "an-help", text: t("ds.m.gap.same") });
  const s = x => fix(x, 2);   // never "−0.00"
  return el("p", { class: "an-help ds-gap", text: t("ds.m.gap", dpm, hz(v.fc), s(g.plantDb), s(g.plantDeg), s(g.controllerDb), s(g.controllerDeg)) });
}

// ---- the code ----
let lua = "";
function renderCode(a, plant) {
  const pre = $("lua");
  const has = !!(a && a.cz && plant);
  for (const id of ["copy", "download", "open-sim"]) $(id).disabled = !has;
  if (!has) { lua = ""; pre.textContent = t("ds.code.none"); $("code-note").textContent = ""; return; }
  let r;
  try { r = D.luaFor({ params: plant.params, controller: data.controller, cz: a.cz, T: plant.T, title: "Controller from the design page (control-lab/design)" }); } catch (e) {
    // an order past the generator's limit refuses the code only: the loop above still stands
    const m = /order (\d+) is beyond (\d+)/.exec(e.message);
    lua = ""; pre.textContent = m ? t("ds.code.err.order", m[1], m[2]) : t("ds.code.err.generic");
    for (const id of ["copy", "download", "open-sim"]) $(id).disabled = true;
    $("code-note").textContent = "";
    return;
  }
  lua = r.lua; pre.textContent = lua;
  $("code-note").textContent = t("ds.code.d0", fmt(r.d0.toFixed(4)), r.ideal) + (plant.lab || plant.fit ? "" : " " + t("ds.code.sandbox"));
}
async function copy() {
  settle();
  if (!lua) return;
  try { await navigator.clipboard.writeText(lua); } catch (e) {
    const range = document.createRange(); range.selectNodeContents($("lua")); const s = getSelection(); s.removeAllRanges(); s.addRange(range);
    try { document.execCommand("copy"); } catch (error) { /* the text is selected: Ctrl+C */ }
  }
  $("copy").textContent = t("ds.code.copied");
  clearTimeout(copied); copied = setTimeout(() => { $("copy").textContent = t("ds.code.copy"); }, 1500);
}
function openInSimulator() {
  settle();
  if (!lua) return;
  const fail = (key, ...args) => { $("code-error").textContent = t(key, ...args); $("code-error").hidden = false; };
  if (scope.view) return fail("ds.code.view");
  let storage = null;
  try { storage = localStorage; } catch (e) { return fail("ds.code.nostore"); }
  // the simulator opens on the stored case (m1-case.js activeCase): when another tab changed it since this page loaded, the code would go to a case the simulator
  // does not open, so it is not sent
  const moved = () => { const stored = activeCase(storage); return sameCase(stored, scope) ? null : stored; };
  let away = moved();
  if (away) return fail("ds.code.moved", away.caseId, caseId);
  // the page goes to the simulator: the parts of the M1 panel that exist only in this page would be lost, and the student is asked first
  if (m1 && !m1.canLeave()) return;
  // Each question waits for the student, and another tab may change the stored case or the drafts meanwhile: what the next step decides on (the case, the
  // drafts) is read after the last answer, and read again after the next question; a change while the student answered stops it, and the page says why.
  away = moved();
  if (away) return fail("ds.code.moved", away.caseId, caseId);
  const ids = caseExamples(caseId).map(e => e.id);
  let text = readScoped(storage, STORE, scope);
  let kept = text ? parseStore(text, ids) : parseStore("", ids);
  const old = kept.drafts.mine;
  if (old && old.code !== lua) {
    if (!confirm(t("ds.code.replace"))) return;
    away = moved();
    if (away) return fail("ds.code.moved", away.caseId, caseId);
    if (readScoped(storage, STORE, scope) !== text) return fail("ds.code.changed");   // the draft asked about is no longer the one stored
  }
  kept.drafts.mine = { code: lua, knobs: {} };
  const out = buildStore({ current: "mine", settings: kept.settings, drafts: kept.drafts });
  if (out === null) return fail("ds.code.big");
  if (!writeScoped(storage, STORE, scope, out)) return fail("ds.code.nostore");
  if (m1) m1.leaving();
  location.href = "/control-lab/?plant=buck&preset=mine";
}

// ---- set the gain for fc ----
function setGain() {
  settle();
  if (!data) return;
  const { plant, controller, analysis } = data, fc = quantity($("fc").value);
  if (!analysis.cz) return showError(new PageError("controller", verdictMessage(analysis.verdictError), "method"));
  if (!(fc > 0 && fc < 0.5 / plant.T)) return showError(new PageError("controller", t("ds.fc.err"), "fc"));
  let factor;
  try { factor = D.gainForCrossover(D.loopVerdict(analysis.cz, plant), fc); } catch (e) { return showError(new PageError("controller", t("ds.fc.err"), "fc")); }
  const s = D.setGain(controller, factor).source;
  if (entry === "forms") {
    const v = s.values, form = $("c-form").value, w = x => String(Number(x.toPrecision(8)));
    if (form === "2p2z") $("c-k").value = w(v.k);
    else if (form === "pi") { $("c-pi-kp").value = w(v.kp); $("c-pi-ki").value = w(v.ki); }
    else for (const [id, k] of [["c-kp", "kp"], ["c-ki", "ki"], ["c-kd", "kd"]]) $(id).value = w(v[k]);
  } else if (entry === "zpk") $("z-gain").value = String(Number(s.gain.toPrecision(8)));
  else $("e-text").value = `${Number(factor.toPrecision(8))}*(${$("e-text").value})`;
  update();
  if (data && data.analysis.verdict) {
    const above = data.analysis.verdict.margins.crossings.filter(c => c.f > fc * 1.02).pop();   // another crossing above fc: the margin is read there
    $("c-note").textContent = t("ds.fc.done", hz(fc), sig(factor, 4)) + (entry === "expr" ? " " + t("ds.fc.exprK") : "") + (above ? " " + t("ds.fc.above", hz(above.f)) : "");
  }
}

// ---- the M1 file ----
const showVerdict = (kind, text) => { const v = $("verdict"); v.className = "verdict " + kind; v.textContent = text; v.hidden = false; };
// the fields from a file's design (what the student had written), then the page computes as for any change
// A design of source "lab" is shown on its case's plant from the table at the operating point its numbers name (DD.recomputedParams), the plant the check redoes it on:
// numbers the file declares that are not the case's plant are said by the check ("plant"), never computed, saved or hashed here.
// Returns whether the plant shown is the one the file declares (DD.recomputedParams matched): false for a lab design whose numbers are not its case's plant.
function fillFrom(f) {
  fillPlant(f.source === "lab" ? DD.recomputedParams(f).params : f.params);
  if (f.source === "fit") {   // the file's fit: its numbers, over the analyzer's points only if they are the same fit
    // the verdict on the fit is the analyzer part's when the file has one (the design's own claim is a claim); a different fit has no verdict to lend
    const match = fitMatch(m1.parts());
    fitSel = { ok: true, fit: f.fit, input: f.fit.input, verdict: match === "same" ? (analyzerTrust(m1.parts()) === true ? "trust" : "notrust") : "unchecked", differs: match === "differs" || match === "othercase", points: null, accepted: 0, created: f.created };
    fitPinned = true; $("source").querySelector('option[value="fit"]').disabled = false; $("fit-hint").hidden = true;
  } else { fitPinned = false; loadFit(); }
  $("source").value = f.source;
  fillEntry(f);
  return DD.recomputedParams(f).matched;
}
// the controller's fields and the method from a design file (parse's): only the entry that is on, the others keep what they hold
function fillEntry(f) {
  entry = f.entry.entry; entryChoice.set(entry);
  const e = f.entry;
  if (e.forms) { $("c-form").value = e.forms.form; for (const [k, v] of Object.entries(e.forms.values)) $(DD.fieldId(e.forms.form, k)).value = v; }
  if (e.zpk) { $("z-zeros").value = e.zpk.zeros; $("z-poles").value = e.zpk.poles; $("z-gain").value = e.zpk.gain; $("z-form").value = e.zpk.gainForm; }
  if (e.expr) { $("e-text").value = e.expr.text; $("e-consts").value = e.expr.consts; }
  $("method").value = f.method;
  showForm();
}
// The form from the design part kept for the case, once, on loading (UX 3 of the M1 user test, 2026-12-15): a student who comes back finds the design they chose,
// not the starting one. Never on case 0 nor on a temporary scope, and only a part of the scope's case (DD.restorePlan); never on the storage event (another tab's part
// is not pushed into a form being edited) and with no offer: the part stays as it is. A sandbox's numbers are written so that they read back exactly (fieldText);
// a lab design is shown on its case's plant (DD.recomputedParams), as an opened file. A design on the analyzer part's fit loads that part's fit (loadFit, with its
// points); on another fit, only the controller and the method come back, on the lab's plant. Returns { part, mode, matched } or null (matched: DD.recomputedParams',
// false for a lab design whose declared plant is not its case's: the form shows the table's plant, never "the design kept").
function restoreForm() {
  const parts = m1.parts(), part = parts.design, plan = DD.restorePlan(part, m1.scope(), fitMatch(parts));
  if (!plan) return null;
  const f = plan.parsed, active = activeParams(), matched = DD.recomputedParams(f).matched;
  let mode = plan.mode;
  if (mode === "fit") {
    $("source").value = "fit"; fitPinned = false; loadFit();
    // the fit loaded must be the one the design was made on (fitMatch said so of the files; the page reads the part again): else the plant is the lab's
    if (!(fitSel !== null && fitSel.input === f.fit.input && JSON.stringify(FIT.fitOf(fitSel.fit)) === JSON.stringify(FIT.fitOf(f.fit)))) mode = "controller-only";
  }
  if (mode === "full" && f.source === "lab") { fillPlant(DD.recomputedParams(f).params); $("source").value = "lab"; }
  else if (mode === "full") {
    for (const k of PLANT_KEYS) $("p-" + k).value = fieldText(f.params[k], active[k]);
    $("p-modulator").value = f.params.modulator; $("source").value = "params";
  } else if (mode === "controller-only") { fillPlant(active); $("source").value = "lab"; }
  fillEntry(f);
  return { part, mode, matched };
}
const whatText = key => key.split(".").map(k => t("m1.design.what." + k)).join(" ");
let opening = 0;
async function openFile(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || m1.refuseSecondOpen(file.name)) return;
  const id = ++opening;
  const read = await readText(file);
  if (id !== opening) return;
  if (read.why) return showVerdict("bad", t(read.why === "big" ? "m1.refused.big" : "ctl.file.refused.binary"));
  // an M1 file: its design part is the file this page reads; any other text may be the page's own file (a design part saved alone), read by the same parse
  const m = readM1(read.text, "design");
  if (m.kind === "error") return showVerdict("bad", t(m.key === "nopart" ? "m1.refused.nopart" : "m1.refused." + m.key, ...(m.key === "nopart" ? [t("m1.part.design")] : [])));
  const r = DD.parse(m.kind === "ok" ? m.text : read.text);
  if (!r.ok) {
    if (m.kind === "ok") return showVerdict("bad", t("m1.refused.part", t("m1.part.design"), t("m1.design.refused." + r.why)));
    return showVerdict("bad", r.why === "format" || r.why === "json" ? t("m1.refused.notm1") : t("ds.file.refused", t("m1.design.refused." + r.why)));
  }
  // The case of what is opened (an envelope's own, never its part's): with none stored it becomes this browser's; with another stored, or for an old envelope that
  // mixes cases, the file opens apart (m1-case.js openPlan) and nothing of the stored case changes. A design file alone opens by the same rule, with no set.
  const plan = m1.plan(openIdentity(m, r.file, read.text));
  // an envelope replaces the set (canOpen); a page's file alone takes the panel to another scope when it is of another case (canEnter): both ask first about the
  // parts that exist only in this page
  if (!(m.kind === "ok" ? m1.canOpen(plan) : m1.canEnter(plan))) return;
  m1.exclusive(() => {
    const token = m.kind === "ok" ? m1.opened(m.env, file.name, plan) : null;
    if (m.kind === "ok" && !token) return;
    if (m.kind !== "ok") m1.enter(plan, file.name);

    scope = m1.scope();
    restored = null; unmatched = null;   // the form is the file's now
    if (!sameCase(r.file, { caseId, casesVersion })) { caseId = r.file.caseId; casesVersion = r.file.casesVersion; }
    banner.show(caseId);
    const matched = fillFrom(r.file);
    update();
    // the stored design part is this file's: it equals the form until the student changes something (a file alone is no part); never when the form shows the table's
    // plant in place of the one the file declares (the check says "plant")
    const stored = m.kind === "ok" ? m1.parts().design : null;
    fileKey = stored && matched ? formKey() : null;
    filePart = stored && matched ? partKey(stored) : null;
    unmatched = stored && !matched ? partKey(stored) : null;
    renderUse();
    // the check is of the file's own design, made again from what it says (not from the fields): the same code, the same numbers
    const c = DD.check(r.file), lab = r.file.lab && r.file.lab !== LAB_VERSION ? " " + t("an.file.lab", r.file.lab, LAB_VERSION) : "";
    const ok = m.kind === "ok" ? m1.checked({ ok: c.match, kind: "design", data: { differ: c.differ, error: c.error !== null } }, token) : c.match;   // a plant hash that is not the part's is a difference too
    const text = c.error ? t("m1.design.fail") : c.match ? (ok ? t("m1.design.match") : t("m1.check.hash")) : t("m1.design.differ", c.differ.map(whatText).join(", "));
    showVerdict(ok ? "ok" : "bad", `${file.name}: ${text}.${lab}`);
  }, [plan.scope]);
}
// the printed sheet: the common header, the plant, the controller as written, the method and the margins
function fillSheet() {
  settle();
  const sheet = $("m1-sheet");
  sheet.replaceChildren();
  m1.sheet(sheet);
  if (!data || !data.analysis.verdict) { sheet.append(el("p", { text: t("m1.design.sheet.nodesign") })); return; }
  const a = data.analysis, s = DD.summaryOf(a), p = data.plant.fit ? activeParams() : data.params ?? readPlant(), fit = data.plant.fit;   // the numbers the design was computed on (a lab design: the table's)
  const stable = x => (x === null ? t(data.plant.fit ? "ds.m.notcomputed" : "ds.m.unknown") : t(x ? "ds.m.stable" : "ds.m.unstable"));
  const line = (name, v) => el("li", { text: t("m1.design.sheet.view", t("ds.m.view." + name), v.fc === null ? "—" : hz(v.fc), v.pm === null ? "—" : fix(v.pm, 1) + "°", v.gm === null ? "—" : fix(v.gm, 1) + " dB", stable(v.stable)) });
  sheet.append(el("h3", { text: t("m1.design.sheet.plant") }), el("p", { class: "m1-help", text: fit ? `${t("ds.badge.fit")} ${t("ds.fit.sheet")}: ${[sig(fit.k), hz(fit.f0), sig(fit.q), fit.zero === undefined ? "—" : hz(fit.zero), fit.delay === undefined ? "—" : `${sig(fit.delay * 1e6)} µs`].join(", ")}; ${t("an.input")} ${t(fitSel.input === "applied" ? "an.input.applied" : "an.input.written")}; ${t("ds.fit.verdict")}: ${t(fitSel.verdict === "trust" ? "ds.fit.trust" : fitSel.verdict === "unchecked" ? "ds.fit.unchecked" : "ds.fit.notrust")}` : `${t(data.plant.lab ? "ds.badge.lab" : "ds.badge.sandbox")} ${PLANT_KEYS.map(k => `${k} = ${siText(p[k])}`).join(", ")}, ${p.modulator}` }),
    el("h3", { text: t("m1.design.sheet.controller") }), el("pre", { class: "ds-math", text: $("c-text").textContent }),
    el("p", { class: "m1-help", text: `${t("m1.design.sheet.method")}: ${$("method").selectedOptions[0].textContent}` }),
    el("h3", { text: t("m1.design.sheet.margins") }), el("ul", { class: "m1-help" }, line("design", s.design), line("verdict", s.verdict)));
}

// ---- the page ----
function schedule(now = false) { clearTimeout(timer); if (now) update(); else timer = setTimeout(update, DEBOUNCE); }
// The computation the debounce still holds (an edit less than DEBOUNCE ago), made now: what is stored, sent, copied or printed is the form's, never the analysis
// of before the last edit (update sets timer back to 0).
function settle() { if (timer) update(); }
function reset() { fillPlant(activeParams()); $("source").value = "lab"; update(); }

function main() {
  const base = activeParams();
  fillPlant(base);
  loadFit();
  // another tab may have measured again or removed the fit: a page that was on the fit, or is on one now, computes at once (data never outlives fitSel)
  window.addEventListener("focus", () => { if (fitPinned) return; const wasOnFit = onFit(); loadFit(); if (wasOnFit || onFit()) update(); });
  fillController(1 / base.fsw);
  entryChoice = choice($("entry-choice"), { label: t("ds.entry"), options: [["forms", t("ds.entry.forms")], ["zpk", t("ds.entry.zpk")], ["expr", t("ds.entry.expr")]], value: entry,
    onchange: v => { entry = v; showForm(); schedule(true); } });
  charts = canvasPlot($("bode"), { height: 380, hover: true, draw: (g, w, h, pointer) => { computeCurves(); drawChart(g, w, h, pointer); } });
  charts.canvas.setAttribute("tabindex", "-1");
  for (const input of document.querySelectorAll("input[type=text]")) input.addEventListener("input", () => { if (input.id.startsWith("p-")) $("source").value = "params"; schedule(); });
  for (const select of document.querySelectorAll("select")) select.addEventListener("change", () => {
    if (select.id === "source") {
      if (select.value === "lab") reset();
      else if (select.value === "fit") { fitPinned = false; loadFit(); schedule(true); }
      else schedule(true);
      return;
    }
    if (select.id.startsWith("p-")) $("source").value = "params";
    if (select.id === "c-form") showForm();
    schedule(true);
  });
  $("nodelay").addEventListener("change", () => { $("nodelay-hint").hidden = !$("nodelay").checked; schedule(true); });
  $("reset").addEventListener("click", reset);
  $("set-gain").addEventListener("click", setGain);
  $("copy").addEventListener("click", copy);
  $("download").addEventListener("click", () => { settle(); if (lua) download("controller.lua", "text/plain", lua); });
  $("open-sim").addEventListener("click", openInSimulator);
  m1 = mountM1({ host: $("m1"), page: "design", current: currentKey, scope: START });
  banner = mountCase({ host: $("case"), m1, query: START.query, taken: START.taken });
  banner.show(caseId);
  $("m1-use").addEventListener("click", useDesign);
  for (const type of ["input", "change"]) document.querySelector(".ds-lab").addEventListener(type, () => setTimeout(renderUse, DEBOUNCE + 50));
  window.addEventListener("storage", renderUse);
  setInterval(renderUse, 1500);
  $("open-delivery").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", openFile);
  $("print").addEventListener("click", () => window.print());
  window.addEventListener("beforeprint", fillSheet);
  const back = restoreForm();   // once, before the first computation
  update();
  // the form restored is the part's (not after controller-only: the plant on screen is not the part's): keyed after update, which sets the source the form shows
  // a lab part whose declared plant is not its case's is shown on the table's plant: never the part's form (DD.check says "plant")
  if (back && back.mode !== "controller-only" && back.matched) {
    if (back.part.inputs !== null) restored = { key: formKey(), inputs: back.part.inputs, part: partKey(back.part) };
    else { fileKey = formKey(); filePart = partKey(back.part); }
    renderUse(); m1.refresh();
  } else if (back && !back.matched) { unmatched = partKey(back.part); renderUse(); m1.refresh(); }
}
main();
