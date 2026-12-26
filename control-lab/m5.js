// The page of M5, "the aeropendulum" (/control-lab/aeropendulum/): its configuration of kit-page.js, which is the page, and the mounting of the live bench
// (m5-bench.js) above it. The fields' limits are in the units of the files (rad); the page shows degrees. Nothing here is a number of the plant: they are read
// from m5-plant.js.
import * as sim from "./m5-sim.js";
import * as measure from "./m5-measure.js";
import * as delivery from "./m5-delivery.js";
import { PARAMS, MAX_ESTIMATOR, RAD } from "./m5-plant.js";
import { startKit } from "./kit-page.js";
import { LANG } from "/assets/pcl/i18n.js";
import { el } from "/assets/notes/widgets/common.js";

const ANY_SEED = sim.LIMITS.seed;
const SWITCHES = [["deadzone", "m5.sw.deadzone"], ["saturation", "m5.sw.saturation"], ["quantizer", "m5.sw.quantizer"], ["noise", "m5.sw.noise"]];
const SHEET = ["u0", "k_local", "asym", "half_ratio", "period", "f90", "g90", "ki_lim"];

const kit = startKit({
  module: sim.MODULE, sim, measure, delivery, example: "open-loop", channels: "m5.channels",
  paths: { sim: "/control-lab/m5-sim.js", measure: "/control-lab/m5-measure.js", delivery: "/control-lab/m5-delivery.js" },
  params: { list: PARAMS, text: "m5.p." }, notes: { scheduled: "m5.ex.scheduled" }, titles: { "open-loop": "m5.ex.openLoop" },
  knobUnits: { "1/rad/s": "1/(rad·s)" },                         // as in the worksheet; knob() takes a unit of 8 characters, and this one has 9
  fields: [
    { key: "theta0", label: "m5.f.theta0", unit: "deg", limit: sim.LIMITS.theta0 },
    { key: "refFrom", label: "m5.f.refFrom", unit: "deg", limit: sim.LIMITS.ref },
    { key: "refTo", label: "m5.f.refTo", unit: "deg", limit: sim.LIMITS.ref },
    { key: "stepTime", label: "kit.f.stepTime", short: "kit.f.stepTime.short", unit: "s", limit: [0, Infinity], type: "optional" },
    { key: "duration", label: "kit.f.duration", unit: "s", limit: sim.LIMITS.duration },
    { key: "delay", label: "kit.f.delay", type: "choice", options: [[0, "kit.f.delay.0"], [1, "kit.f.delay.1"]] },
    { key: "estimatorN", label: "kit.f.estimatorN", limit: [1, MAX_ESTIMATOR], type: "int" },
    { key: "seed", label: "kit.f.seed", limit: ANY_SEED, type: "int" },
  ],
  switches: SWITCHES,
  signals: {
    ref: { label: "kit.s.ref", unit: "deg", held: true }, a0: { label: "m5.s.a0", unit: "deg", held: true }, a1: { label: "m5.s.a1", unit: "degps", held: true },
    theta: { label: "m5.s.theta", unit: "deg" }, omega: { label: "m5.s.omega", unit: "degps" },
    u: { label: "kit.s.u", unit: "u", held: true }, ua: { label: "kit.s.ua", unit: "u", held: true }, probe: { label: "kit.s.probe", unit: "none", held: true },
  },
  charts: [
    { title: "m5.c.angle", height: 260, unit: "deg", main: "theta", series: [{ name: "ref", color: "--vref", dash: [6, 4] }, { name: "theta", color: "--vout", overlay: true }] },
    { title: "kit.c.probe", height: 150, unit: "none", main: "probe", series: [{ name: "probe", color: "--vds", overlay: true }] },
    { title: "m5.c.command", height: 180, unit: "u", main: "ua", series: [{ name: "u", color: "--running", dash: [6, 4] }, { name: "ua", color: "--lg", overlay: true }] },
  ],
  read: ["ref", "a0", "theta", "omega", "ua", "probe"],
  peaks: { signal: "theta", least: 0.1 * RAD },                  // as m5-sim.js counts the summary's peaks
  readouts: [
    { key: "startAngle", label: "m5.r.startAngle", unit: "deg" }, { key: "startU", label: "m5.r.startU", unit: "u" },
    { key: "endAngle", label: "m5.r.endAngle", unit: "deg" }, { key: "endU", label: "m5.r.endU", unit: "u" },
    { key: "lastAngle", label: "m5.r.lastAngle", unit: "deg" }, { key: "swing", label: "m5.r.swing", unit: "deg" },
    { key: "maxAngle", label: "m5.r.maxAngle", unit: "deg" }, { key: "minAngle", label: "m5.r.minAngle", unit: "deg" },
    { key: "peaks", label: "m5.r.peaks", type: "int" }, { key: "firstPeakTime", label: "m5.r.firstPeakTime", unit: "s" }, { key: "lastPeakTime", label: "m5.r.lastPeakTime", unit: "s" },
    { key: "settled", label: "kit.r.settled", type: "bool", step: true }, { key: "settling", label: "m5.r.settling", unit: "s", step: true },
    { key: "overshoot", label: "kit.r.overshoot", unit: "pct", step: true }, { key: "error", label: "m5.r.error", unit: "deg", step: true },
    { key: "peakU", label: "kit.r.peakU", unit: "u" }, { key: "saturatedSamples", label: "kit.r.saturatedSamples", type: "int" },
    { key: "touchedStop", label: "m5.r.touchedStop", type: "bool" }, { key: "stopSamples", label: "m5.r.stopSamples", type: "int" },
    { key: "diverged", label: "kit.r.diverged", type: "bool" }, { key: "probeName", label: "kit.r.probeName", type: "text" },
  ],
  headline: ["endAngle", "endU", "settling"],
  labels: { run: ["S1-A", "S1-B", "S3-A", "S3-B", "S3-C", "S3-D", "S3-E", "S4-A", "S4-B", "T-A", "T-B"], f2: ["F2-15", "F2-60"] },
  f2: {
    note: "m5.f2.note", gain: "m5.f2.gain", amp: "deg", range: [0.1, 5], phaseTop: 30, freqs: "0.1, 0.2, 0.4, 0.6, 0.8, 0.9, 1, 1.1, 1.3, 1.6, 2.2, 2.7",
    fields: [
      { key: "theta0", label: "m5.f2.theta0", unit: "deg", limit: measure.LIMITS.theta0 },
      { key: "amp", label: "m5.f2.amp", unit: "deg", limit: measure.LIMITS.amp },
      { key: "periods", label: "kit.f.periods", limit: measure.LIMITS.periods, type: "int" },
      { key: "wait", label: "kit.f.wait", unit: "s", limit: measure.LIMITS.wait },
      { key: "window", label: "kit.f.window", type: "choice", options: [["hann", "kit.f.window.hann"], ["rect", "kit.f.window.rect"]] },
      { key: "seed", label: "kit.f.seed", limit: measure.LIMITS.seed, type: "int" },
    ],
    switches: SWITCHES,
    columns: [{ key: "amp", label: "m5.f2.col.amp", unit: "deg" }, { key: "swing", label: "m5.f2.col.swing", unit: "deg" }, { key: "counts", label: "m5.f2.col.counts", unit: "none" }, { key: "uAmp", label: "kit.f2.col.uAmp", unit: "u" }],
  },
  worksheet: [15, 60].map(angle => ({ title: `m5.ws.at${angle}`, fields: SHEET.map(id => ({ id: `${id}_${angle}`, label: `m5.ws.${id}` })) })),
});

// The live bench, loaded apart from the page: if it does not load, the simulator, the record and the file work as before, and the bench's place says so.
// The button that shows the lesson's run on the bench is in the result only once the bench is there.
const pt = LANG === "pt", place = document.getElementById("live-bench"), summary = document.getElementById("m5b-static-summary");
if (summary) summary.textContent = pt ? "Diagrama estático" : "Static diagram";
if (place) import("./m5-bench.js").then(({ mountBench }) => {
  const bench = mountBench(place, { pt, getLua: kit.getLua, revision: kit.revision });
  kit.slot.append(el("button", { type: "button", class: "quiet", id: "m5b-view-run", text: pt ? "Ver na bancada" : "View on the bench", onclick: () => {
    const run = kit.shownRun();
    if (!run) return;
    bench.showRun(...run);
    place.scrollIntoView({ block: "start" });
    place.focus({ preventScroll: true });
  } }));
}).catch(e => {
  console.warn("m5: the live bench", e);
  place.append(el("p", { class: "kit-note", role: "status", text: pt ? "A bancada ao vivo não carregou. O simulador abaixo funciona normalmente."
    : "The live bench did not load. The simulator below works as usual." }));
});
