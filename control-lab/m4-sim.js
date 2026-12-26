// M4, "direct design in z" (F6): pure ES time-domain simulation with inter-sample recording.
//
// Simulates any controller designed by m4-core.js (1-DOF { b, a } or 2-DOF { r, s, tGain }):
//   "buck"   Switched buck via core/plants/buck.js (Case 0 centred pulse), recording samples at k*Ts
//            and sub-samples inside each switching period from buckPlant.trace. Default small step
//            9.0 -> 9.1 V (the minimum-time deadbeat still saturates one sample there; 9.0 -> 9.03 V does
//            not). Supports plantGainScale / plantTauScale mismatch and saturation toggle.
//   "motor"  Virtual Pololu 25D motor via m3-plant.js advanceExact with subSamples steps per period,
//            supporting saturation, deadzone, encoder, noise switches and plantGainScale / plantTauScale
//            mismatch.
//
// The 2-DOF controller runs Δu[k] = T·Δr[k−m] − Σ s_i·Δy[k−i] − Σ r_i·Δu[k−i], m = deg R (see m4-core.js): the
// sampled response from r to y is B·T/A_cl.
//
// Saturation. "saturation" is the controller's limit: on, the command is clamped to [uMin, uMax] ([0, DMAX] for the
// buck, [-1, 1] for the motor) and the controller keeps the clamped value (anti-windup); saturatedSamples counts the
// samples it clamped. Off, the controller is linear, and what the actuator does with a command outside its physical
// range ([0, 1] for the buck's PWM, [-1, 1] for the motor's supply) is counted in outOfRangeSamples and said in
// warnings: the switched buck clips it (the run is then NOT the unconstrained linear response), the virtual motor
// applies it linearly beyond its supply.
//
// The step. stepTime null runs without a step; otherwise its sample round(stepTime·fs) must leave at least
// MIN_SAMPLES_AFTER_STEP samples in the record (checkSimSettings, which does not know the design). The output responds
// only responseDelayOf(design) samples after the step: a run with fewer than responseDelay + MIN_SAMPLES_AFTER_STEP
// samples after it keeps its record but has metrics, sampleRipple and interSampleRipple null, measurable false and a
// warning (never a "settled at 0 s" on the old steady state). A nonlinearity can hold the output longer (the motor's
// dead zone): for a step of nonzero size the clean output must also have moved (observedDelay, by more than
// RESPONSE_FRACTION of the step) with MIN_SAMPLES_AFTER_STEP samples left after that, else the same null metrics and a
// warning that says which condition failed.
//
// Result fields of the step: kStep, responseDelay (from the design), observedDelay (samples to the first move of the
// clean output, null without a step, with a step of size 0, or if it never moved), measurable (null without a step).
//
// Exports:
//   SIM_LIMITS, SIM_DEFAULTS, MIN_SAMPLES_AFTER_STEP, RESPONSE_FRACTION, defaultSimSettings(plant),
//   checkSimSettings(plant, simSettings, fs)
//   simulateDirectZ(design, simSettings)
import { buckPlant } from "./core/plants/buck.js";
import { stepMetrics } from "./core/metrics.js";
import { rng } from "./core/rng.js";
import { DMAX } from "./design-plant.js";
import { paramsOf, derived, advanceExact } from "./m3-plant.js";
import { PLANTS, responseDelayOf } from "./m4-core.js";

const isNum = v => typeof v === "number" && Number.isFinite(v);
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const within = (v, [lo, hi]) => isNum(v) && v >= lo && v <= hi;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const DIVERGE_LIMIT = 1e12;
export const MIN_SAMPLES_AFTER_STEP = 4;
export const RESPONSE_FRACTION = 1e-6;

// Samples after kStep until the clean output yc leaves yc[kStep] by more than RESPONSE_FRACTION·|step| (and more than
// the rounding of its own size), or null if it never does in the record.
function firstMove(yc, kStep, step) {
  if (!(kStep < yc.length)) return null;
  const y0 = yc[kStep];
  const tol = Math.max(RESPONSE_FRACTION * Math.abs(step), 64 * Number.EPSILON * Math.max(1, Math.abs(y0)));
  for (let k = kStep; k < yc.length; k++) if (!(Math.abs(yc[k] - y0) <= tol)) return k - kStep;
  return null;
}
const ACTUATOR = Object.freeze({ buck: Object.freeze([0, 1]), motor: Object.freeze([-1, 1]) });

