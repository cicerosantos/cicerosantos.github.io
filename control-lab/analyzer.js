// The frequency-response analyzer, /control-lab/analyzer/: F2 (the open-loop test of the page's buck, like a network analyzer) and F3 (the fit of a model to
// the accepted points), a sister of the control lab's simulator, with the same buck. The measurement runs in a Web Worker (analyzer-worker.js, which loads
// analyzer-core.js at its versioned URL), one point after another with its progress, and the Stop button kills it, keeping what it had finished. A
// point measured with the duty saturated or the inductor's current at zero is shown, marked, and left out of the fit. The fit (core/fit.js) runs here: it is
// a few milliseconds. The reference curve is analyzer-model.js's, behind a switch that starts off. The texts follow the page's language (i18n.js).
// The delivery file (analyzer-delivery.js): saved after a finished measurement, with the fit if there is one. Opening one fills the form from it, measures again
// with ITS settings and fits again with ITS structure and start values (verify), and says whether the points and the fit are the file's. A printable sheet
// (the settings of the test and the start values of the fit, which a printout of the forms would lose) goes with the charts, the table and the fit.
import { t, int, LOCALE } from "/assets/pcl/i18n.js";
import { el, css, canvasPlot, panel, line, niceRange, decade, num } from "/assets/notes/widgets/common.js";
import { axisFor, breaks } from "/assets/pcl/phase.js";
import { LIMITS, operatingPoint, parseList, listText, checkSettings, uniquePoints } from "./analyzer-core.js";
import { caseSpec, caseAnalyzerDefaults } from "./cases.js";
import { referenceAt, modelPhase, onModelBranch } from "./analyzer-model.js";
import { fitModel, modelResponse } from "./core/fit.js";
import { download, readText } from "/assets/lua/lab-files.js";
import { LAB_VERSION } from "./delivery.js";
import { read as readM1, caseHash, openIdentity } from "./m1-delivery.js";
import { mountM1, startCase } from "./m1-panel.js";
import { mountCase } from "./case-view.js";
import { sameCase } from "./m1-case.js";
import { quantity, microseconds } from "./design-input.js";
import { build, parse, comparePoints, compareFit, fitOf, guessOf, plantHashOk, ownAnswer, checksFile } from "./analyzer-delivery.js";

const $ = id => document.getElementById(id);
const GUESS = { k: 20, f0: 4000, q: 5, zero: 500e3, delay: 5 };   // the starting values of the fit: the guess of the notes' model-fitting, not the answer
const fix = (v, d) => num(v.toFixed(d));
const sig = (v, d = 4) => num(String(Number(v.toPrecision(d))));
const hzText = f => (f >= 1e3 ? `${sig(f / 1e3, 4)} kHz` : `${sig(f, 4)} Hz`);

// ---- state ----
// the case the page is on (m1-case.js): ?case=N, else the stored case, else case 0; a file of another case opened here measures on its own case's plant until the page is reloaded
const START = startCase();
let caseId = START.caseId, casesVersion = START.casesVersion;
const anDefaults = () => caseAnalyzerDefaults(caseId);
let spec = null, op = null;
let points = [];              // the measured points, in the order the worker sent them: { f, amp, db, deg, ilMin, ok, reasons }
let shown = [];              // the same, in order of frequency, with the continuous phase (phase) and the model at f (ref)
let fit = null;               // the last fit: { result, guess, curve: { f, db, phase } } or null (cleared with the points)
let worker = null, running = false, workerReady = null;
// the run on its way: { id (sent to the worker, which writes it on every answer), want (the opened file it checks, expected when it was sent: its token with it) }.
// An answer of another run is dropped, and a finished run is checked against a file only while that same file is the one awaited (A.json's run is never B.json's).
let job = null, jobs = 0;
let ranInput = anDefaults().input, runPoints = [], merged = 0;   // what the points on the page were measured over (the select is for the next run)
let ranSettings = null, complete = false;   // the settings of the run on the page, and whether it finished (a file is saved only then)
let m1 = null;                // the M1 panel (m1-panel.js)
let banner = null;            // the active case's banner (case-view.js)
let viaFile = false;          // the run on the page is the check of an opened file: it is not offered to the M1 file as the student's part
let openedAt = null;          // when the opened file was read, for the printout
let expected = null;          // an opened delivery (parse's file, with its name): said about the run that finishes with its own settings

