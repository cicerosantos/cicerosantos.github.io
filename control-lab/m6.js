// The page of M6, "the ball and beam" (/control-lab/ball-beam/): its configuration of kit-page.js, which is the page. The fields' limits are in the units of
// the files (m, and degrees for the base's tilt); the page shows mm. Nothing here is a number of the plant: they are read from m6-plant.js.
import * as sim from "./m6-sim.js";
import * as measure from "./m6-measure.js";
import * as delivery from "./m6-delivery.js";
import { PARAMS, derived } from "./m6-plant.js";
import { startKit } from "./kit-page.js";

const { accel, gain } = derived();
const xMax = PARAMS.xMax.value;
const SWITCHES = [["saturation", "m6.sw.saturation"], ["quantizer", "m6.sw.quantizer"], ["deadband", "m6.sw.deadband"], ["noise", "m6.sw.noise"]];
const DELAY = { key: "delay", label: "kit.f.delay", type: "choice", options: [[0, "kit.f.delay.0"], [1, "kit.f.delay.1"]] };
const common = LIMITS => [
  { key: "tiltDeg", label: "m6.f.tilt", unit: "tilt", limit: LIMITS.tiltDeg }, DELAY,
  { key: "estimatorN", label: "kit.f.estimatorN", limit: LIMITS.estimatorN, type: "int" },
  { key: "seed", label: "kit.f.seed", limit: LIMITS.seed, type: "int" },
];
const sheet = (title, ids) => ({ title, fields: ids.map(id => ({ id, label: `m6.ws.${id.replace(/_[ab]$/, "")}` })) });
const budget = d => ["fc", "pm_lead", "pm_servo", "pm_zoh", "pm_delay", "pm_total"].map(id => `${id}_${d}`);

