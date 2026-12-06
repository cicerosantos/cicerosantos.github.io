// The control lab, index.html: the student writes the controller of a switched buck in Lua (control(ref, y), called once per period) and
// the page simulates the converter with it, period by period, in a Web Worker (lua-worker.js, op "simulate": sim.js with the buck of
// core/plants/buck.js), then draws the result: V(out) and the reference, the inductor's current, the duty, the metrics of the last step.
// The page is stopped at t = 0 and plays only when asked. The simulation is LIVE in this sense: the traces are drawn up to the cursor, and a
// switch flipped with the cursor at t changes the plant at the start of the next sampling period; the page then simulates the whole record again
// from t = 0 with the list of changes (events) and goes on from the cursor, which is cheap (0.1 s) and deterministic. The animation (the
// player and the circuit) runs at a pace of its own, so nothing depends on the frame rate. The texts follow the page's language (i18n.js);
// the code and its identifiers are English only.
// A delivery file (delivery.js) carries the code, the settings and the events: a teacher opens it, the page simulates again and says whether
// the metrics of the whole record are the file's.
import { LANG, t } from "/assets/pcl/i18n.js";
import { Engine } from "/assets/lua/engine.js";
import { el, css, canvasPlot, panel, line, hline, vline, tag, niceRange, eng, num, sig } from "/assets/notes/widgets/common.js";
import { cursorLine } from "/assets/pcl/plot.js";
import { explainController } from "./explain.js";
import { unpack, summarize } from "./sim.js";
import { COMMANDS, KEYS, STEP_KEYS, MAX_EVENTS, NOISE_SIGMA as NOISE, periodAfter, flipped, positionsAt } from "./commands.js";
import { parseDeclared, clamp } from "../filter-lab/knobs.js";
import { createPanel } from "../filter-lab/knob-view.js";
import { checkCode } from "../filter-lab/drafts.js";
import { createCodeEditor } from "/assets/lua/code-editor.js";
import { download, withNewline, readText, kindOf } from "/assets/lua/lab-files.js";
import { parseLua } from "../filter-lab/delivery.js";
import { ALL, DEFAULT_EXAMPLE, byId } from "./examples.js";
import { PERIODS, LAB_VERSION, build, parse, compare, metricsOf, matchesRun } from "./delivery.js";
import { DEFAULT_SETTINGS, parseStore, buildStore, isAltered, cleanSettings } from "./store.js";

const $ = id => document.getElementById(id);
const STORE = "pcl-control-lab";
const SCENARIOS = "/power-labs/converters/buck/scenarios.json";
const TOPOLOGY = "/power-labs/converters/buck/topology.svg";
const SPEEDS = [0.25, 0.5, 1, 2, 5];   // ms of the simulated time per second: slow enough to react to a step, the default being 1
const DEFAULT_SPEED = 1;
const SIM_MS = 3000;           // one whole simulation (the files are loaded before, apart from this time), then the worker is killed

// ---- the Lua engine: a worker the page can kill (assets/lua/engine.js) ----
const newEngine = () => new Engine("/control-lab/lua-worker.js", { deps: { controller: "/control-lab/lua-controller.js", prelude: "/control-lab/prelude.lua", loader: "/control-lab/graph-loader.js" } });
let engine = newEngine();
let spec = null;   // converters/buck/scenarios.json

// ---- the page's state ----
let example = byId(DEFAULT_EXAMPLE), settings = cleanSettings(null), drafts = {};
let knobList = [], knobValues = new Map();
const R = { data: null, stale: false, last: null, cursor: 0, playing: false, hold: false, shown: null };   // the result drawn; last: what produced it; hold: a simulation is on and the cursor waits; shown: the metrics up to the cursor
let events = [];   // the student's changes of the plant, [{ k, key, value }], in time order (commands.js); none at t = 0
let speed = DEFAULT_SPEED;
let toEnd = false;   // the next record is shown with the cursor at its end (an opened file)
let expected = null;   // an opened delivery (its code, knobs, switches and metrics): said about the first finished simulation that is exactly its own
let lastRegular = "2p2z";   // the example before the file, which a visit begins from

// ---- the editor (assets/lua/code-editor.js, shared with the filter lab: CodeMirror, folding, Lua colours, Tab, the full screen) ----
// A code over the limits is refused whole, never cut or half inserted; the page's own changes (an example put on the page) set `applying`.
const number = n => n.toLocaleString(LANG === "pt" ? "pt-BR" : "en");
let limitShown = false, applying = false;
const editor = createCodeEditor($("editor"), {
  label: t("ctl.editor"), describedBy: "hint error",
  names: ["control", "knob", "Ts", "fs", "f32", "to_q15", "from_q15", "sat16", "asr"],   // what prelude.lua and core.lua give the student's file
  accept: checkCode,
  onRefuse: (problem, { paste }) => { showMessage(t("filter.limit." + problem.kind, number(problem.limit), paste)); limitShown = true; },
  onRun: () => run(),
  fullscreen: { enter: t("filter.fullscreen"), exit: t("filter.fullscreen.exit"), run: t("filter.run") },
  onChange() {
    if (limitShown) { limitShown = false; clearError(); }
    editor.clearError();
    if (!applying) { edited(); quietNotice(); capture(); }
  },
});
const markLine = (n, text) => (n ? editor.markError(n, text) : editor.clearError());   // text: what the full-screen bar says of the error
// Replaces the whole text, keeping the editor's undo where it can.
const setCode = (text, keepUndo = true) => editor.setValue(text, { keepUndo });
document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); run(); }
});

