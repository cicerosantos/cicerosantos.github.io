// M4, "direct design in z" (F6): pure ES core with no DOM.
//
// Builds the exact discrete plant G(z) for two plants:
//   "buck"   Case 0 centred-pulse buck from design-plant.js (200 kHz, 1 sample of computation delay,
//            sampling zero near z = -0.8360).
//   "motor"  Virtual Pololu 25D 46.85:1 DC motor velocity plant from m3-plant.js (Kd / (tau*s + 1),
//            fs in [50, 1000] Hz, default 200 Hz, delay in {0, 1}).
//
// Exposes the three direct z-domain design methods of core/zdesign.js (read-only):
//   "w-plane"        designs Cw(w) in the bilinear w-plane and maps back to z via fromW(Cw, T),
//                    returning exact z-domain margins, closed-loop poles, spectral radius rho and Bode.
//   "pole-placement" solves the Diophantine equation A*R + B*S = A_cl via placePoles (1-DOF or 2-DOF R, S, T),
//                    checking the Diophantine residual (< 1e-9) and closed-loop spectral radius rho.
//   "deadbeat"       finite-time settling via deadbeat (rippleFree: false -> minimum time, true -> ripple-free,
//                    extraDelay: integer 0..4), returning initial control effort u0, closed-loop poles and stability.
//
// The 2-DOF realization. core/zdesign.js writes R(z)·Δu = T·Δr − S(z)·Δy with R, S in powers of z (R monic of
// degree m = deg S) and T a constant. Divided by z^m, that is
//     Δu[k] = T·Δr[k−m] − Σ s_i·Δy[k−i] − Σ_{i≥1} r_i·Δu[k−i]
// so the reference enters m samples late, and the response from r to y is B·T/A_cl (no anticipation T·z^m). The
// simulation (m4-sim.js) and the generated Lua keep that history of Δr; controller.refDelay is m.
//
// Stability verdict. closedLoop.stable is the certified asymptotic verdict: rho < 1 − STABILITY_MARGIN, and for pole
// placement every requested pole inside |z| < 1 − STABILITY_MARGIN. A pole that rounding puts at |z| = 0.9999999999999993
// is not stable (closedLoop.marginal: rho within the margin of 1). The warnings tell apart a requested pole outside
// the circle (unstable), outside by less than the margin (unstable in exact arithmetic), on it to rounding (not
// asymptotically stable) and inside by less than the margin (not certified); verdictWarning(closedLoop) words the
// verdict the same way, and radiusText(rho) never rounds a radius beyond the margin to "1.0000". rawStable keeps
// margins.js's rho < 1.
//
// Response delay. responseDelayOf(design): samples from a reference step to the first output sample that can respond
// (the relative degree from r to y); the simulation needs that many plus MIN_SAMPLES_AFTER_STEP to measure the step.
//
// Exports:
//   PLANTS, METHODS, BUCK_FS, BUCK_DELAY, MOTOR_FS_RANGE, MOTOR_DEFAULT_FS, MOTOR_DELAYS, EXTRA_DELAY_MAX, W_MAX_ROOTS,
//   STABILITY_MARGIN
//   polesFromSecondOrder(fnHz, zeta, T)
//   defaultSettingsFor(plant, method)
//   plantDiscrete(plant, settings)          a fresh copy each call (the cached Case 0 buck is never handed out)
//   polePlaces(plant, { fs, delay, integrator })   how many poles pole placement places (2n − 1 + integrator)
//   conjugateError(poles)                   null, or why the poles are not real or in conjugate pairs
//   responseDelayOf(design), verdictWarning(closedLoop), radiusText(r)
//   designDirectZ(settings)
//   bodeOfDesign(design, options)
//   generateLua(design, options)
import { cx, cexpj } from "../power-labs/complex.js";
import { frequencies, response } from "../assets/pcl/loop.js";
import { toW, fromW, warp, unwarp, placePoles, deadbeat } from "./core/zdesign.js";
import { zohTf, discreteTf, evalSs } from "./core/ss.js";
import { zResponse, product, loopMargins, stability } from "./core/margins.js";
import { roots, trim, asComplex } from "./core/poly.js";
import { fromTf, toTf } from "./core/zpk.js";
import { baOf, luaControl, differenceText, literal, formatZpk } from "./core/codegen.js";
import { plantFrom, steadyDuty, DMAX } from "./design-plant.js";
import { paramsOf, derived, PLANT_VERSION as MOTOR_PLANT_VERSION } from "./m3-plant.js";

export { warp, unwarp, MOTOR_PLANT_VERSION };

export const PLANTS = Object.freeze(["buck", "motor"]);
export const METHODS = Object.freeze(["w-plane", "pole-placement", "deadbeat"]);

