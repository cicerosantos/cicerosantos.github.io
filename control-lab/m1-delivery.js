// The combined delivery file of module M1, with no page in it (tests/control_lab/test_m1_delivery.py runs it in node): one envelope with the three parts
// the student makes on the three pages (the design, the analyzer's measurement and fit, the simulator's run), each part being the page's own delivery file as it
// is (design-delivery.js, analyzer-delivery.js, delivery.js), so each page reads its part with the parse it already has. The envelope only says which parts are
// there, when each was saved, against which plant, and for which case of the M1 table. A teacher opens the one file on each page; each page redoes its own part
// (no page runs another's engine) on the TABLE's plant of the part's case (cases.js), never on numbers the file declares, and says whether it matches. The files
// of one page alone still open, as before (the other modules' files are of that kind).
// The case (m1-case.js). Version 2 of the envelope says { caseId, casesVersion }, and so does each part's file, so that a page knows the case from its part alone;
// the envelope and each part must say the same, and a version 2 without a case, with one that is not in the table or with parts of another case is refused ("case").
// Version 1 (before the table) says none: it is read as before, each part with its own case (a page's file of version 1 is case 0), and its sets are warned of
// (caseWarnings) rather than refused, so that an old file still opens. The lab's version (delivery.js LAB_VERSION) is not raised by the case: case 0 is the plant
// of before bit for bit, and what a case changes is in the case and the table's version, which the file carries.
// Nothing here is a signature: the plant hash tells the parts are made for different plants, and the id is a short reference to print on the sheets; both
// are made from the file's text, which anyone can write again. What the file proves is that each part, run again on its case's plant, gives what it says.
import { CASES, CASES_VERSION, caseParams, getCase } from "./cases.js";
import { FILE_VERSION, LEGACY_FILE_VERSION, fileIdentity, validIdentity, sameCase, tablePlant, caseOfParams } from "./m1-case.js";

export const FORMAT = "pcl-control-lab-m1";
export const VERSION = FILE_VERSION;
export const LEGACY_VERSION = LEGACY_FILE_VERSION;
export const MODULE = "M1";
export const PARTS = ["design", "analyzer", "simulator"];
export const PAGES = { design: "/control-lab/design/", analyzer: "/control-lab/analyzer/", simulator: "/control-lab/" };
export const MAX_FILE = 200000;   // characters of an envelope: lab-files.js reads 200000 bytes at most
// the lab's plant of before: case 0 of the table (design-plant.js's LAB holds the same numbers; tests/control_lab/test_m1_delivery.py holds the three equal)
export const LAB_PLANT = Object.freeze(caseParams(0));
const PLANT_KEYS = ["vin", "vout", "load", "L", "rl", "ron", "C", "esr", "fsw", "dt"];

