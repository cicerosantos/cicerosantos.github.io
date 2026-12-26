// The reference curve of the analyzer's page: the buck's sampled-data model of the notes (sine-correlation-test, model-fitting; discrete.js's sampledPlant and
// plantResponse), with the centred pulse's delay and with the aliases of the sampling that the measurement through the plant's ZOH-and-PWM carries (0.07 dB at
// 15 kHz, 0.14 at 20, 0.35 at 30 and 1.2 dB at 50 kHz, the notes). sampledPlant takes the fraction of the period at which the duty change acts, δ: with the
// pulse centred, the duty written after a sample takes effect 1.5·Ts + dt/2 later, which is the plant's latency z⁻¹ (in plantResponse) and δ = 0.5 + dt/(2·Ts).
// Over the duty applied ("applied") the period of latency is left out: the model times e^{+jωTs}. The averaged stage is the validated one of
// power-labs/converters/buck/converter.js (PLANT), and the operating point's duty is the ideal Vout/Vin: the plant's D0 (0.387) is larger, for the diodes and
// the resistances (the page's buck is about 0.13 dB below this model at the peak, divergence D18).
import { sampledPlant, plantResponse } from "../assets/notes/widgets/discrete.js";
import { PLANT } from "../power-labs/converters/buck/converter.js";
import { cmul, cexpj } from "../power-labs/complex.js";
import { magDb, phaseDeg } from "./core/zpk.js";
import { interpolate, onBranch } from "../assets/pcl/phase.js";

export const delayOf = (T, dt, input) => (input === "applied" ? 0.5 : 1.5) * T + dt / 2;

const stageOf = op => ({
  L: op.L ?? PLANT.L,
  R: op.RL !== undefined && op.RON !== undefined ? op.RL + op.RON : (op.R ?? PLANT.R),
  C: op.C ?? PLANT.C,
  ESR: op.ESR ?? PLANT.ESR,
});
const plantKey = op => {
  const st = stageOf(op);
  return [op.vin, op.load, op.T, op.dt, st.L, st.R, st.C, st.ESR].join();
};

const plants = new Map();
const plantOf = op => {
  const key = plantKey(op);
  if (!plants.has(key)) plants.set(key, sampledPlant("buck", stageOf(op), { vin: op.vin, r: op.load, duty: 0.5 + op.dt / (2 * op.T) }, op.T));
  return plants.get(key);
};

// The model at f Hz as { db, deg } (deg wrapped to ±180°), for the operating point op of analyzer-core.js's operatingPoint.
export function referenceAt(f, op, input = "written") {
  const h = plantResponse(plantOf(op), f, op.T);
  const v = input === "applied" ? cmul(h, cexpj(2 * Math.PI * f * op.T)) : h;
  return { db: magDb(v), deg: phaseDeg(v) };
}

// The model's phase made continuous, in degrees: the exact angle at f, on the turn a fine grid (unwrapped step by step, a few degrees each) says. The grid
// only chooses the turn, so there is no interpolation error in the angle.
const GRID = Array.from({ length: 600 }, (_, i) => 50 * (90e3 / 50) ** (i / 599));
const grids = new Map();
// The cached grid of op's unwrapped phase (one entry per input and plant: the key holds vin, load, T, dt, L, R, C and ESR), as modelPhase reads it.
export function phaseGrid(op, input = "written") {
  const key = [input, plantKey(op)].join();
  if (!grids.has(key)) { let prev = 0; grids.set(key, GRID.map(g => { const v = referenceAt(g, op, input).deg; prev = v + 360 * Math.round((prev - v) / 360); return prev; })); }
  return grids.get(key);
}
// The number of entries in the two caches (for the tests: a plant that differs in one part only is another entry)
export const cacheSizes = () => ({ plants: plants.size, grids: grids.size });
export function modelPhase(f, op, input = "written") {
  const exact = referenceAt(f, op, input).deg, near = interpolate(GRID, phaseGrid(op, input), f);
  return Number.isFinite(near) ? exact + 360 * Math.round((near - exact) / 360) : exact;
}

// A measured phase (wrapped) put on the model's turn: the points of a sparse list, 1k and 50k, are hundreds of degrees apart, and only the model says how many
// turns lie between them. The value is the measured one, moved by whole turns.
export const onModelBranch = (deg, f, op, input = "written") => onBranch(deg, modelPhase(f, op, input));
