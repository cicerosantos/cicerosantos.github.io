// The page of M4, "direct design in z", /control-lab/direct-z/: an interface over m4-core.js (design, Lua),
// m4-sim.js (response between samples) and m4-delivery.js (compute, save, open and verify). It computes nothing
// of its own. A run takes some tens of milliseconds, so there is no worker.
//
// Notes of the delivery file: the prediction and the conclusion go into the one "notes" text, in two sections
// marked by language-independent lines (see encodeNotes); a free text reads back as the conclusion.
import { t, num } from "/assets/pcl/i18n.js";
import { el, canvasPlot, panel, line, vline, legend, FONT } from "/assets/notes/widgets/common.js";
import { css, detailRange, trimZeros, sizeCanvas } from "/assets/pcl/plot.js";
import { download, readText } from "/assets/lua/lab-files.js";
import {
  BUCK_FS, BUCK_DELAY, MOTOR_DEFAULT_FS, defaultSettingsFor, polePlaces, polesFromSecondOrder, conjugateError, generateLua,
} from "./m4-core.js";
import { MIN_SAMPLES_AFTER_STEP, defaultSimSettings } from "./m4-sim.js";
import * as M4D from "./m4-delivery.js";

const $ = id => document.getElementById(id);
const PAGE = 40;

const fmt = v => num(String(v));
const ok = v => v !== null && v !== undefined && Number.isFinite(v);
const sig = (v, d = 5) => (!ok(v) ? "—" : fmt(Math.abs(v) >= 1e6 || (v !== 0 && Math.abs(v) < 1e-4) ? v.toExponential(d - 1) : trimZeros(v.toPrecision(d))));
const parseNum = text => (text.trim() === "" ? NaN : Number(text.trim().replace(",", ".").replace("−", "-")));
// A radius that sig() would round to "1" keeps every digit.
const radius = (r, d) => (ok(r) && r !== 1 && Math.abs(r - 1) < 5e-5 ? fmt(String(r)) : sig(r, d));
// A list of numbers: separated by semicolons or spaces; in English a comma separates too, in Portuguese it is the decimal mark.
const parseList = text => text.replace(/,\s+/g, " ").split(document.documentElement.lang.startsWith("pt") ? /[;\s]+/ : /[;,\s]+/).filter(Boolean).map(parseNum);

// ---- notes: two sections in one text ----

const HEAD = "[[m4:prediction]]\n";
const SEP = "\n[[m4:conclusion]]\n";
const escapeMarks = s => s.replace(/^(\\*\[\[m4:(?:prediction|conclusion)\]\])$/gm, "\\$1");
const unescapeMarks = s => s.replace(/^\\(\\*\[\[m4:(?:prediction|conclusion)\]\])$/gm, "$1");
function encodeNotes(prediction, conclusion) {
  if (!prediction && !conclusion.startsWith(HEAD)) return conclusion;
  return HEAD + escapeMarks(prediction) + SEP + escapeMarks(conclusion);
}
function decodeNotes(notes) {
  const at = notes.startsWith(HEAD) ? notes.indexOf(SEP, HEAD.length) : -1;
  if (at < 0) return { prediction: "", conclusion: notes };
  return { prediction: unescapeMarks(notes.slice(HEAD.length, at)), conclusion: unescapeMarks(notes.slice(at + SEP.length)) };
}

// ---- the backend's English texts, in the page's language ----