export const SIM_LIMITS = Object.freeze({
  buck: Object.freeze({
    duration: Object.freeze([1e-4, 0.01]),     // s (20 to 2000 samples at 200 kHz)
    ref: Object.freeze([1, 18]),               // V
  }),
  motor: Object.freeze({
    duration: Object.freeze([0.02, 10]),       // s
    ref: Object.freeze([-20, 20]),             // rad/s
  }),
  plantGainScale: Object.freeze([0.5, 2.0]),
  plantTauScale: Object.freeze([0.5, 2.0]),
  subSamples: Object.freeze([1, 40]),
  seed: Object.freeze([0, 4294967295]),
  maxSamples: 5000,
});

export const SIM_DEFAULTS = Object.freeze({
  buck: Object.freeze({
    duration: 0.0005,          // 0.5 ms (100 samples at 200 kHz)
    stepTime: 0.00005,         // 50 us (sample 10)
    refFrom: 9.0,
    refTo: 9.1,
    saturation: true,
    deadzone: false,
    encoder: false,
    noise: false,
    plantGainScale: 1.0,
    plantTauScale: 1.0,
    subSamples: 12,            // buckPlant centred with points=3 records 12 sub-samples/period
    seed: 1,
  }),
  motor: Object.freeze({
    duration: 0.5,             // 0.5 s (100 samples at 200 Hz)
    stepTime: 0.05,            // 50 ms (sample 10)
    refFrom: 0.0,
    refTo: 5.0,                // rad/s
    saturation: true,
    deadzone: false,
    encoder: false,
    noise: false,
    plantGainScale: 1.0,
    plantTauScale: 1.0,
    subSamples: 10,
    seed: 1,
  }),
});

export const SIM_SETTING_KEYS = Object.freeze([
  "duration", "stepTime", "refFrom", "refTo",
  "saturation", "deadzone", "encoder", "noise",
  "plantGainScale", "plantTauScale", "subSamples", "seed",
]);

export function defaultSimSettings(plant = "buck") {
  if (!PLANTS.includes(plant)) throw new Error(`m4-sim: plant must be one of ${PLANTS.join(", ")}`);
  return { ...SIM_DEFAULTS[plant] };
}

