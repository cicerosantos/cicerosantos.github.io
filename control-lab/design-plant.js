// The design page's plant, from the buck's parameters (no DOM, no page state): the averaged model Gvd(s) in factored form, the delay the modulator
// adds, and the exact sampled-data model the verdict uses, which is the one the analyzer's reference curve and the guide's figures use.
//
//   params   { vin, vout (or duty), load, L, rl, ron, C, esr, fsw, dt, modulator }, SI units; what is missing is the lab's (LAB)
//              rl and ron: the inductor's resistance and the switch's Ron, in series (converters/buck/scenarios.json: 30 mΩ and 10 mΩ)
//              modulator "centred": the lab's pulse, centred on the period, sampled at its reset (QSPICE's CENTRE = 1)
//                         "trailing": the power labs' trailing-edge pulse (converter.js)
//   Gvd(s)   = k·(1 + s/ωz) / (1 + s/(Q·ω0) + s²/ω0²), from the stage's impedances (averaged.js stageAt is the same circuit):
//              k = Vin·R/(R + Rs), ω0² = (R + Rs)/(L·C·(R + ESR)), 1/(Q·ω0) = [L + C·Rs·(R + ESR) + R·C·ESR]/(R + Rs), ωz = 1/(C·ESR)
//              (Rs = rl + ron; R the load)
//   delay    τ: centred 1.5·Ts + dt/2 (the duty computed from the sample at the reset is applied one period later, the pulse is centred, and the dead time
//            delays the rising edge by dt and the falling one by 0); trailing (1 + D)·Ts as converter.js, D = Vout/Vin
//   sampled  the exact sampled-data model of the stage (discrete.js sampledPlant) with the fraction of the period at which a duty change acts,
//            δ = 1/2 + dt/(2·Ts) centred (the pulse's two edges, the dead time on the rising one), D trailing, and discreteTf's bridge (ss.js) to the lab's
//            margins; exactAt(f) is its frequency response, one period of latency included
import { cx, cexpj } from "../power-labs/complex.js";
import { stageAt, trailingDelay } from "../power-labs/converters/buck/averaged.js";
import { sampledPlant } from "../assets/notes/widgets/discrete.js";
import { zohExact, discreteTf } from "./core/ss.js";
import { evalZpk } from "./core/zpk.js";
import { zResponse } from "./core/margins.js";
import { buckPlant } from "./core/plants/buck.js";
import { CASES, getCase } from "./cases.js";

// The lab's buck (control-lab's plant, converters/buck/scenarios.json), with the operating point of its defaults.
export const LAB = Object.freeze({ vin: 24, vout: 9, load: 9, L: 22e-6, rl: 30e-3, ron: 10e-3, C: 47e-6, esr: 5e-3, fsw: 200e3, dt: 50e-9, modulator: "centred" });
export const MODULATORS = ["centred", "trailing"];
export const DMAX = 0.9;      // the duty's ceiling, as the lab's and the firmware's

// The parts that make the lab's plant (the operating point is not one of them: the lab moves Vin and the load itself).
const PARTS = ["L", "rl", "ron", "C", "esr", "fsw", "dt"];
const POSITIVE = ["vin", "load", "L", "C", "fsw"], NON_NEGATIVE = ["rl", "ron", "esr", "dt"];

export class ParamError extends Error {
  constructor(field, message) { super(message); this.name = "ParamError"; this.field = field; }
}

// The parameters completed with base's (default the lab's, case 0; plantFrom passes the active case's) and checked:
// { vin, vout, duty (ideal Vout/Vin), load, L, rl, ron, C, esr, fsw, dt, modulator, T }. Throws ParamError { field } with a readable message.
export function normalize(input = {}, base = LAB) {
  const q = { ...LAB, ...base };
  for (const [k, v] of Object.entries(input)) if (v !== undefined && v !== null && k in LAB) q[k] = v;
  if (input.duty !== undefined && input.vout === undefined) q.vout = input.duty * q.vin;
  for (const k of [...POSITIVE, ...NON_NEGATIVE, "vout"]) if (typeof q[k] !== "number" || !Number.isFinite(q[k])) throw new ParamError(k, `${k} must be a number`);
  for (const k of POSITIVE) if (!(q[k] > 0)) throw new ParamError(k, `${k} must be positive`);
  for (const k of NON_NEGATIVE) if (!(q[k] >= 0)) throw new ParamError(k, `${k} must be zero or positive`);
  if (!(q.vout > 0)) throw new ParamError("vout", "vout must be positive");
  if (!MODULATORS.includes(q.modulator)) throw new ParamError("modulator", `modulator is one of ${MODULATORS.join(", ")}`);
  q.T = 1 / q.fsw;
  q.duty = q.vout / q.vin;
  if (!(q.duty < 1)) throw new ParamError("vout", "a buck needs vout below vin");
  if (q.duty > DMAX) throw new ParamError("vout", `vout/vin is ${q.duty.toFixed(3)}, above the duty ceiling ${DMAX}`);
  if (!(q.dt < q.T / 4)) throw new ParamError("dt", "the dead time must be shorter than a quarter of the period");
  return q;
}

