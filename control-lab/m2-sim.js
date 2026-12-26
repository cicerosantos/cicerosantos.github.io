// M2, "the cost of digital": the time side, with no DOM and no Lua worker. The buck's averaged model in discrete time, exact, under a discrete
// controller { b, a }, with the computation delay, the ADC's and the DPWM's quantization, the DPWM dither, and the diagnosis of the limit cycle.
//
// Plant. The averaged stage of m2-core.js buckModel (states [iL, vC], input the duty), advanced over each sample period by its exact zero-order-hold
// transition, x ← Φ·x + Γ·d (core/ss.js zohExact: e^{AT}, not Euler), written in deviations from the operating point:
//     vout = Vref + C·x̃,   x̃ ← Φ·x̃ + Γ·(d_applied − D0),   x̃(0) = 0
// so the run starts in the steady state (vout = Vref, iL = Vref/R, the duty D0) and nothing moves until the reference or a quantizer does. D0 is the
// lab's steady duty (design-plant.js steadyDuty: the switched circuit's periodic steady state, dead time and losses included; 0.38701 for case 0),
// not the averaged model's own Vref·(R + Rs)/(R·Vin) (0.37667): the linear model is a small-signal one around the converter's true operating point,
// and where the DPWM's levels fall against the ADC's bins depends on that duty. `d0` overrides it. Without d0 the operating point must be reachable
// (design-plant.js steadyReachable: the duty strictly inside (0, 0.9)) and inside (dmin, dmax), or the run throws: vout = 21.6 V of 24 V needs the
// ceiling. d0Source says where D0 came from: "steady" (the switched circuit's), "ideal" (steadyDuty's fallback, Vout/Vin) or "given".
//
// Sample k, at t = k·T:
//     vout_k = Vref + C·x̃_k                       the output (the operating point added before any quantization)
//     y_k    = ADC(vout_k)                         adcBits null: vout_k; else code = clamp(floor(vout_k/Vmax·full + 0.5), 0, full), full = 2^bits − 1,
//                                                  y = code·Vmax/full (switched.js's and the lab's ADC, Vmax = adcVmax, 20 V)
//     r_k    = the reference (Vref, then stepTo from stepTime on); with the ADC on and refOnCode (default) it is rounded to its nearest code,
//              round(r/Vmax·full)·Vmax/full, so that a zero-error bin exists (switched.js refOnCode); refOnCode false keeps r in volts
//     u_k    = the controller on e_k = r_k − y_k, in the firmware's form of codegen.js luaControl with d0, dmin, dmax: with an integrator the past
//              outputs start at D0 and u is clamped to [dmin, dmax] before it enters them; without one, u = D0 + v with v's past at 0 and v clamped
//              (the generated Lua reproduces u sample by sample: the sum is evaluated in the same order)
//     q_k    = DPWM(u_k): dpwmBits null: u_k; else round(u·N)/N with N = 2^dpwmBits, or with dither over M periods (ditherM, a power of two) the duty
//              in counts with log2(M) fraction bits, f = round(u·N·M), base = floor(f/M), frac = f − M·base, and base + (frac > θ(k mod M)) counts, θ
//              the bit-reversed order (notes: dpwm-resolution-limit-cycles, ccr_with_dither); then clamped to [dmin, dmax]
//     d applied over [kT, (k + 1)T) = q_{k − delay} (delay 0, 1 or 2 samples; before the start, the DPWM of D0)
//
// Diagnosis, over the last quarter of the run (or the fraction `window`), shortened to a whole number of 2·M samples so that each of its halves holds
// whole dither periods: the output's peak to peak (mV), the ADC codes' span, the DPWM's span in counts (of the duty averaged over M periods, a moving
// sum, so a dither pattern alone is not a cycle), its period, and the steps: q_adc = Vmax/(2^adcBits − 1); q_dpwm = Vin/2^dpwmBits, the approximate
// step at the output (the ideal stage's d → vout gain), and q_dpwm,g0 = g0/2^dpwmBits, the step through the averaged plant's DC gain g0 = Vin·R/(R + Rs)
// (m2-core.js buckModel); with dither each over M. peterchev holds Peterchev and Sanders' condition 1, the resolution condition q_dpwm < q_adc (raw:
// one DPWM level; effective: with the dither), for both steps, and whether a zero-error bin exists (the ADC on and the reference used on one of its
// codes): condition 1 is necessary for a run without a limit cycle, not sufficient.
//
// The verdict, limitCycle, is true, false or null (inconclusive, with `status` and `reason`). A cycle is the ADC's code moving (with the ADC on) or,
// with only the DPWM, the averaged duty moving by a level or more; it is true only when it is there in both halves of the window and its amplitude
// (the output's peak to peak) has not fallen below half from the first half to the second. null when:
//   non-finite     a sample in the window is NaN or infinite (the run diverged)
//   step-in-window the reference steps inside the window
//   settling       the step is before the window by less than `settle` (a fraction of the run, default the window's): too little time to settle
//   decaying       the movement falls from the first half to the second (a transient still dying out)
//   growing        it grows (a transient, or an unstable loop, starting)
//   drifting       the whole window moves but neither half does (one slow transition)
//   saturated      the controller's duty sits on dmin or dmax somewhere in the window (the loop's own oscillation, not the quantizers')
//   oscillating    with no quantizer, the output moves by more than 1 µV in both halves (an unstable or saturated loop)
// A step at or after the end of the run is not in it (stepInRun false).
import { zohExact } from "./core/ss.js";
import { baOf } from "./core/codegen.js";
import { steadyDuty, steadyReachable, DMAX } from "./design-plant.js";
import { buckModel } from "./m2-core.js";