// Strict validation of simulation settings against SIM_LIMITS.
export function checkSimSettings(plant, raw, fs) {
  const bad = why => ({ ok: false, settings: null, error: `m4-sim: ${why}` });
  if (!PLANTS.includes(plant)) return bad(`plant must be one of ${PLANTS.join(", ")}`);
  if (!isObj(raw)) return bad("simSettings must be an object");
  if (!(isNum(fs) && fs > 0)) return bad("fs must be a positive finite number");

  const s = { ...SIM_DEFAULTS[plant], ...raw };
  for (const k of Object.keys(raw)) {
    if (!SIM_SETTING_KEYS.includes(k)) return bad(`unknown simulation setting "${k}"`);
  }

  const lim = SIM_LIMITS[plant];
  if (!within(s.duration, lim.duration)) return bad(`duration must be in [${lim.duration[0]}, ${lim.duration[1]}] s`);
  const n = Math.round(s.duration * fs);
  if (!(n >= 4 && n <= SIM_LIMITS.maxSamples)) return bad(`sample count ${n} must be in [4, ${SIM_LIMITS.maxSamples}]`);
  if (!(s.stepTime === null || (isNum(s.stepTime) && s.stepTime >= 0 && s.stepTime <= s.duration))) {
    return bad("stepTime must be null or in [0, duration]");
  }
  if (s.stepTime !== null) {
    const kStep = Math.round(s.stepTime * fs);
    if (!(n - kStep >= MIN_SAMPLES_AFTER_STEP)) {
      return bad(`the step falls at sample ${kStep} of ${n}: leave at least ${MIN_SAMPLES_AFTER_STEP} samples after it (or stepTime null for no step)`);
    }
  }
  if (!within(s.refFrom, lim.ref) || !within(s.refTo, lim.ref)) {
    return bad(`refFrom and refTo must be in [${lim.ref[0]}, ${lim.ref[1]}]`);
  }
  for (const flag of ["saturation", "deadzone", "encoder", "noise"]) {
    if (typeof s[flag] !== "boolean") return bad(`${flag} must be a boolean`);
  }
  if (!within(s.plantGainScale, SIM_LIMITS.plantGainScale)) {
    return bad(`plantGainScale must be in [${SIM_LIMITS.plantGainScale[0]}, ${SIM_LIMITS.plantGainScale[1]}]`);
  }
  if (!within(s.plantTauScale, SIM_LIMITS.plantTauScale)) {
    return bad(`plantTauScale must be in [${SIM_LIMITS.plantTauScale[0]}, ${SIM_LIMITS.plantTauScale[1]}]`);
  }
  if (!(Number.isInteger(s.subSamples) && within(s.subSamples, SIM_LIMITS.subSamples))) {
    return bad(`subSamples must be an integer in [${SIM_LIMITS.subSamples[0]}, ${SIM_LIMITS.subSamples[1]}]`);
  }
  if (!(Number.isInteger(s.seed) && within(s.seed, SIM_LIMITS.seed))) {
    return bad(`seed must be an integer in [${SIM_LIMITS.seed[0]}, ${SIM_LIMITS.seed[1]}]`);
  }

  return { ok: true, settings: Object.fromEntries(SIM_SETTING_KEYS.map(k => [k, s[k]])), error: null };
}

// Create a stateful 1-DOF or 2-DOF controller runner with optional anti-windup clamping.
function makeControllerRunner(design, { y0, dss, uMin, uMax, saturation }) {
  if (design.structure === "2-dof") {
    const { r, s, tGain } = design.controller;
    const m = r.length - 1;                    // deg R: T·Δr enters m samples late
    if (s.length !== r.length) throw new Error("m4-sim: 2-DOF s must be padded to the length of r");
    const dr = new Array(m + 1).fill(0);       // dr[i] = Δr[k − i]
    const dy = new Array(s.length).fill(0);    // dy[i] = Δy[k − i]
    const du = new Array(r.length).fill(0);    // du[i − 1] = Δu[k − i]
    return (ref, y) => {
      dr.unshift(ref - y0);
      dr.pop();
      const dyk = y - y0;
      dy.unshift(dyk);
      dy.pop();
      let v = tGain * dr[m];
      for (let i = 0; i < s.length; i++) v -= s[i] * dy[i];
      for (let i = 1; i < r.length; i++) v -= r[i] * du[i - 1];
      const uRaw = dss + v;
      const uClamped = saturation ? clamp(uRaw, uMin, uMax) : uRaw;
      const duStore = saturation ? uClamped - dss : v;
      du.unshift(duStore);
      du.pop();
      return { u: uRaw, uApplied: uClamped };
    };
  }

  // 1-DOF: u[k] = dss + sum(b[i]*e[k-i]) - sum(a[i]*du[k-i])
  const { b, a } = design.controller;
  const e = new Array(b.length).fill(0);
  const du = new Array(a.length).fill(0);
  return (ref, y) => {
    e.unshift(ref - y);
    e.pop();
    let v = 0;
    for (let i = 0; i < b.length; i++) v += b[i] * e[i];
    for (let i = 1; i < a.length; i++) v -= a[i] * du[i - 1];
    const uRaw = dss + v;
    const uClamped = saturation ? clamp(uRaw, uMin, uMax) : uRaw;
    const duStore = saturation ? uClamped - dss : v;
    du.unshift(duStore);
    du.pop();
    return { u: uRaw, uApplied: uClamped };
  };
}

