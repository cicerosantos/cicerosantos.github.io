// The control lab's simulation of the buck, with no page in it: the worker calls it (lua-worker.js, op "simulate") and the tests run it in node.
//   runBuck({ makeController, src, spec, settings, events, knobs }) -> { packed, n, np, T, knobs, events, metrics, dss, mode, probeName }
// The code is a firmware's (prelude.lua): control(ref) reads the channels with analogRead(A0) (V(out)) and analogRead(A1) (the inductor's current) and writes the duty with
// pwmWrite, a register that starts at the plant's initial duty and holds its last value. The mode (commands.js MODES) is the code's own: reference(A1) is "current", the reference being
// the inductor's mean current in A; reference(A0), the default, is "voltage", the reference V(out)'s, in V, and it is the "cascade" (a tag, the plant and the metrics are the voltage's) when
// the code also read A1 in the run. The pulse is centred in all three (scenario.cpp's CENTRE = 1) and the ADC samples V(out) and iL at the period's start.
// In "current" the metrics and the reference are those of the iL samples; in the other two, of V(out)'s.
// makeController is lua-controller.js's (the worker has the host); spec is converters/buck/scenarios.json; knobs: { names, values } as the
// worker takes them. settings: { periods, seed } (the noise's seed). events: the student's changes
// of the plant, [{ k, key, value }]: at the start of period k the command key (vref, vin, load, quantize, noise) takes value, one of its two (commands.js):
// 5 V with the firmware's slew, 18 V with its slew, 4.5 ohm, the ADC's quantization off or on, its noise 0 or NOISE_SIGMA. The plant starts in the steady
// state of the initial values (9 V, 24 V, 9 ohm, quantizing, no noise). metrics is that of the whole record (summarize), the one a delivery file keeps.
// The result is packed in one Float64Array, to be transferred: per period (n of each) ref, y (what the ADC read), yc (V(out) at the
// sample, without noise), u (the duty register after control: what pwmWrite wrote last), ua (the duty applied in the period: saturated, one period late), yi (what the ADC read of iL),
// probe (the value of the signal the code gave to probe(name, value), NaN in a period without one: its name is the result's probeName); then per point (np of each) t, vout, il, duty.
// In "current" ref, y and yc are in A and are iL's.
import { simulate } from "./core/plant.js";
import { stepMetrics } from "./core/metrics.js";
import { buckPlant, referenceOf, view } from "./core/plants/buck.js";
import { COMMANDS, KEYS, STEP_KEYS, ON, MAX_EVENTS, NOISE_SIGMA, CURRENT, commandsFor, commandsOf, onOf, inMode } from "./commands.js";
import { caseSpec, hasCase } from "./cases.js";

const caseIdOf = (spec, caseId) => (caseId != null ? caseId : hasCase(spec?.caseId) ? spec.caseId : 0);
// The plant of a run: with an explicit caseId (the per-case flow) the case's own spec, whatever spec came with it, so the two cannot disagree;
// with no caseId (the legacy flow) the spec given.
const specOf = (spec, caseId) => {
  if (caseId == null) return spec;
  if (!hasCase(caseId)) throw new RangeError(`unknown case: ${caseId}`);
  return caseSpec(caseId);
};

export const MAX_PERIODS = 4000;
export const BAND = 0.02;          // the settling band, as stepMetrics' default

// the target of a step in the recorded scenarios: ["vref", 5] -> { vref: 5 }
export function targetsOf(spec) {
  const out = {};
  for (const s of spec.scenarios) if (Array.isArray(s.step) && !(s.step[0] in out)) out[s.step[0]] = s.step[1];
  return out;
}

export { NOISE_SIGMA };
export { STEP_KEYS, KEYS, COMMANDS, MAX_EVENTS };

// Events from the steps of the old kind: all the steps that are on, at the period k0 (for tests)
export const stepEvents = (steps, k0, caseId = 0) => STEP_KEYS.filter(key => steps[key]).map(key => ({ k: k0, key, value: onOf("voltage", caseId)[key] }));

