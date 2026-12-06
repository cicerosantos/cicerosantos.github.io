// The plant interface, the sample-by-sample loop and a generic linear plant.
//
// A plant is { reset({ seed }), output(), advance(u, Ts) }, made from a configuration:
//   reset    back to the initial state; seed starts the plant's noise generator
//   output   y at the present sample (what the ADC reads, noise included), a number or whatever the
//            controller takes
//   advance  integrates one sample period Ts with u held (a ZOH); may return the input it applied,
//            after its own saturation and dead zone, otherwise the applied input is u
//   clean    optional: y without the noise, what the plant really did (default: output())
//   settleTime  optional: seconds its own transient takes to fade, the default wait of an open-loop
//            measurement (measure.js)
// simulate calls controller(ref_k, y_k) → u_k at every sample k. The input reaching the plant in
// period k is u_k with no computation delay, u_{k−1} with one (u_{−1} = 0): the controller's answer
// to a sample is applied one period later. Returns the records, all of length n: t, ref, y, u (the
// controller's output), ua (what the plant applied, after the delay and its saturation).
//
// linearPlant builds a plant from a ZPK, a polynomial pair or a state-space model, strictly proper.
// "exact" advances with the ZOH equivalent (Φ, Γ), "rk4" with steps of Ts/steps (rk4.js), the way
// the nonlinear plants do; noise is the standard deviation of the Gaussian noise added to y.
import { toStateSpace, zohExact } from "./ss.js";
import { rk4Period, checkSteps } from "./rk4.js";
import { roots } from "./poly.js";
import { rng } from "./rng.js";

// The longest time constant of the decaying modes of A, 1/|Re λ| over the eigenvalues of the left half
// plane (the characteristic polynomial's roots, by the trace recursion): 0 with none.
function slowestTau(A) {
  const n = A.length;
  let M = A.map((r, i) => r.map((_, j) => (i === j ? 1 : 0))), c = [1];
  for (let k = 1; k <= n; k++) {
    if (k > 1) M = A.map((row, i) => M[0].map((_, j) => row.reduce((s, a, l) => s + a * M[l][j], 0) + (i === j ? c[k - 1] : 0)));
    c.push(-A.reduce((s, row, i) => s + row.reduce((t, a, l) => t + a * M[l][i], 0), 0) / k);
  }
  const decay = roots(c).filter(r => r.re < -1e-9).map(r => -1 / r.re);
  return decay.length ? Math.max(...decay) : 0;
}

export function linearPlant({ model, integrator = "exact", steps = 10, noise = 0, min = -Infinity, max = Infinity }) {
  const { A, B, C, D } = model.A ? model : toStateSpace(model);
  if (D !== 0) throw new Error("linearPlant: a direct term would make y depend on the u not yet computed");
  if (integrator === "rk4") checkSteps(steps);
  const n = A.length, f = (x, u) => A.map((row, i) => row.reduce((s, a, j) => s + a * x[j], 0) + B[i] * u);
  let x, noiseSource, cached = null;
  const clean = () => C.reduce((s, c, i) => s + c * x[i], 0);
  return {
    settleTime: 10 * slowestTau(A), clean,
    reset({ seed = 1 } = {}) { x = new Array(n).fill(0); noiseSource = rng(seed); },
    output() { return clean() + (noise ? noiseSource.gauss(noise) : 0); },
    advance(u, Ts) {
      u = Math.min(max, Math.max(min, u));
      if (integrator === "rk4") x = rk4Period(f, x, u, Ts, steps);
      else {
        if (!cached || cached.Ts !== Ts) cached = { Ts, ...zohExact({ A, B, C, D }, Ts) };
        const { Phi, Gamma } = cached;
        x = Phi.map((row, i) => row.reduce((s, a, j) => s + a * x[j], 0) + Gamma[i] * u);
      }
      return u;
    },
  };
}

// The zero of the shape of u: 0 for a number, the same shape with every number 0 for a table.
const zeroLike = u => (typeof u === "number" ? 0 : Array.isArray(u) ? u.map(zeroLike)
  : u !== null && typeof u === "object" ? Object.fromEntries(Object.entries(u).map(([k, v]) => [k, zeroLike(v)])) : u);

// ref: a number, an array or a function of the sample index. delay: 0 or 1 sample.
export function simulate({ plant, controller, ref, Ts, n, delay = 0, seed = 1 }) {
  if (delay !== 0 && delay !== 1) throw new Error("simulate: the computation delay is 0 or 1 sample");
  const refAt = typeof ref === "function" ? ref : Array.isArray(ref) ? k => ref[Math.min(k, ref.length - 1)] : () => ref;
  const out = { t: [], ref: [], y: [], yc: [], u: [], ua: [] };
  plant.reset({ seed });
  let pending = 0;
  for (let k = 0; k < n; k++) {
    const r = refAt(k), y = plant.output(), yc = plant.clean ? plant.clean() : y;
    const u = controller(r, y);
    if (typeof u === "number" ? !Number.isFinite(u) : u === null || typeof u !== "object") throw Object.assign(new Error(`simulate: the controller returned ${u} at sample ${k}`), { sample: k });
    if (k === 0) pending = zeroLike(u);
    const applied = delay ? pending : u;
    pending = u;
    const ua = plant.advance(applied, Ts);
    out.t.push(k * Ts); out.ref.push(r); out.y.push(y); out.yc.push(yc); out.u.push(u); out.ua.push(ua === undefined ? applied : ua);
  }
  return out;
}

// The controller that runs a difference equation { b, a } (discretize.js) on e = ref − y.
export function differenceController({ b, a }) {
  const e = new Array(b.length).fill(0), u = new Array(a.length).fill(0);
  return (ref, y) => {
    e.unshift(ref - y); e.pop();
    let v = 0;
    for (let i = 0; i < b.length; i++) v += b[i] * e[i];
    for (let i = 1; i < a.length; i++) v -= a[i] * u[i - 1];
    u.unshift(v); u.pop();
    return v;
  };
}