const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
// a plant hash as the files write it: a string of 8 hex digits (an array holding one, or an object with a toString, is not one: the regex is never given them)
export const isHash = v => typeof v === "string" && /^[0-9a-f]{8}$/.test(v);
// 32 bits of FNV-1a over a text, in 8 hex digits: a reference, not a security
export function short(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}
// SHA-256 (FIPS 180-4) of a text's UTF-8 bytes, in 64 hex digits; synchronous (WebCrypto's digest is async), for an identity that must not collide by chance
const K256 = new Uint32Array(64);
{
  const frac = x => Math.floor((x - Math.floor(x)) * 2 ** 32) >>> 0;
  for (let n = 2, i = 0; i < 64; n++) { let p = true; for (let d = 2; d * d <= n; d++) if (n % d === 0) { p = false; break; } if (p) K256[i++] = frac(Math.cbrt(n)); }
}
export function sha256(text) {
  const bytes = new TextEncoder().encode(String(text)), len = bytes.length, total = ((len + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(total);
  m.set(bytes); m[len] = 0x80;
  const bits = len * 8, dv = new DataView(m.buffer);
  dv.setUint32(total - 8, Math.floor(bits / 2 ** 32)); dv.setUint32(total - 4, bits >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]), w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + 4 * i);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) >>> 0; });
  }
  return [...H].map(v => v.toString(16).padStart(8, "0")).join("");
}
// the plant a part was made for: its parameters (to 12 digits) and the modulator, and, for a design made on the analyzer's fit, the fit (k, f0, Q, the zero, the
// delay, what it was measured over): a fitted plant is not the lab's, whatever parameters sit beside it
const digits = v => (v === undefined || v === null ? "-" : String(Number(Number(v).toPrecision(12))));
export const plantHash = (p, fit = null) => short(PLANT_KEYS.map(k => digits(p[k])).join("|") + "|" + p.modulator + (fit ? "|fit|" + [fit.k, fit.f0, fit.q, fit.zero, fit.delay].map(digits).join("|") + "|" + fit.input : ""));
// The hash of a case's plant (the table's numbers at the case's initial operating point): what the analyzer's and the simulator's parts of that case carry
export const caseHash = caseId => plantHash(caseParams(caseId));
export const LAB_HASH = caseHash(0);
// The hashes of every operating point of a case the table allows (each Vin of its switches with each load: the initial one and the corners), the ones a design of
// source "lab" of that case can carry (computedHash). A Set.
const hashSets = new Map();
export function caseHashes(caseId) {
  if (!hashSets.has(caseId)) {
    const c = getCase(caseId), base = caseParams(caseId), set = new Set([plantHash(base)]);
    for (const vin of c.commands.vin) for (const load of c.commands.load) set.add(plantHash({ ...base, vin, load }));
    hashSets.set(caseId, set);
  }
  return hashSets.get(caseId);
}
let byHash = null;
// Which case of the table a plant hash is (the hash of its plant at one of its operating points), or null: "the parameters of case 9" on the sheet
export function caseOfHash(hash) {
  if (!byHash) { byHash = new Map(); for (const c of CASES) for (const h of caseHashes(c.case)) if (!byHash.has(h)) byHash.set(h, c.case); }
  return byHash.has(hash) ? byHash.get(hash) : null;
}
// The case a part's file is for (m1-case.js fileIdentity, on the file's own fields): { caseId, casesVersion, legacy }, or null for a file with no valid case
export const partIdentity = file => (object(file) && (file.version === LEGACY_VERSION || file.version === VERSION) ? fileIdentity(file) : null);

// A part's file of version 1 (before the table: case 0 of the first table) as the same file of version 2 of that case, for an envelope of version 2: its case written,
// and, for the analyzer's and the simulator's, the plant hash a file of version 2 carries (analyzer-delivery.js, delivery.js). Any other file is returned as it is.
export function migratePart(name, file) {
  if (!object(file) || file.version !== LEGACY_VERSION || file.caseId !== undefined || file.casesVersion !== undefined) return file;
  const out = { ...file, version: VERSION, caseId: 0, casesVersion: 1 };
  if (name !== "design" && object(file.plant) && file.plant.id === "buck") out.plantHash = caseHash(0);
  return out;
}
// The envelope's text. parts: { name: { savedAt (ISO), plantHash, file (the page's delivery file, as an object) } }, the parts that exist. The case is the one given
// (the panel's scope), else the parts' own when they agree. A part of version 1 (case 0 of the first table, as the panel reads it from the keys of before) goes in as
// version 2 of that case (migratePart). The text is read back with parse before it is returned: a set of parts of no single case, or one that parse would refuse,
// cannot be one envelope of version 2 (throws), so a file saved is always one the pages open.
export function build(parts, { lab, now = new Date(), caseId, casesVersion } = {}) {
  let id = caseId !== undefined && caseId !== null ? { caseId, casesVersion: casesVersion ?? CASES_VERSION } : null;
  if (!id) {
    const ids = PARTS.filter(n => parts[n]).map(n => partIdentity(parts[n].file));
    if (ids.length && ids.every(x => x && sameCase(x, ids[0]))) id = { caseId: ids[0].caseId, casesVersion: ids[0].casesVersion };
  }
  if (!validIdentity(id)) throw new Error("an M1 file is for one case of the table");
  const out = {};
  for (const name of PARTS) if (parts[name]) {
    const file = id.caseId === 0 && id.casesVersion === 1 ? migratePart(name, parts[name].file) : parts[name].file;
    out[name] = { savedAt: parts[name].savedAt, plantHash: parts[name].plantHash, file };
  }
  const text = JSON.stringify({ format: FORMAT, version: VERSION, module: MODULE, lab, caseId: id.caseId, casesVersion: id.casesVersion, created: now.toISOString(), parts: out }, null, 2) + "\n";
  const back = parse(text);
  if (!back.ok) throw new Error("the M1 file would not be read back: " + back.why);
  return text;
}

