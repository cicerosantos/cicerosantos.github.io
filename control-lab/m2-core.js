// M2, "the cost of digital": the frequency side, with no DOM. One continuous controller C(s), frozen, discretized by the five methods of
// core/discretize.js at a sampling rate fs, on the exact zero-order-hold plant G(z) with a computation delay of a whole number of samples.
//
// The frozen controller. The course's 2p2z for case 0 (converters/buck/scenarios.json; design.js's COURSE) is a firmware form whose gain b0 = k only
// means something at the period it was designed for: KI = k·(1 − z1)(1 − z2)/[(1 − p)·T] (loop.js pidEquivalent). It is converted once, at 200 kHz,
// to the ZPK in s  KI·(1 + s/ωz1)(1 + s/ωz2)/[s·(1 + s/ωp)]  (design-core.js formController: the same expression, operation by operation) and then
// held: varying fs changes the discretization and the plant, never C(s). COURSE_CONTROLLER is that ZPK, frozen (rad/s).
//
// The plant. For buck parameters (design-plant.js normalize, case 0's by default) the averaged stage as a state space, states [iL, vC], input the duty d:
//   L·iL' = Vin·d − Rs·iL − vout,  C·vC' = iL − vout/R,  vout = κ·(vC + ESR·iL),  κ = R/(R + ESR),  Rs = rl + ron
// the circuit of design-plant.js gvdOf (same transfer function; m2 tests check it) without the modulator: the sample-and-hold is the ZOH of zohExact,
// exact (e^{AT} of ss.js), and the delay is `delay` whole samples (0, 1 or 2). Any other continuous plant can be given instead as `plant` (a ZPK or
// { num, den } in s): the proposal's buck of notes/lab-controle/PLANO.md section 10 is tested that way.
//
// The margins are searched apart from the plots: up to 0.4999·fs and fs/2, refined near the poles close to the unit circle (refinedMargins), and
// every 0 dB crossing is listed. Case 0's loop crosses three times (about 1.0, 2.35 and 8 kHz: the integrator, the double zero and the LC peak) and
// the margins are read at the highest, as loop.js does; forward Euler at 188 or 189 kHz adds a fourth near fs/2.
//
// The verdict of each method comes from the closed-loop poles, the roots of 1 + C(z)G(z) = 0 (core/margins.js stability, found in w = z − 1), never
// from the margins alone: forward Euler at 100 kHz puts the controller's pole at 1 − ωp·T = −2.77, outside the circle, and the loop reads a phase
// margin of about 34° while ρ > 1.
//
//   compareMethods({ params, plant, controllerZpk, fs, delay, prewarpHz })   → { fs, T, delay, controllerZpk, prewarpHz, continuous, methods: [...] }
//   sweepFs({ ..., fsList })                                                 → [compareMethods(...)] for each fs
//   bodeOf({ ..., freqs })                                                   → the curves (dB, unwrapped phase) for the plots
//   forwardStableFs(zpk)                                                     → the fs above which forward Euler keeps every pole of C(z) inside the circle
//   stabilityThreshold({ ..., method, lo, hi })                              → the fs where the closed loop's ρ crosses 1, by bisection
import { cx, cmul, cexpj } from "../power-labs/complex.js";
import { frequencies, response, margins } from "../assets/pcl/loop.js";
import { discretize, METHODS } from "./core/discretize.js";
import { zohExact, discreteTf, toStateSpace } from "./core/ss.js";
import { zResponse, stability, product, delay as delayFactor } from "./core/margins.js";
import { roots } from "./core/poly.js";
import { evalZpk } from "./core/zpk.js";
import { normalize, gvdOf, LAB } from "./design-plant.js";

export { METHODS };
const TWO_PI = 2 * Math.PI;
export const FS_MAX = 200e3;
export const DELAYS = [0, 1, 2];

// The course's 2p2z (case 0), as the design page and scenarios.json give it, and the period it was designed for.
export const COURSE_2P2Z = Object.freeze({ fz1: 2000, fz2: 2000, fp: 60000, k: 0.23114164305307777, fs: 200e3 });

