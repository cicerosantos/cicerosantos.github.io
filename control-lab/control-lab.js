// The control lab, index.html: the student writes the controller of a switched buck in Lua (control(ref), a firmware's: it reads the channels with analogRead(A0) and
// analogRead(A1), writes the duty with pwmWrite and says what ref controls with reference(A0) or (A1), which is the control mode; called once per period) and
// the page simulates the converter with it, period by period, in a Web Worker (lua-worker.js, op "simulate": sim.js with the buck of
// core/plants/buck.js), then draws the result: V(out) and the reference, the inductor's current, the duty, the metrics of the last step.
// The page is stopped at t = 0 and plays only when asked. The simulation is LIVE in this sense: the traces are drawn up to the cursor, and a
// switch flipped with the cursor at t changes the plant at the start of the next sampling period; the page then simulates the whole record again
// from t = 0 with the list of changes (events) and goes on from the cursor, which is cheap (0.1 s) and deterministic. The animation (the
// player and the circuit) runs at a pace of its own, so nothing depends on the frame rate. The texts follow the page's language (i18n.js);
// the code and its identifiers are English only.
// A delivery file (delivery.js) carries the code, the settings and the events: a teacher opens it, the page simulates again and says whether
// the metrics of the whole record are the file's.
// The drafts (store.js): other pages write the same text (another tab of this page, the design page's "Open in the simulator", which sends "My controller"),
// so this page never writes its drafts over theirs. It keeps the drafts as it last read or wrote them (synced), and every write (the debounced one, and the
// ones of pagehide, of a hidden tab, of a link followed, of a scope left, of a file opened) reads the text again first and merges it draft by draft
// (store.js mergeDrafts, syncDrafts): a draft this page did not change takes the stored value, and the editor shows it when it is the example on screen (said,
// the result drawn marked stale; what the page was about to do with the code of before is called off: a knob's 80 ms, a simulation queued or on its way, a file
// being read or opened); a draft both changed is a conflict: the stored value stays, and while a conflict is open the page writes nothing (not the stored
// version again, not its own other changes), its version staying in the page (the editor keeps it) until the student chooses, under the editor, for each
// draft in conflict: save it as a file (.lua, draft-lua.js: its code and its knobs, read back as they were; saving it leaves the conflict open), write it over
// the stored one (that draft alone, read back after), or take the stored one (each of the last two asked first about the stored version shown then, which
// the choice keeps: a stored version that changed meanwhile, even while the question was open, stops it and is said; a write refused leaves the conflict and
// its choices). A stored version that changes again while its conflict is shown is said, and the choices are about it from then on. Restore example is not
// offered for a draft in conflict (the version the choices are about is the one in the page). A storage event of that text does the same at once, and
// writes only what this page changed; an ordinary write is read back, and one storage did not keep is a write refused. Nothing is kept apart in storage: a
// draft that exists only in the page (a conflict, a change held by one, a write storage refused, the opened file's entry once changed) is asked about before
// the page leaves it (another case, a file of another scope or another file in its place, the way back from a file: case-view.js guard, the browser's own way
// out) and before a .lua replaces it in the editor. A .lua is read for the draft on screen when it was chosen: an edit, another example, a choice about a
// conflict or another tab's version of it, while the file is read, calls the opening off, even when the text came back to the same (draftGen, choiceGen);
// any file (.lua or delivery) chosen after it, the same one too, calls off the opening of a file still being read (opening).
// A simulation's answer changes what the page holds (the knobs, the mode and the events, where an opened file's record opens) only when it is of the draft on
// screen now (the same generation); a knob's value is held apart exactly when it is not what the code gives by itself (as far as the page knows it: a value
// turned after an edit of the code is held apart until its run says), and goes into a number of the code only when the code stays within the limits. A draft
// is written and read back as it is held (store.js FORM): a value held apart is never put into the code by a reading.
// The M1 part (m1-panel.js offer): a simulation the student asked for carries the mark of the set shown when the student acted, taken before the page's own
// waits (the 80 ms after a knob is turned, the reading of a .lua): its result goes into the set only if the set has not changed since.
import { LANG, t, int } from "/assets/pcl/i18n.js";
import { Engine } from "/assets/lua/engine.js";
import { el, css, canvasPlot, panel, line, hline, vline, tag, niceRange, eng, num, sig } from "/assets/notes/widgets/common.js";
import { cursorLine } from "/assets/pcl/plot.js";
import { explainController } from "./explain.js";
import { unpack, summarize } from "./sim.js";
import { KEYS, STEP_KEYS, MAX_EVENTS, NOISE_SIGMA as NOISE, CURRENT, commandsOf, inMode, periodAfter, flipped, positionsAt } from "./commands.js";
import { parseDeclared, clamp, roundValue } from "../filter-lab/knobs.js";
import { knobLiterals, knobExpressions, knobArguments, formatLiteral, applyFileKnobs } from "/assets/lua/knob-code.js";
import { createPanel } from "../filter-lab/knob-view.js";
import { checkCode } from "../filter-lab/drafts.js";
import { createCodeEditor } from "/assets/lua/code-editor.js";
import { download, readText, kindOf } from "/assets/lua/lab-files.js";
import { parseLua } from "../filter-lab/delivery.js";
import { DEFAULT_EXAMPLE } from "./examples.js";
import { caseSpec, caseCommands, caseExamples } from "./cases.js";
import { PERIODS, LAB_VERSION, build, parse, compare, metricsOf, runFor, oldContract, plantHashOk } from "./delivery.js";
import { read as readM1, caseHash, openIdentity } from "./m1-delivery.js";
import { mountM1, startCase } from "./m1-panel.js";
import { mountCase } from "./case-view.js";
import { scopeOf, sameCase, sameScope, readScoped, writeScoped } from "./m1-case.js";
import { DEFAULT_SETTINGS, MAX_STORED, UNSTORED, FORM, parseStore, buildStore, isAltered, cleanSettings, syncDrafts, localDrafts, sameDraft } from "./store.js";
import { recoveryLua, readRecovery } from "./draft-lua.js";

const $ = id => document.getElementById(id);
// a code within the editor's limits (drafts.js checkCode): a knob's value goes into a number of the code only when the code stays so (knob-code.js
// applyFileKnobs' accept; writeKnob), else it is held apart, so no draft, file or stored text is ever one the page's own reading drops
const fits = code => !checkCode(code);
const STORE ="pcl-control-lab";   // the base of the drafts' key: kept per case (m1-case.js), "pcl-control-lab:<caseId>.<casesVersion>"; the key of before is case 0's
const TOPOLOGY = "/control-lab/buck-circuit.svg";   // the lab's own drawing: the gallery's buck plus the current sensor, with A0 and A1 in the firmware
const SPEEDS = [0.25, 0.5, 1, 2, 5];   // ms of the simulated time per second: slow enough to react to a step, the default being 1
const DEFAULT_SPEED = 1;
const SIM_MS = 3000;           // one whole simulation (the files are loaded before, apart from this time), then the worker is killed

// ---- the Lua engine: a worker the page can kill (assets/lua/engine.js) ----
const newEngine = () => new Engine("/control-lab/lua-worker.js", { deps: { controller: "/control-lab/lua-controller.js", prelude: "/control-lab/prelude.lua", loader: "/control-lab/graph-loader.js" } });
let engine = newEngine();
// the case the page is on (m1-case.js): ?case=N, else the stored case, else case 0. A file of another case opened here is simulated on its own case's plant, its drafts in
// the temporary scope, until the page is reloaded.
const START = startCase();
let caseId = START.caseId, casesVersion = START.casesVersion;
let storeScope = scopeOf(START);   // where the drafts are kept: the panel's scope
let spec = caseSpec(caseId);
let examples = caseExamples(caseId);
const exampleById = id => examples.find(e => e.id === id);

// ---- the page's state ----
let example = exampleById(DEFAULT_EXAMPLE), settings = cleanSettings(null), drafts = {};
// the knobs the code declares, and the reserve of a knob whose call cannot be rewritten: the code holds the others' values (the number of knob()'s second
// argument, which turning a knob rewrites; knob-code.js), by name. The initial value is the example's own when it declares the knob, else the code as last typed or opened.
// A value is held apart exactly when it is not what the code alone gives (the knob's declared value, `coded`): one representation for every knob of a code,
// whatever example it is shown under (a knob whose call cannot be rewritten, or one whose number would take the code over the limits, keeps its value apart).
let knobList = [], knobValues = new Map();
let exampleLits = new Map(), snapshot = new Map(), writing = false;   // writing: a knob is writing its value into the editor, which is not the student's edit
// anchors: the reference of a value held apart, by name: { ref, value }, ref the second argument it was held over (knob-code.js knobArguments: a literal
// or an expression, by its tokens). Set when a draft is put on screen, a knob is turned whose number does not fit (or whose value is an expression), and
// at every answer of a run of the draft on screen, which sets it again from the code run and the values it used (and drops the one of a knob the run
// no longer has, or whose value is the code's own). An edit never drops it: while the argument is the reference, the value is held apart; while it is
// another (a number or an expression typed, even for a moment), the code's is the knob's; an edit that comes back to it without a run brings the value back.
let anchors = new Map();
// The draft on screen's generations, which only grow: draftGen at every change of its content (an edit, a knob turned, a draft put in the editor), even one
// that comes back to the same text; choiceGen at every change of what the student decides about it (its conflict appearing, changing or ending, a choice
// about it). What began for one generation does nothing to the draft of another: a simulation's knobs are not taken (draftGen), a .lua read is not opened
// (both).
let draftGen = 0, choiceGen = 0;
function draftChanged() {
  draftGen++;
  if (noteAbout?.adopted) draftNote("");   // the editor no longer shows the version just adopted
}
const R = { data: null, stale: false, last: null, cursor: 0, playing: false, hold: false, shown: null };   // the result drawn; last: what produced it; hold: a simulation is on and the cursor waits; shown: the metrics up to the cursor
let events = [];   // the student's changes of the plant, [{ k, key, value }], in time order (commands.js); none at t = 0
let mode = "voltage";   // the control mode of the code last simulated (the worker reads it from reference(...) and from a read of A1); the reference's unit, V or A, follows it
let speed = DEFAULT_SPEED;
let toEnd = false;   // the next record is shown with the cursor at its end (an opened file)
let expected = null;   // an opened delivery (its code, knobs, switches and metrics): said about the first finished simulation that is exactly its own
let openedLua = null;   // a .lua put in the editor, { name, code }, whose verdict waits for its simulation
let lastRegular = "2p2z";   // the example before the file, which a visit begins from

// ---- the editor (assets/lua/code-editor.js, shared with the filter lab: CodeMirror, folding, Lua colours, Tab, the full screen) ----
// A code over the limits is refused whole, never cut or half inserted; the page's own changes (an example put on the page) set `applying`.
let limitShown = false, applying = false;
const editor = createCodeEditor($("editor"), {
  label: t("ctl.editor"), describedBy: "hint error",
  names: ["control", "knob", "Ts", "fs", "f32", "to_q15", "from_q15", "sat16", "asr"],   // what prelude.lua and core.lua give the student's file
  accept: checkCode,
  onRefuse: (problem, { paste }) => refuse(problem, paste),
  onRun: () => run(),
  phrases: t("editor.phrases"),
  fullscreen: { enter: t("filter.fullscreen"), exit: t("filter.fullscreen.exit"), run: t("filter.run") },
  onChange() {
    if (writing) return;   // a knob wrote its number: knobTurned does the rest
    if (limitShown) { limitShown = false; clearError(); }
    editor.clearError();
    if (!applying) { draftChanged(); edited(); quietNotice(); readKnobs(); capture(); }
  },
});
function refuse(problem, paste) { showMessage(t("filter.limit." + problem.kind, int(problem.limit), paste)); limitShown = true; knobsOff(true); }
const markLine = (n, text) => (n ? editor.markError(n, text) : editor.clearError());   // text: what the full-screen bar says of the error
// Replaces the whole text, keeping the editor's undo where it can.
const setCode = (text, keepUndo = true) => editor.setValue(text, { keepUndo });
document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); run(); }
});