export const BUCK_FS = 200000;
export const BUCK_DELAY = 1;
export const MOTOR_FS_RANGE = Object.freeze([50, 1000]);
export const MOTOR_DEFAULT_FS = 200;
export const MOTOR_DELAYS = Object.freeze([0, 1]);
export const EXTRA_DELAY_MAX = 4;
export const W_MAX_ROOTS = 3;
export const STABILITY_MARGIN = 1e-9;

const TWO_PI = 2 * Math.PI;
const isNum = v => typeof v === "number" && Number.isFinite(v);
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const mag = r => Math.hypot(r.re, r.im);

// Plain data (numbers, strings, booleans, null, arrays, typed arrays, plain objects): a deep copy, and a deep freeze.
// Functions are kept by reference (none of the cached data has any).
function deepCopy(v) {
  if (Array.isArray(v)) return v.map(deepCopy);
  if (ArrayBuffer.isView(v)) return v.slice();
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepCopy(x)]));
  return v;
}
function deepFreeze(v) {
  if (Array.isArray(v) || (v !== null && typeof v === "object" && !ArrayBuffer.isView(v))) {
    Object.values(v).forEach(deepFreeze);
    Object.freeze(v);
  }
  return v;
}

// Case 0 buck: the plain data of the plant (T, params, sampled, discrete) and the steady duty, computed once, deep-frozen,
// and handed out only as deep copies, so no caller can change what the next design (or verify) builds on.
let cachedBuck = null;
function getBuckCase0() {
  if (!cachedBuck) {
    const p = plantFrom({}, { caseId: 0 });
    const dss = steadyDuty({}).duty;
    cachedBuck = deepFreeze(deepCopy({ T: p.T, params: p.params, sampled: p.sampled, discrete: p.discrete, dss }));
  }
  return deepCopy(cachedBuck);
}

// Convert a desired continuous second-order specification (fnHz, zeta) at sample period T to a z-plane
// conjugate pole pair (or two real poles when zeta >= 1): [{ re, im }, { re, im }].
export function polesFromSecondOrder(fnHz, zeta, T) {
  if (!(isNum(fnHz) && fnHz > 0)) throw new Error("m4-core: fnHz must be a positive finite number");
  if (!(isNum(zeta) && zeta > 0 && zeta <= 5)) throw new Error("m4-core: zeta must be in (0, 5]");
  if (!(isNum(T) && T > 0)) throw new Error("m4-core: T must be a positive finite number");
  // Everything in the normalized frequency wn·T = 2π·(fnHz·T), formed first: fnHz and T may each be extreme while
  // their product is ordinary (2e307 Hz at T = 1e-308 s is wn·T = 1.257), and zeta·wn alone would overflow.
  const wnT = TWO_PI * (fnHz * T);
  if (!isNum(wnT)) throw new Error("m4-core: the pole pair is not finite (fnHz * T too large)");
  let out;
  if (zeta < 1) {
    const r = Math.exp(-zeta * wnT);
    const th = wnT * Math.sqrt(1 - zeta * zeta);
    out = [cx(r * Math.cos(th), r * Math.sin(th)), cx(r * Math.cos(th), -r * Math.sin(th))];
  } else {
    // s·T = (−zeta ± sqrt(zeta² − 1))·wn·T; the slow root as −wn·T/(zeta + sqrt(zeta² − 1)), without cancellation
    const q = Math.sqrt(zeta * zeta - 1);
    out = [cx(Math.exp(-wnT / (zeta + q)), 0), cx(Math.exp(-(zeta + q) * wnT), 0)];
  }
  if (!out.every(p => isNum(p.re) && isNum(p.im))) {
    throw new Error("m4-core: the pole pair is not finite (fnHz * T too large)");
  }
  return out;
}

// null when the poles are real or come in conjugate pairs (to 1e-12 of their size), else why not.
// The same tolerance keeps fromRoots (core/poly.js) from refusing the product. The pairing is a maximum bipartite
// matching (augmenting paths) between the poles above and below the real axis, so it does not depend on their order:
// a greedy first-fit can take the partner another pole needs.
export function conjugateError(poles) {
  const tol = p => 1e-12 * Math.max(1, mag(p));
  const upper = [], lower = [];
  for (const p of poles) {
    if (Math.abs(p.im) <= tol(p)) continue;
    (p.im > 0 ? upper : lower).push(p);
  }
  if (upper.length !== lower.length) return "complex poles must come in conjugate pairs";
  const fits = (p, q) => {
    const t = Math.max(tol(p), tol(q));
    return Math.abs(q.re - p.re) <= t && Math.abs(q.im + p.im) <= t;
  };
  const owner = lower.map(() => -1);                  // owner[j]: the upper pole matched to lower[j]
  const augment = (i, seen) => {
    for (let j = 0; j < lower.length; j++) {
      if (seen[j] || !fits(upper[i], lower[j])) continue;
      seen[j] = true;
      if (owner[j] < 0 || augment(owner[j], seen)) { owner[j] = i; return true; }
    }
    return false;
  };
  for (let i = 0; i < upper.length; i++) {
    if (!augment(i, lower.map(() => false))) return `pole ${upper[i].re} + ${upper[i].im}j has no conjugate`;
  }
  return null;
}

