// The page of M7, "the self-balancing robot" (/control-lab/balancing-robot/): its configuration of kit-page.js, which is the page. The fields' limits are in the units of
// the files (m, N, s; degrees and degrees per second for the initial tilt and the gyroscope's bias); the page shows mm and degrees. Nothing here is a number of the plant: they are
// read from m7-plant.js. No title, label or note says what a run shows: the sessions ask for a prediction of it first.
import * as sim from "./m7-sim.js";
import * as measure from "./m7-measure.js";
import * as delivery from "./m7-delivery.js";
import { PARAMS, SWITCHES, derived } from "./m7-plant.js";
import { startKit, RUN_READOUTS } from "./kit-page.js";

const { p, k, K } = derived(), fall = PARAMS.thFall.value;
const free = { mount: ["free"] }, bench = { mount: ["bench"] };
// The readings of the kinds of run: with the mounting's own only, so that what cannot be read in one is not in its list
const [ending, others] = [["endTime", "endWhy"], ["unwritten", "probeNames"]].map(keys => RUN_READOUTS.filter(r => keys.includes(r.key)));
const reading = only => (key, unit, more = {}) => ({ key, label: `m7.r.${key}`, unit, only, ...more }), ofFree = reading(free), ofBench = reading(bench), step = { step: true };
const probes = [1, 2, 3, 4].map(i => `probe${i}`), COLORS = ["--vds", "--id"];
const sheet = (title, ids) => ({ title, fields: ids.map(id => ({ id, label: `m7.ws.${id}` })) });

