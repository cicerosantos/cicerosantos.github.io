// The page of M3, "DC motor", /control-lab/motor/:
//   1. Lua controller simulator on the virtual Pololu 25D geared DC motor (m3-worker.js, op "simulate")
//   2. Closed-loop frequency response identification F2 (m3-worker.js, op "measure") vs sampledResponse (m3-plant.js)
//   3. M3 delivery file save / open & verify in worker / print (m3-delivery.js, op "verify")
import { t, tr, num, LANG } from "/assets/pcl/i18n.js";
import { el, canvasPlot, panel, line, hline, vline, scopeCharts, bucketsOf, valueAt } from "/assets/notes/widgets/common.js";
import { css, niceStep, trimZeros } from "/assets/pcl/plot.js";
import { Engine } from "/assets/lua/engine.js";
import { download, readText } from "/assets/lua/lab-files.js";
import { parseDeclared, fractionOf, valueAt as knobValueAt, clamp as knobClamp, roundValue } from "/filter-lab/knobs.js";
import { sampledResponse, dbOf, degOf, SWITCHES, MAX_ESTIMATOR } from "./m3-plant.js";
import { snap } from "./core/measure.js";
import { EXAMPLES, LIMITS as SIM_LIMITS, MAX_SAMPLES, unpack } from "./m3-sim.js";
import { DEFAULT_SETTINGS as F2_DEFAULTS, LIMITS as F2_LIMITS, MAX_POINTS } from "./m3-measure.js";
import * as M3D from "./m3-delivery.js";

const $ = id => document.getElementById(id);
const SIM_MS = 8000;
const MEASURE_MS = 20000;
const VERIFY_MS = 25000;
const DEFAULT_EXAMPLE = "velocity-pi";
const WORKER_PATHS = ["/control-lab/m3-sim.js", "/control-lab/m3-measure.js", "/control-lab/m3-delivery.js"];

const fmt = v => num(String(v));
const fix = (v, d) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : fmt((+v.toFixed(d) === 0 ? 0 : v).toFixed(d)));
const hz = f => (f === null || !Number.isFinite(f) ? "—" : f >= 1e3 ? fix(f / 1e3, 2) + " kHz" : fix(f, f < 10 ? 2 : 1) + " Hz");
const parseNum = text => (text.trim() === "" ? NaN : Number(text.trim().replace(",", ".")));

// ---- Web Worker (m3-worker.js via Engine + page import map) ----

const newEngine = () => new Engine("/control-lab/m3-worker.js", {
  deps: { controller: "/control-lab/lua-controller.js", prelude: "/control-lab/prelude.lua", loader: "/control-lab/graph-loader.js" },
});
let engine = newEngine();

function importMap() {
  try { return JSON.parse(document.querySelector('script[type="importmap"]').textContent).imports || {}; } catch (e) { return {}; }
}

async function ensureWorker() {
  if (engine.dead) engine = newEngine();
  const ready = await engine.ready;
  if (!ready.ok) { engine.kill(); throw new Error(ready.fatal || "worker"); }
  if (!engine.prepared) {
    const loaded = await engine.send({ op: "prepare", paths: WORKER_PATHS, map: importMap() }, 20000);
    if (!loaded.ok) { engine.kill(); throw new Error(loaded.timeout ? "timeout" : loaded.fatal || loaded.lua || "worker"); }
    engine.prepared = true;
  }
}

// ---- the 3D replay of the simulated run (kit-3d-player.js) ----

// Loaded apart and with the first result: without it the page is the same
let player = null, playerAsked = false, replayed = null;
function replay(series) {
  replayed = series;
  try {
    if (player) player.setRun(replayed);
  } catch (e) { console.warn("m3: the 3D replay", e); }
  if (player || playerAsked || !series) return;
  playerAsked = true;
  import("./kit-3d-player.js")
    .then(({ mountPlayer }) => { player = mountPlayer($("sim-replay"), { pt: LANG === "pt", module: "M3" }); player.setRun(replayed); })
    .catch(e => console.warn("m3: the 3D replay", e));
}

// ---- page state ----

let knobList = [];
let knobValues = new Map();
let lastSim = null;   // { code, knobs, settings, reply, unpacked, current }
let lastF2 = null;    // { settings, freqs, points, current }
let simCharts = null;
let simChartKey = "";
let bodePlot = null;
let busySim = false, busyF2 = false, busyVerify = false;
let simRev = 0, f2Rev = 0;

const SIM_FIELDS = ["fs", "estimatorN", "duration", "stepTime", "refFrom", "refTo", "loadTime", "loadTorque", "seed", "code"];
const F2_FIELDS = ["f2-omega0", "f2-amp", "f2-periods", "f2-wait", "f2-kp", "f2-ki", "f2-freqs"];

function bad(id, key, ...args) {
  const err = new Error(t(key, ...args));
  err.field = id;
  throw err;
}

function showError(boxId, fields, error) {
  for (const id of fields) $(id)?.removeAttribute("aria-invalid");
  $(boxId).hidden = !error;
  $(boxId).textContent = error ? (error.field ? error.message : error.message || String(error)) : "";
  if (error && error.field && $(error.field)) $(error.field).setAttribute("aria-invalid", "true");
}

function setStatus(prefix, state, text) {
  $(prefix + "-status").dataset.state = state;
  $(prefix + "-status-text").textContent = text;
}

function updateSummary() {
  if (!lastSim) { $("summary").textContent = t("m3.summary.idle"); return; }
  const r = lastSim.reply;
  const modeText = t("m3.mode." + r.mode);
  const unit = r.mode === "velocity" ? "rad/s" : "rad";
  const finalVal = r.diverged ? t("m3.m.diverged") : fix(r.mode === "velocity" ? r.finalOmega : r.finalTheta, 3) + " " + unit;
  const f2Part = lastF2 ? ` · F2: ${lastF2.points.filter(p => p.accepted).length}/${lastF2.points.length}` : "";
  $("summary").textContent = t("m3.summary.sim", modeText, finalVal, fix(r.metrics?.peakU, 3)) + f2Part;
}

