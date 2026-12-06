// A phase made continuous, as pure functions (tests/filter_lab/test_phase.py runs them in node): the filter lab's phase chart, and the
// control lab's Bode diagrams after it. atan2 gives the phase in (-180, 180]; a line drawn through it breaks wherever it wraps.
// Nothing here samples a curve and guesses its turns. The reference's phase is exact by construction (referencePhase): a sum of terms each of
// which has no wrap in [0, fs/2]. A measured curve is unwrapped by its steps (unwrapSteps), which says so when a step could hide a turn.
//   referencePhase(ref, fs)       { at(f), reliable }: the continuous phase, in degrees, of ref = { b, a } (coefficients of z^-1) at any
//                                 frequency f in [0, fs/2], with no grid. ref.sections, [{ b, a }, ...] (a cascade), if given, is summed
//                                 section by section, so that its repeated roots (the double zero at fs/2 of a Butterworth) stay exact.
//                                 - a = [a0] and b symmetric or antisymmetric (a linear-phase FIR, any length): -theta M, plus 90 degrees
//                                   if antisymmetric, plus 180 where the real amplitude is negative; the sign of a zero is the previous one's
//                                 - otherwise by the roots of B and A (closed form to degree 2, Aberth-Ehrlich above, checked against the
//                                   response): arg(w - z) of each root, in a form with no wrap: theta + atan2(1 - z/w) for |z| < 1,
//                                   arg(-z) + atan2(1 - w/z) for |z| > 1, and for a root on the circle (a zero of the magnitude) (theta+phi0)/2
//                                   - 90 plus a jump of 180 at phi0. The jumps of the roots on the circle alternate (up, down, up...), the first
//                                   toward 0, because the real amplitude changes sign back; at the jump itself, the limit from the left.
//                                 reliable is false when the roots cannot be trusted (degree over 64, roots too close to tell, or they do not
//                                 rebuild the response). Known limit: a root less than 1e-7 from the circle is on it, so an all-pass with r above
//                                 1 - 1e-7 loses its turn (narrower than 8e-4 Hz at 48 kHz, which no measurement sees).
//   unwrapSteps(deg, valid, trend)   a dense measured curve (the FFT's) made continuous by its own steps, from its first principal value: { deg,
//                                 reliable }. Without `trend`, a step of 90° or more could be a turn or a jump, so reliable is false and the
//                                 caller shows ±180° instead. With trend(i, j), what the reference does between bins i and j, such a step (or
//                                 a stretch left out) takes the whole turns nearest to that, and the curve is reliable. `valid` (optional,
//                                 per point) leaves out where the magnitude is under the chart's cut: there the phase is noise. With anchor(i),
//                                 the reference's phase at bin i, a first shown bin that is not the first bin (the low ones are under the cut)
//                                 takes the reference's turns, as a stretch left out in the middle does.
//   onBranch(v, at)               the value v (wrapped) moved by whole turns to the nearest to `at`: the sparse points (the sweep's)
//   branchNear(deg, f, refF, refDeg)   onBranch against a curve on a grid (across a gap of NaN, on the straight line over it)
//   interpolate(xs, ys, x)        the curve at x (linear between the two points around it; NaN outside, or beside a NaN)
//   axisFor(values)               { min, max, ticks }: marks at multiples of 90° (180° for a wide range, then 360°, 720°...), at most 7
//   breaks(xs, ys, limit)         the points with a NaN between two that are more than limit apart, so a line has no stroke across a jump
export const JUMP = 90;        // degrees: a step this large in a measured curve could be a turn or a jump of 180°
const EPS = 1e-7;              // a root this near the unit circle (in |z|) is on it: the 180° of its turn falls in a width under this
const TOL = 1e-6;              // radians: an angle this near a root's is that root's (and 0 and fs/2 are their own limits)
const MAX_DEGREE = 64;
const DEG = 180 / Math.PI;

const short = d => { const w = ((d + 180) % 360 + 360) % 360 - 180; return w === -180 ? 180 : w; };   // d in (−180, 180]