// ---- the status and the error ----
const status = $("status"), statusText = $("status-text"), runButton = $("run"), runText = $("run-text"), announcer = $("announce");
let lastStatus = ["loading", ""], notice = false, undoing = null;
function setStatus(state, text) { lastStatus = [state, text]; paintStatus(); }
function paintStatus() {
  const [state, text] = lastStatus, shown = notice && state === "ready";
  status.dataset.state = state;
  statusText.textContent = shown ? t("filter.restored") : text;
  editor.setStatus(state, statusText.textContent);   // the full-screen bar's
  $("undo").hidden = !notice;   // there until the student's next action (a restore that ended in an error can be undone too)
}
// The restore notice stays until the next action of the student: the focus is on Undo, and a button that goes away in a few seconds takes the focus with it.
function showNotice() { notice = true; paintStatus(); speak(t("filter.restored")); $("undo").focus(); }
function quietNotice() { if (!notice) return; notice = false; undoing = null; paintStatus(); }
// Run is aria-disabled while a simulation is on, not disabled: a disabled button gives up the focus the student pressed it with
function setBusy(on, label) { runButton.setAttribute("aria-disabled", String(on)); runText.textContent = label || t("filter.run"); editor.setBusy(on, runText.textContent); }
// What a screen reader is told, in one polite region: the status and the metrics change too often (every simulation, every period) to be live themselves.
function speak(text) { announcer.textContent = text; }
let readyTimer = 0, summaryTimer = 0;