// The events as they are good for a record of n periods: { k (1 .. n-1, the period whose start the change comes at), key, value }, in time order, at most
// MAX_EVENTS, a value that is one of the key's two (commands.js). Anything else is left out.
export function cleanEvents(events, n = MAX_PERIODS, mode = "voltage", caseId = 0) {
  if (!Array.isArray(events)) return [];
  const commands = commandsOf(mode, caseId);
  const ok = e => e && typeof e === "object" && Number.isInteger(e.k) && e.k >= 1 && e.k < n && KEYS.includes(e.key) && commands[e.key].includes(e.value);
  return inMode(events.filter(e => e && typeof e === "object"), mode, caseId).filter(ok).slice(0, MAX_EVENTS).map(e => ({ k: e.k, key: e.key, value: e.value })).sort((a, b) => a.k - b.k);
}

// The plant, the reference and the events for a set of settings and a mode. The plant starts in the steady state of the initial commands (case 0: 9 V, 24 V, 9 ohm; in
// "current", the one whose iL sample is the initial reference of the case).
export function scenarioOf(spec, settings, events = [], mode = "voltage", { centre = true, caseId } = {}) {
  const cid = caseIdOf(spec, caseId), cmd = commandsFor(cid);
  const T = 1 / spec.simulation.fsw, d = spec.defaults, current = mode === "current";
  const n = Math.min(MAX_PERIODS, Math.max(2, Math.round(settings.periods)));
  const evs = cleanEvents(events, n, mode, cid);
  const plant = buckPlant({ spec, vin: d.vin, vref: d.vref, iref: cmd.iref[0], initial: current ? "il" : "vo", load: d.load, vinSlew: d.vinSlew, events: evs,
                            noise: cmd.noise[0], quantize: cmd.quantize[0], adcI: CURRENT.adcI, centre });
  const ref = referenceOf({ vref: current ? cmd.iref[0] : d.vref, events: evs, slew: current ? CURRENT.irefSlew : d.slew, T, n });
  return { plant, ref, n, T, events: evs, mode, caseId: cid };
}

// The last step of the plant before the period m: { k, keys } of the step events that share the latest k with at least two periods of record after it, or null
export function lastChange(events, m) {
  const steps = events.filter(e => STEP_KEYS.includes(e.key));   // the ADC's own switches are not steps of the plant
  const k = steps.reduce((best, e) => (e.k <= m - 2 && e.k > best ? e.k : best), 0);
  return k ? { k, keys: steps.filter(e => e.k === k).map(e => e.key) } : null;
}

// The value a command had at the start of period k: the last event of its key up to k, else its initial value (commands.js)
export const commandAt = (events, key, k, mode = "voltage", caseId = 0) => events.reduce((v, e) => (e.key === key && e.k <= k ? e.value : v), commandsOf(mode, caseId)[key][0]);

// The periods the input takes to reach a step's value (the slew of scenarios.json), 0 for any other step: until then the disturbance is still coming
function rampPeriods(spec, events, change, T, caseId = 0) {
  if (!spec || !change.keys.includes("vin")) return 0;
  const to = commandAt(events, "vin", change.k, "voltage", caseId), from = commandAt(events, "vin", change.k - 1, "voltage", caseId), per = spec.defaults.vinSlew * 1e3 * T;   // V per period
  return per > 0 ? Math.ceil(Math.abs(to - from) / per) : 0;
}

