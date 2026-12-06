// The filter lab's measurement, with no page in it (tests/filter_lab runs it in node over the real Lua engine): the
// calls into the Lua worker in their order, and what to conclude from them. send(message) is the worker's side:
// it answers { ok: true, samples } or { ok: false, lua | fatal | timeout }.
//
// What is measured (measureFilter):
//   the output with zero input (an initial state or a DC level makes a filter affine: it is subtracted from the impulses and
//   the step, so the proofs and the FFT see the linear part; the tones need no subtraction, a constant is not in their bin);
//   impulse at +A, at A/8 and at -A (8192 samples each); if the response has not died out, again at +A over 65536;
//   the step; the sweep's tones, each read after the filter has settled for as long as its impulse response lasts, and
//   confirmed by two records one after the other that must agree.
// A filter is linear when it passes two proofs: homogeneity (the impulse at A/8, scaled, is the impulse at A) and sign
// symmetry (the impulse at -A is minus the impulse at A). A third one comes with the verdict: when the impulse has
// died out, its FFT must agree with the sweep.
//
// The decision table (diagnose): the first row that holds wins. "Draw" is what the charts show.
//   (all on the responses minus the zero-input output)
//   condition                                                        verdict      chip                                     draw
//   the output is not a number, or the impulse response grows       unstable     "unstable"                               nothing
//   (each of the last four windows over 1.05x the one before)
//   the impulse, the step and every tone are all zero               zero         "output is zero"                         nothing
//   the impulse is zero but the step is not, or the filter is       dead         "impulse below the resolution"           sweep
//   not linear (a dead zone: the sine gets through, the impulse not)
//   the impulse and the step are zero but a tone is not (a delay    short         "impulse does not die out: use the sweep" sweep
//   longer than the records)
//   not linear (homogeneity or sign fails)                          nonlinear    "not linear" (with the gap if it shows)  both curves
//   linear, but the impulse has not died out                        short        "impulse does not die out: use the       sweep
//                                                                                sweep"
//   linear, died out, and the FFT and the sweep differ (>1 dB/5°)   nonlinear    "impulse differs from sweep, nonlinear"  both curves
//   linear, died out, and they agree                                agree        "impulse and sweep agree"                both curves
// On top of the last three, tones that did not settle in 16 records (and are left out) get their own chip, and a
// nonzero zero-input output gets another. The page only says "use the sweep" and hides the impulse's curve (short) when
// it has proof that the record is cut short: the tail has not died out and the filter passed both linearity proofs. Any
// other disagreement shows both curves and says they differ. A tone settles when its two records agree to 1e-5, or, for
// a filter whose response has died out and whose settling covers it, or when the difference stops falling, when they
// agree to 1e-3: rounding noise (float32) is not a longer response.
import { IMPULSE_N, LONG_N, STEP_N, AGREE_DB, AGREE_DEG, toDb, toDeg, impulseSpectrum, sweepPlan, grows, marginal, diedOut, responseLength, steady, compare } from "./dsp.js";

export const MAX_SETTLE = 16;   // records of settling a tone may be given, at most

// An error that ends the measurement: kind "lua" (the student's code), "timeout" (a call took too long), "total" (the
// whole measurement did) or "fatal" (the engine failed).
export class MeasureError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

const largest = a => { let p = 0; for (const v of a) p = Math.max(p, Math.abs(v)); return p; };

// The knobs' current values, [[name, value], ...], as the worker takes them: two texts, names and numbers, apart by U+001F.
// Data only: the Lua side reads them once, when the file is loaded.
// A name with a control character would break the texts apart: it is left out (the declaration refuses such a name anyway).
export const encodeKnobs = entries => {
  const kept = entries.filter(([name, value]) => typeof name === "string" && name && !/[\u0000-\u001f]/.test(name) && Number.isFinite(value));
  return { names: kept.map(([name]) => name).join("\u001f"), values: kept.map(([, value]) => String(value)).join("\u001f") };
};

