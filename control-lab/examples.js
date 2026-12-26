// The control lab's examples for the buck, written as a firmware's controller (prelude.lua): control(ref) reads the channels with analogRead(A0) and analogRead(A1) and
// writes the duty with pwmWrite(d), and reference(A0) or reference(A1) at the top says what ref controls. They are the controllers of converters/buck/scenarios.json (the
// 2p2z and the PID, with the reference in V), the three of the current modes (a PI of the inductor's current, the same with vo, and the cascade; the reference of
// the first two in A, the cascade's in V), and "My controller", the place for the student's own code, which no example replaces. The code is English only, as the filter lab's.
// What the plant gives: A0 is V(out) in volts and A1 the inductor's current in amperes, as the two 12-bit ADCs read them (after their noise when that is on), taken at the
// period's reset; Ts = 1/fsw = 5 us, fs = 200 kHz. What it takes: the duty written with pwmWrite, saturated to [0, 0.9] and applied from the next reset. The duty
// register starts at the initial steady state, which holds a duty of 0.3870 (D0) with the pulse centred, the plant's (0.3876 with the trailing edge's pulse, which would
// start the 2p2z 10.8 mV off instead of 1.7 mV): a controller that starts from D0 begins almost at rest, and moves by what the ADC's reading of the steady state (its
// quantization, a few mV) and the steps ask.
export const EXAMPLES = [
  {
    id: "2p2z",
    note: "digital-control/controller-in-lua",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "2p2z of the course (8 kHz crossover)", pt: "2p2z do curso (cruzamento em 8 kHz)" },
    code: `-- The course's 2p2z for the buck (converters/buck/scenarios.json):
-- an integrator, a double zero at 2 kHz and a pole at 60 kHz,
-- crossover 8 kHz. With the lab's centred pulse the phase margin
-- is 39.5 degrees (41.3 with the trailing edge). Velocity form:
--   u = (1 + p) u1 - p u2 + b0 e + b1 e1 + b2 e2
-- The knob K scales the gain: 1 is the design.
-- ref and A0 are in volts.
reference(A0)
local K = knob("K", 1, 0.2, 3, "", "log")
local b0, b1, b2 = K * 0.23114164305307777, K * -0.43413086611968615, K * 0.20384644500704488
local p = 0.15183580198064886
local D0, DMIN, DMAX = 0.3870, 0, 0.9
local u1, u2 = D0, D0
local e1, e2 = 0, 0

function control(ref)
  local e = ref - analogRead(A0)
  local u = (1 + p) * u1 - p * u2 + b0 * e + b1 * e1 + b2 * e2
  u = math.min(DMAX, math.max(DMIN, u))   -- keeps the state in range
  u2, u1 = u1, u
  e2, e1 = e1, e
  pwmWrite(u)
end
`,
  },
  {
    id: "pid",
    note: "digital-control/controller-in-lua",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "The original PID", pt: "O PID original" },
    code: `-- The PID of buck-pid.cir: KP 0.0565, KI 1309 1/s, KD 1.5 us,
-- no derivative filter. With the lab's centred pulse it crosses
-- over near 8.9 kHz with about 23 degrees of phase margin
-- (25 with the file's trailing edge).
-- The integrator is clamped to the duty's range (anti-windup).
-- ref and A0 are in volts.
reference(A0)
local kp = knob("Kp", 0.0565, 0.01, 0.5, "", "log")
local ki = knob("Ki", 1309, 100, 10000, "", "log")
local kd = knob("Kd", 1.5e-6, 1e-7, 1e-5, "s", "log")
local D0, DMIN, DMAX = 0.3870, 0, 0.9
local integ, last = D0, 0

function control(ref)
  local e = ref - analogRead(A0)
  integ = math.min(DMAX, math.max(DMIN, integ + ki * Ts * e))
  local u = kp * e + integ + kd * (e - last) / Ts
  last = e
  pwmWrite(u)
end
`,
  },
  {
    id: "current-pi",
    note: "digital-control/average-current-mode",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "Current PI", pt: "PI de corrente" },
    code: `-- Average current mode: a PI on the inductor current.
-- The pulse is centred and the ADC samples iL at the period's reset,
-- where the current equals its mean over the period: the loop holds
-- the average current. reference(A1): ref and A1 are in amperes.
-- At 24 V and 9 ohm: crossover 9.9 kHz, PI zero 2.4 kHz, phase
-- margin 53.5 degrees, gain margin 12.4 dB. The integrator is clamped
-- to the duty's range.
-- The weakness: with no word of vo, the loop sees V(out) as a
-- disturbance, and a slow closed-loop pole of about 1.1 ms sets the
-- tail of the reference step and the recovery from the input and the
-- load steps.
reference(A1)
local kp = knob("Kp", 0.04, 0.005, 0.2, "1/A", "log")
local ki = knob("Ki", 600, 50, 5000, "1/(A s)", "log")
local D0, DMIN, DMAX = 0.3838, 0, 0.9   -- the duty that holds 1 A in 9 ohm
local integ = D0

function control(ref)
  local e = ref - analogRead(A1)
  integ = math.min(DMAX, math.max(DMIN, integ + ki * Ts * e))
  pwmWrite(kp * e + integ)
end
`,
  },
  {
    id: "current-ff",
    note: "digital-control/average-current-mode",   // as above
    title: { en: "Current + vo", pt: "Corrente + vo" },
    code: `-- Average current mode with the output's feedforward: a PI on the
-- inductor current plus vo/VIN0, the duty that holds vo with no
-- current error. The feedforward takes the output voltage out of the
-- current loop, so the PI can integrate harder than without it.
-- reference(A1): ref and A1 are in amperes; vo, from A0, in volts.
-- At 24 V and 9 ohm: crossover 9.9 kHz, PI zero 4.8 kHz, phase
-- margin 59.8 degrees, gain margin 12.3 dB. The proportional term sees
-- only half of the reference (B = 0.5): the margins and the answer to
-- the input and the load do not change, and the reference step
-- overshoots 5.5 % instead of 23 %. The integrator holds what the feedforward does
-- not (the losses, an input away from VIN0). At rest kp's term gives
-- kp * (B * ref - iL) = -kp * (1 - B) * ref, so the clamp that keeps the duty
-- in range is shifted by that: [DMIN - ff + off, DMAX - ff + off].
reference(A1)
local kp = knob("Kp", 0.04, 0.005, 0.2, "1/A", "log")
local ki = knob("Ki", 1200, 50, 10000, "1/(A s)", "log")
local B = knob("B", 0.5, 0, 1, "")      -- the reference's weight in kp's term
local VIN0 = 24                         -- the nominal input
local D0, DMIN, DMAX = 0.3838, 0, 0.9   -- the duty that holds 1 A in 9 ohm
local I0 = 1                            -- the reference at the start, A
-- at rest the integrator holds D0 less the feedforward and less what
-- kp's term gives with iL = I0, kp * (B * I0 - I0)
local integ = D0 - 8.923 / VIN0 + kp * (1 - B) * I0

function control(ref)
  local iL, vo = analogRead(A1), analogRead(A0)
  local e = ref - iL
  local ff = vo / VIN0
  local off = kp * (1 - B) * ref   -- what kp's term takes from the duty at rest
  integ = math.min(DMAX - ff + off, math.max(DMIN - ff + off, integ + ki * Ts * e))
  pwmWrite(math.min(DMAX, math.max(DMIN, kp * (B * ref - iL) + integ + ff)))
end
`,
  },
  {
    id: "cascade",
    note: "digital-control/cascade-control",   // as above
    title: { en: "Cascade", pt: "Cascata" },
    code: `-- Cascade: the outer PI turns the voltage error into a current
-- reference, limited to +-Ilim; the inner PI turns the current error
-- into the duty, plus the feedforward vo/VIN0, the duty that holds vo.
-- Inner alone: crossover 9.7 kHz, phase margin 74 degrees.
-- Outer: crossover 2 kHz, 74 degrees, gain margin 19 dB.
-- Both integrators are clamped to their outputs' ranges (anti-windup).
-- reference(A0) with a read of A1 is the cascade: ref is in volts, and
-- probe draws the current reference on the current's chart.
reference(A0)
local kv = knob("Kv", 0.55, 0.05, 3, "A/V", "log")
local kiv = knob("Kiv", 1700, 100, 20000, "A/(V s)", "log")
local ILIM = knob("Ilim", 3, 0.5, 6, "A")
local kp, ki = 0.04, 600          -- the inner PI, as in the current example
local VIN0 = 24                   -- the nominal input, for the feedforward
local DMIN, DMAX = 0, 0.9
local iout = 1.009                -- outer integrator: iL at 9 V in 9 ohm
local integ = 0.3870 - 9 / VIN0   -- inner integrator: D0 less the feedforward

function control(ref)
  local vo, iL = analogRead(A0), analogRead(A1)
  local ev = ref - vo
  iout = math.min(ILIM, math.max(-ILIM, iout + kiv * Ts * ev))
  local iref = math.min(ILIM, math.max(-ILIM, kv * ev + iout))
  local e = iref - iL
  local ff = vo / VIN0
  integ = math.min(DMAX - ff, math.max(DMIN - ff, integ + ki * Ts * e))
  pwmWrite(math.min(DMAX, math.max(DMIN, kp * e + integ + ff)))
  probe("iref", iref)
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
  code: `-- My controller: define control(ref), called once per sample.
-- It reads V(out) in volts with analogRead(A0), the inductor's
-- current in amperes with analogRead(A1), and writes the duty
-- (0 to 0.9) with pwmWrite(d). reference(A0) says that ref is in
-- volts (reference(A1): in amperes). Keep state in local variables.
-- Ts is the sample time and fs the rate (200 kHz).
-- Kp and Ki are small on purpose: the loop crosses over near 190 Hz with a
-- phase margin of 92 degrees. Raise them and watch it ring, then oscillate.
reference(A0)
local kp = knob("Kp", 0.002, 0.0005, 0.1, "", "log")
local ki = knob("Ki", 50, 5, 2000, "", "log")
local integ = 0.3870   -- the duty that holds 9 V

function control(ref)
  local e = ref - analogRead(A0)
  integ = math.min(0.9, math.max(0, integ + ki * Ts * e))
  pwmWrite(kp * e + integ)
end
`,
};

// The entry for the code of a delivery file the user opened: the page puts the file's code here and simulates it at once, in the worker, when the user
// opens the file. It has no code until then, so the page keeps the entry disabled; it is never stored (store.js).
export const FILE = { id: "file", title: { en: "Opened file", pt: "Arquivo aberto" }, code: "" };

export const DEFAULT_EXAMPLE = "2p2z";
export const ALL = [...EXAMPLES, MINE, FILE];
export const byId = id => ALL.find(e => e.id === id);

const must = (s, a, b) => {
  if (!s.includes(a)) throw new Error("example template mismatch: " + a);
  return s.replace(a, b);
};
const sig4 = v => Number(v.toPrecision(4));

// Adapts the Lua examples to a case of the M1 table (cases.js): case 0 returns ALL bit-for-bit;
// cases 1..30 update VIN0, D0, I0, ILIM, initial integrator states and English comments.
export function adaptExamples({ id, params, commands, d0V, d0I, vo0, il0 }) {
  if (id === 0) return ALL;
  const { vin, vout, load } = params, i0 = commands.iref[0], ilim = sig4(3 * (vout / load));
  const adapted = EXAMPLES.map(ex => {
    let code = ex.code, title = ex.title;
    if (ex.id === "2p2z") {
      title = { en: "2p2z of the course", pt: "2p2z do curso" };   // its 8 kHz crossover is case 0's: on another plant the same gains cross elsewhere
      code = must(code,
        "-- crossover 8 kHz. With the lab's centred pulse the phase margin\n-- is 39.5 degrees (41.3 with the trailing edge).",
        `-- crossover 8 kHz on case 0. Starting D0 is adapted to case ${id} (${vin} V -> ${vout} V,\n-- ${load} ohm); design your own gains for this plant on the design page.`);
      code = must(code, "local D0, DMIN, DMAX = 0.3870, 0, 0.9", `local D0, DMIN, DMAX = ${d0V}, 0, 0.9`);
    } else if (ex.id === "pid") {
      code = must(code,
        "-- no derivative filter. With the lab's centred pulse it crosses\n-- over near 8.9 kHz with about 23 degrees of phase margin\n-- (25 with the file's trailing edge).",
        `-- no derivative filter. Starting D0 is adapted to case ${id}\n-- (${vin} V -> ${vout} V, ${load} ohm).`);
      code = must(code, "local D0, DMIN, DMAX = 0.3870, 0, 0.9", `local D0, DMIN, DMAX = ${d0V}, 0, 0.9`);
    } else if (ex.id === "current-pi") {
      code = must(code,
        "-- At 24 V and 9 ohm: crossover 9.9 kHz, PI zero 2.4 kHz, phase\n-- margin 53.5 degrees, gain margin 12.4 dB. The integrator is clamped\n-- to the duty's range.",
        `-- Case ${id} (${vin} V, ${load} ohm, iref ${i0} A): the integrator is clamped\n-- to the duty's range.`);
      code = must(code,
        "local D0, DMIN, DMAX = 0.3838, 0, 0.9   -- the duty that holds 1 A in 9 ohm",
        `local D0, DMIN, DMAX = ${d0I}, 0, 0.9   -- the duty that holds ${i0} A in ${load} ohm`);
    } else if (ex.id === "current-ff") {
      code = must(code,
        "-- At 24 V and 9 ohm: crossover 9.9 kHz, PI zero 4.8 kHz, phase\n-- margin 59.8 degrees, gain margin 12.3 dB. The proportional term sees\n-- only half of the reference (B = 0.5): the margins and the answer to\n-- the input and the load do not change, and the reference step\n-- overshoots 5.5 % instead of 23 %.",
        `-- Case ${id} (${vin} V, ${load} ohm, iref ${i0} A). The proportional term sees\n-- only half of the reference (B = 0.5), reducing reference-step overshoot\n-- without changing loop margins or disturbance rejection.`);
      code = must(code, "local VIN0 = 24", `local VIN0 = ${vin}`);
      code = must(code,
        "local D0, DMIN, DMAX = 0.3838, 0, 0.9   -- the duty that holds 1 A in 9 ohm",
        `local D0, DMIN, DMAX = ${d0I}, 0, 0.9   -- the duty that holds ${i0} A in ${load} ohm`);
      code = must(code, "local I0 = 1 ", `local I0 = ${i0} `);
      code = must(code, "8.923 / VIN0", `${vo0} / VIN0`);
    } else if (ex.id === "cascade") {
      code = must(code,
        "-- Inner alone: crossover 9.7 kHz, phase margin 74 degrees.\n-- Outer: crossover 2 kHz, 74 degrees, gain margin 19 dB.",
        `-- Case ${id} (${vin} V -> ${vout} V, ${load} ohm): VIN0, Ilim and start\n-- states are set for this plant.`);
      code = must(code, 'knob("Ilim", 3, 0.5, 6, "A")', `knob("Ilim", ${ilim}, 0.5, 6, "A")`);
      code = must(code, "local VIN0 = 24", `local VIN0 = ${vin}`);
      code = must(code,
        "local iout = 1.009                -- outer integrator: iL at 9 V in 9 ohm",
        `local iout = ${il0}                -- outer integrator: iL at ${vout} V in ${load} ohm`);
      code = must(code, "local integ = 0.3870 - 9 / VIN0", `local integ = ${d0V} - ${vout} / VIN0`);
    }
    return { ...ex, title, code };
  });
  const mine = {
    ...MINE,
    code: must(
      must(MINE.code,
        "-- Kp and Ki are small on purpose: the loop crosses over near 190 Hz with a\n-- phase margin of 92 degrees. Raise them and watch it ring, then oscillate.",
        `-- Kp and Ki are small on purpose for a slow, well-damped start on\n-- case ${id} (${vin} V -> ${vout} V, ${load} ohm). Raise them and watch it ring, then oscillate.`),
      "local integ = 0.3870   -- the duty that holds 9 V",
      `local integ = ${d0V}   -- the duty that holds ${vout} V`,
    ),
  };
  return [...adapted, mine, FILE];
}
