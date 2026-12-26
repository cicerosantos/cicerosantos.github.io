// The page of M8, "the planar drone" (/control-lab/planar-drone/): its configuration of kit-page.js, which is the page. The fields' limits are in the units of the files (rad, m,
// kg, s; % for the thrust that rotor 2 lacks); the page shows degrees, mm and g. Nothing here is a number of the plant: they are read from m8-plant.js. The page does not give the
// gain that the first session works out, nor a design. No title, label or note says what a run shows, or which cause goes with a reading: the sessions ask for a prediction of it first.
import * as sim from "./m8-sim.js";
import * as measure from "./m8-measure.js";
import * as delivery from "./m8-delivery.js";
import { PARAMS, SWITCHES, RAD, derived } from "./m8-plant.js";
import { startKit, RUN_READOUTS } from "./kit-page.js";

const { mBare, J, hover } = derived(), { stop, tiltMax, xMax, zMax } = Object.fromEntries(Object.entries(PARAMS).map(([k, p]) => [k, p.value]));
const pivot = { stage: ["seesaw"] }, plane = { stage: ["plane"] };
// The readings of the kinds of run: with the mounting's own only, so that what cannot be read in one is not in its list. On the pivot no run ends early
const [ending, others] = [["endTime", "endWhy"], ["unwritten", "probeNames"]].map(keys => RUN_READOUTS.filter(r => keys.includes(r.key)));
const reading = only => (key, unit, more = {}) => ({ key, label: `m8.r.${key}`, unit, only, ...more }), ofBoth = reading(), ofPivot = reading(pivot), ofPlane = reading(plane), step = { step: true };
const probes = [1, 2, 3, 4].map(i => `probe${i}`), COLORS = ["--vds", "--id"];
const sheet = (title, ids) => ({ title, fields: ids.map(id => ({ id, label: `m8.ws.${id}` })) });

