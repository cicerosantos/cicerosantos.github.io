// M3, "the DC motor": the virtual kit's plant, with no page in it (tests/control_lab/test_m3_motor.py runs it in node). A geared DC motor with a
// quadrature encoder on the motor's shaft, after the Pololu 25D metal gearmotor, MP 12 V, 46.85:1, with its 48 CPR encoder (notes/lab-controle/kits.md,
// section 2, which stays out of Git: so the numbers the plant uses are written here, each with its label, and PLANT_VERSION changes when one does).
//
// Labels: "source" is the manufacturer's sheet (Pololu 25D metal gearmotors, Rev 2.0, the 12 V MP 46.85:1 row); "derived" is a computation from source
// numbers, written next to it; "estimated" is a value the sheet does not give, chosen within the range kits.md gives, to be replaced by a measurement of
// the physical kit (F7). None of these is validated against hardware or QSPICE: they are the parameters a plausible prototype has (PLANO.md, decision 8).
//
// The model, on the OUTPUT shaft (rad, rad/s), with the input u the H bridge's normalized duty (the firmware's pwmWrite, in [-1, 1]):
//     V      = vSupply · sat(u)                                   the armature voltage, sat the clamp to [-1, 1] (switch "saturation")
//     vd     = V − vLoad(T_L) + n_k                               the net drive: the load torque as the armature voltage it takes, and the noise (switch "noise")
//     τ·ω'   = −ω + K·(vd − vDead·sgn(ω))           while ω ≠ 0   the dry friction (switch "deadzone"), as a voltage vDead against the motion
//     ω      = 0 and stays 0                         while |vd| ≤ vDead (stiction): the dead zone seen at standstill
//     θ'     = ω                                                   the position, the integrator
// With the switch "deadzone" off, vDead is 0 and the plant is linear: ω/V = K/(τs + 1), θ = ω/s. With it on, in steady state ω = K·(V − vDead) for
// V > vDead (the input dead zone of the textbooks), but a motor that slows down to 0 stops and sticks, as a real one does.
// K follows from the no-load point: K·(vSupply − vDead) = the no-load speed at 12 V, so the plant runs at the sheet's 170 rpm with the friction on.
//
// Integration. The input is held over each sample period (ZOH), so the net drive vd is constant over it and the solution is exact: the exponential
//     ω(t) = ω∞ + (ω0 − ω∞)·e^{−t/τ},   θ(t) = θ0 + ω∞·t + (ω0 − ω∞)·τ·(1 − e^{−t/τ}),   ω∞ = K·(vd − vDead·s)
// over the whole period when it is linear (the exact ZOH of the state space, core/ss.js zohExact gives the same Φ and Γ), and in exact sub-steps with the
// friction: the instant ω reaches 0 is solved for (t* = τ·ln((ω0 − ω∞)/(−ω∞))), the shaft stops there, and the rest of the period starts from rest (it stays
// stuck, or breaks away when |vd| > vDead). integrator "rk4" (core/rk4.js's scheme, `steps` sub-steps of the period, the friction's sign and stiction
// checked per sub-step) is only a cross-check of the exact one.
//
// The sensors (what the firmware reads, sampled at the period's start, before the controller runs):
//     A0 = the output angle the encoder gives: the counts (an integer, edges at the half steps: round(θ_motor / q_motor), q_motor = 2π/cpr) times
//          2π/(cpr·gear); with the switch "encoder" off, the true θ
//     A1 = the velocity the firmware estimates from A0: (A0_k − A0_{k−N})/(N·Ts), a moving window of N samples (N = 1: the simple difference); before the
//          run, the motor at rest at θ0 (so the first N estimates see a still history)
// The encoder sits on the motor's shaft and does not see the gearbox's backlash (not modelled). The noise is a Gaussian voltage, drawn once per period from
// core/rng.js's seeded generator (same seed, same run): the torque ripple of the brushes and the gears, as the voltage it takes [estimated].
//
//   PLANT_VERSION, PARAMS (each { value, unit, label, note }), DEFAULTS (the plain numbers), SWITCHES, derived(params) → { K, Kd, R, qMotor, qTheta, ... }
//   loadVolts(torque, params), stateSpace(params) → { A, B, C, D } (duty → [ω, θ]), advanceExact(state, vd, h, params, friction), advanceRk4(...)
//   motorPlant(options) → { reset, sample, advance, state, settleTime, params, switches, N, Ts }
//   velocityResponse(f, params) (continuous G(jω), duty → ω), sampledResponse(f, { params, fs, channel, estimatorN }) (what a correlation of samples measures)
//   velocityQuantum(params, fs, N): one count per window, as a velocity
import { rk4Step } from "./core/rk4.js";
import { rng } from "./core/rng.js";
import { zohExact } from "./core/ss.js";

