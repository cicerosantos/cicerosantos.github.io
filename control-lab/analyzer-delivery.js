// The analyzer's delivery file (/control-lab/analyzer/), with no page in it (tests/control_lab/test_analyzer_delivery.py runs it in node): what a student exports
// and a teacher opens. It is JSON, a kind of its own (FORMAT, not the simulator's: each page refuses the other's with its own reason): the plant, the settings
// of the test (the list of frequencies with their amplitudes, the window, the periods per point, the wait, what it is measured over, the ADC's quantization, the
// noise and its seed), the measured points, and the fit (its structure, its start values, its results and its verdict) when there is one. Opening a file is the
// user's act (the button, the file chosen): the page fills the form from it, measures again with ITS settings (deterministic with the seed), fits again with ITS
// structure and start values, and says whether the points and the fit are the file's: comparePoints() and compareFit(). A file only says what to measure; the
// plant's numbers are the table's for the file's case (cases.js caseSpec). Nothing from the address is ever run, and a file is never kept between visits.
// The version (m1-case.js): 2 carries the case { caseId, casesVersion } the points were measured on, and the page measures again on that case's plant; 1 (before the
// table) has none and is case 0, the plant of before. A 2 without a valid case, or a 1 with one, is refused ("case").
// A 2 carries too the hash of its case's plant (m1-delivery.js caseHash, "plantHash"), refused as "plant" when it is not 8 hex digits: a file whose case number alone
// was changed (4 to 1) still carries case 4's, and plantHashOk says so even when the run on case 1's plant gives the same points (every point rejected as small).
import { LAB_VERSION, ANALYZER_FORMAT, FORMAT as SIMULATOR_FORMAT } from "./delivery.js";
import { checkSettings } from "./analyzer-core.js";
import { CASES_VERSION } from "./cases.js";
import { FILE_VERSION, LEGACY_FILE_VERSION, fileIdentity, validIdentity } from "./m1-case.js";
import { caseHash } from "./m1-delivery.js";

export const FORMAT = ANALYZER_FORMAT;
export const VERSION = FILE_VERSION;
export const LEGACY_VERSION = LEGACY_FILE_VERSION;
export const MAX_FILE = 100000;   // characters of a file the page reads (40 points and a fit are about 10000)
const REASONS = ["saturated", "zero", "small"];   // why a point is rejected (analyzer-core.js)
const START = ["k", "f0", "q", "zero", "delay"];  // the fit's numbers: gain, the pair of poles, the optional zero (Hz) and delay (s)
const NAMES = new Set(["k", "pairs.0.f0", "pairs.0.q", "zeros.0", "delay"]);   // what core/fit.js calls the parameters it lists (atBound, poorlyDetermined)

// The tolerances. The measurement is deterministic with the seed, and in one engine a run gives the file's numbers to the last bit. Another engine may differ:
// Math.exp, sin, cos, sinh, cosh, log1p (the circuit's intervals) and log (the noise) are left by ECMAScript to the implementation. Measured by perturbing every
// Math function by one ulp, the points moved by at most 1.6e-13 dB and the fit by 2.2e-10 relative: far under the tolerances below. What could exceed them is an
// ADC code flipping, which needs a value within about 1e-10 of a rounding boundary (about 1 file in 1e5, an estimate); one code moved in one sample of a
// window shifts a point by 4.7e-6 dB at 500 Hz, 1.1e-3 dB at 4.5 kHz, 3.4e-3 dB at 10 kHz and 0.016 dB and 0.11 degrees at 15 kHz (0.064 dB and 0.45 degrees with 4 periods).
// Such a flip, though rare, would show up as a reported difference, not as a silent pass: the teacher measures again. The points must agree to 1e-3 dB and 0.01 degrees,
// far under the 0.1 dB and 0.66 degrees of noise the lab calls nominal (a point edited by a visible amount is above them). The fit's parameters follow from the points: relative, 1e-4,
// with 1e-9 absolute for those near zero. The rms is in nepers and radians together: points within the tolerance move it by up to 8e-4 relative, so it is compared
// absolutely, with 2e-4 (1e-3 dB is 1.15e-4 nepers and 0.01 degrees 1.75e-4 radians). The structure, the start values, the verdict and the rejected points are compared exactly.
export const TOLERANCE = { db: 1e-3, deg: 0.01, f: 1e-9, param: 1e-4, floor: 1e-9, rms: 2e-4 };

const finite = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const wrap = d => d - 360 * Math.round(d / 360);   // a phase near 180 may be read as -180 by one engine and +180 by another: the difference goes by the shorter way

