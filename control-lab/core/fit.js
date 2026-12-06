// Model fitting (F3): the parameters of a transfer function of a given structure, adjusted to measured
// frequency-response points by nonlinear least squares (Levenberg–Marquardt, Marquardt's diagonal scaling)
// on the complex error in logarithmic scale.
//
// The model, in the form a Bode plot reads (every corner in Hz, gain k at the corner-free normalization):
//     H(s) = k · ∏(1 + s/wz) · ∏(1 + s/(Q·w0) + s²/w0²)_zero pairs
//            / ( s^m · ∏(1 + s/wp) · ∏(1 + s/(Q·w0) + s²/w0²)_pole pairs ) · e^{−s·delay}
// with w = 2π·f. The structure is the guess's: which corners exist, how many integrators (m), whether there is a
// pure delay. A corner given as a positive frequency is in the left half plane, a negative one is the same corner
// mirrored (a right-half-plane zero or an unstable pole: the factor is 1 + s/w with w < 0). A pair needs q > 0.
//   guess  { k, integrators = 0, poles: [Hz], zeros: [Hz], pairs: [{ f0, q }], zeroPairs: [{ f0, q }], delay }
//          k carries its sign (it is fixed) and is the gain of the form above (the DC gain when m = 0);
//          delay in seconds is fitted when the guess has it (0 is a valid guess), and left out of the model otherwise.
//   points [{ f, db, phase }]  f in Hz, db the magnitude in dB, phase in degrees (wrapped or not; a point without a
//          finite phase constrains the magnitude only); weights optionally one per point (normalized to mean 1: only their ratios count).
//
// The residual of a point is ln(measured / model) as a complex number: its real part is the magnitude error in
// nepers (dB·ln10/20) and its imaginary part the phase error in radians, wrapped to (−π, π]. A 1 % error in
// magnitude and a 0.57° error in phase weigh the same. The parameters are searched in logarithms (k, corners,
// Q), so they stay positive and the steps are relative; the delay is searched linearly, in units of 1/(2π·fmax),
// clipped at 0. Each corner is limited to 1000× outside the data's range of frequencies, Q to [0.05, 500], the
// delay to 1/fmin: a parameter that ends on its limit is reported (atBound), and the fit is not ok.
//
// fitModel returns:
//   params    the fitted values, in the shape of the guess (delay in seconds)
//   stdErr    the standard error of each, from σ²·(JᵀJ)⁻¹ with σ² the residual variance: relative for the
//             logarithmic parameters (0.01 is 1 %), absolute (seconds) for the delay; null if JᵀJ is singular
//   zpk       the ZPK in s of the rational part (zpk.js's monic form; the delay is not in it), the one the lab places
//   residual  per point: { f, db, deg }, measured − model, the phase difference wrapped
//   rms       root mean square of the residual (nepers and radians together): 0.01 is about 0.09 dB and 0.6°
//   iterations, cost (½Σr²), reason ("tolerance" | "max-iterations" | "stalled" | "at-limit")
//   converged the search ended on a tolerance (step, gradient or cost), not on the iteration cap, a stall or "at-limit" (a minimum
//             held on the edge of the search box by the gradient, a parameter other than a delay of 0: the data want it outside)
//   poorlyDetermined  the parameters the data do not fix: relative stdErr above 0.25 (the lab's choice, not a statistical
//             constant: a corner known to ±25 % is a guess); the delay by the phase its stdErr makes at the highest frequency
//             measured, 2π·fmax·stdErr above 0.25 rad (also the lab's choice); all of them, or the one with a diagonal of
//             (JᵀJ)⁻¹ not positive, when JᵀJ is numerically singular (stdErr NaN). An ESR zero far above the data ends up here.
//             For this judgement σ² is max(estimated, floor²), the floor 0.1 dB and 0.66° (the lab's nominal measurement noise, a lab
//             choice): with noiseless data σ ≈ 0 and a pole-zero pair that cancels above the measured range would look determined.
//             The stdErr returned stays the estimated one. Near the thresholds the verdict changes with the noise: a fast corner at
//             20 kHz against a 5 µs delay, data from 10 Hz to 5 kHz, 0.1 dB and 0.66°, is not ok in about 3 % of seeds with 60 points
//             (134 of 4000) and 5 % with 50 points (213 of 4000, measured by the independent review).
//             Show stdErr next to ok.
//   ok        converged, rms ≤ rmsTol (default 0.05: 0.43 dB or 2.9°), no parameter on its limit (a delay of 0 is not one: the data
//             show none, and it stays in params as 0; a parameter held on a limit by the gradient (KKT) counts as converged), and poorlyDetermined empty: the fit to trust
// guessFromZpk turns the ZPK the student placed into a guess; modelResponse evaluates a parameter set.
import { cx } from "../../power-labs/complex.js";
import { zpk as makeZpk } from "./zpk.js";