const TEXTS = [
  [/^the spectral radius rho = (\S+) is within the numerical margin (\S+) of 1/, "m4.wn.marginal"],
  [/^closed loop is unstable \(rho = (\S+)\)/, "m4.wn.unstable"],
  [/^closed-loop asymptotic stability is not certified \(rho = ([^,]+), within the numerical margin (\S+) of 1/, "m4.wn.notCertified"],
  [/^desired pole\[(\d+)\] lies outside .* by less than the numerical margin (\S+) \(\|z\| = ([^)]+)\)/, "m4.wn.reqJustOutside", i => [Number(i[1]) + 1, i[3], i[2]]],
  [/^desired pole\[(\d+)\] lies outside .*\|z\| = ([^)]+)\)/, "m4.wn.reqOutside", i => [Number(i[1]) + 1, i[2]]],
  [/^desired pole\[(\d+)\] lies on the .*\|z\| = ([^,]+), to rounding/, "m4.wn.reqOn", i => [Number(i[1]) + 1, i[2]]],
  [/^desired pole\[(\d+)\] lies inside .* by less than the numerical margin (\S+) \(\|z\| = ([^)]+)\)/, "m4.wn.reqNear", i => [Number(i[1]) + 1, i[3], i[2]]],
  [/^closed-loop pole at (z = \S+), outside/, "m4.wn.ringOut"],
  [/^closed-loop pole at (z = \S+) has negative/, "m4.wn.ringSlow"],
  [/^controller given as polynomial coefficients is ill-conditioned/, "m4.wn.ill"],
  [/^the plant has poles on or outside the unit circle/, "m4.wn.cancel"],
  [/^minimum-time deadbeat cancels/, "m4.wn.ringing"],
  [/^the plant has a zero at z = 1 \(B\(1\) = 0\)/, "m4.wn.b1"],
  [/^the switched buck clipped (\d+)/, "m4.wn.clipped"],
  [/^(\d+) command\(s\) left the supply's range/, "m4.wn.supply"],
  [/^the record ends (\d+) sample\(s\) after the step, and the output responds only (\d+) .*at least (\d+) samples after/, "m4.wn.short"],
  [/^the output did not move after the step in the (\d+) .*\(by more than (\S+) of the step/, "m4.wn.still"],
  [/^the output first moved (\d+) sample\(s\) after the step, and the record ends (\d+) .*at least (\d+) samples after/, "m4.wn.late"],
  [/^simulation diverged/, "m4.wn.diverged"],
  [/^simulation ran with noise on/, "m4.wn.noise"],
  [/2-DOF pole placement requires B\(1\)/, "m4.er.twoDofB1"],
  [/placePoles: singular/, "m4.er.singular"],
  [/which no finite-time design can keep/, "m4.er.dbZero"],
  [/not finite|non-finite/, "m4.er.notFinite"],
];
function translate(text) {
  for (const [re, key, args] of TEXTS) {
    const m = re.exec(text);
    if (m) return t(key, ...(args ? args(m) : m.slice(1)));
  }
  return t("m4.wn.other", text);
}

// ---- settings in the DOM ----

const SIM_NUMBERS = ["duration", "stepTime", "refFrom", "refTo", "plantGainScale", "plantTauScale", "subSamples", "seed"];
const SIM_FLAGS = ["saturation", "noise", "deadzone", "encoder"];
const TEXT_FIELDS = ["fs", "wGain", "wZeros", "wPoles", "observer", ...SIM_NUMBERS];
let poles = [];             // [{ re, im }] as typed (strings)
let shown = { plant: "buck", method: "w-plane" };
const stash = {};           // what was typed: the design per plant/method, the simulation per plant

class FieldError extends Error {
  constructor(field, key, ...args) { super(t(key, ...args)); this.field = field; }
}

function applyDesign(s) {
  $("fs").value = String(s.fs);
  $("delay").value = String(s.delay);
  if (s.method === "w-plane") {
    $("wGain").value = String(s.wGain);
    $("wIntegrator").checked = s.wIntegrator;
    $("wZeros").value = s.wZeros.join("; ");
    $("wPoles").value = s.wPoles.join("; ");
  } else if (s.method === "pole-placement") {
    poles = s.poles.map(p => ({ re: String(p.re), im: String(p.im) }));
    $("integrator").checked = s.integrator;
    $("observer").value = String(s.observer);
    $("twoDof").checked = s.twoDof;
    $("fn").value = s.plant === "buck" ? "8000" : "15";
  } else {
    $("rippleFree").value = String(s.rippleFree);
    $("extraDelay").value = String(s.extraDelay);
  }
}
function applySim(sim) {
  for (const id of SIM_NUMBERS) $(id).value = sim[id] === null ? "" : String(sim[id]);
  for (const id of SIM_FLAGS) $(id).checked = sim[id];
}

// What the fields show for the plant and method chosen: fixed values, visible groups, units.
function layout() {
  const { plant, method } = shown;
  for (const m of ["w-plane", "pole-placement", "deadbeat"]) $("m-" + m).hidden = m !== method;
  $("fs").disabled = $("delay").disabled = plant === "buck";
  $("deadzone").disabled = $("encoder").disabled = plant === "buck";
  const unit = plant === "buck" ? "V" : "rad/s";
  $("refFrom-l").textContent = t("m4.refFrom", unit);
  $("refTo-l").textContent = t("m4.refTo", unit);
  if (method === "pole-placement") renderPoles();
}

const DESIGN_FIELDS = ["fs", "delay", "wGain", "wZeros", "wPoles", "observer", "rippleFree", "extraDelay", "fn", "zeta"];
const DESIGN_FLAGS = ["wIntegrator", "integrator", "twoDof"];
const snapshot = (fields, flags) => ({
  values: Object.fromEntries(fields.map(id => [id, $(id).value])),
  checks: Object.fromEntries(flags.map(id => [id, $(id).checked])),
});
function restore(kept) {
  for (const [id, v] of Object.entries(kept.values)) $(id).value = v;
  for (const [id, v] of Object.entries(kept.checks)) $(id).checked = v;
}

function choose(plant, method) {
  stash[`${shown.plant}/${shown.method}`] = { ...snapshot(DESIGN_FIELDS, DESIGN_FLAGS), poles: poles.map(p => ({ ...p })) };
  stash[shown.plant] = snapshot(SIM_NUMBERS, SIM_FLAGS);
  const plantChanged = plant !== shown.plant;
  shown = { plant, method };
  const kept = stash[`${plant}/${method}`];
  if (kept) {
    restore(kept);
    poles = kept.poles.map(p => ({ ...p }));
  } else {
    applyDesign(defaultSettingsFor(plant, method));
  }
  if (plantChanged) {
    if (stash[plant]) restore(stash[plant]);
    else applySim(defaultSimSettings(plant));
  }
  layout();
  $("announce").textContent = t("m4.announce", t("m4.plant." + plant), $("method").selectedOptions[0].text);
  edited();
}

function places() {
  try {
    const fs = shown.plant === "buck" ? BUCK_FS : parseNum($("fs").value);
    const delay = shown.plant === "buck" ? BUCK_DELAY : Number($("delay").value);
    return polePlaces(shown.plant, { fs, delay, integrator: $("integrator").checked });
  } catch (e) { return null; }
}
function updatePlaces() {
  const n = places();
  $("pp-places").textContent = n === null ? "" : t("m4.pp.places", poles.length, n);
  $("pole-add").disabled = n !== null && poles.length >= n;
}
function renderPoles() {
  $("poles").replaceChildren(...poles.map((p, i) => {
    const field = (part, key) => {
      const input = el("input", { type: "text", inputmode: "text", id: `pole-${part}-${i}`, value: p[part], spellcheck: "false", autocomplete: "off" });
      input.addEventListener("input", () => { p[part] = input.value; edited(); });
      return el("div", { class: "m4-field" }, el("label", { for: input.id, text: t(key, i + 1) }), input);
    };
    const remove = el("button", { type: "button", class: "quiet", text: t("m4.pp.remove"), "aria-label": t("m4.pp.removeN", i + 1) });
    remove.addEventListener("click", () => { poles.splice(i, 1); renderPoles(); edited(); $("pole-add").focus(); });
    return el("div", { class: "m4-pole" }, field("re", "m4.pp.re"), field("im", "m4.pp.im"), remove);
  }));
  updatePlaces();
}

// Reads and checks the fields; throws a FieldError in the page's language.
function collect() {
  const { plant, method } = shown;
  const within = (id, v, [lo, hi], key = "m4.err.range") => {
    if (!(v >= lo && v <= hi)) throw new FieldError(id, key, lo, hi);
    return v;
  };
  const lim = M4D.LIMITS[plant];
  const fs = plant === "buck" ? BUCK_FS : within("fs", parseNum($("fs").value), lim.fs);
  const delay = plant === "buck" ? BUCK_DELAY : Number($("delay").value);
  const s = { plant, method, fs, delay };

  if (method === "w-plane") {
    s.wGain = within("wGain", parseNum($("wGain").value), M4D.LIMITS.wGain);
    s.wIntegrator = $("wIntegrator").checked;
    for (const id of ["wZeros", "wPoles"]) {
      s[id] = parseList($(id).value);
      if (s[id].length > M4D.LIMITS.wMaxRoots || !s[id].every(f => f >= M4D.LIMITS.wFreq[0] && f <= M4D.LIMITS.wFreq[1])) {
        throw new FieldError(id, "m4.err.list", M4D.LIMITS.wMaxRoots, ...M4D.LIMITS.wFreq);
      }
    }
    if (s.wZeros.length > s.wPoles.length + (s.wIntegrator ? 1 : 0)) throw new FieldError("wZeros", "m4.err.proper");
  } else if (method === "pole-placement") {
    s.poles = poles.map((p, i) => {
      const re = parseNum(p.re), im = p.im.trim() === "" ? 0 : parseNum(p.im);
      if (!(Number.isFinite(re) && Number.isFinite(im) && Math.hypot(re, im) <= 10)) throw new FieldError(`pole-re-${i}`, "m4.err.pole", i + 1);
      return { re, im };
    });
    s.integrator = $("integrator").checked;
    const n = places();
    if (n !== null && s.poles.length > n) throw new FieldError("pole-add", "m4.err.places", s.poles.length, n);
    if (conjugateError(s.poles)) throw new FieldError("pole-re-0", "m4.err.conjugate");
    s.observer = within("observer", parseNum($("observer").value), M4D.LIMITS.observer);
    s.twoDof = $("twoDof").checked;
  } else {
    s.rippleFree = $("rippleFree").value === "true";
    s.extraDelay = Number($("extraDelay").value);
  }

  const sim = {};
  sim.duration = within("duration", parseNum($("duration").value), lim.duration);
  const n = Math.round(sim.duration * fs);
  if (!(n >= 4 && n <= M4D.LIMITS.maxSamples)) throw new FieldError("duration", "m4.err.samples", n, M4D.LIMITS.maxSamples);
  sim.stepTime = $("stepTime").value.trim() === "" ? null : within("stepTime", parseNum($("stepTime").value), [0, sim.duration]);
  if (sim.stepTime !== null && n - Math.round(sim.stepTime * fs) < MIN_SAMPLES_AFTER_STEP) throw new FieldError("stepTime", "m4.err.late", MIN_SAMPLES_AFTER_STEP);
  sim.refFrom = within("refFrom", parseNum($("refFrom").value), lim.ref);
  sim.refTo = within("refTo", parseNum($("refTo").value), lim.ref);
  for (const id of SIM_FLAGS) sim[id] = $(id).checked && !$(id).disabled;
  for (const id of ["plantGainScale", "plantTauScale"]) sim[id] = within(id, parseNum($(id).value), M4D.LIMITS[id]);
  for (const id of ["subSamples", "seed"]) {
    sim[id] = within(id, parseNum($(id).value), M4D.LIMITS[id]);
    if (!Number.isInteger(sim[id])) throw new FieldError(id, "m4.err.integer");
  }
  s.sim = sim;
  const checked = M4D.checkSettings(s);
  if (!checked.ok) throw new FieldError(null, "m4.wn.other", checked.error);
  return checked.settings;
}

// ---- state ----

let run = null;          // { settings, design, simulation, raw, prediction, current, lua, warnings }
let busy = false;
let revision = 0;
let dirty = false;       // text typed and not yet saved
let cursorK = 0;
let tablePage = 0;
let yPlot, uPlot, zPlot;

function setStatus(state, text) {
  $("status").dataset.state = state;
  $("status-text").textContent = text;
}

function showError(error) {
  for (const node of document.querySelectorAll("[aria-invalid]")) node.removeAttribute("aria-invalid");
  $("error").hidden = !error;
  $("error").textContent = error ? error.message : "";
  const field = error?.field && $(error.field);
  if (field) { field.setAttribute("aria-invalid", "true"); field.focus(); }
}

function predictionState() {
  const locked = !!(run && run.current);
  $("prediction").readOnly = locked || busy;
  $("prediction-hint").textContent = t(locked ? "m4.prediction.locked" : "m4.prediction.hint");
}

function edited() {
  revision++;
  clearVerdict();
  if (shown.method === "pole-placement") updatePlaces();
  if (!run) return;
  run.current = false;
  $("stale").hidden = false;
  $("results").classList.add("outdated");
  if (!busy) setStatus("edited", t("m4.state.edited"));
  predictionState();
  updateSummary();
}

function updateSummary() {
  if (!run) { $("summary").textContent = t("m4.summary.idle"); return; }
  const text = t(run.design.stable ? "m4.summary.stable" : "m4.summary.unstable", radius(run.design.rho, 6));
  $("summary").textContent = run.current ? text : `${text} ${t("m4.summary.old")}`;
}

function countNotes() {
  $("notes-count").textContent = t("m4.notes.count", encodeNotes(run?.current ? run.prediction : $("prediction").value, $("conclusion").value).length, M4D.MAX_NOTES);
}

// Computes and shows one run. prediction null: the one in the field, which a manual run requires.
async function simulate({ prediction = null } = {}) {
  if (busy) return false;
  const manual = prediction === null;
  let settings;
  try {
    if (manual) {
      prediction = $("prediction").value;
      if (!prediction.trim()) throw new FieldError("prediction", "m4.err.prediction");
    }
    settings = collect();
    if (encodeNotes(prediction, $("conclusion").value).length > M4D.MAX_NOTES) throw new FieldError("conclusion", "m4.err.notes", M4D.MAX_NOTES);
  } catch (error) {
    showError(error);
    setStatus("error", t("m4.state.error"));
    return false;
  }
  showError(null);
  busy = true;
  $("prediction").readOnly = true;   // the text of this run is the one already read
  const rev = revision;
  $("run").setAttribute("aria-disabled", "true");
  setStatus("running", t("m4.state.running"));
  await new Promise(resolve => setTimeout(resolve, 30));   // lets the status be painted and announced
  try {
    const got = M4D.compute(settings);
    const code = generateLua(got.raw.design, { d0: got.raw.simulation.dss, y0: settings.sim.refFrom });
    run = { settings, ...got, prediction, current: rev === revision, lua: code.lua, difference: code.difference };
    $("prediction").value = prediction;
    // a run that diverged may have stopped before the step
    cursorK = Math.max(0, Math.min(run.raw.simulation.n - 1, run.raw.simulation.kStep ?? 0));
    tablePage = Math.floor(cursorK / PAGE);
    render();
    setStatus(run.current ? (run.simulation.diverged ? "error" : "ready") : "edited",
      t(!run.current ? "m4.state.edited" : run.simulation.diverged ? "m4.state.diverged" : "m4.state.ready"));
    return true;
  } catch (error) {
    showError(new Error(translate(String(error.message || error))));
    setStatus("error", t("m4.state.error"));
    return false;
  } finally {
    busy = false;
    predictionState();
    $("run").removeAttribute("aria-disabled");
  }
}

// ---- results ----

const outputUnit = () => (run.settings.plant === "buck" ? "V" : "rad/s");
const allWarnings = () => {
  const list = [...(run.raw.design.warnings || []), ...(run.raw.simulation.warnings || [])];
  if (run.simulation.diverged) list.push("simulation diverged");
  const texts = [...new Set(list)].map(translate);
  const sim = run.settings.sim;
  if (!sim.saturation) texts.push(t("m4.wn.luaClamps"));
  if (sim.deadzone && run.simulation.metrics?.settled) texts.push(t("m4.wn.deadSettle"));
  return texts;
};

function dl(id, rows) {
  $(id).replaceChildren(...rows.flatMap(([k, v]) => [el("dt", { text: t(k) }), el("dd", { text: v })]));
}

function metricRows() {
  const sim = run.simulation, d = run.design, raw = run.raw.simulation, m = sim.metrics, u = outputUnit();
  const count = v => `${v} / ${raw.n}`;
  const withUnit = (v, unit) => (ok(v) ? `${sig(v)} ${unit}` : "—");
  const rows = [];
  if (sim.diverged) rows.push(["m4.m.final", t("m4.m.diverged")]);
  else if (!m) rows.push(["m4.m.final", run.settings.sim.stepTime === null ? t("m4.m.nostep") : t("m4.m.nometrics")]);
  else {
    rows.push(
      ["m4.m.final", withUnit(m.final, u)],
      ["m4.m.error", withUnit(m.error, u)],
      ["m4.m.overshoot", withUnit(m.overshoot, "%")],
      ["m4.m.settling", m.settled ? withUnit(m.settling, "s") : t(m.settlingNote === "half" ? "m4.m.lateSettle" : "m4.m.notsettled")],
    );
  }
  const stepped = run.settings.sim.stepTime !== null && !sim.diverged;
  // The excursions' window, as m4-sim.js takes it (computeRipples): a fixed discard after the step, not a measured settling.
  const after = stepped ? raw.n - raw.kStep : 0;
  const skip = Math.min(Math.max(4, (run.raw.design.deadbeat?.settle ?? 2) + 1), Math.floor(after / 2));
  const windowed = stepped && ok(sim.sampleRipple) && raw.kStep + skip < raw.n - 1;
  rows.push(
    ["m4.m.peaku", sig(sim.peakU)],
    ["m4.m.peakraw", sig(sim.peakURaw)],
    ["m4.m.sat", count(sim.saturatedSamples)],
    ["m4.m.range", count(sim.outOfRangeSamples)],
    ["m4.m.window", windowed ? t("m4.m.windowValue", raw.kStep + skip, raw.n - 1, skip) : "—"],
    ["m4.m.sampleRipple", stepped ? withUnit(sim.sampleRipple, u) : "—"],
    ["m4.m.interRipple", stepped ? withUnit(sim.interSampleRipple, u) : "—"],
    ["m4.m.u0", sig(sim.u0Actual)],
    ["m4.m.delay", t("m4.m.delayValue", raw.responseDelay ?? "—", raw.observedDelay ?? null, run.settings.sim.noise,
      raw.kStep !== null && run.settings.sim.refTo !== run.settings.sim.refFrom, raw.kStep !== null && raw.n <= raw.kStep)],
    ["m4.m.fc", withUnit(d.fc, "Hz")],
    ["m4.m.pm", withUnit(d.pm, "°")],
    ["m4.m.gm", ok(d.gm) ? `${sig(d.gm)} dB (${sig(d.gmFreq)} Hz)` : "—"],
  );
  if (d.settle !== null) rows.push(["m4.m.settleSamples", String(d.settle)]);
  if (d.diophantineResidual !== null) rows.push(["m4.m.residual", sig(d.diophantineResidual, 2)]);
  return rows;
}

// Rounding noise (a 1e−16 where the value is zero) shows as 0: below 1e−12 of the scale, four orders above the
// double's rounding at a unit-size pole; a magnitude of 1e−6 or 1e−7 stays as it is.
const denoise = (v, scale = 1) => (Math.abs(v) < 1e-12 * scale ? 0 : v);

// A polynomial in z, highest power first.
function polynomial(c) {
  const terms = [], scale = Math.max(...c.map(Math.abs));
  c.forEach((coef, i) => {
    const v = denoise(coef, scale);
    if (v === 0) return;
    const p = c.length - 1 - i, z = p === 0 ? "" : p === 1 ? "z" : `z^${p}`;
    const size = Math.abs(v), coefficient = z && size === 1 ? "" : sig(size, 6) + (z ? "·" : "");
    terms.push((terms.length ? (v < 0 ? " − " : " + ") : v < 0 ? "−" : "") + coefficient + z);
  });
  return terms.join("") || "0";
}

function renderEquations() {
  const d = run.raw.design, G = d.discreteEffective;
  const rows = [
    ["m4.eq.plant", `G(z) = (${polynomial(G.num)}) / (${polynomial(G.den)}),  T = ${sig(d.T, 6)} s`],
  ];
  if (d.structure === "2-dof") {
    const c = d.controller;
    rows.push(["m4.eq.r", polynomial(c.R)], ["m4.eq.s", polynomial(c.S)], ["m4.eq.t", sig(c.T[0], 6)]);
  } else {
    rows.push(["m4.eq.controller", `C(z) = (${polynomial(d.controller.num)}) / (${polynomial(d.controller.den)})`]);
  }
  rows.push(["m4.eq.difference", fmt(run.difference)]);
  dl("equations", rows);
}

const allPoles = () => [
  ...run.raw.design.closedLoop.poles.map(p => ({ ...p, kind: "closed" })),
  ...run.raw.design.plantInfo.poles.map(p => ({ ...p, kind: "plant" })),
];

function table(id, caption, heads, rows, current = -1) {
  $(id).replaceChildren(el("table", { class: "m4-table" },
    el("caption", { text: caption }),
    el("thead", {}, el("tr", {}, ...heads.map(h => el("th", { scope: "col", text: h })))),
    el("tbody", {}, ...rows.map((cells, i) => el("tr", { class: i === current ? "current" : null },
      ...cells.map(c => el("td", { text: c })))))));
}

function renderPoleTable() {
  table("pole-table", t("m4.poles.table"), ["m4.poles.kind", "m4.poles.re", "m4.poles.im", "m4.poles.mag"].map(k => t(k)),
    allPoles().map(p => [t("m4.poles." + p.kind), sig(denoise(p.re), 6), sig(denoise(p.im), 6), radius(Math.hypot(denoise(p.re), denoise(p.im)), 6)]));
}

// Count exact targets, never infer multiplicity from the size of the computed poles.
function repeatedOrigin({ deadbeat, polePlacement: pp }) {
  if (deadbeat) return deadbeat.settle > 1;  // the target denominator is z^settle
  if (!pp) return false;
  const requested = pp.polesRequested.filter(p => p.re === 0 && p.im === 0).length;
  const observers = pp.observer === 0 ? pp.Acl.length - 1 - pp.polesRequested.length : 0;
  return requested + observers > 1;
}

// The z plane's half-width: the poles fit up to 10; one beyond that is marked on the border and counted in a note.
const zReach = list => Math.min(10, Math.max(1.15, ...list.map(p => 1.1 * Math.hypot(p.re, p.im))));
function zNote() {
  const list = allPoles(), reach = zReach(list);
  const out = list.map(p => Math.hypot(p.re, p.im)).filter(r => r > reach);
  const notes = [];
  if (out.length) notes.push(t("m4.chart.zOut", out.length, sig(Math.max(...out), 6)));
  if (repeatedOrigin(run.raw.design)) {
    notes.push(t("m4.poles.repeatedOrigin"));
    if (run.raw.design.deadbeat) notes.push(t("m4.poles.deadbeatModes"));
  }
  return notes.join(" ");
}

function drawZ(g, w, h) {
  if (!run) return;
  const list = allPoles();
  const reach = zReach(list);
  const cx = w / 2, cy = h / 2, k = (Math.min(w, h) / 2 - 18) / reach;
  g.strokeStyle = css("--grid"); g.lineWidth = 1;
  g.beginPath(); g.moveTo(cx - reach * k, cy); g.lineTo(cx + reach * k, cy); g.moveTo(cx, cy - reach * k); g.lineTo(cx, cy + reach * k); g.stroke();
  g.strokeStyle = css("--muted"); g.setLineDash([4, 3]);
  g.beginPath(); g.arc(cx, cy, k, 0, 7); g.stroke(); g.setLineDash([]);
  g.fillStyle = css("--muted"); g.fillText("1", cx - 0.71 * k - 10, cy + 0.71 * k + 12);g.fillText("Re z", w - 34, cy + 14); g.fillText("Im z", cx + 5, 12);
  for (const p of list) {
    const r = Math.hypot(p.re, p.im);
    g.lineWidth = 2;
    if (r > reach) {   // an arrowhead on the border, pointing at where the pole is
      const ux = p.re / r, uy = -p.im / r, bx = cx + ux * reach * k, by = cy + uy * reach * k;
      g.fillStyle = css(p.kind === "plant" ? "--plant" : "--bad");
      g.beginPath(); g.moveTo(bx + 7 * ux, by + 7 * uy); g.lineTo(bx - 5 * ux - 6 * uy, by - 5 * uy + 6 * ux); g.lineTo(bx - 5 * ux + 6 * uy, by - 5 * uy - 6 * ux); g.fill();
      continue;
    }
    const x = cx + p.re * k, y = cy - p.im * k;
    g.beginPath();
    if (p.kind === "plant") {
      g.strokeStyle = css("--plant");
      g.arc(x, y, 6, 0, 7);
    } else {
      g.strokeStyle = css(Math.hypot(p.re, p.im) < 1 ? "--loop" : "--bad");
      g.moveTo(x - 4, y - 4); g.lineTo(x + 4, y + 4); g.moveTo(x + 4, y - 4); g.lineTo(x - 4, y + 4);
    }
    g.stroke();
  }
}

// The sample range on screen.
function windowRange() {
  const raw = run.raw.simulation, n = raw.n;
  if ($("window").value !== "step" || raw.kStep === null) return [0, Math.max(1, n)];
  const from = Math.max(0, Math.min(n - 1, raw.kStep - 5));
  return [from, Math.min(n, raw.kStep + 60)];
}

const timeAxis = (x0, x1) => {
  const ms = x1 - x0 < 0.05;
  return { min: x0, max: x1, format: v => fmt(trimZeros((ms ? v * 1000 : v).toFixed(4))) + (ms ? " ms" : " s") };
};
const valueFormat = v => sig(v, 4);

function dot(g, x, y, color, cross) {
  g.beginPath();
  if (cross) { g.strokeStyle = css(color); g.lineWidth = 1.6; g.moveTo(x - 3.5, y - 3.5); g.lineTo(x + 3.5, y + 3.5); g.moveTo(x + 3.5, y - 3.5); g.lineTo(x - 3.5, y + 3.5); g.stroke(); }
  else { g.fillStyle = css(color); g.arc(x, y, 2.8, 0, 7); g.fill(); }
}

function extent(values) {
  let min = Infinity, max = -Infinity;
  for (const v of values) if (Number.isFinite(v)) { if (v < min) min = v; if (v > max) max = v; }
  if (!(min <= max)) return [0, 1];
  // A span at rounding level cannot be divided into ticks (ticks() would never advance): draw it as flat.
  if (max - min <= 1e-6 * Math.max(Math.abs(min), Math.abs(max))) min = max = (min + max) / 2;
  return detailRange(min, max);
}

function chartFrame(g, w, h, series, label) {
  const raw = run.raw.simulation, [k0, k1] = windowRange(), x0 = k0 * raw.T, x1 = k1 * raw.T;
  const [lo, hi] = extent(series(k0, k1, x0, x1));
  const box = { left: 56, top: 22, width: w - 68, height: h - 44 };
  const p = panel(g, box, timeAxis(x0, x1), { min: lo, max: hi, format: valueFormat, label });
  return { p, raw, k0, k1, x0, x1, markers: box.width / (k1 - k0) >= 5 };
}

function drawY(g, w, h) {
  if (!run) return;
  const { p, raw, k0, k1, x0, x1, markers } = chartFrame(g, w, h, (a, b, ta, tb) => [
    ...raw_().y.slice(a, b), ...raw_().yc.slice(a, b), ...raw_().ref.slice(a, b),
    ...raw_().subY.filter((v, i) => raw_().subT[i] >= ta && raw_().subT[i] <= tb),
  ], t(run.settings.plant === "buck" ? "m4.axis.v" : "m4.axis.w"));
  if (raw.kStep !== null) vline(g, p, raw.kStep * raw.T, "--trigger", [4, 3]);
  line(g, p, raw.t.slice(k0, k1).concat(x1), raw.ref.slice(k0, k1).concat(raw.ref[k1 - 1]), { color: "--vref", dash: [5, 4], step: true });
  const inside = raw.subT.map((v, i) => i).filter(i => raw.subT[i] >= x0 - raw.T && raw.subT[i] <= x1);
  line(g, p, inside.map(i => raw.subT[i]), inside.map(i => raw.subY[i]), { color: "--vout", width: 1.6 });
  p.clip(() => {
    if (markers) for (let k = k0; k < k1 && k < raw.n; k++) {
      dot(g, p.X(raw.t[k]), p.Y(raw.yc[k]), "--vout", false);
      dot(g, p.X(raw.t[k]), p.Y(raw.y[k]), "--il", true);
    }
  });
  if (cursorK >= k0 && cursorK < k1 && cursorK < raw.n) vline(g, p, raw.t[cursorK], "--cursor", []);
}
const raw_ = () => run.raw.simulation;

function drawU(g, w, h) {
  if (!run) return;
  const { p, raw, k0, k1, x1 } = chartFrame(g, w, h, (a, b) => [...raw_().u.slice(a, b), ...raw_().ua.slice(a, b)],
    t(run.settings.plant === "buck" ? "m4.axis.d" : "m4.axis.u"));
  if (raw.kStep !== null) vline(g, p, raw.kStep * raw.T, "--trigger", [4, 3]);
  const xs = raw.t.slice(k0, k1).concat(x1), held = v => v.slice(k0, k1).concat(v[Math.min(k1, raw.n) - 1]);
  line(g, p, xs, held(raw.ua), { color: "--hg", width: 1.8, step: true });
  line(g, p, xs, held(raw.u), { color: "--running", dash: [3, 3], step: true });
  if (cursorK >= k0 && cursorK < k1 && cursorK < raw.n) vline(g, p, raw.t[cursorK], "--cursor", []);
}

// The points of the record inside the period of sample k, ends included.
function inPeriod(k) {
  const raw = raw_(), a = k * raw.T - 1e-9 * raw.T, b = (k + 1) * raw.T + 1e-9 * raw.T;
  return raw.subT.map((v, i) => i).filter(i => raw.subT[i] >= a && raw.subT[i] <= b);
}

function renderCursor() {
  const raw = raw_();
  if (!raw.n) { $("readout").textContent = "—"; return; }
  cursorK = Math.max(0, Math.min(raw.n - 1, cursorK));
  $("cursor").max = String(raw.n - 1);
  $("cursor").value = String(cursorK);
  const k = cursorK, u = outputUnit();
  const between = inPeriod(k).map(i => raw.subY[i]);
  const text = t("m4.readout", k, sig(raw.t[k], 6), sig(raw.ref[k]), sig(raw.yc[k]), sig(raw.y[k]), sig(raw.u[k]), sig(raw.ua[k]),
    sig(Math.min(...between)), sig(Math.max(...between)), u);
  $("readout").textContent = text;
  $("cursor").setAttribute("aria-valuetext", `k = ${k}`);
  yPlot.render();
  uPlot.render();
}

function renderTables() {
  const raw = raw_(), from = tablePage * PAGE, to = Math.min(raw.n, from + PAGE);
  const ks = Array.from({ length: to - from }, (_, i) => from + i);
  const box = $("samples"), scrolled = box.scrollTop;
  table("samples", t("m4.table.samples"), ["k", "t (s)", ...["ref", "yc", "y", "u", "ua"].map(k => t("m4.col." + k))],
    ks.map(k => [String(k), sig(raw.t[k], 6), sig(raw.ref[k]), sig(raw.yc[k]), sig(raw.y[k]), sig(raw.u[k]), sig(raw.ua[k])]), cursorK - from);
  // the record holds both sides of a sample's boundary: a row equal to the one above is not repeated
  const points = raw.n ? inPeriod(cursorK).map(i => [sig(raw.subT[i], 7), sig(raw.subY[i], 6)]) : [];
  table("subpoints", t("m4.table.subK", cursorK), ["t (s)", t("m4.col.sub")],
    points.filter((p, i) => !i || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]));
  // the current row inside the scrolling box, without scrolling the page
  box.scrollTop = scrolled;
  const row = box.querySelector?.("tr.current");
  if (row) {
    const r = row.getBoundingClientRect(), b = box.getBoundingClientRect(), head = box.querySelector("thead th").getBoundingClientRect().bottom;   // the cells stick, not the thead
    if (r.top < head) box.scrollTop -= head - r.top;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
  }
  $("page-info").textContent = t("m4.table.page", raw.n ? from : 0, Math.max(0, to - 1), raw.n);
  $("prev").disabled = tablePage === 0;
  $("next").disabled = to >= raw.n;
}

