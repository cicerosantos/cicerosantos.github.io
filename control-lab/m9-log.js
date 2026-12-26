// M9, "from the digital twin to the kit": the record of a run, as text (what the firmware prints and the page reads) and packed (what the delivery file carries).
// No page in it and no import: the page, a worker and node use the same file. Format 1, the header's keys in any order:
//     # pcl-m9-log v1
//     # origin: bench                     bench or simulated
//     # source: m9-kit 1.0.0
//     # boot: 7f3a09c1                    optional, and a bench's alone: the number the firmware draws each time it starts, 8 hexadecimal digits in lower case
//     # supply_V: 12.02                   or unknown
//     # test: ladder-a
//     # run: 1
//     # fs_Hz: 200
//     # gains: Kp=0.0321 Ki=2.14          or none
//     t_us,count,ref,u,flags
//     0,0,0,0,1                           ... the samples
//     # end n=3400                        the last line tells a whole record from a cut one
//
// The record in memory (a "log") is logOf's of m9-sim.js with the header beside it:
//     { origin, source, boot (null: not said), supply (V, null for unknown), test, run, fs, gains ({ Kp: 0.0321 } or null), n, Ts, t_us, count, ref, u, flags }   the series: Float64Array
// ref and u are the firmware's floats: each value is one that a 32-bit float has, and never −0, which is read as 0. That is what makes text → log → text → log the same to
// the last bit with at most 9 digits. A number written that is not 0 and that a float would make 0 is refused: "number" in a sample. A gain is a double, and one that a double would make 0
// (1e-999) is refused as any wrong value of the header is: "header-value", detail "gains". The simulated kit's own numbers are doubles, so its record goes
// through recordOf, which rounds them as a float would (to 6e-8 of their size; below 1e-45, to 0), u after its limit is looked at; formatLog and packLog throw on a log that is
// not in this form, instead of rounding it in silence.
//
//   recordOf(head, series) → log     head: { origin, source, boot, supply, test, run, gains };  series: logOf(result). Throws
//   formatLog(log) → text            throws
//   parseLog(text) → { ok: true, log } | { ok: false, why, line, detail }      why: one of REASONS; line: from 1, in the text given; detail: a column, a key or a number, for whoever debugs
//   packLog(log) → packed            plain JSON; throws
//   unpackLog(packed) → { ok: true, log } | { ok: false, why, line: null, detail }      never throws on what JSON.parse gives
//
// Packed: { v, the header's fields, n, crc, data }; boot only when it was said, so a record without one is packed as it was before there was any. data is base64 of the five series one after the other, each sample by its difference to the one before, in variable-length bytes, with
// the runs of equal differences 0 counted. crc is the CRC-32 of the record's TEXT (formatLog), so it answers for the header and for what was read, not for the bytes. It finds a file
// damaged on its way; it is no signature.
export const MAGIC = "# pcl-m9-log v1";
export const COLUMNS = Object.freeze(["t_us", "count", "ref", "u", "flags"]);
export const MAX_SAMPLES = 20000;
export const MAX_TEXT = 2000000;                // characters, the boot messages before the record too
export const LIMITS = Object.freeze({ fs: Object.freeze([100, 1000]), supply: Object.freeze([5, 15]), run: Object.freeze([0, 99999]), flags: 31, gains: 8 });
export const REASONS = Object.freeze([
  "not-text", "big",                                                          // the text as a whole
  "no-header", "version",                                                     // no first line of a record, or the first one is of another version
  "header-unknown", "header-repeated", "header-value", "header-missing",      // detail: the key
  "columns",                                                                  // a line that is neither of the header nor the columns' names
  "row", "number", "u", "flags",                                              // not five fields; a field that is not its number (detail: the column); u beyond ±1; a flag that is not on the list
  "start", "time", "repeat", "gap", "rate",                                   // the first instant or count is not 0; time going back; less than half a period after the one before; more than 1.5; a mean rate that is not fs
  "samples", "empty", "cut", "after-end", "second-record",                    // more than MAX_SAMPLES; none; no end or another total; something after the end; two records in one text
  "packed", "data", "crc",                                                    // of unpackLog alone: a field of the wrong kind (detail: which), data that does not decode to n samples, another record
]);

const INT32 = 2147483647;
const WHOLE = /^(?:0|-?[1-9]\d{0,9})$/, DECIMAL = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/, GAIN = /^[A-Za-z][A-Za-z0-9_]{0,23}$/;
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi]) => v >= lo && v <= hi;
const wrong = why => new Error(`m9-log: ${why}`);