// ---- the status and the error ----
const status = $("status"), statusText = $("status-text"), runButton = $("run"), runText = $("run-text");
let lastStatus = ["loading", ""], notice = false, noticeTimer = 0, undoing = null;
function setStatus(state, text) { lastStatus = [state, text]; paintStatus(); }
function paintStatus() {
  const [state, text] = lastStatus, shown = notice && state === "ready";
  status.dataset.state = state;
  statusText.textContent = shown ? t("filter.restored") : text;
  editor.setStatus(state, statusText.textContent);   // the full-screen bar's
  $("undo").hidden = !shown;
}
function showNotice() { notice = true; clearTimeout(noticeTimer); noticeTimer = setTimeout(quietNotice, 8000); paintStatus(); }
function quietNotice() { if (!notice) return; notice = false; undoing = null; clearTimeout(noticeTimer); paintStatus(); }
function setBusy(on, label) { runButton.disabled = on; runText.textContent = label || t("filter.run"); editor.setBusy(on, runText.textContent); }

const LABELS = { line: n => t("filter.err.line", n), code: () => t("filter.err.code"), sample: n => t("ctl.err.sample", n), lua: () => t("filter.err.lua") };
function showError(info) {
  const box = $("error");
  box.replaceChildren(...[el("p", {}, el("strong", { text: info.where + (info.when ? " " + info.when : "") + ". " }), info.text),
                          info.original ? el("p", { class: "orig" }, el("code", { text: info.original })) : null].filter(Boolean));
  box.hidden = false;
  $("hint").hidden = true;
  const said = info.where + (info.when ? " " + info.when : "") + ". " + info.text;
  markLine(info.line, said);   // the editor shows the marked line, unfolding a block that hides it
  if (!info.line) editor.setMessage(said);
}
function showMessage(text) {   // an error that is not the code's: the engine, the time, the simulator
  $("error").replaceChildren(el("p", {}, text));
  $("error").hidden = false;
  $("hint").hidden = true;
  markLine(0);
  editor.setMessage(text);
}
function clearError() { $("error").hidden = true; $("hint").hidden = false; markLine(0); }

// ---- the simulation ----
// One at a time: a request that comes while one runs (a knob turning) is answered by one more run, with the latest values.
let running = false, again = false;
function run() {
  const problem = checkCode(editor.getValue());   // defence in depth: the worker is never sent more than the limits
  if (problem) { refuse(problem, false); setStatus("error", t("ctl.state.error")); return; }
  if (R.data) R.hold = true;   // the cursor waits for the new record
  if (running) { again = true; return; }
  running = true;
  (async () => {
    let next = true;
    while (next) { again = false; await simulate(); next = again; }
    running = false;
    setBusy(false);
  })();
}
// the page's import map as the worker needs it: { "/path.js": "/path.js?v=hash" } (a worker has none of its own; graph-loader.js)
const importMap = () => {
  try { return JSON.parse(document.querySelector('script[type="importmap"]').textContent).imports || {}; } catch (error) { return {}; }
};
const sameKnobs = (a, b) => { const x = Object.entries(a).sort(), y = Object.entries(b).sort(); return x.length === y.length && x.every(([k, v], i) => k === y[i][0] && v === y[i][1]); };
// whether what a simulation was given is what the page holds now: the code in the editor, the knobs and the settings. The events are not asked: a flip
// of a switch always queues a simulation of its own, and the one on its way is replaced in a moment, not an outdated result.
const isCurrent = used => used.code === editor.getValue() && JSON.stringify(used.settings) === JSON.stringify(settings) && sameKnobs(used.knobs, Object.fromEntries(knobValues));
async function simulate() {
  const started = performance.now();
  let used = null;
  try {
    if (engine.dead) engine = newEngine();   // a start that failed is tried again
    setBusy(true, t("filter.loading.short"));
    setStatus("loading", t("ctl.state.loading"));
    if (!(await engine.ready).ok) { showMessage(t("filter.err.engine", "")); setStatus("error", t("ctl.state.failed")); engine.kill(); stale(); return; }
    if (!spec) spec = await (await fetch(SCENARIOS, { cache: "no-cache" })).json();
    const message = { sim: "/control-lab/sim.js", map: importMap() };
    if (!engine.prepared) {   // the files of the simulation are loaded first, with their own time, so a slow network is not taken for a slow controller
      const loaded = await engine.send({ op: "prepare", ...message }, 20000);
      if (!loaded.ok) throw new Error(loaded.timeout ? "timeout" : loaded.fatal || loaded.lua || "worker");
      engine.prepared = true;
    }
    setBusy(true, t("ctl.running"));
    setStatus("running", t("ctl.state.running"));
    used = { code: editor.getValue(), knobs: Object.fromEntries(knobValues), settings: structuredClone(settings), events: events.map(e => ({ ...e })) };
    R.hold = !!R.data;   // the cursor waits for the new record, so what plays after it is the new code's and the new events'
    const sent = used.events.filter(e => e.k < settings.periods);
    const encoded = [...knobValues];   // a name the code no longer declares is ignored by the worker
    const reply = await engine.send({ op: "simulate", ...message, src: used.code, spec, settings, events: sent, knobs: { names: encoded.map(k => k[0]).join("\u001f"), values: encoded.map(k => k[1]).join("\u001f") } }, SIM_MS);
    if (reply.ok) {
      clearError();
      show(reply, used);
      setStatus("ready", t("ctl.state.ready", seconds(performance.now() - started)));
    } else if (reply.timeout) {
      engine.kill(); engine = newEngine();   // the next run finds a new one, loading in the meantime
      showMessage(t("ctl.err.timeout", SIM_MS / 1000, number(used.settings.periods)));
      setStatus("timeout", t("filter.state.timeout"));
      stale();
    } else if (reply.lua !== undefined) {
      showError(explainController(reply.lua, { lang: LANG, labels: LABELS }));
      setStatus("error", t("ctl.state.error"));
      stopPlay();
      if (expected && matchesRun(expected, used)) { showVerdict("bad", t("ctl.file.error", expected.name)); expected = null; }
      stale();
    } else {   // the simulator's own failure (a TypeError of the host, the plant): never the student's line
      showMessage(t("ctl.err.internal", reply.fatal || ""));
      setStatus("error", t("ctl.state.failed"));
      engine.kill();
      stale();
    }
  } catch (error) {
    showMessage(t("ctl.err.internal", String(error && error.message || error)));
    setStatus("error", t("ctl.state.failed"));
    engine.kill();
    stale();
  } finally {
    if (R.hold) { R.hold = false; lastFrame = 0; }   // the cursor goes on from where it waited
  }
}
const seconds = ms => (ms < 1000 ? num((ms / 1000).toFixed(2)) : num((ms / 1000).toFixed(1))) + " s";