// ---- the roots ----
// the roots of q0 w^d + ... + qd (real coefficients, qd != 0) as [[re, im], ...], or null when they do not rebuild the polynomial
function rootsOf(q) {
  const roots = solve(q), d = q.length - 1;
  if (!roots || d < 3) return roots;
  // whatever found them, the roots must rebuild the polynomial at 16 angles, to 1e-6 of what it is (or of its coefficients, near a zero)
  const size = q.reduce((sum, v) => sum + Math.abs(v), 0);
  for (let i = 0; i < 16; i++) {
    const th = (i + 0.5) * Math.PI / 16, wr = Math.cos(th), wi = Math.sin(th);
    let pr = q[0], pi = 0, mr = q[0], mi = 0;
    for (let k = 1; k <= d; k++) { const nr = pr * wr - pi * wi + q[k]; pi = pr * wi + pi * wr; pr = nr; }
    for (const [r, im] of roots) { const nr = mr * (wr - r) - mi * (wi - im); mi = mr * (wi - im) + mi * (wr - r); mr = nr; }
    if (Math.hypot(pr - mr, pi - mi) > 1e-6 * Math.hypot(pr, pi) + 1e-9 * size) return null;
  }
  return roots;
}
function solve(q) {
  const d = q.length - 1;
  if (d === 0) return [];
  if (d === 1) return [[-q[1] / q[0], 0]];
  if (d === 2) {
    const [q0, q1, q2] = q, disc = q1 * q1 - 4 * q0 * q2;
    if (disc < 0) { const re = -q1 / (2 * q0), im = Math.sqrt(-disc) / (2 * Math.abs(q0)); return [[re, im], [re, -im]]; }
    const t = -(q1 + (q1 >= 0 ? 1 : -1) * Math.sqrt(disc)) / 2;
    return [[t / q0, 0], [q2 / t, 0]];
  }
  if (d > MAX_DEGREE - 1) return null;
  // The roots at -1 and +1 exactly (the zeros of a bilinear low-pass, a pole of an integrator): taken out by division while the remainder is
  // rounding, so the cluster (1 + z^-1)^N that scipy and MATLAB give for a Butterworth is exact, not N roots a few 1e-5 apart
  const size0 = q.reduce((sum, v) => sum + Math.abs(v), 0), fixed = [];
  let rest = q;
  for (const at of [-1, 1]) {
    for (;;) {
      if (rest.length < 4) break;
      const quotient = [rest[0]];
      for (let k = 1; k < rest.length; k++) quotient.push(rest[k] + at * quotient[k - 1]);
      if (Math.abs(quotient.pop()) > 4 * (d + 1) * 1.1e-16 * size0) break;   // the rounding of the evaluation at +-1, no more
      rest = quotient;
      fixed.push([at, 0]);
    }
  }
  if (fixed.length) { const more = solve(rest); return more && more.concat(fixed); }
  // Aberth-Ehrlich: every root moves by the Newton step corrected for the others
  const zr = new Float64Array(d), zi = new Float64Array(d), radius = Math.max((Math.abs(q[d] / q[0])) ** (1 / d), 1e-3);
  for (let i = 0; i < d; i++) { zr[i] = radius * Math.cos(2 * Math.PI * i / d + 0.4); zi[i] = radius * Math.sin(2 * Math.PI * i / d + 0.4); }
  for (let iteration = 0; iteration < 300; iteration++) {
    let moved = 0;
    for (let i = 0; i < d; i++) {
      let pr = q[0], pi = 0, dr = 0, di = 0;   // Horner: p and p'
      for (let k = 1; k <= d; k++) {
        const nr = dr * zr[i] - di * zi[i] + pr, ni = dr * zi[i] + di * zr[i] + pi;
        dr = nr; di = ni;
        const mr = pr * zr[i] - pi * zi[i] + q[k], mi = pr * zi[i] + pi * zr[i];
        pr = mr; pi = mi;
      }
      const m = dr * dr + di * di;
      if (m === 0) continue;
      const rr = (pr * dr + pi * di) / m, ri = (pi * dr - pr * di) / m;   // p / p'
      let sr = 0, si = 0;
      for (let j = 0; j < d; j++) {
        if (j === i) continue;
        const er = zr[i] - zr[j], ei = zi[i] - zi[j], e = er * er + ei * ei;
        if (e === 0) continue;
        sr += er / e; si -= ei / e;
      }
      const cr = 1 - (rr * sr - ri * si), ci = -(rr * si + ri * sr), c = cr * cr + ci * ci;
      if (c === 0) continue;
      const wr = (rr * cr + ri * ci) / c, wi = (ri * cr - rr * ci) / c;
      zr[i] -= wr; zi[i] -= wi;
      moved = Math.max(moved, Math.hypot(wr, wi) / Math.max(1, Math.hypot(zr[i], zi[i])));
    }
    if (moved < 1e-15) break;
  }
  const roots = Array.from(zr, (r, i) => [r, zi[i]]);
  // The roots of a polynomial that has others near it (a multiple zero, as the Butterworth's at -1) are known to only a fraction of the digits:
  // no estimate of that is made here. referencePhase compares the model with the response computed directly, in double-double, and that decides.
  return roots;
}