// ---- the settings, from the form ----
const number = text => (/^\s*(\d+(?:\.\d*)?|\.\d+)(e-?\d+)?\s*$/i.test(text) ? Number(text) : NaN);
function readSettings() {
  const amp = number($("amp").value);
  const parsed = parseList($("freqs").value, amp);
  if (!parsed) return { error: { key: "list" } };
  const { points: list, merged: same } = uniquePoints(parsed);
  const periods = number($("periods").value), wait = number($("wait").value) / 1e3, seed = number($("seed").value);
  const checked = checkSettings({ points: list, periods, wait, window: $("window").value, input: $("input").value, quantize: $("quantize").checked, noise: $("noise").checked, seed }, 1 / op.T);
  return checked.settings ? { ...checked, merged: same } : checked;
}
function errorText({ key, ...x }) {
  const k = "an.err." + key;
  switch (key) {
    case "points": return t(k, x.limit);
    case "freq": return t(k, num(String(x.f)), int(x.from), int(x.to));
    case "amp": return t(k, num(String(x.from)), num(String(x.to)));
    case "periods": return t(k, x.from, x.to);
    case "wait": return t(k, x.from, x.to);
    case "long": return t(k, num(String(x.f)), int(x.limit));
    default: return t(k);
  }
}
// ---- the advanced settings: which of them differ from the defaults, said outside the block ----
// text of each advanced field as the defaults have it; a field the form cannot read counts as changed
const advChanges = () => {
  const d = anDefaults();
  const out = [], amp = number($("amp").value), list = parseList($("freqs").value, amp);
  const base = listText(d.points, d.amp);
  if (!list || listText(list, d.amp) !== base) out.push(t("an.adv.list"));
  if (amp !== d.amp) out.push(t("an.adv.amp", $("amp").value.trim() || "?"));
  if (number($("periods").value) !== d.periods) out.push(t("an.adv.periods", $("periods").value.trim() || "?"));
  if (number($("wait").value) !== d.wait * 1e3) out.push(t("an.adv.wait", $("wait").value.trim() || "?"));
  if ($("window").value !== d.window) out.push(t("an.adv.window", t("an.window." + $("window").value).toLowerCase()));
  return out;
};
function syncAdvanced(open = false) {
  const changes = advChanges();
  $("adv-line").hidden = !changes.length;
  $("adv-text").textContent = changes.length ? t("an.adv.changed", changes.join(", ")) : "";
  if (open && changes.length) $("adv").open = true;
}
function restoreAdvanced() {
  const d = anDefaults();
  $("freqs").value = listText(d.points, d.amp);
  $("amp").value = String(d.amp); $("periods").value = String(d.periods); $("wait").value = String(d.wait * 1e3); $("window").value = d.window;
  showError("test-error", ""); syncAdvanced(); $("freqs").focus();
}
function showError(id, text) { const p = $(id); p.hidden = !text; p.textContent = text || ""; }