// KI·(1 + s/ωz1)(1 + s/ωz2)/[s·(1 + s/ωp)] from a 2p2z (fz1, fz2, fp in Hz, k = b0) designed at period T: design-core.js formController's ZPK.
export function continuousFrom2p2z({ fz1, fz2, fp, k }, T) {
  const z = f => Math.exp(-2 * Math.PI * f * T);                  // loop.js matched
  const [z1, z2, p] = [z(fz1), z(fz2), z(fp)];
  const ki = k * (1 - z1) * (1 - z2) / ((1 - p) * T);              // loop.js pidEquivalent, its KI
  const [wz1, wz2, wp] = [TWO_PI * fz1, TWO_PI * fz2, TWO_PI * fp];
  return { z: [cx(-wz1), cx(-wz2)], p: [cx(0), cx(-wp)], k: ki * wp / (wz1 * wz2), ki };
}

const deepFreeze = o => { Object.values(o).forEach(v => { if (v && typeof v === "object") deepFreeze(v); }); return Object.freeze(o); };
const course = continuousFrom2p2z(COURSE_2P2Z, 1 / COURSE_2P2Z.fs);
export const COURSE_KI = course.ki;
export const COURSE_CONTROLLER = deepFreeze({ z: course.z, p: course.p, k: course.k });

// ---- the plant ----

// The averaged buck stage of a parameter set: { params (normalized), A, B, C, D, gvd (design-plant.js gvdOf), g0 (DC gain d → vout) }.
export function buckModel(params = {}, base = LAB) {
  const q = normalize(params, base);
  const Rs = q.rl + q.ron, R = q.load, k = R / (R + q.esr);
  const A = [[-(Rs + k * q.esr) / q.L, -k / q.L], [k / q.C, -k / (R * q.C)]];
  return { params: q, A, B: [q.vin / q.L, 0], C: [k * q.esr, k], D: 0, gvd: gvdOf(q), g0: q.vin * R / (R + Rs) };
}

// The continuous model as { A, B, C, D } (buck params, or plant: a ZPK or { num, den } in s).
function continuousOf({ params, plant }) {
  if (plant) return { ss: toStateSpace(plant), at: f => (plant.num ? polyAt(plant, f) : evalZpk(plant, cx(0, TWO_PI * f))) };
  const m = buckModel(params);
  return { ss: { A: m.A, B: m.B, C: m.C, D: m.D }, at: m.gvd.at, model: m };
}

function polyAt({ num, den }, f) {
  const s = cx(0, TWO_PI * f), val = p => p.reduce((v, c) => { const m = cmul(v, s); return cx(m.re + c, m.im); }, cx(0));
  const n = val(num), d = val(den), m2 = d.re * d.re + d.im * d.im;
  return cx((n.re * d.re + n.im * d.im) / m2, (n.im * d.re - n.re * d.im) / m2);
}

// ---- the arguments ----

const isNum = v => typeof v === "number" && Number.isFinite(v);

function checkRate(fs, delay) {
  if (!(isNum(fs) && fs > 0 && fs <= FS_MAX)) throw new Error(`m2: fs must be a finite number in (0, ${FS_MAX}] Hz`);
  if (!(typeof delay === "number" && DELAYS.includes(delay))) throw new Error("m2: delay is 0, 1 or 2 samples");
}

// The search's start (Hz, positive, below the plots' top 0.49·fs) and its density (points per decade, an integer from 10 to 2000).
function checkSweep(from, perDecade, fs) {
  if (!(isNum(from) && from > 0 && from < PLOT_TOP * fs)) throw new Error(`m2: from must be a finite frequency in (0, ${PLOT_TOP}·fs) Hz`);
  if (!(Number.isInteger(perDecade) && perDecade >= 10 && perDecade <= 2000)) throw new Error("m2: perDecade is an integer from 10 to 2000");
}

