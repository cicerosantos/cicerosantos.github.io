// Discretization of a controller given as ZPK in s: forward and backward Euler, Tustin, Tustin with
// the frequency pre-warped, and pole-zero matching. Each returns { zpk, b, a }: the ZPK in z, and
// the difference equation  u[k] = Σ b[i]·e[k−i] − Σ a[i]·u[k−i]  (i ≥ 1 in the second sum, a[0] = 1)
// that the firmware runs.
//
// The first four substitute s = α(z − 1)/(βz + γ): forward (α = 1/T, β = 0, γ = 1), backward
// (1/T, 1, 0), Tustin (2/T, 1, 1), pre-warped (ω0/tan(ω0T/2), 1, 1; the Tustin map is exact at ω0).
// A factor (s − r) becomes (α − rβ)·(z − (α + rγ)/(α − rβ))/(βz + γ), so each root maps to a root and
// the excess of poles over zeros leaves that many zeros at z = −γ/β (0 backward, −1 Tustin) or at
// infinity (forward, which is a delay and adds none). A root at s = α/β has no image: it throws.
//
// Matching maps every root to e^{rT}, puts the zeros that were at infinity at z = −1 and sets the
// gain so the DC values agree. With a root at the origin the DC value is 0 or infinite, so what is
// matched is the limit of C(s)/s^m with the one of C(z)/((z − 1)/T)^m, m being the zeros at the
// origin minus the poles there (the normalization s ↔ (z − 1)/T: an integrator K/s is matched to
// K·T/(z − 1) at low frequency, and with the zero taken to −1 the result is K·T·(z + 1)/(2(z − 1))).
// The roots at the origin themselves map to z = 1.
//
// A controller with one zero more than poles (an ideal PD, s + a) is accepted by backward and Tustin
// only: they leave one pole at z = 0 or −1, and the result is causal. Forward Euler, pre-warped Tustin
// and matching refuse it. Tustin's pole at −1 rings at fs/2: prefer backward there. Whatever the
// method, a controller with a pole of Re z < 0 and |z| > 0.99 gets a warning in the result (warnings,
// a list of strings, empty if none; see ringingWarnings): the output oscillates between fs/4 and fs/2 with little
// damping, and neither the margins nor the closed-loop radius (which can still be below 1) show it.
import { cx, cmul, cdiv, cscale } from "../../power-labs/complex.js";
import { evalZpk, toTf } from "./zpk.js";

export const METHODS = ["forward", "backward", "tustin", "prewarp", "matched"];

function bilinear(h, alpha, beta, gamma, improper = false) {
  const d = h.p.length - h.z.length;
  if (d < (improper ? -1 : 0)) throw new Error(`discretize: the controller has ${-d} zero(s) more than poles, which this method cannot take${improper ? " (one at most)" : " (backward and Tustin take one)"}`);
  const image = r => {
    const den = cx(alpha - r.re * beta, -r.im * beta);
    if (Math.hypot(den.re, den.im) < 1e-12 * alpha) throw new Error("discretize: a root at the singular point of the map");
    return { z: cdiv(cx(alpha + r.re * gamma, r.im * gamma), den), g: den };
  };
  // the gains (α − rβ) come in conjugate pairs: their product is real, so k stays complex until the end
  let k = cx(h.k);
  const z = h.z.map(r => { const i = image(r); k = cmul(k, i.g); return i.z; });
  const p = h.p.map(r => { const i = image(r); k = cdiv(k, i.g); return i.z; });
  // (βz + γ)^d: d zeros at −γ/β, or |d| poles there when the controller is improper
  if (beta !== 0) { for (let i = 0; i < Math.abs(d); i++) (d > 0 ? z : p).push(cx(-gamma / beta)); k = cscale(k, beta ** d); }
  else k = cscale(k, gamma ** d);
  if (Math.abs(k.im) > 1e-9 * Math.max(1, Math.abs(k.re))) throw new Error("discretize: complex gain");
  return { z, p, k: k.re };
}

