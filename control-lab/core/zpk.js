// Transfer functions as zeros, poles and gain (ZPK), in s or in z: { z: [{re, im}], p: [{re, im}], k }.
// The same object serves both domains; only the point where it is evaluated changes. k multiplies
// the monic form ∏(x − zeros)/∏(x − poles), so for a polynomial pair it is the ratio of the leading
// coefficients. Conversions to and from numerator/denominator polynomials, evaluation at s = jω and
// at z = e^{jωT}, the DC value, and the phase accumulated factor by factor, which is the continuous
// one (a double pole at the origin gives −180° and not +180°).
import { cx, cmul, cdiv, csub, cexpj } from "../../power-labs/complex.js";
import { asComplex, fromRoots, roots, trim } from "./poly.js";

export function zpk(z, p, k) { return { z: z.map(asComplex), p: p.map(asComplex), k }; }

// { num, den } (real coefficients, highest power first) → ZPK.
export function fromTf({ num, den }) {
  const n = trim(num), d = trim(den);
  return { z: n.length > 1 ? roots(n) : [], p: d.length > 1 ? roots(d) : [], k: n[0] / d[0] };
}

// ZPK → { num, den } with den monic and the gain in num.
export function toTf({ z, p, k }) { return { num: fromRoots(z).map(c => c * k), den: fromRoots(p) }; }

export function evalZpk({ z, p, k }, x) {
  let n = cx(k), d = cx(1);
  for (const r of z) n = cmul(n, csub(x, r));
  for (const r of p) d = cmul(d, csub(x, r));
  return cdiv(n, d);
}

export const atS = (h, f) => evalZpk(h, cx(0, 2 * Math.PI * f));
export const atZ = (h, f, Ts) => evalZpk(h, cexpj(2 * Math.PI * f * Ts));

// Value at s = 0 (domain "s") or z = 1 ("z"): Infinity when there is a pole there, 0 for a zero.
export function dcGain(h, domain = "s") {
  const v = evalZpk(h, cx(domain === "z" ? 1 : 0));
  return Number.isFinite(v.re) ? v.re : Infinity;
}

// Phase in degrees at s = jω, the sum of the factors' angles: continuous across the whole axis.
export function phaseS({ z, p, k }, f) {
  const w = 2 * Math.PI * f, ang = r => Math.atan2(w - r.im, -r.re);
  let a = k < 0 ? Math.PI : 0;
  for (const r of z) a += ang(r);
  for (const r of p) a -= ang(r);
  return a * 180 / Math.PI;
}

export const magDb = v => 20 * Math.log10(Math.hypot(v.re, v.im));
export const phaseDeg = v => Math.atan2(v.im, v.re) * 180 / Math.PI;