// prewarpHz: undefined or null (the continuous view's crossover), or a positive finite frequency (discretize refuses one at or above fs/2, per method).
function checkPrewarp(f0) {
  if (f0 === undefined || f0 === null) return;
  if (!(isNum(f0) && f0 > 0)) throw new Error("m2: prewarpHz must be a positive finite frequency (Hz), or left out");
}

// The exact ZOH plant at fs with delay samples (ss.js discreteTf: num/den in z, the δ form, the state space for evalSs).
export function discretePlant({ params, plant, fs, delay = 1 }) {
  checkRate(fs, delay);
  const T = 1 / fs, c = continuousOf({ params, plant });
  return discreteTf(zohExact(c.ss, T), T, delay);
}

// ---- margins, refined ----
//
// The plots and the search are two grids. The plots (bodeOf) end at PLOT_TOP·fs = 0.49·fs. The search for the 0 dB and −180° crossings goes on to
// SEARCH_TOP·fs = 0.4999·fs on the log grid, plus a linear stretch from 0.49·fs to there, plus, around every open-loop pole within NEAR_CIRCLE of the
// unit circle, a dense linear patch of ±REFINE_SPAN half-bandwidths (|1 − |p||·fs/2π) at a quarter of one apart; and, with T, the last piece up to
// fs/2 itself, where the response is real. A pole near z = −1 makes the loop rise inside the last half percent below fs/2: forward Euler at 188 kHz
// (the controller's pole at −1.0053) crosses 0 dB again at 93.6 kHz, which a sweep to 0.49·fs (92.1 kHz) never sees.

export const PLOT_TOP = 0.49;
export const SEARCH_TOP = 0.4999;
const NEAR_CIRCLE = 0.1, REFINE_HALF = 32, REFINE_SPAN = 8;

const mag = v => Math.hypot(v.re, v.im);
const angle = v => Math.atan2(v.im, v.re) * 180 / Math.PI;
const wrap180 = x => { const y = ((x + 180) % 360 + 360) % 360 - 180; return y === -180 ? 180 : y; };

// Bisection in log f on g, which changes sign between a and b.
function bisect(g, a, b) {
  let lo = Math.log(a), hi = Math.log(b), glo = g(a);
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2, gm = g(Math.exp(mid));
    if ((gm > 0) === (glo > 0)) { lo = mid; glo = gm; } else hi = mid;
  }
  return Math.exp((lo + hi) / 2);
}

// The search grid (increasing, every point in [from, SEARCH_TOP·fs]), refined near the poles of `poles` (z) close to the unit circle.
export function searchGrid({ from, fs, perDecade, poles = [] }) {
  // the log grid of loop.js frequencies, with at least one interval: a span under half a step (fs = 20 kHz, from = 9 kHz, 10 per decade) would
  // round to zero intervals there, and 0/0 makes its first point NaN
  const top = SEARCH_TOP * fs, decades = Math.log10(top / from), steps = Math.max(1, Math.round(perDecade * decades));
  const pts = Array.from({ length: steps + 1 }, (_, i) => from * 10 ** (decades * i / steps));
  const a = Math.max(from, PLOT_TOP * fs);
  for (let i = 0; i <= 2 * REFINE_HALF; i++) pts.push(a + (top - a) * i / (2 * REFINE_HALF));
  for (const p of poles) {
    const r = Math.hypot(p.re, p.im), th = Math.abs(Math.atan2(p.im, p.re));
    if (!Number.isFinite(r) || Math.abs(r - 1) > NEAR_CIRCLE || th === 0) continue;
    const fp = th / TWO_PI * fs, h = Math.max(Math.abs(1 - r), 1e-6) * fs / TWO_PI;
    for (let i = -REFINE_HALF; i <= REFINE_HALF; i++) { const f = fp + REFINE_SPAN * h * i / REFINE_HALF; if (f >= from && f <= top) pts.push(f); }
  }
  pts.sort((x, y) => x - y);
  return pts.filter((f, i) => i === 0 || f > pts[i - 1] * (1 + 1e-12));
}

