// The validated buck as a plant of the control lab: the same switched circuit as assets/notes/widgets/switched.js (and so as the
// netlist and scenario.cpp), period by period, with the interface of core/plant.js: { reset({ seed }), output(), advance(u, Ts), clean() }.
// The circuit is switched.js's own (circuitOf and makeStepper: the diodes, the exact 2x2 interval, the dead times), not a copy; the test
// (tests/control_lab/test_page_plant.py) holds this plant and simulateSwitched together, period by period.
//
// The firmware's side, as scenario.cpp: at the start of each period the ADC samples V(out) (noise first, then the 12-bit code of vfs when
// quantize is on); the controller's answer to that sample, saturated to [dmin, dmax], is the duty of the NEXT period (one period of
// computation latency), so advance(u) applies the duty the last call kept and keeps u. The plant starts in the periodic steady state of
// its initial commands, with that duty held; dss is the duty.
//   events: [{ k, key: "vin" | "load" | "quantize" | "noise", value }] applied at period k's start, before the sample (the input's value is its target, the
//   load's in ohms, quantize a flag, noise the ADC's sigma in V; noise and quantize are the initial ones until then); vinSlew (V/ms; 0: a step) moves the input.
//   trace: the waveform, with 9 points per period (the sample, then 1 + 3 + 1 + 3): t, vout, il, duty (the one in use), as arrays.
// referenceOf(...) is the reference the controller is given: a step of the command with the firmware's slew.
import { circuitOf, makeStepper } from "../../../assets/notes/widgets/switched.js";
import { rng } from "../rng.js";

export { circuitOf };
// The reference the controller gets at each period, a Float64Array of n: the command (events { k, key: "vref", value }) moved by slew (V/ms).
export function referenceOf({ vref, events = [], slew = 0, T, n }) {
  const out = new Float64Array(n), s = slew * 1e3 * T;
  let cmd = vref, r = vref;
  for (let k = 0; k < n; k++) {
    for (const e of events) if (e.k === k && e.key === "vref") cmd = e.value;
    r = s > 0 ? r + Math.max(-s, Math.min(s, cmd - r)) : cmd;
    out[k] = r;
  }
  return out;
}

export function buckPlant({ spec, vin = 24, vref = 9, load = 9, vinSlew = 0, events = [], noise = 0, quantize = true, points = 3 }) {
  const c = circuitOf(spec), T = c.T, dt = c.dt, full = 2 ** c.bits - 1;
  const x = new Float64Array(2), stepper = makeStepper("buck", c);
  const evs = events.filter(e => ["vin", "load", "quantize", "noise"].includes(e.key));
  let sigma = noise, quant = quantize;   // the ADC's, as the events leave them
  let g, vinNow, vinCmd, k, pending, duty, source, sampled, tr;
  const voutOf = () => stepper.vout(x, g, 1);

  const noRec = () => {};
  function period(d, rec) {
    const ton = d * T;
    const edges = ton > dt ? [[3, dt], [1, ton - dt], [3, dt], [2, T - ton - dt]] : [[3, ton + dt], [2, T - ton - dt]];
    let t = 0;
    for (const [mode, tau] of edges) {
      const len = Math.max(0, Math.min(tau, T - t));
      stepper.interval(mode, len, x, g, vinNow, t, mode >= 3 ? 1 : points, rec);
      t += len;
    }
  }
  // the periodic steady state of a fixed duty: Newton on the period map
  function periodic(d) {
    for (let it = 0; it < 6; it++) {
      const x0 = [x[0], x[1]];
      period(d, noRec); const f = [x[0] - x0[0], x[1] - x0[1]];
      const J = [[0, 0], [0, 0]];
      for (let j = 0; j < 2; j++) {
        const h = 1e-4 * Math.max(1, Math.abs(x0[j]));
        x[0] = x0[0]; x[1] = x0[1]; x[j] += h; period(d, noRec);
        J[0][j] = (x[0] - x0[0] - (j === 0 ? h : 0) - f[0]) / h;
        J[1][j] = (x[1] - x0[1] - (j === 1 ? h : 0) - f[1]) / h;
      }
      const det = J[0][0] * J[1][1] - J[0][1] * J[1][0];
      x[0] = x0[0] - (J[1][1] * f[0] - J[0][1] * f[1]) / det;
      x[1] = x0[1] - (-J[1][0] * f[0] + J[0][0] * f[1]) / det;
      if (Math.abs(f[0]) < 1e-9 && Math.abs(f[1]) < 1e-9) break;
    }
  }
  // the initial state: the duty whose periodic steady state puts the sample at vref, by the secant from the ideal duty
  g = 1 / load; vinNow = vin;
  x[0] = vref / load; x[1] = vref;
  const sampleAt = d => { periodic(d); return voutOf() - vref; };
  let d0 = Math.min(c.dmax, Math.max(c.dmin, vref / vin)), d1 = Math.min(c.dmax, d0 + 0.01), f0 = sampleAt(d0), f1 = sampleAt(d1);
  for (let i = 0; i < 30 && Math.abs(f1) > 1e-7 && f1 !== f0; i++) {
    const d2 = Math.min(c.dmax, Math.max(c.dmin, d1 - f1 * (d1 - d0) / (f1 - f0)));
    d0 = d1; f0 = f1; d1 = d2; f1 = sampleAt(d1);
  }
  const dss = d1;
  periodic(dss);
  const start = [x[0], x[1]];

  function applyEvents() {
    for (const e of evs) {
      if (e.k !== k) continue;
      if (e.key === "vin") vinCmd = e.value; else if (e.key === "load") g = 1 / e.value; else if (e.key === "quantize") quant = !!e.value; else sigma = e.value;
    }
  }
  const clamp = d => Math.min(c.dmax, Math.max(c.dmin, d));
  return {
    dss, T, circuit: c, settleTime: 0,
    get trace() { return tr; },
    reset({ seed = 1 } = {}) {
      x[0] = start[0]; x[1] = start[1];
      g = 1 / load; vinNow = vinCmd = vin; sigma = noise; quant = quantize; k = 0; pending = duty = dss; source = rng(seed); sampled = null;
      tr = { t: [], vout: [], il: [], duty: [] };
      applyEvents();
    },
    // what the ADC reads at the period's start: noise, then the 12-bit code of vfs (kept until the period is advanced)
    output() {
      if (!sampled) {
        const v = voutOf() + (sigma ? source.gauss(sigma) : 0);
        sampled = quant ? Math.min(full, Math.max(0, Math.floor(v / c.vfs * full + 0.5))) * c.vfs / full : v;
      }
      return sampled;
    },
    clean: voutOf,
    // one period with the duty kept by the last call; u (saturated) is the next one. Returns the duty applied
    advance(u, Ts) {
      if (Math.abs(Ts - T) > 1e-9 * T) throw new Error("buckPlant: Ts is the switching period, 1 / fsw");
      if (vinSlew > 0) { const s = vinSlew * 1e3 * T; vinNow += Math.max(-s, Math.min(s, vinCmd - vinNow)); } else vinNow = vinCmd;
      duty = pending; pending = clamp(u);
      const base = k * T, rec = (t, xs, v) => { tr.t.push(base + t); tr.vout.push(v); tr.il.push(x[0]); tr.duty.push(duty); };
      rec(0, x, voutOf());
      period(duty, rec);
      if (!Number.isFinite(x[0]) || Math.abs(x[1]) > 1e4) throw new Error("buckPlant: the circuit left its range");
      k++; sampled = null;
      applyEvents();
      return duty;
    },
  };
}