// A call into the worker, within the time left: the reply, or a MeasureError.
const caller = (send, budgetMs, now) => {
  const started = now();
  return async message => {
    if (now() - started > budgetMs) throw new MeasureError("total", "total");
    const reply = await send(message);
    if (reply.ok) return reply;
    if (reply.timeout) throw new MeasureError("timeout", "timeout");
    if (reply.lua !== undefined) throw new MeasureError("lua", reply.lua);
    throw new MeasureError("fatal", reply.fatal || "fatal");
  };
};

// The fast measurement, for a knob being turned: the impulse response and its FFT, with the zero-input output subtracted as in
// the full one, and the same two tests of whether the FFT is the filter's: the response has died out and does not grow. No
// linearity proofs and no sweep, so no verdict. { fs, amp, impulse (raw), spectrum, valid, knobs }: valid says that the spectrum
// may be drawn; for an integrator or a slow pole it may not, and the page keeps what it had.
export async function measureFast({ send, src, fs, amp, knobs = [], budgetMs = 4000, now = () => performance.now() }) {
  const call = caller(send, budgetMs, now);
  const loaded = await call({ op: "load", src, fs, knobs: encodeKnobs(knobs) });
  const { samples: zero } = await call({ op: "impulse", n: IMPULSE_N, amp: 0 });
  const { samples: raw } = await call({ op: "impulse", n: IMPULSE_N, amp });
  const impulse = Float64Array.from(raw, (v, i) => v - zero[i]);
  const finite = impulse.every(Number.isFinite);
  const valid = finite && largest(impulse) > 0 && diedOut(impulse) && !grows(Float64Array.from(impulse, v => v / amp));
  return { fs, amp, impulse: raw, spectrum: valid ? impulseSpectrum(impulse, amp, fs) : null, valid, knobs: loaded.knobs };
}

export async function measureFilter({ send, src, fs, amp, knobs = [], budgetMs = 8000, now = () => performance.now() }) {
  const raw = caller(send, budgetMs, now);
  const call = async message => (await raw(message)).samples;
  const loaded = await raw({ op: "load", src, fs, knobs: encodeKnobs(knobs) });
  const without = (a, z) => Float64Array.from(a, (v, i) => v - z[i]);
  const zero = await call({ op: "impulse", n: IMPULSE_N, amp: 0 });
  const rawFirst = await call({ op: "impulse", n: IMPULSE_N, amp });
  const first = without(rawFirst, zero);
  const small = without(await call({ op: "impulse", n: IMPULSE_N, amp: amp / 8 }), zero);
  const negative = without(await call({ op: "impulse", n: IMPULSE_N, amp: -amp }), zero);
  // two proofs of linearity, for responses scaled to a unit impulse; a gap over a millionth of the peak fails
  const peak = largest(first) / amp;
  let homogeneity = 0, symmetry = 0;
  first.forEach((v, i) => {
    homogeneity = Math.max(homogeneity, Math.abs(v / amp - small[i] / (amp / 8)));
    symmetry = Math.max(symmetry, Math.abs(v + negative[i]) / amp);
  });
  const linear = !(homogeneity > 1e-6 * peak) && !(symmetry > 1e-6 * peak);
  // A response that has not died out, or has not begun (a long delay), is read over a longer record, which tells a slow or
  // late response from a growing one.
  let impulse = first, rawImpulse = rawFirst;
  if (first.every(Number.isFinite) && (!diedOut(first) || largest(first) === 0)) {
    rawImpulse = await call({ op: "impulse", n: LONG_N, amp });
    impulse = without(rawImpulse, await call({ op: "impulse", n: LONG_N, amp: 0 }));
  }
  const rawStep = await call({ op: "step", n: STEP_N, amp });
  const step = without(rawStep, zero);
  // The sweep: each tone settles for a record or more, then two records are read; if they are not the same the filter had
  // not settled (a response longer than the record): it settles for twice as long, up to MAX_SETTLE records, and a tone that
  // still has not is left out rather than shown wrong. A nonlinear filter's readings differ a little by rounding: looser.
  // The first reading waits as long as the impulse response lasts (a delay's output is zero until it arrives, and zero is
  // "the same" twice); a nonlinear filter's response is not a guide.
  const tones = [], plan = sweepPlan(fs);
  const usable = linear && impulse.every(Number.isFinite);
  let settle = !usable ? 1 : Math.min(MAX_SETTLE, Math.max(1, Math.ceil(responseLength(impulse) / plan[0].m)));
  const covers = usable && diedOut(impulse) ? responseLength(impulse) : Infinity;   // samples a settling must last
  for (const { c, m, f } of plan) {
    let tone = null, before = null;
    for (;;) {
      const [reA, imA, reB, imB] = await call({ op: "tone", c, m, amp, settle });
      const finite = [reA, imA, reB, imB].every(Number.isFinite);
      const gap = Math.hypot(reA - reB, imA - imB), size = Math.max(Math.hypot(reA, imA), Math.hypot(reB, imB));
      // settled; or the readings differ by rounding noise, which more settling does not remove: the filter has settled for as
      // long as its response lasts, or the difference stopped falling
      const noise = gap <= 1e-4 * size + 1e-7 && (settle * m >= covers || (before !== null && gap >= 0.3 * before));
      if (!finite || steady([reA, imA], [reB, imB], !linear) || noise) { tone = { f, re: reB, im: imB, ok: true }; break; }
      if (settle >= MAX_SETTLE) { tone = { f, re: NaN, im: NaN, ok: false }; break; }
      before = gap;
      settle = Math.min(MAX_SETTLE, settle * 2);
    }
    tones.push(tone);
  }
  const offset = largest(zero) > 1e-12;
  return { fs, amp, impulse, step, linear, tones, settle, offset, knobs: loaded.knobs, raw: { impulse: rawImpulse, step: rawStep } };
}

