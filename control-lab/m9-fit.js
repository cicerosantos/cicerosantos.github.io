// M9, "from the digital twin to the kit": the twin's parameters from a record of voltage steps, and the prediction of a record kept aside. No page and no Lua in it
// (tests/control_lab/test_m9_fit.py runs it in node). It reads what a firmware records, the counts and the duty, and the measured supply: never the true motor.
//
// The model fitted is the twin itself (m9-plant.js move, exact over each sample), driven by the record's own duty: volts = u · measured, `delay` samples later, from rest.
// Free: K, τ and the friction of each direction. Given: the current limit and R, the twin's, which the student does not measure.
//
// What is made small is the difference of the angle over a window (20 ms), measured less model, over the whole record: that is a speed. The angle itself adds up the torque
// ripple from the start, and its fit puts that wandering into τ. The minimum is found by Levenberg-Marquardt, with derivatives by differences, from a start read in the
// record: K and the frictions by a straight line through the speeds at the end of the steps, τ by the best of a few values. No draw anywhere: same record, same answer.
//
//   fitMotor(log, { measured, bounds, delay, window, limit }) → { ok: true, K, tau, vPos, vNeg, rms, iterations, repeats, spread }  or  { ok: false, why, detail }
//     log: m9-sim.js logOf's { n, Ts, count, u, flags };   bounds: the record's repetitions, [[k0, k1], ...], each one from rest (null: one)
//     rms: of the residual, rad/s;   repeats: the same fit of each repetition by itself, from a start of its own: a repetition that does not tell the parameters is
//     { ok: false, why, detail };   spread: { K: [least, greatest], ... } over the repetitions that tell each one, null with fewer than two. It tells how far the
//     fits differ, not where the true value is
//     vNeg (or vPos) is null when the samples have no steady step that turns the shaft to that side: a friction that was not seen is not guessed. What a command to that
//     side does hangs on it, so the fit leaves out those samples, until the shaft is at rest again
//   WHY: the reasons of a refusal
//     "record"  not a log, of no samples, or not of whole counts     "short"    less than MIN_TIME, or than two windows, of it or of a repetition     "counter"  the count got to the end of 16 bits
//     "jump"    a change of count no shaft of this motor makes in a sample     "still"  the shaft did not turn     "sign"  it turned against the voltage
//     "levels"  no direction has two steps at which it turned steadily, so K and the friction cannot be told apart
//     "bound"   the best τ is at an end of its range     "unsettled"  the search did not end
//     of refitOne alone:  "rate"  not the sample period of the twin's run     "command"  not its references, or longer     "interrupted"  the bridge or the controller not as in it, a fault or a late loop
//     and its "record" is m9-criteria.js's: all five columns, as m9-log.js takes them, and no command with the bridge off
//     "flat"  no value of the parameter changes the twin's run     "cancelled"
//   plateaus(log, { measured, delay }) → [{ k0, k1, volts, speed }]: the steps long enough to read a steady speed (rad/s), over the second half of each
//   predict(motor, log, { measured, bounds, delay, limit }) → Float64Array, the model's angle in counts (not rounded), from the record's duty alone
//   residual(motor, log, options) → { speed (Float64Array, rad/s: measured less model over the window that ends at each sample), rms }
//
//   refitOne({ twin, which, logs, measured, run, progress, cancelled }) → Promise<{ ok: true, twin, before, after, edge } | { ok: false, why, detail, at }>      at: the index of the run that is refused, or null
//     ONE parameter of the twin again, from one or two runs of one closed-loop profile: the value with which the twin's own run, in the same loop, has the least sum of the squares of the
//     difference of the counts, over all the runs, from the start to the last sample of the loop. The other parameters stay. No draw: same records, same answer
//     A run is looked at by the criteria's own rules (m9-criteria.js faultOf), the twin's run being the profile: its values and its state in every sample, the coast at the end too; its references,
//     a fault and a late loop where the distance is taken, up to the last sample of the loop. So a firmware may be stopped in the coast. Two copies of one run are not told: m9-criteria.js sameRun is
//     twin: { K, tau, vPos, vNeg, ... } (m9-plant.js motorOf's);   which: a key of REFIT;   measured: the supply, V, or a list with each run's
//     run(motor) → the twin's record (m9-sim.js logOf's) or a promise of it, with a controller that starts from zero each time; motor.supply is the measured one. So this file runs neither
//       the simulator nor Lua:  motor => logOf(runWith({ controller: speedPi(gains), profile, motor }))   or   async motor => logOf(await runLua({ makeController, src, knobs, profile, motor }))
//       What it throws goes through (an error of the student's code). So do the caller's own mistakes, as in the rest of this file: the promise is rejected
//     before, after: the rms of the difference, counts, with the twin as given and as returned; after is never the larger: when no value tried is better, the twin comes back as it was
//     edge: "low" or "high" when the value is at that end of the range, or within half a step of the first look from it (6 % of τ, 4 % of K, 0.06 V): the parameter alone may not explain
//       the runs, or its value is out of the range. Else null
//     progress({ done, total }) is called before each step of the search, and cancelled() is asked then, after a turn of the event loop, so that a worker hears the message; and once more, after
//       another turn, when the last step is done: nothing is given back as good after a cancel
//   REFIT: { tau, K, vPos }, each with its range. Not vNeg: the sessions' runs go up alone, so they do not tell it
import { constsOf, motorOf, move, DEFAULT_MOTOR } from "./m9-plant.js";
import { derived } from "./m3-plant.js";
import { faultOf, isRecord, planFrom, strayAt } from "./m9-criteria.js";