// ---- the worker ----
const resolve = path => (import.meta.resolve ? import.meta.resolve(path) : new URL(path, import.meta.url).href);
const importMap = () => {
  try { return JSON.parse(document.querySelector('script[type="importmap"]').textContent).imports || {}; } catch (error) { return {}; }
};
function startWorker() {
  const url = new URL(resolve("/control-lab/analyzer-worker.js"), location.href);
  url.searchParams.set("loader", resolve("/control-lab/graph-loader.js"));
  worker = new Worker(url);
  workerReady = new Promise(done => {
    const mine = worker;   // a worker that is no longer the page's (killed by a stop) is not heard
    worker.onmessage = ({ data }) => { if (data.ready) done(); else if (worker === mine) onMessage(data); };
    worker.onerror = event => { event.preventDefault?.(); if (worker === mine) onMessage({ error: event.message || "worker", job: job && job.id }); };
  });
  worker.postMessage({ op: "prepare", map: importMap() });
}
function setRunning(on) {
  running = on;
  // Keep keyboard focus on Measure. run() already ignores a second submission.
  $("run").setAttribute("aria-disabled", String(on));
  if (!on && document.activeElement === $("stop")) $("run").focus();
  $("stop").disabled = !on;
  $("fit").disabled = on;   // a fit made over the points so far would be saved with the finished run
  $("progress").hidden = !on;
}
function onMessage(m) {
  if (!ownAnswer(job, m)) return;   // an answer of a run that is not the one on its way (ownAnswer: one with no job is a failure to load, the waiting run's)
  if (m.point) {
    points.push(m.point);
    const next = Math.min(m.index + 1, m.count - 1);   // the point being measured now
    $("status").textContent = t("an.status.running", next + 1, m.count, hzText(runPoints[next].f));
    $("progress").value = (m.index + 1) / m.count;
    redraw();
  } else if (m.done) finish("done");
  else if (m.error) finish("failed", m.error);
}
function finish(how, text) {
  const ran = job;
  job = null;
  setRunning(false);
  const bad = points.filter(p => !p.ok).length;
  $("status").textContent = (how === "done" ? t("an.status.done", points.length, bad) + (merged ? " " + t("an.status.merged", merged) : "") : how === "stopped" ? t("an.status.stopped", points.length) : t("an.status.failed", text));
  if (how !== "done") { worker?.terminate(); worker = null; }
  complete = how === "done";
  redraw();
  syncFiles(ran ? ran.mark : null);   // the part goes into the set only if the set is still the one the run began on (m1-panel.js offer)
  if (checksFile(ran, expected)) verify(how);
}
// fromFile: an opened delivery, whose settings (already checked by parse) are the run's; else the form's
async function run(fromFile = null) {
  if (running) return;
  const checked = fromFile ? { settings: fromFile.settings, merged: 0 } : readSettings();
  showError("test-error", checked.error ? errorText(checked.error) : "");
  if (checked.error && ["list", "freqs", "points", "freq", "amp", "periods", "wait", "long"].includes(checked.error.key)) $("adv").open = true;   // the field to fix is in the block
  if (checked.error) return;
  if (!fromFile) { expected = null; hideVerdict(); }
  viaFile = !!fromFile;
  complete = false; ranSettings = checked.settings; syncFiles();
  points = []; fit = null; showFit(); ranInput = checked.settings.input; runPoints = checked.settings.points; merged = checked.merged;
  setRunning(true); $("progress").value = 0;
  const mine = { id: ++jobs, want: fromFile ? expected : null, mark: m1 ? m1.mark() : null };   // mark: the M1 set shown when the run began
  job = mine;
  $("status").textContent = t("an.status.loading");
  redraw();
  if (!worker) startWorker();
  await workerReady;
  if (!running || job !== mine) return;   // stopped, or another run began, while the worker was loading
  $("status").textContent = t("an.status.running", 1, checked.settings.points.length, hzText(checked.settings.points[0].f));
  worker.postMessage({ op: "run", job: mine.id, map: importMap(), caseId, spec, settings: checked.settings });
}
function stop() { if (running) finish("stopped"); }

// ---- the points to show: by frequency, each phase on the model's turn (onModelBranch: a sparse list, 1k and 50k, is hundreds of degrees apart) ----
function arrange() {
  const input = ranInput;
  shown = [...points].sort((a, b) => a.f - b.f).map(p => ({ ...p, phase: onModelBranch(p.deg, p.f, op, input), ref: { ...referenceAt(p.f, op, input), phase: modelPhase(p.f, op, input) } }));
}

// ---- the table ----
function drawTable() {
  const ref = $("show-ref").checked, table = $("table");
  table.replaceChildren();
  if (!shown.length) { table.append(el("caption", { text: t("an.empty") })); return; }
  const cols = ["f", "amp", "db", "deg", ...(ref ? ["ddb", "ddeg"] : []), "status"];
  table.append(el("thead", {}, el("tr", {}, ...cols.map(c => el("th", { scope: "col", text: t("an.col." + c) })))));
  const body = el("tbody");
  for (const p of shown) {
    const cells = [num(String(Number(p.f.toFixed(1)))), num(String(p.amp)), fix(p.db, 2), fix(p.phase, 1)];
    if (ref) cells.push(fix(p.db - p.ref.db, 2), fix(p.phase - p.ref.phase, 1));
    cells.push(p.ok ? t("an.row.ok") : p.reasons.map(r => t("an.row." + r)).join(", "));
    body.append(el("tr", { class: p.ok ? "" : "rejected" }, ...cells.map(c => el("td", { text: c }))));
  }
  table.append(body);
}