// The z = 1 and z = −1 ends (core/margins.js endCrossings): L real and negative, finite and not zero, is a crossing of −180°.
function endCrossings(loop, T) {
  const out = [];
  const at = (f, where) => {
    const v = loop(f), m = mag(v);
    if (Number.isFinite(m) && m > 1e-12 && v.re < 0 && Math.abs(v.im) <= 1e-9 * m) out.push({ f, db: 20 * Math.log10(m), at: where });
  };
  at(0, "dc");
  if (T !== undefined) at(1 / (2 * T), "nyquist");
  return out;
}

// Where the unwrapped phase crosses −180° (mod 360°) over the grid (core/margins.js phaseCrossings).
function phaseCrossingsOf({ db, phase }, freqs) {
  const out = [];
  for (let j = 0; j + 1 < freqs.length; j++) {
    const a = phase[j] + 180, b = phase[j + 1] + 180;
    for (let m = Math.ceil(Math.min(a, b) / 360); m * 360 <= Math.max(a, b); m++) {
      const L = 360 * m;
      if ((a < L) === (b < L)) continue;
      const x = (L - a) / (b - a);
      out.push({ f: freqs[j] * (freqs[j + 1] / freqs[j]) ** x, db: db[j] + x * (db[j + 1] - db[j]) });
    }
  }
  return out;
}

// The margins of loop over the search grid, loop.js's convention (core/margins.js loopMargins): the phase margin at the highest 0 dB crossing, the
// gain margin at the −180° crossing that loop.js margins() walks to from it (else the crossing below 0 dB nearest to 0 dB), both refined by bisection
// inside their grid interval. And every 0 dB crossing, `crossings: [{ f, pm, rising }]` in increasing f: with more than one the Bode margins are
// ambiguous (ambiguous: true and a text in warnings), and only the closed-loop poles (closed: { c, p }, stability()) are the verdict.
// T: the loop is sampled at 1/T, and the last piece up to fs/2 is searched too (crossing.tail: between SEARCH_TOP·fs and fs/2).
function refinedMargins(loop, { from, fs, perDecade, T, poles = [], closed }) {
  const grid = searchGrid({ from, fs, perDecade, poles }), resp = response(grid, loop, null);
  const g = f => Math.log(mag(loop(f)));
  const up = x => x >= -1e-9;                                   // loop.js's 0 dB tolerance
  const crossings = [];
  for (let j = 0; j + 1 < grid.length; j++) {
    const a = resp.db[j], b = resp.db[j + 1];
    if (Number.isNaN(a) || Number.isNaN(b) || up(a) === up(b)) continue;
    const f = bisect(g, grid[j], grid[j + 1]);
    crossings.push({ f, pm: wrap180(180 + angle(loop(f))), rising: b > a, interval: j });
  }
  if (T !== undefined) {
    const fN = 1 / (2 * T), last = grid.length - 1, dbN = 20 * Math.log10(mag(loop(fN)));
    if (!Number.isNaN(dbN) && !Number.isNaN(resp.db[last]) && up(resp.db[last]) !== up(dbN) && grid[last] < fN) {
      const f = bisect(g, grid[last], fN);
      crossings.push({ f, pm: wrap180(180 + angle(loop(f))), rising: dbN > resp.db[last], interval: last, tail: true });
    }
  }
  const ends = endCrossings(loop, T);
  const phaseCrossings = ends.filter(c => c.at === "dc").concat(phaseCrossingsOf(resp, grid), ends.filter(c => c.at === "nyquist"));
  const below = phaseCrossings.filter(c => c.db < 0), above = phaseCrossings.filter(c => c.db > 0);
  const out = { fc: null, pm: null, gm: null, gmFreq: null, crossings: crossings.map(({ interval, ...c }) => c), phaseCrossings,
    gainUp: below.length ? Math.min(...below.map(c => -c.db)) : null, gainDown: above.length ? Math.min(...above.map(c => c.db)) : null,
    ambiguous: crossings.length > 1, pmMin: crossings.length ? Math.min(...crossings.map(c => c.pm)) : null, marginWarnings: [], searchTop: SEARCH_TOP * fs };
  if (crossings.length) {
    const top = crossings[crossings.length - 1];
    out.fc = top.f; out.pm = top.pm;
    let gain = null;
    if (!top.tail) { const m = margins(resp, grid); if (m && m.gain) gain = { f: m.gain.f, db: m.gain.db }; }
    if (!gain && below.length) gain = below.reduce((x, c) => (c.db > x.db ? c : x));
    if (gain) {
      if (gain.at === "nyquist" || gain.at === "dc") { out.gmFreq = gain.f; out.gm = -gain.db; }
      else {
        let j = 0;
        while (j + 2 < grid.length && grid[j + 1] < gain.f) j++;
        const im = f => loop(f).im, lo = grid[j], hi = grid[j + 1];
        const f = im(lo) * im(hi) < 0 ? bisect(im, lo, hi) : gain.f, v = loop(f);
        out.gmFreq = f; out.gm = v.re < 0 ? -20 * Math.log10(mag(v)) : -gain.db;
      }
    }
    if (out.ambiguous) {
      const list = crossings.map(c => `${c.f.toFixed(1)} Hz (${c.pm.toFixed(2)}°)`).join(", ");
      out.marginWarnings.push(`${crossings.length} crossings of 0 dB: ${list}; the margins are read at the highest, so they are ambiguous: the verdict is the closed-loop poles'`);
    }
  }
  if (closed) {
    const st = stability(closed.c, closed.p);
    Object.assign(out, { rho: st.rho, stable: st.stable, poles: st.poles, openLoopUnstable: st.openLoopUnstable, closedWarnings: st.warnings });
  }
  return out;
}

