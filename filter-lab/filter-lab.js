// The digital filter lab, index.html: the student writes a filter in Lua (a function called for every sample) and the
// page measures its frequency response on the code itself, in two ways, and draws it. The Lua runs in a Web Worker
// (lua-worker.js, Wasmoon); the numbers are dsp.js's; the charts are the notes' figures' (widgets/common.js). The
// texts follow the page's language (i18n.js), the examples' code too (examples.js).
//   (a) the impulse response, through an FFT: all the frequencies at once, from a record of 8192 samples;
//   (b) a sweep of sines, each one measured on its own: the filter's gain at that frequency and amplitude.
// They agree for a linear filter; when they differ the filter is not linear at this amplitude (the fixed-point
// example). A reference, the b and a the student expects, is drawn over them and its largest error shown.
import { LANG, t, int } from "/assets/pcl/i18n.js";
import { Engine } from "/assets/lua/engine.js";
import { createCodeEditor } from "/assets/lua/code-editor.js";
import { download, withNewline, readText, kindOf } from "/assets/lua/lab-files.js";
import { explain as explainLua, kind } from "/assets/lua/explain.js";
import { el, css, canvasPlot, panel, line, hline, tag, slider, parseTyped, niceRange, hz, decade, num } from "/assets/notes/widgets/common.js";
import { cursorLine, cursorDot } from "/assets/pcl/plot.js";
import { referencePhase, unwrapSteps, onBranch, branchNear, axisFor, breaks } from "/assets/pcl/phase.js";
import { TONE_M, AGREE_DB, AGREE_DEG, parseCoefficients, responseOf, lateTail, wrapDeg, toDb, toDeg, referenceError, nearest, gainRange, showLength } from "./dsp.js";
import { measureFilter, measureFast, diagnose, MeasureError } from "./measure.js";
import { createMeasurer } from "./measurer.js";
import { referenceFor } from "./refmatch.js";
import { renamedMessage, missingFilterMessage } from "./oldnames.js";
import { parseDeclared, clamp, roundValue } from "./knobs.js";
import { knobLiterals, formatLiteral, applyFileKnobs } from "/assets/lua/knob-code.js";
import { createPanel } from "./knob-view.js";
import { build, parse, parseLua, compare, matchesRun, LAB_VERSION } from "./delivery.js";
import { EXAMPLES, DEFAULT_EXAMPLE, formatList } from "./examples.js";
import { MAX_CHARS, MAX_COEFFS_TEXT, MAX_FS_TEXT, MINE, checkCode, isAltered, parseStore, buildStore } from "./drafts.js";

const $ = id => document.getElementById(id);
const TOTAL_MS = 8000;       // a whole measurement
const STORE = "pcl-filter-lab";
const MAX_SHOWN = 2048;      // samples of a time response, at most

// ---- the Lua engine: a worker the page can kill (assets/lua/engine.js) ----
// engineUp: the worker has answered its init, so a measurement needs no "Loading…" before it
let engineUp = false;
const newEngine = () => {
  const made = new Engine("/filter-lab/lua-worker.js", { deps: { prelude: "/filter-lab/prelude.lua" } });
  engineUp = false;
  made.ready.then(reply => { if (reply.ok && made === engine) engineUp = true; });
  return made;
};

// ---- the page's state ----
const S = {
  fs: 48000, amp: 0.5, xmin: 10, adjusting: false, edited: false, marginal: false, impFaded: false, fastValid: true, refApplies: true, total: 0,
  imp: null, sweep: null, ref: null, refCurve: null,          // { f, db, deg }
  h: null, step: null, hLen: 16, stepLen: 16,                 // the time responses, for a unit input
  gain: gainRange([]), verdict: null, why: null, offset: false, dropped: 0, droppedRange: null,
  agree: null, refError: null,                                // what the chips say
  hover: null,                                                // the pointed frequency, snapped to a measured one
  stale: false, none: false, failed: false,                   // the last run failed: the charts are the previous result's, or there is none
  cont: true,                                                 // the phase chart: continuous (true) or wrapped to ±180°
};
let engine = newEngine();
const ALL = [...EXAMPLES, MINE];   // the examples, then "My filter"
const find = id => ALL.find(e => e.id === id);
let example = find(DEFAULT_EXAMPLE);
let refDirty = false;
// the knobs the code declares ({ name, initial, min, max, unit, scale, integer, value }). The code holds their values (the number of knob()'s second
// argument: turning a knob rewrites it); knobValues is only the reserve of a knob whose call cannot be rewritten (knob-code.js), by name
let knobList = [], knobValues = new Map();
// where a knob's initial value is read from: the example's own code (a knob it declares), else the code as it was last typed or opened (snapshot);
// writing: a knob is writing its value into the editor, which is not the student's edit
let exampleLits = new Map(), snapshot = new Map(), writing = false;

// ---- the editor ----
// CodeMirror (assets/lua/code-editor.js): numbers, folding, Lua colours, Tab for two spaces (Esc, then Tab, moves on). A code over the
// limits is refused whole, never cut or half inserted: a paste, a long run of typing and a drop are stopped before they happen.
let limitShown = false;
const editor = createCodeEditor($("editor"), {
  label: t("filter.editor"), describedBy: "hint error",
  names: ["knob", "fs", "f32", "to_q15", "from_q15", "sat16", "asr"],   // what prelude.lua and core.lua add to the student's environment
  accept: checkCode,
  onRefuse: (problem, { paste }) => { showMessage(t("filter.limit." + problem.kind, int(problem.limit), paste)); limitShown = true; },
  onRun: () => run(),
  phrases: t("editor.phrases"),
  fullscreen: { enter: t("filter.fullscreen"), exit: t("filter.fullscreen.exit"), run: t("filter.run") },
  onChange() {
    if (writing) return;   // a knob wrote its number: knobTurned does the rest
    if (limitShown) { limitShown = false; clearError(); }
    editor.clearError();
    if (!applying) { lastChange = "code"; measurer.invalidate(); quietNotice(); readKnobs(); capture(); if (!S.edited && hasResult()) markEdited(); }   // what is on the charts is not of this code
  },
});
const markLine = (n, text) => (n ? editor.markError(n, text) : editor.clearError());   // text: what the full-screen bar says of the error
// Replaces the whole text, keeping the editor's undo where it can.
const setCode = (text, keepUndo = true) => editor.setValue(text, { keepUndo });
document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); run(); }
});

// ---- the status, the error ----
const status = $("status"), statusText = $("status-text"), runButton = $("run"), runText = $("run-text");
let lastStatus = ["loading", ""], notice = false;
function setStatus(state, text) {
  lastStatus = [state, text];
  if (!(["running", "loading"].includes(state))) stable = [state, text];
  paintStatus();
}
// "Restored" and the Undo button take the place of "Ready" after the restore button, and stay until the student does something else (no time limit:
// the draft it brings back is what the knobs' values are in)
function paintStatus() {
  const [state, text] = lastStatus, shown = notice && state === "ready";
  status.dataset.state = state;
  statusText.textContent = shown ? t("filter.restored") : text;
  editor.setStatus(state, statusText.textContent);   // the full-screen bar's
  $("undo").hidden = !notice;
}
function showNotice() {
  notice = true;
  paintStatus();
}
function quietNotice() {
  if (!notice) return;
  notice = false;
  undoing = null;
  paintStatus();
}
// Run is aria-disabled while it measures, not disabled: the focus stays on it, and a second press (once it is done) measures again
const busy = () => runButton.getAttribute("aria-disabled") === "true";
function setBusy(on, label) {
  runButton.setAttribute("aria-disabled", String(on));
  runText.textContent = label || t("filter.run");
  editor.setBusy(on, runText.textContent);
}
const seconds = ms => (ms < 1000 ? num((ms / 1000).toFixed(2)) : num((ms / 1000).toFixed(1))) + " s";

