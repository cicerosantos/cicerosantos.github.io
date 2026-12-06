// Direct design in z (F6): the w plane, pole placement and deadbeat, on the sampled plant G(z) = B(z)/A(z)
// (a ZPK in z, a { num, den } in z, highest power first, or the discrete plant of ss.js's zohTf: any with .num, .den).
//
// The w plane. w = (2/T)(z − 1)/(z + 1), the bilinear map (Tustin's, the same one discretize.js uses), takes
// the unit circle to the imaginary axis: z = e^{jωT} gives w = jν with the warped frequency ν = (2/T)·tan(ωT/2).
// A root r of G(z) goes to the root (2/T)(r − 1)/(r + 1); the zeros of G at z = −1 have no finite image, and the
// excess of zeros over poles in z becomes poles (or, for a deficit, zeros) at w = 2/T. toW and fromW are exact
// inverses of each other (the map is applied factor by factor, never through polynomials). A { num, den } is
// turned into roots first, which are as accurate as the polynomial's: pass a ZPK when the poles cluster near z = 1.
//   toW(G, T) → ZPK in w     fromW(Gw, T) → ZPK in z     warp(f, T) → ν (rad/s)     unwarp(ν, T) → f (Hz)
//   responseW(G, T, f) → { nu, value }: G(w) at w = jν, the same complex number as G(e^{j2πfT})
//
// Pole placement. The controller of two polynomials, R(z)·u = T(z)·r − S(z)·y (unity feedback is C = S/R and
// u = (S/R)·(r − y) with T = S), R monic, found from the Diophantine equation A·R + B·S = A_cl, A_cl the
// polynomial of the closed-loop poles. Minimum order, for A of degree n:
//   no integrator    R degree n − 1, S degree n − 1, A_cl of 2n − 1 poles
//   integrator       R = (z − 1)·R1, R1 monic of degree n − 1, S degree n, A_cl of 2n poles (the
//                    integrator gives zero steady-state error to a step)
// Both forms are biproper (S and R of the same degree): u[k] depends on y[k], so the controller assumes no computation delay.
// The poles asked for fill the first places; the rest (observer poles) are put at z = 0 (option observer: another
// real value), the fastest, as a deadbeat observer. The system is solved in x = z − 1, where the poles of a plant
// sampled fast lie apart, and the result shifted back. The plant must be strictly proper and A, B coprime: a common
// root (a pole-zero cancellation) makes the system singular and throws.
//   placePoles(G, poles, { integrator, observer }) → { R, S, R1, T, Acl, num, den, b, a, residual, form }
//     R, S, Acl     polynomials in z, highest power first; num = S, den = R is the unity-feedback controller C;
//     T             the constant of the two-degree form, A_cl(1)/B(1): unit DC gain from r to y (null, with a warning, when B(1) = 0);
//     warnings      strings
//     b, a          the difference equation of C (a[0] = 1), for codegen.js and plant.js's differenceController
//     residual      the largest coefficient of A·R + B·S − A_cl, to check the solve
//
// Deadbeat. The closed loop T(z) = Y/R is made a finite impulse response: all its poles at z = 0, so the step
// response reaches its final value in a finite number of samples and stays. With B = g·Bs·Bu (g the leading
// coefficient, Bs the zeros that are cancelled, Bu the ones that stay, both monic), δ = deg A − deg B (the plant's
// delay in samples, at least 1) and q = deg Bu:
//     T(z) = Bu(z) / (Bu(1)·z^{δ+q}),    C(z) = T/(G·(1 − T)) = A / (g·Bs·(Bu(1)·z^{δ+q} − Bu(z))),
// which has the integrator (z − 1) in the last factor, and settles in δ + q samples. Two designs:
//   "minimum"   minimum time: Bs holds every zero strictly inside the unit circle, Bu the rest (q = 0 for a
//               minimum-phase plant, settling in δ samples). It cancels the zeros: a zero near z = −1 becomes a pole
//               of C, and the output rings between the samples while the samples themselves read the reference.
//   "ripplefree" without oscillation between samples: nothing is cancelled (Bu = B/g, q = deg B), the control signal
//               settles in δ + deg B samples as well, and the output has no ripple.
// extraDelay (default 0) adds samples of computation delay to the plant (A·z^extraDelay) before the design: the
// controller of a plant with one sample more is not the one of the plant without it.
// The cancellations leave hidden modes: C's zeros cancel the plant's poles and its poles the plant's zeros in Bs, so the
// closed loop's characteristic polynomial A·den_C + B·num_C still has those roots (the plant's poles and the cancelled
// zeros, all the others at 0; a single integrator of the plant is taken out of C once, and is not one), invisible from r to y but alive in disturbances and initial conditions. Plant poles on or
// outside the unit circle are not tolerable that way (the loop is not internally stable): that goes into warnings.
//   deadbeat(G, { mode, extraDelay }) → { num, den, b, a, zpk, closed: { num, den }, settle, delta, cancelled,
//     kept, warnings, mode }
import { cx, cmul, cdiv } from "../../power-labs/complex.js";
import { fromTf, evalZpk } from "./zpk.js";
import { polymul, polyadd, roots, fromRoots, trim } from "./poly.js";
import { baOf } from "./codegen.js";

