// M9, "from the digital twin to the kit": the plant, with no page in it (tests/control_lab/test_m9_plant.py runs it in node). It is the motor of the M3
// (m3-plant.js: the Pololu 25D MP 12 V, 46.85:1, with its encoder) behind the kit's driver, a DRV8871 with a current limit. The digital twin and the simulated
// kit are this one plant: the kit has more of its effects turned on. With the effects off it repeats the M3's run (the test says by how much); with the ripple on, the M3's with noise until a draw is cut.
//
// The labels are m3-plant.js's ("source", "derived", "estimated"). Nothing here was measured: the kit's own numbers come in the bench phase (plano-fase-8.md, 8B).
//
// The model, on the OUTPUT shaft (rad, rad/s), voltages at the armature, U = supply · u the commanded average voltage and s = sign(U):
//     E     = ω/K                                                  the back-EMF. K is in rad/s per volt and does not depend on the supply
//     v     = s·max(0, min(|U|, s·E + R·ilim))   and 0 for U = 0   the average voltage the driver applies, armed (D27, the regimes below)
//     v     = E                                                    disarmed: both inputs low, the bridge open, no current (D26)
//     i     = (v − E)/R                                            the average current (the PWM's ripple is not modelled)
//     τ·ω'  = −ω + K·(v + n − F)                 while ω ≠ 0       F = ±(running friction of that direction), n the torque ripple as a voltage
//     ω     = 0 and stays 0                      while the drive v + n is within the breakaway friction of its direction
//     θ'    = ω
// The limit holds the current only when the driver drives. All it can do is turn both low-side switches on, which is v = 0, the brake itself: so in a brake or a
// reversal the current goes to E/R, whatever the limit (D27). ilim is the AVERAGE current while the limit acts, below the trip level by part of the PWM's ripple
// (0.39 to 0.43 A for a trip of 0.45 A, with 1 to 3 mH: D27); null turns the limit off.
//
// The ripple moves with the shaft: at rest it changes the voltage at which the shaft starts, but never starts it with no drive, nor against the drive (the M3's
// noise can). The M3 has one friction for both directions and the same value at rest. Here the friction has a value per direction, a breakaway value for each (at
// least the running one), and a part that goes with the angle: waveAmp·sin(waveCycles·θ + wavePhase), added to both.
//
// A limit of the model: the ripple is a Gaussian draw cut at ±RIPPLE_LIMIT standard deviations, a draw beyond going to the limit (1 in 370; the deviation gets 0.25 %
// smaller). The bound on the speed at the end of a stop by command (m9-sim.js) needs it. How large a real motor's ripple gets was not measured.
//
// Integration. Over an interval with the command, the supply and the ripple held, each regime has a closed form:
//     "full"     v = U     ω goes exponentially to K·(U + n − F), with τ        (m3-plant.js advanceExact, the linear case)
//     "limited"  0 < |v| < |U|: the current is ilim, so the torque is constant and ω is a ramp, θ a parabola
//     "short"    v = 0 with a command against the motion: exponential, as with U = 0
//     "coast"    disarmed: only the friction, a ramp
// v is continuous in ω, so ω is monotonic in a regime and the instant it gets to the next one, or to 0, is solved for: the interval is cut there. There is no
// step size, and a sample of 5 ms takes one or two pieces. Only the friction by the angle has no closed form: there the friction is held over sub-steps, at
// the angle of their middle (second order; WAVE_STEP and its error are in the test).
//
// The firmware's side, once per sample (the encoder is read, the control runs, the command waits `delay` samples and goes to the PWM):
//     count  the encoder's, a whole number, 0 at the start; the shaft starts at `phase` of a count between two edges
//     a0     count · 2π/(cpr·gear), rad;   a1  the velocity by the difference over estimatorN samples of the nominal period (as in m3-plant.js)
//     jitter the sampling instants are k·Ts + a uniform draw in ±jitter (the first is at 0); the command changes at those instants too
//     pwmBits the duty in steps of 2^−bits (null: none);   minPulse: a command below it is 0 and above 1 − minPulse is 1, before the steps (D26, the firmware's rule)
//
//   PLANT_VERSION, MOTOR (each { value, unit, label, note }), DEFAULT_MOTOR (the plain numbers), DEFAULT_EFFECTS, RIPPLE_LIMIT, WAVE_STEP
//   motorOf(given) → the motor's parameters, checked, over DEFAULT_MOTOR;   effectsOf(given) → the same for the effects
//   constsOf(motor) → what move takes;   move(x, volts, armed, n, h, consts [, waveStep]): advances x = { omega, theta, drive, brake } by h seconds, in place
//   driverVolts(volts, omega, consts, armed) → v
//   kitPlant({ motor, effects, fs, estimatorN, seed }) → { sample, advance, setSupply, state, Ts, motor, effects }
import { advanceExact, derived, DEFAULTS, MAX_ESTIMATOR } from "./m3-plant.js";
import { rng } from "./core/rng.js";