// Lua's messages in plain words, when it is a kind this page knows; else the message as it is (assets/lua/explain.js).
const LABELS = { line: n => t("filter.err.line", n), code: () => t("filter.err.code"), sample: n => t("filter.err.sample", n - 1), lua: () => t("filter.err.lua") };
const explain = raw => explainLua(raw, { lang: LANG, labels: LABELS, special: body => {
  if (body === "@nofunction" || body === "@nofunction:filtro") return missingFilterMessage(body.endsWith(":filtro"), editor.getValue());
  if (body.startsWith("@returned:")) {
    const type = body.slice(10);
    return { en: `The function returned ${kind(type)} instead of a number (a missing return?).`, pt: `A função devolveu ${kind(type, "pt")} em vez de um número (faltou o return?).` };
  }
  return renamedMessage(body);
} });
function showError(info) {
  const box = $("error");
  box.replaceChildren(...[el("p", {}, el("strong", { text: info.where + (info.when ? " " + info.when : "") + ". " }), info.text),
                          info.original ? el("p", { class: "orig", lang: "en" },   // Lua's own message is English: marked, and told apart from our sentence
                            info.explained ? el("span", { lang: LANG === "pt" ? "pt-BR" : "en", text: t("filter.err.orig") + " " }) : null, el("code", { text: info.original })) : null].filter(Boolean));
  $("hint").hidden = true;
  const said = info.where + (info.when ? " " + info.when : "") + ". " + info.text;
  markLine(info.line, said);   // the editor shows the marked line, unfolding a block that hides it
  if (!info.line) editor.setMessage(said);
}
function showMessage(text) {   // an error that is not the code's: the engine, the time
  const box = $("error");
  box.replaceChildren(el("p", {}, text));
  $("hint").hidden = true;
  markLine(0);
  editor.setMessage(text);
}
function clearError() {
  $("error").replaceChildren();   // the box stays in the page (a live region that is always there is read when it fills), empty

  $("hint").hidden = false;
  markLine(0);
}

// ---- the measurement ----
// The measurement is measure.js's; this is the worker's side of it.
const send = message => engine.send(message);
const measure = () => measureFilter({ send, src: editor.getValue(), fs: readFs(), amp: S.amp, knobs: [...knobValues], budgetMs: TOTAL_MS });

// The measurements are the measurer's (measurer.js): one at a time, and a result of a state that has changed since it started is
// thrown away whole. run() is the complete one; the quick one is asked for by a knob being turned.
let fullStarted = 0, stable = ["loading", ""];
const measurer = createMeasurer({
  full: async () => {
    fullStarted = performance.now();
    if (engine.dead) engine = newEngine();   // a start that failed is tried again
    if (!engineUp) {   // the engine is loading: said once, not at every run
      setBusy(true, t("filter.loading.short"));
      setStatus("loading", t("filter.state.loading"));
      if (!(await engine.ready).ok) throw new MeasureError("engine", "engine");
    }
    setBusy(true, t("filter.running"));
    setStatus("running", t("filter.state.running"));
    return measure();
  },
  fast: async () => {
    const started = performance.now();
    if (engine.dead || !(await engine.ready).ok) return null;   // the full measurement, when the knob is let go, says why
    const result = await measureFast({ send, src: editor.getValue(), fs: readFs(), amp: S.amp, knobs: [...knobValues], budgetMs: TOTAL_MS });
    result.ms = Math.round(performance.now() - started);
    return result;
  },
  onFull: result => {
    show(result);
    clearError();
    setStatus("ready", t("filter.state.ready", seconds(performance.now() - fullStarted)));
  },
  onFast: applyFast,
  onError: report,
  onDiscard: () => { discarded = true; },
  onIdle: () => {
    setBusy(false);
    if (discarded) {   // a measurement was thrown away and nothing replaced it
      discarded = false;
      if (lastChange === "code") markEdited();   // the code changed: the student runs it when ready
      else if (!shownOnce) run();                // nothing was shown yet: measure the state as it is
      else if (["running", "loading"].includes(lastStatus[0])) setStatus(...stable);
    } else if (["running", "loading"].includes(lastStatus[0])) setStatus(...stable);   // back to how things stood
  },
});
let discarded = false, lastChange = "other", shownOnce = false;
// whether the page shows any result of a measurement (a verdict with no curve is one)
const hasResult = () => !!(S.sweep || S.imp || S.verdict);
// The code changed after what the charts show (or while it was measured, and that result was thrown away): the charts, if any, are faded, and the status says why
function markEdited() {
  S.edited = true;
  S.stale = hasResult();
  S.adjusting = false;
  setStatus("idle", t("filter.state.edited"));
  chips();
  labels();
  redraw();
}
function run() {
  clearTimeout(pickTimer);
  const problem = checkCode(editor.getValue());   // defence in depth: the worker is never sent more than the limits
  if (problem) { refuse(problem, false); setStatus("error", t("filter.state.error")); return; }
  measurer.full();
}

// What a failed measurement says: the code's error, a timeout, an engine that failed; the charts stay, faded
function report(error) {
  const turned = S.adjusting;   // a knob was being turned: it must still turn, to go back to a value that worked
  if (!(error instanceof MeasureError)) {   // a failure of the page itself: said, never left as "Measuring…"
    showMessage(t("filter.err.internal", String(error && error.message || error)));
    setStatus("error", t("filter.state.failed"));
  } else if (error.kind === "timeout") {
    engine.kill();
    engine = newEngine();   // the next run finds a new one, loading in the meantime
    showMessage(t("filter.err.timeout"));
    setStatus("timeout", t("filter.state.timeout"));
  } else if (error.kind === "total") {
    engine.kill();
    engine = newEngine();
    showMessage(t("filter.err.total"));
    setStatus("timeout", t("filter.state.timeout"));
  } else if (error.kind === "engine") {
    showMessage(t("filter.err.engine", ""));
    setStatus("error", t("filter.state.failed"));
    engine.kill();
  } else if (error.kind === "fatal") {
    showMessage(t("filter.err.internal", error.message));
    setStatus("error", t("filter.state.failed"));
    engine.kill();
  } else {
    showError(explain(error.message));
    setStatus("error", t("filter.state.error"));
  }
  S.failed = !turned && error instanceof MeasureError && !["engine", "fatal"].includes(error.kind);   // the code is at fault (an error, too slow): its knobs stop turning
  if (expected && (matchesRun(expected, inputs()) || matchesRun(expected, { ...inputs(), knobs: expected.knobs }))) { showVerdict("bad", t("filter.file.error", expected.name)); expected = null; }   // knobs the page could not set too
  S.stale = hasResult();   // the charts show the last result, faded, and the strip says there is no new one (none at all: it says there is no measurement)
  S.none = !S.stale;
  S.edited = false;        // an error is newer than the edit that preceded it: the strip points at the error
  S.adjusting = false;
  knobPanel.freeze(S.failed);
  chips();
  labels();
  redraw();
}


// ---- the result ----
function show(result) {
  const { fs, amp } = result, d = diagnose(result);
  S.fs = fs; S.amp = amp; S.stale = false; S.none = false; S.failed = false; S.adjusting = false; S.edited = false; S.impFaded = false; shownOnce = true;
  knobPanel.freeze(false);
  applyKnobs(result.knobs);
  S.xmin = 10 ** Math.floor(Math.log10(fs / TONE_M));
  S.verdict = d.verdict; S.marginal = !!d.marginal; S.why = d.why; S.offset = d.offset; S.dropped = d.dropped; S.total = d.total; S.droppedRange = d.droppedRange; S.agree = d.compare;
  S.imp = d.impulse; S.sweep = d.sweep;
  // the time charts show the output as it is, with its initial state or DC level; the frequency charts, the linear part
  S.h = Float64Array.from(result.raw.impulse, v => v / amp);
  S.step = Float64Array.from(result.raw.step, v => v / amp);
  S.hLen = showLength(S.h, MAX_SHOWN);
  S.stepLen = showLength(S.step, MAX_SHOWN);
  S.hover = null;   // the pointed frequency was of the measures that were
  readoutText();
  analyse();
  last = measured();
  if (expected && matchesRun(expected, last)) verdictOf(expected, last.result);   // the file's own measurement: is its result the file's?
  else if (expected && matchesRun(expected, { ...last, knobs: expected.knobs })) notComparable(expected, last.knobs);   // the same, but the page could not set a knob as the file has it
  paintFiles();
}

// The reference and everything that depends on it, or on the measures only: the gain's range, the chips, the labels.
function analyse() {
  const ref = readReference();
  S.ref = ref;
  S.refCurve = null;
  if (ref) {
    const curve = { f: [], db: [], deg: [] }, top = S.fs / 2, points = 1200;   // dense enough for the unwrapping, even of a long delay
    for (let i = 0; i <= points; i++) {
      const f = S.xmin * (top / S.xmin) ** (i / points), [re, im] = responseOf(ref, f, S.fs);
      curve.f.push(f); curve.db.push(toDb(re, im)); curve.deg.push(toDeg(re, im));
    }
    S.refCurve = curve;
  }
  S.gain = gainRange([S.sweep?.db || [], S.imp ? S.imp.db.filter((_, i) => S.imp.f[i] >= S.xmin) : [], (S.refCurve?.db || []).filter(v => v < 200)]);   // a point of 0/0 (a pole on the circle) is no gain
  continuePhase();
  S.refError = null;
  if (ref && S.sweep && !S.adjusting) S.refError = { sweep: referenceError(S.sweep, ref.b, ref.a, S.fs, ref), impulse: S.imp ? referenceError(S.imp, ref.b, ref.a, S.fs, ref) : null };
  chips();
  labels();
  redraw();
}