// A polynomial of z^-1, c0 + c1 z^-1 + ...: its leading sign, its power of w and its roots (c = zeros of leading and trailing taken out)
function factor(c) {
  let m = 0, end = c.length;
  while (m < end && c[m] === 0) m++;
  while (end > m && c[end - 1] === 0) end--;
  if (m === end) return { none: true };   // all zero: no phase
  const q = c.slice(m, end), roots = rootsOf(q);
  return roots && { lead: q[0] < 0 ? 180 : 0, power: end - 1, roots };   // B = q0 w^-(end-1) Π(w - z)
}

// a linear-phase FIR: 1 symmetric, -1 antisymmetric, 0 neither (every coefficient to 1e-12 of the largest)
function symmetry(c) {
  const n = c.length, scale = Math.max(...c.map(Math.abs));
  if (!(scale > 0)) return 0;
  let sym = true, anti = true;
  for (let k = 0; k < n; k++) {
    if (Math.abs(c[k] - c[n - 1 - k]) > 1e-12 * scale) sym = false;
    if (Math.abs(c[k] + c[n - 1 - k]) > 1e-12 * scale) anti = false;
  }
  return sym ? 1 : anti ? -1 : 0;
}

function linearFir(b, a0, kind) {
  const n = b.length, M = (n - 1) / 2, sign = a0 < 0 ? -1 : 1;
  // A(theta) = sum b_k cos(theta (M - k)) (symmetric) or sin (antisymmetric): the real amplitude. The angle is rotated, not recomputed.
  const amplitude = th => {
    const ct = Math.cos(th), st = Math.sin(th);
    let c = Math.cos(th * M), s = Math.sin(th * M), sum = 0;
    for (let k = 0; k < n; k++) {
      sum += b[k] * (kind > 0 ? c : s);
      const nc = c * ct + s * st; s = s * ct - c * st; c = nc;
    }
    return sign * sum;
  };
  // the sign of A; where it is exactly 0, the one just before it (just after, at 0)
  const negative = th => {
    for (const x of [th, th * (1 - 1e-9), th * (1 + 1e-9), 1e-9]) { const v = amplitude(x); if (v !== 0) return v < 0; }
    return false;
  };
  return th => -th * M * DEG + (kind < 0 ? 90 : 0) + (negative(th) ? 180 : 0);
}