// ---- the charts ----
const COLORS = { points: "--vout", rejected: "--bad", model: "--vref", fit: "--il" };
let charts = null;
function xRange() {
  const fs = shown.map(p => p.f);
  const lo = fs.length ? Math.min(...fs) : 500, hi = fs.length ? Math.max(...fs) : 15000;
  return { min: Math.max(1, lo / 1.3), max: Math.min(0.5 / op.T, hi * 1.3) };
}
function curves() {
  const out = [];
  if ($("show-ref").checked) {
    const fs = logGrid();
    out.push({ key: "model", f: fs, db: fs.map(f => referenceAt(f, op, ranInput).db), phase: fs.map(f => modelPhase(f, op, ranInput)), dash: [6, 4] });
  }
  if (fit) out.push({ key: "fit", ...fit.curve, dash: [] });
  return out;
}
const logGrid = () => { const { min, max } = xRange(); return Array.from({ length: 240 }, (_, i) => min * (max / min) ** (i / 239)); };
function rings(g, p, xs, ys, color) {
  g.save(); g.lineWidth = 1.8; g.strokeStyle = css(color); g.fillStyle = css("--panel");
  p.clip(() => xs.forEach((x, i) => { g.beginPath(); g.arc(p.X(x), p.Y(ys[i]), 3.2, 0, 2 * Math.PI); g.fill(); g.stroke(); }));
  g.restore();
}
function crosses(g, p, xs, ys, color) {
  g.save(); g.lineWidth = 1.8; g.strokeStyle = css(color);
  p.clip(() => xs.forEach((x, i) => { const px = p.X(x), py = p.Y(ys[i]); g.beginPath(); g.moveTo(px - 3.5, py - 3.5); g.lineTo(px + 3.5, py + 3.5); g.moveTo(px + 3.5, py - 3.5); g.lineTo(px - 3.5, py + 3.5); g.stroke(); }));
  g.restore();
}
function chart(kind) {
  const plot = canvasPlot($("charts"), { height: kind === "gain" ? 230 : 250, draw: (g, w, h) => {
    const top = 24, bottom = kind === "phase" ? 42 : 8, box = { left: 46, top, width: w - 46 - 12, height: h - top - bottom };
    const range = xRange(), cv = curves();
    const val = p => (kind === "gain" ? p.db : p.phase), key = c => (kind === "gain" ? c.db : c.phase);
    const all = [...shown.map(val), ...cv.flatMap(key)].filter(Number.isFinite);
    let y;
    if (kind === "gain") { const [lo, hi] = niceRange(all.length ? Math.min(...all) : 0, all.length ? Math.max(...all) : 50, 5); y = { min: lo, max: hi, format: v => num(String(v)) }; }
    else y = { ...axisFor(all), format: v => num(String(v)) };
    const p = panel(g, box, { min: range.min, max: range.max, log: true, format: f => decade(f) }, y, { xLabels: false });
    g.fillStyle = css("--muted"); g.textAlign = "left";
    g.fillText(t(kind === "gain" ? "an.axis.gain" : "an.axis.phase"), 4, 14);
    if (kind === "phase") {
      g.textAlign = "center";
      for (let d = 10 ** Math.floor(Math.log10(range.min)); d <= range.max; d *= 10) if (d >= range.min * 0.999) g.fillText(decade(d), p.X(d), top + box.height + 18);
      g.fillText(t("an.axis.freq"), box.left + box.width / 2, h - 4);
      g.textAlign = "left";
    }
    for (const c of cv) { const [xs, ys] = kind === "gain" ? [c.f, c.db] : breaks(c.f, c.phase, 400); line(g, p, xs, ys, { color: COLORS[c.key], width: c.key === "fit" ? 1.8 : 1.5, dash: c.dash }); }
    const good = shown.filter(q => q.ok), bad = shown.filter(q => !q.ok);
    if (good.length) rings(g, p, good.map(q => q.f), good.map(val), COLORS.points);
    if (bad.length) crosses(g, p, bad.map(q => q.f), bad.map(val), COLORS.rejected);
    if (kind === "gain") plot.label(t("an.aria.gain", shown.length)); else plot.label(t("an.aria.phase", shown.length));
  } });
  return plot;
}
function legend() {
  const items = [["points", "an.leg.points", "solid"], ...(shown.some(p => !p.ok) ? [["rejected", "an.leg.rejected", "solid"]] : []),
                 ...($("show-ref").checked ? [["model", "an.leg.model", "dashed"]] : []), ...(fit ? [["fit", "an.leg.fit", "solid"]] : [])];
  $("legend").innerHTML = items.map(([k, text, style]) => `<span><i style="border-color:var(${COLORS[k]});border-top-style:${style}"></i>${t(text)}</span>`).join("");
}
function redraw() {
  arrange(); drawTable(); legend();
  charts.forEach(c => c.render());
}