const TWO_PI = 2 * Math.PI;
const LN10_20 = Math.LN10 / 20;
const POOR = 0.25, POOR_DELAY = 0.25;       // relative stdErr (corners) and rad of phase at fmax (delay) above which a parameter is poorly determined
const SIGMA_FLOOR = 0.1 * LN10_20;          // 0.1 dB, which is 0.66° in phase: the lab's nominal measurement noise, in nepers and radians
const wrap = a => a - TWO_PI * Math.round(a / TWO_PI);

// ---- the model ----

// ln H(jω) of a parameter set, as { re, im } (the imaginary part is the unwrapped phase in radians).
function lnH({ k, integrators = 0, poles = [], zeros = [], pairs = [], zeroPairs = [], delay = 0 }, f) {
  const w = TWO_PI * f;
  let re = Math.log(Math.abs(k)), im = k < 0 ? Math.PI : 0;
  const corner = (c, sign) => { const x = w / (TWO_PI * c); re += sign * 0.5 * Math.log(1 + x * x); im += sign * Math.atan(x); };
  const pair = ({ f0, q }, sign) => {
    const w0 = TWO_PI * f0, a = 1 - (w / w0) ** 2, b = w / (q * w0);
    re += sign * 0.5 * Math.log(a * a + b * b); im += sign * Math.atan2(b, a);
  };
  zeros.forEach(c => corner(c, 1)); zeroPairs.forEach(p => pair(p, 1));
  poles.forEach(c => corner(c, -1)); pairs.forEach(p => pair(p, -1));
  re -= integrators * Math.log(w); im -= integrators * Math.PI / 2;
  im -= w * delay;
  return { re, im };
}

// Magnitude in dB and the unwrapped phase in degrees of a parameter set at f Hz.
export function modelResponse(params, f) {
  const v = lnH(params, f);
  return { db: v.re / LN10_20, phase: v.im * 180 / Math.PI };
}

// The ZPK in s of the rational part of a parameter set: roots from the corners, the monic gain
// k·∏(1/wz)·∏wp·∏w0p²/∏w0z² that turns each factor 1 + s/w into (s + w)/w.
export function paramsToZpk({ k, integrators = 0, poles = [], zeros = [], pairs = [], zeroPairs = [] }) {
  const roots = ({ f0, q }) => {
    const w0 = TWO_PI * f0, re = -w0 / (2 * q), d = 1 - 1 / (4 * q * q);
    return d >= 0 ? [cx(re, w0 * Math.sqrt(d)), cx(re, -w0 * Math.sqrt(d))]
      : [cx(re + w0 * Math.sqrt(-d)), cx(re - w0 * Math.sqrt(-d))];
  };
  let gain = k;
  const z = [], p = [];
  for (const c of zeros) { z.push(cx(-TWO_PI * c)); gain /= TWO_PI * c; }
  for (const c of poles) { p.push(cx(-TWO_PI * c)); gain *= TWO_PI * c; }
  for (const pr of zeroPairs) { z.push(...roots(pr)); gain /= (TWO_PI * pr.f0) ** 2; }
  for (const pr of pairs) { p.push(...roots(pr)); gain *= (TWO_PI * pr.f0) ** 2; }
  for (let i = 0; i < integrators; i++) p.push(cx(0));
  return makeZpk(z, p, gain);
}