export const PLANT_VERSION = 1;

const M3 = derived();
const item = (value, unit, label, note) => Object.freeze({ value, unit, label, note });
export const MOTOR = Object.freeze({
  K: item(M3.K, "rad/s per V", "derived", "m3-plant.js: the sheet's no-load speed over the voltage left by the friction (170 rpm, 12 V, 0.6 V)"),
  tau: item(DEFAULTS.tau, "s", "estimated", "m3-plant.js: 3.6 to 36 ms by the rotor's inertia, which the sheet does not give"),
  vPos: item(DEFAULTS.vDead, "V", "estimated", "m3-plant.js: the friction while the shaft turns to the positive side, as a voltage"),
  vNeg: item(DEFAULTS.vDead, "V", "estimated", "the same to the negative side, also a positive number"),
  breakPos: item(null, "V", "estimated", "the friction at rest to the positive side, at least vPos; null: equal to vPos"),
  breakNeg: item(null, "V", "estimated", "the friction at rest to the negative side, at least vNeg; null: equal to vNeg"),
  waveAmp: item(0, "V", "estimated", "the part of the friction that goes with the angle: its amplitude, up to the smaller of vPos and vNeg"),
  waveCycles: item(1, "per turn", "estimated", "how many times it repeats in one turn of the output"),
  wavePhase: item(0, "rad", "estimated", "its phase at the angle 0"),
  R: item(M3.R, "Ω", "derived", "m3-plant.js: 12 V over the sheet's stall current of 1.8 A"),
  supply: item(DEFAULTS.vSupply, "V", "source", "the supply's nominal voltage; the kit's is measured"),
  ilim: item(0.42, "A", "derived", "the average while the limit acts, for a trip at 25 % of the stall current (0.45 A): the kit's is to be measured (D27); null: no limit"),
});
export const DEFAULT_MOTOR = Object.freeze(Object.fromEntries(Object.entries(MOTOR).map(([k, p]) => [k, p.value])));
// The twin's: only the delay, which the student is told. ripple: standard deviation, V, before the cut; one draw per rippleHold seconds, whatever the sample rate
export const DEFAULT_EFFECTS = Object.freeze({ delay: 1, jitter: 0, pwmBits: null, minPulse: 0, ripple: 0, rippleHold: 0.005, phase: 0 });
export const RIPPLE_LIMIT = 3;                 // standard deviations: no draw of the ripple is beyond it
export const WAVE_STEP = 5e-4;                 // s: the longest sub-step with friction by the angle
const WAVE_TURN = 0.1;                         // rad of that friction's own phase: the other bound of the sub-step
const MAX_PIECES = 100000;
const TINY = 1e-12;                            // rad/s, and s: below these a rate of change at a regime's edge, or what is left after a stop, is rounding