// Samples from a reference step to the first sample of the output that can respond to it: the relative degree of
// the transfer from r to y. 1-DOF, C·G/(1 + C·G): (deg den C − deg num C) + (deg A − deg B). 2-DOF, B·T/A_cl with
// deg A_cl = deg A + deg R: deg R + (deg A − deg B). Degrees of the polynomials in z with the leading zeros left out.
const degreeOf = p => { const i = p.findIndex(c => c !== 0); return i < 0 ? -Infinity : p.length - 1 - i; };
export function responseDelayOf(design) {
  if (!isObj(design) || !design.discreteEffective || !design.controller) {
    throw new Error("m4-core: responseDelayOf expects a designDirectZ result");
  }
  const plantRel = degreeOf(design.discreteEffective.den) - degreeOf(design.discreteEffective.num);
  if (design.structure === "2-dof") return design.controller.refDelay + plantRel;
  return degreeOf(design.controller.den) - degreeOf(design.controller.num) + plantRel;
}

// Pole placement's places for this plant: 2n − 1 (+1 with the integrator), n the order of A(z).
export function polePlaces(plant, { fs, delay, integrator = true } = {}) {
  const pInfo = plantDiscrete(plant, { fs, delay });
  const n = trim(pInfo.discrete.den).length - 1;
  return 2 * n - 1 + (integrator ? 1 : 0);
}

// A radius for the warnings: 4 decimals when they tell it from 1, else every digit (1 + 2e-9 is never "1.0000").
export const radiusText = r => (Math.abs(r - 1) >= 5e-5 ? r.toFixed(4) : String(r));

// The verdict's text when closedLoop.stable is false: unstable beyond the margin, else not certified.
export function verdictWarning(closedLoop) {
  if (closedLoop.stable) return null;
  return closedLoop.rho > 1 + STABILITY_MARGIN
    ? `closed loop is unstable (rho = ${radiusText(closedLoop.rho)})`
    : `closed-loop asymptotic stability is not certified (rho = ${closedLoop.rho}, within the numerical margin ${STABILITY_MARGIN} of 1 or with a requested pole there)`;
}

// What a requested pole is, against the unit circle and the numerical margin M. Position and verdict apart:
//   |z| > 1 + M                    outside: unstable;
//   1 + ROUNDING < |z| ≤ 1 + M     outside by less than the margin: unstable in exact arithmetic, not stable here;
//   ||z| − 1| ≤ ROUNDING           on the circle (to the rounding of hypot, a few ulps): not asymptotically stable;
//   1 − M ≤ |z| < 1 − ROUNDING     inside by less than the margin: stable in exact arithmetic, not certified.
const ROUNDING = 4 * Number.EPSILON;
function requestedPoleWarning(i, p) {
  const r = mag(p);
  if (r < 1 - STABILITY_MARGIN) return null;
  if (r > 1 + STABILITY_MARGIN) return `desired pole[${i}] lies outside the unit circle (|z| = ${r}): the loop is unstable`;
  if (r > 1 + ROUNDING) return `desired pole[${i}] lies outside the unit circle by less than the numerical margin ${STABILITY_MARGIN} (|z| = ${r}): the loop is unstable in exact arithmetic and is not asymptotically stable`;
  if (r >= 1 - ROUNDING) return `desired pole[${i}] lies on the unit circle (|z| = ${r}, to rounding): the loop is not asymptotically stable`;
  return `desired pole[${i}] lies inside the unit circle by less than the numerical margin ${STABILITY_MARGIN} (|z| = ${r}): asymptotic stability is not certified`;
}

const assertFinite = (list, what) => {
  if (!list.every(isNum)) throw new Error(`m4-core: the design gave non-finite ${what}`);
};

// Sensible starting settings for each (plant, method) pair.
export function defaultSettingsFor(plant = "buck", method = "w-plane") {
  if (!PLANTS.includes(plant)) throw new Error(`m4-core: plant must be one of ${PLANTS.join(", ")}`);
  if (!METHODS.includes(method)) throw new Error(`m4-core: method must be one of ${METHODS.join(", ")}`);
  if (plant === "buck") {
    const base = { plant: "buck", method, fs: BUCK_FS, delay: BUCK_DELAY };
    if (method === "w-plane") {
      return { ...base, wGain: 200, wIntegrator: true, wZeros: [2000, 2000], wPoles: [60000] };
    }
    if (method === "pole-placement") {
      return { ...base, poles: polesFromSecondOrder(8000, 0.707, 1 / BUCK_FS), integrator: true, observer: 0, twoDof: true };
    }
    return { ...base, rippleFree: true, extraDelay: 0 };
  }
  const base = { plant: "motor", method, fs: MOTOR_DEFAULT_FS, delay: 1 };
  if (method === "w-plane") {
    return { ...base, wGain: 2.0, wIntegrator: true, wZeros: [8], wPoles: [] };
  }
  if (method === "pole-placement") {
    return { ...base, poles: polesFromSecondOrder(15, 0.707, 1 / MOTOR_DEFAULT_FS), integrator: true, observer: 0, twoDof: true };
  }
  return { ...base, rippleFree: false, extraDelay: 0 };
}