const mag = r => Math.hypot(r.re, r.im);

// ---- the w plane ----

export const warp = (f, T) => (2 / T) * Math.tan(Math.PI * f * T);
export const unwarp = (nu, T) => Math.atan(nu * T / 2) / (Math.PI * T);

const asZpk = G => (G.z && G.p ? G : fromTf(G));
const realGain = (k, what) => {
  if (Math.abs(k.im) > 1e-9 * Math.max(1e-300, mag(k))) throw new Error(`${what}: complex gain (the roots are not in conjugate pairs)`);
  return k.re;
};

export function toW(G, T) {
  const h = asZpk(G), z = [], p = [];
  let k = cx(h.k), excess = 0;
  const map = r => cx((2 / T) * (r.re * r.re + r.im * r.im - 1) / ((r.re + 1) ** 2 + r.im * r.im), (2 / T) * 2 * r.im / ((r.re + 1) ** 2 + r.im * r.im));
  // (z − r) = (1 + r)·(T/2)·(w − w_r)/(1 − wT/2),   r ≠ −1;   (z + 1) = 2/(1 − wT/2)
  const factor = (r, up) => {
    const one = cx(1 + r.re, r.im), isOne = mag(one) < 1e-12;
    const c = isOne ? cx(2) : cmul(one, cx(T / 2));
    k = up ? cmul(k, c) : cdiv(k, c);
    if (!isOne) (up ? z : p).push(map(r));
    excess += up ? 1 : -1;
  };
  h.z.forEach(r => factor(r, true));
  h.p.forEach(r => factor(r, false));
  // 1/(1 − wT/2) = (−2/T)/(w − 2/T)
  for (let i = 0; i < Math.abs(excess); i++) {
    if (excess > 0) { p.push(cx(2 / T)); k = cmul(k, cx(-2 / T)); }
    else { z.push(cx(2 / T)); k = cmul(k, cx(-T / 2)); }
  }
  return { z, p, k: realGain(k, "toW") };
}

export function fromW(Gw, T) {
  const h = asZpk(Gw), z = [], p = [];
  let k = cx(h.k);
  // (w − w_i) = (2/T − w_i)·(z − r_i)/(z + 1),  r_i = (1 + w_i·T/2)/(1 − w_i·T/2);  w_i = 2/T: −4/T over (z + 1)
  const factor = (r, up) => {
    const d = cx(1 - r.re * T / 2, -r.im * T / 2), edge = mag(d) < 1e-12;
    const c = edge ? cx(-4 / T) : cmul(cx(2 / T), d);
    k = up ? cmul(k, c) : cdiv(k, c);
    if (!edge) (up ? z : p).push(cdiv(cx(1 + r.re * T / 2, r.im * T / 2), d));
  };
  h.z.forEach(r => factor(r, true));
  h.p.forEach(r => factor(r, false));
  const net = h.z.length - h.p.length;
  for (let i = 0; i < Math.abs(net); i++) (net > 0 ? p : z).push(cx(-1));
  return { z, p, k: realGain(k, "fromW") };
}

