// The page of M2, "the cost of digital", /control-lab/digital/: the frequency side (m2-core.js: the five discretizations of the frozen C(s), their
// verdicts and Bode curves), the time side (m2-sim.js: the chosen method run with the ADC and the DPWM, and the limit cycle's diagnosis) and the
// delivery file (m2-delivery.js). The page only reads the fields and draws; every number comes from those three modules.
import { t, num, LANG } from "/assets/pcl/i18n.js";
import { el, canvasPlot, panel, line, hline, vline, scopeCharts, bucketsOf, valueAt } from "/assets/notes/widgets/common.js";
import { css, niceStep, trimZeros } from "/assets/pcl/plot.js";
import { download, readText } from "/assets/lua/lab-files.js";
import { compareMethods, bodeOf, COURSE_2P2Z } from "./m2-core.js";
import { simulateDigital } from "./m2-sim.js";
import * as M2D from "./m2-delivery.js";

const $ = id => document.getElementById(id);
const DEBOUNCE = 250;
const ORDER = ["matched", "tustin", "prewarp", "backward", "forward"];     // the page's, the course's method first (METHODS has its own)
const COLORS = { continuous: "--running", matched: "--loop", tustin: "--plant", prewarp: "--vds", backward: "--margin", forward: "--bad" };
const DASHES = { continuous: [2, 3], matched: [], tustin: [7, 4], prewarp: [2, 4], backward: [9, 3, 2, 3], forward: [13, 5] };
const CSS_STYLE = { continuous: "dotted", matched: "solid", tustin: "dashed", prewarp: "dotted", backward: "dashed", forward: "dashed" };

const fmt = v => num(String(v));
const fix = (v, d) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : fmt((+v.toFixed(d) === 0 ? 0 : v).toFixed(d)));
const hz = f => (f === null || !Number.isFinite(f) ? "—" : f >= 1e3 ? fix(f / 1e3, f < 1e4 ? 2 : 1) + " kHz" : fix(f, 0) + " Hz");
const methodName = m => t("m2.method." + m);

const adcVmax = M2D.LIMITS.adcVmax[0];  // no field of its own: the contract fixes the ADC's full scale
let cmp = null, bode = null, sim = null, shownCurves = new Set(["continuous", ...ORDER]);
let dirty = false;       // notes typed and not yet saved (as on M4's page)

// ---- the fields ----

const number = text => (text.trim() === "" ? NaN : Number(text.trim().replace(",", ".")));
// a field's value times scale; a field filled from a file, and not edited since, gives the file's exact number
function fieldValue(id, scale = 1) {
  const input = $(id);
  return input.dataset.exact !== undefined && input.value === input.dataset.shown ? Number(input.dataset.exact) : number(input.value) * scale;
}
function fill(id, value, scale = 1) {
  const input = $(id);
  input.value = value === null ? "" : String(+(value / scale).toPrecision(12));
  input.dataset.shown = input.value;
  if (value === null) delete input.dataset.exact; else input.dataset.exact = String(value);
}
function choose(id, value) {
  const select = $(id), v = value === null ? "off" : String(value);
  if (![...select.options].some(o => o.value === v)) select.append(el("option", { value: v, text: v }));
  select.value = v;
}
const bitsOf = id => ($(id).value === "off" ? null : Number($(id).value));
function bad(id, key, ...args) {
  const error = new Error(t(key, ...args));
  error.field = id;
  throw error;
}