// The verdict on a measurement (see the table at the top). { verdict, sweep, impulse, dropped, droppedRange, compare, linear }:
// sweep is the tones that settled as { f, db, deg } (null if none), impulse the FFT of the impulse response when it is
// to be drawn (null when it is not), dropped the tones left out and droppedRange their lowest and highest frequency.
export function diagnose(r) {
  const { fs, amp } = r;
  const h = Float64Array.from(r.impulse, v => v / amp);
  const finite = a => a.every(Number.isFinite);
  const left = r.tones.filter(t => !t.ok);
  const out = { verdict: "agree", why: null, sweep: null, impulse: null, dropped: left.length, total: r.tones.length, linear: r.linear, compare: null, offset: !!r.offset,
                droppedRange: left.length ? [Math.min(...left.map(t => t.f)), Math.max(...left.map(t => t.f))] : null };
  if (!finite(r.impulse) || !finite(r.step) || r.tones.some(t => t.ok && !(Number.isFinite(t.re) && Number.isFinite(t.im))) || grows(h)) {
    out.verdict = "unstable";
    return out;
  }
  const silent = largest(r.impulse) === 0, zeroStep = largest(r.step) === 0, good = r.tones.filter(t => t.ok);
  const zeroTones = good.every(t => t.re === 0 && t.im === 0);
  if (silent && zeroStep && zeroTones) { out.verdict = "zero"; return out; }
  out.sweep = good.length ? { f: good.map(t => t.f), db: good.map(t => toDb(t.re, t.im)), deg: good.map(t => toDeg(t.re, t.im)) } : null;
  const spectrum = impulseSpectrum(r.impulse, amp, fs);
  out.compare = out.sweep ? compare(out.sweep, spectrum) : null;
  if (silent) { out.verdict = zeroStep && r.linear ? "short" : "dead"; return out; }   // no step either, and linear: a delay longer than every record
  out.marginal = !diedOut(r.impulse) && marginal(h);   // an oscillation that neither dies out nor grows
  if (!r.linear) { out.verdict = "nonlinear"; out.why = "linearity"; out.impulse = spectrum; return out; }
  if (!diedOut(r.impulse)) { out.verdict = "short"; return out; }
  out.impulse = spectrum;
  const c = out.compare;
  out.verdict = c && (c.db >= AGREE_DB || c.deg >= AGREE_DEG) ? "nonlinear" : "agree";
  if (out.verdict === "nonlinear") out.why = "sweep";
  return out;
}