// The point as kept: what the table and the fit use, rounded to nothing.
const keepPoint = p => ({ f: p.f, amp: p.amp, db: p.db, deg: p.deg, ok: p.ok, reasons: [...p.reasons] });
// the fit as kept: structure, start and result, in the units of the form's model: Hz for f0 and the zero, seconds for the delay
function keepFit(fit) {
  const { guess, result: r } = fit, p = r.params;
  const flat = (g, zeros, delay) => ({ k: g.k, f0: g.pairs[0].f0, q: g.pairs[0].q, ...(zeros ? { zero: zeros[0] } : {}), ...(delay !== undefined ? { delay } : {}) });
  return { structure: { zero: !!guess.zeros, delay: guess.delay !== undefined }, start: flat(guess, guess.zeros, guess.delay),
           result: { ...flat(p, p.zeros, p.delay), rms: r.rms, ok: r.ok, converged: r.converged, atBound: [...r.atBound], poorlyDetermined: [...r.poorlyDetermined] } };
}

// The file's text. state: { settings (as checkSettings gave it), points (as the worker sent them), fit: { guess, result } or null, plant: { id, name }, caseId,
// casesVersion (the case the points were measured on), now }
export function build({ settings, points, fit, plant, caseId = 0, casesVersion = CASES_VERSION, now = new Date() }) {
  const s = settings;
  if (!validIdentity({ caseId, casesVersion })) throw new RangeError(`no case ${caseId} in version ${casesVersion} of the table`);
  return JSON.stringify({ format: FORMAT, version: VERSION, lab: LAB_VERSION, caseId, casesVersion, plantHash: caseHash(caseId), created: now.toISOString(), plant,
                          settings: { points: s.points.map(p => ({ f: p.f, amp: p.amp })), window: s.window, periods: s.periods, wait: s.wait, input: s.input, quantize: s.quantize, noise: s.noise, seed: s.seed },
                          points: points.map(keepPoint), fit: fit ? keepFit(fit) : null }, null, 2) + "\n";
}

// What a text is as an analyzer delivery: { ok: true, file } with the fields cleaned (only those the page knows, each of its type and within range), or
// { ok: false, why } with why one of "big", "json", "simulator" (a file of the simulator's), "format", "version", "case", "plant", "settings", "points", "fit".
// fs is the plant's sampling frequency (checkSettings' limit on the length of a point's record; 200 kHz in every case of the table). file.caseId, file.casesVersion
// and file.legacy are the file's case.
export function parse(text, fs) {
  if (typeof text !== "string" || text.length > MAX_FILE) return { ok: false, why: "big" };
  let data;
  try { data = JSON.parse(text); } catch (error) { return { ok: false, why: "json" }; }
  if (!object(data)) return { ok: false, why: "format" };
  if (data.format === SIMULATOR_FORMAT) return { ok: false, why: "simulator" };
  if (data.format !== FORMAT) return { ok: false, why: "format" };
  if (data.version !== VERSION && data.version !== LEGACY_VERSION) return { ok: false, why: "version" };
  const id = fileIdentity(data);
  if (!id) return { ok: false, why: "case" };
  if (!object(data.plant) || data.plant.id !== "buck") return { ok: false, why: "plant" };
  // a string of 8 hex digits: the type first (["<hash>"] would pass the regex, an object whose toString is not a function would throw in it)
  if (!id.legacy && (typeof data.plantHash !== "string" || !/^[0-9a-f]{8}$/.test(data.plantHash))) return { ok: false, why: "plant" };
  const s = data.settings;
  if (!object(s) || !Array.isArray(s.points) || !s.points.every(p => object(p) && finite(p.f) && finite(p.amp))) return { ok: false, why: "settings" };
  const checked = checkSettings({ points: s.points.map(p => ({ f: p.f, amp: p.amp })), periods: s.periods, wait: s.wait, window: s.window, input: s.input,
                                  quantize: s.quantize, noise: s.noise, seed: s.seed }, fs);
  if (checked.error || typeof s.quantize !== "boolean" || typeof s.noise !== "boolean" || new Set(s.points.map(p => p.f)).size !== s.points.length) return { ok: false, why: "settings" };
  const settings = checked.settings;
  // one point per frequency of the list, in its order
  if (!Array.isArray(data.points) || data.points.length !== settings.points.length) return { ok: false, why: "points" };
  const points = [];
  for (const p of data.points) {
    if (!object(p) || !finite(p.f) || !finite(p.amp) || !finite(p.db) || !finite(p.deg) || typeof p.ok !== "boolean"
        || !Array.isArray(p.reasons) || !p.reasons.every(r => REASONS.includes(r)) || p.ok !== (p.reasons.length === 0)) return { ok: false, why: "points" };
    points.push(keepPoint(p));
  }
  const fit = data.fit === null || data.fit === undefined ? null : cleanFit(data.fit);
  if (fit === undefined) return { ok: false, why: "fit" };
  return { ok: true, file: { lab: typeof data.lab === "string" ? data.lab.slice(0, 60) : "", created: typeof data.created === "string" ? data.created.slice(0, 40) : "",
                             caseId: id.caseId, casesVersion: id.casesVersion, legacy: id.legacy, plantHash: id.legacy ? null : data.plantHash, plant: { id: "buck" }, settings, points, fit } };
}
// the fit of a file, cleaned; undefined for one that is malformed
function cleanFit(f) {
  if (!object(f) || !object(f.structure) || typeof f.structure.zero !== "boolean" || typeof f.structure.delay !== "boolean" || !object(f.start) || !object(f.result)) return undefined;
  const numbers = (o, extra) => {
    const out = {};
    for (const k of START) {
      const want = k === "zero" ? f.structure.zero : k === "delay" ? f.structure.delay : true;
      if (want !== (o[k] !== undefined)) return null;
      if (want) { if (!finite(o[k])) return null; out[k] = o[k]; }
    }
    for (const k of extra) { if (!finite(o[k])) return null; out[k] = o[k]; }
    return out;
  };
  const start = numbers(f.start, []), result = numbers(f.result, ["rms"]);
  if (!start || !result || !(start.k > 0 && start.f0 > 0 && start.q > 0) || (start.zero !== undefined && !(start.zero > 0)) || (start.delay !== undefined && !(start.delay >= 0))) return undefined;
  const list = a => Array.isArray(a) && a.length <= NAMES.size && a.every(n => NAMES.has(n));
  if (typeof f.result.ok !== "boolean" || typeof f.result.converged !== "boolean" || !list(f.result.atBound) || !list(f.result.poorlyDetermined)) return undefined;
  return { structure: { zero: f.structure.zero, delay: f.structure.delay }, start, result: { ...result, ok: f.result.ok, converged: f.result.converged, atBound: [...f.result.atBound], poorlyDetermined: [...f.result.poorlyDetermined] } };
}