// Whether the plant is the simulator's plant for a case of the M1 table (default case 0): the case's electrical parts and modulator,
// and an operating point its switches reach (commands.vin and commands.load, Vout 9 V). The page's badge and the corners depend on it.
export function isLabPlant(params, caseId = 0) {
  const c = getCase(caseId), ref = c.params, q = normalize(params, ref);
  const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);
  return q.modulator === ref.modulator && PARTS.every(k => near(q[k], ref[k])) && near(q.vout, ref.vout)
    && c.commands.vin.some(v => near(q.vin, v)) && c.commands.load.some(v => near(q.load, v));
}

// Which case of the M1 table matches params (0..30), or null if none does.
export function matchCasePlant(params) {
  for (const c of CASES) if (isLabPlant(params, c.case)) return c.case;
  return null;
}

// Gvd(s) in factored form: { gain, f0, q, fz (Hz, null with no ESR), zpk (rad/s), at(f) }.
export function gvdOf(q) {
  const Rs = q.rl + q.ron, R = q.load, ESR = q.esr;
  const w0 = Math.sqrt((R + Rs) / (q.L * q.C * (R + ESR)));
  const b1 = q.L + q.C * Rs * (R + ESR) + R * q.C * ESR;
  const Q = (R + Rs) / (w0 * b1), gain = q.vin * R / (R + Rs);
  const wz = ESR > 0 ? 1 / (q.C * ESR) : null;
  // 1 + s/(Q·ω0) + s²/ω0²: complex poles for Q > 1/2, two real ones below
  let p;
  if (Q > 0.5) { const re = -w0 / (2 * Q), im = w0 * Math.sqrt(1 - 1 / (4 * Q * Q)); p = [cx(re, im), cx(re, -im)]; }
  else { const d = w0 * Math.sqrt(1 / (4 * Q * Q) - 1); p = [cx(-w0 / (2 * Q) + d), cx(-w0 / (2 * Q) - d)]; }
  const zpk = { z: wz ? [cx(-wz)] : [], p, k: gain * w0 * w0 / (wz ?? 1) };
  return { gain, f0: w0 / (2 * Math.PI), q: Q, fz: wz ? wz / (2 * Math.PI) : null, zpk, at: f => evalZpk(zpk, cx(0, 2 * Math.PI * f)) };
}

// The valley of the inductor current in the ideal steady state, A: Iout − ΔI/2 with ΔI = (Vin − Vout)·D/(L·fsw). The lab's buck is synchronous: with the
// low side on, iL reverses instead of stopping, and the diodes block only if it reaches zero within a dead time. So a valley at or below zero is not
// discontinuous conduction and Gvd does not change order. What fails is the model's dead-time convention: δ = 1/2 + dt/(2·Ts), the delay τ and the steady
// duty D0 assume iL > 0 at both edges of the pulse, and near the sign change the response is nonlinear (PLANO §1, decision 12). 0.3608 A is the lab's.
export function valleyCurrent(q) {
  const iout = q.vout / q.load, ripple = (q.vin - q.vout) * q.duty / (q.L * q.fsw);
  return { iout, ripple, valley: iout - ripple / 2 };
}

// The operating point the simulator's plant cannot hold: the duty that gives Vout (the periodic steady state, losses and dead time included) is past the
// lab's ceiling of 0.9 or below 0 (buckPlant clamps there, and the model would describe a converter that is not at Vout).
export function steadyReachable(q) {
  const spec = { simulation: { fsw: q.fsw, dt: q.dt, vfs: 20, bits: 12, dmin: 0, dmax: DMAX }, plant: { L: q.L, RL: q.rl, C: q.C, ESR: q.esr, RON: q.ron } };
  try {
    const d = buckPlant({ spec, vin: q.vin, vref: q.vout, load: q.load, centre: q.modulator === "centred", quantize: false }).dss;
    return { duty: d, ok: Number.isFinite(d) && d > 1e-6 && d < DMAX - 1e-6 };
  } catch { return { duty: NaN, ok: true }; }   // a circuit that does not settle is steadyDuty's fallback, not a reason to refuse
}