const isPow2 = m => Number.isInteger(m) && m >= 1 && (m & (m - 1)) === 0;
const isNum = v => typeof v === "number" && Number.isFinite(v);
export const MAX_DITHER = 64;              // dither periods: up to 6 fraction bits
export const MAX_SAMPLES = 1e6;            // 5 s at 200 kHz; ten Float64Arrays of this length are 80 MB
const DECAY = 0.5, GROW = 2;               // the second half's amplitude against the first's: below DECAY a transient dying, above GROW one growing
const OSC_MV = 1e-3;                       // without quantizers, a peak to peak above 1 µV in both halves is a loop not at rest

// The bit-reversed order of 0..M−1 (M a power of two): M = 4 gives [0, 2, 1, 3], the note's threshold table.
export function bitReversed(M) {
  if (!isPow2(M)) throw new Error("m2-sim: ditherM must be a power of two");
  const bits = Math.log2(M);
  return Array.from({ length: M }, (_, i) => { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); return r; });
}

// The DPWM as a function (u, k) → duty: null bits is the identity; dither M ≥ 1.
export function dpwmQuantizer(bits, M = 1) {
  if (bits === null || bits === undefined) return u => u;
  if (!(Number.isInteger(bits) && bits >= 1 && bits <= 24)) throw new Error("m2-sim: dpwmBits is an integer from 1 to 24, or null");
  if (!(isPow2(M) && M <= MAX_DITHER)) throw new Error(`m2-sim: ditherM must be a power of two from 1 to ${MAX_DITHER}`);
  const N = 2 ** bits;
  if (M === 1) return u => Math.round(u * N) / N;
  const theta = bitReversed(M);
  return (u, k) => {
    const f = Math.round(u * N * M), base = Math.floor(f / M), frac = f - M * base;
    return (base + (frac > theta[((k % M) + M) % M] ? 1 : 0)) / N;
  };
}

// The ADC as { read(v) → { code, y }, toCode(r) → the nearest code's voltage, q }; null bits: ideal.
export function adcQuantizer(bits, vmax = 20) {
  if (bits === null || bits === undefined) return { read: v => ({ code: null, y: v }), toCode: r => r, q: null };
  if (!(Number.isInteger(bits) && bits >= 1 && bits <= 24)) throw new Error("m2-sim: adcBits is an integer from 1 to 24, or null");
  if (!(isNum(vmax) && vmax > 0)) throw new Error("m2-sim: adcVmax must be a positive finite number");
  const full = 2 ** bits - 1;
  return {
    read: v => { const code = Math.min(full, Math.max(0, Math.floor(v / vmax * full + 0.5))); return { code, y: code * vmax / full }; },
    toCode: r => Math.round(r / vmax * full) * vmax / full,
    q: vmax / full,
  };
}

const reach = v => { let n = 0; v.forEach((c, i) => { if (c !== 0) n = i; }); return n; };