// The continuous phase of each curve (assets/pcl/phase.js). The reference is known at any frequency, so its phase is exact (S.exact), and the
// others sit on its branch: the sweep's few points, and the FFT's bins where the magnitude is over the chart's cut. Without a reference the
// FFT is unwrapped by its steps alone, and the sweep sits on the FFT's branch. When the FFT's steps are too large to tell a turn from a jump
// (a delay of more than a quarter of the record), the continuous phase is not offered: S.fallback shows ±180° with a note.
function continuePhase() {
  S.fallback = false;
  S.exact = null;
  if (S.ref) {
    // one per reference and rate: the typing of a box that changes nothing, the knob of another band, do not find the roots again
    const key = JSON.stringify([S.ref.sections || [S.ref.b, S.ref.a], S.fs]);
    if (exactKey !== key) { exactKey = key; exactCache = referencePhase(S.ref, S.fs); }
    if (exactCache.reliable) {
      S.exact = exactCache;
      if (S.refCurve) { S.refCurve.degU = S.refCurve.f.map(f => S.exact.at(f)); S.refCurve.deg = S.refCurve.degU.map(wrapDeg); }   // the wrapped one too: no angle of a zero at fs/2
    } else S.fallback = true;
  }
  const at = S.exact?.at, aliased = !!S.h && lateTail(S.h);
  // The measured curves are the code's, and begin where it does, at the principal value of its first bin: the FFT by its own steps (where one could
  // be a turn or a jump, the whole turns nearest to what the reference does over it), the tones on the FFT's branch. A code that is not the reference
  // does not bend them to it. Where the steps cannot be read (an echo past 3/4 of the record), each bin goes to the reference's branch, or, with
  // none, the phase is not offered.
  if (S.imp) {
    const shown = S.imp.db.map(v => v >= S.gain.low), f = S.imp.f;
    if (at && aliased) S.imp.degU = S.imp.deg.map((v, i) => (shown[i] ? onBranch(v, at(f[i])) : NaN));
    else {
      const ref = at && Float64Array.from(f, (v, i) => (shown[i] ? at(v) : NaN));   // the reference once per bin, not once per use
      const steps = unwrapSteps(S.imp.deg, shown, ref && ((i, j) => ref[j] - ref[i]), ref && (i => ref[i]));
      S.imp.degU = steps.deg;
      if (!at && (!steps.reliable || aliased)) S.fallback = true;
    }
  }
  if (S.sweep) {
    if (S.imp && !S.fallback && !(at && aliased)) S.sweep.degU = branchNear(S.sweep.deg, S.sweep.f, S.imp.f, S.imp.degU);
    else if (at) S.sweep.degU = S.sweep.deg.map((v, i) => onBranch(v, at(S.sweep.f[i])));
    else S.sweep.degU = Array.from(S.sweep.deg);
  }
}
let exactKey = "", exactCache = null;
// whether the charts show the continuous phase: chosen, and possible
const contOn = () => S.cont && !S.fallback;
// the phase a series shows: the continuous one or the atan2's
const degOf = series => (contOn() && series.degU ? series.degU : series.deg);

// ---- the chips above the charts: do the measures agree, how far is the reference ----
// The short text shows an error under a thousandth as "< 0.001"; the exact value is in the detail
const errorText = (v, short = false) => (v === 0 ? "0" : v < 1e-3 ? (short ? "< 0.001" : num(v.toExponential(1))) : num(v.toFixed(v < 10 ? 3 : 1)));
const chip = (type, text, detail) => ({ type, text, detail });
// Three fixed slots, so nothing moves from one run to the next: the verdict, the reference's error, and a quiet note
// (the zero-input output, the tones left out; several are joined with "·", the full texts in the title). A chip is a button: its detail
// opens in the line under the strip, which a touch screen or the keyboard could not read in a tooltip.
const chipBox = $("chips"), chipDetail = $("chip-detail");
let chipSlots = [], chipKey = "", chipOpen = -1;   // chipOpen: the slot whose detail is shown, or -1
// "Sweep × reference": the × is a "versus" for the eye; the screen reader is told so
function chipText(text) {
  const at = text.indexOf(" × ");
  return at < 0 ? [text] : [text.slice(0, at + 1), el("span", { "aria-hidden": "true", text: "×" }), el("span", { class: "sr-only", text: t("filter.vs") }), text.slice(at + 2)];
}
function chipView(c, i) {
  const note = c.type === "note";   // the quiet line of the third slot: no box, no mark
  return el("p", { class: note ? "note-line" : `chip ${c.type}` }, el("button", { type: "button", class: "chip-btn", "data-slot": i, "aria-expanded": String(i === chipOpen), "aria-controls": "chip-detail", title: c.detail },
    note ? null : el("i", { class: "mark", "aria-hidden": "true" }), el("span", {}, ...chipText(c.text))));
}
function paintChips(slots) {
  chipBox.setAttribute("aria-busy", String(S.adjusting));   // a knob turning: the strip is not read at every step
  if (chipOpen >= 0 && !slots[chipOpen]?.detail) chipOpen = -1;
  const key = JSON.stringify([slots, chipOpen]);
  if (key === chipKey) return;   // the same words: the screen reader is not told again
  chipKey = key;
  chipSlots = slots;
  const focused = document.activeElement?.closest?.(".chip-btn")?.dataset.slot;
  chipBox.replaceChildren(...slots.map((c, i) => (c ? chipView(c, i) : el("span", { class: "slot", "aria-hidden": "true" }))));
  chipDetail.textContent = chipOpen >= 0 ? slots[chipOpen].detail : "";
  if (focused !== undefined) chipBox.querySelector(`.chip-btn[data-slot="${focused}"]`)?.focus();
}
chipBox.addEventListener("click", event => {
  const button = event.target.closest(".chip-btn");
  if (!button) return;
  chipOpen = chipOpen === +button.dataset.slot ? -1 : +button.dataset.slot;
  for (const b of chipBox.querySelectorAll(".chip-btn")) b.setAttribute("aria-expanded", String(+b.dataset.slot === chipOpen));
  chipDetail.textContent = chipOpen >= 0 ? chipSlots[chipOpen].detail : "";
  chipKey = JSON.stringify([chipSlots, chipOpen]);
});
function chips() {
  if (typeof paintFiles === "function" && saveDelivery) paintFiles();
  const slots = [null, null, null];
  if (S.edited) { slots[0] = chip("info", t("filter.chip.edited"), t("filter.chip.edited.detail")); paintChips(slots); return; }   // the code changed after what the charts show
  if (S.stale) { slots[0] = chip("info", t("filter.chip.stale"), t("filter.chip.stale.detail")); paintChips(slots); return; }   // never the last result as if it were current
  if (S.none) { slots[0] = chip("info", t("filter.chip.none"), t("filter.chip.none.detail")); paintChips(slots); return; }   // an error before any measurement
  if (S.adjusting) { slots[0] = chip("info", t("filter.chip.adjusting"), t(S.fastValid ? "filter.chip.adjusting.detail" : "filter.chip.adjusting.hidden")); paintChips(slots); return; }   // a knob is being turned: no verdict yet
  const verdict = S.verdict, notes = [];
  const gap = S.agree && (S.agree.db >= AGREE_DB || S.agree.deg >= AGREE_DEG) ? S.agree : null;
  const measured = S.total - S.dropped, mostly = !S.marginal && S.total > 0 && S.dropped > S.total / 2 && !["unstable", "zero", "dead"].includes(verdict);
  if (verdict === "unstable") slots[0] = chip("warn", t("filter.chip.unstable"), t("filter.chip.unstable.detail"));
  else if (S.marginal && verdict === "short") slots[0] = chip("warn", t("filter.chip.marginal"), t("filter.chip.marginal.detail"));   // a longer record, a higher cutoff or a lower rate would not help
  else if (mostly) {   // the sweep could not follow the response: the impulse is the measurement if it is the filter's, else there is none
    slots[0] = S.imp ? chip("info", t("filter.chip.long", measured, S.total), t("filter.chip.long.detail", measured, S.total))
                     : chip("warn", t("filter.chip.nomeasure", measured, S.total), t("filter.chip.nomeasure.detail", measured, S.total));
  }
  else if (verdict === "zero") slots[0] = chip("warn", t("filter.chip.zero"), t("filter.chip.zero.detail"));
  else if (verdict === "dead") slots[0] = chip("warn", t("filter.chip.dead"), t("filter.chip.dead.detail"));
  else if (verdict === "nonlinear") {
    slots[0] = gap ? chip("warn", t("filter.chip.differ", num(gap.db.toFixed(1))), t(S.why === "sweep" ? "filter.chip.differ.detail" : "filter.chip.differ.linearity", num(gap.db.toFixed(1)), hz(gap.f)))
                   : chip("warn", t("filter.chip.nonlinear"), t("filter.chip.nonlinear.detail"));
  } else if (verdict === "short") slots[0] = chip("info", t("filter.chip.short"), t("filter.chip.short.detail"));
  else if (verdict === "agree" && S.agree) slots[0] = chip("ok", t("filter.chip.agree", errorText(S.agree.db, true)), t("filter.chip.agree.detail", errorText(S.agree.db), errorText(S.agree.deg)));
  if (!S.refApplies && !refDirty) slots[1] = chip("info", t("filter.chip.refna"), t("filter.chip.refna.detail"));
  else if (S.refError?.sweep) {
    const s = S.refError.sweep, i = S.refError.impulse;
    slots[1] = chip("versus", t("filter.chip.ref", errorText(s.db, true), errorText(s.deg, true)),
                    t("filter.chip.ref.detail", errorText(s.db), errorText(s.deg)) + (i ? t("filter.chip.ref.impulse", errorText(i.db), errorText(i.deg)) : ""));
  }
  if (example.minFs && S.fs < example.minFs) notes.push([t("filter.chip.minfs", hz(example.minFs)), t("filter.chip.minfs.detail", hz(example.minFs))]);
  if (S.offset && !["unstable", "zero"].includes(verdict)) notes.push([t("filter.chip.offset"), t("filter.chip.offset.detail")]);
  if (S.dropped && !mostly && !["unstable", "zero", "dead"].includes(verdict)) {
    const [lo, hi] = S.droppedRange;
    notes.push([t("filter.chip.dropped", S.dropped, hz(lo), hz(hi)), t("filter.chip.dropped.detail", S.dropped, hz(lo), hz(hi))]);
  }
  if (notes.length) slots[2] = chip("note", notes.map(n => n[0]).join(" · "), notes.map(n => n[1]).join(" "));
  paintChips(slots);
}