// ---- reading settings from DOM ----

function sharedPlantSettings() {
  const fs = parseNum($("fs").value);
  const [fsLo, fsHi] = SIM_LIMITS.fs;
  if (!(fs >= fsLo && fs <= fsHi)) bad("fs", "m3.err.fs", fsLo, fsHi);
  const estimatorN = parseNum($("estimatorN").value);
  if (!(Number.isInteger(estimatorN) && estimatorN >= 1 && estimatorN <= MAX_ESTIMATOR)) bad("estimatorN", "m3.err.estimatorN", MAX_ESTIMATOR);
  const delay = Number($("delay").value) === 0 ? 0 : 1;
  const seed = parseNum($("seed").value);
  const [sLo, sHi] = SIM_LIMITS.seed;
  if (!(Number.isInteger(seed) && seed >= sLo && seed <= sHi)) bad("seed", "m3.err.seed");
  const sw = {};
  for (const k of SWITCHES) sw[k] = $("sw-" + k).checked;
  return { fs, estimatorN, delay, seed, ...sw };
}

function simSettings() {
  const base = sharedPlantSettings();
  const duration = parseNum($("duration").value);
  const [dLo, dHi] = SIM_LIMITS.duration;
  if (!(duration >= dLo && duration <= dHi)) bad("duration", "m3.err.duration", dLo, dHi);
  const n = Math.round(duration * base.fs);
  if (!(n >= 4 && n <= MAX_SAMPLES)) bad("duration", "m3.err.duration", dLo, Math.min(dHi, MAX_SAMPLES / base.fs));
  const stepRaw = $("stepTime").value.trim();
  let stepTime = null;
  if (stepRaw !== "") {
    stepTime = parseNum(stepRaw);
    if (!(Number.isFinite(stepTime) && stepTime >= 0)) bad("stepTime", "m3.err.stepTime");
  }
  const refFrom = parseNum($("refFrom").value);
  const refTo = parseNum($("refTo").value);
  const [rLo, rHi] = SIM_LIMITS.ref;
  if (!(refFrom >= rLo && refFrom <= rHi)) bad("refFrom", "m3.err.ref", rLo, rHi);
  if (!(refTo >= rLo && refTo <= rHi)) bad("refTo", "m3.err.ref", rLo, rHi);
  const loadRaw = $("loadTime").value.trim();
  let loadTime = null;
  if (loadRaw !== "") {
    loadTime = parseNum(loadRaw);
    if (!(Number.isFinite(loadTime) && loadTime >= 0)) bad("loadTime", "m3.err.loadTime");
  }
  const loadTorque = parseNum($("loadTorque").value);
  const [tLo, tHi] = SIM_LIMITS.loadTorque;
  if (!(loadTorque >= tLo && loadTorque <= tHi)) bad("loadTorque", "m3.err.loadTorque", tLo, tHi);
  return { ...base, duration, stepTime, refFrom, refTo, loadTime, loadTorque };
}

function f2SettingsAndFreqs() {
  const base = sharedPlantSettings();
  const check = (id, key, [lo, hi]) => {
    const v = parseNum($(id).value);
    if (!(v >= lo && v <= hi)) bad(id, key, lo, hi);
    return v;
  };
  const omega0 = check("f2-omega0", "m3.err.omega0", F2_LIMITS.omega0);
  const amp = check("f2-amp", "m3.err.amp", F2_LIMITS.amp);
  const periods = parseNum($("f2-periods").value);
  if (!(Number.isInteger(periods) && periods >= F2_LIMITS.periods[0] && periods <= F2_LIMITS.periods[1])) {
    bad("f2-periods", "m3.err.periods", F2_LIMITS.periods[0], F2_LIMITS.periods[1]);
  }
  const wait = check("f2-wait", "m3.err.wait", F2_LIMITS.wait);
  const kp = check("f2-kp", "m3.err.kp", F2_LIMITS.kp);
  const ki = check("f2-ki", "m3.err.ki", F2_LIMITS.ki);
  const win = $("f2-window").value === "rect" ? "rect" : "hann";
  const tokens = $("f2-freqs").value.split(/[\s,;]+/).filter(Boolean);
  if (tokens.length < 1 || tokens.length > MAX_POINTS) bad("f2-freqs", "m3.err.freqs", MAX_POINTS, base.fs / 2);
  const freqs = [];
  const T = 1 / base.fs;
  const skip = Math.max(Math.ceil(wait / T), 10 * base.estimatorN * base.estimatorN);
  for (const tok of tokens) {
    const parts = tok.split("@");
    if (parts.length > 2) bad("f2-freqs", "m3.err.freqs", MAX_POINTS, base.fs / 2);
    const f = parseNum(parts[0]);
    if (!(Number.isFinite(f) && f > 0 && f < base.fs / 2)) bad("f2-freqs", "m3.err.freqs", MAX_POINTS, base.fs / 2);
    let sn;
    try {
      sn = snap(f, T, periods, win);
    } catch (e) {
      bad("f2-freqs", "m3.err.f2Samples", fix(f, 3), F2_LIMITS.samples);
    }
    if (skip + sn.N > F2_LIMITS.samples) bad("f2-freqs", "m3.err.f2Samples", fix(f, 3), F2_LIMITS.samples);
    if (parts.length === 2) {
      const a = parseNum(parts[1]);
      if (!(Number.isFinite(a) && a >= F2_LIMITS.amp[0] && a <= F2_LIMITS.amp[1])) bad("f2-freqs", "m3.err.amp", F2_LIMITS.amp[0], F2_LIMITS.amp[1]);
      freqs.push({ f, amp: a });
    } else {
      freqs.push(f);
    }
  }
  return { settings: { ...base, omega0, amp, periods, wait, window: win, kp, ki }, freqs };
}

