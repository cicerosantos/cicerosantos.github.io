// The design page's computation, with no DOM: a controller in three entries that all lead to one representation (an exact ZPK in s, rad/s, never expanded
// polynomials), its discretization, the loop on the plant of design-plant.js in two views, the margins of each, the four corners and the Lua for the simulator.
//
// The page calls:
//   plantFrom(params)                          design-plant.js: Gvd(s) factored, τ, the exact sampled plant, warnings, lab
//   formController(form, values, T)            2p2z / PI / PID in Hz and loop.js's gains          } each returns
//   zpkController({ zeros, poles, gain })      free ZPK, the roots in Hz                          } { zpk, source, text, warnings }
//   exprController(text, vars)                 a typed expression in s (core/expr.js)            } (throws ExprError, ParamError)
//   discretizeController(c, T, method)         matched (default), tustin, backward, forward, prewarp → { zpk, b, a, form2p2z, warnings }
//   analyzeDesign({ params, controller, method })   everything: both views, the optional third curve, the verdict's closed loop, the corners
//   setGain(c, factor) and gainForCrossover(loopAt, fc)   "set the gain for fc"; luaFor(...) the code for the simulator
//
// The views (the plant side of the loop)
//   design   T(jω) = C(s)·Gvd(jω)·e^{−jωτ}: the averaged model with the modulator's delay, the controller continuous
//   verdict  T(z) = C(z)·G(z) at z = e^{jωTs}: the controller discretized by the chosen method, the plant the exact sampled one (latency and pulse
//            placement included). Stability and the closed-loop poles are this one's: they are what the digital loop does
//   nodelay  (optional) C(s)·Gvd(jω) with no delay, to show what the delay costs
// For each view: every 0 dB crossing with its phase margin, the −180° crossings, the gain margin and its frequency, the delay margin (the extra delay
// that brings a crossing's phase to −180°, the least over the crossings), and closed-loop poles: the verdict's from margins.js stability, the design
// view's from the characteristic polynomial with the delay as a [4/4] Padé (flagged: padé), checked.
import { cx, cmul } from "../power-labs/complex.js";
import { frequencies, response, gainsOf, matched, pidEquivalent, designController, retune } from "../assets/pcl/loop.js";
import { evalZpk } from "./core/zpk.js";
import { discretize, METHODS } from "./core/discretize.js";
import { zResponse, stability, product } from "./core/margins.js";
import { formatZpk, luaControl, baOf, differenceText } from "./core/codegen.js";
import { parseExpression, rootsChecked, ExprError, cancel } from "./core/expr.js";
import { plantFrom, steadyDuty, normalize, DMAX } from "./design-plant.js";
import { caseCorners } from "./cases.js";

export { ExprError, METHODS };
export { plantFrom, steadyDuty, isLabPlant, matchCasePlant, LAB, normalize, ParamError, valleyCurrent } from "./design-plant.js";
export { parseExpression } from "./core/expr.js";

const TWO_PI = 2 * Math.PI;
export const CORNERS = caseCorners(0);   // the lab's (case 0): the input and the load steps' ends

// ---- the controller, in s ----

