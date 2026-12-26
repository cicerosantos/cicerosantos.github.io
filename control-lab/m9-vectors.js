// M9, "from the digital twin to the kit": the student's C against the student's Lua. The C program runs its controller over the inputs of this file and prints u; the page
// runs the Lua over the same inputs and compares sample by sample. No page and no Lua in here, and no C is compiled or run: what comes in is a text of numbers.
//
// This file is the only source of the inputs: m9-c-example.js writes them into the C file that the student compiles on a computer, and tools/m9_vectors_header.mjs into the
// experimental firmware's kit_data.h, which is not part of the site. They come from a seed and whole numbers alone (no Math.log, no Math.sin), so every engine makes the same ones.
//
// The tolerance is 1e-4, after the limit to ±1, with the controller's state at 0 at the start of each vector. A right C can still be further than that from the Lua if u
// passes closer than EDGE to ±1: there the float and the double may take different branches of the anti-windup, and the integrators part. Whether a vector does that depends
// on the gains, which are the student's, so the page tells it with those gains, leaves the vector out and takes the next one. The firmware prints them all, spares included.
//
//   VECTORS: [{ id, kind ("speed" or "position"), n, ref, count }]; ref in rad/s or rad (a 32-bit float has each value), count whole, both Float64Array;   vectorsOf(kind)
//   VECTOR_SET             the inputs' fingerprint, which the firmware prints: a page and a firmware of different versions are told apart
//   inputsOf(vector) → [[ref, a0, a1], ...]   what the controller gets: the reference, the angle (rad) and the speed (rad/s), the way the firmware makes them
//   RAD_PER_COUNT, WMAX    the output shaft's angle for one count, and the position loop's largest speed reference (rad/s)
//   runVector(vector, controller) → Float64Array     controller(ref, a0, a1) → u or { d: u }, with its state at 0: a new Lua state for each vector. What is not a number is NaN here
//   rawOf(vector, gains) → Float64Array      u before the limit, by the ready controllers' sums, in double: what tells how close the vector goes to ±1
//   clearOf(vector, gains, u) → true if u and rawOf stay away from ±1 by EDGE
//   compareC(lua, text, { gains, kind }) → the comparison (below);   kitTests({ sim, criteria }) → the firmware's tests (below)
import { derived } from "./m3-plant.js";
import { rng } from "./core/rng.js";

export const VECTOR_MAGIC = "# pcl-m9-vectors v1";
export const TOLERANCE = 1e-4, EDGE = 1e-4;
export const NEEDED = 2;                        // vectors compared for each controller; the others are spares
export const RATE = 200;                        // Hz: the kit's
export const RAD_PER_COUNT = derived().qTheta, PIECE = 50, WMAX = 15;       // PIECE: the reference changes once for each this many samples
const COUNT = RAD_PER_COUNT, SAMPLES = 400;
const KINDS = Object.freeze(["speed", "position"]);

const isNum = v => typeof v === "number" && Number.isFinite(v);
const clip = (v, most) => Math.max(-most, Math.min(most, v));
const wrong = why => new Error(`m9-vectors: ${why}`);

