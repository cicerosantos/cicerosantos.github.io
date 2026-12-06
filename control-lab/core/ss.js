// State space from a ZPK or a polynomial pair, and the exact zero-order-hold equivalent.
//
// A proper transfer function (num/den, den monic after dividing by its first coefficient) is put in
// controllable canonical form: x' = A·x + B·u, y = C·x + D·u, with A the companion matrix of den.
// Held constant over T, u takes x(kT) to x((k + 1)T) = Φ·x + Γ·u with Φ = e^{A·T} and Γ = ∫e^{Aτ}dτ·B,
// and both come out of one exponential, that of [A B; 0 0]·T (sampled.js's expm). The sampled
// plant's transfer function is C·(zI − Φ)⁻¹·Γ + D, written from the characteristic polynomial by the
// Faddeev–LeVerrier recursion (the adjugate's coefficients are the matrices M_k), which gives the
// numerator and denominator without finding any root. A computation delay of d samples multiplies
// the denominator by z^d: the input u[k] reaches the plant at (k + d)T.
//
// Polynomials in z are exact as coefficients but a trap as a representation when T is short against
// the plant's time constants: every pole sits near z = 1, the coefficients approach the binomials
// and the roots, clustered, lose ε^(1/m) of accuracy (a stable loop reads as unstable, the response
// at low frequency is off by 100 %). So the discrete plant also carries the same polynomials in
// δ = (z − 1)/T, from the same recursion on (Φ − I)/T and Γ/T, where the poles are λ = 1 + Tδ and
// stay apart, and the state-space matrices themselves for the frequency response (evalSs). margins.js
// uses these; num/den in z stay for the difference equations (not for the plant's poles: those of a
// clustered plant spread in z; they are 1 + T·roots(delta.den)).
import { expm } from "../../assets/pcl/sampled.js";
import { cx, cmul, cdiv, csub, cexpj } from "../../power-labs/complex.js";
import { toTf } from "./zpk.js";
import { trim, polymul } from "./poly.js";

const eye = n => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
const mul = (A, B) => A.map(row => B[0].map((_, j) => row.reduce((s, a, k) => s + a * B[k][j], 0)));
const trace = A => A.reduce((s, r, i) => s + r[i], 0);

// { num, den } or ZPK → { A, B, C, D } (single input, single output).
export function toStateSpace(h) {
  const { num, den } = h.num ? h : toTf(h);
  const d = trim(den), n0 = trim(num), n = d.length - 1;
  if (n0.length > d.length) throw new Error("toStateSpace: improper transfer function");
  const a = d.map(c => c / d[0]), b = Array(d.length - n0.length).fill(0).concat(n0.map(c => c / d[0]));
  const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === 0 ? -a[j + 1] : j === i - 1 ? 1 : 0)));
  return { A, B: Array.from({ length: n }, (_, i) => (i === 0 ? 1 : 0)), C: Array.from({ length: n }, (_, j) => b[j + 1] - b[0] * a[j + 1]), D: b[0] };
}

// Exact ZOH equivalent over T: { Phi, Gamma, C, D, T }.
export function zohExact({ A, B, C, D }, T) {
  const n = A.length;
  const M = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (i < n ? (j < n ? A[i][j] : B[i]) * T : 0)));
  const E = expm(M);
  return { Phi: E.slice(0, n).map(r => r.slice(0, n)), Gamma: E.slice(0, n).map(r => r[n]), C, D, T };
}

// Faddeev–LeVerrier on (A, B, C): { c, num }, c the coefficients of det(xI − A) highest power first and
// num[k − 1] = C·M_k·B the coefficient of x^(n − k) of the numerator C·adj(xI − A)·B.
function faddeev(A, B, C) {
  const n = A.length;
  let M = eye(n);
  const c = [1], num = [];
  for (let k = 1; k <= n; k++) {
    if (k > 1) M = mul(A, M).map((r, i) => r.map((v, j) => v + (i === j ? c[k - 1] : 0)));
    num.push(C.reduce((s, ci, i) => s + ci * M[i].reduce((t, m, j) => t + m * B[j], 0), 0));
    c.push(-trace(mul(A, M)) / k);
  }
  return { c, num };
}

