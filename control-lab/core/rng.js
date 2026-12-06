// A seeded pseudo-random generator, so noise is reproducible: mulberry32 (32-bit state, period 2^32)
// for uniform numbers, and the polar form of Box–Muller for Gaussian ones (two per round, one kept).
// Same seed, same sequence: uniform is exact in any engine (integer arithmetic and one division). gauss
// goes through Math.log, which ECMAScript leaves to the implementation (browsers may differ in the
// last digit), so it is reproducible in the same engine; compare results from two engines with a
// tolerance, not bit by bit.
export function rng(seed = 1) {
  let s = seed >>> 0, spare = null;
  const uniform = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = (sigma = 1) => {
    if (spare !== null) { const v = spare; spare = null; return sigma * v; }
    let u, v, q;
    do { u = 2 * uniform() - 1; v = 2 * uniform() - 1; q = u * u + v * v; } while (q >= 1 || q === 0);
    const m = Math.sqrt(-2 * Math.log(q) / q);
    spare = v * m;
    return sigma * u * m;
  };
  return { uniform, gauss };
}