// ---- the charts ----
const plots = $("plots");
const legendRow = el("div", { class: "w-legend keys" },
  ...[["--vout", t("filter.key.impulse"), "solid"], ["--trigger", t("filter.key.sweep"), "ring"], ["--text", t("filter.key.ref"), "dashed"]].map(([color, text, style]) =>
    el("span", {}, el("i", { class: "w-key " + style, style: `--c: var(${color})` }), text)));
const readout = el("p", { class: "readout" });
// what a key press on a chart reads out, said once the cursor has stopped (not at every step of a held arrow)
const readLive = el("p", { class: "sr-only", "aria-live": "polite" });
let liveTimer = 0;
const announce = () => { clearTimeout(liveTimer); liveTimer = setTimeout(() => { readLive.textContent = [...readout.children].map(e => e.textContent.trim()).join(". "); }, 300); };
const charts = el("div", { class: "charts" });
const timeRow = el("div", { class: "time-row" });
$("toolrow").prepend(legendRow);
// the legend names only the curves that are drawn: no impulse + FFT when the response does not die out, no sweep before the first measurement, no reference when there is none
const legendKeys = [...legendRow.children];
const paintLegend = () => {
  const drawn = [S.imp, S.sweep, S.refCurve];
  legendKeys.forEach((key, i) => { key.style.display = drawn[i] ? "" : "none"; });
  legendRow.style.display = drawn.some(Boolean) ? "" : "none";
};
// "continuous phase | ±180°": a pair of buttons, the continuous one the default, kept with the page's other preferences
const phaseButtons = [["cont", t("filter.phase.cont")], ["wrap", t("filter.phase.wrap")]].map(([mode, text]) =>
  el("button", { type: "button", class: "seg", "data-mode": mode, text, onclick: () => setPhaseMode(mode === "cont") }));
const phaseSwitch = el("div", { class: "seg-group", role: "group", "aria-label": t("filter.phase.label") }, ...phaseButtons);
legendRow.after(phaseSwitch);
function paintPhaseSwitch() { for (const b of phaseButtons) b.setAttribute("aria-pressed", String((b.dataset.mode === "cont") === S.cont)); }
function setPhaseMode(cont) {
  if (S.cont === cont) return;
  S.cont = cont;
  paintPhaseSwitch();
  labels();
  readoutText();
  redrawFreq();
  persist();
}
paintPhaseSwitch();
plots.append(readout, readLive, charts);

const MARGIN = { left: 46, right: 12 };
const colorOf = { impulse: "--vout", sweep: "--trigger", ref: "--text", step: "--il" };

// The phase's line is broken where it jumps (wrapped: from +180 to -180; continuous: a zero of the magnitude), so no line crosses the plot
const broken = (f, deg) => breaks(f, deg, contOn() ? 150 : 180);
function rings(g, p, f, y, color, alpha = 1) {
  g.save();
  g.globalAlpha = alpha;
  g.lineWidth = 1.8; g.strokeStyle = css(color); g.fillStyle = css("--panel");
  p.clip(() => f.forEach((x, i) => {
    if (!Number.isFinite(y[i])) return;
    g.beginPath(); g.arc(p.X(x), p.Y(y[i]), 3, 0, 2 * Math.PI); g.fill(); g.stroke();
  }));
  g.restore();
}
// the phase of a series where its magnitude is over the cut (elsewhere it is noise, or a jump across a zero)
const visibleDeg = series => degOf(series).map((v, i) => (series.db[i] >= S.gain.low ? v : NaN));
// the phase axis: continuous, it fits the curves (marks at multiples of 90° or more); wrapped, it is ±180° (the caller's)
function phaseAxis() {
  const all = [];
  for (const series of [S.imp, S.sweep, S.refCurve]) if (series) visibleDeg(series).forEach((v, i) => { if (series.f[i] >= S.xmin) all.push(v); });
  return axisFor(all);
}
function freqChart(kind, height) {
  const plot = canvasPlot(charts, { height, hover: true, draw: (g, w, h) => {
    const bottom = kind === "phase" ? 42 : 8, top = 24;
    g.save();
    const fade = S.stale ? 0.45 : 1;   // the curves of a result that is out of date; the axes and the texts stay as they are
    const box = { left: MARGIN.left, top, width: w - MARGIN.left - MARGIN.right, height: h - top - bottom };
    const x = { min: S.xmin, max: S.fs / 2, log: true, format: f => decade(f) };
    const y = kind === "gain" ? { min: S.gain.low, max: S.gain.high, ticks: S.gain.ticks, format: v => num(v) }
                              : { ...(contOn() ? phaseAxis() : { min: -180, max: 180, ticks: [-180, -90, 0, 90, 180] }), format: v => num(v) };
    const p = panel(g, box, x, y, { xLabels: false });
    g.fillStyle = css("--muted"); g.font = "11px system-ui, sans-serif"; g.textAlign = "left";
    g.fillText(kind === "gain" ? t("filter.axis.gain") : t("filter.axis.phase"), 4, 14);
    // the Nyquist frequency, the plot's right edge
    g.save(); g.strokeStyle = css("--cursor"); g.lineWidth = 1; g.setLineDash([2, 3]);
    const edge = Math.round(box.left + box.width) - 0.5;
    g.beginPath(); g.moveTo(edge, top); g.lineTo(edge, top + box.height); g.stroke(); g.restore();
    if (kind === "phase") {
      g.fillStyle = css("--muted"); g.textAlign = "center";
      for (let d = S.xmin; d <= S.fs / 2; d *= 10) {
        const px = p.X(d);
        if (px > box.left + box.width - 110) continue;   // the fs/2 label has this corner
        g.fillText(decade(d), px, top + box.height + 20);
      }
      g.textAlign = "right";
      g.fillText(`fs/2 = ${hz(S.fs / 2, undefined, true)}`, box.left + box.width, top + box.height + 20);
      g.textAlign = "center";
      g.fillText(t("filter.axis.freq"), box.left + box.width / 2, h - 3);
      g.textAlign = "left";
    }
    const draw = (series, style, markers) => {
      if (!series) return;
      // the phase is not drawn where the magnitude is cut off the plot: it is rounding noise or a jump across a zero there
      const ys = kind === "gain" ? series.db : visibleDeg(series);
      if (kind === "gain") line(g, p, series.f, ys, style);
      else { const [wx, wy] = broken(series.f, ys); line(g, p, wx, wy, style); }
      if (markers) rings(g, p, series.f, ys, colorOf.sweep, style.alpha ?? 1);
    };
    if (S.imp) draw(S.imp, { color: colorOf.impulse, width: 1.4, alpha: fade * (S.adjusting && S.impFaded ? 0.3 : 1) });
    draw(S.refCurve, { color: colorOf.ref, width: 1.6, dash: [6, 4], alpha: fade });
    draw(S.sweep, { color: colorOf.sweep, width: 1.7, alpha: fade * (S.adjusting ? 0.3 : 1) }, true);
    if (!S.imp && !S.sweep && S.verdict && !S.stale) tag(g, t(S.verdict === "unstable" ? "filter.nocurve.nonfinite" : "filter.nocurve.other"), box.left + 8, top + 18, "--muted");   // a result with nothing to draw says so on the chart
    if (kind === "phase" && S.cont && S.fallback) tag(g, t("filter.phase.fallback"), box.left + box.width - 6, top + box.height - 6, "--muted", "right");
    if (kind === "gain" && S.gain.cut) tag(g, t("filter.cut", num(S.gain.low)), box.left + 8, top + box.height - 6, "--muted");
    if (S.hover !== null) {
      const px = p.X(S.hover);
      cursorLine(g, px, top, top + box.height);
      for (const [series, color] of [[S.imp, colorOf.impulse], [S.sweep, colorOf.sweep], [S.ref ? REF : null, colorOf.ref]]) {
        const v = series && valueAt(series, S.hover, kind);
        if (Number.isFinite(v) && v >= y.min && v <= y.max) cursorDot(g, px, p.Y(v), color);
      }
    }
    if (kind === "gain" && S.stale) tag(g, t(S.edited ? "filter.stale.edited" : "filter.stale"), box.left + box.width, top - 7, "--bad", "right");   // on the title line, above the plot, where it hides no curve (the axis name has the left)
    g.restore();
  } });
  pointerOn(plot, kind);
  plot.box.setAttribute("data-kind", kind);
  return plot;
}
// the reference's value at f is computed there (its curve is a drawing aid): this stands for it in readouts
const REF = { ref: true };
function valueAt(series, f, kind) {
  if (series.ref) {
    if (!S.ref) return NaN;
    if (kind === "phase" && contOn()) return S.exact.at(f);
    const [re, im] = responseOf(S.ref, f, S.fs);
    return kind === "gain" ? toDb(re, im) : toDeg(re, im);
  }
  const i = nearest(series.f, f);
  return i < 0 ? NaN : kind === "gain" ? series.db[i] : degOf(series)[i];
}