// Numerator and denominator (n + 1 coefficients, highest power first) of C·(xI − A)⁻¹·B + D.
function rational(A, B, C, D) {
  const { c, num } = faddeev(A, B, C);
  return { num: c.map((v, i) => v * D + (i === 0 ? 0 : num[i - 1])), den: c };
}

// The discrete plant of a ZOH equivalent, with an optional delay of d samples:
//   num, den    in z, highest power first (den has the z^d of the delay)
//   delta       the same in δ = (z − 1)/T: { num, den }; poles λ = 1 + Tδ
//   ss          { Phi, Gamma, C, D }, T, delay: for evalSs
export function discreteTf({ Phi, Gamma, C, D, T: Tz }, T, delay = 0) {
  // the period travels with the ZOH equivalent (zohExact gives it) and the argument must agree: a call in the old (zz, delay)
  // form, or one with no period in zz, cannot pass as another period
  if (!(Tz > 0) || !(Math.abs(Tz - T) <= 1e-9 * Tz)) throw new Error("discreteTf(zz, T, delay): zz must carry its period T (zohExact's result does) and T, in seconds, must be the same; it used to be (zz, delay)");
  if (!Number.isInteger(delay) || delay < 0) throw new Error("discreteTf(zz, T, delay): delay is a whole number of samples ≥ 0");
  const z = rational(Phi, Gamma, C, D);
  const Ad = Phi.map((r, i) => r.map((v, j) => (v - (i === j ? 1 : 0)) / T));
  const d = rational(Ad, Gamma.map(g => g / T), C, D);
  let dden = d.den;
  for (let i = 0; i < delay; i++) dden = polymul(dden, [T, 1]);       // z = 1 + Tδ
  return { num: z.num, den: z.den.concat(Array(delay).fill(0)), delta: { num: d.num, den: dden }, ss: { Phi, Gamma, C, D }, T, delay };
}

// One-call form: ZPK or { num, den } in s → the discrete plant (see discreteTf) of its ZOH equivalent over T.
export const zohTf = (h, T, delay = 0) => discreteTf(zohExact(toStateSpace(h), T), T, delay);

// H(e^{j2πfT}) = C·(zI − Φ)⁻¹·Γ + D times e^{−j2πfT·delay}, the linear system solved by elimination on
// (z − 1)·I − (Φ − I) with z − 1 = −2sin²(θ/2) + j·sin θ: nothing is lost as θ → 0.
export function evalSs({ ss, delay, T }, f) {
  const { Phi, Gamma, C, D } = ss, n = Phi.length, th = 2 * Math.PI * f * T, s2 = Math.sin(th / 2);
  const w = cx(-2 * s2 * s2, Math.sin(th));
  const M = Phi.map((r, i) => r.map((v, j) => csub(i === j ? w : cx(0), cx(v - (i === j ? 1 : 0)))).concat([cx(Gamma[i])]));
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.hypot(M[r][c].re, M[r][c].im) > Math.hypot(M[p][c].re, M[p][c].im)) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const q = cdiv(M[r][c], M[c][c]);
      for (let k = c; k <= n; k++) M[r][k] = csub(M[r][k], cmul(q, M[c][k]));
    }
  }
  const x = Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let v = M[r][n];
    for (let k = r + 1; k < n; k++) v = csub(v, cmul(M[r][k], x[k]));
    x[r] = cdiv(v, M[r][r]);
  }
  let re = D, im = 0;
  C.forEach((c, i) => { re += c * x[i].re; im += c * x[i].im; });
  return cmul(cx(re, im), cexpj(-th * delay));
}