startKit({
  module: sim.MODULE, sim, measure, delivery, example: "seesaw-pd",
  paths: { sim: "/control-lab/m8-sim.js", measure: "/control-lab/m8-measure.js", delivery: "/control-lab/m8-delivery.js" },
  params: { list: PARAMS, text: "m8.p.", derived: [
    { label: "m8.p.mass", value: mBare, unit: "kg", note: "m8.p.mass.n" }, { label: "m8.p.inertia", value: J, unit: "kg·m²", note: "m8.p.inertia.n" }, { label: "m8.p.hover", value: hover, unit: "", note: "m8.p.hover.n" },
  ] },
  ports: Object.fromEntries(["A0", "A1", "A2", "A3", "A4", "A5", "PWM1", "PWM2"].map(name => [name, `m8.port.${name}`])),
  ends: { floor: "m8.end.floor", ceiling: "m8.end.ceiling", side: "m8.end.side", tilt: "m8.end.tilt" },
  knobUnits: { "1/s2": "1/s²", "rad/s2": "rad/s²", "1/s3": "1/s³", deg: "°" },
  fields: [
    { key: "stage", label: "m8.f.stage", type: "choice", options: [["seesaw", "m8.f.stage.seesaw"], ["plane", "m8.f.stage.plane"]] },
    { key: "duration", label: "kit.f.duration", unit: "s", limit: sim.LIMITS.duration },
    { key: "stepTime", label: "kit.f.stepTime", short: "kit.f.stepTime.short", unit: "s", limit: sim.LIMITS.time, type: "optional" },
    { key: "refThFrom", label: "m8.f.refThFrom", unit: "deg", limit: sim.LIMITS.refTh }, { key: "refThTo", label: "m8.f.refThTo", unit: "deg", limit: sim.LIMITS.refTh },
    { key: "refXFrom", label: "m8.f.refXFrom", unit: "mm", limit: sim.LIMITS.refX }, { key: "refXTo", label: "m8.f.refXTo", unit: "mm", limit: sim.LIMITS.refX },
    { key: "theta0", label: "m8.f.theta0", unit: "deg", limit: sim.LIMITS.theta0 }, { key: "x0", label: "m8.f.x0", unit: "mm", limit: sim.LIMITS.x0 },
    { key: "shift", label: "m8.f.shift", unit: "mm", limit: sim.LIMITS.shift }, { key: "weakPct", label: "m8.f.weakPct", limit: sim.LIMITS.weakPct },
    { key: "load", label: "m8.f.load", unit: "g", limit: sim.LIMITS.load }, { key: "comHeight", label: "m8.f.comHeight", unit: "mm", limit: sim.LIMITS.comHeight },
    { key: "meanFrom", label: "m8.f.meanFrom", unit: "s", limit: sim.LIMITS.mean }, { key: "meanTo", label: "m8.f.meanTo", unit: "s", limit: sim.LIMITS.mean },
    { key: "seed", label: "kit.f.seed", limit: sim.LIMITS.seed, type: "int" },
  ],
  switches: SWITCHES.map(key => [key, `m8.sw.${key}`]),
  signals: {
    ref_th: { label: "kit.s.ref", unit: "deg", held: true }, ref_x: { label: "kit.s.ref", unit: "mm", held: true },
    theta: { label: "m8.s.theta", unit: "deg" }, omega: { label: "m8.s.omega", unit: "degps" }, x: { label: "m8.s.x", unit: "mm" }, vx: { label: "m8.s.vx", unit: "mmps" }, z: { label: "m8.s.z", unit: "mm" }, vz: { label: "m8.s.vz", unit: "mmps" },
    a0: { label: "m8.s.a0", unit: "deg", held: true }, a1: { label: "m8.s.a1", unit: "degps", held: true }, a2: { label: "m8.s.a2", unit: "mm", held: true }, a3: { label: "m8.s.a3", unit: "mmps", held: true },
    a4: { label: "m8.s.a4", unit: "mm", held: true }, a5: { label: "m8.s.a5", unit: "mmps", held: true }, thrust1: { label: "m8.s.thrust1", unit: "newton" }, thrust2: { label: "m8.s.thrust2", unit: "newton" },
    ...Object.fromEntries([1, 2].flatMap(i => [[`u${i}`, { label: `m8.s.u${i}`, unit: "u", held: true }], [`ua${i}`, { label: `m8.s.ua${i}`, unit: "u", held: true }]])),
    ...Object.fromEntries(probes.map(name => [name, { label: "kit.s.probe", unit: "u", held: true }])),   // as the code gives it, with four digits: 0.0175 rad is 1°
  },
  charts: [
    { title: "m8.c.angle", height: 220, unit: "deg", main: "theta", limits: [{ label: "m8.c.stops", values: [-stop, stop], only: pivot }, { label: "m8.c.tilts", values: [-tiltMax, tiltMax], only: plane }],
      series: [{ name: "ref_th", color: "--vref", dash: [6, 4] }, { name: "theta", color: "--il", overlay: true }] },
    { title: "m8.c.position", height: 200, unit: "mm", main: "x", limits: { label: "m8.c.sides", values: [-xMax, xMax], only: plane }, series: [{ name: "ref_x", color: "--vref", dash: [6, 4] }, { name: "x", color: "--vds", overlay: true }] },
    { title: "m8.c.height", height: 160, unit: "mm", main: "z", limits: { label: "m8.c.levels", values: [0, zMax], only: plane }, series: [{ name: "z", color: "--vds", overlay: true }] },
    { title: "m8.c.thrust", height: 160, unit: "newton", main: "thrust1", series: [{ name: "thrust1", color: "--hg", overlay: true }, { name: "thrust2", color: "--lg", overlay: true }] },
    // two of the four probes to a chart, as in M7
    ...[probes.slice(0, 2), probes.slice(2)].map((pair, i) => ({ title: `m8.c.probes${i}`, height: 170, unit: "u", main: pair[0], series: pair.map((name, j) => ({ name, color: COLORS[j], overlay: true })) })),
    { title: "m8.c.command", height: 190, unit: "u", main: "ua1", series: [{ name: "u1", color: "--running", dash: [6, 4] }, { name: "ua1", color: "--hg", overlay: true }, { name: "u2", color: "--vds", dash: [6, 4] }, { name: "ua2", color: "--lg", overlay: true }] },
  ],
  read: ["ref_th", "ref_x", "theta", "omega", "x", "vx", "z", "vz", "a0", "a1", "a2", "a3", "a4", "a5", "thrust1", "thrust2", "u1", "ua1", "u2", "ua2", ...probes],
  peaks: [{ signal: "x", ref: "ref_x", least: 0.001 }, { signal: "theta", ref: "ref_th", least: 0.1 * RAD }],            // a peak of the table rises and falls by at least 1 mm, or 0.1°
  readouts: [
    ...ending.map(r => ({ ...r, only: plane })), ofPivot("stopTime", "s"),
    ofBoth("meanAngle", "deg"), ofBoth("tailAngle", "deg"), ofBoth("peakAngle", "deg", step),
    ofPlane("holdError", "mm"), ofPlane("pastX", "mm", step), ofBoth("pastTarget", "pct", step), ofPlane("heightError", "mm"), ofPlane("minZ", "mm"), ofPlane("finalX", "mm"), ofPlane("finalError", "mm"),
    ofBoth("settled", undefined, { ...step, type: "bool" }), ofBoth("settling", "s", step), ofBoth("settlingNote", undefined, { ...step, type: "code", codes: "m8.note." }), ofBoth("overshoot", "pct", step),
    ofBoth("swingAngle", "deg"), ofPlane("swingX", "mm"), ofBoth("peakU", "u", step), { key: "saturatedSamples", label: "m8.r.saturatedSamples", type: "int" },
    { key: "diverged", label: "kit.r.diverged", type: "bool" }, ofBoth("ref", undefined, { type: "text" }), ...others,
  ],
  readoutsNote: "m8.rounding", readNote: "m8.read.note",
  headline: ["endTime", "stopTime", "meanAngle", "peakAngle", "finalX", "holdError"],
  labels: { run: ["S1-A", "S1-B", "S1-C", "S2-A", "S2-B", "S2-C", "S3-A", "S3-B", "T-A", "T-B", "T-C", "O-A"], f2: ["F2-A", "F2-B", "F2-C", "F2-D"] },
  f2: {
    note: "m8.f2.note", gain: "m8.f2.gain", amp: "u", range: [0.2, 8], phaseTop: 0, reasons: { unstable: "m8.reason.unstable", low: "m8.reason.low" }, freqsHint: "m8.f2.freqs.hint",
    freqs: measure.SUGGESTED_POINTS.map(({ f, amp }) => `${f}@${amp}`).join(", "),
    fields: [
      { key: "amp", label: "m8.f2.amp", unit: "u", limit: measure.LIMITS.amp }, { key: "u0", label: "m8.f2.u0", limit: measure.LIMITS.u0 },
      { key: "kp", label: "m8.f2.kp", limit: measure.LIMITS.kp }, { key: "kd", label: "m8.f2.kd", limit: measure.LIMITS.kd },
      { key: "periods", label: "kit.f.periods", limit: measure.LIMITS.periods, type: "int" },
      { key: "wait", label: "kit.f.wait", unit: "s", limit: measure.LIMITS.wait },
      { key: "window", label: "kit.f.window", type: "choice", options: [["hann", "kit.f.window.hann"], ["rect", "kit.f.window.rect"]] },
    ],
    switches: ["deadzone", "saturation", "quantizer"].map(key => [key, `m8.sw.${key}`]),
    columns: [{ key: "amp", label: "m8.f2.col.amp", unit: "u" }, { key: "thAmp", label: "m8.f2.col.thAmp", unit: "deg" }, { key: "uAmp", label: "m8.f2.col.uAmp", unit: "u" }],
  },
  worksheet: [
    sheet("m8.ws.g1", ["k_hi", "k_lo", "kpu", "kdu", "kp_att", "kd_att", "peak_a", "peak_b", "t_low", "u_low", "peak_c"]),
    sheet("m8.ws.g2", ["ang_w_lo", "ang_w_hi", "ang_r_lo", "ang_r_hi", "trim_w", "trim_r", "trim3_w", "trim3_r", "ang_s2c", "trim_case"]),
    sheet("m8.ws.g3", ["pos_1s_pred", "pos_1s_meas", "end_s3a", "only_trim", "only_x", "kx", "kvx", "err_s3b", "past_s3b"]),
    sheet("m8.ws.gt", ["tr_ang", "tr_trim", "tr_err", "tr_past", "tr_dz"]),
    sheet("m8.ws.go", ["loss_00", "loss_01", "loss_10", "loss_11"]),
  ],
});