startKit({
  module: sim.MODULE, sim, measure, delivery, example: "open-loop", channels: "m6.channels",
  paths: { sim: "/control-lab/m6-sim.js", measure: "/control-lab/m6-measure.js", delivery: "/control-lab/m6-delivery.js" },
  params: { list: PARAMS, text: "m6.p.", derived: [{ label: "m6.p.accel", value: accel, unit: "m/s²", note: "m6.p.accel.n" }, { label: "m6.p.gain", value: gain, unit: "m/s²", note: "m6.p.gain.n" }] },
  fields: [
    { key: "x0", label: "m6.f.x0", unit: "mm", limit: sim.LIMITS.x0 },
    { key: "refFrom", label: "m6.f.refFrom", unit: "mm", limit: sim.LIMITS.ref },
    { key: "refTo", label: "m6.f.refTo", unit: "mm", limit: sim.LIMITS.ref },
    { key: "stepTime", label: "kit.f.stepTime", short: "kit.f.stepTime.short", unit: "s", limit: [0, Infinity], type: "optional" },
    { key: "duration", label: "kit.f.duration", unit: "s", limit: sim.LIMITS.duration },
    ...common(sim.LIMITS),
  ],
  switches: SWITCHES,
  signals: {
    ref: { label: "kit.s.ref", unit: "mm", held: true }, a0: { label: "m6.s.a0", unit: "mm", held: true }, a1: { label: "m6.s.a1", unit: "mmps", held: true },
    x: { label: "m6.s.x", unit: "mm" }, v: { label: "m6.s.v", unit: "mmps" }, alpha: { label: "m6.s.alpha", unit: "deg" },
    u: { label: "kit.s.u", unit: "u", held: true }, ua: { label: "kit.s.ua", unit: "u", held: true }, probe: { label: "kit.s.probe", unit: "none", held: true },
  },
  charts: [
    { title: "m6.c.position", height: 260, unit: "mm", main: "x", limits: { label: "m6.c.stops", values: [-xMax, xMax] },
      series: [{ name: "ref", color: "--vref", dash: [6, 4] }, { name: "x", color: "--vout", overlay: true }] },
    { title: "m6.c.beam", height: 170, unit: "deg", main: "alpha", series: [{ name: "alpha", color: "--il", overlay: true }] },
    { title: "kit.c.probe", height: 150, unit: "none", main: "probe", series: [{ name: "probe", color: "--vds", overlay: true }] },
    { title: "m6.c.command", height: 180, unit: "u", main: "ua", series: [{ name: "u", color: "--running", dash: [6, 4] }, { name: "ua", color: "--lg", overlay: true }] },
  ],
  read: ["ref", "a0", "x", "v", "alpha", "ua", "probe"],
  peaks: { signal: "x", least: 0.001 },                          // m: a peak of the table rises and falls by at least 1 mm
  readouts: [
    { key: "finalX", label: "m6.r.finalX", unit: "mm" }, { key: "finalError", label: "m6.r.finalError", unit: "mm" }, { key: "residualSwing", label: "m6.r.residualSwing", unit: "mm" },
    { key: "stopTime", label: "m6.r.stopTime", unit: "s" },
    { key: "settled", label: "kit.r.settled", type: "bool", step: true }, { key: "settling", label: "m6.r.settling", unit: "s", step: true },
    { key: "settlingNote", label: "m6.r.settlingNote", type: "code", codes: "m6.note.", step: true }, { key: "overshoot", label: "kit.r.overshoot", unit: "pct", step: true },
    { key: "uStd", label: "m6.r.uStd", unit: "u" }, { key: "alphaStd", label: "m6.r.alphaStd", unit: "deg" },
    { key: "peakU", label: "m6.r.peakU", unit: "u", step: true }, { key: "saturatedSamples", label: "kit.r.saturatedSamples", type: "int" },
    { key: "diverged", label: "kit.r.diverged", type: "bool" }, { key: "probeName", label: "kit.r.probeName", type: "text" },
  ],
  headline: ["finalX", "stopTime", "settling"],
  labels: { run: ["S1-A", "S1-B", "S1-C", "S2-A", "S2-B", "S3-A", "S3-B", "S3-C", "S3-D", "T-A", "T-B"], f2: ["F2-A", "F2-B", "F2-C", "F2-D"] },
  f2: {
    note: "m6.f2.note", gain: "m6.f2.gain", amp: "mm", range: [0.1, 5], phaseTop: 0, reasons: { saturation: "m6.reason.saturation" },
    freqs: "0.2, 0.3, 0.4, 0.55, 0.7, 1",                         // all at the amplitude of the settings: one for each point is the student's to find
    fields: [
      { key: "amp", label: "m6.f2.amp", unit: "mm", limit: measure.LIMITS.amp },
      { key: "kp", label: "m6.f2.kp", limit: measure.LIMITS.kp }, { key: "kd", label: "m6.f2.kd", limit: measure.LIMITS.kd }, { key: "beta", label: "m6.f2.beta", short: "m6.f2.beta.short", limit: measure.LIMITS.beta },
      { key: "periods", label: "kit.f.periods", limit: measure.LIMITS.periods, type: "int" },
      { key: "wait", label: "kit.f.wait", unit: "s", limit: measure.LIMITS.wait },
      { key: "window", label: "kit.f.window", type: "choice", options: [["hann", "kit.f.window.hann"], ["rect", "kit.f.window.rect"]] },
      ...common(measure.LIMITS),
    ],
    switches: SWITCHES,
    columns: [{ key: "amp", label: "m6.f2.col.amp", unit: "mm" }, { key: "xAmp", label: "m6.f2.col.xAmp", unit: "mm" }, { key: "uAmp", label: "kit.f2.col.uAmp", unit: "u" }],
  },
  worksheet: [
    sheet("m6.ws.g1", ["t_stop_open", "period_hi", "peak_ratio_hi", "period_lo", "peak_ratio_lo"]),
    sheet("m6.ws.g2a", budget("a")), sheet("m6.ws.g2f", ["plant_gain_db", "plant_phase"]), sheet("m6.ws.g2b", budget("b")),
    sheet("m6.ws.g3", ["u_std_raw", "u_std_filt", "pm_filter", "step_sat"]),
    sheet("m6.ws.g4", ["e_pd", "pm_int", "e_int"]),
  ],
});