// The controller in the firmware's form (codegen.js luaControl with d0, dmin, dmax): (e) → u, the sum in the generated code's order.
export function firmwareController({ b, a }, { d0, dmin = 0, dmax = DMAX }) {
  const c = baOf({ b, a }), nb = reach(c.b), na = reach(c.a);
  const deviation = !(na >= 1 && Math.abs(1 + c.a.slice(1, na + 1).reduce((x, y) => x + y, 0)) <= 1e-9 * Math.max(1, ...c.a.slice(0, na + 1).map(Math.abs)));
  const E = new Float64Array(nb + 1), U = new Float64Array(na + 1).fill(deviation ? 0 : d0);
  // the terms that are not zero, in the order of the generated sum: b0·e, b1·e1, … then − a1·u1, …
  const terms = [];
  for (let i = 0; i <= nb; i++) if (c.b[i] !== 0) terms.push({ kind: "b", i, v: c.b[i] });
  for (let i = 1; i <= na; i++) if (c.a[i] !== 0) terms.push({ kind: "a", i, v: c.a[i] });
  const lo = deviation ? dmin - d0 : dmin, hi = deviation ? dmax - d0 : dmax;
  const step = e => {
    E[0] = e;
    let s = 0, first = true;
    for (const t of terms) {
      const p = t.kind === "b" ? t.v * E[t.i] : t.v * U[t.i];
      if (first) { s = t.kind === "b" ? p : -t.v * U[t.i]; first = false; }
      else s = t.kind === "b" ? s + p : s - p;
    }
    s = Math.min(hi, Math.max(lo, s));
    for (let i = nb; i >= 1; i--) E[i] = E[i - 1];
    for (let i = na; i >= 2; i--) U[i] = U[i - 1];
    if (na >= 1) U[1] = s;
    return deviation ? d0 + s : s;
  };
  return { step, deviation, b: c.b, a: c.a };
}

// The period (in samples, up to maxP) of a sequence over its whole length, or null.
function periodOf(v, maxP = 400) {
  for (let P = 1; P <= Math.min(maxP, v.length / 2); P++) {
    let ok = true;
    for (let i = 0; i + P < v.length && ok; i++) if (Math.abs(v[i] - v[i + P]) > 1e-12) ok = false;
    if (ok) return P;
  }
  return null;
}