// The guess of a ZPK in s: roots at the origin are integrators (zeros at the origin are not supported), real
// roots are corners, complex ones in the upper half plane give a pair each (f0 = |root|/2π, q = |root|/(−2·Re)).
// A complex pair in the right half plane is not supported (its q would be negative): fit it as two real corners.
export function guessFromZpk(h, { delay } = {}) {
  const scale = Math.max(1e-300, ...h.z.concat(h.p).map(r => Math.hypot(r.re, r.im)));
  const origin = r => Math.hypot(r.re, r.im) < 1e-9 * scale;
  if (h.z.some(origin)) throw new Error("guessFromZpk: a zero at the origin is not in the model's structure");
  const g = { integrators: h.p.filter(origin).length, poles: [], zeros: [], pairs: [], zeroPairs: [] };
  // k_monic = k · ∏(1/wz) · ∏wp · ∏w0p² / ∏w0z² (a factor 1 + s/w is (s + w)/w, w = −root), so k comes back by the inverse
  let k = h.k;
  const sort = (list, reals, pairs, sign) => {
    for (const r of list) {
      if (origin(r)) continue;
      if (Math.abs(r.im) < 1e-9 * Math.hypot(r.re, r.im)) { reals.push(-r.re / TWO_PI); k *= sign > 0 ? -r.re : 1 / -r.re; }
      else if (r.im > 0) {
        if (r.re > 0) throw new Error("guessFromZpk: a complex pair in the right half plane is not supported");
        const w0 = Math.hypot(r.re, r.im);
        pairs.push({ f0: w0 / TWO_PI, q: w0 / (-2 * r.re) });
        k *= sign > 0 ? w0 * w0 : 1 / (w0 * w0);
      }
    }
  };
  sort(h.z, g.zeros, g.zeroPairs, 1);
  sort(h.p, g.poles, g.pairs, -1);
  g.k = k;
  if (delay !== undefined) g.delay = delay;
  return g;
}

// ---- the search ----