export const PLANT_VERSION = 1;

const TWO_PI = 2 * Math.PI;
const RPM = TWO_PI / 60;

// The parameters with their provenance. Only these feed the model; derived() makes the rest.
export const PARAMS = Object.freeze({
  vSupply: Object.freeze({ value: 12, unit: "V", label: "source", note: "Pololu 25D MP 12 V: the nominal voltage; the H bridge's supply" }),
  noLoadSpeed: Object.freeze({ value: 170 * RPM, unit: "rad/s", label: "source", note: "170 rpm (±20 %) at the output, 12 V, no load (17.80 rad/s)" }),
  noLoadCurrent: Object.freeze({ value: 0.1, unit: "A", label: "source", note: "about 100 mA (±50 %) with the encoder; only in the cross-check R·I0 of vDead" }),
  stallCurrent: Object.freeze({ value: 1.8, unit: "A", label: "source", note: "extrapolated by the manufacturer; R = vSupply/stallCurrent" }),
  stallTorque: Object.freeze({ value: 64e-3 * 9.80665, unit: "N·m", label: "source", note: "64 kg·mm at the output, extrapolated (0.628 N·m): the load's scale" }),
  gear: Object.freeze({ value: 46.85, unit: "", label: "source", note: "the nominal ratio 46.85:1 (exact 46.8512 per kits.md: 0.003 % apart, not used)" }),
  cpr: Object.freeze({ value: 48, unit: "counts/rev", label: "source", note: "counts per revolution of the MOTOR shaft (both edges of both channels); 2248.8 at the output" }),
  tau: Object.freeze({ value: 0.020, unit: "s", label: "estimated", note: "mechanical time constant, no load; kits.md gives 3.6 to 36 ms from J_motor 1e-7 to 1e-6 kg·m² (rotor inertia not in the sheet): to be measured by a voltage step" }),
  vDead: Object.freeze({ value: 0.6, unit: "V", label: "estimated", note: "dry friction of the brushes and the gearbox, as the least voltage that turns the shaft; kits.md: 0.3 to 1 V; R·I0 = 0.67 V by the sheet's no-load current" }),
  noiseSigma: Object.freeze({ value: 0.2, unit: "V", label: "estimated", note: "standard deviation of the torque ripple as a voltage, one draw per sample period" }),
  fs: Object.freeze({ value: 200, unit: "Hz", label: "estimated", note: "the default sample rate; kits.md suggests 200 to 1000 Hz from the τ estimate" }),
});

// The plain numbers of PARAMS ({ vSupply: 12, ... }): the plant's parameters as the functions take them
export const DEFAULTS = Object.freeze(Object.fromEntries(Object.entries(PARAMS).map(([k, p]) => [k, p.value])));
// The four switches, all on by default except the noise (the page's panel turns each on and off)
export const SWITCHES = Object.freeze(["deadzone", "saturation", "encoder", "noise"]);
export const DEFAULT_SWITCHES = Object.freeze({ deadzone: true, saturation: true, encoder: true, noise: false });
export const MAX_ESTIMATOR = 50;

const isNum = v => typeof v === "number" && Number.isFinite(v);