// Whether a text is an envelope (by its format): the pages go to their own parse for any other
export function isEnvelope(text) {
  try { const d = JSON.parse(text); return object(d) && d.format === FORMAT; } catch (error) { return false; }
}
// What an envelope's text is: { ok: true, env: { version, lab, created, caseId, casesVersion, legacy, parts } } with each part { savedAt, plantHash, file } of the right
// types (the file itself is the page's parse's to judge), or { ok: false, why: "big", "json", "version", "module", "case" or "parts" }.
// The dates are kept as the file wrote them, not judged here: a savedAt is a string (any: one that is no date is the sheet's badDates, caseWarnings), the envelope's
// created is "" when absent and else what the file says (a string, whole, or a number, a boolean, an object: badDates too), never made empty.
// Version 2: the envelope's case is valid and each part's file is of version 2 with the same case ("case" otherwise). Version 1: no case in the envelope; the set's
// case is its parts' when they agree (a part of version 1 is case 0), else null (a mixed set, warned of, not refused).
export function parse(text) {
  if (typeof text !== "string" || text.length > MAX_FILE) return { ok: false, why: "big" };
  let data;
  try { data = JSON.parse(text); } catch (error) { return { ok: false, why: "json" }; }
  if (!object(data) || data.format !== FORMAT) return { ok: false, why: "json" };
  if (data.version !== VERSION && data.version !== LEGACY_VERSION) return { ok: false, why: "version" };
  if (data.module !== MODULE) return { ok: false, why: "module" };
  const legacy = data.version === LEGACY_VERSION;
  const own = fileIdentity(data);
  if (!own) return { ok: false, why: "case" };
  if (!object(data.parts)) return { ok: false, why: "parts" };
  const parts = {};
  for (const name of PARTS) {
    const p = data.parts[name];
    if (p === undefined || p === null) continue;
    if (!object(p) || !object(p.file) || typeof p.savedAt !== "string" || !isHash(p.plantHash)) return { ok: false, why: "parts" };
    if (!legacy) { const id = partIdentity(p.file); if (!id || id.legacy || !sameCase(id, own)) return { ok: false, why: "case" }; }
    parts[name] = { savedAt: p.savedAt, plantHash: p.plantHash, file: p.file };
  }
  if (!Object.keys(parts).length) return { ok: false, why: "parts" };
  let id = own;
  if (legacy) {
    const ids = PARTS.filter(n => parts[n]).map(n => partIdentity(parts[n].file));
    id = ids.every(x => x && sameCase(x, ids[0])) ? ids[0] : null;
  }
  // created whole (never cut: two created that differ after any character are two envelopes, envelopeIdentity); the sheet cuts what it shows (dateShown)
  const created = data.created === undefined || data.created === null ? "" : data.created;
  return { ok: true, env: { version: data.version, lab: typeof data.lab === "string" ? data.lab.slice(0, 60) : "", created,
    caseId: id ? id.caseId : null, casesVersion: id ? id.casesVersion : null, legacy, parts } };
}
// The text of one part's file, for the page's own parse; null when the file has no such part
export const partText = (env, name) => (env.parts[name] ? JSON.stringify(env.parts[name].file) : null);
// the names of the parts a set lacks, in order
export const missing = parts => PARTS.filter(n => !parts[n]);
// A short reference to the set, to print: the same set gives the same id on every page. Not a signature. It is made from each part's file, when the part says it was
// saved and the plant hash it declares (an opened file's claimed one, or, for a part of the envelope or one made here, its plantHash), so a file whose hashes or dates
// alone were changed is another set, and the checks of the old one are not taken for it.
const declared = p => p.claimed ?? p.plantHash ?? "-";
export const idOf = parts => short(PARTS.filter(n => parts[n]).map(n => n + JSON.stringify(parts[n].file) + "#" + declared(parts[n]) + "@" + JSON.stringify(parts[n].savedAt ?? null)).join("\n"));
// What an opened envelope (parse's env) says, as one canonical JSON text: its version, whether it is of version 1, when it was created (whole), its case and each part
// as the file wrote it (savedAt, plantHash, the part's file). The env comes from JSON.parse (no cycle, no BigInt): JSON.stringify of any created (a number, an object
// with a toString) does not throw.
const canonical = env => JSON.stringify([env.version ?? (env.legacy ? LEGACY_VERSION : VERSION), env.legacy === true, env.created ?? null, env.caseId ?? null, env.casesVersion ?? null,
  PARTS.map(n => (env.parts[n] ? [n, env.parts[n].savedAt ?? null, env.parts[n].plantHash ?? null, env.parts[n].file] : null))]);