// The open-loop poles in z of a discrete plant (discreteTf: its δ denominator, z = 1 + Tδ).
const plantPoles = p => (p.delta.den.length > 1 ? roots(p.delta.den).map(r => cx(1 + p.T * r.re, p.T * r.im)) : []);

// ---- the comparison ----

// The phase margin of the continuous view  C(s)·G(s)·e^{−s(delay + 1/2)T}: the ZOH as half a sample of delay, plus the computation delay (the design
// view's approximation; PLANO section 10: 48.08° and 20.9° for the proposal's lead at 20 kHz with 0 and 1 samples). Searched over the same grid as the
// discrete loops (up to SEARCH_TOP·fs; not periodic, so no fs/2 end).
function continuousView(controllerZpk, at, T, delay, { from, fs, perDecade }) {
  const loop = product(f => evalZpk(controllerZpk, cx(0, TWO_PI * f)), at, delayFactor((delay + 0.5) * T));
  const m = refinedMargins(loop, { from, fs, perDecade });
  return { loop, fc: m.fc, pm: m.pm, gm: m.gm, gmFreq: m.gmFreq, crossings: m.crossings, ambiguous: m.ambiguous, pmMin: m.pmMin, warnings: m.marginWarnings };
}

// The highest pole radius of C(z) and whether every pole is inside the circle (a pole at z = 1, the integrator, counts as inside).
function controllerPoles(zpk) {
  const r = zpk.p.map(p => Math.hypot(p.re, p.im));
  return { poles: zpk.p, radius: r.length ? Math.max(...r) : 0, stable: r.every(v => v <= 1 + 1e-12) };
}