// Packs the guess into a vector of free parameters and the tools to unpack it. The vector holds logarithms (k, corners,
// Q) and the delay in scaled units; signs stay with the structure.
function layout(guess, fmin, fmax) {
  const names = [], x0 = [], lo = [], hi = [];
  const fLo = Math.log(fmin / 1000), fHi = Math.log(fmax * 1000);
  const dScale = 1 / (TWO_PI * fmax), dMax = 1 / fmin;
  const slot = (name, v, a, b) => { names.push(name); x0.push(v); lo.push(a); hi.push(b); };
  if (!(guess.k !== 0 && Number.isFinite(guess.k))) throw new Error("fitModel: the guess needs a nonzero gain k");
  slot("k", Math.log(Math.abs(guess.k)), -Infinity, Infinity);
  const need = (v, what) => { if (!(v !== 0 && Number.isFinite(v))) throw new Error(`fitModel: the guess's ${what} must be a nonzero frequency`); };
  (guess.poles ?? []).forEach((c, i) => { need(c, `pole ${i}`); slot(`poles.${i}`, Math.log(Math.abs(c)), fLo, fHi); });
  (guess.zeros ?? []).forEach((c, i) => { need(c, `zero ${i}`); slot(`zeros.${i}`, Math.log(Math.abs(c)), fLo, fHi); });
  for (const key of ["pairs", "zeroPairs"]) {
    (guess[key] ?? []).forEach((p, i) => {
      if (!(p.f0 > 0 && p.q > 0)) throw new Error(`fitModel: ${key}[${i}] needs f0 > 0 and q > 0`);
      slot(`${key}.${i}.f0`, Math.log(p.f0), fLo, fHi); slot(`${key}.${i}.q`, Math.log(p.q), Math.log(0.05), Math.log(500));
    });
  }
  if (guess.delay !== undefined) slot("delay", Math.max(0, guess.delay) / dScale, 0, dMax / dScale);
  const unpack = x => {
    const get = name => x[names.indexOf(name)];
    const out = { k: Math.sign(guess.k) * Math.exp(get("k")), integrators: guess.integrators ?? 0 };
    for (const key of ["poles", "zeros"]) out[key] = (guess[key] ?? []).map((c, i) => Math.sign(c) * Math.exp(get(`${key}.${i}`)));
    for (const key of ["pairs", "zeroPairs"]) out[key] = (guess[key] ?? []).map((_, i) => ({ f0: Math.exp(get(`${key}.${i}.f0`)), q: Math.exp(get(`${key}.${i}.q`)) }));
    if (guess.delay !== undefined) out.delay = get("delay") * dScale;
    return out;
  };
  // relative standard errors for the logs, seconds for the delay: the same shape as the parameters
  const shape = (se) => {
    const get = name => se[names.indexOf(name)];
    const out = { k: get("k") };
    for (const key of ["poles", "zeros"]) out[key] = (guess[key] ?? []).map((_, i) => get(`${key}.${i}`));
    for (const key of ["pairs", "zeroPairs"]) out[key] = (guess[key] ?? []).map((_, i) => ({ f0: get(`${key}.${i}.f0`), q: get(`${key}.${i}.q`) }));
    if (guess.delay !== undefined) out.delay = get("delay") * dScale;
    return out;
  };
  return { names, x0, lo, hi, unpack, shape };
}

// Solves A·x = b by Gaussian elimination with partial pivoting (A is copied); null if singular.
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => r.concat(b[i]));
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (!(Math.abs(M[p][c]) > 1e-300)) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const q = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= q * M[c][k];
    }
  }
  const x = Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let v = M[r][n];
    for (let k = r + 1; k < n; k++) v -= M[r][k] * x[k];
    x[r] = v / M[r][r];
  }
  return x.every(Number.isFinite) ? x : null;
}

// The inverse of a symmetric positive matrix, column by column; null if singular.
function invert(A) {
  const n = A.length, cols = [];
  for (let j = 0; j < n; j++) {
    const c = solve(A, Array.from({ length: n }, (_, i) => (i === j ? 1 : 0)));
    if (!c) return null;
    cols.push(c);
  }
  return cols;
}