// Compute poles from the delta form of a discrete plant (accurate even when clustered near z = 1).
function polesOfDiscrete(discrete) {
  const T = discrete.T;
  const dden = trim(discrete.delta.den);
  if (dden.length <= 1) return [];
  return roots(dden).map(r => cx(1 + T * r.re, T * r.im));
}

function zerosOfDiscrete(discrete) {
  const num = trim(discrete.num);
  if (num.length <= 1) return [];
  return roots(num);
}

// Build the exact discrete plant G(z) for "buck" or "motor".
// For "motor", optional `customFirstOrder: { K, tau }` (for testing K/(tau*s + 1)) or `motorParams`
// overrides may be supplied; delivery files never expose these.
export function plantDiscrete(plant, settings = {}) {
  if (!PLANTS.includes(plant)) throw new Error(`m4-core: plant must be one of ${PLANTS.join(", ")}`);
  if (!isObj(settings)) throw new Error("m4-core: settings must be an object");

  if (plant === "buck") {
    if (settings.fs !== undefined && settings.fs !== BUCK_FS) {
      throw new Error(`m4-core: buck uses fixed fs = ${BUCK_FS} Hz`);
    }
    if (settings.delay !== undefined && settings.delay !== BUCK_DELAY) {
      throw new Error(`m4-core: buck uses fixed delay = ${BUCK_DELAY} sample`);
    }
    const { T, params, sampled, discrete, dss } = getBuckCase0();   // a fresh deep copy
    const dc = evalSs(discrete, 0).re;
    return {
      plant: "buck",
      fs: BUCK_FS,
      T,
      delay: BUCK_DELAY,
      discrete,
      zeros: zerosOfDiscrete(discrete),
      poles: polesOfDiscrete(discrete),
      dcGain: dc,
      dss,
      y0: params.vout,
      uMin: 0,
      uMax: DMAX,
      params,
      _withExtraDelay(extraDelay) {
        if (!extraDelay) return discrete;
        return discreteTf({ Phi: sampled.Phi, Gamma: sampled.Gamma, C: sampled.Cy, D: 0, T }, T, BUCK_DELAY + extraDelay);
      },
    };
  }

  // Motor plant: K / (tau*s + 1), configurable fs in [50, 1000] Hz and delay in {0, 1}.
  const fs = settings.fs === undefined ? MOTOR_DEFAULT_FS : settings.fs;
  const delay = settings.delay === undefined ? 1 : settings.delay;
  if (settings.customFirstOrder) {
    if (!(isNum(fs) && fs > 0)) throw new Error("m4-core: customFirstOrder fs must be a positive finite number");
  } else if (!(isNum(fs) && fs >= MOTOR_FS_RANGE[0] && fs <= MOTOR_FS_RANGE[1])) {
    throw new Error(`m4-core: motor fs must be in [${MOTOR_FS_RANGE[0]}, ${MOTOR_FS_RANGE[1]}] Hz`);
  }
  if (!MOTOR_DELAYS.includes(delay)) {
    throw new Error(`m4-core: motor delay must be one of ${MOTOR_DELAYS.join(", ")}`);
  }
  const T = 1 / fs;
  let Kd, tau, params;
  if (settings.customFirstOrder) {
    const c = settings.customFirstOrder;
    if (!isObj(c) || !(isNum(c.K) && c.K > 0) || !(isNum(c.tau) && c.tau > 0)) {
      throw new Error("m4-core: customFirstOrder requires positive finite K and tau");
    }
    Kd = c.K;
    tau = c.tau;
    params = { Kd, tau };
  } else {
    const p = paramsOf(settings.motorParams);
    const d = derived(p);
    Kd = d.Kd;
    tau = p.tau;
    params = { ...p, Kd, K: d.K };
  }

  const tfS = { num: [Kd], den: [tau, 1] };
  const discrete = zohTf(tfS, T, delay);
  return {
    plant: "motor",
    fs,
    T,
    delay,
    discrete,
    zeros: zerosOfDiscrete(discrete),
    poles: polesOfDiscrete(discrete),
    dcGain: Kd,
    dss: 0,
    y0: 0,
    uMin: -1,
    uMax: 1,
    params,
    _withExtraDelay(extraDelay) {
      if (!extraDelay) return discrete;
      return zohTf(tfS, T, delay + extraDelay);
    },
  };
}