// The metrics, on V(out) (on iL, in A, in the "current" mode) at the instants of the ADC's samples (the start of each period) without the noise, of the first m periods of the record (m: how far
// the record is shown; all of it for the delivery file), from the last step of the plant on. Everything is read as the step found it: the reference is the vref
// command in force at the step (a later command, or the end of the record, does not change what was measured). With a step of the reference: stepMetrics (the
// response of V(out)); with a disturbance only (input, load): the largest deviation from the reference and the time to stay within the band around it, which, as
// in stepMetrics, counts only if it takes at most half of the record after the step and only once the input's ramp is over and at least MIN_AFTER periods of record follow it (spec gives the slew); with no step yet:
// the error and the duty's range of the record. peakU is the largest duty applied, dutyMin and dutyMax its range. Numbers in V, s, % and duty (no unit).
// at: { k, keys } the step they refer to (null when none), for the page to say it.
const MIN_AFTER = 10;   // periods of record a step needs, after its ramp, before it can be said to have settled or recovered
// The band of the current mode's settling when the noise switch is on somewhere in the measured stretch (the author's rule, 2026-12-06): the clean sample of iL
// wanders in the steady state, because the reading's noise goes through the controller, so the 2 % band would hardly ever hold. The band widens to
// max(2 %, min(5 sd, 10 q)): sd the clean sample's standard deviation over the last 10 % of the stretch (where stepMetrics takes the final value), q the LSB of
// the current channel; the cap keeps an oscillating loop from widening the band until it counts as settled. With no noise the band is 2 %, unchanged.
const NOISE_SDS = 5, NOISE_LSBS = 10;
const noiseOnIn = (events, k0, m, caseId = 0) => commandAt(events, "noise", k0, "voltage", caseId) > 0 || events.some(e => e.key === "noise" && e.value > 0 && e.k > k0 && e.k < m);
function noiseFloor(yc) {
  const tail = yc.slice(-Math.min(yc.length, Math.max(2, Math.floor(yc.length / 10)))), mean = tail.reduce((s, v) => s + v, 0) / tail.length;
  const sd = Math.sqrt(tail.reduce((s, v) => s + (v - mean) ** 2, 0) / tail.length);
  const { gain, vfs, bits } = CURRENT.adcI, q = 2 * vfs / gain / (2 ** bits - 1);
  return Math.min(NOISE_SDS * sd, NOISE_LSBS * q);
}
export function summarize(out, { T, events, m = out.yc.length, spec = null, mode = "voltage", caseId }) {
  const cid = caseIdOf(spec, caseId);
  const change = lastChange(events, m), k0 = change ? change.k : 0, keys = change ? change.keys : [];
  const yc = out.yc.slice(k0, m), ua = out.ua.slice(k0, m), ref = commandAt(events, "vref", change ? k0 : Math.max(0, m - 2), mode, cid);
  const range = { dutyMin: Math.min(...ua), dutyMax: Math.max(...ua) };   // the duty applied from the step on
  const at = change;
  const early = yc.length < MIN_AFTER;   // too little record after the step to say it recovered: a few samples are all inside the band by default
  const noisy = mode === "current" && !!change && noiseOnIn(events, k0, m, cid), floor = noisy ? noiseFloor(yc) : 0;   // the widening, A
  if (keys.includes("vref")) {
    const r = stepMetrics({ y: yc, yc, u: ua, ref, Ts: T, band: BAND, floor });
    // the half-width used, A: the page says it beside the settling time; hidden: the overshoot (extreme - final, before the tail) is no larger than the band, so
    // the band hides it
    let band = {};
    if (noisy) {
      const half = Math.max(BAND * Math.abs(r.final - yc[0]), floor), before = yc.slice(0, Math.max(0, yc.length - Math.min(yc.length, Math.max(2, Math.floor(yc.length / 10)))));
      const over = before.length ? (r.final > yc[0] ? Math.max(...before) - r.final : r.final - Math.min(...before)) : 0;
      band = { band: half, bandHidesOvershoot: r.settled && over > 0 && over <= half };
    }
    return { kind: "step", mode, ...band, ...(early ? { ...r, settled: false, overshoot: null, settling: null, settlingSamples: null, settlingNote: r.settlingNote ?? "short" } : r), ...range, at };
  }
  const dev = yc.map(v => Math.abs(v - ref)), tol = Math.max(BAND * Math.abs(ref), floor), tail = Math.min(yc.length, Math.max(2, Math.floor(yc.length / 10)));   // as stepMetrics: never more than the record
  const final = yc.slice(-tail).reduce((s, v) => s + v, 0) / tail;
  let last = -1;
  dev.forEach((v, i) => { if (v > tol) last = i; });
  const ramp = change ? rampPeriods(spec, events, change, T, cid) : 0;
  const settled = last < yc.length - tail && Math.abs(final - ref) <= tol && (!keys.length || (last + 1 <= yc.length / 2 && yc.length >= ramp + MIN_AFTER));
  return { kind: keys.length ? "disturbance" : "none", mode, ...(noisy ? { band: tol } : {}), final, error: ref - final, deviation: Math.max(...dev), settled,
           settling: keys.length && settled ? (last + 1) * T : null, peakU: Math.max(...ua.map(Math.abs)), ...range, at };
}

