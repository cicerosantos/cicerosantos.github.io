// The digital filter lab's delivery file, with no page in it (tests/filter_lab/test_delivery.py runs it in node): what a student saves and a teacher
// opens. It is JSON: the Lua code, the knobs' values, the sampling rate, the test amplitude, the reference's coefficients and the result that was
// measured (the sweep's points, how far the two measures are, how far the reference is) with the lab's version. Opening one is the user's act: the
// page puts the code in the editor and measures it again, in the worker (an isolated Web Worker, as for any code typed), and says whether the
// result of THAT measurement is the file's: matchesRun() tells whether the finished measurement is the file's (code, knobs, rate, amplitude,
// reference), compare() whether its numbers are. A file only says what to measure; nothing in it is ever run but through that worker.
import { checkCode, cleanKnobs, FS_RANGE, AMP_RANGE } from "./drafts.js";
import { wrapDeg } from "./dsp.js";

export const FORMAT = "pcl-filter-lab-delivery";
export const VERSION = 1;
// The lab's own version, written by hand: the numbers of one version are not promised to another. Raise it when a change in dsp.js, measure.js,
// the prelude or the engine can change a measured number; a file made in another version says so in the verdict, where a difference shows.
export const LAB_VERSION = "filter-lab 1.0";
export const MAX_FILE = 60000;     // characters of a file the page reads
export const MAX_POINTS = 64;      // points of the sweep a file may carry (the page measures at most 48)
export const MAX_COEFFS = 64;      // coefficients of a reference polynomial (dsp.js's parseCoefficients limit)
// Relative. The measurement is deterministic in one engine, but Math.exp, sin, cos and log are left by ECMAScript to the implementation, so two
// browsers may differ in the last digits; 1e-6 is far above that and far below any change of the filter. Phases are compared as angles (a turn is
// not a difference), with a floor of 1e-9 for the numbers near zero.
export const TOLERANCE = 1e-6;
// The two errors, between the measures and against the reference, are themselves near zero for a filter that agrees with its reference (1e-11 dB):
// the same filter reached by a cascade of sections or by its polynomial differs there in the ninth decimal, which means nothing. Their floor is 1e-6.
export const ERROR_FLOOR = 1e-6;

// the editor holds lines ended by \n only: a file made on Windows has \r\n, and its code must be the editor's to be the one measured
const lines = text => text.replace(/\r\n?/g, "\n");
const finite = v => typeof v === "number" && Number.isFinite(v);
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const numbers = (v, max) => Array.isArray(v) && v.length >= 1 && v.length <= max && v.every(finite);
// A tone the filter silences exactly (Q15 rounds a small output to zero) measures -Infinity dB, which JSON would write as null: the file says "-inf".
const MINUS_INF = "-inf";
const dbs = (v, max) => Array.isArray(v) && v.length >= 1 && v.length <= max && v.every(x => finite(x) || x === MINUS_INF);
const pair = v => (object(v) && finite(v.db) && finite(v.deg) ? { db: v.db, deg: v.deg } : null);

// The file's text. state: { code, knobs: { name: value }, fs, amp, reference: { b: [..], a: [..] } | null, result, now }
// result: { verdict, sweep: { f, db, deg } | null, agree: { db, deg } | null, refError: { db, deg } | null }
export function build({ code, knobs, fs, amp, reference, result, now = new Date() }) {
  if (result?.sweep) result = { ...result, sweep: { ...result.sweep, db: result.sweep.db.map(v => (v === -Infinity ? MINUS_INF : v)) } };
  return JSON.stringify({ format: FORMAT, version: VERSION, lab: LAB_VERSION, created: now.toISOString(), code, knobs, fs, amp, reference, result }, null, 2) + "\n";
}