// The cursor moved: the readout, the charts and the tables follow. The focus stays where it is.
function syncCursor() {
  tablePage = Math.floor(cursorK / PAGE);
  renderCursor();
  renderTables();
}

// A page button that disables itself hands the focus to the other one.
function turnPage(step, button, other) {
  const focused = document.activeElement === $(button);
  tablePage += step;
  renderTables();
  $("samples").scrollTop = 0;
  if (focused && $(button).disabled && !$(other).disabled) $(other).focus();
}

function render() {
  const d = run.design;
  $("results").hidden = false;
  $("results").classList.toggle("outdated", !run.current);
  $("stale").hidden = run.current;
  const verdict = $("stability");
  verdict.textContent = t(run.simulation.diverged ? "m4.verdict.diverged" : d.stable ? "m4.verdict.stable" : "m4.verdict.unstable", radius(d.rho, 8));
  verdict.classList.toggle("bad", !d.stable || run.simulation.diverged);
  $("warnings").replaceChildren(...allWarnings().map(text => el("li", { text })));
  dl("metrics", metricRows());
  renderEquations();
  renderPoleTable();
  $("lua").value = run.lua;
  $("lua-note").textContent = t(run.settings.sim.saturation ? "m4.lua.note" : "m4.lua.noteNoSat");
  $("copy-status").textContent = "";
  $("chart-note").textContent = t(run.settings.plant === "buck" ? "m4.chart.noteBuck" : "m4.chart.note");
  const unit = outputUnit();
  yPlot.label(t("m4.chart.y", unit));
  uPlot.label(t("m4.chart.u"));
  const out = zNote();
  $("z-note").textContent = out;
  zPlot.label(out ? `${t("m4.chart.z")} ${out}` : t("m4.chart.z"));
  renderCursor();
  renderTables();
  zPlot.render();
  predictionState();
  countNotes();
  updateSummary();
}