// ---- the result ----
function show(reply, used) {
  const { samples, ...info } = reply;
  R.data = { ...unpack({ packed: samples, n: info.n, np: info.np }), ...info, full: info.metrics };
  R.data.ext = extremes(R.data);
  R.last = { ...used, metrics: info.metrics };   // the metrics of the whole record, which a delivery file keeps
  R.stale = false;
  R.cursor = toEnd ? info.n * info.T : Math.min(R.cursor, info.n * info.T);
  toEnd = false;
  applyKnobs(info.knobs);
  $("save-delivery").disabled = false;
  $("play").disabled = false; $("scrub").disabled = false; $("restart").disabled = false;
  labelCharts();
  R.shown = null;
  updateCursor();
  // the verdict is for the simulation of the file's own code, switches and seed: one that was already running when the file was opened is not it
  if (expected && matchesRun(expected, used)) { verdict(expected, info.metrics); expected = null; }
  // the code, the knobs or the switches changed while it ran: what is drawn is the last result, not the editor's, and cannot be saved as it
  if (!isCurrent(used)) stale();
  // the events changed while it ran (a flip queued another simulation): its result is not what the switches say, so it cannot be saved as it is
  else if (JSON.stringify(used.events) !== JSON.stringify(events)) $("save-delivery").disabled = true;
}
// the last good result is kept, faded, when the code has an error or was changed
function stale() { R.stale = !!R.data; $("save-delivery").disabled = true; paintMetrics(); $("charts").toggleAttribute("data-stale", R.stale); }
function edited() { hideVerdict(); expected = null; if (R.data) { R.stale = true; $("save-delivery").disabled = true; paintMetrics(); $("charts").setAttribute("data-stale", ""); } }

// ---- the metrics: each with its unit ----
const volts = v => (Math.abs(v) < 1e-6 ? "0 V" : eng(v, "V", LANG, 3));   // under a microvolt is under what the ADC and the integration tell: zero, not "−0.00355 pV"
// The metrics of the record up to the cursor (sim.js summarize): they follow it while it plays or is dragged, once per period at most
function refreshMetrics() {
  const d = R.data;
  if (!d) return;
  const m = Math.min(d.n, Math.floor(R.cursor / d.T + 1e-9) + 1);
  if (R.shown && R.shown.m === m) return;
  R.shown = { m, metrics: m >= 3 ? summarize(d, { T: d.T, events: d.events, m, spec }) : null };
  paintMetrics();
}
function paintMetrics() {
  const box = $("metrics"), m = R.shown?.metrics, tiles = [];
  $("charts").toggleAttribute("data-stale", R.stale);
  if (!m) { box.replaceChildren(); $("metrics-note").textContent = t("ctl.metrics.none"); return; }
  const tile = (name, value, title, warn) => el("div", { class: "metric" + (warn ? " warn" : "") + (R.stale ? " stale" : ""), title }, el("dt", { text: name }), el("dd", { text: value }));
  const dutyRange = `${num(m.dutyMin.toFixed(3))} … ${num(m.dutyMax.toFixed(3))}`;
  const wait = m.settled ? null : t("ctl.metric.notSettled");
  if (m.kind === "step") {
    tiles.push(tile(t("ctl.metric.overshoot"), m.overshoot == null ? "—" : `${num(sig(m.overshoot, 3))} %`, m.overshoot == null ? t("ctl.metric.overshoot.none") : t("ctl.metric.overshoot.detail")));
    tiles.push(tile(t("ctl.metric.settling"), m.settled ? eng(m.settling, "s", LANG, 3) : wait, m.settled ? t("ctl.metric.settling.detail") : m.settlingNote || "", !m.settled));
  } else if (m.kind === "disturbance") {
    tiles.push(tile(t("ctl.metric.deviation"), volts(m.deviation), t("ctl.metric.deviation.detail")));
    tiles.push(tile(t("ctl.metric.recovery"), m.settled ? eng(m.settling, "s", LANG, 3) : wait, t("ctl.metric.recovery.detail"), !m.settled));
  }
  tiles.push(tile(t("ctl.metric.error"), volts(m.error), t("ctl.metric.error.detail")));
  tiles.push(tile(t("ctl.metric.duty"), dutyRange, t("ctl.metric.duty.detail")));
  box.replaceChildren(...tiles);
  const what = (m.at?.keys || []).map(key => t("ctl.change." + key, num(String(R.data.events.find(e => e.k === m.at.k && e.key === key).value)))).join(" + ");
  $("metrics-note").textContent = t("ctl.metrics.note." + m.kind, what, m.at ? eng(m.at.k * R.data.T, "s", LANG, 3) : "");
}

// ---- the charts ----
const charts = $("charts");
const readout = el("p", { class: "readout", "aria-hidden": "true" });
charts.before(readout);
const MARGIN = { left: 48, right: 12, top: 22, bottom: 24 };
const keyRow = [["--vout", t("ctl.key.vout"), "solid"], ["--text", t("ctl.key.ref"), "dashed"], ["--muted", t("ctl.key.adc"), "solid"],
                ["--il", t("ctl.key.il"), "solid"], ["--lg", t("ctl.key.duty"), "solid"], ["--muted", t("ctl.key.request"), "dashed"]];