// Compute exact z-domain loop margins and closed-loop stability.
function evaluateLoop(controllerForLoop, discreteEffective, plant, fs, T) {
  const stab = stability(controllerForLoop, discreteEffective);
  const plantFn = zResponse(discreteEffective, T);
  const ctrlFn = zResponse(controllerForLoop, T);
  const loopFn = product(ctrlFn, plantFn);
  const from = plant === "buck" ? 50 : 0.1;
  const to = Math.min(0.499 * fs, fs / 2 - 1e-6);
  const m = loopMargins(loopFn, { from, to, perDecade: 200, T, closed: { c: controllerForLoop, p: discreteEffective } });
  if (!isNum(stab.rho) || !stab.poles.every(p => isNum(p.re) && isNum(p.im))) {
    throw new Error("m4-core: the closed-loop poles are not finite");
  }
  // Asymptotic stability with a margin: rounding can put a pole that is on the circle at 1 − 7e-16.
  const marginal = Math.abs(stab.rho - 1) <= STABILITY_MARGIN;
  const warnings = stab.warnings.slice();
  if (marginal) {
    warnings.push(`the spectral radius rho = ${stab.rho} is within the numerical margin ${STABILITY_MARGIN} of 1: a closed-loop pole is on the unit circle to numerical precision, and asymptotic stability is not certified`);
  }
  return {
    closedLoop: {
      poles: stab.poles,
      rho: stab.rho,
      stable: stab.stable && stab.rho < 1 - STABILITY_MARGIN,
      rawStable: stab.stable,
      marginal,
      openLoopUnstable: stab.openLoopUnstable,
      warnings,
    },
    margins: {
      fc: m.fc,
      pm: m.pm,
      gm: m.gm,
      gmFreq: m.gain ? m.gain.f : null,
      gainUp: m.gainUp,
      gainDown: m.gainDown,
      crossings: m.crossings,
    },
  };
}

function normalizePoles(poles) {
  if (!Array.isArray(poles)) throw new Error("m4-core: poles must be an array");
  return poles.map((p, i) => {
    if (isNum(p)) return cx(p, 0);
    if (isObj(p) && isNum(p.re) && isNum(p.im)) return cx(p.re, p.im);
    throw new Error(`m4-core: pole[${i}] must be a finite number or { re, im }`);
  });
}

function validateFreqList(list, name) {
  if (!Array.isArray(list) || list.length > W_MAX_ROOTS) {
    throw new Error(`m4-core: ${name} must be an array of at most ${W_MAX_ROOTS} frequencies (Hz)`);
  }
  return list.map((f, i) => {
    if (!(isNum(f) && f > 0)) throw new Error(`m4-core: ${name}[${i}] must be a positive finite frequency (Hz)`);
    return f;
  });
}