// Warnings of the model's domain: [{ code, text, ... }].
//   reversal    the valley is at or below zero: the inductor current changes sign within the period (near: under 10 % of the load current)
//   unreachable the duty that holds Vout is past 0.9 (or below 0), so the converter cannot be at this operating point
export function domainWarnings(q) {
  const out = [], v = valleyCurrent(q);
  if (!(v.valley > 0)) out.push({ code: "reversal", valley: v.valley, ripple: v.ripple, iout: v.iout,
    text: `the inductor current changes sign within the period (valley ${v.valley.toFixed(3)} A, ripple ${v.ripple.toFixed(3)} A at ${v.iout.toFixed(3)} A out): the model's delay and duty assume iL > 0 at both edges, so the margins here may differ from the circuit's` });
  else if (v.valley < 0.1 * v.iout) out.push({ code: "near", valley: v.valley, ripple: v.ripple, iout: v.iout,
    text: `the inductor current's valley (${v.valley.toFixed(3)} A) is under 10 % of the load current (${v.iout.toFixed(3)} A): near the boundary where the current changes sign and the model's convention fails` });
  const s = steadyReachable(q);
  if (!s.ok) out.push({ code: "unreachable", duty: s.duty, text: `holding ${q.vout} V needs a duty above ${DMAX} (the model finds ${Number.isFinite(s.duty) ? s.duty.toFixed(3) : "none"}): the converter cannot be at this operating point` });
  return out;
}

// The plant of a parameter set. Returns { params, T, gvd, tau, delta, sampled, discrete, designAt, exactAt, lab, warnings }.
//   designAt(f)  Gvd(j2πf)·e^{−j2πfτ}, the design view's plant       exactAt(f)  the sampled plant's response, the verdict's
// The fields input leaves out are the case's (caseParams(caseId)): { caseId: 1, params: {} } is case 1's plant at its initial operating point.
export function plantFrom(input, { caseId = 0 } = {}) {
  const q = normalize(input, getCase(caseId).params), T = q.T;
  const gvd = gvdOf(q);
  const centred = q.modulator === "centred";
  const tau = centred ? 1.5 * T + q.dt / 2 : trailingDelay(q.duty, T);
  const delta = centred ? 0.5 + q.dt / (2 * T) : q.duty;
  const sampled = sampledPlant("buck", { L: q.L, R: q.rl + q.ron, C: q.C, ESR: q.esr }, { vin: q.vin, r: q.load, duty: delta }, T);
  const discrete = discreteTf({ Phi: sampled.Phi, Gamma: sampled.Gamma, C: sampled.Cy, D: 0, T }, T, 1);
  const exact = zResponse(discrete, T);
  return {
    params: q, T, gvd, tau, delta, sampled, discrete,
    designAt: f => { const g = gvd.at(f), e = cexpj(-2 * Math.PI * f * tau); return cx(g.re * e.re - g.im * e.im, g.re * e.im + g.im * e.re); },
    gvdAt: gvd.at,
    exactAt: exact,
    stageAt: f => stageAt({ L: q.L, R: q.rl + q.ron, C: q.C, ESR: q.esr }, q.vin, q.load, f),   // the unfactored circuit, as converter.js writes it
    lab: isLabPlant(q, caseId),
    caseId,
    warnings: domainWarnings(q),
  };
}

// The duty that holds Vout at the operating point, as the lab's plant finds it (the switched circuit's periodic steady state with the dead time and the
// losses, with the modulator's pulse): 0.3870 for the lab's buck, centred (the ideal Vout/Vin is 0.375). Falls back to Vout/Vin when the circuit does not
// settle, with { ideal: true }.
export function steadyDuty(input) {
  const q = normalize(input);
  const spec = { simulation: { fsw: q.fsw, dt: q.dt, vfs: 20, bits: 12, dmin: 0, dmax: DMAX }, plant: { L: q.L, RL: q.rl, C: q.C, ESR: q.esr, RON: q.ron } };
  try {
    const d = buckPlant({ spec, vin: q.vin, vref: q.vout, load: q.load, centre: q.modulator === "centred", quantize: false }).dss;
    if (Number.isFinite(d) && d > 0 && d < 1) return { duty: d, ideal: false };
  } catch { /* falls to the ideal duty */ }
  return { duty: q.duty, ideal: true };
}