// simulateDigital({ params, b, a, fs, delay, duration, stepTime, stepTo, adcBits, adcVmax, dpwmBits, refOnCode, ditherM, d0, dmin, dmax, window, settle }) →
//   { fs, T, n, d0, d0Source, d0Ideal, vref, refUsed, kStep, stepInRun, deviation, t, ref, vout, iL, y, code, e, u, q, d (applied), diagnosis }
// params: buck parameters (m2-core.js buckModel, case 0's by default); Vref is params.vout. Arrays are Float64Array (code: null without the ADC).
// Every number is checked: finite, of the right type and in its domain; with the ADC on Vref and stepTo must lie in [0, adcVmax].
export function simulateDigital({ params = {}, b, a, fs = 200e3, delay = 1, duration = 0.01, stepTime = null, stepTo = null, adcBits = null, adcVmax = 20,
  dpwmBits = null, refOnCode = true, ditherM = 1, d0, dmin = 0, dmax = DMAX, window = 0.25, settle } = {}) {
  if (!(isNum(fs) && fs > 0 && fs <= 200e3)) throw new Error("m2-sim: fs must be a finite number in (0, 200000] Hz");
  if (!(typeof delay === "number" && [0, 1, 2].includes(delay))) throw new Error("m2-sim: delay is 0, 1 or 2 samples");
  if (!(isPow2(ditherM) && ditherM <= MAX_DITHER)) throw new Error(`m2-sim: ditherM must be a power of two from 1 to ${MAX_DITHER} (1: no dither)`);
  if (!(isNum(window) && window > 0 && window <= 1)) throw new Error("m2-sim: window is a fraction in (0, 1]");
  if (settle !== undefined && !(isNum(settle) && settle >= 0 && settle < 1)) throw new Error("m2-sim: settle is a fraction in [0, 1)");
  if (!(isNum(duration) && duration > 0)) throw new Error("m2-sim: duration must be a positive finite number (s)");
  if (typeof refOnCode !== "boolean") throw new Error("m2-sim: refOnCode is true or false");
  if (!(isNum(dmin) && isNum(dmax) && dmin >= 0 && dmin < dmax && dmax <= 1)) throw new Error("m2-sim: dmin and dmax must be finite with 0 ≤ dmin < dmax ≤ 1");
  const hasStep = !(stepTime === null || stepTime === undefined) || !(stepTo === null || stepTo === undefined);
  if (hasStep) {
    if (!(isNum(stepTime) && stepTime >= 0)) throw new Error("m2-sim: stepTime must be a finite time ≥ 0 (s), given with stepTo");
    if (!(isNum(stepTo) && stepTo >= 0)) throw new Error("m2-sim: stepTo must be a finite voltage ≥ 0, given with stepTime");
  }
  const T = 1 / fs, n = Math.round(duration * fs);
  if (!(n >= 4)) throw new Error("m2-sim: the run is shorter than four samples");
  if (n > MAX_SAMPLES) throw new Error(`m2-sim: the run has ${n} samples, more than ${MAX_SAMPLES}`);
  const wlen = Math.floor(Math.max(2, Math.round(window * n)) / (2 * ditherM)) * 2 * ditherM;
  if (wlen < 8 * ditherM || wlen < 8) throw new Error(`m2-sim: the diagnosis window (${Math.round(window * n)} samples) must hold at least ${Math.max(8, 8 * ditherM)} samples (8 dither periods)`);
  const adc = adcQuantizer(adcBits, adcVmax), dpwm = dpwmQuantizer(dpwmBits, ditherM);
  const model = buckModel(params), q = model.params, vref = q.vout;
  if (adc.q !== null) {
    for (const [name, v] of [["the reference (params.vout)", vref], ["stepTo", hasStep ? stepTo : vref]])
      if (!(v >= 0 && v <= adcVmax)) throw new Error(`m2-sim: ${name}, ${v} V, is outside the ADC's range [0, ${adcVmax}] V`);
  }
  // the operating point: given, or the lab's steady duty, which must be reachable
  let D0, d0Source;
  if (d0 !== undefined && d0 !== null) {
    if (!(isNum(d0) && d0 >= dmin && d0 <= dmax)) throw new Error("m2-sim: d0 must be a finite number within [dmin, dmax]");
    D0 = d0; d0Source = "given";
  } else {
    const reach = steadyReachable(q);
    if (!reach.ok) throw new Error(`m2-sim: holding ${vref} V needs a duty outside (0, ${DMAX}) (the model finds ${Number.isFinite(reach.duty) ? reach.duty.toFixed(4) : "none"}): the operating point is unreachable`);
    const sd = steadyDuty(q);
    D0 = sd.duty; d0Source = sd.ideal ? "ideal" : "steady";
    if (!(isNum(D0) && D0 > dmin && D0 < dmax)) throw new Error(`m2-sim: the steady duty ${D0} is not inside (dmin, dmax) = (${dmin}, ${dmax}): the operating point is unreachable`);
  }
  const { Phi, Gamma } = zohExact({ A: model.A, B: model.B, C: model.C, D: 0 }, T);
  const Cy = model.C;
  const sat = v => Math.min(dmax, Math.max(dmin, v));
  const ctrl = firmwareController({ b, a }, { d0: D0, dmin, dmax });
  const kStep = hasStep ? Math.round(stepTime * fs) : null;
  const refAt = k => (kStep !== null && k >= kStep ? stepTo : vref);
  const useCode = adcBits !== null && adcBits !== undefined && refOnCode;

  const out = { t: new Float64Array(n), ref: new Float64Array(n), vout: new Float64Array(n), iL: new Float64Array(n), y: new Float64Array(n),
    code: adcBits === null || adcBits === undefined ? null : new Float64Array(n), e: new Float64Array(n), u: new Float64Array(n), q: new Float64Array(n), d: new Float64Array(n) };
  const pipe = [];
  for (let j = -delay; j < 0; j++) pipe.push(sat(dpwm(D0, j)));
  let x0 = 0, x1 = 0;
  const iL0 = vref / q.load;
  for (let k = 0; k < n; k++) {
    const v = vref + Cy[0] * x0 + Cy[1] * x1;
    const { code, y } = adc.read(v);
    const r = useCode ? adc.toCode(refAt(k)) : refAt(k);
    const e = r - y, u = ctrl.step(e), qk = sat(dpwm(u, k));
    pipe.push(qk);
    const d = pipe.shift();
    out.t[k] = k * T; out.ref[k] = r; out.vout[k] = v; out.iL[k] = iL0 + x0; out.y[k] = y; if (out.code) out.code[k] = code;
    out.e[k] = e; out.u[k] = u; out.q[k] = qk; out.d[k] = d;
    const dd = d - D0, n0 = Phi[0][0] * x0 + Phi[0][1] * x1 + Gamma[0] * dd, n1 = Phi[1][0] * x0 + Phi[1][1] * x1 + Gamma[1] * dd;
    x0 = n0; x1 = n1;
    if (!Number.isFinite(x0) || !Number.isFinite(x1) || Math.abs(x1) > 1e6) { x0 = x1 = NaN; }
  }
  const settleN = Math.round((settle ?? wlen / n) * n);
  const diagnosis = diagnose(out, { n, wlen, settleN, kStep, adc, adcBits, dpwmBits, ditherM, vin: q.vin, g0: model.g0, fs, dmin, dmax });
  return { fs, T, n, delay, d0: D0, d0Source, d0Ideal: d0Source === "ideal", vref, refUsed: out.ref[n - 1], kStep, stepInRun: kStep !== null && kStep < n,
    deviation: ctrl.deviation, adcBits, dpwmBits, ditherM, refOnCode: useCode, ...out, diagnosis };
}