const COUNT = derived().qTheta;                // rad of the output per count
export const WHY = Object.freeze(["record", "short", "counter", "jump", "still", "sign", "levels", "bound", "unsettled", "rate", "command", "interrupted", "flat", "cancelled"]);
export const DEFAULT_OPTIONS = Object.freeze({ measured: DEFAULT_MOTOR.supply, bounds: null, delay: 1, window: 0.020, limit: Object.freeze({ R: DEFAULT_MOTOR.R, ilim: DEFAULT_MOTOR.ilim }) });
export const MIN_TIME = 0.5;                   // s
export const COUNTER_END = 32767;              // the pulse counter's 16 bits
export const TAU_RANGE = Object.freeze([5e-4, 0.2]);      // s
const MAX_SPEED = 60;                          // rad/s at the output: over three times the no-load speed, so a larger change of count is a fault of the record
const STILL = 20;                              // counts
const TURNING = 0.3;                           // rad/s: a step slower than this does not count as one at which the shaft turned
const PLATEAU = 0.15;                          // s: the shortest step a steady speed is read from
const APART = 0.5;                             // V between two levels
const REST = 0.05;                             // s without a change of the count: the shaft is at rest
const FRICTION_MAX = 6;                        // V
const TAU_STARTS = Object.freeze([0.003, 0.006, 0.012, 0.024, 0.048]);
const STEPS = Object.freeze([1e-5, 1e-4, 1e-4, 1e-4]);     // of ln K, ln τ, and the frictions (V), for the derivatives
const MAX_ITERATIONS = 60;

const isNum = v => typeof v === "number" && Number.isFinite(v);
const wrong = why => new Error(`m9-fit: ${why}`);
function optionsOf(given = {}) {
  const o = { ...DEFAULT_OPTIONS, ...given };
  for (const k of Object.keys(o)) if (!Object.hasOwn(DEFAULT_OPTIONS, k)) throw wrong(`${k} is not an option`);
  if (!(isNum(o.measured) && o.measured > 0)) throw wrong("the measured supply is a positive number");
  if (![0, 1, 2].includes(o.delay)) throw wrong("delay is 0, 1 or 2 samples");
  if (!(isNum(o.window) && o.window > 0)) throw wrong("the window is a positive number of seconds");
  return o;
}
const boundsOf = (log, o) => {
  const bounds = o.bounds ?? [[0, log.n]];
  if (!(Array.isArray(bounds) && bounds.length && bounds.every(([a, b], i) => Number.isInteger(a) && Number.isInteger(b) && a >= (i ? bounds[i - 1][1] : 0) && b > a && b <= log.n))) throw wrong("the bounds are pairs of samples, in order, inside the record");
  return bounds;
};
const lagOf = (log, o) => Math.max(1, Math.round(o.window / log.Ts));

