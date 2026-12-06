// Polynomials with real coefficients, highest power first: [1, 2, 3] is s² + 2s + 3 (or z² + 2z + 3).
// The root finder, the evaluation and the product and sum are discrete.js's (the notes' figures use
// them), re-exported here so the control lab's core has one place to import from. What this adds:
// the polynomial with given roots, which may be complex when they come in conjugate pairs.
import { cx, cmul, csub } from "../../power-labs/complex.js";
export { polyval, polymul, polyadd, roots } from "../../assets/notes/widgets/discrete.js";

// A root given as a number or as { re, im }, as { re, im }.
export const asComplex = v => (typeof v === "number" ? cx(v) : v);

// Drops the leading zeros (keeps one coefficient at least).
export function trim(p) {
  let i = 0;
  while (i < p.length - 1 && p[i] === 0) i++;
  return p.slice(i);
}

// ∏ (x − r) over the roots, as real coefficients. Roots not in conjugate pairs give complex
// coefficients, which this does not represent: it throws.
export function fromRoots(rs) {
  let c = [cx(1)];
  for (const r of rs.map(asComplex)) {
    const next = c.concat(cx(0));
    c.forEach((a, i) => { next[i + 1] = csub(next[i + 1], cmul(a, r)); });
    c = next;
  }
  const scale = Math.max(1, ...c.map(v => Math.abs(v.re)));
  if (c.some(v => Math.abs(v.im) > 1e-9 * scale)) throw new Error("fromRoots: the roots are not in conjugate pairs");
  return c.map(v => v.re);
}