// What a text is as a delivery: { ok: true, file } with the fields cleaned (only those the page knows, each of its type and within range), or
// { ok: false, why } with why one of "big", "json", "format", "version", "code", "settings", "reference", "result".
export function parse(text) {
  if (typeof text !== "string" || text.length > MAX_FILE) return { ok: false, why: "big" };
  let data;
  try { data = JSON.parse(text); } catch (error) { return { ok: false, why: "json" }; }
  if (!object(data) || data.format !== FORMAT) return { ok: false, why: "format" };
  if (data.version !== VERSION) return { ok: false, why: "version" };
  if (typeof data.code !== "string" || checkCode(data.code)) return { ok: false, why: "code" };   // the editor's own limits: size, lines, a line's length
  if (!finite(data.fs) || data.fs < FS_RANGE[0] || data.fs > FS_RANGE[1] || !finite(data.amp) || data.amp < AMP_RANGE[0] || data.amp > AMP_RANGE[1]) return { ok: false, why: "settings" };
  let reference = null;
  if (data.reference !== null) {
    const r = data.reference;
    if (!object(r) || !numbers(r.b, MAX_COEFFS) || !numbers(r.a, MAX_COEFFS)) return { ok: false, why: "reference" };
    reference = { b: [...r.b], a: [...r.a] };
  }
  const r = data.result;
  if (!object(r) || typeof r.verdict !== "string" || r.verdict.length > 20) return { ok: false, why: "result" };
  let sweep = null;
  if (r.sweep !== null) {
    const s = r.sweep;
    if (!object(s) || !numbers(s.f, MAX_POINTS) || !dbs(s.db, MAX_POINTS) || !numbers(s.deg, MAX_POINTS) || s.db.length !== s.f.length || s.deg.length !== s.f.length) return { ok: false, why: "result" };
    sweep = { f: [...s.f], db: s.db.map(v => (v === MINUS_INF ? -Infinity : v)), deg: [...s.deg] };
  }
  const result = { verdict: r.verdict, sweep, agree: pair(r.agree), refError: pair(r.refError) };
  return { ok: true, file: { lab: typeof data.lab === "string" ? data.lab.slice(0, 60) : "", created: typeof data.created === "string" ? data.created.slice(0, 40) : "",
                             code: lines(data.code), knobs: cleanKnobs(data.knobs), fs: data.fs, amp: data.amp, reference, result } };
}

// -Infinity (a silent tone) is only the same as itself
const near = (a, b, floor = 1e-9) => a === b || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= TOLERANCE * Math.max(Math.abs(a), Math.abs(b)) + floor);
const nearDeg = (a, b, floor = 1e-9) => Math.abs(wrapDeg(a - b)) <= TOLERANCE * 360 + floor;

// The result of a measurement against the file's: { match, differ: [names] }, the names among "verdict", "sweep", "agree", "reference".
export function compare(recorded, got) {
  const differ = [];
  if (recorded.verdict !== got.verdict) differ.push("verdict");
  const a = recorded.sweep, b = got.sweep;
  if (!a !== !b || (a && (a.f.length !== b.f.length || a.f.some((f, i) => !near(f, b.f[i]) || !near(a.db[i], b.db[i]) || !nearDeg(a.deg[i], b.deg[i]))))) differ.push("sweep");
  const same = (x, y) => (!x && !y) || (x && y && near(x.db, y.db, ERROR_FLOOR) && nearDeg(x.deg, y.deg, ERROR_FLOOR));
  if (!same(recorded.agree, got.agree)) differ.push("agree");
  if (!same(recorded.refError, got.refError)) differ.push("reference");
  return { match: differ.length === 0, differ };
}

// Whether a finished measurement is the one a file asked for: the same code, rate, amplitude, knobs (by name) and reference. want is the file as parse
// gave it; used is what the page measured: { code, fs, amp, knobs, reference }. A measurement that was already running when the file was opened is not it.
export function matchesRun(want, used) {
  const keys = o => Object.keys(o).sort();
  const sameKnobs = (a, b) => keys(a).length === keys(b).length && keys(a).every((k, i) => k === keys(b)[i] && a[k] === b[k]);
  const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const ref = (a, b) => (!a && !b) || !!(a && b && sameList(a.b, b.b) && sameList(a.a, b.a));
  return want.code === used.code && want.fs === used.fs && want.amp === used.amp && sameKnobs(want.knobs, used.knobs) && ref(want.reference, used.reference);
}

// the code of a .lua file: the editor's own limits, nothing else (a .lua is only the code)
export const parseLua = text => (typeof text === "string" && !checkCode(text) ? { ok: true, code: lines(text) } : { ok: false, why: "code" });
