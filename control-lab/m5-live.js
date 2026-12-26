// M5, "the aeropendulum": the bench live, one sample period at a time, with no page in it (tests/control_lab/test_m5_live.py runs it in node). The plant is
// m5-plant.js's and the order of a period is m5-sim.js's runWith, so a run with no hand on the arm and no change of an input gives runWith's record. It is for
// exploring: nothing here enters a delivery, a run of m5-sim.js or F2.
//
// Every event belongs to a sample, never to a frame of the screen: the inputs of sample k act at t = k/FS, and the same inputs in the same order give the
// same run, however the caller groups them. Inside step(input), at sample k:
//   1. the hand: input.hold puts the arm at an angle, at rest (null: it is free, and one just let go starts from rest there); input.kick changes the speed at
//      once (an arm in the hand does not take it; at the sample it is let go, it does)
//   2. the sensors are read, with the arm where the hand left it. Their history goes on through it all: A1 is the difference of the readings, also of a jump
//   3. the command u of this period: input.command ("manual"), the PI-D below ("pid") or controller(ref, a0, a1) ("lua", the student's, as in runWith)
//   4. the plant advances one period with u, or with the u of the period before (config.delay = 1; at sample 0, u0, the command that holds theta0)
//
//   LIMIT                                    the samples of one run (120 s, m5-sim.js's MAX_SAMPLES): a step after them is an error
//   createLive(config, controller = null) →  { step(input) → frame, u0 }       controller: a function in the mode "lua", null in the others
// config, every key and no other: mode ("manual", "pid" or "lua"), theta0 (rad, 0 to 75°, at rest), mass (kg, 0.020 to 0.050: PARAMS.mMotor, the one at the tip),
//   delay (0 or 1), estimatorN (1 to 50), seed (1 to 2^31 − 1) and the switches noise, quantizer, deadzone and saturation (booleans)
// input, every key and no other, in all the modes: ref (rad, 0 to 85°), command (0 to 1), kp (1/rad, 0 to 1), ki (1/(rad·s), 0 to 3), kd (s/rad, 0 to 0.3),
//   anti (boolean, the PI-D's anti-windup), kick (rad/s, −2 to 2), hold (rad, −15° to 100°, or null)
// frame: { t, theta, omega, rotor, ref, a0, a1, u, ua, stop, saturated, held }, SI. The state and the sensors are at the sample, before the period; u is what
//   the controller wrote at it and ua what the plant applied during the period, after the limits; stop (the arm met a stop or was on one) and saturated (the
//   limits changed the command) are of the period.
// Errors: an input or a config out of its domain is an Error, and the run stays as it was. One of the controller (thrown as it came, with its property lua) or
//   a state that is not finite ends the run: the steps after it throw the same Error.
import { aeropendulum, FS, RAD, MAX_ESTIMATOR, DEFAULTS } from "./m5-plant.js";

export const LIMIT = 6000;

const SLACK = 1e-9;                   // rad: degrees turned into rad by another order of operations still fit the limits (as in m5-sim.js)
const FLAGS = ["noise", "quantizer", "deadzone", "saturation"];

const fail = why => { throw new Error(`m5-live: ${why}`); };
const number = (min, max, unit = "") => (v, k) => (typeof v === "number" && v >= min && v <= max ? v : fail(`${k} is a number from ${min} to ${max}${unit}`));
const whole = (min, max) => (v, k) => (Number.isInteger(v) && v >= min && v <= max ? v : fail(`${k} is a whole number from ${min} to ${max}`));
const flag = (v, k) => (typeof v === "boolean" ? v : fail(`${k} is true or false`));
const angle = (min, max) => (v, k) => {
  if (!(typeof v === "number" && v >= min - SLACK && v <= max + SLACK)) fail(`${k} is an angle from ${Math.round(min / RAD)}° to ${Math.round(max / RAD)}° (in rad)`);
  return Math.min(max, Math.max(min, v));
};
const reach = angle(DEFAULTS.thetaMin, DEFAULTS.thetaMax);