// The pointed frequency snaps to the nearest measured one (the sweep's tones, else the FFT's bins), so the three
// curves are read at the same frequency. A touch keeps its place after the finger goes.
let keyCursor = false;   // the cursor was put there by the keys: it goes away when the chart loses the focus
function pointerOn(plot, kind) {
  const place = event => {
    const list = S.sweep?.f.length ? S.sweep.f : S.imp?.f;
    if (!list) return;
    const rect = plot.canvas.getBoundingClientRect(), width = rect.width - MARGIN.left - MARGIN.right;
    const u = (event.clientX - rect.left - MARGIN.left) / width;
    if (u < -0.02 || u > 1.02) return;
    const f = S.xmin * (S.fs / 2 / S.xmin) ** Math.min(1, Math.max(0, u));
    S.hover = list[nearest(list, f)];
    keyCursor = false;
    readoutText();
    redrawFreq();
  };
  plot.canvas.addEventListener("pointermove", place);
  plot.canvas.addEventListener("pointerdown", place);
  plot.canvas.addEventListener("pointerleave", event => { if (event.pointerType === "mouse") { S.hover = null; readoutText(); redrawFreq(); } });
  // The keyboard: the arrows go from one measured frequency to the next (Shift: five at a time), Home and End to the ends, Esc takes the cursor away;
  // what the readout says is read out when the cursor stops.
  plot.canvas.tabIndex = 0;
  plot.canvas.addEventListener("keydown", event => {
    const list = S.sweep?.f.length ? S.sweep.f : S.imp?.f;
    if (!list || event.altKey || event.ctrlKey || event.metaKey) return;
    const at = S.hover === null ? -1 : nearest(list, S.hover), jump = event.shiftKey ? 5 : 1;
    let to;
    if (event.key === "ArrowRight") to = Math.min(list.length - 1, at + jump);
    else if (event.key === "ArrowLeft") to = at < 0 ? list.length - 1 : Math.max(0, at - jump);
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = list.length - 1;
    else if (event.key === "Escape" && S.hover !== null) to = -1;
    else return;
    event.preventDefault();
    S.hover = to < 0 ? null : list[to];
    keyCursor = to >= 0;
    readoutText();
    redrawFreq();
    if (to >= 0) announce();
  });
  plot.canvas.addEventListener("blur", () => { if (keyCursor && S.hover !== null) { S.hover = null; keyCursor = false; readoutText(); redrawFreq(); } });   // the cursor does not stay where the keys left it
}
function readoutText() {
  if (S.hover === null) { readout.replaceChildren(t("filter.readout.idle")); return; }
  const f = S.hover, items = [el("b", { text: hz(f) })];
  const row = (color, name, series) => {
    if (!series) return;
    const db = valueAt(series, f, "gain"), deg = valueAt(series, f, "phase");
    items.push(el("span", { class: "r" }, el("i", { class: "w-key solid", style: `--c: var(${color})` }), `${name} `,
      el("b", { text: `${Number.isFinite(db) ? num(db.toFixed(2)) : "—"} dB, ${Number.isFinite(deg) ? num(deg.toFixed(1)) : "—"}°` })));
  };
  row(colorOf.impulse, t("filter.key.impulse.short") + (S.adjusting && S.impFaded ? ` (${t("filter.readout.old")})` : ""), S.imp);
  row(colorOf.sweep, t("filter.key.sweep.short") + (S.adjusting ? ` (${t("filter.readout.old")})` : ""), S.sweep);
  row(colorOf.ref, t("filter.key.ref"), S.ref ? REF : null);
  readout.replaceChildren(...items);
}

// a time response: stems and dots when short, a line when long; the pointer reads sample and value
function timeChart(parent, key, lengthKey, color, height) {
  let hover = null;
  const plot = canvasPlot(parent, { height, hover: true, draw: (g, w, h) => {
    const y = S[key], n = S[lengthKey], top = 24, bottom = 34;
    g.save();
    const fade = S.stale || (S.adjusting && key === "step") ? 0.45 : 1;   // the data only: the axes and the texts stay as they are
    const box = { left: MARGIN.left, top, width: w - MARGIN.left - MARGIN.right, height: h - top - bottom };
    const shown = y ? y.subarray(0, n) : [];
    let lo = 0, hi = 0;
    for (const v of shown) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const [low, high] = niceRange(lo, hi === lo ? lo + 1 : hi, 4);
    const p = panel(g, box, { min: 0, max: n, format: v => String(v) }, { min: low, max: high, format: v => num(Number(v.toPrecision(3))) });
    g.fillStyle = css("--muted"); g.font = "11px system-ui, sans-serif"; g.textAlign = "left";
    g.fillText(t(key === "h" ? "filter.axis.impulse" : "filter.axis.step"), 4, 14);
    g.textAlign = "right"; g.fillText(t("filter.axis.samples"), box.left + box.width, h - 2); g.textAlign = "left";
    if (y) {
      hline(g, p, 0, "--cursor", []);
      if (n <= 100) {
        g.globalAlpha = fade;
        g.strokeStyle = css(color); g.fillStyle = css(color); g.lineWidth = 1.3;
        p.clip(() => shown.forEach((v, i) => {
          if (!Number.isFinite(v)) return;
          g.beginPath(); g.moveTo(p.X(i), p.Y(0)); g.lineTo(p.X(i), p.Y(v)); g.stroke();
          g.beginPath(); g.arc(p.X(i), p.Y(v), 2.6, 0, 2 * Math.PI); g.fill();
        }));
        g.globalAlpha = 1;
      } else line(g, p, Array.from(shown, (_, i) => i), shown, { color, width: 1.5, alpha: fade });
      if (hover !== null && hover < n && Number.isFinite(y[hover])) {
        cursorLine(g, p.X(hover), top, top + box.height);
        cursorDot(g, p.X(hover), p.Y(y[hover]), color);
        tag(g, `n = ${hover} · ${num(Number(y[hover].toPrecision(4)))}`, box.left + 6, top + 16, color);
      }
    }
    g.restore();
  } });
  const place = event => {
    if (!S[key]) return;
    const rect = plot.canvas.getBoundingClientRect(), width = rect.width - MARGIN.left - MARGIN.right;
    const u = (event.clientX - rect.left - MARGIN.left) / width;
    if (u < -0.02 || u > 1.02) return;
    hover = Math.max(0, Math.min(S[lengthKey] - 1, Math.round(u * S[lengthKey])));
    plot.render();
  };
  plot.canvas.addEventListener("pointermove", place);
  plot.canvas.addEventListener("pointerdown", place);
  plot.canvas.addEventListener("pointerleave", event => { if (event.pointerType === "mouse") { hover = null; plot.render(); } });
  return plot;
}