// Compute inter-sample ripple (peak-to-peak excursion of sub-samples in the post-step tail)
// and sample ripple (peak-to-peak of sampled y in the same tail).
function computeRipples({ yc, subT, subY, kStep, n, T, settleHint }) {
  if (kStep === null || kStep >= n - 2) return { interSampleRipple: 0, sampleRipple: 0 };
  const postLen = n - kStep;
  const skip = Math.min(Math.max(4, (settleHint ?? 2) + 1), Math.floor(postLen / 2));
  const kStart = kStep + skip;
  if (kStart >= n - 1) return { interSampleRipple: 0, sampleRipple: 0 };

  let yMin = Infinity, yMax = -Infinity;
  for (let k = kStart; k < n; k++) {
    const v = yc[k];
    if (v < yMin) yMin = v;
    if (v > yMax) yMax = v;
  }
  const sampleRipple = Number.isFinite(yMin) && Number.isFinite(yMax) ? yMax - yMin : 0;

  const tStart = kStart * T;
  let subMin = Infinity, subMax = -Infinity;
  for (let i = 0; i < subT.length; i++) {
    if (subT[i] < tStart - 1e-12 * T) continue;
    const v = subY[i];
    if (v < subMin) subMin = v;
    if (v > subMax) subMax = v;
  }
  const interSampleRipple = Number.isFinite(subMin) && Number.isFinite(subMax) ? subMax - subMin : 0;
  return { interSampleRipple, sampleRipple };
}

function finalizeMetrics({ yc, y, u, ua, refTo, T, kStep, diverged }) {
  if (diverged || kStep === null || kStep >= yc.length - 2) return null;
  const ySlice = y.slice(kStep);
  const ycSlice = yc.slice(kStep);
  const uSlice = ua.slice(kStep);
  const m = stepMetrics({ y: ySlice, yc: ycSlice, u: uSlice, ref: refTo, Ts: T, band: 0.02, source: "clean" });
  return {
    ...m,
    peakURaw: Math.max(...u.slice(kStep).map(Math.abs)),
  };
}

// Simulate a designDirectZ result in time with inter-sample recording.
export function simulateDirectZ(design, simSettings = {}) {
  if (!isObj(design) || !design.plant || !design.controller || !design.plantInfo) {
    throw new Error("m4-sim: simulateDirectZ expects a designDirectZ result");
  }
  const { plant, fs, T } = design;
  const chk = checkSimSettings(plant, simSettings, fs);
  if (!chk.ok) throw new Error(chk.error);
  const s = chk.settings;
  const n = Math.round(s.duration * fs);
  const kStep = s.stepTime === null ? null : Math.round(s.stepTime * fs);
  const settleHint = design.deadbeat ? design.deadbeat.settle : 2;
  const responseDelay = responseDelayOf(design);

  const res = plant === "buck"
    ? simulateBuck(design, s, n, kStep, settleHint)
    : simulateMotor(design, s, n, kStep, settleHint);

  // The record must reach the output's first chance to respond (responseDelay samples after the step) and leave
  // MIN_SAMPLES_AFTER_STEP from there: else the samples after the step are the old steady state, which stepMetrics
  // would call settled at t = 0. A nonlinearity (the motor's dead zone, a saturated actuator) can hold the output
  // longer than the design's delay, so a step of nonzero size also needs the output to have moved: observedDelay is the
  // first sample after the step where the clean output leaves its value at the step by more than RESPONSE_FRACTION of
  // the step (null if it never does in the record), and the record must leave MIN_SAMPLES_AFTER_STEP from there too.
  // Such a run keeps its record, without metrics or ripples, and says why.
  const after = kStep === null ? 0 : n - kStep;
  const stepSize = kStep === null ? 0 : s.refTo - s.refFrom;
  res.responseDelay = responseDelay;
  res.observedDelay = kStep === null || stepSize === 0 ? null : firstMove(res.yc, kStep, stepSize);
  const structural = after >= responseDelay + MIN_SAMPLES_AFTER_STEP;
  const observed = stepSize === 0 || (res.observedDelay !== null && after >= res.observedDelay + MIN_SAMPLES_AFTER_STEP);
  res.measurable = kStep === null ? null : structural && observed;
  if (res.measurable === false && !res.diverged) {
    res.metrics = null;
    res.interSampleRipple = null;
    res.sampleRipple = null;
    res.peakU = res.ua.length ? Math.max(...res.ua.map(Math.abs)) : null;
    if (!structural) {
      res.warnings.push(`the record ends ${after} sample(s) after the step, and the output responds only ${responseDelay} sample(s) after it: no step metrics or ripples (lengthen the run to at least ${responseDelay + MIN_SAMPLES_AFTER_STEP} samples after the step)`);
    } else if (res.observedDelay === null) {
      res.warnings.push(`the output did not move after the step in the ${after} sample(s) recorded after it (by more than ${RESPONSE_FRACTION} of the step; a dead zone, a saturated actuator or a loop with almost no gain from the reference can hold it): no step metrics or ripples (lengthen the run, or check the design)`);
    } else {
      res.warnings.push(`the output first moved ${res.observedDelay} sample(s) after the step, and the record ends ${after} sample(s) after it: no step metrics or ripples (lengthen the run to at least ${res.observedDelay + MIN_SAMPLES_AFTER_STEP} samples after the step)`);
    }
  }
  return res;
}