// ---- the numbers. undefined: not one ----
const whole = s => { const v = WHOLE.test(s) ? Number(s) : NaN; return Math.abs(v) <= INT32 ? v : undefined; };
const digitsOf = s => s.replace(/[eE].*$/, "").replace(/[-.]/g, "").replace(/^0+|0+$/g, "").length;      // the zeros at the two ends tell nothing more: 1230000000000 has 3
const decimal = s => {
  const v = s.length <= 24 && DECIMAL.test(s) && digitsOf(s) <= 9 ? Number(s) : NaN;
  return !Number.isFinite(v) || (v === 0 && digitsOf(s) > 0) ? undefined : v + 0;      // 1e-999 is not 0; + 0: no −0
};
const lost = x => x !== 0 && Math.fround(x) === 0;                            // the same for a float: 1e-50
const nine = v => Number(v.toPrecision(9)) + 0;
// The shortest decimal that comes back as the same float: 0.8, not 0.800000012. Nine digits always do
function floatText(v) {
  for (let p = 1; p < 9; p++) { const d = Number(v.toPrecision(p)); if (Math.fround(d) === v) return String(d); }
  return String(nine(v));
}

// ---- the header: the key in the text, the field in the log, the kind of its value, and the way in and out ----
const inside = (v, limits) => (v !== undefined && within(v, limits) ? v : undefined);
const MOST_GAINS = LIMITS.gains * (24 + 1 + 24 + 1) - 1;                       // characters: the longest names and numbers, and the spaces between. Looked at before anything is split
function readGains(s) {
  if (s === "none") return null;
  if (s.length > MOST_GAINS) return undefined;
  const pairs = s.split(" ").map(part => part.split("=")), names = new Set(pairs.map(([name]) => name));
  if (pairs.length > LIMITS.gains || names.size !== pairs.length || pairs.some(p => p.length !== 2 || !GAIN.test(p[0]) || decimal(p[1]) === undefined)) return undefined;
  return Object.fromEntries(pairs.map(([name, v]) => [name, decimal(v)]));
}
const isNum = v => typeof v === "number" && Number.isFinite(v), isText = v => typeof v === "string";
// How many, their names and their numbers, up to the first that is wrong: before anything is written with them
function areGains(v) {
  if (v === null) return true;
  if (!object(v)) return false;
  let n = 0;
  for (const name in v) if (++n > LIMITS.gains || !GAIN.test(name) || !isNum(v[name])) return false;
  return true;
}
const HEAD = [
  { key: "origin", field: "origin", kind: isText, read: s => (s === "bench" || s === "simulated" ? s : undefined), write: v => v },
  { key: "source", field: "source", kind: isText, read: s => (/^[!-~](?:[ -~]{0,62}[!-~])?$/.test(s) ? s : undefined), write: v => v },
  { key: "boot", field: "boot", optional: true, kind: isText, read: s => (/^[0-9a-f]{8}$/.test(s) ? s : undefined), write: v => v },
  { key: "supply_V", field: "supply", kind: v => v === null || isNum(v), read: s => (s === "unknown" ? null : inside(decimal(s), LIMITS.supply)), write: v => (v === null ? "unknown" : String(nine(v))) },
  { key: "test", field: "test", kind: isText, read: s => (/^[a-z0-9-]{1,32}$/.test(s) ? s : undefined), write: v => v },
  { key: "run", field: "run", kind: isNum, read: s => inside(whole(s), LIMITS.run), write: String },
  { key: "fs_Hz", field: "fs", kind: isNum, read: s => inside(whole(s), LIMITS.fs), write: String },
  { key: "gains", field: "gains", kind: areGains, read: readGains, write: v => (v === null ? "none" : Object.entries(v).map(([name, x]) => `${name}=${nine(x)}`).join(" ")) },
];
const equal = (a, b) => Object.is(a, b) || (object(a) && object(b) && JSON.stringify(a) === JSON.stringify(b) && Object.keys(a).every(k => Object.is(a[k], b[k])));
// The lines that a header has: an optional one only when it says something
const saidIn = o => HEAD.filter(h => !(h.optional && (o[h.field] ?? null) === null)), bootFits = o => (o.boot ?? null) === null || o.origin === "bench";
// The first field that its own text would not give back, or null
const headFault = o => saidIn(o).find(h => !h.kind(o[h.field]) || !equal(h.read(h.write(o[h.field])), o[h.field]))?.field ?? (bootFits(o) ? null : "boot");