// The model's angle, in counts, over the bounds: each part starts at rest at the measured count of its first sample
function angles(p, log, o, bounds, out) {
  const m = constsOf({ K: p.K, tau: p.tau, vPos: p.vPos ?? p.vNeg, vNeg: p.vNeg ?? p.vPos, R: o.limit.R, ilim: o.limit.ilim }), { u, flags, Ts, count } = log;
  for (const [k0, k1] of bounds) {
    const x = { omega: 0, theta: 0, drive: 0, brake: 0 };
    for (let k = k0; k < k1; k++) {
      out[k] = count[k0] + x.theta / COUNT;
      const from = k - o.delay;
      move(x, from >= 0 ? u[from] * o.measured : 0, !flags || (flags[k] & 1) === 1, 0, Ts, m);
    }
  }
  return out;
}
export function predict(motor, log, options) {
  const o = optionsOf(options);
  return angles(motor, { ...log, count: new Float64Array(log.n) }, o, boundsOf(log, o), new Float64Array(log.n));
}
// Measured less model, of the difference of the angle over `lag` samples, in counts; 0 in the first ones of each part
function differences(y, log, lag, bounds, out) {
  const { count } = log;
  for (const [k0, k1] of bounds) for (let k = k0; k < k1; k++) out[k] = k < k0 + lag ? 0 : count[k] - count[k - lag] - y[k] + y[k - lag];
  return out;
}
export function residual(motor, log, options) {
  const o = optionsOf(options), bounds = boundsOf(log, o), lag = lagOf(log, o), scale = COUNT / (lag * log.Ts);
  const speed = differences(angles(motor, log, o, bounds, new Float64Array(log.n)), log, lag, bounds, new Float64Array(log.n)).map(v => v * scale);
  return { speed, rms: Math.sqrt(dot(speed, speed) / samplesOf(bounds, lag)) };
}
const samplesOf = (bounds, lag) => Math.max(1, bounds.reduce((s, [a, b]) => s + Math.max(0, b - a - lag), 0));
const dot = (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s += a[k] * b[k]; return s; };

export const plateaus = (log, options) => steadyIn(log, optionsOf(options), [0, log.n]);
function steadyIn(log, o, [start, end]) {
  const least = Math.round(PLATEAU / log.Ts), found = [];
  for (let k0 = start; k0 < end;) {
    let k1 = k0 + 1;
    while (k1 < end && log.u[k1] === log.u[k0] && (!log.flags || log.flags[k1] === log.flags[k0])) k1++;
    const on = !log.flags || (log.flags[k0] & 1) === 1;
    if (on && k1 - k0 >= least) {
      // the command acts `delay` samples later; the last sample is read before the next one acts
      const a = Math.min(k1 - 1, Math.floor((k0 + k1) / 2) + o.delay), b = Math.min(end - 1, k1 - 1 + o.delay);
      found.push({ k0, k1, volts: log.u[k0] * o.measured, speed: (log.count[b] - log.count[a]) * COUNT / ((b - a) * log.Ts) });
    }
    k0 = k1;
  }
  return found;
}

