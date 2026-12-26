// The delivery file of module M4 ("direct design in z"), with no page in it.
// One file, its own format (pcl-control-lab-m4), never an M1, M2 or M3 one:
// the student's design and simulation settings, notes (plain text), and the summaries of the
// direct z-domain design (m4-core.js) and inter-sample simulation (m4-sim.js).
//
// The plant is the TABLE's (Case 0), never the file's: verify() recomputes designDirectZ and
// simulateDirectZ from scratch on Case 0 using the settings alone, and compares every field
// against the file's recorded summaries.
//
// Development files. Version 1 files written before the simulation summary had outOfRangeSamples are refused with
// why "stale" (MESSAGES.stale tells the student to run the design again and save a new file), never read as results
// and never completed with a made-up count. The refusal carries settings (checked, or null with detail when they no
// longer pass), notes and created, so the page can offer to start over from them; build() then recomputes everything.
// verify() of such a file fails with diffs ["file"] and why "stale".
//
// Exports:
//   FORMAT, SCHEMA, VERSION, MODULE, CASES, TABLE_VERSION, MAX_FILE, MAX_NOTES, TOLERANCE, LIMITS,
//   OTHER_MODULES, moduleOfFormat, MESSAGES,
//   checkSettings(settings), summarizeDesign(design), summarizeSimulation(sim), compute(settings),
//   fileNameOf(caseId, now), build(options), parse(text), compare(recorded, got), verify(parsed)
import {
  PLANTS, METHODS, BUCK_FS, BUCK_DELAY, MOTOR_FS_RANGE, MOTOR_DELAYS, EXTRA_DELAY_MAX, W_MAX_ROOTS,
  defaultSettingsFor, designDirectZ, polePlaces, conjugateError, verdictWarning,
} from "./m4-core.js";
import { SIM_LIMITS, SIM_SETTING_KEYS, defaultSimSettings, checkSimSettings, simulateDirectZ } from "./m4-sim.js";

export const FORMAT = "pcl-control-lab-m4";
export const SCHEMA = FORMAT;
export const VERSION = 1;
export const MODULE = "M4";
export const CASES = Object.freeze([0]);
export const TABLE_VERSION = 1;
export const MAX_FILE = 100000;
export const MAX_NOTES = 8000;
const BIG_FILE = 200000;   // M1's envelope cap, so oversized M1 files report "wrong-module" instead of "big"
export const TOLERANCE = Object.freeze({ relative: 1e-8, absolute: 1e-9 });

export const LIMITS = Object.freeze({
  buck: Object.freeze({
    fs: Object.freeze([BUCK_FS, BUCK_FS]),
    delay: Object.freeze([BUCK_DELAY, BUCK_DELAY]),
    duration: SIM_LIMITS.buck.duration,
    ref: SIM_LIMITS.buck.ref,
  }),
  motor: Object.freeze({
    fs: MOTOR_FS_RANGE,
    delay: Object.freeze([0, 1]),
    duration: SIM_LIMITS.motor.duration,
    ref: SIM_LIMITS.motor.ref,
  }),
  wGain: Object.freeze([1e-6, 1e9]),
  wFreq: Object.freeze([1e-3, 1e7]),
  wMaxRoots: W_MAX_ROOTS,
  observer: Object.freeze([-0.9999, 0.9999]),
  extraDelay: Object.freeze([0, EXTRA_DELAY_MAX]),
  plantGainScale: SIM_LIMITS.plantGainScale,
  plantTauScale: SIM_LIMITS.plantTauScale,
  subSamples: SIM_LIMITS.subSamples,
  seed: SIM_LIMITS.seed,
  maxSamples: SIM_LIMITS.maxSamples,
});