// ---- F3: the fit ----
// The fit's fields are read as the design page reads its own (design-input.js): 500k, 4.96k, 2,5k with the same refusal of a comma that could be a thousands mark.
// The delay is in µs (microseconds() in design-input.js: a bare number is µs, "7.28u" is 7.28 µs).
function readGuess() {
  const g = { k: quantity($("fit-k").value), f0: quantity($("fit-f0").value), q: quantity($("fit-q").value) };
  const zero = $("use-zero").checked ? quantity($("fit-zero").value) : undefined, delay = $("use-delay").checked ? microseconds($("fit-delay").value) : undefined;
  if (![g.k, g.f0, g.q].every(v => v > 0) || (zero !== undefined && !(zero > 0)) || (delay !== undefined && !(delay >= 0))) return null;
  return { k: g.k, pairs: [{ f0: g.f0, q: g.q }], ...(zero !== undefined ? { zeros: [zero] } : {}), ...(delay !== undefined ? { delay } : {}) };
}
// guess: the opened file's start values; else the form's. Returns whether it fitted.
function runFit(fromFile = null) {
  if (running && !fromFile) return false;
  if (!fromFile) { hideVerdict(); viaFile = false; }   // a fit of the form is not the one the check made: its verdict (and the sheet's line about it) goes
  const guess = fromFile ?? readGuess(), good = shown.filter(p => p.ok);
  showError("fit-error", "");
  if (!guess) return showError("fit-error", t("an.fit.err.guess")), false;
  if (!good.length) return showError("fit-error", t(shown.length ? "an.fit.err.allrejected" : "an.fit.err.nopoints")), false;
  try {
    const result = fitModel({ points: good.map(p => ({ f: p.f, db: p.db, phase: p.phase })), guess });
    const range = xRange(), fs = logGrid(), curve = { f: fs, db: [], phase: [] };
    for (const f of fs) { const v = modelResponse(result.params, f); curve.db.push(v.db); curve.phase.push(v.phase); }
    fit = { result, guess, used: good.length, curve };
    showFit(); redraw(); syncFiles();
    return true;
  } catch (e) { fit = null; showFit(); redraw(); syncFiles(); showError("fit-error", /parameters and only/.test(e.message) ? t("an.fit.err.few", good.length) : t("an.fit.err.failed", e.message)); return false; }
}
function showFit() {
  const box = $("fit-result");
  box.replaceChildren();
  if (!fit) return;
  const { result: r, guess, used } = fit, se = r.stdErr, p = r.params;
  const pct = v => (v === null || v === undefined || !Number.isFinite(v) ? t("an.fit.notdet") : `${fix(v * 100, v < 0.1 ? 2 : 1)} %`);
  const rows = [
    ["k", guess.k, p.k, se?.k, sig, pct],
    ["f0", guess.pairs[0].f0, p.pairs[0].f0, se?.pairs[0].f0, v => `${sig(v)} Hz`, pct],
    ["Q", guess.pairs[0].q, p.pairs[0].q, se?.pairs[0].q, sig, pct],
  ];
  if (guess.zeros) rows.push([t("an.fit.zero").replace(/ \(Hz\)$/, ""), guess.zeros[0], p.zeros[0], se?.zeros[0], v => `${sig(v)} Hz`, pct]);
  if (guess.delay !== undefined) rows.push([t("an.fit.delay").replace(/ \(µs\)$/, ""), guess.delay, p.delay, se?.delay, v => `${sig(v * 1e6)} µs`, v => (Number.isFinite(v) ? `${sig(v * 1e9, 3)} ns` : t("an.fit.notdet"))]);
  const names = { k: "k", "pairs.0.f0": "f0", "pairs.0.q": "Q", "zeros.0": t("an.fit.zero").replace(/ \(Hz\)$/, ""), delay: t("an.fit.delay").replace(/ \(µs\)$/, "") };
  const list = a => a.map(n => names[n] || n).join(", ");
  const why = [];
  if (!r.converged && !r.atBound.length) why.push(t("an.fit.why.converge", t("an.fit.reason." + r.reason)));
  if (r.rms > 0.05) why.push(t("an.fit.why.rms", sig(r.rms, 3)));
  if (r.atBound.length) why.push(t("an.fit.why.bound", list(r.atBound)));
  if (r.poorlyDetermined.length) why.push(t("an.fit.why.poor", list(r.poorlyDetermined)));
  const table = el("table", { class: "an-table an-fit-table" }, el("thead", {}, el("tr", {}, ...["param", "start", "value", "se"].map(c => el("th", { scope: "col", text: t("an.fit.col." + c) })))),
    el("tbody", {}, ...rows.map(([name, start, value, e, f, ef]) => el("tr", {}, el("th", { scope: "row", text: name }), el("td", { text: f(start) }), el("td", { text: f(value) }), el("td", { text: ef(e) })))));
  box.append(el("p", { class: r.ok ? "an-verdict ok" : "an-verdict bad", text: r.ok ? t("an.fit.ok") : t("an.fit.notok", why.join("; ")) }),
    el("div", { class: "an-table-wrap" }, table),
    el("p", { class: "an-help", text: t("an.fit.rms", sig(r.rms, 3), fix(r.rms * 20 / Math.LN10, 2), fix(r.rms * 180 / Math.PI, 1)) }),
    el("p", { class: "an-help", text: t("an.fit.used", used, points.length - used) }));
}