// ---- delivery file ----

// A field that differs, by the name the results give it, with the file's own key for whoever checks it.
const DIFF_LABELS = {
  "design.settle": "m4.m.settleSamples", "design.fc": "m4.m.fc", "design.pm": "m4.m.pm", "design.gm": "m4.m.gm", "design.diophantineResidual": "m4.m.residual",
  "simulation.saturatedSamples": "m4.m.sat", "simulation.outOfRangeSamples": "m4.m.range", "simulation.peakU": "m4.m.peaku", "simulation.peakURaw": "m4.m.peakraw",
  "simulation.u0Actual": "m4.m.u0", "simulation.sampleRipple": "m4.m.sampleRipple", "simulation.interSampleRipple": "m4.m.interRipple", "simulation.finalY": "m4.diff.finalY",
  "simulation.metrics.final": "m4.m.final", "simulation.metrics.error": "m4.m.error", "simulation.metrics.overshoot": "m4.m.overshoot", "simulation.metrics.settling": "m4.m.settling",
};
const diffName = d => `${t(DIFF_LABELS[d] || (d.startsWith("design.") ? "m4.diff.design" : d.startsWith("simulation.") ? "m4.diff.simulation" : "m4.diff.file"))} [${d}]`;

function clearVerdict() {
  $("verdict").replaceChildren();
  $("verdict").className = "verdict";
}
function say(kind, text, list = []) {
  const box = $("verdict");
  box.className = "verdict " + kind;
  box.replaceChildren(el("p", { text }), ...(list.length ? [el("ul", {}, ...list.map(item => el("li", { text: item })))] : []));
}

