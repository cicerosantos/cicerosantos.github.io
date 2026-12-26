// Frequency-response measurement from samples, as the lab's analyzer does it: a sine of amplitude
// amp at f Hz is injected, and the sampled signals are correlated with a sine and a cosine of that
// frequency over a whole number of periods, after a wait for the transient. The phasor of x is
// X = (2/ΣW)·Σ w_k·x_k·e^{−jωkT}, with w the window (rectangular, or Hann: 0.5 − 0.5·cos(2πk/N)).
// With whole periods the image at −ω cancels and the phasor is exact for a steady sine; Hann also
// rejects what is not at f (noise, a slow transient) better, at the price of a wider main lobe.
//
// What the samples measure is the plant through its ZOH, G_zoh(e^{jωT}) (ss.js), not G(jω): the
// phase differs by ≈ ωT/2 and the gain by the sinc. Open loop: H = Y/U, with the input held as the
// plant gets it (ua). Closed loop: a reference is injected and y and the u the plant received (after
// its saturation, ua) are correlated with it: Y/R is the closed loop, U/R the control sensitivity,
// Y/U the plant and Y/(R − Y) the loop gain. The noise that reaches U through the controller is
// uncorrelated with the sine of the reference, so Y/U has no asymptotic bias (it is consistent: it
// tends to G, which a direct Y/U from the raw signals does not, tending to −1/C); a record of finite
// length leaves variance, more than a single phasor's σ·√(2/N)/A because the controller carries the
// noise into U too (the review of the plan's item 10: reduced with a Hann window or ≥ 10 periods).
// The wait for the transient: open loop, it defaults to the plant's own settleTime (linearPlant: ten of
// its slowest decaying time constants, e^−10 ≈ 5·10⁻⁵ left); a plant without one, and every closed
// loop (whose speed the plant does not know), must be given wait, e.g. twice stepMetrics' settling.
// A measurement with the input saturated or against a stop is not linear: the caller decides, with
// the peak of ua.
import { cx, cdiv, csub } from "../../power-labs/complex.js";
import { simulate } from "./plant.js";
import { magDb, phaseDeg } from "./zpk.js";

// Snaps the frequency to a whole number of periods in a whole number of samples: m periods in N
// samples, f' = m/(N·T). The image at −f' sits fs − 2f' = f'·(N − 2m)/m from f', that is, N − 2m
// bins of fs/N away. The rectangular window has a zero at every whole bin, so it needs N − 2m ≥ 1
// (with N = 2m the image lands on the signal itself: f' = fs/2); the Hann window's main lobe is 2 bins
// wide, and N − 2m ≥ 2 puts the image on its zeros. Among the m from periods up to four times that
// (plus the m the condition itself needs, need/(fs/f − 2), which grows as f nears fs/2), each with the
// N closest to m/(fT) that satisfies it, the one with f' closest to f is taken (the fewest periods
// on a tie). The basic record, periods/(fT) samples, has no cap here: how long a record the caller
// can afford is its decision. What the condition adds to it near fs/2 is capped at MAX_EXTRA samples,
// and if it needs more (f too near fs/2) snap throws. Returns { N, f, periods }, f the f' and
// periods the m used.
export const MAX_EXTRA = 1e5;
export function snap(f, T, periods, window = "rect") {
  const fs = 1 / T;
  if (!(f > 0 && f < fs / 2)) throw new Error("snap: the frequency is outside (0, fs/2)");
  if (!Number.isInteger(periods) || periods < 1) throw new Error("snap: the number of periods is an integer ≥ 1");
  const need = window === "hann" ? 2 : 1, basic = Math.ceil(periods / (f * T)), nMax = basic + MAX_EXTRA, mCap = Math.floor(nMax * f * T);
  const mNeed = Math.ceil(need / (fs / f - 2));
  if (mNeed > mCap) throw new Error(`snap: ${f} Hz is too close to fs/2: the window needs ${mNeed} periods (${Math.ceil(mNeed / (f * T))} samples), ${MAX_EXTRA} more than the ${basic} of ${periods} periods is the most it takes`);
  let best = null;
  for (let m = periods; m <= Math.min(mCap, 4 * periods + mNeed); m++) {
    const N = Math.max(Math.round(m / (f * T)), 2 * m + need);
    if (N > nMax) continue;
    const g = m / (N * T);
    if (!best || Math.abs(g - f) < Math.abs(best.f - f)) best = { N, f: g, periods: m };
  }
  if (!best) throw new Error(`snap: no whole number of periods near ${f} Hz fits ${nMax} samples`);
  return best;
}