// ---- the delivery file ----
const dateText = iso => (Number.isNaN(Date.parse(iso)) ? "?" : new Date(iso).toLocaleString(LOCALE));   // the date a file says it was saved
let lastVerdict = null;   // the verdict of the last verification, for the printout
const trim = v => String(Number(v.toPrecision(12)));   // a number as the form shows it: the digits it has, not the float's tail
const showVerdict = (kind, text) => { lastVerdict = null; const v = $("verdict"); v.className = "verdict " + kind; v.textContent = text; v.hidden = false; };
const hideVerdict = () => { $("verdict").hidden = true; lastVerdict = null; };
// saved only after a finished measurement (the points are the run's list); the fit goes with it when the page has one
// (a fit goes only if it used all the accepted points: the backstop of the Fit button being off during a run)
// the form as the part was made from it, to tell a part older than the form (m1-panel.js)
const formKey = () => JSON.stringify(["freqs", "amp", "periods", "wait", "window", "input", "fit-k", "fit-f0", "fit-q", "fit-zero", "fit-delay"].map(id => $(id).value)
  .concat(["quantize", "noise", "use-zero", "use-delay"].map(id => $(id).checked), $("seed").value));
// mark: the M1 set shown when the student's action began (a run: m1.mark()); none for an action of now (a fit)
function syncFiles(mark = null) {
  syncSave();
  if (m1 && !$("save-delivery").disabled && !viaFile) m1.offer(JSON.parse(fileText()), caseHash(caseId), mark);   // a complete part is the M1 file's, as soon as it is (of the panel's case only)
}
const fileText = () => build({ settings: ranSettings, points, fit, plant: { id: "buck", name: spec?.title?.en ?? "buck" }, caseId, casesVersion });
// the page goes to a case's plant (a file of that case was opened): the operating point, the defaults and the reference are the case's
function setCase(identity) {
  if (sameCase(identity, { caseId, casesVersion })) return;
  caseId = identity.caseId; casesVersion = identity.casesVersion;
  spec = caseSpec(caseId); op = operatingPoint(spec);
  writeOp();
}
const writeOp = () => { $("op").textContent = t("an.op", fix(op.duty, 4), `${int(1 / op.T / 1e3)} kHz`, sig(op.vin), sig(op.vout), sig(op.load)); };
function syncSave() { $("save-delivery").disabled = !(complete && ranSettings && points.length === ranSettings.points.length && (!fit || fit.used === points.filter(p => p.ok).length)); }
function save() {
  if ($("save-delivery").disabled) return;
  download("delivery-analyzer.json", "application/json", fileText());
}
let opening = 0;
async function openFile(event) {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || m1.refuseSecondOpen(file.name)) return;
  const id = ++opening, generation = jobs;   // a new run can have exactly the same form
  const read = await readText(file);
  if (id !== opening) return;
  if (read.why) return showVerdict("bad", t("an.file.refused." + read.why));
  // an M1 file: its analyzer part is the file this page reads (parse below); any other text is the page's own file, as before
  const m = readM1(read.text, "analyzer");
  if (m.kind === "error") return showVerdict("bad", t(m.key === "nopart" ? "m1.refused.nopart" : "m1.refused." + m.key, ...(m.key === "nopart" ? [t("m1.part.analyzer")] : [])));
  const r = parse(m.kind === "ok" ? m.text : read.text, 1 / op.T);
  if (!r.ok) return showVerdict("bad", m.kind === "ok" ? t("m1.refused.part", t("m1.part.analyzer"), t("an.file.refused." + r.why)) : t("an.file.refused." + r.why));
  // The case of what is opened (an envelope's own, never its part's): with none stored it becomes this browser's; with another stored, or for an old envelope that
  // mixes cases, the file opens apart (m1-case.js openPlan) and nothing of the stored case changes. Asked BEFORE the measurement on the page is touched: a refusal
  // or a "no" leaves it running.
  const plan = m1.plan(openIdentity(m, r.file, read.text));
  // an envelope replaces the set (canOpen); a page's file alone takes the panel to another scope when it is of another case (canEnter): both ask first about the
  // parts that exist only in this page
  if (!(m.kind === "ok" ? m1.canOpen(plan) : m1.canEnter(plan))) return;
  m1.exclusive(() => {
    if (id !== opening || generation !== jobs) return m1.say("warn", t("m1.set.retry"));
    const token = m.kind === "ok" ? m1.opened(m.env, file.name, plan) : null;
    if (m.kind === "ok" && !token) return;
    if (m.kind !== "ok") m1.enter(plan, file.name);
    if (running) { expected = null; stop(); }   // a verification that was running must not put its verdict over this one

    setCase(r.file);   // the page measures on the PART's case (in a mixed old file, each part has its own)
    banner.show(caseId);
    const f = r.file;
    // the file only says what to measure: its settings fill the form, and the page measures again with them (exactly the file's numbers, not the form's text)
    const d = anDefaults();
    $("freqs").value = listText(f.settings.points, d.amp); $("amp").value = String(d.amp);
    $("periods").value = String(f.settings.periods); $("wait").value = trim(f.settings.wait * 1e3);
    $("window").value = f.settings.window; $("input").value = f.settings.input;
    syncAdvanced(true);
    $("quantize").checked = f.settings.quantize; $("noise").checked = f.settings.noise; $("seed").value = String(f.settings.seed);
    if (f.fit) {
      const s = f.fit.start;
      $("fit-k").value = trim(s.k); $("fit-f0").value = trim(s.f0); $("fit-q").value = trim(s.q);
      $("use-zero").checked = s.zero !== undefined; $("use-delay").checked = s.delay !== undefined;
      if (s.zero !== undefined) $("fit-zero").value = trim(s.zero);
      if (s.delay !== undefined) $("fit-delay").value = trim(s.delay * 1e6);
      syncOptional();
    }
    showError("test-error", ""); showError("fit-error", "");
    expected = { ...f, name: file.name, m1: m.kind === "ok", token }; openedAt = new Date();
    showVerdict("", t("an.file.measuring", file.name));
    run(f);
  }, [plan.scope]);
}
// What the finished run says about the file: the points against its points, the fit (made again with the file's structure and start values) against its fit.
function verify(how) {
  const want = expected;
  expected = null;
  const done = (kind, text) => { showVerdict(kind, text); lastVerdict = { name: want.name, created: want.created, text }; };
  const other = want.lab && want.lab !== LAB_VERSION ? " " + t("an.file.lab", want.lab, LAB_VERSION) : "";
  if (how !== "done") { if (want.m1) m1.checked({ ok: false, kind: "unfinished" }, want.token); return done("bad", t("an.file.differ", want.name, t("an.file.differ.stopped")) + other); }
  const problems = [];
  const pc = comparePoints(want.points, points);
  if (pc.count) problems.push(t("an.file.differ.count"));
  else if (pc.differ.length) problems.push(t("an.file.differ.points", listOf(pc.differ.map(d => `${hzText(d.f)} (${d.what.map(w => t("an.file.what." + w)).join(", ")})`))));
  let got = null, fitDiff = { differ: [] };
  if (want.fit) {
    $("status").textContent = t("an.file.fitting", want.name);
    arrange();
    if (runFit(guessOf(want.fit.start))) got = fitOf(fit);
    else problems.push(t("an.file.differ.failed", $("fit-error").textContent));
  }
  if (got || !want.fit) {
    const fc = compareFit(want.fit, got);
    fitDiff = fc;
    if (!fc.match) problems.push(t("an.file.differ.fit", fc.differ.map(k => t("an.file.fit." + k)).join(", ")));
  }
  $("status").textContent = t("an.status.done", points.length, points.filter(p => !p.ok).length);
  // the plant hash the file declares against its case's: a file whose case number alone was changed is told even when its points are the same on both plants
  const fileHash = plantHashOk(want);
  if (want.m1) {
    // what the check says, as data (m1-panel.js words it); a plant hash that is not the part's is a difference too
    const data = { count: pc.count, points: pc.differ, fit: fitDiff.differ, failed: want.fit !== null && got === null };
    if (!m1.checked({ ok: !problems.length, kind: "analyzer", data, fileHash }, want.token) && !problems.length) problems.push(t("m1.check.hash"));
  } else if (!fileHash) problems.push(t("m1.check.hash"));
  if (problems.length) done("bad", t("an.file.differ", want.name, problems.join("; ")) + other);
  else done("ok", t("an.file.match", want.name, !!want.fit) + other);
}
// a list of at most 6 items, and how many more
const listOf = items => items.slice(0, 6).join(", ") + (items.length > 6 ? ", " + t("an.file.differ.more", items.length - 6) : "");