function save() {
  if (!run || !run.current) { say("bad", t(run ? "m4.save.stale" : "m4.save.nothing")); return; }
  const notes = encodeNotes(run.prediction, $("conclusion").value);
  if (notes.length > M4D.MAX_NOTES) { say("bad", t("m4.err.notes", M4D.MAX_NOTES)); return; }
  const out = M4D.build({ caseId: 0, settings: run.settings, notes });
  if (!out.ok) { say("bad", t("m4.save.failed", out.error)); return; }
  download(out.fileName, "application/json", out.text);
  dirty = false;
  say("ok", t("m4.save.done", out.fileName));
}

async function open() {
  const file = $("file").files[0];
  $("file").value = "";
  if (!file || busy) return;
  const read = await readText(file);
  if (read.why) { say("bad", t("m4.why." + (read.why === "big" ? "big" : "json"))); return; }
  const parsed = M4D.parse(read.text);
  if (!parsed.ok) {
    say("bad", parsed.why === "wrong-module" ? t("m4.why.wrong-module", parsed.module || "M1–M3") : t("m4.why." + parsed.why));
    return;
  }
  const checked = M4D.verify(parsed);
  if (!checked.ok) { say("bad", t("m4.verify.failed", checked.error)); return; }
  if (dirty && !window.confirm(t("m4.open.replace"))) return;

  const { settings, notes } = parsed.data;
  const { prediction, conclusion } = decodeNotes(notes);
  for (const key of Object.keys(stash)) delete stash[key];
  shown = { plant: settings.plant, method: settings.method };
  $("plant").value = settings.plant;
  $("method").value = settings.method;
  applyDesign(settings);
  applySim(settings.sim);
  layout();
  edited();
  $("prediction").value = prediction;
  $("conclusion").value = conclusion;
  dirty = false;
  if (!await simulate({ prediction })) { say("bad", t("m4.verify.failed", $("error").textContent)); return; }
  const warnings = checked.warnings.map(translate);
  if (checked.matches) say("ok", t("m4.verify.match", file.name), warnings);
  else say("bad", t("m4.verify.differ", file.name), [...checked.diffs.map(diffName), ...warnings]);
}