// H(e^{j theta}) of a reference ({ b, a } or a cascade), directly from its coefficients: [re, im, bound], bound the error of that in radians.
// Each polynomial is evaluated by Horner in w = e^{-j theta} (rounded to a double) with the products and sums carried in double-double (error-free
// transformations), so that the cancellation of an ill-conditioned polynomial is not lost: the error is about u|P| + ((n+1) u)^2 sum|c|
const SPLIT = 134217729;   // 2^27 + 1
// a double-double (hi + lo) times a double, left in PX + PY (module variables: no allocation in the loop)
let PX = 0, PY = 0;
const prod = (hi, lo, w) => {
  const p0 = hi * w, t = SPLIT * hi, ah = t - (t - hi), al = hi - ah, u = SPLIT * w, bh = u - (u - w), bl = w - bh, e = ((ah * bh - p0) + ah * bl + al * bh) + al * bl + lo * w;
  PX = p0 + e; PY = e - (PX - p0);
};
const direct = (ref, th) => {
  let bound = 0;
  const wr = Math.cos(th), wi = -Math.sin(th), poly = c => {
    // p = p * w + c_k from the highest power, p = (pr + pr2) + j (pi + pi2) in double-double; written out by scalars: it runs cold, once per reference
    let pr = 0, pr2 = 0, pi = 0, pi2 = 0, size = 0;
    for (let k = c.length - 1; k >= 0; k--) {
      const v = c[k];
      prod(pr, pr2, wr); const a1 = PX, a2 = PY; prod(pi, pi2, wi); const b1 = PX, b2 = PY;
      prod(pr, pr2, wi); const c1 = PX, c2 = PY; prod(pi, pi2, wr); const d1 = PX, d2 = PY;
      // new real = a - b + v, new imaginary = c + d
      let s1 = a1 - b1, q = s1 - a1, s2 = (a1 - (s1 - q)) + (-b1 - q); s2 += a2 - b2;
      let r1 = s1 + v; q = r1 - s1; let r2 = (s1 - (r1 - q)) + (v - q) + s2; pr = r1 + r2; pr2 = r2 - (pr - r1);
      s1 = c1 + d1; q = s1 - c1; s2 = (c1 - (s1 - q)) + (d1 - q) + c2 + d2; pi = s1 + s2; pi2 = s2 - (pi - s1);
      size += Math.abs(v);
    }
    const n = c.length - 1;
    bound += 2.3e-16 + (((n + 1) * 1.1e-16) ** 2) * size / Math.hypot(pr, pi);
    return [pr, pi];
  };
  let re = 1, im = 0;
  for (const { b, a } of ref.sections || [ref]) {
    const [nr, ni] = poly(b), [dr, di] = poly(a), m = dr * dr + di * di;
    [re, im] = [re * (nr * dr + ni * di) / m - im * (ni * dr - nr * di) / m, re * (ni * dr - nr * di) / m + im * (nr * dr + ni * di) / m];
  }
  return [re, im, bound];
};