// Why a record cannot be read, or null; then the start: K and the frictions by one slope and an intercept per direction, from the steps inside `parts` alone
function refuse(log, o) {
  const { n, Ts, count, u } = log ?? {};
  if (!(Number.isInteger(n) && n >= 1 && isNum(Ts) && Ts > 0 && count?.length === n && u?.length === n && (!log.flags || log.flags.length === n))) return ["record", "the log has n, Ts, and count and u of n samples, one at least"];
  for (let k = 0; k < n; k++) if (!(Number.isInteger(count[k]) && isNum(u[k]) && Math.abs(u[k]) <= 1)) return ["record", `sample ${k}: the count is a whole number and u is in [-1, 1]`];
  for (const [a, b] of boundsOf(log, o)) {
    if ((b - a) * Ts < MIN_TIME) return ["short", `${((b - a) * Ts).toFixed(2)} s: at least ${MIN_TIME} s`];
    if (b - a < 2 * lagOf(log, o)) return ["short", `${((b - a) * Ts).toFixed(2)} s: at least twice the window of ${o.window} s`];
  }
  for (let k = 0; k < n; k++) {
    if (Math.abs(count[k]) >= COUNTER_END) return ["counter", `sample ${k}: the count is ${count[k]}, the end of the 16-bit counter`];
    if (k > 0 && Math.abs(count[k] - count[k - 1]) * COUNT > MAX_SPEED * Ts) return ["jump", `sample ${k}: the count changes by ${count[k] - count[k - 1]} in one sample`];
  }
  return null;
}
function travel(log, [a, b]) {                   // counts, from the lowest to the highest
  let lo = log.count[a], hi = lo;
  for (let k = a + 1; k < b; k++) { lo = Math.min(lo, log.count[k]); hi = Math.max(hi, log.count[k]); }
  return hi - lo;
}
function startOf(log, o, parts) {
  const most = Math.max(0, ...parts.map(part => travel(log, part)));
  if (most < STILL) return { why: ["still", `the count changes by ${most} at most`] };
  const steps = parts.flatMap(part => steadyIn(log, o, part)).filter(s => Math.abs(s.volts) > 0 && Math.abs(s.speed) >= TURNING);
  if (steps.length && steps.filter(s => s.speed * s.volts < 0).length > steps.length / 2) return { why: ["sign", "the count goes down with a positive command"] };
  let top = 0, bottom = 0;
  const sides = {};
  for (const way of [1, -1]) {
    const own = steps.filter(s => s.volts * way > 0 && s.speed * way > 0);
    if (!own.length) continue;
    const v = own.map(s => s.volts * way), w = own.map(s => s.speed * way), mv = v.reduce((a, b) => a + b) / v.length, mw = w.reduce((a, b) => a + b) / w.length;
    sides[way] = { mv, mw };
    if (Math.max(...v) - Math.min(...v) < APART - 1e-9) continue;      // the volts come back from a duty
    v.forEach((x, i) => { top += (x - mv) * (w[i] - mw); bottom += (x - mv) ** 2; });
  }
  if (!(bottom > 0)) return { why: ["levels", `at least two steps, ${APART} V apart, that turn the shaft to the same side`] };
  if (!(top > 0)) return { why: ["levels", "the speed does not grow with the voltage"] };
  const K = top / bottom, friction = side => (side ? Math.min(FRICTION_MAX, Math.max(0.02, side.mv - side.mw / K)) : null);
  return { K, vPos: friction(sides[1]), vNeg: friction(sides[-1]) };
}
// The parts without the samples that hang on a friction the record does not tell (null): from a voltage to that side on the motor until the shaft has been at rest for REST with
// no voltage on it. There the model starts again, from rest. The rest before that voltage says nothing: a short pulse leaves the shaft turning with no count yet. Nor does a count that
// stands still with any voltage on: the shaft may be starting. With no such rest, nothing more of the part is used
function knownParts(log, o, parts, { vPos, vNeg }, lag) {
  const { u, flags, count } = log, rest = Math.max(1, Math.round(REST / log.Ts)), kept = [];
  for (const [k0, k1] of parts) {
    let from = k0, same = 0, pushed = false;     // from: the start of the part that is open, or null;  same: periods in a row with 0 V on the motor and the same count;  pushed: a voltage was on in the last period
    for (let k = k0; k < k1; k++) {
      const v = k >= o.delay && (!flags || (flags[k] & 1) === 1) ? u[k - o.delay] : 0, unknown = (v > 0 && vPos === null) || (v < 0 && vNeg === null);
      same = k > k0 && !pushed && count[k] === count[k - 1] ? same + 1 : 0;
      pushed = v !== 0;
      if (unknown && from !== null) { kept.push([from, k]); from = null; } else if (!unknown && from === null && same >= rest) from = k;
    }
    if (from !== null) kept.push([from, k1]);
  }
  return kept.filter(([a, b]) => b - a >= 2 * lag);
}