// compareMethods({ params | plant, controllerZpk (default: COURSE_CONTROLLER), fs (≤ 200 kHz), delay (0, 1, 2; default 1), prewarpHz, from, perDecade })
// prewarpHz: the pre-warp frequency (Hz); default the continuous view's crossover. from, perDecade: the search grid's start and density (the search
// ends at SEARCH_TOP·fs and fs/2, see refinedMargins). Each method: { method, ok, error, zpk, b, a, stable, rho, fc, pm, gm, gmFreq, crossings
// ([{ f, pm, rising, tail? }], every 0 dB crossing), marginAmbiguous (more than one), pmMin (the smallest of their margins), phaseCrossings, gainUp, gainDown, poles (closed loop, z),
// openLoopUnstable, controllerPoles, controllerRadius, controllerStable, warnings }. stable and rho are the closed-loop poles' (1 + C(z)G(z) = 0);
// the margins are the Bode ones, read at the highest 0 dB crossing, and say nothing by themselves when stable is false or marginAmbiguous is true.
export function compareMethods({ params, plant, controllerZpk = COURSE_CONTROLLER, fs = 200e3, delay = 1, prewarpHz, from = 10, perDecade = 200 } = {}) {
  checkRate(fs, delay);
  checkSweep(from, perDecade, fs);
  checkPrewarp(prewarpHz);
  const T = 1 / fs, cont = continuousOf({ params, plant });
  const plantZ = discreteTf(zohExact(cont.ss, T), T, delay);
  const sweep = { from, fs, perDecade };
  const continuous = continuousView(controllerZpk, cont.at, T, delay, sweep);
  const f0 = prewarpHz ?? continuous.fc ?? undefined;
  const plantAt = zResponse(plantZ, T), pPoles = plantPoles(plantZ);
  const methods = METHODS.map(method => {
    let d;
    try { d = discretize(controllerZpk, T, method, { f0 }); }
    catch (e) { return { method, ok: false, error: e.message }; }
    const loop = product(zResponse(d.zpk, T), plantAt);
    const m = refinedMargins(loop, { ...sweep, T, poles: d.zpk.p.concat(pPoles), closed: { c: d.zpk, p: plantZ } });
    const cp = controllerPoles(d.zpk);
    return {
      method, ok: true, error: null, zpk: d.zpk, b: d.b, a: d.a,
      stable: m.stable, rho: m.rho, fc: m.fc, pm: m.pm, gm: m.gm, gmFreq: m.gmFreq, crossings: m.crossings, marginAmbiguous: m.ambiguous, pmMin: m.pmMin,
      phaseCrossings: m.phaseCrossings, gainUp: m.gainUp, gainDown: m.gainDown,
      poles: m.poles, openLoopUnstable: m.openLoopUnstable,
      controllerPoles: cp.poles, controllerRadius: cp.radius, controllerStable: cp.stable,
      warnings: d.warnings.concat(m.closedWarnings, m.marginWarnings),
    };
  });
  return { fs, T, delay, controllerZpk, prewarpHz: f0 ?? null, plant: plantZ, searchTop: SEARCH_TOP * fs,
    continuous: { fc: continuous.fc, pm: continuous.pm, gm: continuous.gm, gmFreq: continuous.gmFreq, crossings: continuous.crossings,
      marginAmbiguous: continuous.ambiguous, pmMin: continuous.pmMin, warnings: continuous.warnings }, methods };
}

// The same controller over several rates: [{ fs, ... compareMethods }]. prewarpHz, when given, is held at every rate.
export function sweepFs({ fsList, ...rest }) {
  if (!Array.isArray(fsList) || !fsList.length) throw new Error("m2: fsList must be a non-empty list");
  return fsList.map(fs => compareMethods({ ...rest, fs }));
}

// The fs above which forward Euler keeps every pole of C(z) = C(s → (z − 1)/T) inside the unit circle: |1 + pT| < 1 ⇔ fs > |p|²/(2·|Re p|) for each
// pole p in the left half-plane (a pole at the origin stays at z = 1, a pole with Re p ≥ 0 off the origin is outside at any fs: Infinity).
export function forwardStableFs(zpk) {
  let f = 0;
  for (const p of zpk.p) {
    const m2 = p.re * p.re + p.im * p.im;
    if (m2 === 0) continue;
    f = Math.max(f, p.re < 0 ? m2 / (2 * -p.re) : Infinity);
  }
  return f;
}