// The parameters given over the defaults, every one a positive finite number (vDead and noiseSigma may be 0)
export function paramsOf(given = {}) {
  const p = { ...DEFAULTS, ...given };
  for (const k of Object.keys(DEFAULTS)) {
    const zeroOk = k === "vDead" || k === "noiseSigma";
    if (!(isNum(p[k]) && (zeroOk ? p[k] >= 0 : p[k] > 0))) throw new Error(`m3-plant: ${k} must be a ${zeroOk ? "finite number ≥ 0" : "positive finite number"}`);
  }
  if (!(p.vDead < p.vSupply)) throw new Error("m3-plant: vDead must be below vSupply");
  if (!Number.isInteger(p.cpr)) throw new Error("m3-plant: cpr is a whole number of counts");
  return p;
}

// The derived constants, each written as it is computed [derived]
export function derived(given) {
  const p = paramsOf(given);
  const K = p.noLoadSpeed / (p.vSupply - p.vDead);            // rad/s per V at the output: the no-load point with the friction on
  return {
    K,
    Kd: K * p.vSupply,                                          // rad/s per unit of duty (the plant's DC gain from u, without the friction)
    R: p.vSupply / p.stallCurrent,                             // Ω: 6.67, from the stall point (to be measured)
    deadFromCurrent: p.vSupply / p.stallCurrent * p.noLoadCurrent,   // V: R·I0, the cross-check of vDead (0.67 V)
    countsPerOutputRev: p.cpr * p.gear,                        // 2248.8
    qMotor: TWO_PI / p.cpr,                                    // rad of the motor shaft per count
    qTheta: TWO_PI / (p.cpr * p.gear),                         // rad of the output per count (0.16°)
    maxSpeed: K * (p.vSupply - p.vDead),                       // rad/s at u = 1 with the friction on: the no-load speed
    loadPerVolt: p.stallTorque / (p.vSupply - p.vDead),        // N·m of output torque per volt of drive it takes
  };
}

// The armature voltage a load torque at the output takes [derived]: the sheet's stall torque takes all of the drive left after the friction at 12 V,
// vLoad = (vSupply − vDead)·T/stallTorque, so that at u = 1 the stall torque stops the motor (with the friction on). Linear in T (the gearbox's efficiency
// taken as constant: kits.md shows that it is not, 47 to 74 % between the two points of the sheet).
export const loadVolts = (torque, given) => { const p = paramsOf(given); return (p.vSupply - p.vDead) * torque / p.stallTorque; };

// The linear plant in state space, input the duty u, state [ω, θ]: ω' = −ω/τ + (Kd/τ)·u, θ' = ω (the friction off, no load)
export function stateSpace(given) {
  const p = paramsOf(given), { Kd } = derived(p);
  return { A: [[-1 / p.tau, 0], [1, 0]], B: [Kd / p.tau, 0], C: [1, 0], D: 0 };
}

// The free exponential over h toward ω∞ (linear: no friction change inside)
function evolve(omega, theta, wInf, h, tau) {
  const g = -Math.expm1(-h / tau);                               // 1 − e^{−h/τ}, accurate for h ≪ τ
  return { omega: wInf + (omega - wInf) * (1 - g), theta: theta + wInf * h + (omega - wInf) * tau * g };
}

// One stretch of h seconds with the net drive vd (V) held, exactly: { omega, theta, stuck } (stuck: at rest at the end, held by the friction).
// friction false: linear. With friction, the shaft that reaches 0 stops at that instant and the rest of the stretch starts from rest.
export function advanceExact({ omega, theta }, vd, h, { K, tau, vDead }, friction) {
  let left = h, stuck = false;
  const fd = friction ? vDead : 0;
  for (let guard = 0; guard < 4 && left > 0; guard++) {
    if (fd > 0 && omega === 0) {
      if (Math.abs(vd) <= fd) { stuck = true; break; }       // stiction: held
      const s = Math.sign(vd);
      ({ omega, theta } = evolve(0, theta, K * (vd - s * fd), left, tau));
      left = 0; break;
    }
    const s = fd > 0 ? Math.sign(omega) : 0, wInf = K * (vd - s * fd);
    if (fd > 0 && s * wInf < 0) {
      // the friction wins: ω falls toward ω∞ of the other sign and reaches 0 at t*
      const tStar = tau * Math.log1p(-omega / wInf);
      if (tStar < left) {
        ({ theta } = evolve(omega, theta, wInf, tStar, tau));
        omega = 0; left -= tStar; continue;
      }
    }
    ({ omega, theta } = evolve(omega, theta, wInf, left, tau));
    left = 0;
  }
  return { omega, theta, stuck: stuck || (fd > 0 && omega === 0) };
}