// ---- the printable sheet: what the forms hold, written as text (shown only when printing, analyzer.css) ----
function fillSheet() {
  const sheet = $("sheet"), s = ranSettings;
  sheet.replaceChildren();
  m1.sheet(sheet);
  sheet.append(el("h2", { text: t("an.sheet.title") }), el("p", { class: "an-help", text: t("an.sheet.made", new Date().toLocaleString(LOCALE), LAB_VERSION) }));
  if (!s || !points.length) { sheet.append(el("p", { text: t("an.sheet.nopoints") })); return; }
  if (lastVerdict) sheet.append(el("p", { class: "an-verdict " + ($("verdict").classList.contains("ok") ? "ok" : "bad"), text: t("an.sheet.opened", lastVerdict.name, dateText(lastVerdict.created), openedAt.toLocaleString(LOCALE)) + " " + lastVerdict.text }));
  if (!complete) sheet.append(el("p", { class: "an-verdict bad", text: t("an.sheet.stopped", points.length, s.points.length) }));
  const onOff = v => t(v ? "an.sheet.on" : "an.sheet.off");
  const rows = [[t("an.sheet.freqs"), listText(s.points, anDefaults().amp)],
    [t("an.window"), t("an.window." + s.window)], [t("an.periods"), String(s.periods)], [t("an.wait"), trim(s.wait * 1e3)], [t("an.input"), t("an.input." + s.input)],
    [t("an.quantize"), onOff(s.quantize)], [t("an.noise"), onOff(s.noise)], [t("an.seed"), String(s.seed)]];
  if (fit) {
    const g = fit.guess;
    rows.push([t("an.sheet.fit"), `k = ${sig(g.k)}, f0 = ${sig(g.pairs[0].f0)} Hz, Q = ${sig(g.pairs[0].q)}` + (g.zeros ? `, ${t("an.file.fit.zero")} = ${sig(g.zeros[0])} Hz` : "") + (g.delay !== undefined ? `, ${t("an.file.fit.delay")} = ${sig(g.delay * 1e6)} µs` : "")]);
  } else rows.push([t("an.sheet.fit"), t("an.sheet.nofit")]);
  sheet.append(el("h3", { text: t("an.sheet.settings") }), el("dl", { class: "an-sheet-list" }, ...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })])));
}