// ---- a sample against the one before: [why, detail] or null. The same rules for the text, for a log in memory and for a packed one ----
function sampleFault(fs, k, t, before, count, u, flags) {
  const step = (t - before) * fs / 1e6;                                       // in periods
  if (k === 0 ? t !== 0 : step < 0) return [k === 0 ? "start" : "time", "t_us"];
  if (k === 0 && count !== 0) return ["start", "count"];
  if (k > 0 && step < 0.5) return ["repeat", "t_us"];
  if (k > 0 && step > 1.5) return ["gap", "t_us"];
  if (!(Math.abs(u) <= 1)) return ["u", "u"];
  return Number.isInteger(flags) && flags >= 0 && flags <= LIMITS.flags ? null : ["flags", "flags"];
}
// Each period may be off by half; with 20 of them or more, the rate (n − 1)/last by 1 %. A record at 160 Hz that says 200 would give a τ that is 25 % wrong, with no other sign.
// |(n − 1)·1e6/last − fs| ≤ fs/100 in whole numbers (below 1e13, so exact): the two limits are in
const offRate = (fs, n, last) => n > 20 && 100 * Math.abs((n - 1) * 1e6 - last * fs) > last * fs;
const isFloat = v => Number.isFinite(v) && Math.fround(v) === v && !Object.is(v, -0), isInt = v => Number.isInteger(v) && Math.abs(v) <= INT32 && !Object.is(v, -0);
function logFault(log) {
  if (!object(log)) return ["packed", "log"];
  const field = headFault(log);
  if (field) return ["packed", field];
  if (!(Number.isInteger(log.n) && within(log.n, [1, MAX_SAMPLES]) && log.Ts === 1 / log.fs && COLUMNS.every(c => log[c]?.length === log.n))) return ["packed", "n"];
  for (let k = 0; k < log.n; k++) {
    const odd = COLUMNS.find((c, i) => !(i === 2 || i === 3 ? isFloat : isInt)(log[c][k])), bad = odd ? ["number", odd] : sampleFault(log.fs, k, log.t_us[k], k ? log.t_us[k - 1] : 0, log.count[k], log.u[k], log.flags[k]);
    if (bad) return [bad[0], `${bad[1]} of sample ${k}`];
  }
  if (offRate(log.fs, log.n, log.t_us[log.n - 1])) return ["rate", "t_us"];
  return null;
}
function hold(log) { const bad = logFault(log); if (bad) throw wrong(`not a record: ${bad[1]} (${bad[0]})`); }

export function recordOf({ origin, source, boot = null, supply = null, test, run = 0, gains = null }, series) {
  const n = series.n, fs = Math.round(1 / series.Ts), column = (v, f) => Float64Array.from(v, x => f(x) + 0), same = x => x;
  const own = gains && Object.keys(gains).length ? Object.fromEntries(Object.entries(gains).map(([name, v]) => [name, isNum(v) ? nine(v) : v])) : null;      // a code with no gain declared: "none"
  if (!(Math.abs(fs * series.Ts - 1) < 1e-9)) throw wrong("the sampling rate is a whole number of Hz");
  const beyond = Array.prototype.findIndex.call(series.u, u => Math.abs(u) > 1);      // before the rounding, which would make 1.00000001 a 1
  if (beyond >= 0) throw wrong(`not a record: u of sample ${beyond} (u)`);
  const log = { origin, source, boot, supply: isNum(supply) ? nine(supply) : supply, test, run, fs, gains: own, n, Ts: 1 / fs,
    t_us: column(series.t_us, same), count: column(series.count, same), ref: column(series.ref, Math.fround), u: column(series.u, Math.fround), flags: column(series.flags, same) };
  hold(log);
  return log;
}

// ---- the text ----
function textOf(log) {
  const lines = [MAGIC, ...saidIn(log).map(h => `# ${h.key}: ${h.write(log[h.field])}`), COLUMNS.join(",")];
  let ref = NaN, u = NaN, refText = "", uText = "";                           // most samples repeat the one before
  for (let k = 0; k < log.n; k++) {
    if (log.ref[k] !== ref) refText = floatText(ref = log.ref[k]);
    if (log.u[k] !== u) uText = floatText(u = log.u[k]);
    lines.push(`${log.t_us[k]},${log.count[k]},${refText},${uText},${log.flags[k]}`);
  }
  return lines.join("\n") + `\n# end n=${log.n}\n`;
}
export function formatLog(log) { hold(log); return textOf(log); }