export function referencePhase(ref, fs) {
  const fail = { at: () => NaN, reliable: false };
  const sections = ref.sections || [ref];
  let phase = null;
  if (!ref.sections && ref.a.length === 1 && ref.a[0] !== 0 && ref.b.length >= 1 && symmetry(ref.b)) phase = linearFir(ref.b, ref.a[0], symmetry(ref.b));
  else {
    // the terms: [sign, factor] for B (+) and A (-) of every section
    const parts = [];
    for (const { b, a } of sections) for (const [sign, c] of [[1, b], [-1, a]]) {
      const f = factor(c);
      if (!f || (f.none && sign < 0)) return fail;   // roots that cannot be trusted, or no denominator
      if (!f.none) parts.push({ sign, ...f });
    }
    let base = 0, power = 0;
    const inside = [], outside = [], circle = [], conjugate = [];
    for (const { sign, lead, power: pw, roots } of parts) {
      base += sign * lead; power += sign * pw;
      for (const [zr, zi] of roots) {
        const r = Math.hypot(zr, zi);
        if (r < 1 - EPS) inside.push([sign, zr, zi]);
        else if (r > 1 + EPS) outside.push([sign, zr, zi, Math.atan2(-zi, -zr) * DEG]);
        else {
          const phi = Math.atan2(zi, zr);
          (phi < -TOL ? conjugate : circle).push([sign, phi]);   // a root at a negative angle never has its jump in [0, fs/2]
        }
      }
    }
    // the part with no jump; the jumps follow
    const smooth = th => {
      const c = Math.cos(th), s = Math.sin(th);
      let sum = base - power * th * DEG;
      for (const [sign, zr, zi] of inside) sum += sign * (th * DEG + Math.atan2(-(zi * c - zr * s), 1 - (zr * c + zi * s)) * DEG);
      for (const [sign, zr, zi, arg] of outside) { const m = zr * zr + zi * zi; sum += sign * (arg + Math.atan2(-(s * zr - c * zi) / m, 1 - (c * zr + s * zi) / m) * DEG); }
      for (const [sign, phi] of circle) sum += sign * ((th + phi) / 2 * DEG - 90);
      for (const [sign, phi] of conjugate) sum += sign * ((th + phi) / 2 * DEG + 90);
      return sum;
    };
    circle.sort((x, y) => x[1] - y[1]);
    // each root on the circle is a jump of 180 degrees, up or down: the first toward 0, then the other way each time
    let total = 0, step = 0;
    const jumps = circle.map(([, phi], i) => {
      const before = smooth(phi) + total;
      step = i === 0 ? (before > 0 ? -180 : 180) : -step;
      total += step;
      return [phi, step];
    });
    phase = th => {
      let sum = smooth(th);
      for (const [phi, step] of jumps) if (phi <= TOL ? true : th > phi + TOL) sum += step;
      return sum;
    };
  }
  // The curve starts within a half turn of 0 at DC (each positive real root outside the circle adds 180, a long list of roots on it adds up),
  // so that a measured curve, which starts at its principal value, and the reference are on one branch. Taken from the model, not from H at
  // DC, which three zeros at z = 1 make rounding noise
  const start = 1e-5, turns = -360 * Math.ceil((phase(start) - 180) / 360), at = f => (f >= 0 && f <= fs / 2 * (1 + 1e-12) ? turns + phase(Math.min(2 * Math.PI * f / fs, Math.PI)) : NaN);
  // The guarantee: where the response can be computed directly (the rounding of that, over its size, is far under a degree), the phase must be
  // its angle mod 360. A model that says otherwise (a root divided out that the polynomial does not have, a root badly placed) is not trusted.
  const stride = Math.max(...sections.map(sec => Math.max(sec.b.length, sec.a.length))) > 17 ? 2 : 1;   // a long polynomial: half the angles, it costs more
  const probes = [];
  for (let i = 0; i < 160; i += stride) {
    const th = i < 120 ? Math.PI * 1e-4 * (1e4) ** (i / 119) : Math.PI * (i - 119) / 41, [hr, hi, rounding] = direct(ref, th);
    probes.push([th, hr, hi, rounding, Math.hypot(hr, hi)]);
  }
  // The floor is relative to the response's peak, not absolute: a scaled b must not switch the check off. Under -140 dB from the peak the
  // page draws nothing (its curves are cut at -90 dB), and there the typed doubles' rounding, not the filter, sets the angle
  const floor = 1e-7 * Math.max(...probes.map(q => q[4]));
  for (const [th, hr, hi, rounding, mag] of probes) {
    // direct() sees e^{-j theta} rounded to a double (an angle off by 1.6e-16): over a steep phase, or beside a zero on the circle, that is a
    // different value, so such angles are not judged
    const h = 1e-6, steep = Math.abs(phase(Math.min(th + h, Math.PI)) - phase(Math.max(th - h, 0)));
    if (!(rounding < 0.5) || steep > 1 || th > Math.PI - 1e-5 || !(mag >= floor) || mag === 0) continue;
    if (Math.abs(short(at(th * fs / (2 * Math.PI)) - Math.atan2(hi, hr) * DEG)) > rounding * DEG + 1) return fail;
  }
  return { reliable: true, at };
}