$("keys").replaceChildren(...keyRow.map(([color, text, style]) => el("span", {}, el("i", { class: "w-key " + style, style: `--c: var(${color})` }), " " + text)));
// the time the charts span: the result's, or, with none yet (loading, an error before the first simulation), the duration chosen
const spanOf = () => (R.data ? R.data.n * R.data.T : settings.periods / (spec?.simulation.fsw ?? 200e3));
const unitOf = () => (spanOf() > 2.5e-3 ? "ms" : "µs");
const timeText = v => (unitOf() === "ms" ? `${num(Number((v * 1e3).toPrecision(3)))} ms` : `${num(Math.round(v * 1e6))} µs`);
let kt = null;   // the time of each period
function timesOf(d) { if (!kt || kt.length !== d.n) kt = Float64Array.from({ length: d.n }, (_, k) => k * d.T); return kt; }
const range = (a, lo = Infinity, hi = -Infinity) => { for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; };

// A waveform has about nine points a period: at 20 ms that is 36 000, more than the pixels hold. Over three to a pixel column it is drawn as the
// lowest and the highest point of each column, in the order they come (the same picture at the pixel). The columns of the whole record are kept
// for a width, and the drawing takes those up to the cursor: limit (s) is how far the record is shown, total (s) its length.
const columns = new WeakMap();
const countUpTo = (xs, limit) => {   // how many of the sorted xs are at or before limit
  let lo = 0, hi = xs.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (xs[mid] <= limit) lo = mid + 1; else hi = mid; }
  return lo;
};
function envelope(g, pl, xs, ys, width, style, limit, total) {
  const upto = countUpTo(xs, limit);
  if (xs.length <= 3 * width) { line(g, pl, xs.subarray(0, upto), ys.subarray(0, upto), style); return; }
  const w = Math.max(1, Math.floor(width)), kept = columns.get(ys);
  let cols = kept && kept.w === w ? kept : null;
  if (!cols) {
    const x = [], y = [];
    let col = -1, lo = 0, hi = 0;
    const flush = () => { if (col < 0) return; const [a, b] = lo < hi ? [lo, hi] : [hi, lo]; x.push(xs[a]); y.push(ys[a]); if (b !== a) { x.push(xs[b]); y.push(ys[b]); } };
    for (let i = 0; i < xs.length; i++) {
      const c = Math.min(w - 1, Math.floor(xs[i] / total * w));
      if (c !== col) { flush(); col = c; lo = hi = i; } else { if (ys[i] < ys[lo]) lo = i; if (ys[i] > ys[hi]) hi = i; }
    }
    flush();
    cols = { w, x, y };
    columns.set(ys, cols);
  }
  const m = countUpTo(cols.x, limit);
  line(g, pl, cols.x.slice(0, m), cols.y.slice(0, m), style);
}
// the extremes of what the charts show, found once for a result
function extremes(d) {
  const [a, b] = range(d.vout, ...range(d.ref));
  return { vout: [a, b], il: range(d.il), u: range(d.u), duty: range(d.u, ...range(d.ua)) };
}

function chart(kind, height) {
  const p = canvasPlot(charts, { height, draw: (g, w, h) => {
    const d = R.data;
    g.save();
    const box = { left: MARGIN.left, top: MARGIN.top, width: w - MARGIN.left - MARGIN.right, height: h - MARGIN.top - MARGIN.bottom };
    const total = spanOf(), x = { min: 0, max: total, format: timeText };
    let lo = 0, hi = 1, label = "";
    if (d && kind === "vout") { [lo, hi] = niceRange(...d.ext.vout, 4); label = "V(out) (V)"; }
    else if (d && kind === "il") { [lo, hi] = niceRange(...d.ext.il, 4); label = "i_L (A)"; }
    else if (d) { const [a, b] = d.ext.duty; [lo, hi] = niceRange(Math.max(-1, Math.min(0, a)), Math.min(2, Math.max(spec?.simulation.dmax ?? 0.9, b)), 4); label = t("ctl.axis.duty"); }
    const pl = panel(g, box, x, { min: lo, max: hi, format: v => num(Number(v.toPrecision(3))), label }, {});
    if (d) {
      // the record is shown up to the cursor, as on a scope: what is ahead of it is not drawn
      const shown = Math.min(d.n, Math.floor(R.cursor / d.T + 1e-9) + 1), total = d.n * d.T;
      for (const time of new Set(d.events.map(e => e.k * d.T))) if (time <= R.cursor) vline(g, pl, time, "--cursor", [2, 3]);
      const ts = timesOf(d).subarray(0, shown), upto = a => a.subarray(0, shown);
      if (kind === "vout") {
        line(g, pl, ts, upto(d.y), { color: "--muted", width: 1.2, step: true, alpha: 0.85 });
        envelope(g, pl, d.t, d.vout, box.width, { color: "--vout", width: 1.4 }, R.cursor, total);
        line(g, pl, ts, upto(d.ref), { color: "--text", width: 1.5, dash: [6, 4], step: true });
      } else if (kind === "il") {
        hline(g, pl, 0, "--cursor", []);
        envelope(g, pl, d.t, d.il, box.width, { color: "--il", width: 1.4 }, R.cursor, total);
      } else {
        const top = spec.simulation.dmax, bottom = spec.simulation.dmin;
        hline(g, pl, top, "--cursor", [3, 3]); hline(g, pl, bottom, "--cursor", [3, 3]);
        line(g, pl, ts, upto(d.u), { color: "--muted", width: 1.3, dash: [5, 3], step: true });
        line(g, pl, ts, upto(d.ua), { color: "--lg", width: 1.7, step: true });
        if (d.ext.u[1] > top + 1e-9 || d.ext.u[0] < bottom - 1e-9) tag(g, t("ctl.saturated", num(bottom), num(top)), box.left + box.width, box.top + 14, "--margin", "right");
      }
      if (R.cursor !== null) cursorLine(g, pl.X(R.cursor), box.top, box.top + box.height);
      if (R.stale) tag(g, t("ctl.stale"), box.left + 8, box.top + box.height - 6, "--bad");
    }
    g.restore();
  } });
  // pressing and dragging on a chart moves the time cursor (a touch that scrolls the page does not)
  const place = event => {
    if (!R.data) return;
    const rect = p.canvas.getBoundingClientRect(), width = rect.width - MARGIN.left - MARGIN.right;
    const u = Math.min(1, Math.max(0, (event.clientX - rect.left - MARGIN.left) / width));
    stopPlay();
    R.cursor = u * R.data.n * R.data.T;
    updateCursor();
  };
  let held = false;
  p.canvas.addEventListener("pointerdown", event => { held = true; p.canvas.setPointerCapture?.(event.pointerId); place(event); });
  p.canvas.addEventListener("pointermove", event => { if (held) place(event); });
  const release = () => { held = false; };
  p.canvas.addEventListener("pointerup", release); p.canvas.addEventListener("pointercancel", release);
  return p;
}
const plotV = chart("vout", 190), plotI = chart("il", 140), plotD = chart("duty", 140);
const redraw = () => { plotV.render(); plotI.render(); plotD.render(); };
function labelCharts() {
  const d = R.data, m = d.full, last = d.vout.length - 1;
  plotV.label(t("ctl.aria.vout", num(d.vout[0].toFixed(2)), num(d.vout[last].toFixed(2)), num(Math.min(...d.vout).toFixed(2)), num(Math.max(...d.vout).toFixed(2)), timeText(d.n * d.T)));
  plotI.label(t("ctl.aria.il", num(Math.min(...d.il).toFixed(2)), num(Math.max(...d.il).toFixed(2))));
  plotD.label(t("ctl.aria.duty", num(m.dutyMin.toFixed(3)), num(m.dutyMax.toFixed(3))));
}
for (const p of [plotV, plotI, plotD]) p.label(t("filter.aria.empty"));