function simulateBuck(design, s, n, kStep, settleHint) {
  const { T, plantInfo } = design;
  const p = plantInfo.params;
  const vinSim = p.vin * s.plantGainScale;
  const LSim = p.L * s.plantTauScale;
  const CSim = p.C * s.plantTauScale;
  const dMaxSpec = s.saturation ? DMAX : 1.0;

  // Map subSamples to buckPlant `points` (centred pulse has 3 active intervals * points + 3 edge points).
  const points = Math.max(1, Math.min(12, Math.round(s.subSamples / 4)));
  const spec = {
    simulation: { fsw: p.fsw, dt: p.dt, vfs: 20, bits: 12, dmin: 0, dmax: dMaxSpec },
    plant: { L: LSim, RL: p.rl, C: CSim, ESR: p.esr, RON: p.ron },
  };
  const bp = buckPlant({
    spec,
    vin: vinSim,
    vref: s.refFrom,
    load: p.load,
    centre: p.modulator === "centred",
    quantize: false,
    noise: s.noise ? 0.005 : 0,
    points,
  });
  bp.reset({ seed: s.seed });

  const dss = bp.dss;
  const ctrl = makeControllerRunner(design, { y0: s.refFrom, dss, uMin: 0, uMax: dMaxSpec, saturation: s.saturation });
  const extraDelay = design.deadbeat ? design.deadbeat.extraDelay : 0;
  const delayQueue = new Array(extraDelay).fill(dss);

  const t = [], ref = [], y = [], yc = [], u = [], ua = [];
  let diverged = false;
  let saturatedSamples = 0;
  let outOfRangeSamples = 0;
  const [pwmLo, pwmHi] = ACTUATOR.buck;

  for (let k = 0; k < n; k++) {
    const r = kStep !== null && k >= kStep ? s.refTo : s.refFrom;
    const sample = bp.output();
    const clean = bp.clean();
    if (!Number.isFinite(sample.vo) || !Number.isFinite(clean.vo) || Math.abs(clean.vo) > DIVERGE_LIMIT) {
      diverged = true;
      break;
    }

    const out = ctrl(r, sample.vo);
    if (!Number.isFinite(out.u) || Math.abs(out.u) > DIVERGE_LIMIT) {
      diverged = true;
      break;
    }

    // the controller's own limit (on): it clamped this sample
    if (s.saturation && (out.u < 0 || out.u > DMAX)) saturatedSamples++;

    let cmd = out.uApplied;
    if (extraDelay > 0) {
      delayQueue.push(cmd);
      cmd = delayQueue.shift();
    }
    // the PWM's physical range: the switched plant clips what lies outside [0, 1] (only reachable with saturation off)
    if (cmd < pwmLo || cmd > pwmHi) outOfRangeSamples++;

    let applied;
    try {
      applied = bp.advance(cmd, T);
    } catch {
      diverged = true;
      break;
    }

    t.push(k * T);
    ref.push(r);
    y.push(sample.vo);
    yc.push(clean.vo);
    u.push(out.u);
    ua.push(applied);
  }

  // Check final state after the last step too (catches divergence on the last sample).
  if (!diverged) {
    const lastClean = bp.clean();
    if (!Number.isFinite(lastClean.vo) || !Number.isFinite(lastClean.il) || Math.abs(lastClean.vo) > DIVERGE_LIMIT || Math.abs(lastClean.il) > DIVERGE_LIMIT) {
      diverged = true;
    }
  }

  const tr = bp.trace;
  const subT = tr.t;
  const subY = tr.vout;
  const subU = tr.duty;

  const { interSampleRipple, sampleRipple } = diverged
    ? { interSampleRipple: null, sampleRipple: null }
    : computeRipples({ yc, subT, subY, kStep, n: yc.length, T, settleHint });
  const metrics = finalizeMetrics({ yc, y, u, ua, refTo: s.refTo, T, kStep, diverged });
  const u0Actual = !diverged && kStep !== null && kStep < u.length ? u[kStep] - dss : null;
  const warnings = [];
  if (outOfRangeSamples > 0) {
    warnings.push(`the switched buck clipped ${outOfRangeSamples} duty command(s) to its physical range [0, 1]: this run is not the unconstrained linear response`);
  }

  return {
    plant: "buck",
    method: design.method,
    fs: design.fs,
    T,
    n: t.length,
    kStep,
    dss,
    t, ref, y, yc, u, ua,
    subT, subY, subU,
    diverged,
    saturatedSamples,
    outOfRangeSamples,
    warnings,
    interSampleRipple,
    sampleRipple,
    u0Actual,
    peakU: metrics ? metrics.peakU : (ua.length ? Math.max(...ua.map(Math.abs)) : null),
    peakURaw: u.length ? Math.max(...u.map(Math.abs)) : null,
    finalY: !diverged && yc.length ? yc[yc.length - 1] : null,
    metrics,
  };
}