export function responseW(G, T, f) {
  const nu = warp(f, T);
  return { nu, value: evalZpk(toW(G, T), cx(0, nu)) };
}

// ---- helpers on polynomials ----

// p(x + c) as coefficients in x (Horner by repeated product).
function shiftPoly(p, c) {
  let out = [0];
  for (const a of p) out = polyadd(polymul(out, [1, c]), [a]);
  return trim(out);
}

// Divides by (x − 1): { quotient, remainder }.
function divideByXm1(p) {
  const q = [p[0]];
  for (let i = 1; i < p.length - 1; i++) q.push(p[i] + q[i - 1]);
  return { quotient: q, remainder: p[p.length - 1] + q[q.length - 1] };
}

// Solves M·x = v (square) by Gaussian elimination with partial pivoting; null when singular.
function solve(M, v) {
  const n = v.length, A = M.map((r, i) => r.concat(v[i]));
  const scale = Math.max(1e-300, ...M.flat().map(Math.abs));
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-13 * scale) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = c + 1; r < n; r++) {
      const q = A[r][c] / A[c][c];
      for (let k = c; k <= n; k++) A[r][k] -= q * A[c][k];
    }
  }
  const x = Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = A[r][n];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return x;
}

// The plant's polynomials: A monic, B divided by A's leading coefficient, both trimmed.
function plantTf(G) {
  const tf = G.num && G.den ? G : G.z && G.p ? { num: fromRoots(G.z).map(c => c * G.k), den: fromRoots(G.p) } : null;
  if (!tf) throw new Error("zdesign: the plant is a ZPK in z, or { num, den }");
  const A = trim(tf.den), B = trim(tf.num);
  return { A: A.map(c => c / A[0]), B: B.map(c => c / A[0]) };
}

const polyAt1 = p => p.reduce((s, c) => s + c, 0);

// ---- pole placement ----

export function placePoles(G, poles, { integrator = false, observer = 0 } = {}) {
  const { A, B } = plantTf(G), n = A.length - 1;
  if (n < 1) throw new Error("placePoles: the plant has no dynamics");
  if (B.length > n) throw new Error("placePoles: the plant must be strictly proper (a delay of at least one sample)");
  const q = integrator ? 1 : 0, D = 2 * n - 1 + q, ns = n - 1 + q;
  if (poles.length > D) throw new Error(`placePoles: ${poles.length} poles asked and only ${D} places`);
  const wanted = poles.concat(Array(D - poles.length).fill(cx(observer)));
  const Acl = fromRoots(wanted);
  // shifted to x = z − 1; the fixed factor (z − 1) is x
  const Ax = shiftPoly(A, 1), Bx = shiftPoly(B, 1), Cx = shiftPoly(Acl, 1);
  const Af = integrator ? polymul(Ax, [1, 0]) : Ax;
  const col = (poly, up) => {
    const out = Array(D).fill(0), full = poly.concat(Array(up).fill(0));       // × x^up
    full.forEach((c, i) => { const row = D - (full.length - i); if (row >= 0) out[row] += c; });       // the leading term is A_cl's: monic
    return out;
  };
  const cols = [];
  for (let j = 1; j <= n - 1; j++) cols.push(col(Af, n - 1 - j));
  for (let i = 0; i <= ns; i++) cols.push(col(Bx, ns - i));
  const M = Array.from({ length: D }, (_, r) => cols.map(c => c[r]));
  const monic = col(Af, n - 1);
  const rhs = Array.from({ length: D }, (_, r) => Cx[r + 1] - monic[r]);
  const x = solve(M, rhs);
  if (!x) throw new Error("placePoles: singular (the plant has a pole-zero cancellation, a common root of A and B; with the integrator, a zero at z = 1 does the same)");
  const R1x = [1].concat(x.slice(0, n - 1)), Sx = x.slice(n - 1);
  const R1 = shiftPoly(R1x, -1), S = shiftPoly(Sx, -1);
  const R = integrator ? polymul(R1, [1, -1]) : R1;
  const resid = polyadd(polyadd(polymul(A, R), polymul(B, S)), Acl.map(c => -c));
  const warnings = [], B1 = polyAt1(B);
  if (Math.abs(B1) < 1e-12 * Math.max(...B.map(Math.abs))) warnings.push("the plant has a zero at z = 1 (B(1) = 0): no constant T gives unit DC gain, T is null");
  const T = warnings.length ? null : polyAt1(Acl) / B1;
  const ba = baOf({ num: S, den: R });
  return { R, S, R1, T, Acl, warnings, num: S, den: R, b: ba.b, a: ba.a, residual: Math.max(...resid.map(Math.abs)),
    form: integrator ? "R = (z-1)·R1, deg S = n" : "deg R = deg S = n-1" };
}