// ---- the player and the circuit ----
const scrub = $("scrub"), clock = $("clock"), playButton = $("play"), speedSelect = $("speed");
let raf = 0, lastFrame = 0;
const total = () => R.data.n * R.data.T;
// at pace: speed ms of the record per second, whatever the frame rate; the page begins stopped and plays only when asked
function startPlay() {
  if (!R.data) return;
  if (R.cursor >= total() - 1e-12) { R.cursor = 0; R.shown = null; }   // from the end, Play runs the same record again, the changes kept
  R.playing = true; lastFrame = 0;
  playButton.textContent = t("ctl.pause");
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
}
function stopPlay() {
  R.playing = false;
  cancelAnimationFrame(raf);
  playButton.textContent = t("ctl.play");
}
function frame(now) {
  if (!R.playing || !R.data) return;
  if (R.hold) { lastFrame = 0; raf = requestAnimationFrame(frame); return; }   // a new record is on its way: the cursor waits
  if (lastFrame) R.cursor += Math.min(now - lastFrame, 100) / 1000 * speed * 1e-3;   // a stalled tab does not jump the record
  lastFrame = now;
  if (R.cursor >= total()) { R.cursor = total(); stopPlay(); updateCursor(); return; }
  updateCursor();
  raf = requestAnimationFrame(frame);
}
playButton.addEventListener("click", () => { if (R.playing) stopPlay(); else startPlay(); });
for (const v of SPEEDS) speedSelect.append(el("option", { value: v, text: `${num(String(v))} ms/s` }));
speedSelect.value = String(DEFAULT_SPEED);
speedSelect.addEventListener("change", () => { speed = Number(speedSelect.value); });
// back to t = 0 with the plant as it began: the changes are gone, the switches back, and the record is simulated without them
$("restart").addEventListener("click", () => {
  stopPlay();
  R.cursor = 0;
  events = [];
  hideVerdict(); expected = null;
  updateCursor();
  run();
});
scrub.addEventListener("input", () => {
  if (!R.data) return;
  stopPlay();
  R.cursor = scrub.value / 1000 * total();
  updateCursor();
});
// the values at the cursor: the point of the waveform at or before it, the duty of its period
function at(time) {
  const d = R.data;
  let lo = 0, hi = d.t.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (d.t[mid] <= time) lo = mid; else hi = mid - 1; }
  return { vout: d.vout[lo], il: d.il[lo], duty: d.ua[Math.min(d.n - 1, Math.floor(time / d.T + 1e-9))], ref: d.ref[Math.min(d.n - 1, Math.floor(time / d.T + 1e-9))] };
}
let lastLabel = 0;
function updateCursor() {
  const d = R.data;
  if (!d) { readout.textContent = ""; syncSwitches(); return; }
  const span = d.n * d.T, v = at(R.cursor);
  scrub.value = Math.round(R.cursor / span * 1000);
  clock.textContent = timeText(R.cursor);
  readout.replaceChildren(el("b", { text: "t = " + timeText(R.cursor) }), `V(out) `, el("b", { text: volts(v.vout) }), `ref `, el("b", { text: volts(v.ref) }),
                          `i_L `, el("b", { text: eng(v.il, "A", LANG, 3) }), `D `, el("b", { text: num(v.duty.toFixed(3)) }));
  scrub.setAttribute("aria-valuetext", timeText(R.cursor));
  refreshMetrics();
  syncSwitches();
  redraw();
  paintCircuit(v);
}
let overlay = null;
function paintCircuit(v) {
  if (!overlay) return;
  overlay.vout.textContent = volts(v.vout); overlay.il.textContent = eng(v.il, "A", LANG, 3); overlay.duty.textContent = "D " + num(v.duty.toFixed(3));
  overlay.hg.style.fillOpacity = v.duty; overlay.lg.style.fillOpacity = 1 - v.duty;
  const now = performance.now();   // the spoken description changes at most four times a second
  if (now - lastLabel > 250 || !R.playing) { lastLabel = now; $("circuit").setAttribute("aria-label", t("ctl.circuit.state", volts(v.vout), eng(v.il, "A", LANG, 3), num(v.duty.toFixed(3)))); }
}
async function loadCircuit() {
  try {
    const text = await (await fetch(TOPOLOGY, { cache: "no-cache" })).text();
    const doc = new DOMParser().parseFromString(text, "image/svg+xml"), svg = document.importNode(doc.documentElement, true);
    if (svg.localName !== "svg") throw new Error("not an svg");
    svg.setAttribute("aria-hidden", "true"); svg.removeAttribute("role"); svg.removeAttribute("aria-label");
    const NS = "http://www.w3.org/2000/svg";
    const make = (name, attrs, text) => { const n = document.createElementNS(NS, name); for (const [k, val] of Object.entries(attrs)) n.setAttribute(k, val); if (text) n.textContent = text; return n; };
    // the readings, at the places the drawing leaves free; the lamps are the gates' pins, lit by the duty (the drive switches too fast to see)
    overlay = {
      vout: make("text", { x: 438, y: 114, "font-size": 13, "font-weight": 600, style: "fill:var(--vout)", "font-family": "system-ui, sans-serif" }),
      il: make("text", { x: 294, y: 144, "font-size": 12, "font-weight": 600, "text-anchor": "middle", style: "fill:var(--il)", "font-family": "system-ui, sans-serif" }),
      duty: make("text", { x: 156, y: 222, "font-size": 12, "font-weight": 600, "text-anchor": "end", style: "fill:var(--text)", "font-family": "system-ui, sans-serif" }),
      hg: make("circle", { cx: 209, cy: 77, r: 4.5, class: "lamp", style: "fill:var(--hg);stroke:var(--hg);fill-opacity:0" }),
      lg: make("circle", { cx: 209, cy: 144, r: 4.5, class: "lamp", style: "fill:var(--lg);stroke:var(--lg);fill-opacity:0" }),
    };
    svg.append(...Object.values(overlay));
    $("circuit").replaceChildren(svg);
    if (R.data) paintCircuit(at(R.cursor));
  } catch (error) { $("circuit-card").hidden = true; $("show-circuit").parentElement.hidden = true; }
}
$("show-circuit").addEventListener("change", event => {
  $("circuit-card").hidden = !event.target.checked;
  try { localStorage.setItem("pcl-control-circuit", event.target.checked ? "1" : "0"); } catch (error) { /* storage blocked */ }
});
try { if (localStorage.getItem("pcl-control-circuit") === "0") { $("show-circuit").checked = false; $("circuit-card").hidden = true; } } catch (error) { /* storage blocked */ }