function matched(h, T) {
  const d = h.p.length - h.z.length, origin = r => Math.hypot(r.re, r.im) < 1e-12;
  if (d < 0) throw new Error("discretize: matching needs a proper controller (zeros ≤ poles); backward and Tustin take one extra zero");
  const zs = h.z.filter(r => !origin(r)), ps = h.p.filter(r => !origin(r));
  const m = (h.z.length - zs.length) - (h.p.length - ps.length);
  const map = r => { const e = Math.exp(r.re * T); return cx(e * Math.cos(r.im * T), e * Math.sin(r.im * T)); };
  const extra = Array.from({ length: d }, () => cx(-1));
  const zz = zs.map(map).concat(extra), pz = ps.map(map);
  const target = evalZpk({ z: zs, p: ps, k: h.k }, cx(0)).re;       // lim C(s)/s^m
  const base = evalZpk({ z: zz, p: pz, k: 1 }, cx(1)).re * T ** m;     // lim C(z)/((z − 1)/T)^m, unit gain
  const one = cx(1);
  return {
    z: h.z.filter(origin).map(() => one).concat(zz),
    p: h.p.filter(origin).map(() => one).concat(pz),
    k: target / base,
  };
}

// The difference equation of a ZPK in z (proper: at most as many zeros as poles).
export function differenceEquation(h) {
  const { num, den } = toTf(h);
  if (num.length > den.length) throw new Error("differenceEquation: not causal");
  const pad = den.length - num.length;
  return { b: den.map((_, i) => (i < pad ? 0 : num[i - pad] / den[0])), a: den.map(c => c / den[0]) };
}

// method: "forward" | "backward" | "tustin" | "prewarp" | "matched"; options.f0 (Hz) is the pre-warp frequency.
export function discretize(h, T, method, { f0 } = {}) {
  let z;
  if (method === "forward") z = bilinear(h, 1 / T, 0, 1);
  else if (method === "backward") z = bilinear(h, 1 / T, 1, 0, true);
  else if (method === "tustin") z = bilinear(h, 2 / T, 1, 1, true);
  else if (method === "prewarp") {
    if (!(f0 > 0 && f0 < 1 / (2 * T))) throw new Error("discretize: prewarp needs f0 (Hz) with 0 < f0 < fs/2");
    const w0 = 2 * Math.PI * f0;
    z = bilinear(h, w0 / Math.tan(w0 * T / 2), 1, 1);
  } else if (method === "matched") z = matched(h, T);
  else throw new Error(`discretize: unknown method ${method}`);
  return { zpk: z, ...differenceEquation(z), warnings: ringingWarnings(z.p, "controller") };
}

// A pole with negative real part and |z| > 0.99 is a slowly decaying oscillation between fs/4 and
// fs/2 (Re z < 0 starts at fs/4) that takes more than 100 samples to die out (0.99^100 = 0.37): at
// z = −1 or beyond, forever or growing. One warning per such pole, with its
// own text outside the unit circle (an unstable pole). what: "controller" or "closed-loop". The
// margins do not show these, and a closed loop with such a pole can still read "stable".
export function ringingWarnings(poles, what) {
  const at = r => `z = ${r.re.toFixed(5)}${r.im ? (r.im < 0 ? "−" : "+") + Math.abs(r.im).toFixed(5) + "j" : ""}`;
  return poles.filter(r => r.re < 0 && Math.hypot(r.re, r.im) > 0.99).map(r => Math.hypot(r.re, r.im) > 1
    ? `${what} pole at ${at(r)}, outside the unit circle with Re z < 0: it is unstable and its output oscillates between fs/4 and fs/2, growing`
    : `${what} pole at ${at(r)} has negative real part and |z| > 0.99: a slowly decaying oscillation between fs/4 and fs/2 (more than 100 samples to fall to 37 %), and the margins do not show it (an ideal PD by Tustin does this; backward Euler does not)`);
}