// ---- deadbeat ----

// Whether the plant G (with A its monic denominator, extraDelay samples already appended) has an integrator, z = 1 exactly.
function hasIntegrator(G, A, extraDelay) {
  if (G.delta) return G.delta.den[G.delta.den.length - 1] === 0;
  if (G.z && G.p) return G.p.some(r => r.re === 1 && r.im === 0);
  const a = extraDelay ? A.slice(0, A.length - extraDelay) : A;
  return Math.abs(polyAt1(a)) <= 16 * (a.length - 1) * Number.EPSILON * a.reduce((s, c) => s + Math.abs(c), 0);
}

export function deadbeat(G, { mode = "minimum", extraDelay = 0 } = {}) {
  if (mode !== "minimum" && mode !== "ripplefree") throw new Error(`deadbeat: mode is "minimum" or "ripplefree", not ${mode}`);
  let { A, B } = plantTf(G);
  if (!Number.isInteger(extraDelay) || extraDelay < 0) throw new Error("deadbeat: extraDelay is a whole number of samples ≥ 0");
  A = A.concat(Array(extraDelay).fill(0));
  const n = A.length - 1, m = B.length - 1, delta = n - m;
  if (delta < 1) throw new Error("deadbeat: the plant must be strictly proper");
  const g = B[0], rb = m > 0 ? roots(B) : [];
  const cancelled = mode === "minimum" ? rb.filter(r => mag(r) < 1 - 1e-9) : [];
  const kept = rb.filter(r => !cancelled.includes(r));
  const Bs = fromRoots(cancelled), Bu = fromRoots(kept), qd = kept.length;
  const Bu1 = polyAt1(Bu);
  if (Math.abs(Bu1) < 1e-12 * Math.max(...Bu.map(Math.abs))) throw new Error("deadbeat: the plant has a zero at z = 1, which no finite-time design can keep");
  const P = polyadd([Bu1].concat(Array(delta + qd).fill(0)), Bu.map(c => -c));
  const { quotient, remainder } = divideByXm1(P);
  if (Math.abs(remainder) > 1e-9 * Math.max(...P.map(Math.abs))) throw new Error("deadbeat: internal error, (z − 1) does not divide the denominator");
  let num = A, den = polymul(polymul(Bs, polymul(quotient, [1, -1])), [g]), Ared = A;
  // a plant with an integrator: the factor (z − 1) is in num and den, the controller's own integrator cancels the plant's, and what
  // stays is the controller with the factor taken out once (one integrator is not a hidden mode: the loop is stable). Found by the
  // plant's structure, not by a tolerance (a slow plant has A(1) near 0 without an integrator): a zero at the end of the δ form's
  // denominator, a root exactly 1 in a ZPK, and for a polynomial pair A(1) at the rounding level of its own coefficients.
  if (hasIntegrator(G, A, extraDelay)) {
    Ared = divideByXm1(A).quotient; num = Ared; den = polymul(Bs, polymul(quotient, [g]));
  }
  const ba = baOf({ num, den });
  const warnings = [];
  const edge = roots(Ared).filter(r => mag(r) >= 1 - 1e-9);
  if (edge.length) warnings.push("the plant has poles on or outside the unit circle: the controller cancels them, so the loop is not internally stable (use placePoles)");
  return {
    num, den, b: ba.b, a: ba.a, zpk: fromTf({ num, den }),
    closed: { num: Bu.map(c => c / Bu1), den: [1].concat(Array(delta + qd).fill(0)) },
    settle: delta + qd, delta, cancelled, kept, warnings, mode,
  };
}