// What goes on paper besides the results on screen: the settings, the two texts and the Lua.
// Each setting by the name its field has on the page.
const SHEET_LABELS = {
  plant: "m4.plant", method: "m4.method", fs: "m4.fs", delay: "m4.delay",
  wGain: "m4.w.gain", wIntegrator: "m4.integrator", wZeros: "m4.w.zeros", wPoles: "m4.w.poles",
  poles: "m4.pp.legend", integrator: "m4.integrator", observer: "m4.pp.observer", twoDof: "m4.pp.twodof",
  rippleFree: "m4.db.mode", extraDelay: "m4.db.extra",
  duration: "m4.duration", stepTime: "m4.stepTime", refFrom: "m4.refFrom", refTo: "m4.refTo",
  plantGainScale: "m4.gainScale", plantTauScale: "m4.tauScale", subSamples: "m4.subSamples", seed: "m4.seed",
  saturation: "m4.sw.saturation", noise: "m4.sw.noise", deadzone: "m4.sw.deadzone", encoder: "m4.sw.encoder",
};
function fillSheet() {
  if (!run || !run.current) {
    $("sheet").replaceChildren(el("p", { text: t("m4.sheet.none") }));
    return;
  }
  const { sim, ...design } = run.settings;
  const name = k => t(SHEET_LABELS[k] || k, outputUnit());
  const value = (k, v) => {
    if (v === null) return "—";
    // every digit as used: rounding would hide on which side of the unit circle a pole is
    if (k === "poles") return v.map(p => `${fmt(String(p.re))}${p.im ? ` ${p.im < 0 ? "−" : "+"} j${fmt(String(Math.abs(p.im)))}` : ""}`).join("; ") || "—";
    const option = [...($(k)?.options || [])].find(o => o.value === String(v));
    if (option) return option.text;
    if (typeof v === "boolean") return t(v ? "m4.yes" : "m4.no");
    return Array.isArray(v) ? v.map(x => fmt(String(x))).join("; ") || "—" : fmt(String(v));
  };
  const list = o => el("dl", { class: "m4-dl" }, ...Object.entries(o).flatMap(([k, v]) => [el("dt", { text: name(k) }), el("dd", { text: value(k, v) })]));
  $("sheet").replaceChildren(
    el("div", { class: "m4-first" }, el("h2", { text: t("m4.prediction") }), el("pre", { text: run.prediction || "—" })),
    el("h2", { text: t("m4.conclusion") }), el("pre", { text: $("conclusion").value || "—" }),
    el("h2", { text: t("m4.h.design") }), list(design), list(sim),
    el("h2", { text: t("m4.h.lua") }), el("pre", { text: run.lua }),
  );
}