const isNum = v => typeof v === "number" && Number.isFinite(v);
const wrong = why => new Error(`m9-plant: ${why}`);
const known = (given, defaults, what) => { for (const k of Object.keys(given)) if (!Object.hasOwn(defaults, k)) throw wrong(`${k} is not one of ${what}`); return { ...defaults, ...given }; };

export function motorOf(given = {}) {
  const p = known(given, DEFAULT_MOTOR, "the motor's parameters");
  p.breakPos ??= p.vPos;
  p.breakNeg ??= p.vNeg;
  for (const k of ["K", "tau", "R", "supply"]) if (!(isNum(p[k]) && p[k] > 0)) throw wrong(`${k} is a positive number`);
  for (const k of ["vPos", "vNeg", "waveAmp"]) if (!(isNum(p[k]) && p[k] >= 0)) throw wrong(`${k} is a number ≥ 0`);
  if (!(isNum(p.breakPos) && p.breakPos >= p.vPos && isNum(p.breakNeg) && p.breakNeg >= p.vNeg)) throw wrong("the friction at rest is at least the running one, in each direction");
  if (!(p.waveAmp <= Math.min(p.vPos, p.vNeg))) throw wrong("waveAmp is at most the smaller running friction");
  if (!(Number.isInteger(p.waveCycles) && p.waveCycles >= 1 && isNum(p.wavePhase))) throw wrong("waveCycles is a whole number from 1, and wavePhase a number");
  if (!(p.ilim === null || (isNum(p.ilim) && p.ilim > 0))) throw wrong("ilim is null or a positive number");
  return p;
}

export function effectsOf(given = {}) {
  const e = known(given, DEFAULT_EFFECTS, "the effects");
  if (![0, 1, 2].includes(e.delay)) throw wrong("delay is 0, 1 or 2 samples");
  if (!(e.pwmBits === null || (Number.isInteger(e.pwmBits) && e.pwmBits >= 1 && e.pwmBits <= 24))) throw wrong("pwmBits is null or a whole number from 1 to 24");
  if (!(isNum(e.minPulse) && e.minPulse >= 0 && e.minPulse < 0.5)) throw wrong("minPulse is from 0 to below 0.5");
  if (!(isNum(e.jitter) && e.jitter >= 0 && isNum(e.ripple) && e.ripple >= 0 && isNum(e.rippleHold) && e.rippleHold >= 1e-5)) throw wrong("jitter and ripple are numbers ≥ 0, and rippleHold at least 10 µs");
  if (!(isNum(e.phase) && Math.abs(e.phase) <= 0.5)) throw wrong("phase is from −0.5 to 0.5 of a count");
  return e;
}

// The motor's parameters as move uses them
export function constsOf(motor) {
  const p = motorOf(motor);
  return { K: p.K, tau: p.tau, R: p.R, reach: p.ilim === null ? Infinity : p.R * p.ilim, vPos: p.vPos, vNeg: p.vNeg, breakPos: p.breakPos, breakNeg: p.breakNeg,
    waveAmp: p.waveAmp, waveCycles: p.waveCycles, wavePhase: p.wavePhase, linear: { K: p.K, tau: p.tau, vDead: 0 } };
}

// The average voltage of the driver (D27's rule)
export function driverVolts(volts, omega, m, armed = true) {
  if (!armed) return omega / m.K;
  if (volts === 0) return 0;
  const s = Math.sign(volts);
  return s * Math.max(0, Math.min(Math.abs(volts), s * omega / m.K + m.reach));
}

function current(x, v, way, m) {                 // the largest currents of the interval: with the motion (or at rest) and against it
  const i = (v - x.omega / m.K) / m.R * way;
  if (i > x.drive) x.drive = i; else if (-i > x.brake) x.brake = -i;
}