function frequencySettings() {
  const fs = fieldValue("fs", 1000);
  const [fsLo, fsHi] = M2D.LIMITS.fs;
  if (!(fs >= fsLo && fs <= fsHi)) bad("fs", "m2.err.fs", fsLo / 1000, fsHi / 1000);
  let prewarpHz = null;
  if ($("prewarp").value.trim() !== "") {
    prewarpHz = fieldValue("prewarp");
    if (!(Number.isFinite(prewarpHz) && prewarpHz > 0)) bad("prewarp", "m2.err.prewarp");
  }
  return { fs, delay: Number($("delay").value), prewarpHz };
}
function timeSettings() {
  const duration = fieldValue("duration", 1e-3);
  const [dLo, dHi] = M2D.LIMITS.duration, [vLo, vHi] = M2D.LIMITS.stepTo;
  if (!(duration >= dLo && duration <= dHi)) bad("duration", "m2.err.duration", dHi * 1000);
  let stepTime = null, stepTo = null;
  if ($("step").checked) {
    stepTime = fieldValue("step-time", 1e-3);
    stepTo = fieldValue("step-to");
    if (!(Number.isFinite(stepTime) && stepTime >= 0)) bad("step-time", "m2.err.steptime");
    if (!(stepTo >= vLo && stepTo <= vHi && stepTo <= adcVmax)) bad("step-to", "m2.err.stepto", Math.min(vHi, adcVmax));
  }
  return { method: $("method").value, duration, stepTime, stepTo, adcBits: bitsOf("adc"), adcVmax, dpwmBits: bitsOf("dpwm"),
    refOnCode: $("refcode").checked, ditherM: Number($("dither").value) };
}
const allSettings = () => ({ ...frequencySettings(), ...timeSettings() });

function showError(box, fields, error) {
  for (const id of fields) $(id).removeAttribute("aria-invalid");
  $(box).hidden = !error;
  $(box).textContent = error ? (error.field ? error.message : t("m2.err.model", error.message)) : "";
  if (error && error.field) $(error.field).setAttribute("aria-invalid", "true");
}

// ---- section 1: the table ----

function renderController() {
  const c = COURSE_2P2Z;
  $("controller").textContent = t("m2.controller", hz(c.fz1), hz(c.fz2), hz(c.fp));
}

function cell(label, text, attrs = {}) { return el("td", { role: "cell", "data-label": label, text, ...attrs }); }

function renderTable() {
  const box = $("table");
  if (!cmp) { box.replaceChildren(); $("continuous").textContent = ""; return; }
  const heads = ["method", "closed", "rho", "fc", "pm", "gm", "fgm"].map(k => t("m2.col." + k));
  const rows = ORDER.map(id => cmp.methods.find(m => m.method === id)).map(m => {
    const name = el("th", { scope: "row", role: "rowheader", text: methodName(m.method) });
    const classes = [m.method === $("method").value ? "chosen" : "", m.ok && !m.stable ? "unstable" : ""].filter(Boolean).join(" ");
    if (!m.ok) return el("tr", { role: "row", class: classes }, name,
      el("td", { role: "cell", class: "m2-wide", colspan: 6, "data-label": heads[1], text: t(cmp.prewarpHz >= cmp.fs / 2 && m.method === "prewarp" ? "m2.nomethod.prewarp" : "m2.nomethod") }));
    const margin = (label, text) => cell(label, text, { class: "m2-margin", title: m.stable ? undefined : t("m2.unstable.margins") });
    return el("tr", { role: "row", class: classes }, name,
      cell(heads[1], t(m.stable ? "m2.stable" : "m2.unstable"), { class: "m2-stab" }),
      cell(heads[2], fix(m.rho, 5), { class: "m2-stab" }),
      margin(heads[3], hz(m.fc)), margin(heads[4], m.pm === null ? "—" : fix(m.pm, 1) + "°"),
      margin(heads[5], m.gm === null ? "—" : fix(m.gm, 1) + " dB"), margin(heads[6], hz(m.gmFreq)));
  });
  box.replaceChildren(el("table", { class: "m2-table", role: "table" },
    el("caption", { text: t("m2.table.caption", hz(cmp.fs), cmp.delay) }),
    el("thead", { role: "rowgroup" }, el("tr", { role: "row" }, ...heads.map(h => el("th", { scope: "col", role: "columnheader", text: h })))),
    el("tbody", { role: "rowgroup" }, ...rows)));
  const c = cmp.continuous, unstable = cmp.methods.filter(m => m.ok && !m.stable);
  const text = [t("m2.continuous", hz(c.fc), c.pm === null ? "—" : fix(c.pm, 1) + "°", cmp.prewarpHz === null ? "—" : hz(cmp.prewarpHz))];
  if (unstable.length) text.push(t("m2.unstable.list", unstable.map(m => methodName(m.method)).join(", ")));
  if (cmp.methods.some(m => m.ok && m.marginAmbiguous)) text.push(t("m2.ambiguous"));
  $("continuous").textContent = text.join(" ");
}

// ---- section 1: the Bode chart ----