// The cross-check: `steps` RK4 sub-steps (core/rk4.js), the friction as vDead·sgn(ω), a sub-step whose ω changes sign ending at rest, and stiction checked at rest
export function advanceRk4({ omega, theta }, vd, h, { K, tau, vDead }, friction, steps = 50) {
  const fd = friction ? vDead : 0, dt = h / steps;
  for (let i = 0; i < steps; i++) {
    if (fd > 0 && omega === 0 && Math.abs(vd) <= fd) continue;
    const s = fd > 0 ? (omega !== 0 ? Math.sign(omega) : Math.sign(vd)) : 0;
    const f = (x, v) => [(-x[0] + K * (v - s * fd)) / tau, x[0]];
    const [w, th] = rk4Step(f, [omega, theta], vd, dt);
    if (fd > 0 && omega !== 0 && Math.sign(w) !== Math.sign(omega)) { omega = 0; theta = th; }
    else { omega = w; theta = th; }
  }
  return { omega, theta, stuck: fd > 0 && omega === 0 };
}

// The plant. options: { params (over DEFAULTS), switches (over DEFAULT_SWITCHES), estimatorN (1..MAX_ESTIMATOR), fs (Hz) or Ts, seed, theta0, omega0,
// integrator ("exact" | "rk4"), steps (rk4's sub-steps) }.
//   reset({ seed }) back to the start
//   sample() → { a0, a1, theta, omega, counts }   the sensors at this sample (call once per period, before advance)
//   advance(u, torque = 0) → { ua, volts, vd, noise, stuck }   one period with the duty u held (ua: after the clamp; volts: vSupply·ua)
export function motorPlant({ params, switches = {}, estimatorN = 1, fs, Ts, seed = 1, theta0 = 0, omega0 = 0, integrator = "exact", steps = 50 } = {}) {
  const p = paramsOf(params), d = derived(p);
  const sw = { ...DEFAULT_SWITCHES, ...switches };
  for (const k of SWITCHES) if (typeof sw[k] !== "boolean") throw new Error(`m3-plant: the switch ${k} is true or false`);
  if (Object.keys(sw).length !== SWITCHES.length) throw new Error(`m3-plant: the switches are ${SWITCHES.join(", ")}`);
  if (!(Number.isInteger(estimatorN) && estimatorN >= 1 && estimatorN <= MAX_ESTIMATOR)) throw new Error(`m3-plant: estimatorN is a whole number from 1 to ${MAX_ESTIMATOR}`);
  const T = Ts ?? 1 / (fs ?? p.fs);
  if (!(isNum(T) && T > 0)) throw new Error("m3-plant: the sample period must be a positive finite number");
  if (!(isNum(theta0) && isNum(omega0))) throw new Error("m3-plant: theta0 and omega0 are finite numbers");
  if (integrator !== "exact" && integrator !== "rk4") throw new Error('m3-plant: integrator is "exact" or "rk4"');
  const consts = { K: d.K, tau: p.tau, vDead: p.vDead };
  const step = integrator === "exact" ? advanceExact : (x, vd, h, c, fr) => advanceRk4(x, vd, h, c, fr, steps);
  const N = estimatorN;
  let x, noise, history, at;
  const measure = theta => {
    if (!sw.encoder) return { a0: theta, counts: null };
    const counts = Math.round(theta * p.gear / d.qMotor);    // the motor shaft's angle in counts, edges at the half steps
    return { a0: counts * d.qTheta, counts };
  };
  const plant = {
    params: p, derived: d, switches: Object.freeze({ ...sw }), N, Ts: T,
    settleTime: 10 * p.tau,
    reset({ seed: s = seed } = {}) {
      x = { omega: omega0, theta: theta0 };
      noise = rng(s);
      const first = measure(theta0).a0;
      history = new Array(N + 1).fill(first);                  // A0 of the last N + 1 samples, oldest first: the motor still before the start
      at = 0;
    },
    sample() {
      const m = measure(x.theta);
      if (at > 0) { history.shift(); history.push(m.a0); }    // the first sample's A0 is already the history's last
      at++;
      return { a0: m.a0, a1: (history[N] - history[0]) / (N * T), theta: x.theta, omega: x.omega, counts: m.counts };
    },
    advance(u, torque = 0) {
      if (typeof u !== "number") throw new TypeError("m3-plant: the duty is a number");
      const ua = sw.saturation ? Math.min(1, Math.max(-1, u)) : u;
      const volts = p.vSupply * ua, n = sw.noise ? noise.gauss(p.noiseSigma) : 0;
      const vd = volts - loadVolts(torque, p) + n;
      const next = step(x, vd, T, consts, sw.deadzone);
      x = { omega: next.omega, theta: next.theta };
      return { ua, volts, vd, noise: n, stuck: next.stuck };
    },
    state: () => ({ ...x }),
  };
  plant.reset({ seed });
  return plant;
}