// h seconds with the command (volts, signed), the state of the bridge and the ripple n held. x is changed in place; x.drive and x.brake grow to the largest current seen.
export function move(x, volts, armed, n, h, m, waveStep = WAVE_STEP) {
  const s = Math.sign(volts), high = m.K * (Math.abs(volts) - m.reach), low = -m.K * m.reach;      // the limit acts for low < s·ω < high
  let left = h;
  for (let piece = 0; left > 0; piece++) {
    if (piece === MAX_PIECES) throw wrong("an interval did not end");
    const w = x.omega, wave = m.waveAmp > 0;
    let v = driverVolts(volts, w, m, armed), way = Math.sign(w);
    if (w === 0) {
      const net = v + n, rest = net > 0 ? m.breakPos : m.breakNeg;
      way = Math.sign(net);
      if (way === 0 || way * v <= 0 || Math.abs(net) <= rest + (wave ? m.waveAmp * Math.sin(m.waveCycles * x.theta + m.wavePhase) : 0)) {
        current(x, v, Math.sign(v), m);
        return x;                                // held by the friction for the rest of the interval
      }
    }
    let span = left, friction = way > 0 ? m.vPos : m.vNeg;
    if (wave) {
      span = Math.min(left, waveStep, WAVE_TURN / (m.waveCycles * Math.abs(w) + TINY));
      friction += m.waveAmp * Math.sin(m.waveCycles * (x.theta + w * span / 2) + m.wavePhase);
    }
    const push = n - way * friction, rate = armed ? m.K * (v + push) - w : m.K * push, turn = Math.sign(rate);      // τ·ω'
    // The regime, and the speed where it ends in the sense in which ω goes: on an edge, the regime is the one ω goes into
    let ramp = !armed, edge = NaN, onEdge = false;
    if (armed && s !== 0 && m.reach < Infinity) {
      const e = s * w, to = s * turn;
      onEdge = e === high || e === low;
      if (e > high || (e === high && to > 0)) edge = to < 0 ? s * high : NaN;
      else if (e < low || (e === low && to < 0)) edge = to > 0 ? s * low : NaN;
      else { ramp = true; edge = s * (to > 0 ? high : low); }
    }
    current(x, v, way, m);
    if (turn === 0 || (onEdge && Math.abs(rate) < TINY)) { x.theta += w * span; left -= span; continue; }
    // the piece ends at 0 if the shaft gets there before the regime's end: there it stops, or starts to the other side
    if (way * turn < 0 && !(way * edge > 0)) edge = 0;
    const end = v + push, wInf = m.K * end;
    let hit = Infinity;
    if (edge === edge && edge !== w) {
      if (ramp) hit = (edge - w) * m.tau / rate;
      else if (turn * (wInf - edge) > 0) hit = m.tau * Math.log1p((w - edge) / (edge - wInf));
    }
    const dt = hit < span ? hit : span;
    if (ramp) { x.theta += w * dt + rate * dt * dt / (2 * m.tau); x.omega = w + rate * dt / m.tau; }
    else { const y = advanceExact(x, end, dt, m.linear, false); x.omega = y.omega; x.theta = y.theta; }
    if (hit <= span + TINY) x.omega = edge;      // at the end of the interval too: a speed left by the rounding would be a shaft that turns, with no friction at rest
    left = dt === left ? 0 : left - dt;
    v = driverVolts(volts, x.omega, m, armed);
    current(x, v, way, m);
  }
  return x;
}