let bodePlot = null;
const curvesOf = () => {
  if (!bode) return [];
  const list = [{ id: "continuous", curve: bode.continuous.loop }, ...ORDER.map(id => bode.methods.find(m => m.method === id)).filter(m => m.ok).map(m => ({ id: m.method, curve: m.loop }))];
  return list.filter(c => shownCurves.has(c.id));
};
function drawBodeChart(g, w, h, pointer) {
  const list = curvesOf();
  if (!list.length) { g.fillStyle = css("--muted"); g.fillText(t(bode ? "m2.bode.none" : "m2.bode.fix"), 12, 24); return; }
  const left = 48, right = 12, top = 22, gap = 34, bottom = 22, width = w - left - right;
  const magH = (h - top - gap - bottom) * 0.55, phH = h - top - gap - bottom - magH;
  const bounds = (key, step, lo, hi) => {
    let min = Infinity, max = -Infinity;
    for (const { curve } of list) for (const v of curve[key]) if (Number.isFinite(v)) { if (v < min) min = v; if (v > max) max = v; }
    return [Math.max(Math.floor(min / step) * step, lo), Math.min(Math.ceil(max / step) * step, hi)];
  };
  const [dbLo, dbHi] = bounds("db", 20, -80, 100), [phLo, phHi] = bounds("phase", 90, -630, 180);
  const every = (lo, hi, step) => Array.from({ length: Math.floor((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
  const freqs = bode.freqs, x = { min: freqs[0], max: freqs[freqs.length - 1], log: true, format: f => (f >= 1e3 ? fmt(f / 1e3) + " kHz" : fmt(f) + " Hz") };
  const mag = panel(g, { left, top, width, height: magH }, x, { min: dbLo, max: dbHi, ticks: every(dbLo, dbHi, dbHi - dbLo > 100 ? 40 : 20), format: v => fmt(v) + " dB", label: t("m2.bode.mag") }, { xLabels: false });
  const ph = panel(g, { left, top: top + magH + gap, width, height: phH }, x, { min: phLo, max: phHi, ticks: every(phLo, phHi, phHi - phLo > 360 ? 180 : 90), format: v => fmt(v) + "°", label: t("m2.bode.phase") });
  hline(g, mag, 0);
  if (phLo <= -180) hline(g, ph, -180);
  for (const { id, curve } of list) for (const [p, ys] of [[mag, curve.db], [ph, curve.phase]]) line(g, p, freqs, ys, { color: COLORS[id], width: id === "matched" ? 2.2 : 1.6, dash: DASHES[id] });
  if (pointer && pointer.x >= left && pointer.x <= left + width) {
    const i = Math.round((pointer.x - left) / width * (freqs.length - 1));
    vline(g, mag, freqs[i], "--cursor", []); vline(g, ph, freqs[i], "--cursor", []);
    $("readout").textContent = `${hz(freqs[i])} · ` + list.map(({ id, curve }) => `${curveName(id)}: ${fix(curve.db[i], 1)} dB, ${fix(curve.phase[i], 0)}°`).join(" · ");
  }
}
const curveName = id => (id === "continuous" ? t("m2.curve.continuous") : methodName(id));

function makeCurveSwitches() {
  for (const id of ["continuous", ...ORDER]) {
    const input = el("input", { type: "checkbox", id: "curve-" + id, checked: true,
      onchange: e => { if (e.target.checked) shownCurves.add(id); else shownCurves.delete(id); bodePlot.render(); } });
    $("curves").append(el("label", { class: "sw" }, input, el("i", { "aria-hidden": "true", style: `border-top-color:var(${COLORS[id]});border-top-style:${CSS_STYLE[id]}` }),
      el("span", { text: curveName(id) })));
  }
}

function updateFrequency() {
  for (const button of document.querySelectorAll("[data-fs]")) button.setAttribute("aria-pressed", String(Number(button.dataset.fs) * 1000 === fieldValue("fs", 1000)));
  try {
    const s = frequencySettings();
    const args = { fs: s.fs, delay: s.delay, prewarpHz: s.prewarpHz ?? undefined };
    cmp = compareMethods(args);
    bode = bodeOf(args);
    showError("freq-error", ["fs", "prewarp"], null);
  } catch (error) {
    cmp = bode = null;
    showError("freq-error", ["fs", "prewarp"], error);
  }
  renderTable();
  $("readout").textContent = t("m2.readout.hint");
  bodePlot.label(cmp ? t("m2.bode.aria", hz(cmp.fs), cmp.delay) : t("m2.bode.fix"));
  bodePlot.render();
  return !!cmp;
}

// ---- section 2: the run ----

const x = { min: 0, max: 10, step: 1, trigger: null, label: v => fmt(trimZeros(v.toFixed(3))) + " ms", cursor: v => fmt(v.toFixed(3)) + " ms" };
let time = [], dev = [], ref = [], duty = [], charts = null, voutChart = null;   // voutChart: its unit is mV, or V for a large deviation

function makeCharts() {
  const series = (label, color, values, read, held, style) => ({ label, color, style,
    data: (x0, x1, width) => (sim ? bucketsOf(time, values(), time.length, x0, x1, width) : { buckets: [], min: 0, max: 0 }),
    at: v => (sim ? valueAt(time, values(), v, time.length, held) : NaN), read });
  const mv = v => fix(v, voutChart.unit === "V" ? 4 : 2) + " " + voutChart.unit;
  voutChart = { height: 260, aria: t("m2.chart.vout"), unit: "mV", mode: "detail" };
  charts = scopeCharts($("time-charts"), { x, lang: LANG, charts: [
    Object.assign(voutChart, { series: [series(t("m2.series.vout"), "--vout", () => dev, mv, false), series(t("m2.series.ref"), "--vref", () => ref, mv, true, { dash: [5, 4] })] }),
    { height: 200, aria: t("m2.chart.duty"), unit: "", mode: "detail",
      series: [series(t("m2.series.duty"), "--hg", () => duty, v => fix(v, 5), true)] },
  ] });
}

function setView() {
  if (!sim) return;
  const end = sim.n * sim.T * 1000, view = $("view").value;
  x.min = view === "all" ? 0 : Math.max(0, end - Number(view));
  x.max = end + 0.03 * (end - x.min);       // room for the label of the last division
  x.step = niceStep(end - x.min, window.matchMedia("(max-width: 640px)").matches ? 4 : 8);
  const k = sim.stepInRun ? sim.kStep * sim.T * 1000 : null;
  x.trigger = k;
  charts.render();
}

const yesNo = v => (v === null || v === undefined ? "—" : t(v ? "m2.yes" : "m2.no"));
const mvText = v => (v === null ? "—" : Math.abs(v) >= 1000 ? fix(v / 1000, 3) + " V" : fix(v, v !== 0 && Math.abs(v) < 0.01 ? 5 : 3) + " mV");

function renderDiagnosis() {
  const d = sim.diagnosis, p = d.peterchev;
  const verdict = $("diag-verdict");
  verdict.textContent = t("m2.diag." + (d.limitCycle === null ? "inconclusive" : d.limitCycle ? "cycle" : "rest"), t("m2.why.status." + d.status));
  verdict.className = "m2-verdict " + (d.limitCycle === null ? "warn" : d.limitCycle ? "bad" : "ok");
  const rows = [
    ["m2.d.status", t("m2.status." + d.status)],
    ["m2.d.cycle", d.limitCycle === null ? t("m2.inconclusive") : yesNo(d.limitCycle)],
    ["m2.d.pp", d.ppMv === null ? "—" : mvText(d.ppMv)],
    ["m2.d.span", d.codeSpan === null ? "—" : fmt(d.codeSpan)],
    ["m2.d.period", d.periodSamples ? t("m2.d.period.value", d.periodSamples, hz(d.periodHz)) : "—"],
    ["m2.d.qadc", mvText(d.qAdcMv)],
    ["m2.d.qdpwm", d.qDpwmMv === null ? "—" : sim.ditherM > 1 ? t("m2.d.effective", mvText(d.qDpwmMv), mvText(d.qDpwmEffMv)) : mvText(d.qDpwmMv)],
    ["m2.d.qdpwmg0", d.qDpwmG0Mv === null ? "—" : sim.ditherM > 1 ? t("m2.d.effective", mvText(d.qDpwmG0Mv), mvText(d.qDpwmEffG0Mv)) : mvText(d.qDpwmG0Mv)],
    ["m2.d.raw", p ? yesNo(p.rawCondition1) : t("m2.d.needsboth")],
    ["m2.d.eff", p ? yesNo(p.effectiveCondition1) : t("m2.d.needsboth")],
    ["m2.d.zero", yesNo(d.zeroErrorBin)],
    ["m2.d.window", t("m2.d.window.value", fix(d.windowStart * sim.T * 1000, 2), fix(sim.n * sim.T * 1000, 2))],
  ];
  $("diag").replaceChildren(...rows.flatMap(([k, v]) => [el("dt", { text: t(k) }), el("dd", { text: v })]));
}

function updateTime() {
  const fields = ["method", "duration", "step-time", "step-to"];
  sim = null;
  try {
    const s = timeSettings();
    if (!cmp) { showError("time-error", fields, null); }
    else {
      const m = cmp.methods.find(o => o.method === s.method);
      if (!m.ok) bad("method", "m2.nomethod");
      sim = simulateDigital({ b: m.b, a: m.a, fs: cmp.fs, delay: cmp.delay, duration: s.duration, stepTime: s.stepTime, stepTo: s.stepTo,
        adcBits: s.adcBits, adcVmax: s.adcVmax, dpwmBits: s.dpwmBits, refOnCode: s.refOnCode, ditherM: s.ditherM });
      showError("time-error", fields, null);
    }
  } catch (error) { showError("time-error", fields, error); }
  $("time-results").hidden = !sim;
  if (sim) {
    time = Array.from(sim.t, v => v * 1000);
    const volts = sim.vout.some(v => Math.abs(v - sim.vref) >= 1), scale = volts ? 1 : 1000;
    voutChart.unit = volts ? "V" : "mV";
    dev = Array.from(sim.vout, v => (v - sim.vref) * scale);
    ref = Array.from(sim.ref, v => (v - sim.vref) * scale);
    duty = Array.from(sim.d);
    charts.label(0, t("m2.chart.vout.summary", fmt(sim.vref), sim.diagnosis.ppMv === null ? "—" : mvText(sim.diagnosis.ppMv)));
    renderDiagnosis();
    setView();
  }
  return !!sim;
}

function renderSummary() {
  const m = cmp && cmp.methods.find(o => o.method === $("method").value);
  $("summary").textContent = !m || !m.ok ? t("m2.summary.error")
    : t("m2.summary", methodName(m.method), t(m.stable ? "m2.stable" : "m2.unstable"), fix(m.rho, 5),
      !sim ? "—" : sim.diagnosis.limitCycle === null ? t("m2.inconclusive") : yesNo(sim.diagnosis.limitCycle));
}

function syncFields() {
  for (const id of ["step-time-field", "step-to-field"]) $(id).hidden = !$("step").checked;
}
function update(frequency = true) {
  syncFields();
  let shown = !!cmp;
  if (frequency) shown = updateFrequency(); else renderTable();
  shown = updateTime() && shown;
  renderSummary();
  return shown;
}
let timer = null, pending = false;
function schedule(frequency, now = false) {
  $("verdict").replaceChildren();                // what was said of an opened file no longer holds for the screen
  $("verdict").className = "verdict";
  pending ||= frequency;
  clearTimeout(timer);
  timer = setTimeout(() => { const f = pending; pending = false; update(f); }, now ? 0 : DEBOUNCE);
}

// ---- section 3: the file ----

function countNotes() { $("notes-count").textContent = t("m2.notes.count", $("notes").value.length, M2D.MAX_NOTES); }

function say(kind, text, list = []) {
  const box = $("verdict");
  box.className = "verdict " + kind;
  box.replaceChildren(el("p", { text }), ...(list.length ? [el("ul", {}, ...list.map(item => el("li", { text: item })))] : []));
}

function save() {
  let settings;
  try { settings = allSettings(); } catch (error) { say("bad", t("m2.save.failed", error.message)); return; }
  const out = M2D.build({ settings, notes: $("notes").value });
  if (!out.ok) { say("bad", t("m2.save.failed", out.error)); return; }
  download(out.fileName, "application/json", out.text);
  dirty = false;
  say("ok", t("m2.save.done", out.fileName));
}

function apply(s) {
  fill("fs", s.fs, 1000); fill("prewarp", s.prewarpHz); fill("duration", s.duration, 1e-3);
  $("delay").value = String(s.delay);
  $("method").value = s.method;
  choose("adc", s.adcBits); choose("dpwm", s.dpwmBits); choose("dither", s.ditherM);
  $("refcode").checked = s.refOnCode;
  $("step").checked = s.stepTime !== null;
  if (s.stepTime !== null) { fill("step-time", s.stepTime, 1e-3); fill("step-to", s.stepTo); }
}

async function openFile() {
  const file = $("file").files[0];
  $("file").value = "";
  if (!file) return;
  const read = await readText(file);
  if (read.why) { say("bad", t("m2.why." + (read.why === "big" ? "big" : "json"))); return; }
  const parsed = M2D.parse(read.text);
  if (!parsed.ok) { say("bad", t("m2.why." + parsed.why)); return; }
  const data = parsed.data, checked = M2D.verify(parsed);
  if (!checked.ok) { say("bad", t("m2.verify.failed", checked.error)); return; }   // the page keeps its fields and notes
  const notes = $("notes").value;
  if (notes.trim() && notes !== data.notes && !window.confirm(t("m2.open.replace"))) return;
  apply(data.settings);
  $("notes").value = data.notes;
  dirty = false;
  countNotes();
  clearTimeout(timer); pending = false;
  const shown = update();
  const list = [];
  const chosen = checked.recomputed.frequency.methods.find(m => m.method === data.settings.method);
  if (chosen && chosen.ok && chosen.stable === false) list.push(t("m2.warn.unstable", methodName(chosen.method), fix(chosen.rho, 5)));
  if (checked.recomputed.time.limitCycle === null) list.push(t("m2.warn.inconclusive", t("m2.status." + checked.recomputed.time.status)));
  if (!checked.matches) say("bad", t("m2.verify.differ", file.name), checked.diffs.concat(list));
  else if (shown) say("ok", t("m2.verify.match", file.name), list);
  else say("bad", t("m2.verify.screen", file.name), list);
}

function fillSheet() {
  let s = null;
  try { s = allSettings(); } catch (error) { /* a field to fix: the sheet keeps the notes */ }
  const rows = s ? M2D.SETTING_KEYS.map(k => [k, s[k] === null ? "—" : String(s[k])]) : [];
  $("sheet").replaceChildren(el("h2", { text: t("m2.sheet.settings") }), el("dl", { class: "m2-dl" }, ...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })])),
    el("h2", { text: t("m2.notes") }), el("pre", { text: $("notes").value || "—" }));
}