// [lo, hi] of arr over [i0, i1), or null if a sample there is not finite (never skipped: a NaN would otherwise hide in the comparisons).
function rangeOf(arr, i0, i1) {
  let lo = Infinity, hi = -Infinity;
  for (let i = i0; i < i1; i++) {
    const v = arr[i];
    if (!Number.isFinite(v)) return null;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return i1 > i0 ? [lo, hi] : null;
}
const spanOf = (arr, i0, i1) => { const r = rangeOf(arr, i0, i1); return r ? r[1] - r[0] : null; };

// The applied duty in counts averaged over M consecutive periods, from i0 to n − M: a moving sum (summed afresh every 4096 steps, so no rounding drifts).
function averagedCounts(d, i0, n, M, N) {
  const len = n - M - i0 + 1, avg = new Float64Array(Math.max(0, len));
  let s = 0;
  for (let i = 0; i < len; i++) {
    const k = i0 + i;
    if (i % 4096 === 0) { s = 0; for (let j = 0; j < M; j++) s += d[k + j] * N; }
    else s += (d[k + M - 1] - d[k - 1]) * N;
    avg[i] = s / M;
  }
  return avg;
}

// The diagnosis of a run's arrays (simulateDigital's out: vout, d, u, ref, code) over its last wlen samples; exported for the tests, which feed it
// arrays with a sample spoiled. settleN: the samples the step must precede the window by; g0: the plant's DC gain (V per unit of duty).
export function diagnose(out, { n, wlen, settleN, kStep, adc, adcBits, dpwmBits, ditherM, vin, g0, fs, dmin, dmax }) {
  const start = n - wlen, mid = start + wlen / 2, M = ditherM;
  const N = dpwmBits ? 2 ** dpwmBits : null, adcOn = adcBits !== null && adcBits !== undefined;
  const stepInRun = kStep !== null && kStep < n;
  const windowHasStep = stepInRun && start <= kStep;

  // the steps and Peterchev's condition 1
  const qAdcMv = adc.q === null ? null : adc.q * 1e3;
  const qDpwmMv = N ? vin / N * 1e3 : null, qEffMv = N ? qDpwmMv / M : null;
  const qDpwmG0Mv = N ? g0 / N * 1e3 : null, qEffG0Mv = N ? qDpwmG0Mv / M : null;
  const refEnd = out.ref[n - 1];
  const zeroErrorBin = adcOn ? Math.abs(refEnd / adc.q - Math.round(refEnd / adc.q)) <= 1e-9 * Math.max(1, refEnd / adc.q) : null;
  const peterchev = qAdcMv !== null && qDpwmMv !== null ? {
    condition: "condition 1 (resolution): q_dpwm < q_adc; necessary, not sufficient",
    rawCondition1: qDpwmMv < qAdcMv, effectiveCondition1: qEffMv < qAdcMv,
    rawCondition1G0: qDpwmG0Mv < qAdcMv, effectiveCondition1G0: qEffG0Mv < qAdcMv,
    zeroErrorBin,
  } : null;
  const steps = { qAdcMv, qDpwmMv, qDpwmEffMv: qEffMv, qDpwmG0Mv, qDpwmEffG0Mv: qEffG0Mv, zeroErrorBin };

  const base = { windowStart: start, windowLength: wlen, windowHasStep, stepInRun, ...steps, peterchev };
  const inconclusive = (status, reason, extra = {}) => ({ ...base, ppMv: null, meanV: null, codeSpan: null, dutySpanCounts: null, periodSamples: null, periodHz: null,
    halves: null, ...extra, limitCycle: null, inconclusive: true, status, reason });

  // every sample of the window finite, or no diagnosis
  const finiteAll = [out.vout, out.d, out.u, out.ref].concat(out.code ? [out.code] : []).every(arr => rangeOf(arr, start, n) !== null);
  if (!finiteAll) return inconclusive("non-finite", "a sample in the window is not finite: the run diverged");

  const [vlo, vhi] = rangeOf(out.vout, start, n), ppMv = (vhi - vlo) * 1e3;
  let mean = 0;
  for (let i = start; i < n; i++) mean += out.vout[i];
  mean /= n - start;
  const codeSpan = out.code ? spanOf(out.code, start, n) : null;
  let dutySpan = null, period = null, avg = null;
  if (N) {
    avg = averagedCounts(out.d, start, n, M, N);                  // avg[i] is the mean over [start + i, start + i + M)
    dutySpan = spanOf(avg, 0, avg.length);
    period = periodOf(out.d.subarray(start, n));
  }
  // the movement in each half (the averages whose M periods lie inside it)
  const moving = (i0, i1) => {
    if (adcOn) return spanOf(out.code, i0, i1) >= 1;
    if (N) return spanOf(avg, i0 - start, i1 - start - M + 1) >= 1 / M - 1e-9;
    return false;
  };
  const halves = { first: { moving: moving(start, mid), ppMv: spanOf(out.vout, start, mid) * 1e3 }, second: { moving: moving(mid, n), ppMv: spanOf(out.vout, mid, n) * 1e3 } };
  const whole = adcOn ? codeSpan >= 1 : N ? dutySpan >= 1 / M - 1e-9 : false;
  const measured = { ppMv, meanV: mean, codeSpan, dutySpanCounts: dutySpan, halves };

  if (windowHasStep) return inconclusive("step-in-window", "the reference steps inside the window", measured);
  if (stepInRun && start - kStep < settleN) return inconclusive("settling", `the step is ${start - kStep} samples before the window, fewer than ${settleN}: lengthen the run or move the step`, measured);
  let clamped = 0;
  for (let i = start; i < n; i++) if (out.u[i] <= dmin || out.u[i] >= dmax) clamped++;
  if (clamped) return inconclusive("saturated", `the duty sits on its clamp [${dmin}, ${dmax}] in ${clamped} samples of the window: an oscillation of the saturated (or unstable) loop, not of the quantizers`, measured);
  const { first, second } = halves;
  if (first.ppMv > 0 && second.ppMv < DECAY * first.ppMv && (first.moving || second.moving)) return inconclusive("decaying", "the movement falls from the first half of the window to the second: a transient still dying out", measured);
  if (second.ppMv > GROW * first.ppMv && second.ppMv > 1e-6 && (first.moving || second.moving || !N && !adcOn)) return inconclusive("growing", "the movement grows from the first half of the window to the second", measured);
  if (first.moving !== second.moving) return inconclusive(first.moving ? "decaying" : "growing", "the movement is in one half of the window only", measured);
  if (whole && !first.moving) return inconclusive("drifting", "the window moves but neither half does: one slow transition", measured);
  if (!N && !adcOn && first.ppMv > OSC_MV && second.ppMv > OSC_MV) return inconclusive("oscillating", "the output moves with no quantizer: the loop is not at rest, and no quantization cycle can explain it", measured);
  const present = first.moving && second.moving;
  return { ...base, ...measured, periodSamples: present ? period : null, periodHz: present && period ? fs / period : null,
    limitCycle: present, inconclusive: false, status: present ? "limit-cycle" : "rest", reason: null };
}