// ---- dynamic knobs from Lua ----

function currentKnobsObj() {
  const out = {};
  for (const k of knobList) {
    if (knobValues.has(k.name)) out[k.name] = knobValues.get(k.name);
  }
  return out;
}

function renderKnobs(declaredText, { preferUsed = true } = {}) {
  const next = parseDeclared(declaredText);
  knobList = next;
  const keep = new Map();
  for (const k of next) keep.set(k.name, knobClamp(k, !preferUsed && knobValues.has(k.name) ? knobValues.get(k.name) : k.value));
  knobValues = keep;
  const box = $("knobs-box"), list = $("knobs-list");
  if (!next.length) { box.hidden = true; list.replaceChildren(); return; }
  box.hidden = false;
  list.replaceChildren(...next.map((k, idx) => {
    const val = knobValues.get(k.name);
    const rangeId = "knob-range-" + idx, inputId = "knob-val-" + idx;
    const range = el("input", {
      type: "range", id: rangeId, min: "0", max: "1000", step: "1",
      value: String(Math.round(fractionOf(k, val) * 1000)),
      "aria-label": k.name + (k.unit ? ` (${k.unit})` : ""),
    });
    const numInput = el("input", {
      type: "text", id: inputId, inputmode: "decimal", spellcheck: "false", autocomplete: "off",
      value: String(roundValue(k, val)),
      "aria-label": `${k.name} ${t("value")}`,
    });
    range.addEventListener("input", () => {
      const v = roundValue(k, knobValueAt(k, Number(range.value) / 1000));
      knobValues.set(k.name, v);
      numInput.value = String(v);
      markSimEdited();
    });
    numInput.addEventListener("change", () => {
      const parsed = parseNum(numInput.value);
      const v = Number.isFinite(parsed) ? knobClamp(k, parsed) : knobValues.get(k.name);
      knobValues.set(k.name, v);
      numInput.value = String(v);
      range.value = String(Math.round(fractionOf(k, v) * 1000));
      markSimEdited();
    });
    const labelText = k.unit ? `${k.name} (${k.unit})` : k.name;
    return el("div", { class: "m3-knob" },
      el("div", { class: "m3-knob-top" }, el("label", { for: inputId, text: labelText }), numInput),
      range,
    );
  }));
}

function markSimEdited() {
  simRev++;
  if (lastSim) lastSim.current = false;
  if (!busySim) setStatus("sim", "edited", t("m3.state.edited"));
  clearVerdict();
}

function markF2Edited() {
  f2Rev++;
  if (lastF2) lastF2.current = false;
  if (!busyF2) setStatus("f2", lastF2 ? "edited" : "idle", t(lastF2 ? "m3.state.edited" : "m3.f2.idle"));
  clearVerdict();
  if (bodePlot) bodePlot.render();
}

function clearSimResult() {
  simRev++;
  lastSim = null;
  simTime = []; simOutTrue = []; simOutEst = []; simRef = []; simOmega = []; simA1 = []; simProbe = []; simU = []; simUa = [];
  simCharts = null;
  simChartKey = "";
  replay(null);
  $("sim-charts").replaceChildren();
  $("sim-metrics").replaceChildren();
  $("sim-results").hidden = true;
  $("mode-tag").hidden = true;
  showError("sim-error", SIM_FIELDS, null);
  setStatus("sim", "idle", t("m3.state.idle"));
  updateSummary();
}

function clearF2Result() {
  f2Rev++;
  lastF2 = null;
  $("f2-table").replaceChildren();
  $("f2-readout").textContent = t("m3.f2.readout.hint");
  showError("f2-error", F2_FIELDS, null);
  setStatus("f2", "idle", t("m3.f2.idle"));
  if (bodePlot) bodePlot.render();
  updateSummary();
}

// ---- section 1: simulator charts and metrics ----

const simX = { min: 0, max: 1, step: 0.1, trigger: null, label: v => fmt(trimZeros(v.toFixed(3))) + " s", cursor: v => fmt(v.toFixed(4)) + " s" };
let simTime = [], simOutTrue = [], simOutEst = [], simRef = [], simOmega = [], simA1 = [], simProbe = [], simU = [], simUa = [];

