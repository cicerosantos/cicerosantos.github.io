// The plant's five commands the student flips while the record plays, with no page and no imports (sim.js, delivery.js and the page share it).
// Each has two values, the INITIAL one first (the plant starts in the steady state of the initial values: 9 V, 24 V, 9 ohm, the ADC quantizing, no noise)
// and the other. A change is an event { k, key, value }: at the start of period k the command takes value. The first three are the plant's steps (their
// second value is the target of the recorded scenarios, scenarios.json: a test holds them together); the other two are the ADC's.
export const NOISE_SIGMA = 0.01;   // V, the ADC's noise when it is on (2 LSB of 20 V / 4095): a choice of the lab, not a measurement
export const COMMANDS = { vref: [9, 5], vin: [24, 18], load: [9, 4.5], quantize: [true, false], noise: [0, NOISE_SIGMA] };
export const KEYS = Object.keys(COMMANDS);
export const STEP_KEYS = ["vref", "vin", "load"];   // the changes the metrics refer to
export const MAX_EVENTS = 64;
// the value a lever's right position (on) stands for: the step applied, the quantization working, the noise added
export const ON = { vref: 5, vin: 18, load: 4.5, quantize: true, noise: NOISE_SIGMA };
export const valueFor = (key, on) => (on ? ON[key] : COMMANDS[key].find(v => v !== ON[key]));
export const isOn = (key, value) => value === ON[key];
// Where each command stands at the start of period k, as a map of on / off: the last event of its key up to k, else the initial value
export function positionsAt(events, k) {
  const on = Object.fromEntries(KEYS.map(key => [key, isOn(key, COMMANDS[key][0])]));
  for (const e of events) if (e.k <= k) on[e.key] = isOn(e.key, e.value);
  return on;
}

// The period a change made with the cursor at time t (s) comes at: the one after the cursor's, whose start is the next sampling instant
export const periodAfter = (t, T) => Math.floor(t / T + 1e-9) + 1;
// The events after flipping the lever of key at the period k (a change at the start of k): the changes after k are dropped, so is an earlier one of the
// same key at k itself, and the new one is the other value of where the command stood, unless that is the value it had before k (no event then). Null when there is no record left after k (periods: its length).
export function flipped(events, key, k, periods) {
  if (k >= periods - 1) return null;
  const kept = events.filter(e => e.k <= k && !(e.k === k && e.key === key));
  const value = valueFor(key, !positionsAt(events, k)[key]);
  // a flip back to what the command was before k is no change: no event, so the note and the file do not show a step that is not there
  if (isOn(key, value) !== positionsAt(kept, k - 1)[key]) kept.push({ k, key, value });
  return kept.slice(-MAX_EVENTS);
}