// Design a direct z-domain controller:
//   settings: { plant, method, fs?, delay?, ...methodOptions }
export function designDirectZ(settings = {}) {
  if (!isObj(settings)) throw new Error("m4-core: settings must be an object");
  const plant = settings.plant ?? "buck";
  const method = settings.method ?? "w-plane";
  if (!PLANTS.includes(plant)) throw new Error(`m4-core: plant must be one of ${PLANTS.join(", ")}`);
  if (!METHODS.includes(method)) throw new Error(`m4-core: method must be one of ${METHODS.join(", ")}`);

  const pInfo = plantDiscrete(plant, settings);
  const { fs, T, delay, discrete } = pInfo;
  const warnings = [];

  if (method === "w-plane") {
    const wGain = settings.wGain;
    if (!(isNum(wGain) && wGain > 0)) throw new Error("m4-core: w-plane requires positive finite wGain");
    const wIntegrator = settings.wIntegrator === undefined ? true : settings.wIntegrator;
    if (typeof wIntegrator !== "boolean") throw new Error("m4-core: wIntegrator must be a boolean");
    const wZeros = validateFreqList(settings.wZeros ?? [], "wZeros");
    const wPoles = validateFreqList(settings.wPoles ?? [], "wPoles");
    const numPoles = wPoles.length + (wIntegrator ? 1 : 0);
    if (wZeros.length > numPoles) {
      throw new Error("m4-core: w-plane controller must be proper (wZeros.length <= wPoles.length + (wIntegrator ? 1 : 0))");
    }

    // Build Cw(w) = wGain * prod(1 + w/wz) / (w^m * prod(1 + w/wp)) in ZPK form.
    const zW = wZeros.map(f => cx(-TWO_PI * f, 0));
    const pW = (wIntegrator ? [cx(0, 0)] : []).concat(wPoles.map(f => cx(-TWO_PI * f, 0)));
    let kW = wGain;
    for (const f of wPoles) kW *= TWO_PI * f;
    for (const f of wZeros) kW /= TWO_PI * f;
    const controllerW = { z: zW, p: pW, k: kW };

    // Map plant to w-plane and controller back to z-plane.
    const plantW = toW(discrete, T);
    const controllerZ = fromW(controllerW, T);
    const tfZ = toTf(controllerZ);
    const ba = baOf(controllerZ);
    assertFinite([...tfZ.num, ...tfZ.den, ...ba.b, ...ba.a], "controller coefficients");

    const { closedLoop, margins } = evaluateLoop(controllerZ, discrete, plant, fs, T);
    warnings.push(...closedLoop.warnings);
    if (!closedLoop.stable) warnings.push(verdictWarning(closedLoop));

    return {
      plant,
      method,
      fs,
      T,
      delay,
      plantInfo: pInfo,
      discreteEffective: discrete,
      structure: "1-dof",
      controller: {
        b: ba.b,
        a: ba.a,
        num: tfZ.num,
        den: tfZ.den,
        zpk: controllerZ,
      },
      controllerForLoop: controllerZ,
      closedLoop,
      margins,
      wPlane: {
        plantW,
        controllerW,
        wGain,
        wIntegrator,
        wZeros,
        wPoles,
      },
      warnings,
    };
  }

  if (method === "pole-placement") {
    const integrator = settings.integrator === undefined ? true : settings.integrator;
    if (typeof integrator !== "boolean") throw new Error("m4-core: integrator must be a boolean");
    const observer = settings.observer === undefined ? 0 : settings.observer;
    if (!(isNum(observer) && observer > -1 && observer < 1)) {
      throw new Error("m4-core: observer pole must be a finite real number in (-1, 1)");
    }
    const twoDof = settings.twoDof === undefined ? true : settings.twoDof;
    if (typeof twoDof !== "boolean") throw new Error("m4-core: twoDof must be a boolean");
    const poles = normalizePoles(settings.poles ?? []);
    const conj = conjugateError(poles);
    if (conj) throw new Error(`m4-core: ${conj}`);
    const places = 2 * (trim(discrete.den).length - 1) - 1 + (integrator ? 1 : 0);
    if (poles.length > places) {
      throw new Error(`m4-core: ${poles.length} poles requested and this plant has only ${places} places`);
    }
    // A requested pole on or outside the circle (within the margin) is a closed-loop pole: never a stable verdict.
    let requestedUnstable = false;
    for (let i = 0; i < poles.length; i++) {
      const w = requestedPoleWarning(i, poles[i]);
      if (w) {
        requestedUnstable = true;
        warnings.push(w);
      }
    }

    const pp = placePoles(discrete, poles, { integrator, observer });
    warnings.push(...pp.warnings);
    if (twoDof && pp.T === null) {
      throw new Error("m4-core: 2-DOF pole placement requires B(1) != 0");
    }

    const ctrlTf = { num: pp.S, den: pp.R };
    const ctrlZpk = fromTf(ctrlTf);
    const { closedLoop, margins } = evaluateLoop(ctrlTf, discrete, plant, fs, T);
    if (requestedUnstable) closedLoop.stable = false;
    warnings.push(...closedLoop.warnings);
    if (!closedLoop.stable) warnings.push(verdictWarning(closedLoop));

    // Normalize R, S for difference-equation execution: R[0] = 1, S padded to length of R.
    // m = deg R: T (a constant) multiplies dr[k - m] once the equation is divided by z^m.
    const r0 = pp.R[0];
    const rNorm = pp.R.map(c => c / r0);
    const padS = rNorm.length - pp.S.length;
    if (padS < 0) throw new Error("m4-core: pole placement gave deg S > deg R (not proper)");
    const sNorm = Array(padS).fill(0).concat(pp.S.map(c => c / r0));
    const tGain = pp.T === null ? null : pp.T / r0;
    const refDelay = rNorm.length - 1;
    assertFinite([...pp.R, ...pp.S, ...pp.b, ...pp.a, ...rNorm, ...sNorm], "controller coefficients");
    if (twoDof) assertFinite([tGain], "T");

    return {
      plant,
      method,
      fs,
      T,
      delay,
      plantInfo: pInfo,
      discreteEffective: discrete,
      structure: twoDof ? "2-dof" : "1-dof",
      controller: {
        b: pp.b,
        a: pp.a,
        num: pp.S,
        den: pp.R,
        zpk: ctrlZpk,
        R: pp.R,
        S: pp.S,
        T: twoDof ? [pp.T] : pp.S,
        r: rNorm,
        s: sNorm,
        tGain: twoDof ? tGain : null,
        refDelay: twoDof ? refDelay : null,
      },
      controllerForLoop: ctrlTf,
      closedLoop,
      margins,
      polePlacement: {
        R: pp.R,
        S: pp.S,
        R1: pp.R1,
        T: pp.T,
        Acl: pp.Acl,
        diophantineResidual: pp.residual,
        integrator,
        observer,
        twoDof,
        polesRequested: poles,
        form: pp.form,
      },
      warnings,
    };
  }

  // method === "deadbeat"
  const rippleFree = settings.rippleFree === undefined ? false : settings.rippleFree;
  if (typeof rippleFree !== "boolean") throw new Error("m4-core: rippleFree must be a boolean");
  const extraDelay = settings.extraDelay === undefined ? 0 : settings.extraDelay;
  if (!(Number.isInteger(extraDelay) && extraDelay >= 0 && extraDelay <= EXTRA_DELAY_MAX)) {
    throw new Error(`m4-core: extraDelay must be an integer from 0 to ${EXTRA_DELAY_MAX}`);
  }
  const mode = rippleFree ? "ripplefree" : "minimum";
  const db = deadbeat(discrete, { mode, extraDelay });
  assertFinite([...db.b, ...db.a, ...db.num, ...db.den], "controller coefficients");
  const discreteEffective = pInfo._withExtraDelay(extraDelay);

  const { closedLoop, margins } = evaluateLoop(db.zpk, discreteEffective, plant, fs, T);
  warnings.push(...db.warnings, ...closedLoop.warnings);
  if (!closedLoop.stable) warnings.push(verdictWarning(closedLoop));
  if (!rippleFree && db.cancelled.some(z => z.re < -0.5)) {
    warnings.push("minimum-time deadbeat cancels a negative real zero near z = -1: expect inter-sample ringing");
  }

  // Initial control effort u[0] for a unit reference step (e[0] = 1, past e and u = 0, a[0] = 1).
  const u0 = db.b[0];

  return {
    plant,
    method,
    fs,
    T,
    delay: delay + extraDelay,
    plantInfo: pInfo,
    discreteEffective,
    structure: "1-dof",
    controller: {
      b: db.b,
      a: db.a,
      num: db.num,
      den: db.den,
      zpk: db.zpk,
    },
    controllerForLoop: db.zpk,
    closedLoop,
    margins,
    deadbeat: {
      mode,
      rippleFree,
      extraDelay,
      settle: db.settle,
      delta: db.delta,
      u0,
      cancelled: db.cancelled,
      kept: db.kept,
      closed: db.closed,
    },
    warnings,
  };
}