const gainPlot = freqChart("gain", 230), phasePlot = freqChart("phase", 190);
const impulsePlot = timeChart(timeRow, "h", "hLen", colorOf.impulse, 170), stepPlot = timeChart(timeRow, "step", "stepLen", colorOf.step, 170);
charts.append(timeRow);   // after the two frequency charts
const redrawFreq = () => { gainPlot.render(); phasePlot.render(); };
function redraw() { paintLegend(); redrawFreq(); impulsePlot.render(); stepPlot.render(); }

// What a screen reader gets in place of each chart; a result that is out of date says so first.
function labels() {
  const old = S.stale || S.edited ? t(S.edited ? "filter.stale.edited" : "filter.stale") + ". " : "";
  const say = (plot, text) => plot.label(old + text);
  if (!S.sweep) {   // no sweep in this result: the charts must not describe the last one
    say(gainPlot, t("filter.aria.empty")); say(phasePlot, t("filter.aria.empty"));
    if (S.h) { say(impulsePlot, t("filter.aria.impulse", S.hLen, num(Number(S.h[0].toPrecision(3))))); say(stepPlot, t("filter.aria.step", S.stepLen, num(Number(S.step[S.stepLen - 1].toPrecision(3))))); }
    return;
  }
  const s = S.sweep, last = s.f.length - 1, keys = " " + t("filter.aria.keys");
  let top = 0;
  s.db.forEach((v, i) => { if (v > s.db[top]) top = i; });
  say(gainPlot, t("filter.aria.gain", num(s.db[0].toFixed(1)), hz(s.f[0]), num(s.db[last].toFixed(1)), hz(s.f[last]), num(s.db[top].toFixed(1)), hz(s.f[top])) + keys);
  const deg = degOf(s);
  say(phasePlot, t(contOn() ? "filter.aria.phase.cont" : "filter.aria.phase", num(deg[0].toFixed(0)), hz(s.f[0]), num(deg[last].toFixed(0)), hz(s.f[last])) + (S.cont && S.fallback ? " " + t("filter.phase.fallback.long") : "") + keys);
  say(impulsePlot, t("filter.aria.impulse", S.hLen, num(Number(S.h[0].toPrecision(3)))));
  say(stepPlot, t("filter.aria.step", S.stepLen, num(Number(S.step[S.stepLen - 1].toPrecision(3)))));
}
gainPlot.label(t("filter.aria.empty")); phasePlot.label(t("filter.aria.empty"));
impulsePlot.label(t("filter.aria.empty")); stepPlot.label(t("filter.aria.empty"));

// ---- the measurement's and the reference's fields ----
const fsBox = $("fs"), refB = $("ref-b"), refA = $("ref-a");
const FS_MIN = 100, FS_MAX = 10e6;
function readFs() {
  const v = parseTyped(fsBox.value);
  return Number.isFinite(v) && v >= FS_MIN && v <= FS_MAX ? v : S.fs;
}
const fsText = v => String(v);
const fsNote = $("fs-note");
function writeFs(v, keepNote = false) { fsBox.value = fsText(v); fsBox.removeAttribute("aria-invalid"); if (!keepNote) fsNote.textContent = ""; }
const amplitude = slider($("amp"), { label: t("filter.amp"), min: 0.001, max: 1, value: S.amp, log: true,
  format: v => String(Number(v.toPrecision(2))), oninput: v => { S.amp = v; lastChange = "other"; measurer.invalidate(); schedule(); persist(); } });
amplitude.output.addEventListener("blur", () => { if (amplitude.output.hasAttribute("aria-invalid")) amplitude.set(amplitude.get()); });   // a text that is no number does not stay

fsBox.maxLength = MAX_FS_TEXT;
refB.maxLength = refA.maxLength = MAX_COEFFS_TEXT;
fsBox.addEventListener("change", () => {
  const v = parseTyped(fsBox.value);
  if (!(Number.isFinite(v) && v >= FS_MIN && v <= FS_MAX)) {   // the charts stay as they are; the box says why, and goes back to the rate in use when it is left
    fsBox.setAttribute("aria-invalid", "true");
    fsNote.textContent = t("filter.fs.err", int(S.fs));
    return;
  }
  writeFs(v);
  lastChange = "other";
  measurer.invalidate();
  if (!refDirty) fillReference();
  quietNotice();
  capture();
  run();
});
fsBox.addEventListener("keydown", event => { if (event.key === "Enter") fsBox.dispatchEvent(new Event("change")); else if (event.key === "Escape") writeFs(S.fs); });
fsBox.addEventListener("input", () => { fsNote.textContent = ""; });   // the next edit of the field: the old reason is gone
fsBox.addEventListener("blur", () => { if (fsBox.hasAttribute("aria-invalid")) writeFs(S.fs, true); });   // the rate goes back, the reason stays until the next edit

let refSections = null, refGain = 1, refShown = { b: "", a: "" };   // the example's reference as a cascade, if it is one: its phase is summed section by section (while the boxes hold the example's)
// the reference as typed, or null for none (or for a text that is not numbers: the note under the boxes says which)
const refNote = $("ref-note"), refFold = document.querySelector("details.ref");
function readReference() {
  const b = refB.value.trim() ? parseCoefficients(refB.value) : null, a = refA.value.trim() ? parseCoefficients(refA.value) : { values: [1] };
  // what is wrong in a box: a text that is no number, too many numbers, a first coefficient of the denominator that is zero
  const fault = (box, name, parsed) => {
    const why = parsed?.error === "number" ? t("filter.ref.err.number", name, parsed.at + 1, parsed.text) : parsed?.error === "count" ? t("filter.ref.err.count", name)
              : name === "a" && parsed?.values?.[0] === 0 ? t("filter.ref.err.a0") : "";
    why ? box.setAttribute("aria-invalid", "true") : box.removeAttribute("aria-invalid");
    return why;
  };
  const faults = [fault(refB, "b", b), fault(refA, "a", refA.value.trim() ? a : null)].filter(Boolean);
  const said = faults.length ? faults.join(" ") : t("filter.refHint");
  if (faults.length && !refNote.classList.contains("bad")) refFold.open = true;   // a draft with a wrong box opens it: the reason is there
  refNote.classList.toggle("bad", faults.length > 0);
  if (refNote.textContent !== said) refNote.textContent = said;
  if (!b || faults.length || b.error || a.error) return null;
  // the example's cascade stays while the numbers are the example's (a space typed in a box changes none)
  const same = (x, y) => !!x && x.length === y.length && x.every((v, i) => v === y[i]);
  return refSections && same(parseCoefficients(refShown.b).values, b.values) && same(parseCoefficients(refShown.a).values, a.values) ? { b: b.values, a: a.values, sections: refSections, gain: refGain } : { b: b.values, a: a.values };
}
function fillReference() {
  // the reference is the example's, about the knobs it names: until the code has been run its own knobs are taken as declared
  const declared = declaredKnown ? knobList : (example.knobs || []).map(k => ({ name: k.name, value: undefined }));
  const { ref, applies } = referenceFor(example, readFs(), declared);
  refSections = ref?.sections ?? null;
  refGain = ref?.gain ?? 1;
  refB.value = ref ? formatList(ref.b) : "";
  refA.value = ref ? formatList(ref.a) : "";
  refShown = { b: refB.value, a: refA.value };
  refDirty = false;
  S.refApplies = applies;
}
let refTimer = 0;
for (const box of [refB, refA]) box.addEventListener("input", () => {
  refDirty = true;
  clearTimeout(refTimer);
  refTimer = setTimeout(() => { analyse(); quietNotice(); capture(); }, 200);
});

// a change of the amplitude measures again, after the slider stops for a moment
let timer = 0;
function schedule() { clearTimeout(timer); timer = setTimeout(run, 250); }