// Gaussian elimination with the largest pivot
function solve(A, b) {
  const M = A.map((r, i) => [...r, b[i]]), n = b.length;
  for (let c = 0; c < n; c++) {
    let q = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[q][c])) q = r;
    [M[c], M[q]] = [M[q], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const g = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= g * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

// The search from a start { K, tau, vPos, vNeg } (null: a side that is not in the record). → { motor, sum, iterations, ended }
function search(start, log, o, bounds, lag) {
  const names = ["K", "tau", ...(start.vPos === null ? [] : ["vPos"]), ...(start.vNeg === null ? [] : ["vNeg"])], logs = 2;       // the first two by their logarithms
  const motorAt = p => ({ vPos: null, vNeg: null, ...Object.fromEntries(names.map((name, i) => [name, i < logs ? Math.exp(p[i]) : p[i]])) });
  const y = new Float64Array(log.n), at = (p, out) => differences(angles(motorAt(p), log, o, bounds, y), log, lag, bounds, out);
  const clip = p => p.map((v, i) => (i === 0 ? v : i === 1 ? Math.min(Math.log(TAU_RANGE[1]), Math.max(Math.log(TAU_RANGE[0]), v)) : Math.min(FRICTION_MAX, Math.max(0, v))));
  let p = clip(names.map((name, i) => (i < logs ? Math.log(start[name]) : start[name]))), r = at(p, new Float64Array(log.n)), sum = dot(r, r), damp = 1e-3, spare = new Float64Array(log.n);
  const J = names.map(() => new Float64Array(log.n));
  for (let it = 1; it <= MAX_ITERATIONS; it++) {
    names.forEach((_, j) => { const q = [...p]; q[j] += STEPS[j]; at(q, J[j]); for (let k = 0; k < log.n; k++) J[j][k] = (J[j][k] - r[k]) / STEPS[j]; });
    const H = J.map(a => J.map(b => dot(a, b))), g = J.map(a => -dot(a, r));
    let gain = 0;
    for (let tries = 0; tries < 12; tries++) {
      const d = solve(H.map((row, i) => row.map((v, j) => (i === j ? v * (1 + damp) + 1e-12 : v))), g), q = clip(p.map((v, i) => v + Math.max(-0.7, Math.min(0.7, d[i])))), trial = at(q, spare), s = dot(trial, trial);
      if (s < sum) { gain = (sum - s) / sum; spare = r; r = trial; p = q; sum = s; damp = Math.max(damp / 10, 1e-9); break; }
      damp *= 5;
    }
    if (gain < 1e-8) return { motor: motorAt(p), sum, iterations: it, ended: true };
  }
  return { motor: motorAt(p), sum, iterations: MAX_ITERATIONS, ended: false };
}

// The fit of the samples in `bounds` and of no other: { ok: true, K, tau, vPos, vNeg, rms, iterations } or a refusal
function fitIn(log, o, bounds) {
  const no = ([why, detail]) => ({ ok: false, why, detail }), lag = lagOf(log, o), length = parts => parts.reduce((s, [a, b]) => s + b - a, 0);
  let parts = bounds, start = startOf(log, o, parts);
  for (;;) {                                     // what is left out may take a direction's steps with it, and then its commands go too
    if (start.why) return no(start.why);
    const kept = knownParts(log, o, parts, start, lag);
    if (length(kept) === length(parts)) break;
    parts = kept; start = startOf(log, o, parts);
  }
  const sumAt = tau => { const r = differences(angles({ ...start, tau }, log, o, parts, new Float64Array(log.n)), log, lag, parts, new Float64Array(log.n)); return dot(r, r); };
  const tries = TAU_STARTS.map(tau => ({ tau, sum: sumAt(tau) })).sort((a, b) => a.sum - b.sum), f = search({ ...start, tau: tries[0].tau }, log, o, parts, lag);
  if (!f.ended) return no(["unsettled", `${f.iterations} iterations`]);
  if (f.motor.tau <= TAU_RANGE[0] * 1.001 || f.motor.tau >= TAU_RANGE[1] * 0.999) return no(["bound", `τ is at ${f.motor.tau} s`]);
  return { ok: true, ...f.motor, rms: Math.sqrt(f.sum / samplesOf(parts, lag)) * COUNT / (lag * log.Ts), iterations: f.iterations };
}
export function fitMotor(log, options) {
  const o = optionsOf(options), bad = refuse(log, o);
  if (bad) return { ok: false, why: bad[0], detail: bad[1] };
  const bounds = boundsOf(log, o), best = fitIn(log, o, bounds);
  if (!best.ok) return best;
  const repeats = bounds.length < 2 ? [] : bounds.map(([k0, k1]) => {
    // each repetition by itself: the samples before it are there only for the command that was waiting
    const a = Math.max(0, k0 - o.delay), own = { n: k1 - a, Ts: log.Ts, count: log.count.slice(a, k1), u: log.u.slice(a, k1), flags: log.flags?.slice(a, k1) };
    return fitIn(own, o, [[k0 - a, k1 - a]]);
  });
  const good = repeats.filter(f => f.ok), rangeOf = v => (v.length < 2 ? null : [Math.min(...v), Math.max(...v)]);
  const spread = good.length < 2 ? null : Object.fromEntries(["K", "tau", "vPos", "vNeg"].map(name => [name, best[name] === null ? null : rangeOf(good.map(f => f[name]).filter(v => v !== null))]));
  return { ...best, repeats, spread };
}

// ---- one parameter again, in the closed loop ----
const REFIT_POINTS = 25, REFIT_END = 0.004;    // the first look over the range; then half of its step, and half again, down to the last one above this (of the logarithm, or V)
const overLog = (from, to) => Object.freeze({ range: Object.freeze([from, to]), log: true });
export const REFIT = Object.freeze({ tau: overLog(0.004, 0.08), K: overLog(0.6, 4), vPos: Object.freeze({ range: Object.freeze([0, 3]), log: false }) });      // s; rad/s per V; V
const LOOP = 2;                                // m9-sim.js FLAGS
const breath = () => new Promise(go => setTimeout(go, 0));

// Why a run cannot be held against the twin's up to the sample `end`, or null
function unlike(log, model, end) {
  if (!isRecord(log)) return ["record", "n, Ts and the five columns, each value as m9-log.js takes it"];
  const bad = refuse(log, DEFAULT_OPTIONS);
  if (bad) return bad;
  const { n, Ts, ref } = log, plan = planFrom(model), stray = strayAt(log, plan, 0, Math.min(n, end));
  if (!(Math.abs(Ts / model.Ts - 1) <= 1e-9)) return ["rate", `${Ts} s between samples, and ${model.Ts} s in the twin's run`];
  if (stray >= 0) return ["command", `sample ${stray}: the reference is ${ref[stray]}, and ${plan[stray].ref} in the twin's run`];      // before the length: a run of another profile is that, and not a short one
  const why = faultOf(log, plan, { k0: 0, k1: end, beside: 0 });
  if (why) return [why, `${n} samples, and ${model.n} in the twin's run; the flags, and the commands with the bridge off, are looked at in all of them`];
  const most = travel(log, [0, end]);
  return most < STILL ? ["still", `the count changes by ${most} at most`] : null;
}
export async function refitOne({ twin, which, logs, measured, run, progress, cancelled } = {}) {
  if (!Object.hasOwn(REFIT, which)) throw wrong(`which is one of ${Object.keys(REFIT).join(", ")}`);
  if (!["K", "tau", "vPos", "vNeg"].every(k => isNum(twin?.[k]))) throw wrong("the twin has K, tau, vPos and vNeg");
  motorOf(twin);
  if (which === "vPos" && (twin.breakPos ?? null) !== null) throw wrong("the twin's friction at rest is its running one: breakPos is null");
  if (!(Array.isArray(logs) && (logs.length === 1 || logs.length === 2))) throw wrong("logs is a list of one or two runs");
  const supplies = Array.isArray(measured) ? measured : logs.map(() => measured);
  if (!(supplies.length === logs.length && supplies.every(v => isNum(v) && v > 0))) throw wrong("the measured supply is a positive number, or one for each run");
  if (typeof run !== "function") throw wrong("run is the function that gives the twin's record");
  const no = (why, detail, at = null) => ({ ok: false, why, detail, at }), kinds = [...new Set(supplies)], { range, log: inLog } = REFIT[which];
  const [low, high] = inLog ? range.map(Math.log) : range, valueAt = x => (inLog ? Math.exp(x) : x);
  let end = 0, bad = null;                     // end: of the loop, in samples
  const costOf = async value => {              // the sum of the squares over the runs, counts²
    let sum = 0;
    for (const supply of kinds) {
      const model = await run({ ...twin, [which]: value, supply });
      if (!(Number.isInteger(model?.n) && isNum(model.Ts) && [model.count, model.ref, model.flags].every(v => v?.length === model.n))) throw wrong("run gives a record: n, Ts, and count, ref and flags of n samples");
      if (end === 0) for (let k = 0; k < model.n; k++) if (model.flags[k] & LOOP) end = k + 1;
      if (end === 0) throw wrong("the twin's run has no closed loop");
      for (const [i, log] of logs.entries()) {
        if (supplies[i] !== supply) continue;
        const [why, detail] = bad ? [] : unlike(log, model, end) ?? [];
        if (why) bad = no(why, detail, i);
        if (bad) return NaN;
        for (let k = 0; k < end; k++) sum += (log.count[k] - model.count[k]) ** 2;
      }
    }
    if (!isNum(sum)) throw wrong("the twin's record has a count that is not a number");
    return sum;
  };
  const spacing = (high - low) / (REFIT_POINTS - 1), halves = [], seen = new Map();
  for (let h = spacing / 2; h > REFIT_END; h /= 2) halves.push(h);
  const total = 1 + REFIT_POINTS + 2 * halves.length;
  let done = 0, stopped = false, best = { x: NaN, sum: Infinity };
  const turn = async () => {                   // before each step; false: no more of them
    if (stopped) return false;
    progress?.({ done: done++, total });
    await breath();
    stopped = cancelled?.() === true;
    return !stopped;
  };
  const go = async at => {
    const x = Math.min(high, Math.max(low, at));
    if (!(await turn()) || seen.has(x)) return;
    const sum = await costOf(valueAt(x));
    seen.set(x, sum);
    if (sum < best.sum) best = { x, sum };     // the first of two equal ones stays
  };
  if (!(await turn())) return no("cancelled", null);
  const own = await costOf(twin[which]);
  if (bad) return bad;
  for (let j = 0; j < REFIT_POINTS; j++) await go(j === REFIT_POINTS - 1 ? high : low + j * spacing);
  const flat = new Set(seen.values()).size === 1;
  for (const h of flat ? [] : halves) { const { x } = best; await go(x - h); await go(x + h); }
  if (bad) return bad;
  await breath();                              // a cancel may have come while the last run was being made
  if (stopped || cancelled?.() === true) return no("cancelled", null);
  if (flat) return no("flat", `the twin's run is the same distance from the record with any ${which}`);
  // near an end, what the cost still changes by is the rounding of the counts, so the least one may stop just short of it: a τ below the sample period does
  const kept = own <= best.sum, x = kept ? (inLog ? Math.log(twin[which]) : twin[which]) : best.x, near = halves[0] * (1 + 1e-9), edge = x <= low + near ? "low" : x >= high - near ? "high" : null;
  const rms = sum => Math.sqrt(sum / (logs.length * end));
  return { ok: true, twin: kept ? { ...twin } : { ...twin, [which]: valueAt(best.x) }, before: rms(own), after: rms(Math.min(own, best.sum)), edge };
}