// ---- the switches ----
// Five levers: the plant's three steps and the ADC's quantization and noise. A lever shows where its command stands at the cursor (events, up to the
// start of the next period) and flipping it puts a change there: the changes after it are dropped and the record is simulated again from t = 0.
const lever = Object.fromEntries(KEYS.map(key => [key, $("sw-" + key)])), seedBox = $("seed");
const durationSelect = $("duration");
for (const n of PERIODS) durationSelect.append(el("option", { value: n, text: timeText2(n) }));
function timeText2(periods) { const s = periods / (spec?.simulation.fsw ?? 200e3); return s < 1e-3 ? `${Math.round(s * 1e6)} µs` : `${num(Number((s * 1e3).toPrecision(3)))} ms`; }
const periodT = () => 1 / (spec?.simulation.fsw ?? 200e3);
const nextPeriod = () => periodAfter(R.cursor, periodT());   // the period a change made now comes at: the one after the cursor's
let lastSync = "";
function syncSwitches() {
  const on = positionsAt(events, nextPeriod()), key = KEYS.map(k => on[k] ? 1 : 0).join("");
  if (key === lastSync) return;
  lastSync = key;
  for (const k of KEYS) { lever[k].setAttribute("aria-checked", String(on[k])); $("tg-" + k).dataset.on = String(on[k]); }
}
// a short word in the status, then the status as it was
function flash(text) {
  const before = lastStatus;
  setStatus(before[0], text);
  setTimeout(() => { if (lastStatus[1] === text) setStatus(...before); }, 3000);
}
function flip(key) {
  const next = flipped(events, key, nextPeriod(), settings.periods);
  if (!next) { flash(t("ctl.flip.noroom")); return; }   // no room left after the cursor
  events = next;
  lastSync = "";
  syncSwitches();
  hideVerdict(); expected = null; quietNotice();
  R.shown = null;
  run();
}
for (const key of KEYS) lever[key].addEventListener("click", () => flip(key));
// The tips: shown on hover and on focus (CSS), and by the small "i" where there is no hover (touch). The numbers are the plant's, from scenarios.json.
function paintTips() {
  const sim = spec?.simulation ?? { bits: 12, vfs: 20, fsw: 200e3 }, d = spec?.defaults ?? { vin: 24, vref: 9, load: 9, slew: 50, vinSlew: 20 };
  const levels = 2 ** sim.bits, lsb = sim.vfs / (levels - 1) * 1e3, f = (v, digits = 3) => num(Number(v.toPrecision(digits)));
  const [vref0, vref1] = COMMANDS.vref, [vin0, vin1] = COMMANDS.vin, [load0, load1] = COMMANDS.load;
  const text = {
    vref: t("ctl.tip.vref", num(String(vref0)), num(String(vref1)), num(String(d.slew)), f((vref0 - vref1) / d.slew * 1e3)),
    load: t("ctl.tip.load", num(String(load0)), num(String(load1)), f(d.vref / load0), f(d.vref / load1)),
    vin: t("ctl.tip.vin", num(String(vin0)), num(String(vin1)), num(String(d.vinSlew)), f((vin0 - vin1) / d.vinSlew), f(d.vref / vin0), f(d.vref / vin1)),
    quantize: t("ctl.tip.quantize", num(String(sim.bits)), number(levels), num(String(sim.vfs)), f(lsb)),
    noise: t("ctl.tip.noise", f(NOISE * 1e3), f(NOISE * 1e3 / lsb, 2)),
  };
  for (const key of KEYS) $("tip-" + key).textContent = text[key] + " " + t("ctl.tip.when");
}
for (const button of document.querySelectorAll(".tg-i")) button.addEventListener("click", () => {
  const box = button.closest(".tg"), open = !box.classList.contains("tip-open");
  for (const other of document.querySelectorAll(".tg.tip-open")) { other.classList.remove("tip-open"); other.querySelector(".tg-i").setAttribute("aria-expanded", "false"); }
  box.classList.toggle("tip-open", open);
  button.setAttribute("aria-expanded", String(open));
});
document.addEventListener("keydown", event => { if (event.key === "Escape") for (const box of document.querySelectorAll(".tg.tip-open")) { box.classList.remove("tip-open"); box.querySelector(".tg-i").setAttribute("aria-expanded", "false"); } });
function writeSettings() {
  seedBox.value = String(settings.seed);
  durationSelect.value = String(settings.periods);
  if (!R.data) redraw();   // the empty charts show the chosen duration
}
function readSettings() {
  const seed = Number(seedBox.value.trim());
  const ok = /^\d{1,10}$/.test(seedBox.value.trim()) && seed <= 2 ** 32 - 1;
  seedBox.toggleAttribute("aria-invalid", !ok);
  settings = { ...settings, periods: Number(durationSelect.value), seed: ok ? seed : settings.seed };
  events = events.filter(e => e.k < settings.periods - 1);   // a shorter record has no room for the later changes
  lastSync = "";
  syncSwitches();
  if (!R.data) redraw();
}
for (const box of [seedBox, durationSelect]) box.addEventListener("change", () => {
  readSettings(); hideVerdict(); expected = null; quietNotice(); persist(); R.shown = null; run();
});
seedBox.addEventListener("keydown", event => { if (event.key === "Enter") seedBox.dispatchEvent(new Event("change")); });