// ---- the examples, the drafts, and what is kept between visits ----
// Every example is a constant; what the student writes in one is its draft, kept apart (and "My filter" is all draft).
// A draft exists only while it differs from the example: { code, fs, b, a } by example's id.
const select = $("example"), restoreButton = $("restore");
const titleOf = e => e.title[LANG] ?? e.title.en;
for (const e of ALL) select.append(el("option", { value: e.id, text: titleOf(e) }));
// what an example is when untouched: its code and its sampling rate
const baseFor = ex => ({ code: ex.code, fs: ex.fs });
let drafts = {}, undoing = null;
// the menu marks the examples with a draft, and the restore button works only on one
function marks() {
  for (const option of select.options) {
    const e = find(option.value), changed = !!drafts[e.id];
    option.text = changed ? `• ${t("filter.changed")} · ${titleOf(e)}` : titleOf(e);
    option.title = changed ? t("filter.changed") : "";
    changed ? option.setAttribute("aria-label", `${titleOf(e)}: ${t("filter.changed")}`) : option.removeAttribute("aria-label");
  }
  restoreButton.disabled = !drafts[example.id];
}
// the current example's draft, from the page
function capture() {
  if (!opening) forgetFile();   // a change of the student's: the verdict of an opened file is no longer about what is on the page
  const draft = { code: editor.getValue(), fs: readFs(), b: refB.value, a: refA.value, refEdited: refDirty, knobs: Object.fromEntries(knobValues) };
  if (isAltered(draft, baseFor(example))) drafts[example.id] = draft; else delete drafts[example.id];
  marks();
  persist();
}
// the link beside the menu: the note that explains the example ("My filter": the collection's list); none, no link
const noteLink = $("example-note");
function paintNote(ex) {
  const note = ex.id === "mine" ? "digital-filters" : ex.note;
  noteLink.hidden = !note;
  if (note) { noteLink.href = `/${LANG}/${note}/`; noteLink.textContent = t(ex.id === "mine" ? "lab.note.index" : "lab.note.example"); }
}
// puts an example, with its draft if it has one, on the page
let applying = false;   // an example is being put on the page: the changes this makes are not the student's
function put(ex, draft, first = false) {
  applying = true;
  example = ex;
  select.value = ex.id;
  paintNote(ex);
  const d = draft || { code: ex.code, fs: ex.fs, b: "", a: "", refEdited: false, knobs: {} };
  setCode(d.code, !first);
  exampleLits = ex.id === MINE.id ? new Map() : knobLiterals(ex.code);   // "My filter" has no initial values of its own: the code as typed or opened
  snapshot = knobLiterals(d.code);
  writeFs(d.fs);
  lastChange = "other";
  measurer.invalidate();   // a measurement of the example that was is out of date
  knobValues = new Map(Object.entries(d.knobs || {}));   // the knobs are found again by running the code; one that the code no longer declares is dropped
  knobList = [];
  declaredKnown = false;
  knobPanel.set([]);
  $("knob-hint").hidden = true;
  refDirty = d.refEdited === true;
  if (refDirty) { refB.value = d.b; refA.value = d.a; } else fillReference();
  applying = false;
  marks();
}
// The arrow keys on the closed menu change the example at every press: the code and the knobs follow at once, the measurement when they stop
let pickTimer = 0;
select.addEventListener("change", () => {
  capture();   // the draft of the example being left
  quietNotice();
  const ex = find(select.value);
  put(ex, drafts[ex.id]);
  persist();
  clearTimeout(pickTimer);
  pickTimer = setTimeout(run, 400);
});
restoreButton.addEventListener("click", () => {
  if (!drafts[example.id]) return;
  undoing = { id: example.id, draft: drafts[example.id] };
  delete drafts[example.id];
  put(example, null);
  persist();
  run();
  showNotice();
  $("undo").focus();   // the restore button is off now (nothing to restore): the focus goes to what undoes it
});
$("undo").addEventListener("click", () => {
  if (!undoing || undoing.id !== example.id) return;
  const { draft } = undoing;
  quietNotice();
  drafts[example.id] = draft;
  put(example, draft);
  persist();
  run();
  restoreButton.focus();   // the undo button is gone
});

// The drafts and the sampling amplitude, to localStorage: nothing is written over MAX_STORED, and a store that cannot
// be written is said once, quietly, under the editor.
let warned = false, persistTimer = 0;
function warnStore(key) {
  if (warned) return;
  warned = true;
  const note = $("store-note");
  note.textContent = t(key);
  note.hidden = false;
}
function writeStore() {
  const text = buildStore({ current: example.id, amp: S.amp, phase: S.cont ? "cont" : "wrap", drafts });
  if (text === null) { warnStore("filter.store.big"); return; }
  try { localStorage.setItem(STORE, text); } catch (error) { warnStore("filter.store.off"); }
}
function persist() {
  clearTimeout(persistTimer);
  persistPending = true;
  persistTimer = setTimeout(flush, 300);
}
// What was typed in the last moments is written at once, not after the delay, when the page is going away: closed, reloaded, hidden,
// or left for the other language
let persistPending = false;
function flush() {
  clearTimeout(persistTimer);
  if (!persistPending) return;
  persistPending = false;
  writeStore();
}
addEventListener("pagehide", flush);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
document.addEventListener("click", event => { if (event.target.closest?.("a[href]")) flush(); }, true);   // before a link of the page (the language) is followed
function restore() {
  let text = null;
  try { text = localStorage.getItem(STORE); } catch (error) { /* storage blocked */ }
  const fallback = Object.fromEntries(ALL.map(e => [e.id, e.fs]));
  const kept = text ? parseStore(text, ALL.map(e => e.id), fallback) : { current: null, amp: null, phase: null, drafts: {} };
  drafts = {};
  for (const [id, stored] of Object.entries(kept.drafts)) {
    // a draft of before keeps the knobs apart from its code: their values go into the code, and only a knob that cannot be rewritten stays apart
    const moved = applyFileKnobs(stored.code, stored.knobs), draft = { ...stored, code: moved.code, knobs: moved.rest };
    if (isAltered(draft, baseFor(find(id)))) drafts[id] = draft;
  }
  if (kept.amp !== null) { S.amp = kept.amp; amplitude.set(kept.amp); }
  if (kept.phase !== null) { S.cont = kept.phase === "cont"; paintPhaseSwitch(); }
  // the address may pick one of the examples (?preset=notch), as the control lab's; an unknown id is ignored, and the address is cleaned so that
  // coming back from a note shows what was on the page, not the preset
  const preset = new URLSearchParams(location.search).get("preset");
  const wanted = preset && preset !== "mine" ? EXAMPLES.find(e => e.id === preset) : null;
  if (preset !== null) history.replaceState(null, "", location.pathname + location.hash);
  const ex = wanted || find(kept.current) || find(DEFAULT_EXAMPLE);
  put(ex, drafts[ex.id], true);
  if (text) persist();   // a store of the first version becomes the new one
}