// ---- the inputs. Pieces of 50 samples: a large reference that the shaft follows badly, which takes u to a limit, and then a small one, which brings it back ----
function made(kind, seed) {
  const g = rng(seed), ref = new Float64Array(SAMPLES), count = new Float64Array(SAMPLES);
  let w = 0, at = 0, to = 0, follow = 1, way = g.uniform() < 0.5 ? -1 : 1;
  for (let k = 0; k < SAMPLES; k++) {
    if (k % PIECE === 0) {
      const large = (k / PIECE) % 2 === 1;
      if (large && g.uniform() < 0.7) way = -way;
      follow = large ? 0.1 + 0.5 * g.uniform() : 0.7 + 0.6 * g.uniform();
      const size = kind === "speed" ? (large ? 8 + 7 * g.uniform() : 1 + 4 * g.uniform()) : (large ? 1.5 + 2 * g.uniform() : 0.1 + 0.5 * g.uniform());
      to = Math.round(((kind === "speed" ? 0 : at * COUNT) + way * size) * 64) / 64;
    }
    ref[k] = to;
    if (k > 0) {
      const asked = kind === "speed" ? to : clip(8 * (to - at * COUNT), WMAX);
      w += 0.15 * (follow * asked - w);
      at += Math.round(clip(w * (0.9 + 0.2 * g.uniform()), 17) / (RATE * COUNT));
    }
    count[k] = at;
  }
  return { ref, count };
}
export const VECTORS = Object.freeze(KINDS.flatMap((kind, i) => [1, 2, 3, 4, 5, 6].map(j => Object.freeze({ id: `${kind}-${j}`, kind, n: SAMPLES, ...made(kind, 0x4d390000 + 100 * i + j) }))));
export const vectorsOf = kind => { if (!KINDS.includes(kind)) throw wrong(`the kind is one of ${KINDS.join(", ")}`); return VECTORS.filter(v => v.kind === kind); };
export const VECTOR_SET = (() => {               // FNV-1a over the numbers, as 32-bit whole ones
  let h = 0x811c9dc5;
  const put = x => { for (let i = 0; i < 4; i++) { h = Math.imul(h ^ ((x >>> (8 * i)) & 255), 0x01000193); } };
  for (const v of VECTORS) { put(KINDS.indexOf(v.kind)); put(v.n); v.ref.forEach(r => put(r * 64)); v.count.forEach(put); }
  return (h >>> 0).toString(16).padStart(8, "0");
})();

export const inputsOf = ({ ref, count }) => Array.from(ref, (r, k) => [r, count[k] * COUNT, (count[k] - (k ? count[k - 1] : 0)) * COUNT * RATE]);
export function runVector(vector, controller) {
  return Float64Array.from(inputsOf(vector), ([ref, a0, a1]) => { const out = controller(ref, a0, a1), u = typeof out === "number" ? out : out?.d; return typeof u === "number" ? u : NaN; });      // "0.5" and true are no commands
}
export function rawOf(vector, { Kp, Ki, Kpos }) {
  let integ = 0;
  return Float64Array.from(inputsOf(vector), ([ref, a0, a1]) => {
    const e = (vector.kind === "speed" ? ref : clip(Kpos * (ref - a0), WMAX)) - a1, u = Kp * e + integ;
    if (!((u > 1 && e >= 0) || (u < -1 && e <= 0))) integ += Ki / RATE * e;
    return u;
  });
}
// The Lua's own u only shows the inside of the limit (beyond it, it is ±1 already); the ready sums show both sides
export function clearOf(vector, gains, u) {
  return rawOf(vector, gains).every(x => Math.abs(Math.abs(x) - 1) >= EDGE) && u.every(x => Math.abs(x) >= 1 || 1 - Math.abs(x) >= EDGE);
}

// ---- the comparison ----
// lua: { [vector id]: u }, runVector's of every vector of the kind;   text: what the firmware printed, pasted (whatever comes before it is not read)
// gains: the Lua's { Kp, Ki, Kpos } (Kpos only for "position")
//   → { ok: true, same, covered, first, largest, used, spared, limits, notFinite }
//       first: null, or the first sample above the tolerance: { vector, sample (from 0), lua, c, ref, a0, a1 };   largest: the largest difference seen. An infinite C, or one that is not a
//       number, is always above it (largest is Infinity), in every vector of the kind: also in one left out, or in a spare that was not needed
//       notFinite: null, or the first of those: { vector, sample, c }
//       used, spared: the vectors compared, and those left out for passing too close to ±1;   limits: { low, high }: whether u got to −1 and to 1 in the ones used
//       covered: both limits were reached. false: with these gains the comparison says nothing about the anti-windup, and `same` alone is not the whole answer
//   → { ok: false, why, line, detail }      line: from 1, or null
export const REASONS = Object.freeze([
  "no-test",       // the text has no output of the test
  "version",       // of another version of the format, or (detail "set") of other inputs than this page's
  "cut",           // the text ends before the test does, or a part of it is missing
  "twice",         // two tests in the same text
  "line",          // a line that is not of the test, that is there twice or out of its place, or (detail "beyond") that has a number beyond ±1; or any text after the end
  "gains",         // the C's gains are not the Lua's; detail: { name, lua, c }
  "no-spare",      // with these gains fewer than NEEDED vectors stay away from ±1 (and the C's are all finite: if not, that is what is told)
]);
const NUMBER = /^(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|-?nan|-?inf)$/i;
const numberOf = s => (/nan/i.test(s) ? NaN : /inf/i.test(s) ? (s[0] === "-" ? -Infinity : Infinity) : Number(s));
const HEAD = ["source", "gains", "set"];        // each one once, before the first vector
// "Kp=0.043 Ki=2.15 Kpos=8" → { Kp: "0.043", ... }; null: not the three, once each, or one that is no finite 32-bit float
function gainsOf(text) {
  const pairs = text.split(" ").map(s => s.split("=")), own = Object.fromEntries(pairs);
  return pairs.length === 3 && ["Kp", "Ki", "Kpos"].every(name => own[name]) && pairs.every(p => p.length === 2 && NUMBER.test(p[1]) && Number.isFinite(Math.fround(numberOf(p[1])))) ? own : null;
}