export const OTHER_MODULES = Object.freeze({
  "pcl-control-lab-m1": "M1",
  "pcl-control-lab-design-delivery": "M1",
  "pcl-control-lab-analyzer-delivery": "M1",
  "pcl-control-lab-delivery": "M1",
  "pcl-control-lab-design": "M1",
  "pcl-control-lab-analyzer": "M1",
  "pcl-control-lab": "M1",
  "pcl-control-lab-m2": "M2",
  "pcl-control-lab-m3": "M3",
});
export const moduleOfFormat = f => (typeof f === "string" && Object.hasOwn(OTHER_MODULES, f) ? OTHER_MODULES[f] : null);

export const MESSAGES = Object.freeze({
  big: `the file is not text, or longer than ${MAX_FILE} characters`,
  json: "the file is not JSON",
  "wrong-module": "this is a file of another module (M1, M2 or M3), not of M4: open it on that module's page",
  format: `this is not an M4 file (format ${FORMAT})`,
  version: `this M4 file has a version this page does not read (it reads version ${VERSION})`,
  module: `this file does not say module ${MODULE}`,
  case: `this M4 file is not for case 0 of table version ${TABLE_VERSION}, the only case M4 runs`,
  keys: "the file has fields an M4 file does not have, or lacks some",
  created: "the file's date is not a full UTC time (ISO 8601, ending in Z)",
  settings: "the file's settings are missing, of the wrong type or out of range",
  notes: `the notes are not text, or longer than ${MAX_NOTES} characters`,
  design: "the file's design results are missing or malformed",
  simulation: "the file's simulation results are missing or malformed",
  stale: "this M4 file comes from a development version of the page, before the simulation recorded the commands outside the actuator's range (outOfRangeSamples): its results cannot be checked. Open the M4 page, enter the same settings, run the design again and save a new file",
});

const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = v => typeof v === "number" && Number.isFinite(v);
const orNull = v => v === null || finite(v);
const num = v => (finite(v) ? v : null);
const within = (v, [lo, hi]) => finite(v) && v >= lo && v <= hi;
const sameKeys = (o, keys) => Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));

const METHOD_KEYS = Object.freeze({
  "w-plane": Object.freeze(["wGain", "wIntegrator", "wZeros", "wPoles"]),
  "pole-placement": Object.freeze(["poles", "integrator", "observer", "twoDof"]),
  "deadbeat": Object.freeze(["rippleFree", "extraDelay"]),
});