// centre: false is the trailing edge, for the tests that hold the plant against the recorded frames of that firmware (never the page's)
export async function runBuck({ makeController, src, spec, caseId, settings, events = [], knobs, centre = true }) {
  const effectiveSpec = specOf(spec, caseId) ?? caseSpec(0), cid = caseIdOf(effectiveSpec, caseId);
  const fs = effectiveSpec.simulation.fsw;
  const { controller, knobs: declared, mode: refMode, setDuty, readsA1, probeName } = await makeController(src, { Ts: 1 / fs, fs, knobs });
  const sc = scenarioOf(effectiveSpec, settings, events, refMode, { centre, caseId: cid }), n = sc.n, plant = sc.plant;
  setDuty(plant.dss);   // the register starts at the duty of the initial steady state: a code that never writes runs open loop at it
  // control gets the reference and both of the ADC's readings, which it reads with analogRead (the call sets them in the Lua state): the plant's loop passes the one
  // the reference is of, the other comes from output(), which holds the readings until the period is advanced. They are kept for every period, and so is the probe's value.
  const yi = new Float64Array(n), probes = new Float64Array(n).fill(NaN);
  let k = 0;
  const call = r => {
    const s = plant.output();
    yi[k] = s.il;
    const answer = controller(r, s.vo, s.il);   // the register's value, or { d, p } when control called probe in this sample
    if (typeof answer === "number") { k++; return answer; }
    probes[k++] = answer.p;
    return answer.d;
  };
  const out = simulate({ plant: view(plant, refMode === "current" ? "il" : "vo"), controller: call, ref: i => sc.ref[i], Ts: sc.T, n, delay: 0, seed: settings.seed ?? 1 });
  const mode = refMode === "voltage" && readsA1() ? "cascade" : refMode;
  const tr = plant.trace, np = tr.t.length;
  const packed = new Float64Array(7 * n + 4 * np);
  [out.ref, out.y, out.yc, out.u, out.ua, yi, probes].forEach((a, i) => packed.set(a, i * n));
  [tr.t, tr.vout, tr.il, tr.duty].forEach((a, i) => packed.set(a, 7 * n + i * np));
  return { packed, n, np, T: sc.T, knobs: declared, events: sc.events, mode, probeName: probeName(), metrics: summarize(out, { T: sc.T, events: sc.events, spec: effectiveSpec, mode, caseId: cid }), dss: plant.dss };
}

// The packed result as named views
export function unpack({ packed, n, np }) {
  const at = (i, len, from) => packed.subarray(from + i * len, from + (i + 1) * len);
  return { ref: at(0, n, 0), y: at(1, n, 0), yc: at(2, n, 0), u: at(3, n, 0), ua: at(4, n, 0), yi: at(5, n, 0), probe: at(6, n, 0),
           t: at(0, np, 7 * n), vout: at(1, np, 7 * n), il: at(2, np, 7 * n), duty: at(3, np, 7 * n) };
}