const LABELS = { line: n => t("filter.err.line", n), code: () => t("filter.err.code"), sample: n => t("ctl.err.sample", n), lua: () => t("filter.err.lua") };
function showError(info) {
  const box = $("error");
  box.replaceChildren(...[el("p", {}, el("strong", { text: info.where + (info.when ? " " + info.when : "") + ". " }), info.text),
                          info.original ? el("p", { class: "orig", lang: "en" },   // Lua's own message is English: marked, and told apart from our sentence
                            info.explained ? el("span", { lang: LANG === "pt" ? "pt-BR" : "en", text: t("filter.err.orig") + " " }) : null, el("code", { text: info.original })) : null].filter(Boolean));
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
// The M1 set shown when the student asked for a simulation (m1-panel.js mark), taken when the student acted: its part goes into the set only if the set has not
// changed since (offer). The requests that wait together for the next run keep the oldest of their marks; a run keeps its own (simulate).
let runGeneration = 0;
let nextMark;   // the mark of the requests not yet started (undefined: none)
const markNow = () => { try { return m1.mark(); } catch (error) { return null; } };   // none before the panel is mounted
const older = (a, b) => (a === undefined || a === null ? b : b === null || b === undefined ? a : Math.min(a, b));
// mark: the set shown when the student acted (a knob turned, a .lua opened: taken before the page's wait); now, by default
function run(mark = markNow()) {
  runGeneration++;
  const problem = checkCode(editor.getValue());   // defence in depth: the worker is never sent more than the limits
  if (problem) { refuse(problem, false); setStatus("error", t("ctl.state.error")); return; }
  nextMark = older(nextMark, mark);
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
// whether what a simulation was given is what the page holds now: the same generation of the draft on screen (draftGen: a change that came back to the same
// text is another one), the code in the editor, the knobs and the settings. The events are not asked: a flip of a switch always queues a simulation of its
// own, and the one on its way is replaced in a moment, not an outdated result.
const isCurrent = used => used.gen === draftGen && used.code === editor.getValue() && JSON.stringify(used.settings) === JSON.stringify(settings) && sameKnobs(used.knobs, Object.fromEntries(knobValues));
// Another tab's draft put in the editor (adoptDrafts, takeStored) calls off what the page was about to do with the code of before: the knob's 80 ms, the requests
// queued, the simulation on its way (its answer is not shown, nor offered to M1), a .lua or a file being read. Each one compares the count it began with.
let replaced = 0;
function callOff() {
  replaced++;
  clearTimeout(knobTimer); knobPending = false;
  again = false; nextMark = undefined;
  openedLua = null;
}
async function simulate() {
  const started = performance.now(), serial = replaced;   // the editor's code this request is for: another tab's put there since calls it off
  const mark = nextMark === undefined ? null : nextMark;   // the requests this simulation answers
  nextMark = undefined;
  let used = null, done = false;
  // the opened file this request is for (expected as it is when the request goes to the worker: its token with it); an answer is checked against a file only
  // while that same file is the one awaited, so the late answer of a run started for A.json is never recorded for B.json, even with the same inputs
  let want = null;
  clearTimeout(readyTimer);
  try {
    if (engine.dead) engine = newEngine();   // a start that failed is tried again
    setBusy(true, engine.up ? t("ctl.running") : t("filter.loading.short"));
    if (!engine.up) setStatus("loading", t("ctl.state.loading"));   // an engine that is up has nothing to load: "Simulating…" only
    if (!(await engine.ready).ok) { showMessage(t("filter.err.engine", "")); setStatus("error", t("ctl.state.failed")); engine.kill(); stale(); return; }
    engine.up = true;
    spec = caseSpec(caseId);
    const message = { sim: "/control-lab/sim.js", map: importMap() };
    if (!engine.prepared) {   // the files of the simulation are loaded first, with their own time, so a slow network is not taken for a slow controller
      const loaded = await engine.send({ op: "prepare", ...message }, 20000);
      if (!loaded.ok) throw new Error(loaded.timeout ? "timeout" : loaded.fatal || loaded.lua || "worker");
      engine.prepared = true;
    }
    if (serial !== replaced) { calledOff(); return; }   // another tab's draft came into the editor while the engine loaded: nothing of before is run
    setBusy(true, t("ctl.running"));
    setStatus("running", t("ctl.state.running"));
    used = { caseId, casesVersion, code: editor.getValue(), knobs: Object.fromEntries(knobValues), settings: structuredClone(settings), events: events.map(e => ({ ...e })), gen: draftGen };
    want = expected;
    // A file opened while the engine loaded is already the input of this request. Running it twice
    // would offer the second result as the student's own part. Edits during the send still queue a run.
    if (want) { again = false; nextMark = undefined; }
    R.hold = !!R.data;   // the cursor waits for the new record, so what plays after it is the new code's and the new events'
    const sent = used.events.filter(e => e.k < settings.periods);
    const encoded = [...knobValues];   // a name the code no longer declares is ignored by the worker
    const pending = engine.send({ op: "simulate", ...message, caseId, src: used.code, spec, settings, events: sent, knobs: { names: encoded.map(k => k[0]).join("\u001f"), values: encoded.map(k => k[1]).join("\u001f") } }, SIM_MS);
    // Retire a suspended adjustment at dispatch, even if an edit makes the reply stale.
    // A value sent with this run keeps its reference, including when its argument is hidden.
    for (const name of anchors.keys()) if (!Object.hasOwn(used.knobs, name)) anchors.delete(name);
    const reply = await pending;
    if (serial !== replaced) { calledOff(); return; }   // the code it ran is no longer the editor's: not shown, not offered to M1
    if (reply.ok) {
      clearError();
      show(reply, used, want, mark);
      done = true;
      if (R.stale) setStatus(again || knobPending ? "running" : "edited", again || knobPending ? t("ctl.state.running") : t("ctl.state.edited"));   // the code changed while it ran: what is drawn is not the editor's, unless a knob's turn already queued the next simulation
      else {
        setStatus("ready", t(R.cursor === 0 ? "ctl.state.ready0" : "ctl.state.ready", seconds(performance.now() - started)));
        readyTimer = setTimeout(() => speak(statusText.textContent), 500);   // told once the simulations stop coming (a knob turned in steps)
      }
    } else if (reply.timeout) {
      engine.kill(); engine = newEngine();   // the next run finds a new one, loading in the meantime
      showMessage(t("ctl.err.timeout", SIM_MS / 1000, int(used.settings.periods)));
      setStatus("timeout", t("filter.state.timeout"));
      stale();
    } else if (reply.lua !== undefined) {
      $("mode-tag").hidden = true;   // the code has no mode until it is a valid one
      showError(explainController(reply.lua, { lang: LANG, labels: LABELS }));
      setStatus("error", t("ctl.state.error"));
      knobsOff(true);
      stopPlay();
      if (runFor(expected, want, used) === "file") { showVerdict("bad", t("ctl.file.error", expected.name) + oldNote(expected)); expected = null; }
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
    if (used) luaVerdict(used, done);
  }
}
const seconds = ms => (ms < 1000 ? num((ms / 1000).toFixed(2)) : num((ms / 1000).toFixed(1))) + " s";
// a simulation called off: what is drawn is the code of before (stale), and the page waits for the student's Run
function calledOff() { stale(); setStatus("edited", t("ctl.state.edited")); }

// ---- the result ----
// want: the opened file the request was sent for (simulate), or null; mark: the M1 set shown when it was asked for (m1-panel.js offer)
function show(reply, used, want = null, mark = null) {
  const { samples, ...info } = reply;
  R.data = { ...unpack({ packed: samples, n: info.n, np: info.np }), ...info, full: info.metrics };
  R.data.hasProbe = R.data.probe.some(Number.isFinite);
  R.data.ext = extremes(R.data);
  // asked before anything of the page changes: an answer for another generation of the draft (a file opened, another example, an edit, even one undone, a
  // knob turned) is drawn as stale and changes nothing of what the page holds now: not its knobs (they would drop or change the values of the code on screen),
  // not the mode nor the events (an opened file's would be turned into the old code's unit before its own run), not where its record opens (toEnd), not a verdict
  const current = isCurrent(used);
  if (current) adoptMode(info.mode);
  R.last = { ...used, events: inMode(used.events, info.mode, used.caseId), metrics: info.metrics };   // the events in the code's mode: the file's; the metrics of the whole record, which a delivery file keeps
  R.stale = false;
  knobsOff(false);
  R.cursor = toEnd && current ? info.n * info.T : Math.min(R.cursor, info.n * info.T);
  if (current) toEnd = false;
  if (current) applyKnobs(info.knobs, used);
  R.last.all = Object.fromEntries(parseDeclared(info.knobs).map(k => [k.name, k.value]));   // every knob's value in this run, as the delivery file keeps them (used.knobs: only those held apart)
  $("save-delivery").disabled = false;
  $("play").disabled = false; $("scrub").disabled = false; $("restart").disabled = false;
  labelCharts();
  paintKeys();
  R.shown = null;
  updateCursor();
  // the verdict is for the simulation of the file's own code, switches and seed: one that was already running when the file was opened is not it
  // the run that checks an opened file is not the student's part; a run sent for a file, or while one waits for its own run, is neither (runFor: a run of A.json
  // answering after B.json was opened is neither B's check nor the student's, even with the same inputs)
  const answers = runFor(expected, want, used);
  if (answers === "file") { verdict(expected, info.metrics); expected = null; }
  const forStudent = answers === "student";
  // the code, the knobs or the switches changed while it ran: what is drawn is the last result, not the editor's, and cannot be saved as it
  if (!current) stale();
  // the events changed while it ran (a flip queued another simulation): its result is not what the switches say, so it cannot be saved as it is
  else if (JSON.stringify(R.last.events) !== JSON.stringify(events)) $("save-delivery").disabled = true;
  // a run the student made, complete and of what the page holds now, is the M1 file's simulator part (the first run of a visit is the draft's, made by the page: not offered)
  else if (forStudent && m1 && ranBefore) m1.offer(deliveryObject(), caseHash(R.last.caseId), mark);   // the panel keeps it only for its own case, and in the set of the request
  ranBefore = true;
}
// The code's mode (the worker's, from reference(...) and a read of A1): the reference's changes keep their lever position in the new unit, and the page says it
function adoptMode(next) {
  if (next !== mode) {
    mode = next;
    events = inMode(events, mode, caseId);
    lastSync = "";
    writeLevers();
    paintTips();
  }
  const tag = $("mode-tag");
  tag.textContent = t("ctl.mode." + mode);
  tag.hidden = false;
}
// the two values of the plant's levers, the case's: the reference in V, or in A in the current mode, the load and the input
function writeLevers() {
  const commands = commandsOf(mode, caseId);
  for (const [key, unit] of [["vref", mode === "current" ? "A" : "V"], ["load", "Ω"], ["vin", "V"]]) {
    const [a, b] = commands[key];
    $("sw-" + key).querySelector(".lv-off").textContent = num(String(a)) + "\u00a0" + unit;
    $("sw-" + key).querySelector(".lv-on").textContent = num(String(b)) + "\u00a0" + unit;
  }
}
// the last good result is kept, its curves faded and said "stale" at once, when the code has an error or was changed
function stale() { R.stale = !!R.data; $("save-delivery").disabled = true; paintMetrics(); updateCursor(); }
function edited() {
  hideVerdict(); expected = null; toEnd = false;
  if (R.data) { R.stale = true; $("save-delivery").disabled = true; paintMetrics(); updateCursor(); }
  if (!running) setStatus("edited", t("ctl.state.edited"));
}
// the knobs of a code that has an error are those of the last good code: dimmed, and said so
function knobsOff(on) { if (on) $("knobs").setAttribute("aria-disabled", "true"); else $("knobs").removeAttribute("aria-disabled"); }

// ---- the metrics: four tiles from t = 0 (a dash until there is a number), so the player does not move when they fill in; each with its unit and a small i for its definition ----
const volts = v => (Math.abs(v) < 1e-6 ? "0 V" : eng(v, "V", LANG, 3));   // under a microvolt is under what the ADC and the integration tell: zero, not "−0.00355 pV"
const amps = v => (Math.abs(v) < 1e-6 ? "0 A" : eng(v, "A", LANG, 3));
// what the metrics and the reference are measured in: V(out) and volts, or the inductor's current and amperes in the current mode
const measured = () => (R.data?.mode ?? mode) === "current" ? { unit: amps, signal: "i_L" } : { unit: volts, signal: "V(out)" };
const tiles = [0, 1, 2, 3].map(i => {
  const name = el("span"), value = el("dd"), tip = el("span", { class: "tip", id: "metric-tip-" + i, role: "tooltip", tabindex: "-1" });
  const button = el("button", { type: "button", class: "tip-i", "aria-expanded": "false", "aria-controls": tip.id, "aria-label": t("ctl.metric.what"), text: "i" });
  return { box: el("div", { class: "metric" }, el("dt", {}, name, button, tip), value), name, value, tip };
});
$("metrics").replaceChildren(...tiles.map(x => x.box));
// The metrics of the record up to the cursor (sim.js summarize): they follow it while it plays or is dragged, once per period at most
function refreshMetrics() {
  const d = R.data;
  if (!d) return;
  const m = Math.min(d.n, Math.floor(R.cursor / d.T + 1e-9) + 1), end = R.cursor >= d.n * d.T - 1e-12;
  if (R.shown && R.shown.m === m && R.shown.end === end) return;
  R.shown = { m, end, metrics: m >= 3 ? summarize(d, { T: d.T, events: d.events, m, spec, mode: d.mode, caseId }) : null };
  paintMetrics();
}
function paintMetrics() {
  const m = R.shown?.metrics, end = !!R.shown?.end, dash = "—";
  const set = (i, name, value, definition, { warn = false, word = false, extra = "" } = {}) => {
    const x = tiles[i], write = (node, text) => { if (node.textContent !== text) node.textContent = text; };
    write(x.name, name); write(x.tip, definition);
    if (x.value.dataset.shown !== value + "|" + extra) { x.value.replaceChildren(value, ...(extra ? [el("span", { class: "band", text: extra })] : [])); x.value.dataset.shown = value + "|" + extra; }   // the noise's band under the time
    x.value.classList.toggle("txt", word);
    x.box.classList.toggle("warn", warn);
    x.box.classList.toggle("stale", R.stale);
  };
  const first = m?.kind === "disturbance" ? ["deviation", "recovery"] : ["overshoot", "settling"];
  const detail = key => t("ctl.metric." + key + ".detail", measured().signal), volts = measured().unit;
  if (!m) {
    set(0, t("ctl.metric.overshoot"), dash, detail("overshoot")); set(1, t("ctl.metric.settling"), dash, detail("settling"));
    set(2, t("ctl.metric.error"), dash, detail("error")); set(3, t("ctl.metric.duty"), dash, detail("duty"));
    $("metrics-note").textContent = t("ctl.metrics.none");
    return;
  }
  // not settled: "still measuring…" while the record goes on (the cursor may not have reached the end, so there may be more of it), "did not settle" with its reason once it ends
  const waiting = definition => m.settled ? [eng(m.settling, "s", LANG, 3), definition]
    : end ? [t("ctl.metric.notSettled"), definition + (m.settlingNote ? " " + t("ctl.metric.why." + m.settlingNote) : "") + (m.band != null ? " " + t("ctl.metric.why.noise") : "")] : [t("ctl.metric.wait"), definition];
  if (m.kind === "step") {
    set(0, t("ctl.metric.overshoot"), m.overshoot == null ? dash : `${num(sig(m.overshoot, 3))} %`, m.overshoot == null ? t("ctl.metric.overshoot.none") : detail("overshoot"));
  } else if (m.kind === "disturbance") set(0, t("ctl.metric.deviation"), volts(m.deviation), detail("deviation"));
  else set(0, t("ctl.metric.overshoot"), dash, detail("overshoot"));
  const [value, definition] = waiting(detail(first[1])), widened = m.band != null && m.settled;   // the noise widened the band of a settled time: say how far
  if (m.kind === "none") set(1, t("ctl.metric.settling"), dash, detail("settling"));
  else set(1, t("ctl.metric." + first[1]), value, widened ? definition + " " + t("ctl.metric.band.detail") : definition,
           { warn: !m.settled && end, word: !m.settled, extra: widened ? t("ctl.metric.band", amps(m.band)) + (m.bandHidesOvershoot ? ", " + t("ctl.metric.band.hides") : "") : "" });
  set(2, t("ctl.metric.error"), m.settled || end ? volts(m.error) : dash, detail("error"));   // there is a steady state once it settled, or the record has ended
  set(3, t("ctl.metric.duty"), `${num(m.dutyMin.toFixed(3))} … ${num(m.dutyMax.toFixed(3))}`, detail("duty"));
  const what = (m.at?.keys || []).map(key => t("ctl.change." + (key === "vref" && m.mode === "current" ? "iref" : key), num(String(R.data.events.find(e => e.k === m.at.k && e.key === key).value)))).join(" + ");
  $("metrics-note").textContent = t("ctl.metrics.note." + m.kind, what, m.at ? eng(m.at.k * R.data.T, "s", LANG, 3) : "");
}
// The metrics are not a live region (they change every period): their summary is told when the cursor comes to rest, a second after the last move
function announceMetrics() {
  clearTimeout(summaryTimer);
  summaryTimer = setTimeout(() => {
    if (!R.data || R.playing || R.stale || !R.shown?.metrics) return;
    speak(t("ctl.metrics.summary", timeText(R.cursor), tiles.map(x => `${x.name.textContent} ${x.value.textContent === "—" ? t("ctl.metric.empty") : x.value.textContent}`).join(", ")));
  }, 1000);
}

// ---- the charts ----
const charts = $("charts");
const readout = el("p", { class: "readout", "aria-hidden": "true" });
charts.before(readout);
const MARGIN = { left: 48, right: 12, top: 22, bottom: 24 };
// the probe's color: it is drawn on the current's chart, where the current's own color would vanish into the filled ripple (the cascade's iref sits inside it),
// so it is V(out)'s in every mode
const probeColor = () => "--vout";
// the legend: the code's probe (the cascade's current reference, say) is there only when the code called probe
const keyRow = () => [["--vout", t("ctl.key.vout"), "solid"], ["--text", t("ctl.key.ref"), "dashed"], ["--muted", t("ctl.key.adc"), "solid"],
                      ["--il", t("ctl.key.il"), "solid"], ...(R.data?.hasProbe ? [[probeColor(), t("ctl.key.probe", R.data.probeName), "dashed"]] : []), ["--lg", t("ctl.key.duty"), "solid"], ["--muted", t("ctl.key.request"), "dashed"]];
const paintKeys = () => $("keys").replaceChildren(...keyRow().map(([color, text, style]) => el("span", {}, el("i", { class: "w-key " + style, style: `--c: var(${color})` }), " " + text)));
paintKeys();
// the time the charts span: the result's, or, with none yet (loading, an error before the first simulation), the duration chosen
const spanOf = () => (R.data ? R.data.n * R.data.T : settings.periods / (spec?.simulation.fsw ?? 200e3));
const unitOf = () => (spanOf() > 2.5e-3 ? "ms" : "µs");
const axisTime = v => (unitOf() === "ms" ? `${num(Number((v * 1e3).toPrecision(3)))} ms` : `${num(Math.round(v * 1e6))} µs`);   // the ticks of a chart: one unit for the whole axis
// the cursor's and the labels' time: rounded to the microsecond before the unit is chosen, so 2 ms is "2 ms", never "2000 µs"
const timeText = v => { const us = Math.round(v * 1e6); return us >= 1000 ? `${num(Number((us / 1e3).toPrecision(3)))} ms` : `${num(us)} µs`; };
let kt = null;   // the time of each period
function timesOf(d) { if (!kt || kt.length !== d.n) kt = Float64Array.from({ length: d.n }, (_, k) => k * d.T); return kt; }
const range = (a, lo = Infinity, hi = -Infinity) => { for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; };

// A waveform has nine to twelve points a period: at 20 ms that is 36 000 to 48 000, more than the pixels hold. Over three to a pixel column it is drawn as the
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
  const current = d.mode === "current";
  let [a, b] = current ? range(d.vout) : range(d.vout, ...range(d.ref));   // in the current mode the reference is in amperes and lives on the current's chart
  // never narrower than ±2 % of the reference around the middle (the band of the metrics): in steady state a ripple of millivolts would fill the chart
  let sum = 0;
  for (const v of current ? d.vout : d.ref) sum += v;
  const half = 0.02 * Math.abs(sum / (current ? d.vout : d.ref).length), mid = (a + b) / 2;
  if (b - a < 2 * half) { a = mid - half; b = mid + half; }
  // the current's chart: the waveform, and what the mode draws on it (the reference and the ADC's reading in the current mode) and the code's probe, in every mode
  let il = range(d.il);
  if (current) il = range(d.ref, ...range(d.y, ...il));
  if (d.hasProbe) il = range(d.probe.filter(Number.isFinite), ...il);
  return { vout: [a, b], il, u: range(d.u), duty: range(d.u, ...range(d.ua)) };
}

// a few words in the middle of an empty plot, broken to its width
function hint(g, box, text) {
  g.save();
  g.font = "13px system-ui, sans-serif"; g.fillStyle = css("--muted"); g.textAlign = "center";
  const lines = [];
  for (const word of text.split(" ")) {
    const last = lines.length - 1;
    if (last >= 0 && g.measureText(lines[last] + " " + word).width <= box.width - 24) lines[last] += " " + word; else lines.push(word);
  }
  lines.forEach((line, i) => g.fillText(line, box.left + box.width / 2, box.top + box.height / 2 + (i - (lines.length - 1) / 2) * 17 + 4));
  g.restore();
}
function chart(kind, height) {
  const p = canvasPlot(charts, { height, draw: (g, w, h) => {
    const d = R.data;
    g.save();
    const box = { left: MARGIN.left, top: MARGIN.top, width: w - MARGIN.left - MARGIN.right, height: h - MARGIN.top - MARGIN.bottom };
    const total = spanOf(), x = { min: 0, max: total, format: axisTime };
    let lo = 0, hi = 1, label = "";
    if (d && kind === "vout") { [lo, hi] = niceRange(...d.ext.vout, 4); label = "V(out) (V)"; }
    else if (d && kind === "il") { [lo, hi] = niceRange(...d.ext.il, 4); label = "i_L (A)"; }
    else if (d) { const [a, b] = d.ext.duty; [lo, hi] = niceRange(Math.max(-1, Math.min(0, a)), Math.min(2, Math.max(spec?.simulation.dmax ?? 0.9, b)), 4); label = t("ctl.axis.duty"); }
    const pl = panel(g, box, x, { min: lo, max: hi, format: v => num(Number(v.toPrecision(3))), label }, {});
    if (d) {
      // the record is shown up to the cursor, as on a scope: what is ahead of it is not drawn
      const shown = Math.min(d.n, Math.floor(R.cursor / d.T + 1e-9) + 1), total = d.n * d.T;
      if (kind === "vout" && R.cursor === 0) hint(g, box, t("ctl.empty"));
      if (R.stale) g.globalAlpha = 0.45;   // the curves only: the axes, the cursor and the word "stale" keep their contrast
      for (const time of new Set(d.events.map(e => e.k * d.T))) if (time <= R.cursor) vline(g, pl, time, "--cursor", [2, 3]);
      const ts = timesOf(d).subarray(0, shown), upto = a => a.subarray(0, shown);
      if (kind === "vout") {
        if (d.mode !== "current") line(g, pl, ts, upto(d.y), { color: "--muted", width: 1.2, step: true, alpha: 0.85 });
        envelope(g, pl, d.t, d.vout, box.width, { color: "--vout", width: 1.4 }, R.cursor, total);
        if (d.mode !== "current") line(g, pl, ts, upto(d.ref), { color: "--text", width: 1.5, dash: [6, 4], step: true });
      } else if (kind === "il") {
        hline(g, pl, 0, "--cursor", []);
        if (d.mode === "current") line(g, pl, ts, upto(d.y), { color: "--muted", width: 1.2, step: true, alpha: 0.85 });   // what the ADC read of iL
        envelope(g, pl, d.t, d.il, box.width, { color: "--il", width: 1.4 }, R.cursor, total);
        if (d.mode === "current") line(g, pl, ts, upto(d.ref), { color: "--text", width: 1.5, dash: [6, 4], step: true });
        if (d.hasProbe) {   // the code's probe (the cascade's current reference), on a casing of the panel's color so it shows over the filled ripple in both themes
          line(g, pl, ts, upto(d.probe), { color: "--panel", width: 4, step: true });
          line(g, pl, ts, upto(d.probe), { color: probeColor(), width: 1.8, dash: [6, 4], step: true });
        }
      } else {
        const top = spec.simulation.dmax, bottom = spec.simulation.dmin;
        hline(g, pl, top, "--cursor", [3, 3]); hline(g, pl, bottom, "--cursor", [3, 3]);
        line(g, pl, ts, upto(d.u), { color: "--muted", width: 1.3, dash: [5, 3], step: true });
        line(g, pl, ts, upto(d.ua), { color: "--lg", width: 1.7, step: true });
        if (d.ext.u[1] > top + 1e-9 || d.ext.u[0] < bottom - 1e-9) tag(g, t("ctl.saturated", num(bottom), num(top)), box.left + box.width, box.top + 14, "--margin", "right");
      }
      g.globalAlpha = 1;
      if (R.cursor !== null) cursorLine(g, pl.X(R.cursor), box.top, box.top + box.height);
      if (R.stale) tag(g, t("ctl.stale"), box.left, box.top - 7, "--bad");   // on the title line, above the plot: over the curves it would hide them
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
  const release = () => { if (held) announceMetrics(); held = false; };
  p.canvas.addEventListener("pointerup", release); p.canvas.addEventListener("pointercancel", release);
  return p;
}
const plotV = chart("vout", 190), plotI = chart("il", 140), plotD = chart("duty", 140);
const redraw = () => { plotV.render(); plotI.render(); plotD.render(); };
function labelCharts() {
  const d = R.data, m = d.full, last = d.vout.length - 1;
  const end = timeText(d.n * d.T);
  plotV.label(t("ctl.aria.vout", num(d.vout[0].toFixed(2)), num(d.vout[last].toFixed(2)), num(Math.min(...d.vout).toFixed(2)), num(Math.max(...d.vout).toFixed(2)), end));
  plotI.label(t("ctl.aria.il", num(Math.min(...d.il).toFixed(2)), num(Math.max(...d.il).toFixed(2)), end));
  plotD.label(t(m.kind === "none" ? "ctl.aria.duty.none" : "ctl.aria.duty", num(m.dutyMin.toFixed(3)), num(m.dutyMax.toFixed(3)), end));   // without a step there is no "after the step"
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
  R.playing = true; lastFrame = 0; numbers = null;   // the first period's means at once
  playButton.textContent = t("ctl.pause");
  paintPlay();
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(frame);
}
function stopPlay() {
  R.playing = false;
  cancelAnimationFrame(raf);
  playButton.textContent = t("ctl.play");
  paintPlay();
  announceMetrics();
}
// the main action of the page while the record is ready and the cursor at 0: playing it
function paintPlay() { playButton.classList.toggle("primary", !!R.data && !R.playing && R.cursor === 0); }
function frame(now) {
  if (!R.playing || !R.data) return;
  if (R.hold) { lastFrame = 0; raf = requestAnimationFrame(frame); return; }   // a new record is on its way: the cursor waits
  if (lastFrame) R.cursor += Math.min(now - lastFrame, 100) / 1000 * speed * 1e-3;   // a stalled tab does not jump the record
  lastFrame = now;
  if (R.cursor >= total()) { R.cursor = total(); stopPlay(); updateCursor(); return; }
  updateCursor();
  raf = requestAnimationFrame(frame);
}
playButton.addEventListener("click", () => { if (R.playing) { stopPlay(); updateCursor(); } else startPlay(); });   // pausing writes the instantaneous values at once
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
scrub.addEventListener("change", announceMetrics);
// the values at the cursor: the point of the waveform at or before it, the duty of its period
function at(time) {
  const d = R.data;
  let lo = 0, hi = d.t.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (d.t[mid] <= time) lo = mid; else hi = mid - 1; }
  return { vout: d.vout[lo], il: d.il[lo], duty: d.ua[Math.min(d.n - 1, Math.floor(time / d.T + 1e-9))], ref: d.ref[Math.min(d.n - 1, Math.floor(time / d.T + 1e-9))] };
}
// the means over the switching period that holds the time: V(out) and i_L by the trapezoid rule on the period's points (they are not evenly spaced), its duty and ref
function periodMean(time) {
  const d = R.data, k = Math.min(d.n - 1, Math.floor(time / d.T + 1e-9)), t0 = k * d.T, t1 = t0 + d.T, eps = d.T * 1e-6;
  let lo = 0, hi = d.t.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (d.t[mid] < t0 - eps) lo = mid + 1; else hi = mid; }
  let area = [0, 0], span = 0, i = lo;
  for (; i + 1 < d.t.length && d.t[i + 1] <= t1 + eps; i++) {
    const w = d.t[i + 1] - d.t[i];
    area[0] += w * (d.vout[i] + d.vout[i + 1]) / 2; area[1] += w * (d.il[i] + d.il[i + 1]) / 2; span += w;
  }
  const v = at(t0 + d.T / 2);
  return span > 0 ? { vout: area[0] / span, il: area[1] / span, duty: v.duty, ref: v.ref } : v;
}
// the numbers of the readout and the circuit in a fixed format per quantity, so the unit never switches and the line keeps its width
const fixed = (v, digits, unit) => num(v.toFixed(digits)) + (unit ? " " + unit : "");
const readings = v => ({
  vout: fixed(v.vout, 2, "V"), il: fixed(v.il, 2, "A"), duty: fixed(v.duty, 3),
  ref: fixed(v.ref, 2, (R.data?.mode ?? mode) === "current" ? "A" : "V"),
});
let lastLabel = 0, lastNumbers = 0, numbers = null;
function updateCursor() {
  const d = R.data;
  if (!d) { readout.textContent = ""; numbers = null; syncSwitches(); return; }
  const span = d.n * d.T, v = at(R.cursor);
  scrub.value = Math.round(R.cursor / span * 1000);
  clock.textContent = timeText(R.cursor);
  // playing, the numbers are the period's means and change four times a second; stopped or scrubbed, the values at the cursor at once
  const now = performance.now();
  if (!R.playing || !numbers || now - lastNumbers > 250) { lastNumbers = now; numbers = readings(R.playing ? periodMean(R.cursor) : v); }
  const pair = (label, value) => el("span", {}, label, el("b", { text: value }));   // a label and its value never come apart at a line's end
  readout.replaceChildren(el("span", {}, el("b", { class: "readout-t", text: "t = " + timeText(R.cursor) })), pair("V(out)", numbers.vout), pair("ref", numbers.ref),
                          pair("i_L", numbers.il), pair("D", numbers.duty), ...(R.stale ? [el("span", {}, el("i", { text: t("ctl.stale") }))] : []));
  paintPlay();
  scrub.setAttribute("aria-valuetext", timeText(R.cursor));
  refreshMetrics();
  syncSwitches();
  redraw();
  paintCircuit(v);
}
let overlay = null;
function paintCircuit(v) {
  $("circuit-card").toggleAttribute("data-stale", R.stale);
  if (!overlay) return;
  const n = numbers ?? readings(v);
  overlay.vout.textContent = n.vout; overlay.il.textContent = n.il; overlay.duty.textContent = "D " + n.duty;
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
    // the readings, at the places the drawing leaves free; the gate pins are the dashed lines of the drawing itself
    overlay = {
      vout: make("text", { x: 465, y: 114, "font-size": 13, "font-weight": 600, style: "fill:var(--vout);font-variant-numeric:tabular-nums", "font-family": "system-ui, sans-serif" }),
      il: make("text", { x: 320, y: 144, "font-size": 12, "font-weight": 600, "text-anchor": "middle", style: "fill:var(--il);font-variant-numeric:tabular-nums", "font-family": "system-ui, sans-serif" }),
      duty: make("text", { x: 156, y: 222, "font-size": 12, "font-weight": 600, "text-anchor": "end", style: "fill:var(--text);font-variant-numeric:tabular-nums", "font-family": "system-ui, sans-serif" }),
    };
    svg.append(...Object.values(overlay));
    $("circuit").replaceChildren(svg);
    numbers = null; if (R.data) paintCircuit(at(R.cursor));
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
  const on = positionsAt(events, nextPeriod(), mode, caseId), key = KEYS.map(k => on[k] ? 1 : 0).join("");
  if (key === lastSync) return;
  lastSync = key;
  for (const k of KEYS) { lever[k].setAttribute("aria-checked", String(on[k])); $("tg-" + k).dataset.on = String(on[k]); }
}
// the warning that a switch cannot be flipped, under the switches where the student is looking (a live region of the panel), gone after a few seconds
let noteTimer = 0;
function switchNote(text) { $("sw-note").textContent = text; clearTimeout(noteTimer); if (text) noteTimer = setTimeout(() => switchNote(""), 6000); }
function flip(key) {
  const next = flipped(events, key, nextPeriod(), settings.periods, mode, caseId);
  if (!next) { switchNote(t("ctl.flip.noroom")); return; }   // no room left after the cursor
  switchNote("");
  events = next;
  lastSync = "";
  syncSwitches();
  hideVerdict(); expected = null; quietNotice();
  R.shown = null;
  run();
}
for (const key of KEYS) lever[key].addEventListener("click", () => flip(key));
// The switches' tips: their numbers are the active case's plant and commands.
function paintTips() {
  const sim = spec.simulation, d = spec.defaults, cmd = caseCommands(caseId);
  const levels = 2 ** sim.bits, lsb = sim.vfs / (levels - 1) * 1e3, f = (v, digits = 3) => num(Number(v.toPrecision(digits)));
  const [vref0, vref1] = cmd.vref, [vin0, vin1] = cmd.vin, [load0, load1] = cmd.load, [iref0, iref1] = cmd.iref, adcI = CURRENT.adcI;
  const lsbI = 2 * adcI.vfs / adcI.gain / (2 ** adcI.bits - 1) * 1e3;   // mA of the current's ADC level
  const text = {
    vref: mode === "current" ? t("ctl.tip.iref", num(String(iref0)), num(String(iref1)), CURRENT.irefSlew)
      : t("ctl.tip.vref", num(String(vref0)), num(String(vref1)), num(String(d.slew)), f((vref0 - vref1) / d.slew * 1e3)),
    load: mode === "current" ? t("ctl.tip.load.current", num(String(load0)), num(String(load1)), num(String(iref0)), f(iref0 * load0), f(iref0 * load1))
      : t("ctl.tip.load", num(String(load0)), num(String(load1)), f(d.vref / load0), f(d.vref / load1)),
    vin: mode === "current" ? t("ctl.tip.vin.current", num(String(vin0)), num(String(vin1)), num(String(d.vinSlew)), f((vin0 - vin1) / d.vinSlew), f(iref0 * load0), f(iref0 * load0 / vin0), f(iref0 * load0 / vin1), num(String(iref0)), num(String(load0)))
      : t("ctl.tip.vin", num(String(vin0)), num(String(vin1)), num(String(d.vinSlew)), f((vin0 - vin1) / d.vinSlew), f(d.vref / vin0), f(d.vref / vin1)),
    quantize: t("ctl.tip.quantize", num(String(sim.bits)), int(levels), num(String(sim.vfs)), f(lsb)) + " " + t("ctl.tip.quantizeI", num(String(adcI.vfs / adcI.gain)), num(String(adcI.bits)), f(lsbI)),
    noise: t("ctl.tip.noise", f(NOISE * 1e3), f(NOISE * 1e3 / lsb, 2)) + " " + t("ctl.tip.noiseI", f(adcI.noise * 1e3)),
  };
  for (const key of KEYS) $("tip-" + key).textContent = text[key] + " " + t("ctl.tip.when");
}
// A tip (the switches', the metrics') opens only by the small "i" of its box (click, touch, Enter, Space: aria-expanded), and closes by the same button, Esc, a press
// outside it and its "i", or the focus leaving the box. It never opens on hover or on the lever's focus: it covered the next lever and could not be left.
function setTip(box, open) {
  box.classList.toggle("tip-open", open);
  box.querySelector(".tip-i").setAttribute("aria-expanded", String(open));
  if (open) placeTip(box);
}
// at the left of its box, or at the right when it would leave the window (the right column's switches, the last metrics)
function placeTip(box) {
  const tip = box.querySelector(".tip");
  tip.style.left = tip.style.right = "";
  if (tip.getBoundingClientRect().right > document.documentElement.clientWidth - 16) { tip.style.left = "auto"; tip.style.right = "0"; }
}
const closeTips = except => { for (const box of document.querySelectorAll(".tip-open")) if (box !== except) setTip(box, false); };
document.addEventListener("click", event => {
  const button = event.target.closest?.(".tip-i");
  if (!button) return;
  const box = button.closest(".tg, .metric");
  closeTips(box);
  setTip(box, !box.classList.contains("tip-open"));
});
document.addEventListener("pointerdown", event => { if (!event.target.closest?.(".tip, .tip-i")) closeTips(); });
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  const box = document.activeElement?.closest?.(".tip-open");
  closeTips();
  box?.querySelector(".tip-i").focus();   // the focus was in the tip, which is gone: back to its button
});
document.addEventListener("focusout", event => { const box = event.target.closest?.(".tip-open"); if (box && !box.contains(event.relatedTarget)) setTip(box, false); });
addEventListener("resize", () => closeTips());
function writeSettings() {
  seedBox.value = String(settings.seed);
  markSeed(true);
  durationSelect.value = String(settings.periods);
  if (!R.data) redraw();   // the empty charts show the chosen duration
}
// a seed that is no integer from 0 to 4294967295 is said, not used: the field is invalid and the seed in use stays, and comes back when the field is left
function markSeed(ok) {
  if (ok) seedBox.removeAttribute("aria-invalid"); else seedBox.setAttribute("aria-invalid", "true");
  $("seed-msg").hidden = ok;
}
function readSettings() {
  const seed = Number(seedBox.value.trim());
  const ok = /^\d{1,10}$/.test(seedBox.value.trim()) && seed <= 2 ** 32 - 1;
  markSeed(ok);
  settings = { ...settings, periods: Number(durationSelect.value), seed: ok ? seed : settings.seed };
  events = events.filter(e => e.k < settings.periods - 1);   // a shorter record has no room for the later changes
  lastSync = "";
  syncSwitches();
  if (!R.data) redraw();
  return ok;
}
for (const box of [seedBox, durationSelect]) box.addEventListener("change", () => {
  if (!readSettings() && box === seedBox) return;   // nothing to simulate with a seed that is not one
  hideVerdict(); expected = null; quietNotice(); persist(); R.shown = null; run();
});
seedBox.addEventListener("keydown", event => { if (event.key === "Enter") seedBox.dispatchEvent(new Event("change")); });
seedBox.addEventListener("blur", () => { seedBox.value = String(settings.seed); markSeed(true); });

// ---- the examples, the drafts, and what is kept between visits ----
const select = $("example"), restoreButton = $("restore");
const titleOf = e => e.title[LANG] ?? e.title.en;
const fillExamples = () => select.replaceChildren(...examples.map(e => el("option", { value: e.id, text: titleOf(e) })));
fillExamples();
let fileOpened = false;   // a delivery file was opened in this visit
let fileBase = null;      // its code and knobs as the file gave them: what "unchanged" means for the entry "Opened file", which has no code of its own
// whether a draft is not its example's: another code, or a knob off its initial value (for the opened file, off the file's)
const altered = (draft, ex) => (ex.id === "file" && fileBase ? draft.code !== fileBase.code || !sameKnobs(draft.knobs || {}, fileBase.knobs) : isAltered(draft, ex));
const baseDraft = ex => (ex.id === "file" && fileBase ? { code: fileBase.code, knobs: { ...fileBase.knobs } } : null);   // null: the example's own
function marks() {
  for (const option of select.options) {
    const e = exampleById(option.value), changed = !!drafts[e.id] && altered(drafts[e.id], e);
    option.text = changed ? `• ${t("filter.changed")} · ${titleOf(e)}` : titleOf(e);
    option.title = changed ? t("filter.changed") : "";
    changed ? option.setAttribute("aria-label", `${titleOf(e)}: ${t("filter.changed")}`) : option.removeAttribute("aria-label");
    option.hidden = option.disabled = e.id === "file" && !fileOpened;   // no file, no code: the entry is not offered until one is opened
  }
  paintRestore();
}
// Restore example: for a draft changed, and never one in conflict (the conflict's choices are about the version in the page: going back to the example would
// leave "Save my version" and "Write mine over" about two versions). The button disabled by a conflict while it had the focus gives it to the editor.
function paintRestore() {
  const off = !(drafts[example.id] && altered(drafts[example.id], example)) || !!conflicts[example.id];
  if (off && !restoreButton.disabled && conflicts[example.id] && document.activeElement === restoreButton) editor.focus();
  restoreButton.disabled = off;
}
function capture() {
  const draft = { code: editor.getValue(), knobs: Object.fromEntries(knobValues) };
  if (altered(draft, example) || baseDraft(example)) drafts[example.id] = draft; else delete drafts[example.id];   // the opened file's draft is kept even unchanged: it is its only code
  marks();
  persist();
}
const noteLink = $("example-note");
function put(ex, draft, first = false) {
  draftChanged();   // another draft on screen, even the same text again
  applying = true;
  if (noteAbout && !noteAbout.open && noteAbout.id !== ex.id) draftNote("");   // a word about the draft on screen goes with it
  example = ex;
  noteLink.hidden = !ex.note;   // the note that explains the example; none, no link
  if (ex.note) { noteLink.href = `/${LANG}/${ex.note}/`; noteLink.textContent = t("lab.note.example"); }
  if (ex.id !== "file") lastRegular = ex.id;
  select.value = ex.id;
  const d = draft || baseDraft(ex) || { code: ex.code, knobs: {} };
  setCode(d.code, !first);
  exampleLits = ex.id === "mine" || ex.id === "file" ? new Map() : knobLiterals(ex.code);   // the others have no initial values of their own: the code as typed or opened
  snapshot = knobLiterals(d.code);
  knobValues = new Map(Object.entries(d.knobs || {}));   // the knobs are found again by running the code
  // the draft's own anchors only: none of the draft of before is reused (a value held apart over a literal or an expression in sight)
  const args = knobArguments(d.code);
  anchors = new Map([...knobValues].filter(([name]) => args.has(name)).map(([name, value]) => [name, { ref: args.get(name).ref, value }]));
  knobList = [];
  knobPanel.set([]);
  $("knob-hint").hidden = true;
  applying = false;
  screenConflict = screenMark();   // the conflict of the draft now on screen, as put (put's own draftGen covers the change of draft)
  marks();
}
select.addEventListener("change", () => {
  capture();
  quietNotice(); hideVerdict(); expected = null;
  const ex = exampleById(select.value);
  put(ex, drafts[ex.id]);
  persist();
  run();
});
restoreButton.addEventListener("click", () => {
  if (!drafts[example.id] || !altered(drafts[example.id], example) || conflicts[example.id]) return;
  undoing = { id: example.id, draft: drafts[example.id] };
  const base = baseDraft(example);
  if (base) drafts[example.id] = base; else delete drafts[example.id];
  put(example, base);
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

// The drafts and the switches, to localStorage: nothing is written over the limit, and a store that cannot be written is said once. Other pages write the same
// text (the header): every write reads it again and merges it draft by draft first (store.js syncDrafts), so a draft another tab changed (the design page's
// "My controller") is never written over with this page's older one, and a draft both changed is a conflict, which only the student settles.
let warned = false, persistTimer = 0, persistPending = false;
function warnStore(key) {
  if (warned) return;
  warned = true;
  $("store-note").textContent = t(key);
  $("store-note").hidden = false;
}
// a write that went through: the store's warning, if any, is no longer true (and is said again at the next failure)
function storeOk() {
  if (!warned) return;
  warned = false;
  $("store-note").textContent = "";
  $("store-note").hidden = true;
}
// the drafts and the settings as this page last read or wrote them (the base of the merge)
let synced = { drafts: {}, settings: cleanSettings(null) };
const copyDraft = d => ({ code: d.code, knobs: { ...(d.knobs || {}) } });
const copyDrafts = list => Object.fromEntries(Object.entries(list).map(([id, d]) => [id, copyDraft(d)]));
// the drafts in conflict: { id: the stored version this page last read, which the student has not chosen about }; this page's own is drafts[id]
let conflicts = {};
// the stored text of the page's scope: { ok (storage can be read), storage, text }
function readStore() {
  let storage = null;
  try { storage = localStorage; if (storage) storage.getItem(STORE); } catch (error) { return { ok: false, storage: null, text: null }; }
  return { ok: !!storage, storage, text: storage ? readScoped(storage, STORE, storeScope) : null };
}
// a stored text as the page holds it: the settings, and the drafts. A draft this page's form wrote (store.js FORM) is its code and its knobs exactly as
// written, every time it is read (a value held apart whose number has room in the code again stays apart: the page that wrote it holds it so, and changing it
// here would take that page's own write for another tab's). A draft of before keeps the knobs apart from its code: their values go into the code, and only a
// knob that cannot be rewritten, or whose number would take the code over the limits, stays apart. A draft that is its example's is none. migrated: a draft of
// before was brought to this form (the page writes it so)
function keptOf(text) {
  const kept = text ? parseStore(text, examples.map(e => e.id)) : { current: null, settings: cleanSettings(null), drafts: {} };
  const out = {};
  let migrated = false;
  for (const [id, stored] of Object.entries(kept.drafts)) {
    let draft = { code: stored.code, knobs: stored.knobs };
    if (stored.form !== FORM) {
      const moved = applyFileKnobs(stored.code, stored.knobs, fits);
      draft = { code: moved.code, knobs: moved.rest };
      if (moved.code !== stored.code) migrated = true;
    }
    if (isAltered(draft, exampleById(id))) out[id] = draft;
  }
  return { current: kept.current, settings: kept.settings, drafts: out, migrated };
}
// The stored drafts merged with this page's, and written (force: always, the page changed something; else only when the page has something the store lacks:
// a storage event). The drafts this page takes from the store (adopt) go into it; a draft both changed is a conflict (store.js syncDrafts). While a conflict is
// open NOTHING is written: not the stored version again (another tab may have changed it since this reading), not this page's other changes (they exist in this
// page only, and every way out asks about them: pageDrafts); the student's choice under the editor ends it (writeOver writes one draft by itself, takeStored
// writes nothing), and the next write takes the page's other changes. The base moves to what was written, or, when nothing was, to syncDrafts' held. Whether
// the store holds the page's drafts now (false: they exist in this page only, said).
function writeStore(force = true) {
  const read = readStore();
  const theirs = read.ok ? keptOf(read.text) : { settings: synced.settings, drafts: synced.drafts };
  const m = syncDrafts({ base: synced.drafts, mine: drafts, theirs: theirs.drafts, conflicts });
  const again = Object.keys(m.conflicts).filter(id => conflicts[id] && !sameDraft(conflicts[id], m.conflicts[id]));   // a stored version changed again while its conflict was shown
  conflicts = copyDrafts(m.conflicts);
  adoptDrafts(m.adopt);
  paintConflicts(m.fresh, again);
  if (m.hold) { synced.drafts = copyDrafts(m.held); return false; }
  const own = JSON.stringify(settings) !== JSON.stringify(synced.settings);   // the settings this page changed since its base
  const needed = force || own || Object.keys({ ...m.drafts, ...theirs.drafts }).some(id => !sameDraft(m.drafts[id], theirs.drafts[id]));
  if (!needed) { synced.drafts = copyDrafts(m.base); return true; }
  const text = buildStore({ current: example.id, settings: own ? settings : theirs.settings, drafts: m.drafts, fallback: lastRegular, form: true });
  if (text === null) { synced.drafts = copyDrafts(m.held); warnStore("filter.store.big"); return false; }
  if (!writeScoped(read.storage, STORE, storeScope, text)) { synced.drafts = copyDrafts(m.held); warnStore("filter.store.off"); return false; }
  // read back: a storage that takes a write and does not keep it is a write refused (the base stays, so the page's drafts are not taken for written and never
  // give way to the stored ones of before); another tab's write in between is taken so too, and the next merge reads it
  const back = readStore();
  if (!back.ok || back.text !== text) { synced.drafts = copyDrafts(m.held); warnStore("filter.store.off"); return false; }
  synced ={ drafts: copyDrafts(m.base), settings: { ...settings } };
  storeOk();
  return true;
}
// Stored drafts this page had not changed, which another tab changed: the page holds them now; the one on screen goes into the editor (said; the result drawn
// is the code of before: stale, and what the page was about to do with that code is called off, callOff)
function adoptDrafts(list) {
  const ids = Object.keys(list);
  if (!ids.length) return;
  for (const id of ids) { if (list[id]) drafts[id] = copyDraft(list[id]); else delete drafts[id]; }
  if (ids.includes(example.id)) {
    callOff();
    put(example, drafts[example.id]);
    edited();
    draftNote(t("ctl.draft.adopted", titleOf(example)), { id: example.id, adopted: true });
  }
  marks();
}
function persist() { clearTimeout(persistTimer); persistPending = true; persistTimer = setTimeout(flush, 300); }
function flush() { clearTimeout(persistTimer); if (!persistPending) return; persistPending = false; writeStore(); }
// the page's drafts merged with the stored ones now: written when the page changed something, else only read (another tab's change not yet told is taken)
const merge = () => { if (persistPending) flush(); else writeStore(false); };
addEventListener("pagehide", flush);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
document.addEventListener("click", event => { if (event.target.closest?.("a[href]")) flush(); }, true);   // before the language link is followed
// another tab wrote the drafts: merged at once; written only for what this page changed (never the other tab's text again)
addEventListener("storage", event => {
  if (event && typeof event.key === "string" && !event.key.startsWith(STORE)) return;
  merge();
});
// the drafts and the settings kept in the page's scope (its case's, or the case 0 key of before): { current } as kept, settings and drafts set; they are the base
function loadKept() {
  const read = readStore(), kept = keptOf(read.text);
  settings = kept.settings;
  drafts = copyDrafts(kept.drafts);
  synced = { drafts: copyDrafts(kept.drafts), settings: { ...kept.settings } };
  conflicts = {};
  paintConflicts();
  if (kept.migrated) persist();
  return kept;
}

// ---- the drafts that exist only in this page: a conflict, a write storage refused, the opened file's entry once changed (store.js localDrafts) ----
// the ids, after a merge with what is stored now (so another tab's change not yet told is taken, not counted)
function pageDrafts() {
  merge();
  const read = readStore();
  return localDrafts(drafts, read.ok ? keptOf(read.text).drafts : null, fileBase ? { file: fileBase } : {});
}
const titlesOf = ids => ids.map(id => `"${exampleById(id) ? titleOf(exampleById(id)) : id}"`).join(", ");
// the question before the page leaves them (they are lost): true, go on
const askLocal = (ids, ask) => !ids.length || confirm(t("ctl.local", titlesOf(ids)) + " " + t(ask));
// The browser's own way out (a link, a reload, the tab closed) asks when the page holds drafts of its own; the page's own ways out asked first and say so with
// leaveDrafts once the navigation is decided: that leave is for the one navigation that follows (taken by the first beforeunload, lapsed after a second when
// none came; the page shown again from the browser's cache is protected again), as m1-panel.js does for its parts.
let leavingDrafts = false, leaveTimer = 0;
const leaveDrafts = () => { leavingDrafts = true; clearTimeout(leaveTimer); leaveTimer = setTimeout(() => { leavingDrafts = false; }, 1000); };
addEventListener("beforeunload", event => {
  if (leavingDrafts) { leavingDrafts = false; clearTimeout(leaveTimer); return; }
  if (!pageDrafts().length) return;
  event.preventDefault(); event.returnValue = "";
});
addEventListener("pageshow", () => { leavingDrafts = false; clearTimeout(leaveTimer); });
// The case banner's ways out (case-view.js: the case changed, the way back from a file; both reload the page), called by the banner after it checked the
// number, before the M1 panel's own question: ask() gives the ids the student let go (null: "no", nothing is done); leave(ids), just before the reload, lets the
// browser's question go only when nothing else came to exist only here meanwhile (else the browser asks: nothing is lost unasked).
const leaveGuard = {
  ask() { const ids = pageDrafts(); return askLocal(ids, "m1.leave.ask") ? ids : null; },
  leave(ids) { if (pageDrafts().every(id => ids.includes(id))) leaveDrafts(); },
};

// ---- the conflicts: under the editor, each with its three ways out ----
let conflictsShown = "";
// the conflict of the draft on screen as last seen: its appearing, its stored version changing and its ending are changes of what is decided about it (choiceGen)
let screenConflict = "";
const screenMark = () => example.id + "\u0001" + JSON.stringify(conflicts[example.id] ?? null);
// The box, painted again when the drafts in conflict or their stored versions change (again: the ids whose stored version changed while its conflict was
// shown, said under the editor: the choices are about that version from then on). The focus on one of the box's buttons, which go with the box painted
// again, goes to the same choice of the same draft, else the same choice of another draft in conflict, else the editor; a focus elsewhere is left where it is.
function paintConflicts(fresh = [], again = []) {
  const box = $("conflict"), ids = Object.keys(conflicts).filter(id => exampleById(id));
  const mark = screenMark();
  if (mark !== screenConflict) { screenConflict = mark; choiceGen++; }
  const key =ids.map(id => id + "\u0001" + JSON.stringify(conflicts[id])).join("\u0002");
  if (noteAbout?.adopted && conflicts[noteAbout.id]) draftNote("");
  if (fresh.length) speak(t("ctl.conflict.note", titlesOf(ids)));
  if (noteAbout?.open && !conflicts[noteAbout.id]) draftNote("");   // a word about a conflict that is over is no longer true
  const changed = again.filter(id => ids.includes(id));
  if (changed.length) draftNote(t("ctl.conflict.again", titlesOf(changed)), { id: changed[0], open: true });
  paintRestore();
  if (key === conflictsShown) return;
  conflictsShown = key;
  const active = document.activeElement;
  const was = active && typeof active.getAttribute === "function" && active.getAttribute("data-act") && box.contains(active)
    ? { id: active.getAttribute("data-id"), act: active.getAttribute("data-act") } : null;
  const made = [];
  box.hidden = !ids.length;
  if (!ids.length) box.replaceChildren();
  else box.replaceChildren(el("p", { text: t("ctl.conflict.note", titlesOf(ids)) }), ...ids.map(id => {
    const name = "conflict-" + id, button = (key, act) => {
      const node = el("button", { type: "button", class: "quiet", "aria-describedby": name, "data-id": id, "data-act": key, text: t(key), onclick: () => act(id) });
      made.push({ id, act: key, node });
      return node;
    };
    return el("p", {}, el("strong", { id: name, text: titleOf(exampleById(id)) }), " ", button("ctl.conflict.save", saveOwn), " ", button("ctl.conflict.over", writeOver), " ", button("ctl.conflict.take", takeStored));
  }));
  if (!was) return;
  const next = made.find(b => b.id === was.id && b.act === was.act) || made.find(b => b.act === was.act);
  if (next) next.node.focus(); else editor.focus();
}
// This page's version of a draft in conflict, the one every choice is about: the page's draft (null: the example's own, the student having typed it back).
// Restore example is not offered in a conflict, so no version of the student's is held elsewhere then.
const ownVersion = id => drafts[id] ?? null;
// this page's version, as a .lua (it stays in conflict until the student chooses): draft-lua.js, its code and its knobs as they are, read back by the page's
// opening of a .lua (readRecovery) with the same knobs, within the limits of the page's reading (no line break added)
function saveOwn(id) {
  const v = ownVersion(id) ?? { code: exampleById(id).code, knobs: {} };
  download(`controller-${id}.lua`, "text/plain;charset=utf-8", recoveryLua(v));
  draftNote(t("ctl.conflict.saved", titleOf(exampleById(id))), { id, open: true });
}
// The stored version of a draft in conflict read again, before and after a question: target is the stored version shown when the student chose (kept by the
// choice: a storage event while the question is open changes conflicts[id], never what the choice is about). The stored one and the conflict's are still
// target: true; else nothing is done: the conflict follows what is stored now (or ended), the box shows it, and the page says so
function recheck(id, target) {
  const title = titleOf(exampleById(id)), read = readStore();
  if (!read.ok) { draftNote(t("ctl.conflict.unread"), { id, open: true }); return false; }
  if (conflicts[id] && sameDraft(conflicts[id], target) && sameDraft(keptOf(read.text).drafts[id] ?? null, target)) return true;
  merge();
  draftNote(t("ctl.conflict.changed", title), { id, open: true });
  return false;
}
// One draft written over the stored one, by itself: the stored text read now, compared with target (the stored version the student chose to write over,
// which the conflict must still show), and written back with only that draft changed (the other drafts, the other conflicts' stored versions, the settings
// and "current" as they are stored), then read again: "ok" only when the store holds this page's version now. "unread" (storage cannot be read: nothing
// written), "changed" (the stored version read now, or the conflict's, is not target: nothing written), "big" (over the limit of all the drafts), "off"
// (refused: full or blocked), "unsure" (written, but not read back as written). The reading written back is the reading compared: no other reading comes
// between them.
function writeOne(id, target) {
  const read = readStore();
  if (!read.ok) return "unread";
  if (!conflicts[id] || !sameDraft(conflicts[id], target) || !sameDraft(keptOf(read.text).drafts[id] ?? null, target)) return "changed";
  let data = null;
  try { data = JSON.parse(read.text); } catch (error) { data = null; }
  const good = data && typeof data === "object" && !Array.isArray(data) && data.v === 1 && data.drafts && typeof data.drafts === "object" && !Array.isArray(data.drafts);
  if (!good) data = { v: 1, current: example.id === "file" ? lastRegular : example.id, settings: { ...synced.settings }, drafts: {} };
  const mine = ownVersion(id);
  if (mine && checkCode(mine.code)) return "big";   // a code over the limits is never written: the reading would drop it (store.js parseStore)
  if (mine) data.drafts[id] = { ...copyDraft(mine), form: FORM }; else delete data.drafts[id];   // in the form it is read back as written (keptOf)
  const total = Object.entries(data.drafts).reduce((n, [k, d]) => n + (UNSTORED.includes(k) || !d || typeof d.code !== "string" ? 0 : d.code.length), 0);
  if (total > MAX_STORED) return "big";
  if (!writeScoped(read.storage, STORE, storeScope, JSON.stringify(data))) return "off";
  const back = readStore();
  return back.ok && sameDraft(keptOf(back.text).drafts[id] ?? null, mine) ? "ok" : "unsure";
}
// this page's version written over the stored one shown (asked; target, the stored version shown when the student pressed, checked before the question and
// again by writeOne on the very reading it writes back). A stored version changed meanwhile: nothing written, the conflict follows what is stored now, and the
// page says so (as recheck). Under a refusal (storage full or blocked, the drafts too big together, a write not read back) the conflict and its three choices
// stay, and the page says so; when it went through, the page's other changes follow (they were held while a conflict was open)
function writeOver(id) {
  const title = titleOf(exampleById(id)), target = conflicts[id] ? copyDraft(conflicts[id]) : null;
  if (!target || !recheck(id, target) || !confirm(t("ctl.conflict.over.ask", title))) return;
  const r = writeOne(id, target);
  if (r === "unread") { draftNote(t("ctl.conflict.unread"), { id, open: true }); return; }
  if (r === "changed") { merge(); draftNote(t("ctl.conflict.changed", title), { id, open: true }); return; }
  if (r !== "ok") {
    if (r === "off") warnStore("filter.store.off");
    if (r === "unsure") merge();   // what is stored now decides: the conflict ends if it holds this page's version, or follows the stored one (said next)
    draftNote(t(r === "big" ? "ctl.conflict.over.big" : r === "unsure" ? "ctl.conflict.over.unsure" : "ctl.conflict.over.full", title), { id, open: !!conflicts[id] });
    return;
  }
  storeOk();
  if (drafts[id]) synced.drafts[id] = copyDraft(drafts[id]); else delete synced.drafts[id];
  delete conflicts[id];
  if (id === example.id) choiceGen++;   // a choice the student made about the draft on screen: what began before it (a .lua being read) is not for it
  paintConflicts();
  draftNote(t("ctl.conflict.over.done", title), { id });
  if (!Object.keys(conflicts).length) { persistPending = true; flush(); }
}
// the stored version shown taken (asked, and checked again after the answer against the version shown when the student pressed): this page's goes, and the
// editor shows the stored one when it is the example on screen. Nothing needs writing for it; the page's other changes follow when no conflict is left
function takeStored(id) {
  const title = titleOf(exampleById(id)), target = conflicts[id] ? copyDraft(conflicts[id]) : null;
  if (!target || !recheck(id, target) || !confirm(t("ctl.conflict.take.ask", title)) || !recheck(id, target)) return;
  drafts[id] = copyDraft(target);
  synced.drafts[id] = copyDraft(target);
  delete conflicts[id];
  if (undoing && undoing.id === id) quietNotice();   // its Undo would bring the version discarded back
  if (id === example.id) { choiceGen++; callOff(); put(example, drafts[id]); edited(); }
  marks();
  paintConflicts();
  draftNote(t("ctl.conflict.taken", title), { id });
  if (!Object.keys(conflicts).length) { persistPending = true; flush(); }
}
// A word about the drafts, under the editor, on a line of its own (the store's failures have theirs: both are seen at once). about: the draft it is about, and
// whether it is about its conflict being open (open: cleared when that conflict is over) or about the draft on screen (cleared when another example is put)
let noteAbout = null;
function draftNote(text, about = null) {
  const n = $("draft-note");
  noteAbout = text ? about : null;
  n.textContent = text; n.hidden = !text;
  if (text) speak(text);
}
// The page goes to a scope (the panel's, after a file was opened) and to the case of the part it simulates (plant: the part's file; in an old file that mixes cases,
// the temporary scope has no case of its own): what was kept in the old scope is written there first, then the case's plant, examples, levers and tips, and the
// drafts kept in the new scope. A temporary scope is the opened file's own (m1-case.js), so the drafts of one file of another case are never read in another's, and
// the stored case's drafts are never written while the page is on one. The drafts that exist only in this page are asked about first (the file's opening).
const leaves = (next, plant) => !(sameScope(next, storeScope) && sameCase(plant, { caseId, casesVersion }));
function enterScope(next, plant = next) {
  if (!leaves(next, plant)) return;
  flush();
  storeScope = { ...next };
  if (!sameCase(plant, { caseId, casesVersion })) {
    caseId = plant.caseId; casesVersion = plant.casesVersion;
    spec = caseSpec(caseId); examples = caseExamples(caseId);
    fillExamples();
  }
  fileOpened = false; fileBase = null;
  loadKept();
  example = exampleById(example.id === "file" ? lastRegular : example.id) || exampleById(DEFAULT_EXAMPLE);
  writeLevers(); paintTips(); lastSync = "";
}
function restore() {
  const kept = loadKept();
  // the address picks one of the site's examples (?plant=buck&preset=pid), never code
  const query = new URLSearchParams(location.search), preset = query.get("preset");
  const wanted = (!query.get("plant") || query.get("plant") === "buck") && preset && exampleById(preset) && preset !== "file" ? exampleById(preset) : null;
  if (query.has("plant") || query.has("preset")) history.replaceState(null, "", location.pathname + location.hash);   // read once: the address does not hold the choice, or the language link would bring it back over the student's
  if (wanted) persist();
  const ex = wanted || exampleById(kept.current) || exampleById(DEFAULT_EXAMPLE);
  writeSettings();
  put(ex, drafts[ex.id], true);
}

// ---- the knobs ----
const knobPanel = createPanel($("knobs"), { onInput: knobTurned, onCommit: () => {}, hint: t("filter.knob.hint") });
let hintSeen = false;
try { hintSeen = localStorage.getItem("pcl-filter-knob-hint") === "1"; } catch (error) { /* storage blocked */ }
const showHint = () => { $("knob-hint").hidden = hintSeen || !knobList.length; };
// The knobs the code declares, from running it. A value is the number the code holds; the page keeps one apart (knobValues) only for a knob whose
// call cannot be rewritten, and brings it into the new range. The initial value, which a double click or Delete goes back to, is the example's own
// when it declares the knob.
// The initial value (what a double click or Delete goes back to) may be the example's; whether a value is held apart is the code's own matter: it is held
// exactly when it is not the value the code declares (coded), so a draft recovered under another example keeps a value equal to that example's number.
const baseLiteral = name => exampleLits.get(name) ?? snapshot.get(name);
const initialOf = k => { const base = baseLiteral(k.name); return base ? clamp(k, base.value) : k.coded; };
// The knobs of a run of the draft on screen (show calls it only for an answer of the current generation: used is what it was given, the page's knobValues).
// k.value is the value the run used: the code's number, or the value held apart brought into the range by the Lua side.
function applyKnobs(text, used) {
  const list = parseDeclared(text);
  for (const k of list) {
    k.coded = k.initial;
    k.codedOf = used.code;   // the code that declares it so: after an edit of that code, coded says nothing (knobTurned)
    k.initial = initialOf(k);
    k.value === k.coded ? knobValues.delete(k.name) : knobValues.set(k.name, k.value);
  }
  const names = new Set(list.map(k => k.name));
  for (const name of [...knobValues.keys()]) if (!names.has(name)) knobValues.delete(name);
  // the references again from the code run (the editor's: only a current answer comes here) and the values it used: a knob whose second argument is in
  // sight (a literal or an expression) is anchored to it exactly when its value is held apart, so the number or the expression the run used is the knob's
  // from now on; one whose argument is out of sight in that code keeps the anchor it has (it may come back as it was); a knob the run no longer declares
  // has none
  const args = knobArguments(used.code);
  for (const name of [...anchors.keys()]) if (!names.has(name)) anchors.delete(name);
  for (const k of list) {
    const arg = args.get(k.name);
    if (!arg) continue;
    if (knobValues.has(k.name)) anchors.set(k.name, { ref: arg.ref, value: knobValues.get(k.name) });
    else anchors.delete(k.name);
  }
  knobList = list;
  knobPanel.set(list);
  showHint();
  // the opened file as the file gave it, run as it was: its knobs in the same form as the draft's from now on (a value the file held apart that is the code's
  // own goes), so the entry is not taken for changed (store.js localDrafts, altered) when nothing was changed
  if (fileBase && used && used.code === fileBase.code && sameKnobs(used.knobs, fileBase.knobs)) fileBase = { code: fileBase.code, knobs: Object.fromEntries(knobValues) };
  // a stored value at the code's own (or out of its range) was brought back above: the draft follows, so an example that is not changed is not marked so
  const d = drafts[example.id];
  if (d && !sameKnobs(d.knobs || {}, Object.fromEntries(knobValues))) capture();
}
// The student typed (or undid): the numbers in the code are the knobs' values now, and a number typed moves its knob.
// A value held apart over a number of the code (one that did not fit, writeKnob) stays while that number is as it was; a number the student typed is the knob's.
// "Typed" is told by the numbers of the code before and after the edit, for every value held apart, also before a run has found the knobs (a draft just put
// in the editor: knobList is empty until its run answers, and the values held apart are its own).
// A value held apart over an argument (anchors) is not judged by the steps of an edit: each code is compared with the reference only. While the argument
// is the reference (an edit undone, a comment closed, whatever came in between), the value is held apart; while it is another argument in sight (a number
// or an expression typed, a later number brought into the argument by a comment), the code's is the knob's; the reference stays either way, until a run
// is sent, the knob is turned or another draft is put on screen. While the argument is out of sight, the value goes to the engine and the files unless the
// knob's value is an expression in sight (knobExpressions). Only the tokens: a position of an old code is never one to write at.
function readKnobs() {
  const code = editor.getValue(), lits = knobLiterals(code), args = knobArguments(code), before = snapshot;
  snapshot = lits;
  const listed = new Map(knobList.map(k => [k.name, k]));
  for (const k of knobList) k.initial = initialOf(k);
  let expressions = null;
  for (const name of new Set([...listed.keys(), ...knobValues.keys(), ...anchors.keys()])) {
    const lit = lits.get(name), arg = args.get(name), k = listed.get(name), anchor = anchors.get(name);
    if (anchor) {
      if (arg && arg.ref === anchor.ref) { knobValues.set(name, anchor.value); if (k) k.value = anchor.value; }   // the reference: the value held apart
      else if (arg) { knobValues.delete(name); if (k && lit) k.value = lit.value; }   // another argument: the code's, the reference kept
      else {
        expressions ??= knobExpressions(code);
        expressions.has(name) ? knobValues.delete(name) : knobValues.set(name, anchor.value);
      }
      continue;
    }
    if (!lit) continue;
    if (knobValues.has(name) && before.get(name)?.text === lit.text) continue;
    knobValues.delete(name);
    if (k) k.value = lit.value;
  }
  if (knobList.length) knobPanel.set(knobList);
}
// A knob's number into the code: the same literal when it is the initial value again (the example's own text), the notation of the literal it replaces
// otherwise. Only when the code stays within the limits (the page's change is not filtered by the editor): "fit" (written, or already so), "over" (the number
// would take the code over: nothing written, the value is held apart), "none" (no literal to write).
function writeKnob(knob, value) {
  const code = editor.getValue(), lit = knobLiterals(code).get(knob.name);
  if (!lit) return "none";
  const text = formatLiteral(value, lit.text, baseLiteral(knob.name)?.text);
  if (text !== lit.text) {
    if (!fits(code.slice(0, lit.from) + text + code.slice(lit.to))) return "over";
    writing = true;
    try { editor.replaceRange(lit.from, lit.to, text); } finally { writing = false; }   // the other knobs' anchors hold texts, not positions
  }
  return "fit";
}
let knobTimer = 0, knobPending = false, knobMark;   // knobPending: a turn's simulation is queued (its 80 ms), so "changed" would only flicker before "Simulating…"
function knobTurned(name, value) {
  const mark = markNow();   // the M1 set shown when the student turned it, before the 80 ms (turns in a row keep the oldest)
  const knob = knobList.find(k => k.name === name);
  if (!knob) return;
  if (!hintSeen) { hintSeen = true; showHint(); try { localStorage.setItem("pcl-filter-knob-hint", "1"); } catch (error) { /* storage blocked */ } }
  value = value === knob.initial ? value : roundValue(knob, value);   // the number written is the one used
  knob.value = value;
  draftChanged();
  // written: the code holds it, nothing apart; else held apart unless it is what the code gives by itself: its number now, or the value it declares, known
  // only for the code its run found it in (an edit since, of the declaration or not, leaves the value asked for held apart: the run says, applyKnobs)
  const w = writeKnob(knob, value);
  anchors.delete(name);   // a new adjustment: the anchor of before is not reused
  if (w === "fit") knobValues.delete(name);
  else {
    const code = editor.getValue(), lit = knobLiterals(code).get(name);
    const own = lit ? lit.value : knob.codedOf === code ? knob.coded : undefined;
    value === own ? knobValues.delete(name) : knobValues.set(name, value);
    const arg = knobArguments(code).get(name);   // held apart over the literal it did not fit in, or over the expression in sight
    if (arg && knobValues.has(name)) anchors.set(name, { ref: arg.ref, value });
  }
  hideVerdict(); expected = null; quietNotice(); capture();
  clearTimeout(knobTimer);
  knobMark = knobPending ? older(knobMark, mark) : mark;
  knobPending = true;
  knobTimer = setTimeout(() => { knobPending = false; run(knobMark); }, 80);   // a turn simulates again from the start
}

// ---- the files ----
// the code on screen with its knobs (draft-lua.js: a knob held apart goes with it, and the page's opening of a .lua reads it back as it was)
$("save-lua").addEventListener("click", () => download("controller.lua", "text/plain;charset=utf-8", recoveryLua({ code: editor.getValue(), knobs: Object.fromEntries(knobValues) })));
const deliveryText = () => { const l = R.last; return build({ code: l.code, knobs: l.all, settings: l.settings, events: l.events, metrics: metricsOf(l.metrics), mode: l.metrics.mode, plant: { id: "buck", name: caseSpec(l.caseId).title.en }, caseId: l.caseId, casesVersion: l.casesVersion }); };
const deliveryObject = () => JSON.parse(deliveryText());
$("save-delivery").addEventListener("click", () => {
  if (!R.last || R.stale || JSON.stringify(R.last.events) !== JSON.stringify(events)) return;
  download("delivery-buck.json", "application/json", deliveryText());
});
$("open-delivery").addEventListener("click", () => $("file").click());
// the draft on screen as a text to compare: its example, the code, the knobs held apart, and the stored version of its conflict (a choice about it, or another
// tab's version of it, changes it)
const screenOf = () => JSON.stringify([example.id, editor.getValue(), [...knobValues].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)), conflicts[example.id] ?? null]);
// The openings of a file, numbered as they are chosen (a .lua or a delivery, the same count, which only grows): a reading that ends after the student chose
// another file, or the same one again, opens nothing and says nothing (the later choice is the one the page follows, even when it ended first)
let opening = 0;
$("file").addEventListener("change", async event => {
  const mark = markNow();   // the M1 set shown when the student chose the file, before the page reads it (a .lua's simulation is the student's part)
  const serial = replaced;  // the code on screen when the student chose it: another tab's draft put in the editor since calls the opening off (callOff)
  const chosen = screenOf(), gen = draftGen, choice = choiceGen;  // the draft on screen when the student chose it, and its generation (a .lua is read for it)
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || m1.refuseSecondOpen(file.name)) return;
  const generation = runGeneration, seed = seedBox.value;   // input can precede change: settings still holds the previous seed
  const id = ++opening, later = () => id !== opening;
  const read = await readText(file);
  if (later()) return;
  if (read.why) { showVerdict("bad", t("ctl.file.refused." + read.why)); return; }
  const moved = () => { if (later()) return true; if (serial === replaced) return false; showVerdict("bad", t("ctl.file.moved")); return true; };
  if (moved()) return;
  if (kindOf(file.name, read.text) === "lua") {   // a .lua is only the code: it replaces the editor's, with its own knob values, and the switches and the settings stay
    // the draft on screen is no longer the one the student chose the file for (an edit, another example, a knob turned, a conflict of it that appeared, changed
    // or ended, a choice about it, another tab's version of it: another generation, even when the text came back to the same): nothing is opened, and the page says so
    const away = () => { if (moved()) return true; if (draftGen === gen && choiceGen === choice && screenOf() === chosen) return false; showVerdict("bad", t("ctl.file.moved.own")); return true; };
    if (away()) return;
    // a draft saved apart (draft-lua.js: saveOwn, Save the code) comes back with its knobs, read before parseLua; any other .lua is the code alone
    const rec = readRecovery(read.text);
    const l = rec ? { ok: true, code: rec.code, knobs: rec.knobs } : parseLua(read.text);
    if (!l.ok) { showVerdict("bad", t("ctl.file.refused." + l.why)); return; }
    merge();   // another tab's change not yet told: taken now (and the opening called off when it is the code on screen)
    if (away()) return;
    // the draft on screen, when it exists only in this page (a conflict, a change held by one or refused by storage, the opened file's entry changed): the
    // student is asked before the file replaces it, and the store and the draft on screen are read again after
    const local = pageDrafts();
    if (away()) return;
    if (local.includes(example.id) && !confirm(conflicts[example.id] ? t("ctl.conflict.lua", titleOf(example)) : t("ctl.local", titlesOf([example.id])) + " " + t("ctl.lua.ask"))) return;
    merge();
    if (away()) return;
    capture();
    quietNotice(); hideVerdict();
    put(example, { code: l.code, knobs: { ...(l.knobs || {}) } });   // the file's own values: the code's numbers, and the knobs a recovered draft holds apart
    expected = null;
    capture();
    openedLua = { name: file.name, code: l.code, gen: draftGen };   // said once it is simulated, or has failed to be (luaVerdict): a run of this generation
    run(mark);
    return;
  }
  // an M1 file: its simulator part is the file this page reads (parse below); any other text is the page's own file, as before
  const m = readM1(read.text, "simulator");
  if (m.kind === "error") { showVerdict("bad", m.key === "nopart" ? t("m1.refused.nopart", t("m1.part.simulator")) : t("m1.refused." + m.key)); return; }
  const r = parse(m.kind === "ok" ? m.text : read.text);
  if (!r.ok) { showVerdict("bad", m.kind === "ok" ? t("m1.refused.part", t("m1.part.simulator"), t("ctl.file.refused." + r.why)) : t("ctl.file.refused." + r.why)); return; }
  if (r.file.plant.id !== "buck") { showVerdict("bad", t("ctl.file.refused.plant")); return; }
  // the file's case (m1-case.js openPlan), asked about BEFORE anything of the page or its store changes: a "no" leaves both as they were. With no case stored the
  // file's becomes this browser's; with another stored, the file opens in the temporary scope and nothing of the stored case is read or written.
  // The case is the envelope's own for an M1 file (an old one that mixes cases always opens apart), the file's for a page's file.
  const plan = m1.plan(openIdentity(m, r.file, read.text));
  // the drafts that exist only in this page (a conflict, a write storage refused, the opened file's entry changed) are lost when the file takes the page to
  // another scope or case; in the same scope the file takes the place of the opened file's entry only (its change is lost, the others stay in the page).
  // Asked first, and read again after the M1 panel's questions (one more of them, or another tab's draft on screen, stops the opening)
  const away = leaves(plan.scope, r.file), lost = () => (away ? pageDrafts() : pageDrafts().filter(id => UNSTORED.includes(id))), local = lost();
  if (moved() || !askLocal(local, "m1.open.ask")) return;
  // an envelope replaces the set (canOpen); a page's file alone takes the panel to another scope when it is of another case (canEnter): both ask first about the
  // parts that exist only in this page
  if (!(m.kind === "ok" ? m1.canOpen(plan) : m1.canEnter(plan))) return;
  m1.exclusive(() => {
    if (generation !== runGeneration || seedBox.value !== seed) return m1.say("warn", t("m1.set.retry"));
    // the file only says what to simulate: its code goes to the editor, its events are the changes of the plant, its case's plant is the plant, and the page simulates again
    capture();
    flush();   // the drafts of the scope the page is on, written there before it may leave it
    if (moved()) return;
    if (lost().some(id => !local.includes(id))) { showVerdict("bad", t("ctl.local.changed")); return; }
    const token = m.kind === "ok" ? m1.opened(m.env, file.name, plan) : null;
    if (m.kind === "ok" && !token) return;
    if (m.kind !== "ok") m1.enter(plan, file.name);

    enterScope(m1.scope(), r.file);
    banner.show(caseId);
    quietNotice();
    settings = cleanSettings(r.file.settings);
    events = r.file.events;
    stopPlay();
    toEnd = true;   // the record opens at its end, where the metrics are those of the whole record, as the file's
    lastSync = "";
    writeSettings();
    fileOpened = true;
    const written = applyFileKnobs(r.file.code, r.file.knobs, fits);   // the file's values go into the code's numbers when the code stays within the limits; the simulation is of that code
    fileBase = { code: written.code, knobs: written.rest };
    drafts.file = { code: written.code, knobs: { ...written.rest } };   // in the page only: the store leaves it out (store.js)
    put(exampleById("file"), drafts.file);
    persist();
    expected = { ...r.file, code: written.code, knobs: written.rest, name: file.name, m1: m.kind === "ok", token };   // what the page sends is the code and the knobs held apart
    hideVerdict();
    run();
  }, [plan.scope]);
});
function showVerdict(kind, text) { const v = $("verdict"); v.className = "verdict " + kind; v.textContent = text; v.hidden = false; }
function hideVerdict() { $("verdict").hidden = true; openedLua = null; }
// the verdict of a .lua put in the editor, after its simulation: "and simulated" only if it was; the plant's switches (the changes already made) are kept, and it says so
function luaVerdict(used, simulated) {
  if (!openedLua || used.code !== openedLua.code || used.gen !== openedLua.gen) return;   // a run of before with the same code (sent before the file was put) is not it
  showVerdict("", t(simulated ? "ctl.file.opened.lua" : "ctl.file.opened.lua.err", openedLua.name, used.events.length > 0));
  openedLua = null;
}
// a file made before the firmware's contract: its code is in the old form, which the editor shows with the error that says how to port it
const oldNote = want => (oldContract(want.lab) ? " " + t("ctl.file.oldcontract", want.lab, LAB_VERSION) : "");
function verdict(want, got) {
  const c = compare(want.metrics, metricsOf(got));
  // a plant hash that is not the part's is a difference too: the envelope's, and the one the file declares (a file whose case number alone was changed, whose run may
  // be the same on both plants)
  const fileHash = plantHashOk(want);
  const hashOk = want.m1 ? m1.checked({ ok: c.match, kind: "simulator", data: { differ: c.differ }, fileHash }, want.token) : fileHash;
  const other = want.lab && want.lab !== LAB_VERSION ? " " + t("ctl.file.lab", want.lab, LAB_VERSION) : "";
  if (c.match && hashOk) showVerdict("ok", t("ctl.file.match", want.name) + other);
  else showVerdict("bad", t("ctl.file.differ", want.name, [...c.differ.map(k => t("ctl.metric.name." + k)), ...(hashOk ? [] : [t("m1.check.hash")])].join(", ")) + other);
}

// ---- the M1 file ----
const m1 = mountM1({ host: $("m1"), page: "simulator", current: () => JSON.stringify([editor.getValue(), settings, events, [...knobValues]]), scope: START });
const banner = mountCase({ host: $("case"), m1, query: START.query, taken: START.taken, guard: leaveGuard });
let ranBefore = false;   // a simulation has been shown in this visit
// a metric as the sheet prints it: the kind, the mode and the flag in words, the numbers to five digits
const metricValue = (k, v) => (k === "kind" ? t("m1.sim.kind." + v) : k === "mode" ? t("ctl.mode." + v).replace(/^[^:]*:\s*/, "") : typeof v === "boolean" ? t("m1.sim.bool." + v) : typeof v === "number" ? num(String(Number(v.toPrecision(5)))) : "—");
// the printed sheet: the common header, then what the page holds that fits on paper: the code, the settings, the metrics of the run
function fillSheet() {
  const sheet = $("m1-sheet"), l = R.last;
  sheet.replaceChildren();
  m1.sheet(sheet);
  if (!l) { sheet.append(el("p", { text: t("m1.sim.sheet.nothing") })); return; }
  sheet.append(el("p", { class: "m1-help", text: t("m1.sim.sheet.settings", l.settings.periods, l.settings.seed) + " " + t("m1.sim.sheet.events", l.events.length) }),
    el("h3", { text: t("m1.sim.sheet.metrics") }), el("dl", { class: "m1-dl" }, ...Object.entries(metricsOf(l.metrics)).flatMap(([k, v]) => [el("dt", { text: t("ctl.metric.name." + k) }), el("dd", { text: metricValue(k, v) })])),
    el("h3", { text: t("m1.sim.sheet.code") }), el("pre", { class: "ds-lua", text: l.code }));
}
$("print").addEventListener("click", () => window.print());
window.addEventListener("beforeprint", fillSheet);

// ---- start ----
banner.show(caseId);
writeLevers();
runButton.addEventListener("click", () => { if (runButton.getAttribute("aria-disabled") !== "true") run(); });
restore();
syncSwitches();
setBusy(true, t("filter.loading.short"));
setStatus("loading", t("ctl.state.loading"));
paintMetrics();
paintTips();
loadCircuit();
run();   // simulates the example as soon as the engine is ready; the page stays stopped at t = 0