// ---- start ----

function main() {
  const options = (id, values, value, off) => {
    if (off) $(id).append(el("option", { value: "off", text: t("m2.off") }));
    for (const v of values) $(id).append(el("option", { value: v, text: String(v) }));
    $(id).value = String(value);
  };
  options("adc", [8, 10, 11, 12, 13, 14, 16], 12, true);
  options("dpwm", [8, 9, 10, 11, 12, 13, 14, 15, 16], 12, true);
  options("dither", [1, 2, 4, 8, 16, 32, 64], 1, false);
  renderController();
  makeCurveSwitches();
  bodePlot = canvasPlot($("bode"), { height: 420, hover: true, draw: drawBodeChart });
  makeCharts();
  for (const id of ["fs", "prewarp"]) $(id).addEventListener("input", () => schedule(true));
  for (const id of ["duration", "step-time", "step-to"]) $(id).addEventListener("input", () => schedule(false));
  $("delay").addEventListener("change", () => schedule(true, true));
  for (const id of ["method", "adc", "dpwm", "dither", "refcode", "step"]) $(id).addEventListener("change", () => schedule(false, true));
  for (const button of document.querySelectorAll("[data-fs]")) button.addEventListener("click", () => { fill("fs", Number(button.dataset.fs) * 1000, 1000); schedule(true, true); });
  $("view").addEventListener("change", setView);
  $("notes").addEventListener("input", () => { dirty = true; countNotes(); });
  $("save").addEventListener("click", save);
  $("open").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", openFile);
  $("print").addEventListener("click", () => window.print());
  window.addEventListener("beforeprint", fillSheet);
  window.addEventListener("beforeunload", e => { if (dirty) e.preventDefault(); });
  countNotes();
  update();
}
main();