// Strict validation of M4 settings (design + sim).
export function checkSettings(s) {
  const bad = why => ({ ok: false, settings: null, error: `m4-delivery: ${why}` });
  if (!object(s)) return bad("the settings are not an object");
  if (!PLANTS.includes(s.plant)) return bad(`plant must be one of ${PLANTS.join(", ")}`);
  if (!METHODS.includes(s.method)) return bad(`method must be one of ${METHODS.join(", ")}`);

  const expectedKeys = ["plant", "method", "fs", "delay", ...METHOD_KEYS[s.method], "sim"];
  if (!sameKeys(s, expectedKeys)) return bad(`settings keys for ${s.method} must be exactly ${expectedKeys.join(", ")}`);

  if (s.plant === "buck") {
    if (s.fs !== BUCK_FS) return bad(`buck fs must be ${BUCK_FS} Hz`);
    if (s.delay !== BUCK_DELAY) return bad(`buck delay must be ${BUCK_DELAY}`);
  } else {
    if (!within(s.fs, LIMITS.motor.fs)) return bad(`motor fs must be in [${LIMITS.motor.fs[0]}, ${LIMITS.motor.fs[1]}] Hz`);
    if (!MOTOR_DELAYS.includes(s.delay)) return bad(`motor delay must be one of ${MOTOR_DELAYS.join(", ")}`);
  }

  const clean = { plant: s.plant, method: s.method, fs: s.fs, delay: s.delay };

  if (s.method === "w-plane") {
    if (!within(s.wGain, LIMITS.wGain)) return bad(`wGain must be in [${LIMITS.wGain[0]}, ${LIMITS.wGain[1]}]`);
    if (typeof s.wIntegrator !== "boolean") return bad("wIntegrator must be a boolean");
    for (const key of ["wZeros", "wPoles"]) {
      const arr = s[key];
      if (!Array.isArray(arr) || arr.length > LIMITS.wMaxRoots) return bad(`${key} must be an array of at most ${LIMITS.wMaxRoots} numbers`);
      if (!arr.every(f => within(f, LIMITS.wFreq))) return bad(`each entry in ${key} must be in [${LIMITS.wFreq[0]}, ${LIMITS.wFreq[1]}] Hz`);
    }
    if (s.wZeros.length > s.wPoles.length + (s.wIntegrator ? 1 : 0)) {
      return bad("w-plane controller must be proper");
    }
    clean.wGain = s.wGain;
    clean.wIntegrator = s.wIntegrator;
    clean.wZeros = s.wZeros.slice();
    clean.wPoles = s.wPoles.slice();
  } else if (s.method === "pole-placement") {
    if (!Array.isArray(s.poles) || s.poles.length > 8) return bad("poles must be an array of at most 8 { re, im } roots");
    const cleanPoles = [];
    for (const p of s.poles) {
      if (!object(p) || !sameKeys(p, ["re", "im"]) || !finite(p.re) || !finite(p.im)) return bad("each pole must be { re, im } with finite numbers");
      if (Math.hypot(p.re, p.im) > 10) return bad("pole magnitude out of range");
      cleanPoles.push({ re: p.re, im: p.im });
    }
    if (typeof s.integrator !== "boolean") return bad("integrator must be a boolean");
    if (!within(s.observer, LIMITS.observer)) return bad(`observer must be in [${LIMITS.observer[0]}, ${LIMITS.observer[1]}]`);
    if (typeof s.twoDof !== "boolean") return bad("twoDof must be a boolean");
    // what designDirectZ would refuse, refused here: parse() never accepts a file that verify() cannot recompute
    let places;
    try { places = polePlaces(s.plant, { fs: s.fs, delay: s.delay, integrator: s.integrator }); } catch (e) { return bad(String(e && e.message || e)); }
    if (cleanPoles.length > places) return bad(`${cleanPoles.length} poles for ${places} places (this plant, delay and integrator)`);
    const conj = conjugateError(cleanPoles);
    if (conj) return bad(conj);
    clean.poles = cleanPoles;
    clean.integrator = s.integrator;
    clean.observer = s.observer;
    clean.twoDof = s.twoDof;
  } else {
    if (typeof s.rippleFree !== "boolean") return bad("rippleFree must be a boolean");
    if (!(Number.isInteger(s.extraDelay) && within(s.extraDelay, LIMITS.extraDelay))) {
      return bad(`extraDelay must be an integer in [${LIMITS.extraDelay[0]}, ${LIMITS.extraDelay[1]}]`);
    }
    clean.rippleFree = s.rippleFree;
    clean.extraDelay = s.extraDelay;
  }

  if (!object(s.sim) || !sameKeys(s.sim, SIM_SETTING_KEYS)) {
    return bad(`sim must have exactly keys ${SIM_SETTING_KEYS.join(", ")}`);
  }
  const simChk = checkSimSettings(s.plant, s.sim, s.fs);
  if (!simChk.ok) return bad(simChk.error);
  clean.sim = simChk.settings;

  return { ok: true, settings: clean, error: null };
}

// ---- summaries ----

