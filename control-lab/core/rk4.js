// Fourth-order Runge–Kutta with a fixed step, for the nonlinear plants. The step divides the sample
// period and the input is the same in all four stages of every step of the period: it is held,
// as a DAC holds it. A stage that read the next sample's input (k4 of the last step) would advance the
// hold's edge by h/6 and add h/6·ω of phase (+0.15° at 503 Hz with Ts/10), and a step that does not
// divide Ts changes the plant's time base (−0.94 dB and −18.9° at 503 Hz with Ts/9.5): so the number
// of steps per period is an integer, rk4Period refuses anything else and stepsFor turns a step h into
// that integer.

// One step: x' = f(x, u), returns the new state (a new array).
export function rk4Step(f, x, u, h) {
  const add = (a, b, s) => a.map((v, i) => v + s * b[i]);
  const k1 = f(x, u), k2 = f(add(x, k1, h / 2), u), k3 = f(add(x, k2, h / 2), u), k4 = f(add(x, k3, h), u);
  return x.map((v, i) => v + h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
}

// The integer number of steps of size h in Ts; throws when h does not divide Ts (to 1e-6).
export function stepsFor(Ts, h) {
  const n = Ts / h;
  if (Math.abs(n - Math.round(n)) > 1e-6 * n || Math.round(n) < 1) throw new Error(`rk4: the step ${h} does not divide the period ${Ts}`);
  return Math.round(n);
}

// The guard on steps per period: an integer ≥ 1 (a fraction changes the time base, 0 freezes the plant).
export function checkSteps(n) {
  if (!Number.isInteger(n) || n < 1) throw new Error(`rk4: the steps per period must be an integer ≥ 1, got ${n}`);
}

// Advances one sample period Ts with the input u held, in n equal steps.
export function rk4Period(f, x, u, Ts, n) {
  checkSteps(n);
  const h = Ts / n;
  for (let i = 0; i < n; i++) x = rk4Step(f, x, u, h);
  return x;
}