// Compute Bode curves (plant, controller, open-loop L = C*G) on a log-spaced grid up to 0.49*fs.
export function bodeOfDesign(design, { from, to, perDecade = 120 } = {}) {
  if (!isObj(design) || !design.discreteEffective || !design.controllerForLoop) {
    throw new Error("m4-core: bodeOfDesign expects a designDirectZ result");
  }
  const { fs, T, plant, discreteEffective, controllerForLoop } = design;
  const fMin = from === undefined ? (plant === "buck" ? 50 : 0.1) : from;
  const fMax = to === undefined ? 0.49 * fs : to;
  if (!(isNum(fMin) && isNum(fMax) && fMin > 0 && fMin < fMax && fMax < 0.5 * fs)) {
    throw new Error("m4-core: frequency range must satisfy 0 < from < to < fs/2");
  }
  if (!(Number.isInteger(perDecade) && perDecade >= 10 && perDecade <= 1000)) {
    throw new Error("m4-core: perDecade must be an integer from 10 to 1000");
  }
  // loop.js's grid has round(perDecade·decades) intervals: zero of them divides by zero.
  if (!(Math.round(perDecade * Math.log10(fMax / fMin)) >= 1)) {
    throw new Error("m4-core: the frequency range is narrower than one interval of the grid (widen it or raise perDecade)");
  }
  const freqs = frequencies({ from: fMin, to: fMax }, perDecade);
  if (!freqs.every(f => isNum(f) && f > 0)) throw new Error("m4-core: the frequency grid is not finite");
  const plantFn = zResponse(discreteEffective, T);
  const ctrlFn = zResponse(controllerForLoop, T);
  const loopFn = product(ctrlFn, plantFn);
  const rP = response(freqs, plantFn);
  const rC = response(freqs, ctrlFn);
  const rL = response(freqs, loopFn);
  // A pole exactly on the grid may give an infinite magnitude; NaN is never a valid point.
  if ([rP, rC, rL].some(r => [...r.db, ...r.phase].some(v => Number.isNaN(v)))) {
    throw new Error("m4-core: the Bode curves are not defined (NaN) on this grid");
  }
  const out = {
    freqs,
    plant: { db: rP.db, deg: rP.phase },
    controller: { db: rC.db, deg: rC.phase },
    loop: { db: rL.db, deg: rL.phase },
  };
  if (design.method === "w-plane") {
    out.wPlane = {
      nu: freqs.map(f => warp(f, T)),
    };
  }
  return out;
}