// The canvases are pixels, drawn before the print stylesheet applies: draw them again, at once, with the light
// theme's colours, and give the screen its theme back after printing.
let screenTheme;
function printCharts() {
  const root = document.documentElement;
  // a second beforeprint with no afterprint between keeps the first, the screen's own theme
  if (screenTheme === undefined) screenTheme = root.getAttribute?.("data-theme") ?? null;
  root.setAttribute?.("data-theme", "light");
  for (const [plot, draw] of [[yPlot, drawY], [uPlot, drawU], [zPlot, drawZ]]) {
    const [g, w, h] = sizeCanvas(plot.canvas, plot.box);
    if (!w || !h) continue;
    g.font = FONT;
    draw(g, w, h);
  }
}
function screenCharts() {
  const root = document.documentElement;
  if (screenTheme === undefined) return;
  if (screenTheme === null) root.removeAttribute?.("data-theme");
  else root.setAttribute?.("data-theme", screenTheme);
  screenTheme = undefined;
}

// ---- init ----

function main() {
  yPlot = canvasPlot($("y-plot"), { height: 300, draw: drawY });
  uPlot = canvasPlot($("u-plot"), { height: 200, draw: drawU });
  zPlot = canvasPlot($("z-plot"), { height: 300, draw: drawZ });
  $("y-plot").append(legend([["--vref", t("m4.key.ref"), "dashed"], ["--vout", t("m4.key.sub")], ["--vout", t("m4.key.yc"), "dot"], ["--il", t("m4.key.y"), "cross"]]));
  $("u-plot").append(legend([["--hg", t("m4.key.ua")], ["--running", t("m4.key.u"), "dashed"]]));
  $("z-plot").append(legend([["--loop", t("m4.poles.closed"), "cross"], ["--plant", t("m4.poles.plant"), "ring"]]), el("p", { class: "m4-help", id: "z-note" }));

  applyDesign(defaultSettingsFor("buck", "w-plane"));
  applySim(defaultSimSettings("buck"));
  $("fn").value = "8000";
  layout();

  for (const plot of [yPlot, uPlot]) {
    plot.canvas.addEventListener("pointermove", e => {
      if (!run) return;
      const r = plot.canvas.getBoundingClientRect(), [k0, k1] = windowRange();
      const frac = (e.clientX - r.left - 56) / (r.width - 68);
      if (frac < 0 || frac > 1) return;
      const k = Math.max(0, Math.min(k1 - 1, run.raw.simulation.n - 1, Math.floor(k0 + frac * (k1 - k0))));
      if (k !== cursorK || tablePage !== Math.floor(k / PAGE)) { cursorK = k; syncCursor(); }
    });
  }

  $("plant").addEventListener("change", () => choose($("plant").value, shown.method));
  $("method").addEventListener("change", () => choose(shown.plant, $("method").value));
  for (const id of [...TEXT_FIELDS]) $(id).addEventListener("input", edited);
  for (const id of [...SIM_FLAGS, "wIntegrator", "twoDof", "integrator", "delay", "rippleFree", "extraDelay"]) $(id).addEventListener("change", edited);
  $("pole-add").addEventListener("click", () => {
    poles.push({ re: "0", im: "0" });
    renderPoles();
    edited();
    $(`pole-re-${poles.length - 1}`).focus();
  });
  $("pair").addEventListener("click", () => {
    const fs = shown.plant === "buck" ? BUCK_FS : parseNum($("fs").value) || MOTOR_DEFAULT_FS;
    try {
      poles = polesFromSecondOrder(parseNum($("fn").value), parseNum($("zeta").value), 1 / fs).map(p => ({ re: String(p.re), im: String(p.im) }));
    } catch (e) {
      showError(new FieldError("fn", "m4.err.pair"));
      return;
    }
    showError(null);
    renderPoles();
    edited();
    $("announce").textContent = t("m4.pp.replaced");
  });

  $("run").addEventListener("click", () => simulate());
  $("window").addEventListener("change", () => { if (run) renderCursor(); });
  $("cursor").addEventListener("input", () => {
    cursorK = Number($("cursor").value);
    const [k0, k1] = windowRange();
    if (cursorK < k0 || cursorK >= k1) $("window").value = "all";
    syncCursor();
  });
  $("prev").addEventListener("click", () => turnPage(-1, "prev", "next"));
  $("next").addEventListener("click", () => turnPage(1, "next", "prev"));
  $("samples").closest?.("details")?.addEventListener("toggle", () => { if (run) renderTables(); });
  $("copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("lua").value);
      $("copy-status").textContent = t("m4.copied");
    } catch (e) {
      $("lua").select();
      $("copy-status").textContent = t("m4.copyFailed");
    }
  });
  for (const id of ["prediction", "conclusion"]) $(id).addEventListener("input", () => { dirty = true; clearVerdict(); countNotes(); });
  $("save").addEventListener("click", save);
  $("open").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", open);
  $("print").addEventListener("click", () => window.print());
  addEventListener("beforeprint", fillSheet);
  addEventListener("beforeprint", printCharts);
  addEventListener("afterprint", screenCharts);
  addEventListener("beforeunload", e => { if (dirty) e.preventDefault(); });

  predictionState();
  countNotes();
  updateSummary();
}
main();