const CONFIG = {
  mode: v => (["manual", "pid", "lua"].includes(v) ? v : fail("mode is manual, pid or lua")),
  theta0: angle(0, 75 * RAD), mass: number(0.020, 0.050, " kg"), delay: whole(0, 1), estimatorN: whole(1, MAX_ESTIMATOR), seed: whole(1, 2147483647),
  ...Object.fromEntries(FLAGS.map(k => [k, flag])),
};
const INPUT = {
  ref: angle(0, 85 * RAD), command: number(0, 1), kp: number(0, 1), ki: number(0, 3), kd: number(0, 0.3), anti: flag, kick: number(-2, 2, " rad/s"),
  hold: (v, k) => (v === null ? null : reach(v, k)),
};

// A copy of the object with every field checked: the whole of it, before anything of the run changes
function checked(fields, given, name) {
  const keys = Object.keys(fields);
  if (given === null || typeof given !== "object") fail(`the ${name} is not an object`);
  if (!(Object.keys(given).length === keys.length && keys.every(k => Object.hasOwn(given, k)))) fail(`the ${name} has exactly ${keys.join(", ")}`);
  return Object.fromEntries(keys.map(k => [k, fields[k](given[k], k)]));
}

// The PI-D of m5-sim.js's example "pi-d", with the gains of each sample. The numbers of its hold() are the firmware's: they know the nominal mass and no other,
// so another one starts with a jump, as the example does. UD follows the switch, as the example's comment asks. Without the anti-windup the sum always goes on.
function piD(deadzone) {
  const UD = deadzone ? 0.08 : 0, RHO = 0.50995, Ts = 1 / FS;
  const balance = a => (a <= 0 ? 0 : UD + (1 - UD) * Math.sqrt(RHO * Math.sin(a)));
  let integ = null;
  return ({ ref, kp, ki, kd, anti }, y, velocity) => {
    const e = ref - y;
    if (integ === null) integ = balance(y) - kp * e;
    const u = kp * e + integ - kd * velocity;
    if (!(anti && ((u >= 1 && e > 0) || (u <= 0 && e < 0)))) integ = integ + ki * Ts * e;
    return u;
  };
}

export function createLive(config, controller = null) {
  const c = checked(CONFIG, config, "config");
  if (c.mode === "lua" ? typeof controller !== "function" : controller !== null) fail("the mode lua takes a controller, a function, and the others take none");
  const plant = aeropendulum({ params: { mMotor: c.mass }, theta0: c.theta0, estimatorN: c.estimatorN, seed: c.seed,
    switches: Object.fromEntries(FLAGS.map(k => [k, c[k]])) });
  const pid = piD(c.deadzone);
  const law = {
    manual: input => input.command,
    pid: (input, m) => pid(input, m.a0, m.a1),
    lua: (input, m) => { const out = controller(input.ref, m.a0, m.a1); return out !== null && typeof out === "object" ? out.d : out; },
  }[c.mode];
  let k = 0, pending = plant.u0, ended = null;

  function period(input) {
    plant.hold(input.hold);
    plant.kick(input.kick);
    const m = plant.sample();
    if (![m.theta, m.omega, m.rotor].every(Number.isFinite)) fail(`the state is not finite at sample ${k}: the command was too large`);
    const u = law(input, m);
    if (!(typeof u === "number" && Number.isFinite(u))) fail(`the controller gave ${u} at sample ${k}`);
    const applied = c.delay ? pending : u;
    pending = u;
    const { ua, touched } = plant.advance(applied);
    return { t: k++ / FS, theta: m.theta, omega: m.omega, rotor: m.rotor, ref: input.ref, a0: m.a0, a1: m.a1, u, ua,
      stop: touched, saturated: ua !== applied, held: input.hold !== null };
  }

  return {
    u0: plant.u0,
    step(given) {
      if (ended) throw ended;
      if (k >= LIMIT) fail(`the run has ended: ${LIMIT} samples at most`);
      const input = checked(INPUT, given, "input");
      try { return period(input); } catch (e) { ended = e; throw e; }
    },
  };
}