startKit({
  module: sim.MODULE, sim, measure, delivery, example: "tilt-pd",
  paths: { sim: "/control-lab/m7-sim.js", measure: "/control-lab/m7-measure.js", delivery: "/control-lab/m7-delivery.js" },
  params: { list: PARAMS, text: "m7.p.", asIs: ["w0"], derived: [
    { label: "m7.p.pole", value: p, unit: "rad/s", note: "m7.p.pole.n", asIs: true }, { label: "m7.p.gain", value: k, unit: "rad/s²", note: "m7.p.gain.n" },
    { label: "m7.p.kvs", value: K * PARAMS.vBus.value, unit: "rad/s", note: "m7.p.kvs.n", asIs: true },
  ] },
  notes: { "tilt-filter": "m7.ex.filter" }, titles: { cascade: "m7.ex.cascade" },
  ports: Object.fromEntries(["A0", "A1", "A2", "A3", "PWM1"].map(name => [name, `m7.port.${name}`])), ends: { fell: "m7.end.fell" },
  knobUnits: { "rad s/m": "rad·s/m" },
  fields: [
    { key: "mount", label: "m7.f.mount", type: "choice", options: [["free", "m7.f.mount.free"], ["bench", "m7.f.mount.bench"]] },
    { key: "duration", label: "kit.f.duration", unit: "s", limit: sim.LIMITS.duration },
    { key: "tilt0Deg", label: "m7.f.tilt0Deg", unit: "tilt", limit: sim.LIMITS.tilt0Deg },
    { key: "stepTime", label: "kit.f.stepTime", short: "kit.f.stepTime.short", unit: "s", limit: sim.LIMITS.time, type: "optional" },
    { key: "refFrom", label: "m7.f.refFrom", unit: "mm", limit: sim.LIMITS.ref },
    { key: "refTo", label: "m7.f.refTo", unit: "mm", limit: sim.LIMITS.ref },
    { key: "biasDeg", label: "m7.f.biasDeg", limit: sim.LIMITS.biasDeg },
    { key: "pushTime", label: "m7.f.pushTime", short: "m7.f.pushTime.short", unit: "s", limit: sim.LIMITS.time, type: "optional" },
    { key: "push", label: "m7.f.push", short: "m7.f.push.short", limit: sim.LIMITS.push },
    { key: "delay", label: "m7.f.delay", limit: sim.LIMITS.delay, type: "int" },
    { key: "seed", label: "kit.f.seed", limit: sim.LIMITS.seed, type: "int" },
  ],
  switches: SWITCHES.map(key => [key, `m7.sw.${key}`]),
  signals: {
    ref_x: { label: "kit.s.ref", unit: "mm", held: true }, x: { label: "m7.s.x", unit: "mm" }, v: { label: "m7.s.v", unit: "mmps" }, th: { label: "m7.s.th", unit: "deg" }, om: { label: "m7.s.om", unit: "degps" },
    a0: { label: "m7.s.a0", unit: "mm", held: true }, a1: { label: "m7.s.a1", unit: "mmps", held: true }, a2: { label: "m7.s.a2", unit: "deg", held: true }, a3: { label: "m7.s.a3", unit: "degps", held: true },
    u1: { label: "kit.s.u", unit: "u", held: true }, ua1: { label: "kit.s.ua", unit: "u", held: true }, ...Object.fromEntries(probes.map(name => [name, { label: "kit.s.probe", unit: "u", held: true }])),   // as the code gives it, with four digits: 0.0175 rad is 1°
  },
  charts: [
    { title: "m7.c.position", height: 220, unit: "mm", main: "x", series: [{ name: "ref_x", color: "--vref", dash: [6, 4] }, { name: "x", color: "--vout", overlay: true }] },
    { title: "m7.c.tilt", height: 220, unit: "deg", main: "th", limits: { label: "m7.c.fall", values: [-fall, fall], only: free }, series: [{ name: "a2", color: "--vref" }, { name: "th", color: "--il", overlay: true }] },
    { title: "m7.c.speed", height: 160, unit: "mmps", main: "v", series: [{ name: "a1", color: "--vref" }, { name: "v", color: "--vout", overlay: true }] },
    // two of the four probes to a chart, so that an estimate and its reference are on the same axis
    ...[probes.slice(0, 2), probes.slice(2)].map((pair, i) => ({ title: `m7.c.probes${i}`, height: 170, unit: "u", main: pair[0], series: pair.map((name, j) => ({ name, color: COLORS[j], overlay: true })) })),
    { title: "m7.c.command", height: 180, unit: "u", main: "u1", series: [{ name: "u1", color: "--running", dash: [6, 4] }, { name: "ua1", color: "--lg", overlay: true }] },
  ],
  read: ["ref_x", "x", "v", "th", "om", "a0", "a1", "a2", "a3", "u1", "ua1", ...probes],
  peaks: { signal: "x", ref: "ref_x", least: 0.001 },            // m: a peak of the table rises and falls by at least 1 mm
  readouts: [
    ...ending, ofFree("tiltStart", "deg"), ofFree("tiltEnd", "deg"), ofFree("tiltPeak", "deg"), ofFree("tiltBandTime", "s"),
    ofFree("finalX", "mm"), ofFree("finalV", "mmps"), ofFree("peakV", "mmps"), ofFree("tailError", "mm"), ofFree("tailSwing", "mm"), ofFree("tailSpeed", "mmps"), ofFree("lateError", "mm"),
    ofFree("past", "mm", step), ofFree("back", "mm", step), ofFree("backTime", "s", step),
    ofBench("benchRest", "deg"), ofBench("benchMove", "deg"),
    ofFree("peakU", "u"), ofFree("peakULate", "u"), { key: "saturatedSamples", label: "kit.r.saturatedSamples", type: "int", only: free },
    { key: "diverged", label: "kit.r.diverged", type: "bool" }, ...others,
  ],
  readoutsNote: "m7.rounding",
  headline: ["endTime", "tiltEnd", "finalX", "lateError", "benchRest", "benchMove"],
  labels: { run: ["S1-A", "S1-B", "S1-C", "S1-D", "S2-A", "S2-B", "S3-A", "S3-B", "T-A", "T-B", "T-C"], f2: ["F2-A", "F2-B", "F2-C", "F2-D"] },
  f2: {
    note: "m7.f2.note", gain: "m7.f2.gain", amp: "tilt", range: [0.1, 20], phaseTop: 0, reasons: { fell: "m7.end.fell", unstable: "m7.reason.unstable", saturation: "m7.reason.saturation" },
    freqs: measure.SUGGESTED_POINTS.map(({ f, amp }) => (amp === measure.DEFAULT_SETTINGS.amp ? `${f}` : `${f}@${amp}`)).join(", "),
    fields: [
      { key: "amp", label: "m7.f2.amp", unit: "tilt", limit: measure.LIMITS.amp },
      { key: "kp", label: "m7.f2.kp", limit: measure.LIMITS.kp }, { key: "kd", label: "m7.f2.kd", limit: measure.LIMITS.kd },
      { key: "periods", label: "kit.f.periods", limit: measure.LIMITS.periods, type: "int" },
      { key: "wait", label: "kit.f.wait", unit: "s", limit: measure.LIMITS.wait },
      { key: "window", label: "kit.f.window", type: "choice", options: [["hann", "kit.f.window.hann"], ["rect", "kit.f.window.rect"]] },
      { key: "delay", label: "m7.f.delay", limit: measure.LIMITS.delay, type: "int" },
    ],
    switches: [],
    columns: [{ key: "amp", label: "m7.f2.col.amp", unit: "tilt" }, { key: "thAmp", label: "m7.f2.col.thAmp", unit: "deg" }, { key: "uAmp", label: "kit.f2.col.uAmp", unit: "u" }],
  },
  worksheet: [
    sheet("m7.ws.g1", ["kp_min_pred", "kp_min_meas", "pd_kp", "pd_kd", "pd_t_band", "end_s1c", "kw"]),
    sheet("m7.ws.g2", [...["a", "b", "sel"].flatMap(which => [`tau_${which}`, `rest_${which}`, `push_${which}`]), "v_mean_s2b"]),
    sheet("m7.ws.g3", ["stop_pred", "stop_meas", "back_time", "range_s3b"]),
    sheet("m7.ws.gt", ["tr_err_before", "tr_err_plus", "tr_past_plus", "tr_err_minus", "tr_past_minus"]),
    sheet("m7.ws.gf", ["f2_gain_low", "f2_phase_low"]),
  ],
});
