// The plant's five commands the student flips while the record plays, with no page in it (sim.js, delivery.js and the page share it).
// Each has two values, the INITIAL one first (the plant starts in the steady state of the initial values: 9 V, 24 V, 9 ohm for case 0, the ADC quantizing, no noise)
// and the other. A change is an event { k, key, value }: at the start of period k the command takes value. The first three are the plant's steps (their
// second value is the target of the recorded scenarios, scenarios.json: a test holds them together); the other two are the ADC's.
import { caseCommands } from "./cases.js";

export const NOISE_SIGMA = 0.01;   // V, the ADC's noise when it is on (2 LSB of 20 V / 4095): a choice of the lab, not a measurement
export const COMMANDS = { vref: [9, 5], vin: [24, 18], load: [9, 4.5], quantize: [true, false], noise: [0, NOISE_SIGMA] };
export const KEYS = Object.keys(COMMANDS);
export const STEP_KEYS = ["vref", "vin", "load"];   // the changes the metrics refer to
export const MAX_EVENTS = 64;

// The control modes, chosen by the code (prelude.lua, sim.js): reference(A0), the default, is "voltage"; reference(A1) is "current"; "cascade" is a voltage code that also reads A1 with analogRead.
// In "current" the reference is the inductor's mean current, in A, so the reference lever is in A; in the other two it is V(out)'s, in V.
export const MODES = ["voltage", "current", "cascade"];
// The current mode's constants. The current channel is the reviewed one (12 bits, ±8.25 A: 0.2 V/A in a 1.65 V full scale, q = range/(2^N − 1) as the course's
// convention, sigma 8 mA); the reference's step is the author's decision (2026-12-06): 1 → 1.5 A, a step, in continuous conduction. Nothing else in the page,
// the plant or the files holds a copy of them.
export const CURRENT = {
  adcI: { gain: 0.2, vfs: 1.65, bits: 12, noise: 0.008 },   // the current's ADC: sense gain V/A, bipolar range ±vfs V (±8.25 A), bits, noise A rms (8 mA, about 2 LSB of 4 mA)
  iref: [1, 1.5],                                       // A: the reference in current mode, its initial value (the load's 1 A at 9 V) and the step's target
  irefSlew: 0,                                          // A/ms of the reference in current mode (0: a step, the firmware's slew being off)
};
// the value a lever's right position (on) stands for: the step applied, the quantization working, the noise added
export const ON = { vref: 5, vin: 18, load: 4.5, quantize: true, noise: NOISE_SIGMA };

// The commands and lever "on" values for a case of the M1 table (default case 0: identical to COMMANDS / CURRENT / ON).
export function commandsFor(caseId = 0) {
  if (caseId === 0) return { vref: COMMANDS.vref, vin: COMMANDS.vin, load: COMMANDS.load, iref: CURRENT.iref, quantize: COMMANDS.quantize, noise: COMMANDS.noise };
  return caseCommands(caseId);
}
// the commands and the lever's "on" values of a mode (and optional caseId)
export function commandsOf(mode = "voltage", caseId = 0) {
  const c = commandsFor(caseId);
  return { vref: mode === "current" ? c.iref : c.vref, vin: c.vin, load: c.load, quantize: c.quantize, noise: c.noise };
}
export function onOf(mode = "voltage", caseId = 0) {
  const c = commandsFor(caseId);
  return { vref: mode === "current" ? c.iref[1] : c.vref[1], vin: c.vin[1], load: c.load[1], quantize: true, noise: NOISE_SIGMA };
}
export const valueFor = (key, on, mode = "voltage", caseId = 0) => (on ? onOf(mode, caseId)[key] : commandsOf(mode, caseId)[key].find(v => v !== onOf(mode, caseId)[key]));
export const isOn = (key, value, mode = "voltage", caseId = 0) => value === onOf(mode, caseId)[key];
// Where each command stands at the start of period k, as a map of on / off: the last event of its key up to k, else the initial value
export function positionsAt(events, k, mode = "voltage", caseId = 0) {
  const cmd = commandsOf(mode, caseId);
  const on = Object.fromEntries(KEYS.map(key => [key, isOn(key, cmd[key][0], mode, caseId)]));
  for (const e of events) if (e.k <= k) on[e.key] = isOn(e.key, e.value, mode, caseId);
  return on;
}
// The events with the reference's values in the units of a mode (V, or A in "current"), position by position: a code that changes mode keeps the student's
// changes of the reference (its lever stays where it was). A value of neither unit is left as it is, for cleanEvents to drop.
export function inMode(events, mode, caseId = 0) {
  const c = commandsFor(caseId), volts = c.vref, amps = c.iref, to = commandsOf(mode, caseId).vref;
  return events.map(e => {
    if (e.key !== "vref") return e;
    const i = volts.indexOf(e.value) >= 0 ? volts.indexOf(e.value) : amps.indexOf(e.value);
    return i >= 0 ? { ...e, value: to[i] } : e;
  });
}

// The period a change made with the cursor at time t (s) comes at: the one after the cursor's, whose start is the next sampling instant
export const periodAfter = (t, T) => Math.floor(t / T + 1e-9) + 1;
// The events after flipping the lever of key at the period k (a change at the start of k): the changes after k are dropped, so is an earlier one of the
// same key at k itself, and the new one is the other value of where the command stood, unless that is the value it had before k (no event then). Null when there is no record left after k (periods: its length).
export function flipped(events, key, k, periods, mode = "voltage", caseId = 0) {
  if (k >= periods - 1) return null;
  const kept = events.filter(e => e.k <= k && !(e.k === k && e.key === key));
  const value = valueFor(key, !positionsAt(events, k, mode, caseId)[key], mode, caseId);
  // a flip back to what the command was before k is no change: no event, so the note and the file do not show a step that is not there
  if (isOn(key, value, mode, caseId) !== positionsAt(kept, k - 1, mode, caseId)[key]) kept.push({ k, key, value });
  return kept.slice(-MAX_EVENTS);
}