const ANY = /^# pcl-m9-log v\d+$/, NAMES = COLUMNS.join(",");
export function parseLog(text) {
  const no = (why, i, detail = null) => ({ ok: false, why, line: i + 1, detail });
  if (typeof text !== "string") return no("not-text", 0);
  if (text.length > MAX_TEXT) return no("big", 0);
  // One line at a time, up to `stop`, the end of the last that is not empty: two million line breaks are not made into two million strings
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0, stop = text.length, i = -1, line = "", open = false, more = true;      // open: with no line break after it
  for (let back = 1; back; stop -= back) back = text[stop - 1] === "\n" ? 1 : text[stop - 1] === "\r" && text[stop - 2] === "\n" ? 2 : 0;
  const next = () => {
    if (at > stop) return false;
    const end = text.indexOf("\n", at), to = end < 0 ? text.length : end;
    line = text.slice(at, to > at && text[to - 1] === "\r" ? to - 1 : to);
    open = end < 0; at = to + 1; i++;
    return true;
  };
  while ((more = next()) && !ANY.test(line));
  if (!more) return no("no-header", 0);
  if (line !== MAGIC) return no("version", i);
  // a last line with no line break, and wrong, is a line cut in the middle
  const bad = (why, detail) => no(open ? "cut" : why, i, detail);
  const head = {}, places = {};
  while ((more = next()) && line !== NAMES) {
    if (line === MAGIC) return no("second-record", i);
    if (!line.startsWith("#")) return bad("columns");
    const m = /^# (\w+): (.*)$/.exec(line), h = m && HEAD.find(x => x.key === m[1]);
    if (!h) return bad("header-unknown", m ? m[1].slice(0, 32) : null);
    if (Object.hasOwn(head, h.field)) return bad("header-repeated", h.key);
    const v = h.read(m[2]);
    if (v === undefined) return bad("header-value", h.key);
    head[h.field] = v; places[h.field] = i;
  }
  if (!more) return no("cut", i);
  const lacks = HEAD.find(h => !h.optional && !Object.hasOwn(head, h.field));
  if (lacks) return no("header-missing", i, lacks.key);
  if (!bootFits(head)) return no("header-value", places.boot, "boot");
  const rows = COLUMNS.map(() => []);
  while (next()) {
    const n = rows[0].length, end = /^# end n=(\d{1,10})$/.exec(line);
    if (line === MAGIC) return no("second-record", i);
    if (end) {
      if (Number(end[1]) !== n) return no("cut", i, `${Number(end[1])} said, ${n} read`);
      if (n === 0) return no("empty", i);
      if (at <= stop) {
        let after = -1;                                                       // the first line that is not empty, unless there is another record further on
        while (next()) { if (line === MAGIC) return no("second-record", i); if (after < 0 && line !== "") after = i; }
        return no("after-end", after);
      }
      if (offRate(head.fs, n, rows[0][n - 1])) return no("rate", i, "t_us");
      const [t_us, count, ref, u, flags] = rows.map(v => Float64Array.from(v));
      return { ok: true, log: { ...Object.fromEntries(HEAD.map(h => [h.field, head[h.field] ?? null])), n, Ts: 1 / head.fs, t_us, count, ref, u, flags } };
    }
    if (line === NAMES) return no("header-repeated", i, "columns");
    if (n === MAX_SAMPLES && !line.startsWith("#")) return no("samples", i);      // with a #, it may be the end, cut
    const fields = line.length <= 120 ? line.split(",") : [];
    if (fields.length !== COLUMNS.length) return bad("row");
    const v = fields.map((s, c) => (c === 2 || c === 3 ? decimal(s) : whole(s))), odd = v.findIndex((x, c) => x === undefined || ((c === 2 || c === 3) && lost(x)) || (c === 2 && !Number.isFinite(Math.fround(x))));
    if (odd >= 0) return bad("number", COLUMNS[odd]);
    const fault = sampleFault(head.fs, n, v[0], n ? rows[0][n - 1] : 0, v[1], v[3], v[4]);
    if (fault) return bad(fault[0], fault[1]);
    v.forEach((x, c) => rows[c].push((c === 2 || c === 3 ? Math.fround(x) : x) + 0));
  }
  return no("cut", i);
}