// ---- the form ----
function fillForm() {
  const d = anDefaults();
  $("freqs").value = listText(d.points, d.amp);
  $("amp").value = String(d.amp); $("periods").value = String(d.periods); $("wait").value = String(d.wait * 1e3);
  $("quantize").checked = d.quantize; $("noise").checked = d.noise; $("seed").value = String(d.seed);
  for (const [id, values] of [["window", LIMITS.windows], ["input", LIMITS.inputs]]) {
    $(id).replaceChildren(...values.map(v => el("option", { value: v, text: t(`an.${id}.${v}`) })));
    $(id).value = d[id];
  }
  $("fit-k").value = String(GUESS.k); $("fit-f0").value = String(GUESS.f0); $("fit-q").value = String(GUESS.q);
  $("fit-zero").value = String(GUESS.zero); $("fit-delay").value = String(GUESS.delay);
  $("use-delay").checked = true; $("use-zero").checked = false;
  syncOptional();
  syncAdvanced();
}
function syncOptional() { $("fit-zero").disabled = !$("use-zero").checked; $("fit-delay").disabled = !$("use-delay").checked; }

async function main() {
  spec = caseSpec(caseId);
  op = operatingPoint(spec);
  writeOp();
  fillForm();
  charts = [chart("gain"), chart("phase")];
  $("status").textContent = t("an.status.idle");
  m1 = mountM1({ host: $("m1"), page: "analyzer", current: formKey, scope: START });
  banner = mountCase({ host: $("case"), m1, query: START.query, taken: START.taken });
  banner.show(caseId);
  syncFiles();
  $("progress").hidden = true;
  $("test-form").addEventListener("submit", event => { event.preventDefault(); run(); });
  $("stop").addEventListener("click", () => { if (running) opening++; stop(); });
  $("fit-form").addEventListener("submit", event => { event.preventDefault(); if (!running) opening++; runFit(); });
  $("save-delivery").addEventListener("click", save);
  $("open-delivery").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", openFile);
  $("print").addEventListener("click", () => window.print());
  window.addEventListener("beforeprint", fillSheet);
  $("show-ref").addEventListener("change", redraw);
  $("adv-restore").addEventListener("click", restoreAdvanced);
  for (const id of ["freqs", "amp", "periods", "wait"]) $(id).addEventListener("input", () => syncAdvanced());
  $("window").addEventListener("change", () => syncAdvanced());
  $("use-zero").addEventListener("change", syncOptional);
  $("use-delay").addEventListener("change", syncOptional);
  redraw();
  startWorker();   // warm: the files load while the student reads
}
main();