function readTest(text) {
  if (typeof text !== "string") return { ok: false, why: "no-test", line: null, detail: null };
  const lines = text.trimEnd().split("\n").map(l => l.trim()), first = lines.indexOf(VECTOR_MAGIC);
  // a whole test ends with its "# end": what is wrong in the last line (half a name, half a number) is the text cut there
  const no = (why, i, detail = null) => (i === lines.length - 1 && why !== "cut" ? { ok: false, why: "cut", line: i + 1, detail: null } : { ok: false, why, line: i === null ? null : i + 1, detail });
  if (first < 0) { const other = lines.findIndex(l => l.startsWith("# pcl-m9-vectors ")); return other < 0 ? no("no-test", null) : no("version", other); }
  const found = {}, head = {};
  let now = null, total = 0;
  for (let i = first + 1; i < lines.length; i++) {
    const line = lines[i], m = /^# (\w+)(?:: |\s)(.*)$/.exec(line);
    if (line === "") continue;
    if (line === VECTOR_MAGIC) return no("twice", i);
    if (m?.[1] === "end") {
      if (m[2] !== `n=${total}` || VECTORS.some(v => found[v.id]?.length !== v.n)) return no("cut", i, VECTORS.find(v => found[v.id]?.length !== v.n)?.id ?? null);
      if (lines.indexOf(VECTOR_MAGIC, i) >= 0) return no("twice", lines.indexOf(VECTOR_MAGIC, i));
      return i === lines.length - 1 ? { ok: true, found, head } : { ok: false, why: "line", line: lines.findIndex((l, j) => j > i && l !== "") + 1, detail: null };       // text was trimmed: there is something after the end
    }
    if (m?.[1] === "vector") {
      const n = Object.keys(found).length, before = VECTORS[n - 1], v = VECTORS[n], lacks = HEAD.find(name => !Object.hasOwn(head, name));      // in the order of the list
      if (lacks) return no("cut", i, lacks);
      if (before && now.length !== before.n) return no("cut", i, before.id);
      if (!v || m[2] !== `${v.id} ${v.n}`) return no("line", i);
      now = found[v.id] = [];
    } else if (m && HEAD.includes(m[1])) {
      if (now || Object.hasOwn(head, m[1])) return no("line", i);
      head[m[1]] = m[1] === "gains" ? gainsOf(m[2]) : m[2];
      if (head[m[1]] === null) return no("line", i);
      if (m[1] === "set" && m[2] !== VECTOR_SET) return no("version", i, "set");
    } else {
      const parts = line.split(/\s+/);
      if (!now || !parts.every(s => NUMBER.test(s))) return no("line", i);
      if (parts.some(s => Number.isFinite(numberOf(s)) && Math.abs(numberOf(s)) > 1)) return no("line", i, "beyond");
      for (const s of parts) now.push(numberOf(s));
      total += parts.length;
    }
  }
  return no("cut", lines.length - 1);
}