function buildSimCharts(mode, probeName, hasProbe) {
  const key = `${mode}|${probeName}|${hasProbe ? 1 : 0}`;
  if (simCharts && simChartKey === key) return;
  simChartKey = key;
  const series = (label, color, getArr, read, held, style) => ({
    label, color, style,
    data: (x0, x1, width) => (simTime.length ? bucketsOf(simTime, getArr(), simTime.length, x0, x1, width) : { buckets: [], min: 0, max: 0 }),
    at: v => (simTime.length ? valueAt(simTime, getArr(), v, simTime.length, held) : NaN),
    read,
  });
  const isVel = mode === "velocity";
  const unit = isVel ? "rad/s" : "rad";
  const fmtMain = v => fix(v, 3) + " " + unit;
  const fmtVel = v => fix(v, 3) + " rad/s";
  const specs = [{
    height: 250,
    aria: t(isVel ? "m3.chart.vel" : "m3.chart.pos"),
    unit,
    mode: "detail",
    series: [
      series(t(isVel ? "m3.series.omega" : "m3.series.theta"), "--vout", () => simOutTrue, fmtMain, false),
      series(t(isVel ? "m3.series.a1" : "m3.series.a0"), "--il", () => simOutEst, fmtMain, true),
      series(t("m3.series.ref"), "--vref", () => simRef, fmtMain, true, { dash: [5, 4] }),
    ],
  }];
  if (!isVel && (mode === "cascade" || hasProbe)) {
    const velSeries = [
      series(t("m3.series.omega"), "--plant", () => simOmega, fmtVel, false),
      series(t("m3.series.a1"), "--vds", () => simA1, fmtVel, true),
    ];
    if (hasProbe) velSeries.push(series(probeName || t("m3.series.probe"), "--margin", () => simProbe, fmtVel, true, { dash: [5, 4] }));
    specs.push({ height: 190, aria: t("m3.chart.probe"), unit: "rad/s", mode: "detail", series: velSeries });
  }
  specs.push({
    height: 190,
    aria: t("m3.chart.u"),
    unit: "",
    mode: "detail",
    series: [
      series(t("m3.series.ua"), "--hg", () => simUa, v => fix(v, 4), true),
      series(t("m3.series.u"), "--running", () => simU, v => fix(v, 4), true, { dash: [4, 4] }),
    ],
  });
  $("sim-charts").replaceChildren();
  simCharts = scopeCharts($("sim-charts"), { x: simX, lang: LANG, charts: specs });
}

function renderSimResult(reply, unpacked) {
  const mode = reply.mode;
  const isVel = mode === "velocity";
  const hasProbe = unpacked.probe.some(Number.isFinite);
  simTime = Array.from(unpacked.t);
  simOutTrue = Array.from(isVel ? unpacked.omega : unpacked.theta);
  simOutEst = Array.from(isVel ? unpacked.a1 : unpacked.a0);
  simRef = Array.from(unpacked.ref);
  simOmega = Array.from(unpacked.omega);
  simA1 = Array.from(unpacked.a1);
  simProbe = Array.from(unpacked.probe);
  simU = Array.from(unpacked.u);
  simUa = Array.from(unpacked.ua);

  const end = reply.n * reply.T;
  simX.min = 0;
  simX.max = end + 0.03 * end;
  simX.step = niceStep(end, window.matchMedia("(max-width: 640px)").matches ? 4 : 8);
  simX.trigger = reply.kStep !== null && reply.kStep < reply.n ? reply.kStep * reply.T : null;

  buildSimCharts(mode, reply.probeName, hasProbe);
  $("sim-results").hidden = false;
  simCharts.render();
  replay(unpacked);

  const tag = $("mode-tag");
  tag.textContent = t("m3.mode." + mode);
  tag.hidden = false;

  const unit = isVel ? "rad/s" : "rad";
  const m = reply.metrics;
  const rows = [
    ["m3.m.mode", t("m3.mode." + mode)],
  ];
  if (reply.diverged) {
    rows.push(["m3.m.final", t("m3.m.diverged")]);
  } else if (m) {
    rows.push(
      ["m3.m.final", fix(m.final, 3) + " " + unit],
      ["m3.m.error", fix(m.error, 4) + " " + unit],
      ["m3.m.overshoot", m.overshoot === null ? "—" : fix(m.overshoot, 2) + " %"],
      ["m3.m.settling", m.settled && m.settling !== null ? fix(m.settling, 4) + " s" : t("m3.m.notsettled")],
      ["m3.m.peaku", fix(m.peakU, 4)],
    );
  } else {
    rows.push(["m3.m.final", t("m3.m.nostep")]);
  }
  rows.push(
    ["m3.m.sat", `${fmt(reply.saturatedSamples)} / ${fmt(reply.n)}`],
    ["m3.m.stuck", `${fmt(reply.stuckSamples)} / ${fmt(reply.n)}`],
    ["m3.m.state", reply.diverged ? t("m3.m.diverged") : `ω = ${fix(reply.finalOmega, 3)} rad/s, θ = ${fix(reply.finalTheta, 3)} rad`],
  );
  $("sim-metrics").replaceChildren(...rows.flatMap(([k, v]) => [el("dt", { text: t(k) }), el("dd", { text: v })]));
}

async function runSimulation({ silent = false, knobs = null } = {}) {
  if (busySim) return false;
  let settings;
  const code = $("code").value;
  try {
    if (code.length > M3D.MAX_CODE) bad("code", "m3.err.code", M3D.MAX_CODE);
    settings = simSettings();
    showError("sim-error", SIM_FIELDS, null);
  } catch (err) {
    showError("sim-error", SIM_FIELDS, err);
    setStatus("sim", "error", t("m3.state.error"));
    return false;
  }

  const rev = simRev;
  busySim = true;
  $("run").setAttribute("aria-disabled", "true");
  $("run").textContent = engine.prepared ? t("m3.running") : t("m3.loading");
  setStatus("sim", engine.prepared ? "running" : "loading", engine.prepared ? t("m3.state.running") : t("m3.state.loading"));
  const t0 = performance.now();

  try {
    await ensureWorker();
    $("run").textContent = t("m3.running");
    setStatus("sim", "running", t("m3.state.running"));
    const sentKnobs = knobs !== null && knobs !== undefined ? knobs : currentKnobsObj();
    const reply = await engine.send({
      op: "simulate",
      sim: "/control-lab/m3-sim.js",
      map: importMap(),
      src: code,
      settings,
      knobs: M3D.knobsForHost(sentKnobs),
    }, SIM_MS);

    if (!reply.ok) {
      if (reply.timeout) {
        engine.kill(); engine = newEngine();
        showError("sim-error", SIM_FIELDS, new Error(t("m3.err.timeout", SIM_MS / 1000)));
        setStatus("sim", "timeout", t("m3.state.timeout"));
      } else if (reply.lua !== undefined) {
        $("mode-tag").hidden = true;
        showError("sim-error", SIM_FIELDS, new Error(t("m3.err.lua", reply.lua)));
        setStatus("sim", "error", t("m3.state.error"));
      } else {
        engine.kill();
        showError("sim-error", SIM_FIELDS, new Error(t("m3.err.worker", reply.fatal || "")));
        setStatus("sim", "error", t("m3.state.error"));
      }
      return false;
    }

    const isCurrent = rev === simRev;
    const declared = parseDeclared(reply.knobs);
    const usedKnobs = Object.fromEntries(declared.map(k => [k.name, knobClamp(k, k.value)]));
    renderKnobs(reply.knobs, { preferUsed: isCurrent });
    const unpacked = unpack(reply.samples, reply.n);
    lastSim = { code, knobs: usedKnobs, settings, reply, unpacked, current: isCurrent };
    renderSimResult(reply, unpacked);
    const dt = ((performance.now() - t0) / 1000).toFixed(2);
    if (isCurrent) setStatus("sim", "ready", t("m3.state.ready", fmt(dt)));
    else setStatus("sim", "edited", t("m3.state.edited"));
    updateSummary();
    if (!silent) clearVerdict();
    return true;
  } catch (err) {
    showError("sim-error", SIM_FIELDS, new Error(t("m3.err.worker", err.message || String(err))));
    setStatus("sim", "error", t("m3.state.error"));
    return false;
  } finally {
    busySim = false;
    $("run").removeAttribute("aria-disabled");
    $("run").textContent = t("m3.run");
  }
}