// The fit's start in the form of core/fit.js's guess: { k, pairs: [{ f0, q }], zeros?, delay? }
export const guessOf = start => ({ k: start.k, pairs: [{ f0: start.f0, q: start.q }], ...(start.zero !== undefined ? { zeros: [start.zero] } : {}), ...(start.delay !== undefined ? { delay: start.delay } : {}) });

// The points of a run against the file's: { match, count, differ: [{ f, what: ["f" | "amp" | "db" | "deg" | "ok"] }] } (one entry per point that differs, with its recorded
// frequency). A different number of points differs as a whole (count). A rejected point is its reasons: they are compared as the flag and the list.
export function comparePoints(recorded, got) {
  if (recorded.length !== got.length) return { match: false, count: true, differ: [] };
  const T = TOLERANCE, differ = [];
  recorded.forEach((a, i) => {
    const b = got[i], what = [];
    if (Math.abs(a.f - b.f) > T.f * Math.abs(a.f)) what.push("f");
    if (a.amp !== b.amp) what.push("amp");
    if (!(Math.abs(a.db - b.db) <= T.db)) what.push("db");
    if (!(Math.abs(wrap(a.deg - b.deg)) <= T.deg)) what.push("deg");
    if (a.ok !== b.ok || a.reasons.join() !== b.reasons.join()) what.push("ok");
    if (what.length) differ.push({ f: a.f, what });
  });
  return { match: differ.length === 0, count: false, differ };
}

// The fit of a run against the file's, both as keepFit gives it (or null: no fit): { match, differ: [names] }, names among "fit" (one has it and the other not),
// "structure", "start", "k", "f0", "q", "zero", "delay", "rms", "ok", "converged", "atBound", "poorlyDetermined".
export function compareFit(recorded, got) {
  if (!recorded && !got) return { match: true, differ: [] };
  if (!recorded || !got) return { match: false, differ: ["fit"] };
  const T = TOLERANCE, differ = [], near = (a, b) => Math.abs(a - b) <= T.param * Math.max(Math.abs(a), Math.abs(b)) + T.floor;
  if (recorded.structure.zero !== got.structure.zero || recorded.structure.delay !== got.structure.delay) differ.push("structure");
  if (JSON.stringify(recorded.start) !== JSON.stringify(got.start)) differ.push("start");
  for (const k of START) {
    const a = recorded.result[k], b = got.result[k];
    if ((a === undefined) !== (b === undefined) || (a !== undefined && !near(a, b))) differ.push(k);
  }
  if (!(Math.abs(recorded.result.rms - got.result.rms) <= T.rms)) differ.push("rms");
  for (const k of ["ok", "converged"]) if (recorded.result[k] !== got.result[k]) differ.push(k);
  for (const k of ["atBound", "poorlyDetermined"]) if ([...recorded.result[k]].sort().join() !== [...got.result[k]].sort().join()) differ.push(k);
  return { match: differ.length === 0, differ };
}

// Whether the plant hash a file declares is its case's (a file of version 1 has none: true)
export const plantHashOk = file => file.legacy === true || file.plantHash === caseHash(file.caseId);

// The run on its way and what the worker answers (analyzer.js): job is { id, want } (want: the opened file the run was sent for, or null), or null with none.
// ownAnswer: the answer is the run's (its job, or none: the worker failed to load before any run); checksFile: the finished run is the check of the file awaited
// now (expected), told by the object, never by its settings (A.json and B.json with the same settings are two files).
export const ownAnswer = (job, m) => !!job && (m.job === undefined || m.job === null || m.job === job.id);
export const checksFile = (job, expected) => !!expected && !!job && job.want === expected;

// The fit as the file keeps it, from the page's { guess, result }
export const fitOf = keepFit;