const areNumbers = (u, n) => (Array.isArray(u) || u instanceof Float64Array || u instanceof Float32Array) && u.length === n && Array.from(u).every(isNum);      // from: a hole is not a number either
export function compareC(lua, text, { gains, kind } = {}) {
  const mine = vectorsOf(kind), names = kind === "speed" ? ["Kp", "Ki"] : ["Kp", "Ki", "Kpos"];
  if (!names.every(name => isNum(gains?.[name]))) throw wrong(`the Lua's gains are ${names.join(", ")}`);
  for (const v of mine) if (!areNumbers(lua?.[v.id], v.n)) throw wrong(`the Lua's u of ${v.id} are ${v.n} numbers`);
  const read = readTest(text);
  if (!read.ok) return read;
  const theirs = read.head.gains;
  for (const name of names) if (Math.fround(Number(theirs[name])) !== Math.fround(gains[name])) return { ok: false, why: "gains", line: null, detail: { name, lua: gains[name], c: theirs[name] } };
  const used = [], spared = [], limits = { low: false, high: false };
  let first = null, largest = 0, notFinite = null;
  for (const v of mine) {
    const wanted = used.length < NEEDED, compared = wanted && clearOf(v, gains, lua[v.id]);
    if (wanted) (compared ? used : spared).push(v.id);
    for (let k = 0; k < v.n; k++) {
      const a = clip(lua[v.id][k], 1), b = read.found[v.id][k], finite = Number.isFinite(b);
      if (compared) { if (a === 1) limits.high = true; else if (a === -1) limits.low = true; }
      else if (finite) continue;                 // close to ±1 the two may part for good; an infinite u, or one that is no number, is wrong anywhere
      const d = finite ? Math.abs(a - b) : Infinity;
      largest = Math.max(largest, d);
      if (!finite) notFinite ??= { vector: v.id, sample: k, c: b };
      if (!first && !(d <= TOLERANCE)) { const [ref, a0, a1] = inputsOf(v)[k]; first = { vector: v.id, sample: k, lua: a, c: b, ref, a0, a1 }; }
    }
  }
  if (used.length < NEEDED && !notFinite) return { ok: false, why: "no-spare", line: null, detail: spared };
  return { ok: true, same: first === null, covered: limits.low && limits.high, first, largest, used, spared, limits, notFinite };
}

// ---- the firmware's tests: the sessions' profiles, each under the name that goes in the record (# test:) ----
// The profiles are those of m9-sim.js and m9-criteria.js, given here by whoever has them loaded, so that this file does not carry a second copy of any size.
//   → [{ id, menu (the id in m9-criteria.js, or null), what (a line for the student), profile }]
// A record's name takes no dot, so 0.8 is written 0p8. "open" is not here: its command is typed by the student (openProfile).
export const testId = menu => `s2-${menu.replaceAll(".", "p")}`;
export function kitTests({ sim, criteria }) {
  const C = sim.CALIBRATION, small = C.smallCommand, volts = (v, time) => ({ kind: "open", volts: v, time }), rest = 0.05, coast = { kind: "disarm", time: 0.25 };
  const what = { main: "S2: the main record", start: "S2: from rest to one speed", change: "S2: from one speed to another", long: "S2: a long constant speed", reverse: "S2: from rest, the other way" };
  return [
    { id: "zero", menu: null, what: "S1: command 0, the shaft must not move", profile: [volts(0, small.time)] },
    { id: "small", menu: null, what: "S1: a small command, to see the direction", profile: [volts(0, rest), volts(small.volts, small.time), coast] },
    { id: "ladder-a", menu: null, what: "S1: steps of voltage, both ways", profile: sim.ladder(C.ladder) },
    { id: "ladder-b", menu: null, what: "S1: the other set of steps", profile: sim.ladder(C.ladderB) },
    { id: "reserved", menu: null, what: "S1: the record kept aside", profile: sim.reserved() },
    ...[criteria.SPEED_RUN, ...criteria.MENU].map(run => ({ id: testId(run.id), menu: run.id, what: what[run.kind], profile: run.profile })),
    { id: "s3-position", menu: null, what: "S3: two steps of the angle", profile: criteria.POSITION_PROFILE },
    { id: "t-step", menu: null, what: "T: the step of speed, at 12 V and at 9 V", profile: criteria.transferProfile() },
  ];
}
// The student's own constant command: u from −OPEN_MOST to OPEN_MOST
export const OPEN_MOST = 0.5;
export const openProfile = (u, sim) => [{ kind: "open", u: 0, time: 0.1 }, { kind: "open", u, time: sim.CALIBRATION.criteria.transfer.openTime }, { kind: "disarm", time: 0.25 }];