// ---- the examples, the drafts, and what is kept between visits ----
const select = $("example"), restoreButton = $("restore");
const titleOf = e => e.title[LANG] ?? e.title.en;
for (const e of ALL) select.append(el("option", { value: e.id, text: titleOf(e) }));
let fileOpened = false;   // a delivery file was opened in this visit
function marks() {
  for (const option of select.options) {
    const e = byId(option.value), changed = !!drafts[e.id];
    option.text = (changed ? "• " : "") + titleOf(e);
    option.title = changed ? t("filter.changed") : "";
    option.disabled = e.id === "file" && !fileOpened;   // no file, no code: the entry waits for one
  }
  restoreButton.disabled = !drafts[example.id];
}
function capture() {
  const draft = { code: editor.getValue(), knobs: Object.fromEntries(knobValues) };
  if (isAltered(draft, example)) drafts[example.id] = draft; else delete drafts[example.id];
  marks();
  persist();
}
const noteLink = $("example-note");
function put(ex, draft, first = false) {
  applying = true;
  example = ex;
  noteLink.hidden = !ex.note;   // the note that explains the example; none, no link
  if (ex.note) { noteLink.href = `/${LANG}/${ex.note}/`; noteLink.textContent = t("lab.note.example"); }
  if (ex.id !== "file") lastRegular = ex.id;
  select.value = ex.id;
  const d = draft || { code: ex.code, knobs: {} };
  setCode(d.code, !first);
  knobValues = new Map(Object.entries(d.knobs || {}));   // the knobs are found again by running the code
  knobList = [];
  knobPanel.set([]);
  $("knob-hint").hidden = true;
  applying = false;
  marks();
}
select.addEventListener("change", () => {
  capture();
  quietNotice(); hideVerdict(); expected = null;
  const ex = byId(select.value);
  put(ex, drafts[ex.id]);
  persist();
  run();
});
restoreButton.addEventListener("click", () => {
  if (!drafts[example.id]) return;
  undoing = { id: example.id, draft: drafts[example.id] };
  delete drafts[example.id];
  put(example, null);
  persist();
  run();
  showNotice();
});
$("undo").addEventListener("click", () => {
  if (!undoing || undoing.id !== example.id) return;
  const { draft } = undoing;
  quietNotice();
  drafts[example.id] = draft;
  put(example, draft);
  persist();
  run();
});

// The drafts and the switches, to localStorage: nothing is written over the limit, and a store that cannot be written is said once.
let warned = false, persistTimer = 0, persistPending = false;
function warnStore(key) {
  if (warned) return;
  warned = true;
  $("store-note").textContent = t(key);
  $("store-note").hidden = false;
}
function writeStore() {
  const text = buildStore({ current: example.id, settings, drafts, fallback: lastRegular });
  if (text === null) { warnStore("filter.store.big"); return; }
  try { localStorage.setItem(STORE, text); } catch (error) { warnStore("filter.store.off"); }
}
function persist() { clearTimeout(persistTimer); persistPending = true; persistTimer = setTimeout(flush, 300); }
function flush() { clearTimeout(persistTimer); if (!persistPending) return; persistPending = false; writeStore(); }
addEventListener("pagehide", flush);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
document.addEventListener("click", event => { if (event.target.closest?.("a[href]")) flush(); }, true);   // before the language link is followed
function restore() {
  let text = null;
  try { text = localStorage.getItem(STORE); } catch (error) { /* storage blocked */ }
  const kept = text ? parseStore(text, ALL.map(e => e.id)) : { current: null, settings: cleanSettings(null), drafts: {} };
  settings = kept.settings;
  drafts = {};
  for (const [id, draft] of Object.entries(kept.drafts)) if (isAltered(draft, byId(id))) drafts[id] = draft;
  // the address picks one of the site's examples (?plant=buck&preset=pid), never code
  const query = new URLSearchParams(location.search), preset = query.get("preset");
  const wanted = (!query.get("plant") || query.get("plant") === "buck") && preset && byId(preset) && !["mine", "file"].includes(preset) ? byId(preset) : null;
  const ex = wanted || byId(kept.current) || byId(DEFAULT_EXAMPLE);
  writeSettings();
  put(ex, drafts[ex.id], true);
}