// Generate firmware-compatible Lua code (via core/codegen.js, read-only) for viewing in M4.
export function generateLua(design, options = {}) {
  if (!isObj(design) || !design.controller || !design.plantInfo) {
    throw new Error("m4-core: generateLua expects a designDirectZ result");
  }
  const pInfo = design.plantInfo;
  const d0 = options.d0 ?? pInfo.dss;
  const dmin = options.dmin ?? pInfo.uMin;
  const dmax = options.dmax ?? pInfo.uMax;
  const channel = design.plant === "motor" ? "A1" : "A0";
  const title = options.title ?? `M4 direct-z (${design.method}) on ${design.plant}`;

  if (design.structure === "1-dof") {
    let lua = luaControl(design.controller, {
      title,
      Ts: design.T,
      fs: design.fs,
      method: design.method,
      zpkZ: design.controller.zpk,
      d0,
      dmin,
      dmax,
    });
    if (channel !== "A0") {
      lua = lua.replace("reference(A0)", `reference(${channel})`).replace("analogRead(A0)", `analogRead(${channel})`);
    }
    const difference = differenceText(design.controller);
    return { lua, difference, warnings: design.warnings.slice() };
  }

  // 2-DOF R(z)*du = T*dr - S(z)*dy with T a constant: divided by z^m (m = deg R), the reference enters as dr[k - m].
  const { r, s, tGain } = design.controller;
  const m = r.length - 1;
  const y0 = options.y0 ?? pInfo.y0;
  const reach = v => { let n = 0; v.forEach((c, i) => { if (c !== 0) n = i; }); return n; };
  const ns = reach(s), nr = reach(r);
  const short = v => String(Number(v.toPrecision(6)));
  const useRef = tGain !== 0;
  const drPast = m ? `dr${m}` : "dr";

  // Difference equation text
  const terms = [];
  if (useRef) terms.push(`${short(tGain)}*dr[k${m ? "-" + m : ""}]`);
  for (let i = 0; i <= ns; i++) {
    if (s[i] !== 0) {
      const neg = -s[i] < 0;
      terms.push(`${terms.length ? (neg ? " - " : " + ") : (neg ? "-" : "")}${short(Math.abs(s[i]))}*dy[k${i ? "-" + i : ""}]`);
    }
  }
  for (let i = 1; i <= nr; i++) {
    if (r[i] !== 0) {
      const neg = -r[i] < 0;
      terms.push(`${terms.length ? (neg ? " - " : " + ") : (neg ? "-" : "")}${short(Math.abs(r[i]))}*du[k-${i}]`);
    }
  }
  const difference = `du[k] = ${terms.length ? terms.join("") : "0"}`;

  const lines = [
    `-- ${title}`,
    `-- Sample rate ${short(design.fs)} Hz (Ts = ${short(design.T)} s); 2-DOF R(z)*du = T*dr - S(z)*dy, T constant: the reference enters deg R = ${m} sample(s) late.`,
    `-- ${difference}`,
    `-- Operating point: Y0 = ${short(y0)}, D0 = ${short(d0)}; output clamped to [${short(dmin)}, ${short(dmax)}].`,
    `reference(${channel})`,
    `local T0 = ${literal(tGain)}`,
  ];
  const emitCoeffs = (v, name, from, upto) => {
    const idx = [];
    for (let i = from; i <= upto; i++) if (v[i] !== 0) idx.push(i);
    if (idx.length) lines.push(`local ${idx.map(i => name + i).join(", ")} = ${idx.map(i => literal(v[i])).join(", ")}`);
  };
  emitCoeffs(s, "s", 0, ns);
  emitCoeffs(r, "r", 1, nr);
  lines.push(`local Y0, D0, DMIN, DMAX = ${literal(y0)}, ${literal(d0)}, ${literal(dmin)}, ${literal(dmax)}`);

  const emitPast = (name, n) => {
    if (n < 1) return;
    const ids = Array.from({ length: n }, (_, i) => name + (i + 1));
    lines.push(`local ${ids.join(", ")} = ${ids.map(() => "0.0").join(", ")}`);
  };
  if (useRef) emitPast("dr", m);
  emitPast("dy", ns);
  emitPast("du", nr);

  lines.push("function control(ref)");
  lines.push("  local dr = ref - Y0");
  lines.push(`  local dy = analogRead(${channel}) - Y0`);
  const sum = [];
  if (useRef) sum.push(`T0 * ${drPast}`);
  for (let i = 0; i <= ns; i++) if (s[i] !== 0) sum.push(`${sum.length ? "- " : "-"}s${i} * ${i ? "dy" + i : "dy"}`);
  for (let i = 1; i <= nr; i++) if (r[i] !== 0) sum.push(`${sum.length ? "- " : "-"}r${i} * du${i}`);
  lines.push(`  local du = ${sum.length ? sum.join(" ") : "0.0"}`);
  lines.push("  du = math.min(DMAX - D0, math.max(DMIN - D0, du))");
  const emitShift = (name, n) => {
    if (n < 1) return;
    const dst = Array.from({ length: n }, (_, i) => name + (n - i));
    const src = Array.from({ length: n }, (_, i) => (n - i - 1 ? name + (n - i - 1) : name));
    lines.push(`  ${dst.join(", ")} = ${src.join(", ")}`);
  };
  if (useRef) emitShift("dr", m);
  emitShift("dy", ns);
  emitShift("du", nr);
  lines.push("  pwmWrite(D0 + du)", "end", "");

  return { lua: lines.join("\n"), difference, warnings: design.warnings.slice() };
}