export function unwrapSteps(deg, valid, trend, anchor) {
  const out = new Array(deg.length).fill(NaN);
  let reliable = true, prev = null, at = 0, u = 0, dir = 0, step = 0, jumpBefore = false;
  for (let i = 0; i < deg.length; i++) {
    if ((valid && !valid[i]) || !Number.isFinite(deg[i])) continue;
    if (prev === null) {   // the curve begins at its own principal value; but if the lowest bins are under the cut, at the reference's turn there
      u = deg[i];
      const r = anchor && i > 0 ? anchor(i) : NaN;
      if (Number.isFinite(r)) u += 360 * Math.round((r - u) / 360);
    }
    else {
      const raw = short(deg[i] - prev), n = i - at, expected = trend ? trend(at, i) : NaN;
      if (Number.isFinite(expected) && (n > 1 || Math.abs(raw) >= JUMP)) {
        // a step that could be a turn, a jump or a stretch left out: the way round that is nearest to what the reference does over the same step
        u += raw + 360 * Math.round((expected - raw) / 360); step = raw; jumpBefore = false;
      } else if (trend) { u += raw; step = raw; }
      else {
        if (n > 1 && Math.abs(step) * n >= JUMP) reliable = false;   // across the cut: the turns of the stretch left out are not known
        if (Math.abs(raw) >= 150) {
          if (jumpBefore && n === 1) reliable = false;   // a jump after a jump: a delay too long for the record, not a zero
          const goes = Math.sign(raw), other = raw - 360 * goes;
          const want = dir === 0 ? (Math.abs(u + raw) <= Math.abs(u + other) ? goes : -goes) : -dir;
          u += want === goes ? raw : other; dir = want; jumpBefore = true;
        } else {
          if (Math.abs(raw) >= JUMP) reliable = false;   // a turn or a jump: only the curve's own slope could say, and that is a guess
          u += raw; step = raw; jumpBefore = false;
        }
      }
    }
    prev = deg[i]; at = i; out[i] = u;
  }
  return { deg: out, reliable };
}

export function interpolate(xs, ys, x) {
  const n = xs.length;
  if (!n || !(x >= xs[0]) || !(x <= xs[n - 1])) return NaN;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
  const a = ys[lo], b = ys[hi];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  return xs[hi] === xs[lo] ? a : a + (b - a) * (x - xs[lo]) / (xs[hi] - xs[lo]);
}

// the curve at x, bridging a gap of NaN (what the cut left out) in a straight line from its last point before to its first after
function bridged(xs, ys, x) {
  const at = interpolate(xs, ys, x);
  if (Number.isFinite(at)) return at;
  let lo = -1, hi = -1;
  for (let i = 0; i < xs.length; i++) {
    if (!Number.isFinite(ys[i])) continue;
    if (xs[i] <= x) lo = i;
    else { hi = i; break; }
  }
  if (lo >= 0 && hi >= 0) return ys[lo] + (ys[hi] - ys[lo]) * (x - xs[lo]) / (xs[hi] - xs[lo]);
  return lo >= 0 ? ys[lo] : hi >= 0 ? ys[hi] : NaN;
}

export const onBranch = (v, at) => (Number.isFinite(v) && Number.isFinite(at) ? v + 360 * Math.round((at - v) / 360) : v);

export function branchNear(deg, f, refF, refDeg) {
  return Array.from(deg, (v, i) => (Number.isFinite(v) ? onBranch(v, bridged(refF, refDeg, f[i])) : NaN));
}

export function axisFor(values) {
  let lo = Infinity, hi = -Infinity;
  for (const v of values) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (lo > hi) return { min: -180, max: 180, ticks: [-180, -90, 0, 90, 180] };
  let step = 90;
  const slack = 0.5;   // degrees: a curve that ends a rounding error past a mark does not get a band for it
  const bands = () => Math.ceil((hi - slack) / step) - Math.floor((lo + slack) / step);
  while (bands() > 6) step *= 2;   // 90, 180, 360, 720...: at most 7 marks
  let min = Math.floor((lo + slack) / step) * step, max = Math.ceil((hi - slack) / step) * step;
  if (max === min) { min -= step; max += step; }
  const ticks = [];
  for (let v = min; v <= max + 1e-9; v += step) ticks.push(v);
  return { min, max, ticks };
}

export function breaks(xs, ys, limit) {
  const outX = [], outY = [];
  xs.forEach((x, i) => {
    if (i && Number.isFinite(ys[i]) && Number.isFinite(ys[i - 1]) && Math.abs(ys[i] - ys[i - 1]) > limit) { outX.push(x); outY.push(NaN); }
    outX.push(x); outY.push(ys[i]);
  });
  return [outX, outY];
}