// ---- packed ----
const PACKED = 1, PACKED_KEYS = ["v", ...HEAD.filter(h => !h.optional).map(h => h.field), "n", "crc", "data"];
const mostChars = n => Math.ceil(COLUMNS.length * 5 * n / 3) * 4;              // no sample takes more than 5 bytes in a series
const bits = new DataView(new ArrayBuffer(4));
const bitsOf = v => { bits.setFloat32(0, v); return bits.getInt32(0); }, floatOf = b => { bits.setInt32(0, b); return bits.getFloat32(0); };
const onTime = (k, fs) => Math.round(k * 1e6 / fs);
// Each series as 32-bit whole numbers: the time is what it is off the exact period, ref and u are the bits of the float
const CODES = [
  { put: (v, k, fs) => v - onTime(k, fs), get: (x, k, fs) => x + onTime(k, fs) }, { put: v => v, get: x => x },
  { put: bitsOf, get: floatOf }, { put: bitsOf, get: floatOf }, { put: v => v, get: x => x },
];
function crc32(text) {                                                         // the usual one (zlib's), of an ASCII text
  let c = -1;
  for (let i = 0; i < text.length; i++) { c ^= text.charCodeAt(i); for (let b = 0; b < 8; b++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ((c ^ -1) >>> 0).toString(16).padStart(8, "0");
}
// The differences are taken modulo 2^32, so that any two 32-bit numbers have one; the sign goes to the lowest bit, and 7 bits go to each byte, the lowest first
function encode(log) {
  const out = [], put = v => { for (; v > 127; v >>>= 7) out.push((v & 127) | 128); out.push(v); };
  COLUMNS.forEach((name, c) => {
    let before = 0, zeros = 0;
    const flush = () => { if (zeros) { put(0); put(zeros - 1); zeros = 0; } };
    for (let k = 0; k < log.n; k++) {
      const x = CODES[c].put(log[name][k], k, log.fs) | 0, d = (x - before) | 0;
      before = x;
      if (d === 0) zeros++; else { flush(); put(((d << 1) ^ (d >> 31)) >>> 0); }
    }
    flush();
  });
  let s = "";
  for (let i = 0; i < out.length; i += 8192) s += String.fromCharCode(...out.slice(i, i + 8192));
  return btoa(s);
}
// null: not the bytes of n samples. Every byte is read once, and a run is checked against what is left before it is written
function decode(data, n, fs) {
  const s = atob(data), series = {};
  let at = 0;
  const take = () => {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const b = at < s.length ? s.charCodeAt(at++) : 128;
      v += (b & 127) * 2 ** (7 * i);
      if (b < 128) return v;                                                   // beyond 32 bits it wraps below, and unpackLog finds that packLog would not have written it
    }
    return -1;                                                                 // the bytes ended, or a number that does not end
  };
  for (const [c, name] of COLUMNS.entries()) {
    const out = series[name] = new Float64Array(n);
    let before = 0;
    for (let k = 0; k < n;) {
      const v = take(), run = v === 0 ? take() + 1 : 1;
      if (v < 0 || run < 1 || run > n - k) return null;
      before = (before + ((v >>> 1) ^ -(v & 1))) | 0;
      for (const stop = k + run; k < stop; k++) out[k] = CODES[c].get(before, k, fs);
    }
  }
  return at === s.length ? series : null;
}
export function packLog(log) {
  hold(log);
  return { v: PACKED, ...Object.fromEntries(saidIn(log).map(h => [h.field, h.field === "gains" && log.gains ? { ...log.gains } : log[h.field]])), n: log.n, crc: crc32(textOf(log)), data: encode(log) };
}
export function unpackLog(p) {
  const no = (why, detail = null) => ({ ok: false, why, line: null, detail });
  const booted = object(p) && Object.hasOwn(p, "boot");
  if (!object(p) || Object.keys(p).length !== PACKED_KEYS.length + (booted ? 1 : 0) || !PACKED_KEYS.every(k => Object.hasOwn(p, k))) return no("packed", "keys");
  if (p.v !== PACKED) return no("version", "v");
  if (booted && !isText(p.boot)) return no("packed", "boot");                 // null too: one record has one packed form
  const field = headFault(p);
  if (field) return no("packed", field);
  if (!(Number.isInteger(p.n) && within(p.n, [1, MAX_SAMPLES]))) return no("packed", "n");
  if (!(isText(p.crc) && /^[0-9a-f]{8}$/.test(p.crc))) return no("packed", "crc");
  if (!(isText(p.data) && p.data.length <= mostChars(p.n) && p.data.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(p.data))) return no("packed", "data");
  const series = decode(p.data, p.n, p.fs);
  if (!series) return no("data");
  const log = { ...Object.fromEntries(HEAD.map(h => [h.field, h.field === "gains" && p.gains ? { ...p.gains } : p[h.field] ?? null])), n: p.n, Ts: 1 / p.fs, ...series }, bad = logFault(log);
  if (bad) return no(...bad);
  if (encode(log) !== p.data) return no("data");                              // one record has one data: no loose bits, no second way to write a number
  return crc32(textOf(log)) === p.crc ? { ok: true, log } : no("crc");
}