const DESIGN_KEYS = Object.freeze(["structure", "stable", "rho", "fc", "pm", "gm", "gmFreq", "b", "a", "diophantineResidual", "settle", "u0"]);
const METRIC_KEYS = Object.freeze(["final", "error", "overshoot", "settled", "settling", "settlingNote", "peakU"]);
const SIM_RESULT_KEYS = Object.freeze(["diverged", "saturatedSamples", "outOfRangeSamples", "finalY", "peakU", "peakURaw", "u0Actual", "interSampleRipple", "sampleRipple", "metrics"]);
// The development files of version 1 written before outOfRangeSamples: the same summary without it. parse() tells them
// apart ("stale") and never reads their results (no outOfRangeSamples is made up for them).
const STALE_SIM_RESULT_KEYS = Object.freeze(SIM_RESULT_KEYS.filter(k => k !== "outOfRangeSamples"));

export function summarizeDesign(d) {
  if (!object(d)) throw new Error("m4-delivery: design must be an object");
  // Accept either a raw designDirectZ result or an already-summarized object.
  if (object(d.closedLoop) && object(d.controller)) {
    return {
      structure: d.structure,
      stable: d.closedLoop.stable === true,
      rho: num(d.closedLoop.rho),
      fc: num(d.margins?.fc),
      pm: num(d.margins?.pm),
      gm: num(d.margins?.gm),
      gmFreq: num(d.margins?.gmFreq),
      b: d.controller.b.map(v => num(v)),
      a: d.controller.a.map(v => num(v)),
      diophantineResidual: d.polePlacement ? num(d.polePlacement.diophantineResidual) : null,
      settle: d.deadbeat ? d.deadbeat.settle : null,
      u0: d.deadbeat ? num(d.deadbeat.u0) : null,
    };
  }
  if (!sameKeys(d, DESIGN_KEYS)) throw new Error("m4-delivery: malformed design summary");
  return {
    structure: d.structure,
    stable: d.stable === true,
    rho: num(d.rho),
    fc: num(d.fc),
    pm: num(d.pm),
    gm: num(d.gm),
    gmFreq: num(d.gmFreq),
    b: Array.isArray(d.b) ? d.b.map(v => num(v)) : [],
    a: Array.isArray(d.a) ? d.a.map(v => num(v)) : [],
    diophantineResidual: num(d.diophantineResidual),
    settle: d.settle === null ? null : d.settle,
    u0: num(d.u0),
  };
}

export function summarizeSimulation(sim) {
  if (!object(sim)) throw new Error("m4-delivery: simulation must be an object");
  const m = object(sim.metrics) ? sim.metrics : null;
  return {
    diverged: sim.diverged === true,
    saturatedSamples: Number.isInteger(sim.saturatedSamples) ? sim.saturatedSamples : 0,
    outOfRangeSamples: Number.isInteger(sim.outOfRangeSamples) ? sim.outOfRangeSamples : 0,
    finalY: num(sim.finalY),
    peakU: num(sim.peakU),
    peakURaw: num(sim.peakURaw),
    u0Actual: num(sim.u0Actual),
    interSampleRipple: num(sim.interSampleRipple),
    sampleRipple: num(sim.sampleRipple),
    metrics: m && {
      final: num(m.final),
      error: num(m.error),
      overshoot: num(m.overshoot),
      settled: m.settled === true,
      settling: num(m.settling),
      settlingNote: m.settlingNote === "half" || m.settlingNote === "band" ? m.settlingNote : null,
      peakU: num(m.peakU),
    },
  };
}

// ---- recomputation on Case 0 ----

export function compute(settings) {
  const c = checkSettings(settings);
  if (!c.ok) throw new Error(c.error);
  const s = c.settings;
  const { sim, ...designSettings } = s;
  const designRaw = designDirectZ(designSettings);
  const simRaw = simulateDirectZ(designRaw, sim);
  return {
    design: summarizeDesign(designRaw),
    simulation: summarizeSimulation(simRaw),
    raw: { design: designRaw, simulation: simRaw },
  };
}

// ---- file naming & building ----

const validCase = (caseId, casesVersion) => Number.isInteger(caseId) && CASES.includes(caseId) && casesVersion === TABLE_VERSION;

