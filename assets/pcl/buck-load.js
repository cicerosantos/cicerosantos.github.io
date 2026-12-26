// buck-load-step, R2a. This checks the contract of the two historical scenarios.
// Their frames have no PWM mode field. The caller must ALSO verify the edition's
// manifest and frame digests before using them (a centred recording can have the same commands).
export const REVISION = "de647ff01181f2a263b8fb26bc4010dc8b4da8d9";
export const MANIFEST_HASH = "27542f75b698a2d8d044dc421ce59c43a960319d8dcc849bc1729934a6291597";
export const RECORDS = [
  ["A", "2p2z-load", "985d901268102ca793b96ec16643370e19b47f7e7306f1644689b4a478b25b77"],
  ["B", "pid-load", "ab57e148109b882cf950eb8e951e1f1b4b812bcd642dc92f67f596a576202f3e"],
];

const ids = RECORDS.map(([, id]) => id);
const base = "/power-labs/converters/buck/";

export const isRecording = id => ids.includes(id);

// The scope needs all nine columns. Verify raw bytes here before either reader
// unpacks them. Fail closed on insecure origins where Web Crypto is unavailable.
async function pinned(file, expected) {
  const response = await fetch(base + file, { cache: "no-cache" });
  check(response.ok, file + ": HTTP " + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hash = Array.from(digest, value => value.toString(16).padStart(2, "0")).join("");
  check(hash === expected, file + ": wrong SHA-256 for " + REVISION);
  return bytes;
}

export async function loadBuckManifest() {
  const bytes = await pinned("scenarios.json", MANIFEST_HASH);
  return validateSpec(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
}

export async function recordingBytes(id, spec) {
  check(isRecording(id), "unknown recording");
  const scenario = unique(spec.scenarios, id, "scenario");
  const [, , digest] = RECORDS.find(([, name]) => name === id);
  return pinned(scenario.file, digest);
}

export async function loadRecording(id) {
  const spec = await loadBuckManifest();
  return decodeFrame(await recordingBytes(id, spec), id, spec);
}

const defaults = { vin: 24, vref: 9, load: 9, slew: 50, vinSlew: 20 };
const simulation = { fsw: 200e3, dt: 50e-9, vfs: 20, bits: 12, dmin: 0, dmax: 0.9, tstep: 0.02, pre: 40, maxstep: "20n" };
const plant = { L: "22u", RL: "30m", C: "47u", ESR: "5m", RON: "10m" };

function check(ok, reason) {
  if (!ok) throw new Error("buck-load-step: " + reason);
}

// Compare JSON data without relying on key order.
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(b);
  return Object.keys(a).length === keys.length && keys.every(k => Object.hasOwn(a, k) && same(a[k], b[k]));
}

function unique(list, id, kind) {
  check(Array.isArray(list) && list.every(item => typeof item?.id === "string"), "invalid " + kind + " list");
  const matches = list.filter(item => item.id === id);
  check(matches.length === 1, "expected one " + kind + " " + id);
  return matches[0];
}

export function validateSpec(spec) {
  check(spec?.recordedBy === "tools/capture_live.py" && spec.periods === 400, "wrong recorder or period count");
  check(same(spec.simulation, simulation), "unexpected simulation settings");
  check(same(spec.plant, plant), "unexpected plant");
  check(same(spec.defaults, defaults), "unexpected initial commands");
  unique(spec.events, "load", "event");
  for (const id of ids) {
    const name = id.split("-")[0];
    const scenario = unique(spec.scenarios, id, "scenario");
    check(scenario.controller === name && scenario.event === "load" && scenario.file === "data/" + id + ".bin"
      && same(scenario.step, ["load", 4.5]) && !Object.hasOwn(scenario, "initial"), id + ": wrong scenario binding");
    check(spec.scenarios.filter(s => s.controller === name && s.event === "load").length === 1,
      id + ": ambiguous controller and event");
    const ctl = unique(spec.controllers, name, "controller").controller;
    check(ctl?.form === name && Array.isArray(ctl.values) && ctl.values.length === 4 && ctl.values.every(Number.isFinite),
      id + ": invalid controller");
  }
  return spec;
}

function checkHeader(meta, id, spec) {
  check(Number.isSafeInteger(meta?.rows) && meta.rows > 0, id + ": invalid rows");
  check(meta.periods === spec.periods && meta.periodUs === 5 && meta.lengthUs === 2000 && Number.isFinite(meta.simTime),
    id + ": invalid period, duration or simulation time");
  check(meta.trigger === "command" && meta.triggerUs === 200, id + ": unexpected trigger");
  const scenario = spec.scenarios.find(s => s.id === id);
  const { controller } = spec.controllers.find(c => c.id === scenario.controller);
  check(same(meta.initial, { ...defaults, controller, vrefNow: defaults.vref }), id + ": wrong initial commands or controller");
  check(same(meta.events, [[meta.triggerUs, ...scenario.step]]), id + ": wrong event or time");
}

// The on-disk format is tools/frames.py's. Validate all offsets before allocating any signal.
const types = ["f32", "u16", "u16", "u16", "u16", "u16", "u16", "bit", "bit"];
function offsetsOf({ rows, packing }, offset, size) {
  check(packing?.columns === types.length && Array.isArray(packing.list) && packing.list.length === types.length,
    "invalid column count");
  const offsets = types.map((type, i) => {
    const column = packing.list[i], start = offset;
    check(column?.type === type, "invalid packing of column " + i);
    if (type === "u16") {
      check(Number.isFinite(column.low) && Number.isFinite(column.step) && column.step > 0, "invalid scale of column " + i);
    }
    offset += type === "f32" ? rows * 4 : type === "u16" ? rows * 2 : Math.ceil(rows / 8);
    offset += (4 - offset % 4) % 4;
    check(offset <= size, "truncated column " + i);
    return start;
  });
  check(offset === size, "unexpected trailing bytes");
  return offsets;
}

export function decodeFrame(bytes, scenarioId, spec) {
  check(ids.includes(scenarioId), "unknown scenario");
  validateSpec(spec);
  check(bytes instanceof Uint8Array && bytes.byteLength >= 4, "missing frame length");
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = 4 + data.getUint32(0, true);
  check(end > 4 && end % 4 === 0 && end <= bytes.byteLength, "invalid header length or alignment");
  let meta;
  try {
    meta = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(4, end)));
  } catch {
    throw new Error("buck-load-step: invalid JSON header");
  }
  checkHeader(meta, scenarioId, spec);
  const offsets = offsetsOf(meta, end, data.byteLength);
  const time = new Float32Array(meta.rows), vout = new Float32Array(meta.rows), il = new Float32Array(meta.rows);
  for (let i = 0; i < meta.rows; i++) {
    const t = data.getFloat32(offsets[0] + i * 4, true);
    check(t >= 0 && t <= meta.lengthUs && (!i || t >= time[i - 1]), "invalid or decreasing time");
    time[i] = t;
  }
  check(time[0] < meta.triggerUs && time.at(-1) > meta.triggerUs, "missing pre- or post-trigger data");
  // converter.js columns 1 and 2, decoded to the same float32 values as scope.js.
  for (let c = 1; c <= 6; c++) {
    const { low, step } = meta.packing.list[c];
    for (let i = 0; i < meta.rows; i++) {
      const value = Math.fround(low + data.getUint16(offsets[c] + 2 * i, true) * step);
      check(Number.isFinite(value), "non-finite signal");
      if (c === 1) vout[i] = value;
      if (c === 2) il[i] = value;
    }
  }
  return { meta, time, vout, il };
}

// Match scope.js's lowerBound and interpolation, including repeated timestamps.
// The only event changes R. The reference stays at the initial command throughout.
export function at({ meta, time, vout, il }, relativeUs) {
  check(Number.isFinite(relativeUs) && relativeUs >= time[0] - meta.triggerUs && relativeUs <= time.at(-1) - meta.triggerUs,
    "time outside recorded data");
  const t = relativeUs + meta.triggerUs;
  let lo = 0, hi = time.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (time[mid] < t) lo = mid + 1; else hi = mid;
  }
  const read = values => {
    if (!lo || t === time[lo]) return values[lo];
    const i = lo - 1;
    return values[i] + (values[lo] - values[i]) * (t - time[i]) / (time[lo] - time[i]);
  };
  return { vout: read(vout), il: read(il), vref: meta.initial.vrefNow };
}