export function fitModel({ points, guess, weights, rmsTol = 0.05, maxIter = 200 }) {
  if (!Array.isArray(points) || points.length < 2) throw new Error("fitModel: at least two points");
  if (!Number.isInteger(guess?.integrators ?? 0) || (guess.integrators ?? 0) < 0) throw new Error("fitModel: integrators must be a whole number ≥ 0");
  if (!points.every(p => Number.isFinite(p.db))) throw new Error("fitModel: every point needs a finite db");
  if (points.some(p => p.phase !== undefined && p.phase !== null && Number.isNaN(p.phase))) throw new Error("fitModel: a phase is NaN (leave it out to fit the magnitude only)");
  if (weights && !(weights.length === points.length && weights.every(w => Number.isFinite(w) && w >= 0))) throw new Error("fitModel: weights need one finite value ≥ 0 per point");
  const freqs = points.map(p => p.f);
  if (!freqs.every(f => f > 0 && Number.isFinite(f))) throw new Error("fitModel: every frequency must be positive");
  const fmin = Math.min(...freqs), fmax = Math.max(...freqs);
  const L = layout(guess, fmin, fmax), n = L.x0.length;
  // the weights are normalized to mean 1: only their ratios matter, and the σ floor of the judgement is then in the same units for any scale
  const wMean = weights ? weights.reduce((a, b) => a + b, 0) / weights.length : 1;
  if (!(wMean > 0)) throw new Error("fitModel: the weights are all 0");
  const wt = points.map((_, i) => Math.sqrt(weights ? weights[i] / wMean : 1));
  const hasPhase = points.map(p => Number.isFinite(p.phase));
  const m = points.length + hasPhase.filter(Boolean).length;
  if (m < n) throw new Error(`fitModel: ${n} parameters and only ${m} data`);
  const clamp = x => x.map((v, i) => Math.min(L.hi[i], Math.max(L.lo[i], v)));

  // the residual vector: all the magnitude errors, then the phase errors of the points that have one
  const resid = x => {
    const q = L.unpack(x), mag = [], ph = [];
    points.forEach((p, i) => {
      const v = lnH(q, p.f);
      mag.push(wt[i] * (p.db * LN10_20 - v.re));
      if (hasPhase[i]) ph.push(wt[i] * wrap(p.phase * Math.PI / 180 - v.im));
    });
    return mag.concat(ph);
  };
  const half = r => 0.5 * r.reduce((s, v) => s + v * v, 0);
  const jac = x => {
    const cols = x.map((v, j) => {
      const h = 1e-6 * Math.max(1, Math.abs(v)), a = x.slice(), b = x.slice();
      a[j] = v + h; b[j] = v - h;
      const ra = resid(a), rb = resid(b);
      return ra.map((q, i) => (q - rb[i]) / (2 * h));
    });
    return cols;      // cols[j][i] = ∂r_i/∂x_j
  };

  let x = clamp(L.x0), r = resid(x), cost = half(r), lambda = 1e-3, iter = 0, reason = "max-iterations", converged = false;
  let J = jac(x);
  for (; iter < maxIter; iter++) {
    const g = J.map(col => col.reduce((s, v, i) => s + v * r[i], 0));
    // a parameter on its limit with the gradient pointing out of the box (the KKT condition) is held there: the step and the
    // tests of convergence look at the free ones only
    const free = x.map((v, i) => !((v - L.lo[i] <= 0 && g[i] > 0) || (L.hi[i] - v <= 0 && g[i] < 0))).map((f, i) => (f ? i : -1)).filter(i => i >= 0);
    const gf = free.map(i => g[i]);
    if ((gf.length ? Math.max(...gf.map(Math.abs)) : 0) <= 1e-13 * (1 + cost) || cost < 1e-26 * m) { converged = true; reason = "tolerance"; break; }
    const H = J.map(a => J.map(b => a.reduce((s, v, i) => s + v * b[i], 0)));
    const stepFor = lam => {
      const sub = solve(free.map(i => free.map(j => (i === j ? H[i][j] + lam * Math.max(H[i][j], 1e-12) : H[i][j]))), gf.map(v => -v));
      if (!sub) return null;
      const full = Array(n).fill(0);
      free.forEach((i, k) => { full[i] = sub[k]; });
      return full;
    };
    // the Gauss–Newton step has nothing left to do: a relative step under 1e-10 is where the numerical Jacobian's noise begins
    const gn = stepFor(1e-12);
    if (gn && Math.max(...gn.map((v, i) => Math.abs(v) / (1 + Math.abs(x[i])))) < 1e-10) { converged = true; reason = "tolerance"; break; }
    let accepted = false;
    while (lambda < 1e12) {
      const step = stepFor(lambda);
      if (step) {
        const nx = clamp(x.map((v, i) => v + step[i])), nr = resid(nx), nc = half(nr);
        if (nc < cost) {
          const small = Math.max(...nx.map((v, i) => Math.abs(v - x[i]) / (1 + Math.abs(v)))) < 1e-11;
          const flat = cost - nc <= 1e-14 * cost;
          x = nx; r = nr; lambda = Math.max(lambda / 3, 1e-14); cost = nc; accepted = true;
          if (small || flat) { converged = true; reason = "tolerance"; }
          break;
        }
      }
      lambda *= 4;
    }
    if (!accepted) {
      // no step lowers the cost: if the Gauss–Newton step promised less than 1e-9 of it, this is the minimum, to rounding
      const promised = gn ? -0.5 * gn.reduce((sum, v, i) => sum + v * g[i], 0) : Infinity;
      if (promised <= 1e-9 * cost) { converged = true; reason = "tolerance"; } else reason = "stalled";
      break;
    }
    if (converged) { iter++; break; }
    J = jac(x);
  }
  // a stall at a cost already at the rounding floor is a solution
  if (reason === "stalled" && cost < 1e-24 * m) { converged = true; reason = "tolerance"; }

  const params = L.unpack(x);
  // a delay of 0 is its natural value, not a limit of the search: only its upper limit counts
  const atBound = L.names.filter((nm, i) => (nm !== "delay" && Number.isFinite(L.lo[i]) && x[i] - L.lo[i] < 1e-9 * (1 + Math.abs(x[i]))) || (Number.isFinite(L.hi[i]) && L.hi[i] - x[i] < 1e-9 * (1 + Math.abs(x[i]))));
  // a minimum on the edge of the search box is not a solution: the data want a parameter outside what the lab lets it be
  if (atBound.length) { converged = false; reason = "at-limit"; }
  // standard errors at the solution
  J = jac(x);
  const H = J.map(a => J.map(b => a.reduce((s, v, i) => s + v * b[i], 0)));
  const inv = m > n ? invert(H) : null, s2 = 2 * cost / Math.max(1, m - n);
  // a diagonal of (JᵀJ)⁻¹ that is not positive and finite is a numerically singular matrix: no standard error (NaN, poorly determined)
  const seRaw = inv ? inv.map((row, i) => (row[i] > 0 && Number.isFinite(row[i]) ? Math.sqrt(s2 * row[i]) : NaN)) : null;
  const stdErr = seRaw ? L.shape(seRaw) : null;
  // poorly determined: relative standard error above POOR (0.25, the lab's choice: a corner known to ±25 % is a guess), or no
  // standard error (JᵀJ singular). The delay is judged by its absolute standard error as the phase it makes at the highest
  // frequency, 2π·fmax·stdErr (its scaled unit): above POOR_DELAY rad (0.25, also the lab's choice) it is poorly determined.
  // The judgement uses σ² = max(estimated, SIGMA_FLOOR²): with noiseless data σ ≈ 0 and a pole-zero pair that cancels above the
  // measured range would look determined. The stdErr returned stays the estimated one.
  const sJudge = Math.sqrt(Math.max(s2, SIGMA_FLOOR ** 2));
  const judge = inv ? inv.map((row, i) => (row[i] > 0 && Number.isFinite(row[i]) ? sJudge * Math.sqrt(row[i]) : NaN)) : null;
  const poorlyDetermined = L.names.filter((nm, i) => !judge || !(judge[i] <= (nm === "delay" ? POOR_DELAY : POOR)));
  const residual = points.map((p, i) => {
    const v = lnH(params, p.f);
    return { f: p.f, db: p.db - v.re / LN10_20, deg: hasPhase[i] ? wrap(p.phase * Math.PI / 180 - v.im) * 180 / Math.PI : null };
  });
  const raw = points.map((p, i) => { const v = lnH(params, p.f); return [p.db * LN10_20 - v.re, hasPhase[i] ? wrap(p.phase * Math.PI / 180 - v.im) : null]; }).flat().filter(v => v !== null);
  const rms = Math.sqrt(raw.reduce((s, v) => s + v * v, 0) / raw.length);
  const ok = converged && rms <= rmsTol && atBound.length === 0 && poorlyDetermined.length === 0;
  return { params, stdErr, zpk: paramsToZpk(params), residual, rms, iterations: iter, cost, reason, converged, atBound, poorlyDetermined, ok };
}