// ---- the knobs ----
const knobPanel = createPanel($("knobs"), { onInput: knobTurned, onCommit: knobDone, hint: t("filter.knob.hint") });
// the hint under the panel is shown until the first knob is turned (and is the title of every dial)
let hintSeen = false;
try { hintSeen = localStorage.getItem("pcl-filter-knob-hint") === "1"; } catch (error) { /* storage blocked */ }
const showHint = () => { $("knob-hint").hidden = hintSeen || !knobList.length; };
let commitTimer = 0, declaredKnown = false;
// The knobs the code declares (names, ranges, initial values and scales: from the code, by running it). A value is the number the code holds, so
// the page keeps one apart (knobValues) only for a knob whose call cannot be rewritten: a declaration brings it into the new range, and it
// is dropped with its knob. The initial value, which a double click or Delete goes back to, is the example's own when it declares the knob.
const baseLiteral = name => exampleLits.get(name) ?? snapshot.get(name);
const initialOf = k => { const base = baseLiteral(k.name); return base ? clamp(k, base.value) : k.coded; };
function applyKnobs(text) {
  const list = parseDeclared(text), own = knobLiterals(editor.getValue());
  for (const k of list) {
    k.coded = k.initial;
    k.initial = initialOf(k);
    if (own.has(k.name)) { knobValues.delete(k.name); continue; }
    if (knobValues.has(k.name)) k.value = clamp(k, knobValues.get(k.name));
    k.value === k.initial ? knobValues.delete(k.name) : knobValues.set(k.name, k.value);
  }
  const names = new Set(list.map(k => k.name));
  for (const name of [...knobValues.keys()]) if (!names.has(name)) knobValues.delete(name);
  knobList = list;
  declaredKnown = true;
  knobPanel.set(list);
  showHint();
  // a stored value at its knob's initial (or out of its range) was brought back above: the draft follows, so an example that is not changed is not marked so
  const d = drafts[example.id], now = Object.fromEntries(knobValues), held = d && d.knobs || {};
  if (d && (Object.keys(held).length !== Object.keys(now).length || Object.keys(now).some(k => held[k] !== now[k]))) { d.knobs = now; if (!isAltered(d, baseFor(example))) delete drafts[example.id]; marks(); persist(); }
  if (!refDirty) fillReference();
}
// The student typed (or undid): the numbers in the code are the knobs' values now, and a number typed moves its knob. What is said of a knob that
// this code no longer has stays until the code is run.
function readKnobs() {
  const lits = knobLiterals(editor.getValue());
  snapshot = lits;
  let moved = false;
  for (const k of knobList) {
    const lit = lits.get(k.name);
    k.initial = initialOf(k);
    if (!lit) continue;
    knobValues.delete(k.name);
    if (lit.value !== k.value) { k.value = lit.value; moved = true; }
  }
  if (knobList.length) knobPanel.set(knobList);
  if (moved && !refDirty) fillReference();
}
// A knob's number into the code: the same literal when it is the initial value again (the example's own text), the notation of the literal it replaces otherwise
function writeKnob(knob, value) {
  const code = editor.getValue(), lit = knobLiterals(code).get(knob.name);
  if (!lit) return false;
  const text = formatLiteral(value, lit.text, baseLiteral(knob.name)?.text);
  if (text !== lit.text) {
    writing = true;
    try { editor.replaceRange(lit.from, lit.to, text); } finally { writing = false; }
  }
  return true;
}
function knobTurned(name, value, live) {
  try {
    const knob = knobList.find(k => k.name === name);
    if (!knob) return;
    if (!hintSeen) { hintSeen = true; showHint(); try { localStorage.setItem("pcl-filter-knob-hint", "1"); } catch (error) { /* storage blocked */ } }
    lastChange = "other";
    measurer.invalidateValues();   // a complete measurement in flight is of the value before; a quick one is only a little behind
    value = value === knob.initial ? value : roundValue(knob, value);   // the number written is the one used
    knob.value = value;
    if (!writeKnob(knob, value)) value === knob.initial ? knobValues.delete(name) : knobValues.set(name, value);
    if (!refDirty) fillReference();
    S.adjusting = true;
    quietNotice();
    capture();
    analyse();
    clearTimeout(commitTimer);
    measurer.fast();
    if (!live) commitTimer = setTimeout(knobDone, 300);   // a key or the wheel: the full measurement when it has stopped
  } catch (error) { report(error); }
}
function knobDone() {
  clearTimeout(commitTimer);
  run();
}
// A quick result (the knob is still turning): the impulse's FFT only if it is the filter's; else the curves stay as they were, faded.
function applyFast(r) {
  if (!r) return;
  S.stale = false; S.none = false; S.failed = false;
  knobPanel.freeze(false);
  // a preview of the code as it is: it is not "changed while measured" any more
  if (S.edited) { S.edited = false; if (lastStatus[0] === "idle" && stable[0] !== "loading") setStatus(...stable); }
  // the spectrum if it is the filter's; else what was drawn stays, faded, until the knob is let go
  if (r.valid) S.imp = r.spectrum;
  S.impFaded = !r.valid;
  S.fastValid = r.valid;
  S.h = Float64Array.from(r.impulse, v => v / r.amp);
  S.hLen = showLength(S.h, MAX_SHOWN);
  clearError();
  analyse();
  status.dataset.fast = String(r.ms);   // ms, for whoever measures
}

// ---- the files: the code as .lua, the delivery file (the code, the knobs, the rate, the amplitude, the reference and the measured result), and opening either ----
// What the page holds that a measurement is of; and the last measurement shown, which a delivery file records.
const inputs = () => ({ code: editor.getValue(), fs: readFs(), amp: S.amp, knobs: Object.fromEntries(knobList.map(k => [k.name, k.value])),
                        reference: S.ref ? { b: [...S.ref.b], a: [...S.ref.a] } : null });
const pick = v => (v ? { db: v.db, deg: v.deg } : null);
const measured = () => ({ ...inputs(), result: { verdict: S.verdict, sweep: S.sweep ? { f: [...S.sweep.f], db: [...S.sweep.db], deg: [...S.sweep.deg] } : null,
                                                  agree: pick(S.agree), refError: pick(S.refError?.sweep) } });
let last = null;       // the last measurement shown, with what it was of
let expected = null;   // an opened delivery file (its fields and its name): said about the first measurement that is exactly its own
let opening = false;   // a file is being put on the page: what this changes is not the student's
const saveDelivery = $("save-delivery"), verdictBox = $("verdict");
const fresh = () => !!last && !S.stale && !S.edited && !S.adjusting && matchesRun(last, inputs());   // the shown measurement is of what is on the page
function paintFiles() {
  saveDelivery.disabled = !fresh();
  const why = t(saveDelivery.disabled ? "filter.delivery.off" : "filter.delivery.on");   // what the button does, or why it does not
  saveDelivery.title = why;
  $("delivery-desc").textContent = why;
}
function showVerdict(kind, text) { verdictBox.className = "verdict " + kind; verdictBox.textContent = text; verdictBox.hidden = false; }
function forgetFile() { expected = null; verdictBox.hidden = true; paintFiles(); }
function verdictOf(want, got) {
  const c = compare(want.result, got);
  const other = want.lab && want.lab !== LAB_VERSION ? " " + t("filter.file.lab", want.lab, LAB_VERSION) : "";
  if (c.match) showVerdict("ok", t("filter.file.match", want.name) + other);
  else showVerdict("bad", t("filter.file.differ", want.name, c.differ.map(k => t("filter.file.differ." + k)).join(", ")) + other);
  expected = null;
}
// A knob the file has that the page cannot set (the code does not declare it, or the value is off the declared range, or it is past the page's eight):
// the measurement is of other inputs than the file's, so no comparison is made, and the page says which knob
function notComparable(want, used) {
  const list = Object.keys(want.knobs).filter(k => used[k] !== want.knobs[k]).map(k => (k in used ? t("filter.file.knob.range", k, num(want.knobs[k]), num(used[k])) : t("filter.file.knob.none", k)));
  for (const k of Object.keys(used)) if (!(k in want.knobs)) list.push(t("filter.file.knob.absent", k, num(used[k])));   // the file has no value for it: the code's own was used
  showVerdict("bad", t("filter.file.notcomparable", want.name, list.join("; ")));
  expected = null;
}
$("save-lua").addEventListener("click", () => download("filter.lua", "text/plain;charset=utf-8", withNewline(editor.getValue())));
saveDelivery.addEventListener("click", () => {
  if (!fresh()) return;
  const { code, knobs, fs, amp, reference, result } = last;
  download("delivery-filter.json", "application/json", build({ code, knobs, fs, amp, reference, result }));
});
$("open-file").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const refuse = why => showVerdict("bad", t("filter.file.refused." + why));
  const read = await readText(file);
  if (read.why) { refuse(read.why); return; }
  opening = true;
  try {
    capture();   // the draft of what was on the page
    quietNotice();
    if (kindOf(file.name, read.text) === "lua") {
      const r = parseLua(read.text);
      if (!r.ok) { refuse(r.why); return; }
      put(MINE, { code: r.code, fs: readFs(), b: "", a: "", refEdited: false, knobs: {} });   // only the code, in My filter: no example's reference, no draft of an example touched; the rate and the amplitude stay
      expected = null;
      showVerdict("", t("filter.file.opened.lua", file.name));
    } else {
      const r = parse(read.text);
      if (!r.ok) { refuse(r.why); return; }
      const f = r.file, list = v => v.map(String).join(", ");
      const written = applyFileKnobs(f.code, f.knobs);   // the file's values go into the code's numbers; the measurement is of that code
      put(MINE, { code: written.code, fs: f.fs, b: f.reference ? list(f.reference.b) : "", a: f.reference ? list(f.reference.a) : "", refEdited: true, knobs: written.rest });   // the file carries no example id: in My filter, like a .lua, so no example's draft is overwritten
      S.amp = f.amp; amplitude.set(f.amp);
      expected = { ...f, code: written.code, name: file.name };
      verdictBox.hidden = true;
    }
    capture();
    run();
  } finally { opening = false; }
});

// ---- start ----
runButton.addEventListener("click", () => { if (!busy()) run(); });
restore();
S.fs = readFs();
readoutText();
setBusy(true, t("filter.loading.short"));
setStatus("loading", t("filter.state.loading"));
analyse();
run();   // measures the example as soon as the engine is ready