// The kit, or the twin: call sample(), then advance(), once per period.
//   sample() → { t (the true instant, s), count, a0, a1, theta, omega }
//   advance(u, armed = true) → { ua (the duty on the PWM, after the delay and its steps), i (the current as this command starts), drive, brake (the largest in the period, A) }
//     disarmed: at once, with no delay; the commands that were waiting are dropped
//   setSupply(V): the supply's voltage from now on. K, the friction in volts and τ stay as they are
export function kitPlant({ motor, effects, fs = DEFAULTS.fs, estimatorN = 1, seed = 1 } = {}) {
  const p = motorOf(motor), fx = effectsOf(effects), m = constsOf(p), Ts = 1 / fs, N = estimatorN;
  if (!(isNum(fs) && fs > 0)) throw wrong("the sample rate is a positive number");
  if (!(Number.isInteger(N) && N >= 1 && N <= MAX_ESTIMATOR)) throw wrong(`estimatorN is a whole number from 1 to ${MAX_ESTIMATOR}`);
  if (!(fx.jitter < Ts / 2)) throw wrong("the jitter is less than half of the sample period");
  if (!Number.isInteger(seed)) throw wrong("the seed is a whole number");
  const ripple = rng(seed), clock = rng(seed + 0x5bd1e995);        // two streams: the ripple's is the M3's noise for the same seed
  // The instant of the ripple's draw d, in periods. The last digits of the product are rounding (three operations of half a digit each): within them of a whole number it is that
  // sample's own instant, k·Ts, so the two coincide by their index. The clock's variation is not in it: it is compared as it is, however small
  const perHold = fx.rippleHold * fs, instantOf = d => { const at = d * perHold, whole = Math.round(at); return Math.abs(at - whole) <= 2 * Number.EPSILON * at ? whole : at; };
  const cut = RIPPLE_LIMIT * fx.ripple, drawn = () => Math.max(-cut, Math.min(cut, ripple.gauss(fx.ripple)));
  const countOf = theta => Math.round(theta * DEFAULTS.gear / M3.qMotor + fx.phase), first = countOf(0);
  const x = { omega: 0, theta: 0, drive: 0, brake: 0 }, waiting = new Array(fx.delay).fill(0), history = new Array(N + 1).fill(0);
  let k = 0, shift = 0, supply = p.supply, draws = 0, n = 0;       // the ripple's draws so far: the next one is at instantOf(draws)
  const steps = fx.pwmBits === null ? 0 : 2 ** fx.pwmBits, least = Math.ceil(fx.minPulse * steps), most = Math.floor((1 - fx.minPulse) * steps);
  const pwm = u => {                             // the shortest pulse is a rule of the command (D26); then the PWM's step, none of them beyond the rule
    const d = Math.min(1, Math.abs(u)), way = Math.sign(u);
    if (d < fx.minPulse || d === 0) return 0;
    if (d > 1 - fx.minPulse) return way;
    return way * (steps ? Math.min(most, Math.max(least, Math.round(d * steps))) / steps : d);
  };
  return {
    motor: p, effects: fx, Ts, N,
    state: () => ({ omega: x.omega, theta: x.theta }),
    setSupply(v) { if (!(isNum(v) && v > 0)) throw wrong("the supply is a positive number"); supply = v; },
    sample() {
      const count = countOf(x.theta) - first, a0 = count * M3.qTheta;
      if (k > 0) { history.shift(); history.push(a0); }
      return { t: k * Ts + shift, count, a0, a1: (history[N] - history[0]) / (N * Ts), theta: x.theta, omega: x.omega };
    },
    advance(u, armed = true) {
      if (!isNum(u)) throw wrong(`the command is a finite number, not ${u}`);
      let ua = 0;
      if (armed) { waiting.push(u); ua = pwm(waiting.shift()); } else waiting.fill(0);
      const volts = supply * ua, next = fx.jitter > 0 ? fx.jitter * (2 * clock.uniform() - 1) : 0, i = (driverVolts(volts, x.omega, m, armed) - x.omega / m.K) / m.R;
      const end = Ts + next;
      x.drive = 0; x.brake = 0;
      if (fx.ripple === 0) move(x, volts, armed, 0, end - shift, m);
      else for (let t = shift; t < end;) {       // t: from k·Ts, so that a long run does not take the clock's digits
        let change = (instantOf(draws) - k) * Ts;
        for (; change <= t; change = (instantOf(draws) - k) * Ts) { n = drawn(); draws++; }
        const to = Math.min(change, end);
        move(x, volts, armed, n, to - t, m);
        t = to;
      }
      k++; shift = next;
      return { ua, i, drive: x.drive, brake: x.brake };
    },
  };
}