// ---- section 2: closed-loop F2 Bode & table ----

function normPhase(deg) {
  if (!Number.isFinite(deg)) return NaN;
  let d = deg;
  while (d > 90) d -= 360;
  while (d < -270) d += 360;
  return d;
}

function breakPhase(freqs, degs) {
  const xs = [], ys = [];
  for (let i = 0; i < freqs.length; i++) {
    const cur = degs[i];
    if (i > 0 && Number.isFinite(degs[i - 1]) && Number.isFinite(cur) && Math.abs(cur - degs[i - 1]) > 180) {
      xs.push(freqs[i]);
      ys.push(NaN);
    }
    xs.push(freqs[i]);
    ys.push(cur);
  }
  return { xs, ys };
}

function modelCurve(fs, estimatorN, fMin, fMax) {
  const count = 160;
  const freqs = [], dbA1 = [], degA1 = [], dbW = [], degW = [];
  for (let i = 0; i < count; i++) {
    const f = fMin * (fMax / fMin) ** (i / (count - 1));
    const hA1 = sampledResponse(f, { fs, channel: "a1", estimatorN });
    const hW = sampledResponse(f, { fs, channel: "omega" });
    freqs.push(f);
    dbA1.push(Number.isFinite(dbOf(hA1)) ? dbOf(hA1) : NaN);
    degA1.push(normPhase(degOf(hA1)));
    dbW.push(Number.isFinite(dbOf(hW)) ? dbOf(hW) : NaN);
    degW.push(normPhase(degOf(hW)));
  }
  return { freqs, dbA1, degA1, dbW, degW };
}