// The identity of an opened envelope: SHA-256 of its canonical text (64 hex digits; a reference against chance, not a signature). It is the id of an opening (the
// token of m1-panel.js opened, the checks it keeps): two envelopes that differ in anything they say (one hash corrected, one date, a version 1 and a version 2 of
// the same parts) have two identities, and the check of one is never taken for the other.
export const envelopeIdentity = env => sha256(canonical(env));
// A short key of the same text (32 bits of FNV-1a), for what must be short: the name of its temporary scope (m1-case.js) and the parts' "from". Two envelopes may
// share it; what decides whether a check is a file's is envelopeIdentity, never this key.
export const envelopeKey = env => short(canonical(env));
// The exact identity of one part of an opened envelope (what the panel compares with the part it holds before a check is recorded on it)
export const partKey = p => JSON.stringify([p.savedAt ?? null, p.claimed !== undefined ? p.claimed : p.plantHash ?? null, p.file]);
// What a page opens, for m1-case.js openPlan: { caseId, casesVersion, mixed, key }. An envelope (read's { kind: "ok", env }) is told by the ENVELOPE's case, never
// by the page's part (an old envelope whose parts are of more than one case is mixed: caseId null); a page's own file by its case, the key being its text's.
export function openIdentity(m, file, text) {
  if (m && m.kind === "ok") {
    const e = m.env, key = envelopeKey(e);
    return e.caseId === null || e.casesVersion === null ? { caseId: null, casesVersion: null, mixed: true, key } : { caseId: e.caseId, casesVersion: e.casesVersion, mixed: false, key };
  }
  return { caseId: file.caseId, casesVersion: file.casesVersion, mixed: false, key: short(String(text)) };
}
// the case of each part of a set, by name (null: a part with no valid case)
const partCases = parts => Object.fromEntries(PARTS.filter(n => parts[n]).map(n => [n, partIdentity(parts[n].file)]));
// The plants of a set: sandbox is a design made for another plant than its case's (allowed: the design page takes any); mixed lists the parts, among analyzer
// and simulator, whose hash is not their case's plant's (they can only be, if the file was made by hand)
export function plantNotes(parts) {
  const ids = partCases(parts), hashOf = n => (ids[n] ? caseHash(ids[n].caseId) : null);
  const d = parts.design ? parts.design.plantHash : null;
  // a design of its case's plant at any operating point the table allows (the initial one or a corner) is not a sandbox
  return { sandbox: d !== null && !(ids.design && caseHashes(ids.design.caseId).has(d)), mixed: ["analyzer", "simulator"].filter(n => parts[n] && parts[n].plantHash !== hashOf(n)) };
}
// The fit a design was made on against the analyzer part's fit, when the set has both: "same", "differs" (the numbers and what it was measured over, exactly),
// "othercase" (the analyzer part is of another case: a fit is linked only to the measurement of its own case) or null (the design is not on a fit, or there is no
// analyzer part with one). Information, never a refusal: a design on an older fit is the student's to know.
export function fitMatch(parts) {
  const d = parts.design && parts.design.file && parts.design.file.plant, a = parts.analyzer && parts.analyzer.file;
  if (!object(d) || d.source !== "fit" || !object(d.fit) || !object(a) || !object(a.fit) || !object(a.fit.result) || !object(a.settings)) return null;
  const di = partIdentity(parts.design.file), ai = partIdentity(a);
  if (!di || !ai || !sameCase(di, ai)) return "othercase";
  const r = a.fit.result;
  return ["k", "f0", "q", "zero", "delay"].every(k => d.fit[k] === r[k]) && d.fit.input === a.settings.input ? "same" : "differs";
}
// whether the analyzer part trusts its fit (its own verdict), null without one
export const analyzerTrust = parts => { const r = parts.analyzer && parts.analyzer.file && parts.analyzer.file.fit && parts.analyzer.file.fit.result; return object(r) ? r.ok === true : null; };
// The name a saved file gets: the envelope's case ("m1-case21-…", the same in every language, with no leading zeros, so that a teacher sees the case in a folder of
// downloads and case 0, the public example, stands out), then the date and the local time to the minute, so the files of two sessions do not overwrite each other
// in the Downloads folder. A caseId that is not a whole number >= 0 gives the name of before ("m1-2026-12-07-1432.json").
export const fileNameOf = (caseId, now = new Date()) => {
  const p = n => String(n).padStart(2, "0");
  const tag = Number.isInteger(caseId) && caseId >= 0 ? `case${caseId}-` : "";
  return `m1-${tag}${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
};
// minutes, hours or days between two dates, as { unit, n } for the page to word; "now" under a minute; "unknown" for a savedAt that is no date (strictTime)
export function ageOf(savedAt, now = new Date()) {
  const at = strictTime(savedAt);
  if (Number.isNaN(at)) return { unit: "unknown", n: 0 };
  const s = Math.max(0, (now - at) / 1000);
  if (s < 60) return { unit: "now", n: 0 };
  if (s < 3600) return { unit: "min", n: Math.round(s / 60) };
  if (s < 86400) return { unit: "h", n: Math.round(s / 3600) };
  return { unit: "d", n: Math.round(s / 86400) };
}

// What a page does with a text it was given to open: { kind: "legacy" } for any text that is not an envelope (the page's own parse reads it, as before),
// { kind: "error", key } for an envelope that cannot be read ("big", "json", "version", "module", "case", "parts") or has no part for the page ("nopart"),
// { kind: "ok", env, text } with the text of the page's part for its parse. The page opens the envelope's parts into its panel only after that parse said yes.
export function read(text, page) {
  if (!isEnvelope(text)) return { kind: "legacy" };
  const r = parse(text);
  if (!r.ok) return { kind: "error", key: r.why };
  const own = partText(r.env, page);
  return own === null ? { kind: "error", key: "nopart" } : { kind: "ok", env: r.env, text: own };
}

// The plant hash of a part, computed from the part and the TABLE (never taken from what the envelope says, never from numbers the file declares for its case):
// the analyzer's and the simulator's are their case's plant; the design's is its case's plant at the operating point it names (source "lab"), the case's plant with the
// fit (source "fit"), or the numbers it was made on (source "params", the sandbox, which no case is). null for a part that names no plant or no valid case.
export function computedHash(name, file) {
  if (!object(file) || !object(file.plant)) return null;
  const id = partIdentity(file);
  if (!id) return null;
  if (name === "design") {
    const p = file.plant;
    if (!object(p.params) || (p.source === "fit" && !object(p.fit))) return null;
    if (p.source === "fit") return plantHash(caseParams(id.caseId), p.fit);
    if (p.source === "lab") return plantHash(tablePlant(id.caseId, p.params).params);
    return plantHash(p.params);
  }
  return file.plant.id === "buck" ? caseHash(id.caseId) : null;
}
// The parts of an opened envelope as the pages keep them: each with the hash computed from the part (and what the file claimed, to say it when they differ), marked
// as the file's (its identity, envelopeKey; its name). An opened file is the WHOLE set: the parts it lacks are not kept from before.
export function fromFile(env, name) {
  const id = envelopeKey(env), out = {};
  for (const n of PARTS) if (env.parts[n]) out[n] = { savedAt: env.parts[n].savedAt, plantHash: computedHash(n, env.parts[n].file) ?? "00000000", claimed: env.parts[n].plantHash, file: env.parts[n].file, inputs: null, from: id, fromName: name };
  return out;
}
// the parts the student made here (not from an opened file), the parts whose claimed hash is not the computed one, and the files the parts come from
export const ownParts = parts => PARTS.filter(n => parts[n] && !parts[n].from);
export const mismatched = parts => PARTS.filter(n => parts[n] && parts[n].claimed && parts[n].claimed !== parts[n].plantHash);
export const sources = parts => ({ files: [...new Set(PARTS.filter(n => parts[n] && parts[n].from).map(n => parts[n].fromName || parts[n].from))], own: ownParts(parts).length > 0 });

// ---- the teacher's sheet: what the set says about its case ----
// Dates, read strictly: a day of the calendar (2026-02-30 is no day, not March 2) and, for a time, its zone written (Z or ±HH:MM: a time with none is read in the
// browser's zone by Date.parse, another instant on another computer). The time in ms (UTC), or NaN.
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:(Z)|([+-])(\d{2}):(\d{2}))$/;
function dayOf(y, mo, d) {
  const x = new Date(0);
  x.setUTCFullYear(y, mo - 1, d);
  return y >= 1000 && mo >= 1 && mo <= 12 && x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d ? x.getTime() : NaN;
}
// a full time with its zone (what the pages write: toISOString)
export function strictTime(text) {
  const m = typeof text === "string" ? TIME.exec(text) : null;
  if (!m) return NaN;
  const [y, mo, d, h, mi, se] = [1, 2, 3, 4, 5, 6].map(i => Number(m[i] ?? 0)), ms = Number(((m[7] ?? "") + "000").slice(0, 3));
  const day = dayOf(y, mo, d), oh = Number(m[10] ?? 0), om = Number(m[11] ?? 0);
  if (Number.isNaN(day) || h > 23 || mi > 59 || se > 59 || oh > 23 || om > 59) return NaN;
  return day + ((h * 60 + mi) * 60 + se) * 1000 + ms - (m[9] === "-" ? -1 : 1) * (m[8] ? 0 : (oh * 60 + om) * 60000);
}
// a day ("YYYY-MM-DD": its first or its last millisecond in UTC) or a full time with its zone
export function strictDate(text, endOfDay = false) {
  const m = typeof text === "string" ? DAY.exec(text) : null;
  if (m) { const t = dayOf(Number(m[1]), Number(m[2]), Number(m[3])); return Number.isNaN(t) ? NaN : t + (endOfDay ? 86400000 - 1 : 0); }
  return strictTime(text);
}
// The window of dates of a semester: the start and the end as "YYYY-MM-DD" (the whole end day included) or full ISO times with their zone; compared in UTC. null for
// none; RangeError for a date that is not one (strictDate).
function windowOf(start, end) {
  const at = (v, endOfDay) => (v === undefined || v === null || v === "" ? null : strictDate(String(v), endOfDay));
  const a = at(start, false), b = at(end, true);
  if (Number.isNaN(a) || Number.isNaN(b)) throw new RangeError("a semester's date is YYYY-MM-DD or an ISO time with its zone");
  return a === null && b === null ? null : { from: a, to: b };
}
// A date that is not one, as the sheet shows it (40 characters): a string as it is, anything else as JSON (42, true, {"toString":0,"valueOf":0}); never String() of an
// object of the file, whose toString may be anything (a number: TypeError)
function dateShown(v) {
  if (typeof v === "string") return v.slice(0, 40);
  let s;
  try { s = JSON.stringify(v); } catch (error) { s = undefined; }
  return (typeof s === "string" ? s : typeof v).slice(0, 40);
}
// What the set says about its case, as data for the sheet (the page words it): { cases: { part: caseId or null }, caseId (the set's, when every part has the same,
// else null), expected (the case given by the teacher, or null), match (the set's case is the expected one: true, false, or null with none expected), warnings }.
// warnings is a list of { kind, ... }:
//   expected   { expected, cases: [the parts' cases that are not it] }  the parts are not (all) of the case the teacher expected
//   mixed      { cases: { part: caseId } }                              the parts are of more than one case
//   case0      { parts }                                                parts on case 0, the course's public worked example
//   legacy     { parts }                                                parts of a file of before the table (version 1: read as case 0)
//   invalid    { parts }                                                parts with no valid case (a file edited by hand)
//   version    { parts, versions: { part: casesVersion }, current }     parts made on an older version of the case table
//   dates      { dates: [{ part, field, at }], from, to }                a part saved, its file created, or the envelope created (part "envelope"), outside the
//                                                                       semester's window
//   badDates   { dates: [{ part, field, at }] }                         dates that are not one (strictTime: no such day, or a time with no zone), whatever the window
//   plantCase  { part, caseId, plantCase, via: "hash" | "params" }      the plant a part names (the hash the file claimed, or the design's numbers) is another case's
// options: { expected (a case number), semesterStart, semesterEnd (see windowOf), current (the table's version, default CASES_VERSION), created (the envelope's
// own date, when the set is an opened file's) }
export function caseWarnings(parts, { expected = null, semesterStart = null, semesterEnd = null, current = CASES_VERSION, created = null } = {}) {
  const names = PARTS.filter(n => parts[n]), ids = partCases(parts), warnings = [];
  const cases = Object.fromEntries(names.map(n => [n, ids[n] ? ids[n].caseId : null]));
  const valid = names.filter(n => ids[n]), distinct = [...new Set(valid.map(n => ids[n].caseId))];
  const setCase = valid.length === names.length && distinct.length === 1 ? distinct[0] : null;
  const want = expected === null || expected === undefined || expected === "" ? null : Number(expected);
  if (want !== null && !Number.isInteger(want)) throw new RangeError("the expected case is a number of the table");
  if (want !== null && names.some(n => cases[n] !== want)) warnings.push({ kind: "expected", expected: want, cases: [...new Set(names.map(n => cases[n]).filter(c => c !== want))] });
  if (distinct.length > 1) warnings.push({ kind: "mixed", cases: Object.fromEntries(valid.map(n => [n, ids[n].caseId])) });
  const on0 = valid.filter(n => ids[n].caseId === 0);
  if (on0.length) warnings.push({ kind: "case0", parts: on0 });
  const legacy = valid.filter(n => ids[n].legacy);
  if (legacy.length) warnings.push({ kind: "legacy", parts: legacy });
  const invalid = names.filter(n => !ids[n]);
  if (invalid.length) warnings.push({ kind: "invalid", parts: invalid });
  const old = valid.filter(n => ids[n].casesVersion < current);
  if (old.length) warnings.push({ kind: "version", parts: old, versions: Object.fromEntries(old.map(n => [n, ids[n].casesVersion])), current });
  const win = windowOf(semesterStart, semesterEnd);
  // every date of the set: each part's saving and its file's creation, and the envelope's creation; an absent one (a file of before with none) is not judged
  const dates = names.flatMap(n => [[n, "savedAt", parts[n].savedAt], [n, "created", parts[n].file ? parts[n].file.created : undefined]]);
  if (created !== null && created !== undefined && created !== "") dates.push(["envelope", "created", created]);
  const bad = [], outside = [];
  for (const [part, field, at] of dates) {
    if (at === undefined || at === null || at === "") continue;
    const t = strictTime(at);
    if (Number.isNaN(t)) { bad.push({ part, field, at: dateShown(at) }); continue; }
    if (win && ((win.from !== null && t < win.from) || (win.to !== null && t > win.to))) outside.push({ part, field, at });
  }
  if (bad.length) warnings.push({ kind: "badDates", dates: bad });
  if (outside.length) warnings.push({ kind: "dates", dates: outside, from: win.from === null ? null : new Date(win.from).toISOString(), to: win.to === null ? null : new Date(win.to).toISOString() });
  for (const n of valid) {
    const own = ids[n].caseId, claimed = parts[n].claimed ?? null;
    const byHash = claimed ? caseOfHash(claimed) : null;
    if (byHash !== null && byHash !== own) { warnings.push({ kind: "plantCase", part: n, caseId: own, plantCase: byHash, via: "hash" }); continue; }
    const p = n === "design" && parts[n].file && parts[n].file.plant;
    if (object(p) && p.source === "lab" && object(p.params)) {
      const byParams = caseOfParams(p.params);
      if (byParams !== null && byParams !== own) warnings.push({ kind: "plantCase", part: n, caseId: own, plantCase: byParams, via: "params" });
    }
  }
  return { cases, caseId: setCase, expected: want, match: want === null ? null : setCase === want, warnings };
}
