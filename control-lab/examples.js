// The control lab's examples for the buck: the controllers of converters/buck/scenarios.json written as control(ref, y), and "My controller",
// the place for the student's own code, which no example replaces. The code is English only, as the filter lab's.
// What the plant gives: ref and y in volts (y is what the 12-bit ADC read, after its noise when that is on), Ts = 1/fsw = 5 us, fs = 200 kHz;
// what it takes: the duty, saturated to [0, 0.9] and applied one period later. The plant starts in the steady state at 9 V, which holds a
// duty of 0.3876 (D0): a controller that starts from D0 begins at rest, and moves only by what the ADC's reading of the steady state (its
// quantization, a few mV) and the steps ask.
export const EXAMPLES = [
  {
    id: "2p2z",
    note: "digital-control/controller-in-lua",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "2p2z of the course (8 kHz crossover)", pt: "2p2z do curso (cruzamento em 8 kHz)" },
    code: `-- The course's 2p2z for the buck (converters/buck/scenarios.json):
-- an integrator, a double zero at 2 kHz and a pole at 60 kHz,
-- crossover 8 kHz, phase margin 41 degrees. Velocity form:
--   u = (1 + p) u1 - p u2 + b0 e + b1 e1 + b2 e2
-- The knob K scales the gain: 1 is the design.
local K = knob("K", 1, 0.2, 3, "", "log")
local b0, b1, b2 = K * 0.23114164305307777, K * -0.43413086611968615, K * 0.20384644500704488
local p = 0.15183580198064886
local D0, DMIN, DMAX = 0.3876, 0, 0.9
local u1, u2 = D0, D0
local e1, e2 = 0, 0

function control(ref, y)
  local e = ref - y
  local u = (1 + p) * u1 - p * u2 + b0 * e + b1 * e1 + b2 * e2
  u = math.min(DMAX, math.max(DMIN, u))   -- keeps the state in range
  u2, u1 = u1, u
  e2, e1 = e1, e
  return u
end
`,
  },
  {
    id: "pid",
    note: "digital-control/controller-in-lua",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "The original PID", pt: "O PID original" },
    code: `-- The PID of buck-pid.cir: KP 0.0565, KI 1309 1/s, KD 1.5 us,
-- no derivative filter, 25 degrees of phase margin.
-- The integrator is clamped to the duty's range (anti-windup).
local kp = knob("Kp", 0.0565, 0.01, 0.5, "", "log")
local ki = knob("Ki", 1309, 100, 10000, "", "log")
local kd = knob("Kd", 1.5e-6, 1e-7, 1e-5, "s", "log")
local D0, DMIN, DMAX = 0.3876, 0, 0.9
local integ, last = D0, 0

function control(ref, y)
  local e = ref - y
  integ = math.min(DMAX, math.max(DMIN, integ + ki * Ts * e))
  local u = kp * e + integ + kd * (e - last) / Ts
  last = e
  return u
end
`,
  },
];

// "My controller": a proportional-integral controller to start from
// With the default duration (2000 periods, 10 ms; store.js) the reference step settles in 3.4 ms. With 5 ms (1000 periods) the record after the
// step is 4.5 ms, and stepMetrics asks the settling to take at most half of it: it reports "not settled". That is why the default is 10 ms, not 5.
export const MINE = {
  id: "mine",
  note: "digital-control/controller-in-lua",
  title: { en: "My controller", pt: "Meu controlador" },
  code: `-- My controller: define control(ref, y), called once per
-- sample; ref and y are in volts, the value it returns is the
-- duty (0 to 0.9). Keep state in local variables.
-- Ts is the sample time and fs the rate (200 kHz).
-- Kp and Ki are small on purpose: the loop crosses over near 190 Hz with a
-- phase margin of 92 degrees. Raise them and watch it ring, then oscillate.
local kp = knob("Kp", 0.002, 0.0005, 0.1, "", "log")
local ki = knob("Ki", 50, 5, 2000, "", "log")
local integ = 0.3876   -- the duty that holds 9 V

function control(ref, y)
  local e = ref - y
  integ = math.min(0.9, math.max(0, integ + ki * Ts * e))
  return kp * e + integ
end
`,
};

// The entry for the code of a delivery file the user opened: the page puts the file's code here and simulates it at once, in the worker, when the user
// opens the file. It has no code until then, so the page keeps the entry disabled; it is never stored (store.js).
export const FILE = { id: "file", title: { en: "Opened file", pt: "Arquivo aberto" }, code: "" };

export const DEFAULT_EXAMPLE = "2p2z";
export const ALL = [...EXAMPLES, MINE, FILE];
export const byId = id => ALL.find(e => e.id === id);