function drawF2Bode(g, w, h, pointer) {
  let fs = 200, estimatorN = 1;
  try {
    const base = sharedPlantSettings();
    fs = base.fs; estimatorN = base.estimatorN;
  } catch (e) {
    if (lastF2) { fs = lastF2.settings.fs; estimatorN = lastF2.settings.estimatorN; }
  }
  const pts = lastF2 && lastF2.current ? lastF2.points : [];
  let fMin = 0.2, fMax = Math.min(fs * 0.48, fs / 2 - 0.1);
  const ptFreqs = pts.map(p => p.f).filter(f => Number.isFinite(f) && f > 0);
  if (ptFreqs.length) {
    const lo = Math.min(...ptFreqs), hi = Math.max(...ptFreqs);
    if (lo < fMin) fMin = lo * 0.9;
    if (hi > fMax) fMax = Math.min(fs / 2, Math.max(hi, hi * 1.02));
  }
  const curve = modelCurve(fs, estimatorN, fMin, fMax);
  const phW = breakPhase(curve.freqs, curve.degW);
  const phA1 = breakPhase(curve.freqs, curve.degA1);
  const left = 48, right = 14, top = 22, gap = 34, bottom = 22, width = w - left - right;
  const magH = (h - top - gap - bottom) * 0.55, phH = h - top - gap - bottom - magH;
  const x = {
    min: fMin,
    max: fMax,
    log: true,
    format: f => (f >= 1e3 ? fmt(f / 1e3) + " kHz" : fmt(trimZeros(f.toFixed(f < 1 ? 1 : 0))) + " Hz"),
  };
  const every = (lo, hi, step) => Array.from({ length: Math.floor((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
  const allDb = [...curve.dbA1, ...curve.dbW, ...pts.map(p => p.db)].filter(Number.isFinite);
  const dbLo = Math.max(-40, Math.floor((Math.min(...allDb, 0) - 5) / 10) * 10);
  const dbHi = Math.min(50, Math.ceil((Math.max(...allDb, 30) + 5) / 10) * 10);
  const phLo = -270, phHi = 90;

  const mag = panel(g, { left, top, width, height: magH }, x,
    { min: dbLo, max: dbHi, ticks: every(dbLo, dbHi, dbHi - dbLo > 60 ? 20 : 10), format: v => fmt(v) + " dB", label: t("m3.f2.bode.mag") }, { xLabels: false });
  const ph = panel(g, { left, top: top + magH + gap, width, height: phH }, x,
    { min: phLo, max: phHi, ticks: every(phLo, phHi, 90), format: v => fmt(v) + "°", label: t("m3.f2.bode.phase") });

  hline(g, mag, 0);
  hline(g, ph, -180);

  line(g, mag, curve.freqs, curve.dbW, { color: "--running", width: 1.4, dash: [4, 4] });
  line(g, ph, phW.xs, phW.ys, { color: "--running", width: 1.4, dash: [4, 4] });
  line(g, mag, curve.freqs, curve.dbA1, { color: "--plant", width: 2 });
  line(g, ph, phA1.xs, phA1.ys, { color: "--plant", width: 2 });

  const xOf = f => left + Math.log(f / x.min) / Math.log(x.max / x.min) * width;
  const yMag = v => top + (dbHi - v) / (dbHi - dbLo) * magH;
  const yPh = v => top + magH + gap + (phHi - v) / (phHi - phLo) * phH;

  for (const p of pts) {
    if (!Number.isFinite(p.db) || !Number.isFinite(p.deg)) continue;
    const px = xOf(p.f);
    if (px < left || px > left + width) continue;
    const pDeg = normPhase(p.deg);
    for (const [py, yMin, yMax] of [[yMag(p.db), top, top + magH], [yPh(pDeg), top + magH + gap, top + magH + gap + phH]]) {
      if (py < yMin - 2 || py > yMax + 2) continue;
      g.beginPath();
      g.arc(px, py, 4.2, 0, Math.PI * 2);
      if (p.accepted) {
        g.fillStyle = css("--loop");
        g.fill();
      } else {
        g.strokeStyle = css("--bad");
        g.lineWidth = 2;
        g.stroke();
      }
    }
  }

  if (pointer && pointer.x >= left && pointer.x <= left + width) {
    const frac = (pointer.x - left) / width;
    const fHover = x.min * (x.max / x.min) ** frac;
    vline(g, mag, fHover, "--cursor", []);
    vline(g, ph, fHover, "--cursor", []);
    const hMod = sampledResponse(fHover, { fs, channel: "a1", estimatorN });
    let text = `${hz(fHover)} · ${t("m3.f2.legend.model")}: ${fix(dbOf(hMod), 1)} dB, ${fix(normPhase(degOf(hMod)), 1)}°`;
    let nearest = null, bestDist = 0.08;
    for (const p of pts) {
      const dist = Math.abs(Math.log(p.f / fHover) / Math.log(x.max / x.min));
      if (dist < bestDist) { bestDist = dist; nearest = p; }
    }
    if (nearest) {
      const st = nearest.accepted ? t("m3.f2.accepted") : t("m3.f2.refused", t("m3.reason." + nearest.reason));
      text += ` · ${hz(nearest.f)}: ${fix(nearest.db, 2)} dB, ${fix(normPhase(nearest.deg), 1)}° (${st})`;
    }
    $("f2-readout").textContent = text;
  }
}

function renderF2Table() {
  const box = $("f2-table");
  if (!lastF2 || !lastF2.points.length) { box.replaceChildren(); return; }
  const heads = ["f", "amp", "db", "modelDb", "deg", "modelDeg", "status"].map(k => t("m3.f2.col." + k));
  const cell = (label, text, attrs = {}) => el("td", { role: "cell", "data-label": label, text, ...attrs });
  const rows = lastF2.points.map(p => {
    const stText = p.accepted ? t("m3.f2.accepted") : t("m3.f2.refused", t("m3.reason." + p.reason));
    return el("tr", { role: "row", class: p.accepted ? "accepted" : "refused" },
      el("th", { scope: "row", role: "rowheader", text: hz(p.f) }),
      cell(heads[1], fix(p.amp, 2) + " rad/s"),
      cell(heads[2], p.db === null ? "—" : fix(p.db, 2) + " dB"),
      cell(heads[3], p.model?.db === undefined || p.model?.db === null ? "—" : fix(p.model.db, 2) + " dB"),
      cell(heads[4], p.deg === null ? "—" : fix(p.deg, 1) + "°"),
      cell(heads[5], p.model?.deg === undefined || p.model?.deg === null ? "—" : fix(p.model.deg, 1) + "°"),
      cell(heads[6], stText, { class: "m3-st" }),
    );
  });
  const okCount = lastF2.points.filter(p => p.accepted).length;
  box.replaceChildren(el("table", { class: "m3-table", role: "table" },
    el("caption", { text: t("m3.f2.table.caption", okCount, lastF2.points.length, fmt(lastF2.settings.omega0), hz(lastF2.settings.fs)) }),
    el("thead", { role: "rowgroup" }, el("tr", { role: "row" }, ...heads.map(h => el("th", { scope: "col", role: "columnheader", text: h })))),
    el("tbody", { role: "rowgroup" }, ...rows),
  ));
}

async function runMeasure({ silent = false } = {}) {
  if (busyF2) return false;
  let parsed;
  try {
    parsed = f2SettingsAndFreqs();
    showError("f2-error", [...SIM_FIELDS, ...F2_FIELDS], null);
  } catch (err) {
    showError("f2-error", [...SIM_FIELDS, ...F2_FIELDS], err);
    setStatus("f2", "error", t("m3.state.error"));
    return false;
  }

  const rev = f2Rev;
  busyF2 = true;
  $("measure").setAttribute("aria-disabled", "true");
  $("measure").textContent = t("m3.f2.running");
  setStatus("f2", "running", t("m3.f2.running"));

  try {
    await ensureWorker();
    const reply = await engine.send({
      op: "measure",
      measure: "/control-lab/m3-measure.js",
      map: importMap(),
      freqs: parsed.freqs,
      settings: parsed.settings,
      half: true,
    }, MEASURE_MS);

    if (!reply.ok) {
      if (reply.timeout) {
        engine.kill(); engine = newEngine();
        showError("f2-error", F2_FIELDS, new Error(t("m3.err.timeout", MEASURE_MS / 1000)));
        setStatus("f2", "timeout", t("m3.state.timeout"));
      } else {
        showError("f2-error", F2_FIELDS, new Error(t("m3.err.model", reply.fatal || reply.lua || "worker")));
        setStatus("f2", "error", t("m3.state.error"));
      }
      return false;
    }

    const isCurrent = rev === f2Rev;
    lastF2 = { settings: parsed.settings, freqs: parsed.freqs, points: reply.points, current: isCurrent };
    renderF2Table();
    bodePlot.label(t("m3.f2.bode.aria", hz(parsed.settings.fs), fmt(parsed.settings.omega0)));
    bodePlot.render();
    const okCount = reply.points.filter(p => p.accepted).length;
    if (isCurrent) setStatus("f2", "ready", t("m3.f2.ready", okCount, reply.points.length));
    else setStatus("f2", "edited", t("m3.state.edited"));
    updateSummary();
    if (!silent) clearVerdict();
    return true;
  } catch (err) {
    showError("f2-error", F2_FIELDS, new Error(t("m3.err.model", err.message || String(err))));
    setStatus("f2", "error", t("m3.state.error"));
    return false;
  } finally {
    busyF2 = false;
    $("measure").removeAttribute("aria-disabled");
    $("measure").textContent = t("m3.f2.run");
  }
}

// ---- section 3: delivery file (save / open + verify / print) ----

function countNotes() { $("notes-count").textContent = t("m3.notes.count", $("notes").value.length, M3D.MAX_NOTES); }

function clearVerdict() {
  $("verdict").replaceChildren();
  $("verdict").className = "verdict";
}

function say(kind, text, list = []) {
  const box = $("verdict");
  box.className = "verdict " + kind;
  box.replaceChildren(el("p", { text }), ...(list.length ? [el("ul", {}, ...list.map(item => el("li", { text: item })))] : []));
}

async function saveFile() {
  const simPart = lastSim && lastSim.current ? {
    code: lastSim.code,
    knobs: lastSim.knobs,
    settings: lastSim.settings,
    result: lastSim.reply,
  } : null;
  const f2Part = lastF2 && lastF2.current ? {
    settings: lastF2.settings,
    points: lastF2.points,
  } : null;
  if (!simPart && !f2Part) {
    say("bad", t(lastSim || lastF2 ? "m3.save.stale" : "m3.save.nothing"));
    return;
  }
  const out = await M3D.build({ caseId: 0, notes: $("notes").value, simulation: simPart, analyzer: f2Part });
  if (!out.ok) { say("bad", t("m3.save.failed", out.error)); return; }
  download(out.fileName, "application/json", out.text);
  say("ok", t("m3.save.done", out.fileName));
}

function applySharedPlant(s) {
  const changed =
    $("fs").value !== String(s.fs) ||
    $("estimatorN").value !== String(s.estimatorN) ||
    $("delay").value !== String(s.delay) ||
    $("seed").value !== String(s.seed) ||
    SWITCHES.some(k => $("sw-" + k).checked !== s[k]);
  $("fs").value = String(s.fs);
  $("estimatorN").value = String(s.estimatorN);
  $("delay").value = String(s.delay);
  $("seed").value = String(s.seed);
  for (const k of SWITCHES) $("sw-" + k).checked = s[k];
  if (changed) {
    markSimEdited();
    markF2Edited();
  }
  return changed;
}

function applySimSettings(s) {
  applySharedPlant(s);
  $("duration").value = String(s.duration);
  $("stepTime").value = s.stepTime === null ? "" : String(s.stepTime);
  $("refFrom").value = String(s.refFrom);
  $("refTo").value = String(s.refTo);
  $("loadTime").value = s.loadTime === null ? "" : String(s.loadTime);
  $("loadTorque").value = String(s.loadTorque);
}

function applyF2Settings(s, points) {
  applySharedPlant(s);
  $("f2-omega0").value = String(s.omega0);
  $("f2-amp").value = String(s.amp);
  $("f2-window").value = s.window;
  $("f2-periods").value = String(s.periods);
  $("f2-wait").value = String(s.wait);
  $("f2-kp").value = String(s.kp);
  $("f2-ki").value = String(s.ki);
  if (Array.isArray(points) && points.length) {
    $("f2-freqs").value = points.map(p => (p.amp === s.amp ? String(p.f) : `${p.f}@${p.amp}`)).join(", ");
  }
}

async function openFile() {
  if (busyVerify) return;
  const file = $("file").files[0];
  $("file").value = "";
  if (!file) return;
  const read = await readText(file);
  if (read.why) { say("bad", t("m3.why." + (read.why === "big" ? "big" : "json"))); return; }
  const parsed = M3D.parse(read.text);
  if (!parsed.ok) {
    say("bad", parsed.why === "wrong-module" ? t("m3.why.wrong-module", parsed.module || "M1/M2/M4") : t("m3.why." + parsed.why));
    return;
  }

  busyVerify = true;
  say("ok", t("m3.open.checking", file.name));
  try {
    await ensureWorker();
    const reply = await engine.send({
      op: "verify",
      delivery: "/control-lab/m3-delivery.js",
      map: importMap(),
      text: read.text,
    }, VERIFY_MS);

    if (!reply.ok) {
      if (reply.timeout) { engine.kill(); engine = newEngine(); say("bad", t("m3.verify.failed", t("m3.err.timeout", VERIFY_MS / 1000))); }
      else say("bad", t("m3.verify.failed", reply.fatal || reply.lua || "worker"));
      return;
    }

    const checked = reply.verdict;
    if (!checked || !checked.ok) {
      if (checked && checked.why === "wrong-module") say("bad", t("m3.why.wrong-module", checked.module || "M1/M2/M4"));
      else say("bad", t("m3.verify.failed", checked?.error || "verify"));
      return;
    }

    const data = parsed.data;
    const notes = $("notes").value;
    if (notes.trim() && notes !== data.notes && !window.confirm(t("m3.open.replace"))) {
      clearVerdict();
      return;
    }

    // Only apply to the page once checked.ok is true
    $("notes").value = data.notes;
    countNotes();
    clearSimResult();
    clearF2Result();
    let simOk = true, f2Ok = true;
    if (data.simulation) {
      $("code").value = data.simulation.code;
      knobList = [];
      knobValues = new Map(Object.entries(data.simulation.knobs));
      applySimSettings(data.simulation.settings);
      simOk = await runSimulation({ silent: true, knobs: data.simulation.knobs });
    }
    if (data.analyzer) {
      applyF2Settings(data.analyzer.settings, data.analyzer.points);
      f2Ok = await runMeasure({ silent: true });
    }

    if (!simOk || !f2Ok) {
      const reasons = [];
      if (!simOk) reasons.push($("sim-error").textContent || t("m3.state.error"));
      if (!f2Ok) reasons.push($("f2-error").textContent || t("m3.state.error"));
      say("bad", t("m3.verify.reproFailed", file.name), reasons);
      return;
    }

    const list = [...(checked.diffs || []), ...(checked.warnings || [])];
    if (checked.matches) say("ok", t("m3.verify.match", file.name), checked.warnings || []);
    else say("bad", t("m3.verify.differ", file.name), list);
  } catch (err) {
    say("bad", t("m3.verify.failed", err.message || String(err)));
  } finally {
    busyVerify = false;
  }
}

function fillSheet() {
  const parts = [];
  if (lastSim && lastSim.current) {
    parts.push(el("h2", { text: t("m3.sheet.sim") }));
    parts.push(el("dl", { class: "m3-dl" },
      ...Object.entries(lastSim.settings).flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v === null ? "—" : String(v) })])));
    parts.push(el("h2", { text: t("m3.sheet.code") }), el("pre", { text: lastSim.code }));
  }
  if (lastF2 && lastF2.current) {
    parts.push(el("h2", { text: t("m3.sheet.f2") }));
    parts.push(el("dl", { class: "m3-dl" },
      ...Object.entries(lastF2.settings).flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: String(v) })])));
  }
  parts.push(el("h2", { text: t("m3.notes") }), el("pre", { text: $("notes").value || "—" }));
  $("sheet").replaceChildren(...parts);
}