function simulateMotor(design, s, n, kStep, settleHint) {
  const { T, plantInfo } = design;
  const isCustom = plantInfo.params && !("vSupply" in plantInfo.params);

  let vSupply, K, tau, vDead, noiseSigma, gear, qMotor, qTheta;
  if (isCustom) {
    vSupply = 1;
    K = plantInfo.params.Kd * s.plantGainScale;
    tau = plantInfo.params.tau * s.plantTauScale;
    vDead = 0;
    noiseSigma = 0;
    gear = 1;
    qMotor = 1e-6;
    qTheta = 1e-6;
  } else {
    const p = paramsOf(plantInfo.params);
    const d = derived(p);
    vSupply = p.vSupply;
    K = d.K * s.plantGainScale;
    tau = p.tau * s.plantTauScale;
    vDead = p.vDead;
    noiseSigma = p.noiseSigma;
    gear = p.gear;
    qMotor = d.qMotor;
    qTheta = d.qTheta;
  }

  const consts = { K, tau, vDead };
  const noiseGen = rng(s.seed);

  // Initial state: at rest if refFrom === 0, or steady velocity if linear and refFrom !== 0.
  let state = { omega: s.refFrom, theta: 0 };
  const dss = s.refFrom === 0 ? 0 : s.refFrom / (K * vSupply);
  const ctrl = makeControllerRunner(design, { y0: s.refFrom, dss, uMin: -1, uMax: 1, saturation: s.saturation });

  // Computation delay queue (design.delay already includes extraDelay for deadbeat).
  const totalDelay = design.delay;
  const delayQueue = new Array(totalDelay).fill(dss);

  // Encoder velocity estimator (N = 1 simple difference when encoder is on).
  let prevA0 = 0;
  const measureEncoder = theta => {
    const counts = Math.round(theta * gear / qMotor);
    return counts * qTheta;
  };

  const t = [], ref = [], y = [], yc = [], u = [], ua = [];
  const subT = [], subY = [], subU = [];
  let diverged = false;
  let saturatedSamples = 0;
  let outOfRangeSamples = 0;
  const [supplyLo, supplyHi] = ACTUATOR.motor;

  const hSub = T / s.subSamples;

  for (let k = 0; k < n; k++) {
    const r = kStep !== null && k >= kStep ? s.refTo : s.refFrom;
    if (!Number.isFinite(state.omega) || !Number.isFinite(state.theta) || Math.abs(state.omega) > DIVERGE_LIMIT || Math.abs(state.theta) > DIVERGE_LIMIT) {
      diverged = true;
      break;
    }

    const cleanY = state.omega;
    let measY = cleanY;
    if (s.encoder && !isCustom) {
      const a0 = measureEncoder(state.theta);
      measY = k === 0 ? s.refFrom : (a0 - prevA0) / T;
      prevA0 = a0;
    }

    const out = ctrl(r, measY);
    if (!Number.isFinite(out.u) || Math.abs(out.u) > DIVERGE_LIMIT) {
      diverged = true;
      break;
    }

    let appliedCmd = out.uApplied;
    if (totalDelay > 0) {
      delayQueue.push(appliedCmd);
      appliedCmd = delayQueue.shift();
    }

    if (s.saturation && Math.abs(out.u) > 1) saturatedSamples++;
    const uPlant = s.saturation ? clamp(appliedCmd, -1, 1) : appliedCmd;
    // saturation off: the virtual motor applies the command linearly even beyond its supply
    if (uPlant < supplyLo || uPlant > supplyHi) outOfRangeSamples++;
    const nVal = s.noise ? noiseGen.gauss(noiseSigma) : 0;
    const vd = vSupply * uPlant + nVal;

    t.push(k * T);
    ref.push(r);
    y.push(measY);
    yc.push(cleanY);
    u.push(out.u);
    ua.push(uPlant);

    const tBase = k * T;
    subT.push(tBase);
    subY.push(state.omega);
    subU.push(uPlant);

    for (let j = 1; j <= s.subSamples; j++) {
      const next = advanceExact(state, vd, hSub, consts, s.deadzone);
      state = { omega: next.omega, theta: next.theta };
      if (!Number.isFinite(state.omega) || !Number.isFinite(state.theta) || Math.abs(state.omega) > DIVERGE_LIMIT || Math.abs(state.theta) > DIVERGE_LIMIT) {
        diverged = true;
        break;
      }
      subT.push(tBase + j * hSub);
      subY.push(state.omega);
      subU.push(uPlant);
    }
    if (diverged) break;
  }

  // Final state check after the last step.
  if (!diverged) {
    if (!Number.isFinite(state.omega) || !Number.isFinite(state.theta) || Math.abs(state.omega) > DIVERGE_LIMIT || Math.abs(state.theta) > DIVERGE_LIMIT) {
      diverged = true;
    }
  }

  const { interSampleRipple, sampleRipple } = diverged
    ? { interSampleRipple: null, sampleRipple: null }
    : computeRipples({ yc, subT, subY, kStep, n: yc.length, T, settleHint });
  const metrics = finalizeMetrics({ yc, y, u, ua, refTo: s.refTo, T, kStep, diverged });
  const u0Actual = !diverged && kStep !== null && kStep < u.length ? u[kStep] - dss : null;
  const warnings = [];
  if (outOfRangeSamples > 0) {
    warnings.push(`${outOfRangeSamples} command(s) left the supply's range [-1, 1] and were applied linearly: the virtual motor ran beyond its supply`);
  }

  return {
    plant: "motor",
    method: design.method,
    fs: design.fs,
    T,
    n: t.length,
    kStep,
    dss,
    t, ref, y, yc, u, ua,
    subT, subY, subU,
    diverged,
    saturatedSamples,
    outOfRangeSamples,
    warnings,
    interSampleRipple,
    sampleRipple,
    u0Actual,
    peakU: metrics ? metrics.peakU : (ua.length ? Math.max(...ua.map(Math.abs)) : null),
    peakURaw: u.length ? Math.max(...u.map(Math.abs)) : null,
    finalY: !diverged && yc.length ? yc[yc.length - 1] : null,
    metrics,
  };
}