// ---- frequency responses of the linear plant (the friction off, or a point that never stops the shaft: there it is an offset) ----

const cx = (re, im) => ({ re, im });
const cmul = (a, b) => cx(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const cdiv = (a, b) => { const m = b.re * b.re + b.im * b.im; return cx((a.re * b.re + a.im * b.im) / m, (a.im * b.re - a.re * b.im) / m); };
export const dbOf = H => 20 * Math.log10(Math.hypot(H.re, H.im));
export const degOf = H => Math.atan2(H.im, H.re) * 180 / Math.PI;

// G(jω) of duty → ω: Kd/(jωτ + 1)
export function velocityResponse(f, given) {
  const p = paramsOf(given), { Kd } = derived(p);
  return cdiv(cx(Kd, 0), cx(1, TWO_PI * f * p.tau));
}

// What a correlation of samples at f measures, from the duty applied over each period (ZOH) to:
//   channel "omega": ω at the samples, C_ω(zI − Φ)⁻¹Γ (the exact ZOH of stateSpace: Kd(1 − a)/(z − a), a = e^{−T/τ});
//   channel "a1": the firmware's estimate (θ_k − θ_{k−N})/(N·T), C_θ(zI − Φ)⁻¹Γ·(1 − z^{−N})/(N·T) (encoder quantization aside).
// z = e^{j2πfT}. The integrator's pole at z = 1 and the window's zero there cancel; f > 0.
export function sampledResponse(f, { params, fs, channel = "a1", estimatorN = 1 } = {}) {
  const p = paramsOf(params), T = 1 / (fs ?? p.fs);
  if (!(isNum(f) && f > 0 && f < 0.5 / T)) throw new Error("m3-plant: the frequency is in (0, fs/2)");
  const { Phi, Gamma } = zohExact(stateSpace(p), T);
  const z = cx(Math.cos(TWO_PI * f * T), Math.sin(TWO_PI * f * T));
  // x_{k+1} = Φx_k + Γu_k with Φ = [[a, 0], [b, 1]]: Ω/U = Γ_ω/(z − a), and (z − 1)·Θ = b·Ω + Γ_θ·U
  const a = Phi[0][0], b = Phi[1][0];
  const w = cdiv(cx(Gamma[0], 0), cx(z.re - a, z.im));
  const thFull = cdiv(cx(b * w.re + Gamma[1], b * w.im), cx(z.re - 1, z.im));
  if (channel === "omega") return w;
  if (channel === "theta") return thFull;
  if (channel !== "a1") throw new Error('m3-plant: channel is "omega", "theta" or "a1"');
  const N = estimatorN, zN = cx(Math.cos(-TWO_PI * f * T * N), Math.sin(-TWO_PI * f * T * N));
  const win = cx((1 - zN.re) / (N * T), -zN.im / (N * T));
  return cmul(thFull, win);
}

// One count per window of N samples, as a velocity: the estimate's step (rad/s); 0.559 rad/s at 200 Hz with N = 1
export const velocityQuantum = (given, fs, N = 1) => { const p = paramsOf(given); return derived(p).qTheta / (N / (fs ?? p.fs)); };