// ---- the knobs ----
const knobPanel = createPanel($("knobs"), { onInput: knobTurned, onCommit: () => {}, hint: t("filter.knob.hint") });
let hintSeen = false;
try { hintSeen = localStorage.getItem("pcl-filter-knob-hint") === "1"; } catch (error) { /* storage blocked */ }
const showHint = () => { $("knob-hint").hidden = hintSeen || !knobList.length; };
// The knobs the code declares, from running it; the values are the page's, by name, and a value the student set stays if its knob is still there.
function applyKnobs(text) {
  const list = parseDeclared(text);
  for (const k of list) {
    const value = knobValues.has(k.name) ? clamp(k, knobValues.get(k.name)) : k.initial;
    k.value = value;
    value === k.initial ? knobValues.delete(k.name) : knobValues.set(k.name, value);
  }
  const names = new Set(list.map(k => k.name));
  for (const name of [...knobValues.keys()]) if (!names.has(name)) knobValues.delete(name);
  knobList = list;
  knobPanel.set(list);
  showHint();
}
let knobTimer = 0;
function knobTurned(name, value) {
  const knob = knobList.find(k => k.name === name);
  if (!knob) return;
  if (!hintSeen) { hintSeen = true; showHint(); try { localStorage.setItem("pcl-filter-knob-hint", "1"); } catch (error) { /* storage blocked */ } }
  knob.value = value;
  value === knob.initial ? knobValues.delete(name) : knobValues.set(name, value);
  hideVerdict(); expected = null; quietNotice(); capture();
  clearTimeout(knobTimer);
  knobTimer = setTimeout(() => run(), 80);   // a turn simulates again from the start
}

// ---- the files ----
$("save-lua").addEventListener("click", () => download("controller.lua", "text/plain;charset=utf-8", withNewline(editor.getValue())));
$("save-delivery").addEventListener("click", () => {
  if (!R.last || R.stale || JSON.stringify(R.last.events) !== JSON.stringify(events)) return;
  const l = R.last;
  download("delivery-buck.json", "application/json", build({ code: l.code, knobs: l.knobs, settings: l.settings, events: l.events, metrics: metricsOf(l.metrics), plant: { id: "buck", name: spec?.title?.en ?? "buck" } }));
});
$("open-delivery").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const read = await readText(file);
  if (read.why) { showVerdict("bad", t("ctl.file.refused." + read.why)); return; }
  if (kindOf(file.name, read.text) === "lua") {   // a .lua is only the code: it replaces the editor's, and the switches, the settings and the knobs stay
    const l = parseLua(read.text);
    if (!l.ok) { showVerdict("bad", t("ctl.file.refused." + l.why)); return; }
    capture();
    quietNotice();
    put(example, { code: l.code, knobs: Object.fromEntries(knobValues) });
    expected = null;
    capture();
    showVerdict("", t("ctl.file.opened.lua", file.name));
    run();
    return;
  }
  const r = parse(read.text);
  if (!r.ok) { showVerdict("bad", t("ctl.file.refused." + r.why)); return; }
  if (r.file.plant.id !== "buck") { showVerdict("bad", t("ctl.file.refused.plant")); return; }
  // the file only says what to simulate: its code goes to the editor, its events are the changes of the plant, the lab's plant is the plant, and the page simulates again
  capture();
  quietNotice();
  settings = cleanSettings(r.file.settings);
  events = r.file.events;
  stopPlay();
  toEnd = true;   // the record opens at its end, where the metrics are those of the whole record, as the file's
  lastSync = "";
  writeSettings();
  fileOpened = true;
  drafts.file = { code: r.file.code, knobs: r.file.knobs };   // in the page only: the store leaves it out (store.js)
  put(byId("file"), drafts.file);
  persist();
  expected = { ...r.file, name: file.name };
  hideVerdict();
  run();
});
function showVerdict(kind, text) { const v = $("verdict"); v.className = "verdict " + kind; v.textContent = text; v.hidden = false; }
function hideVerdict() { $("verdict").hidden = true; }
function verdict(want, got) {
  const c = compare(want.metrics, metricsOf(got));
  const other = want.lab && want.lab !== LAB_VERSION ? " " + t("ctl.file.lab", want.lab, LAB_VERSION) : "";
  if (c.match) showVerdict("ok", t("ctl.file.match", want.name) + other);
  else showVerdict("bad", t("ctl.file.differ", want.name, c.differ.map(k => t("ctl.metric.name." + k)).join(", ")) + other);
}

// ---- start ----
runButton.addEventListener("click", () => run());
restore();
syncSwitches();
setBusy(true, t("filter.loading.short"));
setStatus("loading", t("ctl.state.loading"));
paintMetrics();
paintTips();
loadCircuit();
fetch(SCENARIOS, { cache: "no-cache" }).then(r => r.json()).then(json => { spec ??= json; paintTips(); }).catch(() => {});   // the tips' numbers are the plant's
run();   // simulates the example as soon as the engine is ready; the page stays stopped at t = 0