// The rate between lo and hi where the closed loop of `method` goes from unstable (at lo) to stable (at hi), by bisection on ρ: { fs, rhoLo, rhoHi }
// (fs: the stable end after `iterations` halvings). Throws if the loop is not unstable at lo and stable at hi.
export function stabilityThreshold({ params, plant, controllerZpk = COURSE_CONTROLLER, delay = 1, method, prewarpHz, lo, hi, iterations = 40 }) {
  if (!METHODS.includes(method)) throw new Error(`m2: method is one of ${METHODS.join(", ")}`);
  for (const [name, v] of [["lo", lo], ["hi", hi]]) if (!(isNum(v) && v > 0 && v <= FS_MAX)) throw new Error(`m2: ${name} must be a finite rate in (0, ${FS_MAX}] Hz`);
  if (!(lo < hi)) throw new Error("m2: lo must be below hi");
  if (!(Number.isInteger(iterations) && iterations >= 1 && iterations <= 200)) throw new Error("m2: iterations is an integer from 1 to 200");
  checkRate(lo, delay);
  checkPrewarp(prewarpHz);
  const T0 = { params, plant, delay };
  const rho = fs => {
    const T = 1 / fs, d = discretize(controllerZpk, T, method, { f0: prewarpHz });
    return stability(d.zpk, discretePlant({ ...T0, fs })).rho;
  };
  const rl = rho(lo), rh = rho(hi);
  if (!(rl > 1 && rh < 1)) throw new Error(`m2: the loop must be unstable at lo (ρ = ${rl}) and stable at hi (ρ = ${rh})`);
  for (let i = 0; i < iterations; i++) { const mid = (lo + hi) / 2; if (rho(mid) > 1) lo = mid; else hi = mid; }
  return { fs: hi, rhoLo: rl, rhoHi: rh };
}

// The curves for the plots, on freqs (default 10 Hz to PLOT_TOP·fs = 0.49·fs, 200 per decade: the plots' range, not the margins' search): { freqs, continuous: { controller, loop }, plant, methods: [{ method, ok,
// controller, loop }] }, each curve { db, phase } with the phase unwrapped along freqs (loop.js response). continuous.loop is the continuous view
// C(s)·G(s)·e^{−s(delay + 1/2)T}; plant is G(z) with its delay.
export function bodeOf({ params, plant, controllerZpk = COURSE_CONTROLLER, fs = 200e3, delay = 1, prewarpHz, freqs } = {}) {
  checkRate(fs, delay);
  checkPrewarp(prewarpHz);
  const T = 1 / fs, cont = continuousOf({ params, plant });
  if (freqs !== undefined && !(Array.isArray(freqs) && freqs.length)) throw new Error("m2: freqs must be a non-empty list of frequencies (Hz)");
  const grid = freqs ?? frequencies({ from: 10, to: PLOT_TOP * fs }, 200);
  if (grid.some(f => !(isNum(f) && f > 0 && f < fs / 2))) throw new Error("m2: the Bode frequencies must be finite numbers in (0, fs/2)");
  const plantZ = discreteTf(zohExact(cont.ss, T), T, delay), plantAt = zResponse(plantZ, T);
  const cs = f => evalZpk(controllerZpk, cx(0, TWO_PI * f));
  const contLoop = product(cs, cont.at, delayFactor((delay + 0.5) * T));
  let f0 = prewarpHz ?? undefined;
  if (f0 === undefined) f0 = continuousView(controllerZpk, cont.at, T, delay, { from: 10, fs, perDecade: 200 }).fc ?? undefined;
  const curve = fn => response(grid, fn, null);
  const methods = METHODS.map(method => {
    try {
      const d = discretize(controllerZpk, T, method, { f0 }), cz = zResponse(d.zpk, T);
      return { method, ok: true, controller: curve(cz), loop: curve(product(cz, plantAt)) };
    } catch (e) { return { method, ok: false, error: e.message }; }
  });
  return { freqs: grid, fs, delay, prewarpHz: f0 ?? null, continuous: { controller: curve(cs), loop: curve(contLoop) }, plant: curve(plantAt), methods };
}

// e^{−j2πf·k·T}: k samples of delay as a loop factor (for the page's "one more sample" comparisons).
export const samplesDelay = (k, T) => f => cexpj(-TWO_PI * f * k * T);