// Phasor of x[from … from + N) at f Hz; window "rect" or "hann".
export function correlate(x, from, N, f, T, window = "rect") {
  let re = 0, im = 0, norm = 0;
  for (let k = 0; k < N; k++) {
    const w = window === "hann" ? 0.5 - 0.5 * Math.cos(2 * Math.PI * k / N) : 1;
    const a = 2 * Math.PI * f * (from + k) * T;
    re += w * x[from + k] * Math.cos(a); im -= w * x[from + k] * Math.sin(a); norm += w;
  }
  return cx(2 * re / norm, 2 * im / norm);
}

// The largest |x| from index skip on, by a loop: a spread of a long record (tens of thousands of samples) overflows the call stack, in a worker sooner
const peakOf = (x, skip) => { let m = 0; for (let k = skip; k < x.length; k++) m = Math.max(m, Math.abs(x[k])); return m; };
const point = (f, H) => ({ f, H, db: magDb(H), deg: phaseDeg(H) });

// Seconds to wait before the window: the one given, else the plant's settleTime (open loop only).
function waitFor(wait, plant) {
  if (wait === undefined) wait = plant.settleTime;
  if (!(wait >= 0)) throw new Error("measure: pass wait (seconds before the window): there is no settling time to default to");
  return wait;
}

// Open loop: u = amp·sin(2πf·kT) straight into the plant. wait: seconds before the window.
export function measureOpenLoop({ plant, Ts, f, amp = 1, periods = 10, wait, window = "rect", delay = 0, seed = 1 }) {
  const s = snap(f, Ts, periods, window), skip = Math.ceil(waitFor(wait, plant) / Ts);
  const run = simulate({ plant, controller: r => r, ref: k => amp * Math.sin(2 * Math.PI * s.f * k * Ts), Ts, n: skip + s.N, delay, seed });
  const Y = correlate(run.y, skip, s.N, s.f, Ts, window), U = correlate(run.ua, skip, s.N, s.f, Ts, window);
  // H is the plant's (Y over what it received); delayed is Y over the controller's own output, which
  // carries the computation delay too, as G_zoh·z^−delay
  const Uc = correlate(run.u, skip, s.N, s.f, Ts, window);
  return { ...point(s.f, cdiv(Y, U)), delayed: point(s.f, cdiv(Y, Uc)), peak: peakOf(run.ua, skip), run };
}

// Closed loop: the reference amp·sin(2πf·kT) through the controller (a fresh one: it keeps state).
export function measureClosedLoop({ plant, controller, Ts, f, amp = 1, periods = 10, wait, window = "rect", delay = 0, seed = 1 }) {
  const s = snap(f, Ts, periods, window), skip = Math.ceil(waitFor(wait, {}) / Ts);
  const run = simulate({ plant, controller, ref: k => amp * Math.sin(2 * Math.PI * s.f * k * Ts), Ts, n: skip + s.N, delay, seed });
  const R = correlate(run.ref, skip, s.N, s.f, Ts, window), Y = correlate(run.y, skip, s.N, s.f, Ts, window), U = correlate(run.ua, skip, s.N, s.f, Ts, window);
  return {
    f: s.f, peak: peakOf(run.ua, skip), run,
    closed: point(s.f, cdiv(Y, R)), control: point(s.f, cdiv(U, R)), plant: point(s.f, cdiv(Y, U)), loop: point(s.f, cdiv(Y, csub(R, Y))),
  };
}