const finite = (v, what) => { if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} must be a finite number`); return v; };
const positive = (v, what) => { if (!(finite(v, what) > 0)) throw new Error(`${what} must be positive`); return v; };

// The factored warnings every entry shares.
function controllerWarnings(zpk) {
  const out = [];
  if (zpk.z.length > zpk.p.length) out.push({ code: "improper", text: `the controller has ${zpk.z.length - zpk.p.length} more zero(s) than poles: only backward Euler and Tustin discretize it` });
  if (zpk.z.some(r => r.re > 1e-9 * Math.hypot(r.re, r.im)) || zpk.p.some(r => r.re > 1e-9 * Math.hypot(r.re, r.im)))
    out.push({ code: "rhp", text: "the controller has a root in the right half-plane" });
  if (zpk.k === 0) out.push({ code: "zero", text: "the controller is zero" });
  return out;
}

// A root that is both a zero and a pole is cancelled (core/expr.js's rule) and said so: the loop would otherwise carry a hidden mode.
function made(raw, source) {
  const zpk = cancel(raw), n = raw.z.length - zpk.z.length, warnings = controllerWarnings(zpk);
  if (n) warnings.push({ code: "cancelled", count: n, text: `${n} root(s) appear as a zero and as a pole and were cancelled` });
  return { zpk, source, text: formatZpk(zpk, "s"), warnings };
}

// KI·(1 + s/ωz1)(1 + s/ωz2) / [s·(1 + s/ωp)] as a ZPK, the form of loop.js's design (k is KI): (zeros, one pole at the origin, one pole).
function integratorZpk(ki, fz1, fz2, fp) {
  const w = f => TWO_PI * positive(f, "a frequency");
  const [wz1, wz2, wp] = [w(fz1), w(fz2), w(fp)];
  return { z: [cx(-wz1), cx(-wz2)], p: [cx(0), cx(-wp)], k: ki * wp / (wz1 * wz2) };
}

// A controller from a form of loop.js and its values; T is the control period (the 2p2z's k is b0, the firmware's gain, whose integral gain depends on T).
//   { form: "2p2z", fz1, fz2, fp, k }   integrator, two zeros, a pole, in Hz; k = b0 as loop.js's design: C(z) = k·(1 − z1·z⁻¹)(1 − z2·z⁻¹)/[(1 − z⁻¹)(1 − p·z⁻¹)]
//                                        with matched zeros and pole; the C(s) it matches has KI = k·(1 − z1)(1 − z2)/[(1 − p)·T]
//   { form: "pi", kp, ki }  or  { form: "pi", fz, k }   KP + KI/s, or KI·(1 + s/ωz)/s (k is KI)
//   { form: "pid", kp, ki, kd, tf }  or  { form: "pid", fz1, fz2, fp, k }   KP + KI/s + KD·s/(1 + s·TF), or the design's factored form (k is KI), loop.js gainsOf
export function formController(form, values, T) {
  if (form === "2p2z") {
    const d = { form: "2p2z", fz1: values.fz1, fz2: values.fz2, fp: values.fp, k: finite(values.k, "k") };
    const ki = pidEquivalent(d, positive(T, "T"))[1];
    return made(integratorZpk(ki, d.fz1, d.fz2, d.fp), { kind: "form", form, values: { fz1: d.fz1, fz2: d.fz2, fp: d.fp, k: d.k } });
  }
  if (form === "pi") {
    const kp = values.kp !== undefined ? finite(values.kp, "kp") : finite(values.k, "k") / (TWO_PI * positive(values.fz, "fz"));
    const ki = values.ki !== undefined ? finite(values.ki, "ki") : finite(values.k, "k");
    if (ki === 0) return made({ z: [], p: [], k: kp }, { kind: "form", form, values: { kp, ki } });
    return made(kp === 0 ? { z: [], p: [cx(0)], k: ki } : { z: [cx(-ki / kp)], p: [cx(0)], k: kp }, { kind: "form", form, values: { kp, ki } });
  }
  if (form === "pid") {
    const g = values.kp !== undefined ? [values.kp, values.ki, values.kd, values.tf] : gainsOf({ k: finite(values.k, "k"), fz1: positive(values.fz1, "fz1"), fz2: positive(values.fz2, "fz2"), fp: positive(values.fp, "fp") });
    const [kp, ki, kd, tf] = g.map((v, i) => finite(v, ["kp", "ki", "kd", "tf"][i]));
    if (values.kp === undefined) return made(integratorZpk(values.k, values.fz1, values.fz2, values.fp), { kind: "form", form, values: { kp, ki, kd, tf } });   // the design's roots are exact, no quadratic
    if (!(tf > 0)) throw new Error("tf, the derivative filter's time constant, must be positive");
    // KP + KI/s + KD·s/(1 + s·TF) = [(KP·TF + KD)·s² + (KP + KI·TF)·s + KI] / [s·(1 + s·TF)]; with KI = 0 the s cancels
    const a = kp * tf + kd, b = kp + ki * tf, c = ki;
    const quad = (A, B, C) => {                    // roots of A·s² + B·s + C, A ≠ 0
      const disc = B * B - 4 * A * C;
      return disc >= 0 ? [cx((-B + Math.sqrt(disc)) / (2 * A)), cx((-B - Math.sqrt(disc)) / (2 * A))]
                       : [cx(-B / (2 * A), Math.sqrt(-disc) / (2 * A)), cx(-B / (2 * A), -Math.sqrt(-disc) / (2 * A))];
    };
    const W = 1 / tf, top = Math.max(Math.abs(a) * W * W, Math.abs(b) * W, Math.abs(c));    // the three terms at ω = 1/TF, to tell a zero coefficient from a small one
    const small = (v, power) => Math.abs(v) * W ** power <= 1e-14 * top;
    let zpk;
    if (c === 0) zpk = { z: small(a, 2) ? [] : [cx(-b / a)], p: [cx(-1 / tf)], k: (small(a, 2) ? b : a) / tf };
    else if (small(a, 2)) zpk = { z: small(b, 1) ? [] : [cx(-c / b)], p: [cx(0), cx(-1 / tf)], k: (small(b, 1) ? c : b) / tf };
    else zpk = { z: quad(a, b, c), p: [cx(0), cx(-1 / tf)], k: a / tf };
    return made(zpk, { kind: "form", form, values: { kp, ki, kd, tf } });
  }
  throw new Error(`unknown form ${form}: 2p2z, pi or pid`);
}

// A root list in Hz → roots in rad/s and the factor of the normalized gain. Each entry is a number f (0: at the origin; f > 0: the left half-plane root
// −2πf, that is the factor (1 + s/ω); f < 0: the right half-plane root +2π|f|) or { f, zeta } (a pair with natural frequency f Hz and damping ζ:
// 1 + 2ζ·s/ω + s²/ω², ζ < 1 complex, ζ ≥ 1 two real roots, ζ < 0 the right half-plane).
function rootsOfHz(list, what) {
  if (!Array.isArray(list)) throw new Error(`${what} must be a list`);
  const roots = [];
  let norm = 1, origin = 0;     // norm: the gain that turns each factor (1 − s/r) into the monic (s − r)
  for (const e of list) {
    if (typeof e === "number") {
      finite(e, what);
      if (e === 0) { roots.push(cx(0)); origin++; continue; }
      const r = -TWO_PI * e;
      roots.push(cx(r)); norm *= -1 / r;
    } else if (e && typeof e === "object" && "f" in e && "zeta" in e) {
      const w = TWO_PI * positive(e.f, `${what}: f`), zt = finite(e.zeta, `${what}: zeta`);
      if (zt < 1) { const re = -zt * w, im = w * Math.sqrt(1 - zt * zt); roots.push(cx(re, im), cx(re, -im)); norm /= w * w; }
      else { const d = w * Math.sqrt(zt * zt - 1), r1 = -zt * w + d, r2 = -zt * w - d; roots.push(cx(r1), cx(r2)); norm /= r1 * r2; }
    } else throw new Error(`${what}: each entry is a frequency in Hz or { f, zeta }`);
  }
  return { roots, norm, origin };
}

// A free ZPK: zeros and poles in Hz (see rootsOfHz), the gain by gainForm "normalized" (default: K·∏(1 + s/ωz)/∏(1 + s/ωp), a root at the origin as s,
// so K is the gain of the part away from the origin) or "monic" (K·∏(s − z)/∏(s − p), zpk.js's k).
export function zpkController({ zeros = [], poles = [], gain = 1, gainForm = "normalized" }) {
  finite(gain, "gain");
  const z = rootsOfHz(zeros, "zeros"), p = rootsOfHz(poles, "poles");
  const k = gainForm === "monic" ? gain : gain * z.norm / p.norm;
  if (gainForm !== "monic" && gainForm !== "normalized") throw new Error('gainForm is "normalized" or "monic"');
  return made({ z: z.roots, p: p.roots, k }, { kind: "zpk", zeros, poles, gain, gainForm });
}

// A typed C(s): see core/expr.js (s in rad/s; vars names the constants). Throws ExprError with the position.
export function exprController(text, vars = {}) {
  const r = parseExpression(text, { vars });
  if (r.constant && r.zero) throw new ExprError("empty", "the controller is zero", 0, text.length);
  return made(r.zpk, { kind: "expr", text, vars });
}

// The controller with its gain times factor (the ZPK's k, and the gain of the source's form).
export function setGain(c, factor) {
  finite(factor, "the gain factor");
  const zpk = { ...c.zpk, k: c.zpk.k * factor }, s = c.source;
  let source = s;
  if (s.kind === "form") {
    const v = { ...s.values };
    if (s.form === "2p2z") v.k *= factor;
    else if (s.form === "pi") { v.kp *= factor; v.ki *= factor; }
    else { v.kp *= factor; v.ki *= factor; v.kd *= factor; }
    source = { ...s, values: v };
  } else if (s.kind === "zpk") source = { ...s, gain: s.gain * factor };
  else if (s.kind === "expr") source = { ...s, scaled: (s.scaled ?? 1) * factor };
  return { ...c, zpk, source, text: formatZpk(zpk, "s") };
}

// The factor that puts |L(fc)| at 1 (0 dB): loopAt is f → complex of the view. Throws when L(fc) is 0 or not finite.
export function gainForCrossover(loopAt, fc) {
  const v = loopAt(positive(fc, "fc")), m = Math.hypot(v.re, v.im);
  if (!(m > 0) || !Number.isFinite(m)) throw new Error("the loop gain at fc is zero or infinite: the gain cannot be set there");
  return 1 / m;
}

// loop.js's retune on the exact sampled plant for a 2p2z design (the firmware's form, matching): the k (= b0) that puts |L(fc)| at 1.
export function retune2p2z(design, plant) {
  return retune({ ...design, form: "2p2z" }, plant.T, plant.exactAt);
}

export { gainsOf, matched, pidEquivalent, designController };

// ---- discretization ----

// C(z) of a controller: { method, zpk, b, a, form2p2z, warnings, text }. method: matched (the course's, default), tustin, backward, forward, prewarp (needs f0).
// form2p2z is [b0, b1, b2, p] (loop.js's firmware form) when the result is exactly that structure (an integrator and one more pole, two zeros), else null.
export function discretizeController(c, T, method = "matched", { f0 } = {}) {
  const d = discretize(c.zpk, T, method, { f0 });
  const { b, a } = d;
  let form2p2z = null;
  if (b.length === 3 && a.length === 3 && Math.abs(1 + a[1] + a[2]) <= 1e-9) form2p2z = [b[0], b[1], b[2], a[2]];
  // the text of the difference equation needs the code generator's order limit (40); past it the verdict still stands, and only the code is refused
  let text = null, codeError = null;
  try { text = differenceText({ b, a }); } catch (e) { codeError = e.message; }
  return { method, zpk: d.zpk, b, a, form2p2z, warnings: d.warnings, text, codeError };
}

// ---- the loop ----

// The sampled loop's factors: a function f → complex.
export const loopDesign = (c, plant) => f => cmul(evalZpk(c.zpk, cx(0, TWO_PI * f)), plant.designAt(f));
export const loopNoDelay = (c, plant) => f => cmul(evalZpk(c.zpk, cx(0, TWO_PI * f)), (plant.rationalAt ?? plant.gvdAt)(f));   // a fitted plant (design-fit.js) has its delay inside gvdAt: rationalAt is the part without it
export const loopVerdict = (cz, plant) => product(zResponse(cz.zpk, plant.T), plant.exactAt);

const angleDeg = v => Math.atan2(v.im, v.re) * 180 / Math.PI;
const wrap180 = x => { const y = ((x + 180) % 360 + 360) % 360 - 180; return y === -180 ? 180 : y; };   // (−180, 180]
const mag = v => Math.hypot(v.re, v.im);

// Margins of a loop function over [from, to] Hz (log grid, perDecade points; the crossings are refined by bisection to 1e-12 relative):
//   crossings    every 0 dB crossing [{ f, pm, phase, direction, delayMargin }]: pm = 180° + the phase wrapped to (−180°, 180°], direction "falling" when
//                |L| goes from above 1 to below, delayMargin in s (the extra delay that brings this crossing's phase to −180°; pm/(360·f) for pm > 0)
//   main         the highest-frequency crossing (loop.js's convention), null if none; fc, pm its f and pm (a crossing whose phase is near 0° reads pm near ±180°:
//                far from the critical point, but the sign flips there, as in the guide's list of crossings)
//   phaseCrossings  where L is real and negative [{ f, db, at? }]; with nyquist (a period T) the point f = 1/(2T) is included when L is real and negative there
//   gm, gmF      the gain margin, dB, and its frequency: the smallest −db among the phase crossings below 0 dB (null if none); gainDown, gainDownF the
//                smallest db among the ones above 0 dB: the gain the loop can lose before the critical point (conditionally stable loops)
//   delayMargin  { seconds, f, periods } the least over the crossings, null if none (periods needs nyquist); meaningful when the closed loop is stable
// The Bode margins are not a verdict for an unstable loop: read stable of the closed-loop poles.
export function analyzeLoop(loop, { from = 10, to, perDecade = 200, nyquist } = {}) {
  if (!(to > from)) throw new Error("analyzeLoop: to must be above from");
  // An integrator with a gain too low to cross 0 dB above `from` crosses below it: the sweep is extended down (to 0.1 mHz at most) until |L| ≥ 1, and the
  // result says so (belowSweep). Without an integrator |L| does not grow towards DC and nothing is searched there.
  const level = f => mag(loop(f));
  let start = from, belowSweep = false;
  if (level(from) < 1 && level(from / 2) > level(from) * 1.0001) {
    belowSweep = true;
    while (start > 2e-4 && level(start) < 1) start /= 10;
  }
  const freqs = frequencies({ from: start, to }, perDecade), vals = freqs.map(loop);
  const lg = vals.map(v => Math.log(mag(v)));
  const refine = (a, b, g) => {                    // bisection on g(f), which changes sign between a and b
    let lo = Math.log(a), hi = Math.log(b), glo = g(a);
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2, gm = g(Math.exp(mid));
      if ((gm > 0) === (glo > 0)) { lo = mid; glo = gm; } else hi = mid;
    }
    return Math.exp((lo + hi) / 2);
  };
  const crossings = [], phaseCrossings = [];
  for (let i = 0; i + 1 < freqs.length; i++) {
    if (!Number.isFinite(lg[i]) || !Number.isFinite(lg[i + 1])) continue;
    if ((lg[i] > 0) !== (lg[i + 1] > 0)) {
      const f = refine(freqs[i], freqs[i + 1], x => Math.log(mag(loop(x)))), ang = angleDeg(loop(f)), pm = wrap180(180 + ang), lag = ((ang + 180) % 360 + 360) % 360;
      crossings.push({ f, pm, phase: ang, direction: lg[i] > 0 ? "falling" : "rising", delayMargin: lag / (360 * f) });
    }
    if (vals[i].im * vals[i + 1].im < 0) {
      const f = refine(freqs[i], freqs[i + 1], x => loop(x).im * Math.sign(vals[i].im)), v = loop(f);
      if (v.re < 0) phaseCrossings.push({ f, db: 20 * Math.log10(mag(v)) });
    }
  }
  if (nyquist !== undefined) {
    const f = 1 / (2 * nyquist), v = loop(f), m = mag(v);
    if (Number.isFinite(m) && m > 1e-12 && v.re < 0 && Math.abs(v.im) <= 1e-9 * m) phaseCrossings.push({ f, db: 20 * Math.log10(m), at: "nyquist" });
  }
  // the DC end: with no integrator L(0) is finite, and when it is real and negative the phase is −180° there (the sweep never reaches f = 0). One decade
  // of difference in f changing |L| by under 50 % tells a finite L(0) from an integrator.
  const dcPoint = loop(1e-4);
  if (level(1e-4) < 1.5 * level(1e-3) && Number.isFinite(mag(dcPoint)) && mag(dcPoint) > 1e-12 && dcPoint.re < 0 && Math.abs(dcPoint.im) <= 1e-3 * mag(dcPoint))
    phaseCrossings.unshift({ f: 0, db: 20 * Math.log10(mag(dcPoint)), at: "dc" });
  const main = crossings.length ? crossings[crossings.length - 1] : null;
  const below = phaseCrossings.filter(c => c.db < 0), above = phaseCrossings.filter(c => c.db > 0);
  const least = (list, key) => (list.length ? list.reduce((a, c) => (key(c) < key(a) ? c : a)) : null);
  const gm = least(below, c => -c.db), down = least(above, c => c.db), dm = least(crossings, c => c.delayMargin);
  return {
    crossings, main, fc: main ? main.f : null, pm: main ? main.pm : null,
    phaseCrossings, belowSweep: belowSweep && crossings.some(c => c.f < from), gm: gm ? -gm.db : null, gmF: gm ? gm.f : null, gainDown: down ? down.db : null, gainDownF: down ? down.f : null,
    delayMargin: dm ? { seconds: dm.delayMargin, f: dm.f, periods: nyquist ? dm.delayMargin / nyquist : null } : null,
  };
}

// Poles as the page shows them: each z-plane pole (a conjugate pair once) as { z, f (Hz, the natural frequency), zeta, sr, si (Hz: ln|z|/(2πT) and arg/(2πT)) }
// slowest first. A real pole has si = 0 (positive real z) or fs/2 (negative real z).
export function poleTable(polesZ, T) {
  return polesZ.filter(z => z.im >= -1e-12).map(z => {
    const r = Math.hypot(z.re, z.im), sr = r < 1e-300 ? -Infinity : Math.log(r) / T / TWO_PI, si = Math.atan2(Math.abs(z.im), z.re) / T / TWO_PI;
    const f = Math.hypot(sr, si);
    return { z, f, zeta: Number.isFinite(sr) ? -sr / f : 1, sr, si };
  }).sort((a, b) => b.sr - a.sr);
}

// The same for poles in the s plane (rad/s): sr = Re/(2π), si = Im/(2π) in Hz. With T (the design view's, whose delay is a [4/4] Padé) a pole above fs/4 is
// marked approx: the Padé's poles up there are its own, not the loop's (the dominant ones agree with the exact delay: −467.1 Hz, −2389.9 ± j7187.1 Hz,
// −28482 Hz for the course's 2p2z, the review of 2026-12-07's Newton solution of the characteristic equation with e^(−sτ)).
export function poleTableS(polesS, T = null) {
  return polesS.filter(s => s.im >= -1e-12 * Math.max(1, Math.abs(s.re))).map(s => {
    const sr = s.re / TWO_PI, si = Math.abs(s.im) / TWO_PI, f = Math.hypot(sr, si);
    return { s, f, zeta: -sr / f, sr, si, approx: T !== null && f > 1 / (4 * T) };
  }).sort((a, b) => b.sr - a.sr);
}

// The closed-loop poles of the design view: the roots of D·Q + K·N·P, the delay a [n/n] Padé P(−x)/P(x) (x = sτ, coefficients c_k = (2n − k)!·n!/[(2n)!·k!·(n − k)!]),
// the roots checked (core/expr.js rootsChecked). order = 0 or tau = 0: no delay. Returns { poles, stable, pade } with the poles in rad/s, or null when the roots
// cannot be found reliably.
export function closedLoopDesign(c, gvdZpk, tau, order = 4) {
  const zeros = c.zpk.z.concat(gvdZpk.z), poles = c.zpk.p.concat(gvdZpk.p), k = c.zpk.k * gvdZpk.k;
  const w0 = tau > 0 ? 1 / tau : TWO_PI * 1e4;
  const scaled = rs => rs.map(r => cx(r.re / w0, r.im / w0));
  const monic = rs => {
    let p = [cx(1)];
    for (const r of rs) { const n = p.concat(cx(0)); p.forEach((a, i) => { n[i + 1] = { re: n[i + 1].re - (a.re * r.re - a.im * r.im), im: n[i + 1].im - (a.re * r.im + a.im * r.re) }; }); p = n; }
    return p.map(v => v.re);
  };
  const mul = (a, b) => { const o = new Array(a.length + b.length - 1).fill(0); a.forEach((x, i) => b.forEach((y, j) => { o[i + j] += x * y; })); return o; };
  const add = (a, b) => { const n = Math.max(a.length, b.length), o = new Array(n).fill(0); a.forEach((x, i) => { o[n - a.length + i] += x; }); b.forEach((x, i) => { o[n - b.length + i] += x; }); return o; };
  const n = tau > 0 ? order : 0, fact = m => { let r = 1; for (let i = 2; i <= m; i++) r *= i; return r; };
  const Q = [], P = [];     // highest power first, in x
  for (let kk = n; kk >= 0; kk--) { const ck = n === 0 ? 1 : fact(2 * n - kk) * fact(n) / (fact(2 * n) * fact(kk) * fact(n - kk)); Q.push(ck); P.push(kk % 2 ? -ck : ck); }
  const kx = k * w0 ** (zeros.length - poles.length);
  if (!Number.isFinite(kx)) return null;
  const char = add(mul(monic(scaled(poles)), Q), mul(monic(scaled(zeros)).map(v => v * kx), P));
  let rs;
  try { rs = rootsChecked(char); } catch { return null; }
  const out = rs.map(r => cx(r.re * w0, r.im * w0));
  return { poles: out, stable: out.every(r => r.re < 0), pade: n };
}

// ---- the whole analysis ----

// analyzeDesign({ params, controller, method, f0, from, to, perDecade, noDelay, corners, caseId }) → { plant, controller, cz, design, verdict, noDelay, corners }
//   params: the fields left out are the case's (caseParams(caseId), default case 0): { caseId: 1, params: {} } analyzes case 1's plant
//   design, verdict, noDelay: { margins (analyzeLoop), loop (f → complex), closed: { poles (table), stable, ... } } (noDelay only when asked)
//   corners (default the case's caseCorners(caseId), false for none): the verdict's margins and stability at each (vin, load) with the same C(z)
//   warnings: the plant's, the controller's and the discretization's, in one list [{ code, text }] (strings from discretize become code "discretize")
export function analyzeDesign({ params, controller, method = "matched", f0, from = 10, to, perDecade = 200, noDelay = false, corners, caseId = 0, plant: given = null }) {
  const plant = given ?? plantFrom(params, { caseId }), T = plant.T, hi = to ?? 0.49 / T;   // given: a plant of design-fit.js (the analyzer's fit), which has no exact sampled model to take poles from
  const cornerList = corners === undefined ? caseCorners(caseId) : corners;
  const closedZ = (cz, p) => {
    if (!p.discrete) return null;      // the fit is a continuous model of the sampled response: no sampled poles (design-fit.js)
    const s = stability(cz.zpk, p.discrete), table = poleTable(s.poles, T);
    return { poles: table, rho: s.rho, stable: s.stable, openLoopUnstable: s.openLoopUnstable, warnings: s.warnings };
  };
  const sweep = { from, to: hi, perDecade };
  const out = { plant, controller, T };
  // the design view first: it needs no discretization, so a controller C(z) cannot be made for (improper with the matched method, say) still shows it
  const dl = loopDesign(controller, plant);
  const cd = closedLoopDesign(controller, plant.gvd.zpk, plant.tau);
  out.design = { loop: dl, margins: analyzeLoop(dl, sweep), closed: cd ? { poles: poleTableS(cd.poles, cd.pade ? T : null), stable: cd.stable, pade: cd.pade } : null };
  let cz = null;
  try { cz = discretizeController(controller, T, method, { f0: f0 ?? out.design.margins.fc ?? undefined }); }   // prewarp without f0: at the design view's crossover
  catch (e) { out.verdictError = { code: /proper|zero\(s\)|singular/.test(e.message) ? (/singular/.test(e.message) ? "singular" : "improper") : "failed", message: e.message }; }
  out.cz = cz;
  out.verdict = null;
  if (cz) out.verdict = { loop: loopVerdict(cz, plant), closed: closedZ(cz, plant) };
  if (cz) out.verdict.margins = analyzeLoop(out.verdict.loop, { ...sweep, nyquist: T });
  if (noDelay) {
    const nl = loopNoDelay(controller, plant), cn = closedLoopDesign(controller, plant.gvd.zpk, 0);
    out.noDelay = { loop: nl, margins: analyzeLoop(nl, sweep), closed: cn ? { poles: poleTableS(cn.poles), stable: cn.stable, pade: 0 } : null };
  }
  // the corners are the simulator's own steps for the active case: they mean something only for that case's plant, and elsewhere the same
  // C(z) would be tried on other converters (or on operating points that cannot exist). A corner that cannot be analyzed says why instead of throwing.
  out.corners = null;
  if (cornerList && cz) {
    if (!plant.lab) out.cornersWhy = plant.fit ? "fit" : "not-lab";
    else out.corners = cornerList.map(({ vin, load }) => {
      try {
        const p = plantFrom({ ...plant.params, vin, load }, { caseId }), loop = loopVerdict(cz, p);
        return { vin, load, plant: p, margins: analyzeLoop(loop, { ...sweep, nyquist: T }), closed: closedZ(cz, p), warnings: p.warnings };
      } catch (e) { return { vin, load, error: e.message }; }
    });
  }
  const ringing = out.verdict && out.verdict.closed ? out.verdict.closed.warnings.map(text => ({ code: "closedloop", text })) : [];
  out.warnings = plant.warnings.concat(controller.warnings, cz ? cz.warnings.map(text => ({ code: "discretize", text })) : [], ringing);
  return out;
}

// ---- code for the simulator ----

// The Lua control(ref) of the discretized controller, in the firmware's form with the past outputs at the operating point's duty D0 and the duty
// clamped to [0, 0.9]. D0 is the plant's steady duty (steadyDuty: 0.3870 for the lab's buck with the centred pulse), to 4 decimals.
// Returns { lua, d0, ideal }.
export function luaFor({ params, controller, cz, T, title }) {
  const q = normalize(params), steady = steadyDuty(q), d0 = Number(steady.duty.toFixed(4));
  const lua = luaControl({ b: cz.b, a: cz.a }, { Ts: T ?? q.T, method: cz.method, zpkS: controller.zpk, zpkZ: cz.zpk, title, d0, dmin: 0, dmax: DMAX });
  return { lua, d0, ideal: steady.ideal, coefficients: baOf({ b: cz.b, a: cz.a }) };
}

// The values of a loop on a log grid for the plot: { db, phase } (loop.js response: dB and unwrapped phase in degrees), for drawBode.
export const bode = (loop, freqs) => response(freqs, loop, null);
