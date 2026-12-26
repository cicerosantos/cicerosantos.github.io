// The design page's third plant source, the analyzer's fit, with no page in it (tests/control_lab/test_design_fit.py runs it in node): what the analyzer part of
// the M1 file holds (analyzer-delivery.js: the measured points and, when there is one, the fit k, f0, Q, an optional zero and an optional delay), and the plant a
// design is made on from it.
// The fit is a CONTINUOUS model of the SAMPLED response: it was fitted to points measured through the plant's hold and its delay, so it already holds them and
// is not the averaged Gvd of design-plant.js. The two views on it are the guide's script (notes/lab-controle/roteiro-m1-2026-12-07/margens_guia.py):
//   verdict  C(z) at z = e^{jωT} times Gfit(jω)       design view  C(s) times Gfit(jω)
// and they differ by the controller alone (C(z) against C(s)): the plant is the same function in both, so the gap's plant part is zero.
// The input. A fit "measured over the duty written" (pwmWrite) holds the period of latency of the pwmWrite already. One "measured over the duty applied" lacks it:
// the loop's duty is the written one, so the plant of the loop is Gfit·e^{−jωT}. THE PAGE ADDS e^{−jωT} to both views (and says so, with the margin it would
// read without) instead of only warning, because the latency is exact (the model of the analyzer is the written response times e^{+jωT}, analyzer-model.js) and
// leaving it out reads 14.4° too much at 8 kHz: the guide's "if used as is" 54.0° against 39.6°.
// The closed-loop poles. The sampled loop's poles need the exact sampled plant, which a fit does not give: the verdict has none (closed: null, and the page says
// why), and the design view's come from the rational part with the delay as a [4/4] Padé, flagged approximate as everywhere (design-core.js closedLoopDesign).
import { cx, cmul, cexpj } from "../power-labs/complex.js";
import { modelResponse, paramsToZpk } from "./core/fit.js";
import { parse as parseAnalyzer } from "./analyzer-delivery.js";
import { normalize, LAB } from "./design-plant.js";
import { caseParams } from "./cases.js";

export const INPUTS = ["written", "applied"];
const TWO_PI = 2 * Math.PI;
const finite = v => typeof v === "number" && Number.isFinite(v);

// What the analyzer's entry (m1-store.js: { savedAt, plantHash, file }) holds for the design: { ok: false, why } or { ok: true, fit, input, trusted, points, accepted,
// created, caseId, casesVersion }, fit = { k, f0, q, zero?, delay? } (Hz, seconds), points the measured ones as the file keeps them. why: "parse" (the file does not read),
// "nofit", or "case": a fit is the measurement of one case's plant, and a design of case caseId takes only its own case's (a design on another case's fit would be told
// against a plant it was not measured on). caseId undefined takes any (the caller checks).
export function fromEntry(entry, fs = LAB.fsw, caseId) {
  if (!entry || !entry.file) return { ok: false, why: "nofit" };
  const r = parseAnalyzer(JSON.stringify(entry.file), fs);
  if (!r.ok) return { ok: false, why: "parse" };
  if (caseId !== undefined && r.file.caseId !== caseId) return { ok: false, why: "case" };
  const f = r.file.fit;
  if (!f) return { ok: false, why: "nofit" };
  const res = f.result;
  return { ok: true, fit: fitOf(res), input: r.file.settings.input, trusted: res.ok === true, converged: res.converged, points: r.file.points, accepted: r.file.points.filter(p => p.ok).length,
           created: entry.savedAt || r.file.created, caseId: r.file.caseId, casesVersion: r.file.casesVersion };
}
// the numbers of a fit, only those the model uses
export const fitOf = r => ({ k: r.k, f0: r.f0, q: r.q, ...(r.zero !== undefined ? { zero: r.zero } : {}), ...(r.delay !== undefined ? { delay: r.delay } : {}) });

// Whether the numbers are a fit the model can take (a design file's, which anyone can write): positive k, f0, Q, a positive zero, a delay of 0 or more
export function validFit(f) {
  return !!f && typeof f === "object" && finite(f.k) && f.k > 0 && finite(f.f0) && f.f0 > 0 && finite(f.q) && f.q > 0 && (f.zero === undefined || (finite(f.zero) && f.zero > 0))
    && (f.delay === undefined || (finite(f.delay) && f.delay >= 0));
}

// The plant of a fit, in the shape design-core.js's analyzeDesign takes as `plant`: T the period, params the case's (default case 0 / LAB), gvd { gain, f0, q, fz, zpk (the rational part), at },
// tau (the delay in the Padé of the design view: the fit's and, over the duty applied, the period of latency), gvdAt (the fit as fitted: what the points show),
// rationalAt (without the fit's delay: the curve "without the delay"), designAt and exactAt (the loop's plant: the fit with the latency when it lacks it), fit, input, warnings.
export function fitPlant(fit, { input = "written", T, params, caseId = 0 } = {}) {
  if (!validFit(fit)) throw new Error("the fit's numbers are not a model");
  if (!INPUTS.includes(input)) throw new Error('the input is "written" or "applied"');
  const q = normalize(params ?? {}, caseParams(caseId));
  const period = T ?? q.T;
  const model = { k: fit.k, pairs: [{ f0: fit.f0, q: fit.q }], zeros: fit.zero !== undefined ? [fit.zero] : [], delay: fit.delay ?? 0 };
  const polar = (db, phase) => { const m = 10 ** (db / 20), a = phase * Math.PI / 180; return cx(m * Math.cos(a), m * Math.sin(a)); };
  const at = (f, m) => { const r = modelResponse(m, f); return polar(r.db, r.phase); };
  const gvdAt = f => at(f, model), rationalAt = f => at(f, { ...model, delay: 0 });
  const latency = input === "applied" ? period : 0;
  const loopAt = latency ? f => cmul(gvdAt(f), cexpj(-TWO_PI * f * latency)) : gvdAt;
  return {
    params: q, T: period, fit: { ...fit }, input, latency,
    gvd: { gain: fit.k, f0: fit.f0, q: fit.q, fz: fit.zero ?? null, zpk: paramsToZpk(model), at: rationalAt },
    tau: (fit.delay ?? 0) + latency, delta: null, sampled: null, discrete: null,
    gvdAt, rationalAt, designAt: loopAt, exactAt: loopAt, lab: false, warnings: [],
  };
}