// ---- examples & init ----

function loadExample(id, { run = false } = {}) {
  const ex = EXAMPLES[id] || EXAMPLES[DEFAULT_EXAMPLE];
  $("example").value = id in EXAMPLES ? id : DEFAULT_EXAMPLE;
  $("code").value = ex.code;
  knobList = [];
  knobValues = new Map();
  applySimSettings(ex.settings);
  markSimEdited();
  if (run) runSimulation({ silent: true });
}

function main() {
  for (const [id, ex] of Object.entries(EXAMPLES)) {
    $("example").append(el("option", { value: id, text: tr(ex.title) }));
  }
  $("f2-omega0").value = String(F2_DEFAULTS.omega0);
  $("f2-amp").value = String(F2_DEFAULTS.amp);
  $("f2-window").value = F2_DEFAULTS.window;
  $("f2-periods").value = String(F2_DEFAULTS.periods);
  $("f2-wait").value = String(F2_DEFAULTS.wait);
  $("f2-kp").value = String(F2_DEFAULTS.kp);
  $("f2-ki").value = String(F2_DEFAULTS.ki);

  bodePlot = canvasPlot($("f2-bode"), { height: 400, hover: true, draw: drawF2Bode });

  $("example").addEventListener("change", () => loadExample($("example").value, { run: true }));
  $("restore").addEventListener("click", () => loadExample($("example").value, { run: true }));

  $("code").addEventListener("input", markSimEdited);
  $("code").addEventListener("keydown", e => {
    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      const ta = e.target, start = ta.selectionStart, end = ta.selectionEnd;
      ta.value = ta.value.slice(0, start) + "  " + ta.value.slice(end);
      ta.selectionStart = ta.selectionEnd = start + 2;
      markSimEdited();
    } else if (e.key === "Escape") {
      e.target.blur();
    } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      runSimulation();
    }
  });

  for (const id of ["fs", "estimatorN", "duration", "stepTime", "refFrom", "refTo", "loadTime", "loadTorque", "seed"]) {
    $(id).addEventListener("input", () => { markSimEdited(); if (["fs", "estimatorN", "seed"].includes(id)) markF2Edited(); });
  }
  $("delay").addEventListener("change", () => { markSimEdited(); markF2Edited(); });
  for (const k of SWITCHES) {
    $("sw-" + k).addEventListener("change", () => { markSimEdited(); markF2Edited(); });
  }
  for (const id of ["f2-omega0", "f2-amp", "f2-periods", "f2-wait", "f2-kp", "f2-ki", "f2-freqs"]) {
    $(id).addEventListener("input", markF2Edited);
  }
  $("f2-window").addEventListener("change", markF2Edited);

  $("run").addEventListener("click", () => runSimulation());
  $("measure").addEventListener("click", () => runMeasure());
  $("notes").addEventListener("input", countNotes);
  $("save").addEventListener("click", saveFile);
  $("open").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", openFile);
  $("print").addEventListener("click", () => window.print());
  window.addEventListener("beforeprint", fillSheet);

  countNotes();
  loadExample(DEFAULT_EXAMPLE, { run: true });
  bodePlot.render();
}
main();