export const fileNameOf = (caseId, now = new Date()) => {
  const p = n => String(n).padStart(2, "0");
  const tag = Number.isInteger(caseId) && caseId >= 0 ? `case${caseId}-` : "";
  return `m4-${tag}${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
};

function completeSettings(raw) {
  if (!object(raw)) return raw;
  const plant = raw.plant ?? "buck";
  const method = raw.method ?? "w-plane";
  if (!PLANTS.includes(plant) || !METHODS.includes(method)) return raw;
  const def = defaultSettingsFor(plant, method);
  const defSim = defaultSimSettings(plant);
  const merged = { ...def, ...raw, sim: object(raw.sim) ? { ...defSim, ...raw.sim } : (raw.sim === undefined ? defSim : raw.sim) };
  // Normalize pole numbers to { re, im } if caller passed plain numbers.
  if (method === "pole-placement" && Array.isArray(merged.poles)) {
    merged.poles = merged.poles.map(p => (finite(p) ? { re: p, im: 0 } : p));
  }
  return merged;
}

export function build({ caseId = 0, settings = {}, notes = "", design, simulation, now = new Date() } = {}) {
  const fail = error => ({ ok: false, text: null, fileName: null, data: null, error: String(error && error.message || error) });
  try {
    if (!validCase(caseId, TABLE_VERSION)) return fail(`m4-delivery: M4 runs case ${CASES.join(", ")} only, not ${caseId}`);
    if (typeof notes !== "string" || notes.length > MAX_NOTES) return fail(`m4-delivery: the notes are text of at most ${MAX_NOTES} characters`);
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) return fail("m4-delivery: now is not a date");
    const c = checkSettings(completeSettings(settings));
    if (!c.ok) return fail(c.error);
    const got = compute(c.settings);
    const data = {
      format: FORMAT,
      version: VERSION,
      module: MODULE,
      created: now.toISOString(),
      caseId,
      casesVersion: TABLE_VERSION,
      settings: c.settings,
      notes,
      design: design === undefined ? got.design : summarizeDesign(design),
      simulation: simulation === undefined ? got.simulation : summarizeSimulation(simulation),
    };
    const text = JSON.stringify(data, null, 2) + "\n";
    const back = parse(text);
    if (!back.ok) return fail(`m4-delivery: the file would not be read back (${back.why}: ${back.error}${back.detail ? ": " + back.detail : ""})`);
    return { ok: true, text, fileName: fileNameOf(caseId, now), data: back.data, error: null };
  } catch (e) {
    return fail(e);
  }
}

// ---- strict parsing ----

const TOP_KEYS = Object.freeze(["format", "version", "module", "created", "caseId", "casesVersion", "settings", "notes", "design", "simulation"]);
const ISO_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;
function strictCreated(v) {
  const m = typeof v === "string" ? ISO_UTC.exec(v) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return +m[1] >= 1000 && d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[4] < 24 && +m[5] < 60 && +m[6] < 60;
}

function cleanDesignSummary(d) {
  if (!object(d) || !sameKeys(d, DESIGN_KEYS)) return null;
  if (d.structure !== "1-dof" && d.structure !== "2-dof") return null;
  if (typeof d.stable !== "boolean") return null;
  if (!["rho", "fc", "pm", "gm", "gmFreq", "diophantineResidual", "u0"].every(k => orNull(d[k]))) return null;
  if (!(d.settle === null || (Number.isInteger(d.settle) && d.settle >= 1 && d.settle <= 20))) return null;
  if (!Array.isArray(d.b) || d.b.length < 1 || d.b.length > 41 || !d.b.every(finite)) return null;
  if (!Array.isArray(d.a) || d.a.length < 1 || d.a.length > 41 || !d.a.every(finite)) return null;
  return {
    structure: d.structure,
    stable: d.stable,
    rho: d.rho,
    fc: d.fc,
    pm: d.pm,
    gm: d.gm,
    gmFreq: d.gmFreq,
    b: d.b.slice(),
    a: d.a.slice(),
    diophantineResidual: d.diophantineResidual,
    settle: d.settle,
    u0: d.u0,
  };
}

// stale: check the summary of a development file (STALE_SIM_RESULT_KEYS) instead, only to recognize it
function cleanSimSummary(r, { stale = false } = {}) {
  if (!object(r) || !sameKeys(r, stale ? STALE_SIM_RESULT_KEYS : SIM_RESULT_KEYS)) return null;
  if (typeof r.diverged !== "boolean") return null;
  if (!Number.isInteger(r.saturatedSamples) || r.saturatedSamples < 0) return null;
  if (!stale && (!Number.isInteger(r.outOfRangeSamples) || r.outOfRangeSamples < 0)) return null;
  if (!["finalY", "peakU", "peakURaw", "u0Actual", "interSampleRipple", "sampleRipple"].every(k => orNull(r[k]))) return null;
  if (r.diverged && (r.finalY !== null || r.metrics !== null)) return null;
  let metrics = null;
  if (r.metrics !== null) {
    const m = r.metrics;
    if (!object(m) || !sameKeys(m, METRIC_KEYS)) return null;
    if (typeof m.settled !== "boolean") return null;
    if (!(m.settlingNote === null || m.settlingNote === "half" || m.settlingNote === "band")) return null;
    if (!["final", "error", "overshoot", "settling", "peakU"].every(k => orNull(m[k]))) return null;
    metrics = Object.fromEntries(METRIC_KEYS.map(k => [k, m[k]]));
  }
  if (stale) return true;
  return {
    diverged: r.diverged,
    saturatedSamples: r.saturatedSamples,
    outOfRangeSamples: r.outOfRangeSamples,
    finalY: r.finalY,
    peakU: r.peakU,
    peakURaw: r.peakURaw,
    u0Actual: r.u0Actual,
    interSampleRipple: r.interSampleRipple,
    sampleRipple: r.sampleRipple,
    metrics,
  };
}

export function parse(text) {
  const no = (why, extra = {}) => ({ ok: false, why, error: MESSAGES[why], ...extra });
  const otherModule = d => {
    if (!object(d) || d.format === FORMAT) return null;
    return moduleOfFormat(d.format) ?? (["M1", "M2", "M3"].includes(d.module) ? d.module : null);
  };
  if (typeof text !== "string") return no("big");
  if (text.length > MAX_FILE) {
    if (text.length <= BIG_FILE) {
      let other = null;
      try { other = JSON.parse(text); } catch { /* not JSON: too big */ }
      const m = otherModule(other);
      if (m) return no("wrong-module", { module: m });
    }
    return no("big");
  }
  let data;
  try { data = JSON.parse(text); } catch { return no("json"); }
  if (!object(data)) return no("format");
  const m = otherModule(data);
  if (m) return no("wrong-module", { module: m });
  if (data.format !== FORMAT) return no("format");
  if (data.version !== VERSION) return no("version");
  if (data.module !== MODULE) return no("module");
  if (!sameKeys(data, TOP_KEYS)) return no("keys");
  if (!validCase(data.caseId, data.casesVersion)) return no("case");
  if (!strictCreated(data.created)) return no("created");
  // A development file of version 1 from before outOfRangeSamples: well formed in the old shape, never read as results.
  // The page may offer to start over from its settings (when they still pass) and notes, recomputing everything.
  if (cleanDesignSummary(data.design) && cleanSimSummary(data.simulation, { stale: true })) {
    const old = checkSettings(data.settings);
    const notes = typeof data.notes === "string" && data.notes.length <= MAX_NOTES ? data.notes : null;
    const extra = { settings: old.ok ? old.settings : null, notes, created: data.created };
    if (!old.ok) extra.detail = old.error;
    return no("stale", extra);
  }
  const s = checkSettings(data.settings);
  if (!s.ok) return no("settings", { detail: s.error });
  if (typeof data.notes !== "string" || data.notes.length > MAX_NOTES) return no("notes");
  const design = cleanDesignSummary(data.design);
  if (!design) return no("design");
  const simulation = cleanSimSummary(data.simulation);
  if (!simulation) return no("simulation");
  return {
    ok: true,
    data: {
      format: FORMAT,
      version: VERSION,
      module: MODULE,
      created: data.created,
      caseId: data.caseId,
      casesVersion: data.casesVersion,
      settings: s.settings,
      notes: data.notes,
      design,
      simulation,
    },
  };
}

// ---- comparison & verification ----

const near = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) <= TOLERANCE.relative * Math.max(Math.abs(a), Math.abs(b)) + TOLERANCE.absolute);

export function compare(recorded, got) {
  const diffs = [];
  const dA = recorded.design, dB = got.design;
  for (const k of ["structure", "stable", "settle"]) if (dA[k] !== dB[k]) diffs.push(`design.${k}`);
  for (const k of ["rho", "fc", "pm", "gm", "gmFreq", "diophantineResidual", "u0"]) if (!near(dA[k], dB[k])) diffs.push(`design.${k}`);
  for (const k of ["b", "a"]) {
    if (dA[k].length !== dB[k].length || dA[k].some((v, i) => !near(v, dB[k][i]))) diffs.push(`design.${k}`);
  }

  const sA = recorded.simulation, sB = got.simulation;
  for (const k of ["diverged", "saturatedSamples", "outOfRangeSamples"]) if (sA[k] !== sB[k]) diffs.push(`simulation.${k}`);
  for (const k of ["finalY", "peakU", "peakURaw", "u0Actual", "interSampleRipple", "sampleRipple"]) if (!near(sA[k], sB[k])) diffs.push(`simulation.${k}`);
  if ((sA.metrics === null) !== (sB.metrics === null)) diffs.push("simulation.metrics");
  else if (sA.metrics) {
    for (const k of ["final", "error", "overshoot", "settling", "peakU"]) if (!near(sA.metrics[k], sB.metrics[k])) diffs.push(`simulation.metrics.${k}`);
    for (const k of ["settled", "settlingNote"]) if (sA.metrics[k] !== sB.metrics[k]) diffs.push(`simulation.metrics.${k}`);
  }
  return diffs;
}

export function verify(parsed) {
  const data = object(parsed) && parsed.ok === true && object(parsed.data) ? parsed.data : parsed;
  const fail = (diff, error, why = null) => ({ ok: false, matches: false, diffs: [diff], recomputed: null, warnings: [], why, error: String(error && error.message || error) });
  let clean;
  try { clean = parse(JSON.stringify(data)); } catch (e) { return fail("file", e); }
  if (!clean.ok) return fail("file", `${clean.why}: ${clean.error}`, clean.why);
  const d = clean.data;
  let got;
  try { got = compute(d.settings); } catch (e) { return fail("recompute", e); }
  const recomputed = { design: got.design, simulation: got.simulation };
  const diffs = compare(d, recomputed);
  // the recomputed design's and simulation's own warnings (marginal or requested poles on the circle, ringing, hidden
  // modes, a clipped PWM...), then the verdicts, without repeats
  const warnings = [];
  const add = w => { if (typeof w === "string" && !warnings.includes(w)) warnings.push(w); };
  (got.raw.design.warnings || []).forEach(add);
  (got.raw.simulation.warnings || []).forEach(add);
  if (!recomputed.design.stable) add(verdictWarning(got.raw.design.closedLoop));
  if (recomputed.simulation.diverged) add("simulation diverged");
  if (d.settings.sim.noise) add("simulation ran with noise on: draws may differ across engines in the last digits");
  return { ok: true, matches: diffs.length === 0, diffs, recomputed, warnings, why: null, error: null };
}
