// The validated buck as a plant of the control lab: the same switched circuit as assets/notes/widgets/switched.js (and so as the
// netlist and scenario.cpp), period by period, with the interface of core/plant.js: { reset({ seed }), output(), advance(u, Ts), clean() }.
// The circuit is switched.js's own (circuitOf and makeStepper: the diodes, the exact 2x2 interval, the dead times), not a copy; the test
// (tests/control_lab/test_page_plant.py) holds this plant and simulateSwitched together, period by period.
//
// The firmware's side, as scenario.cpp: at the start of each period the ADC samples V(out) and the inductor's current (noise first, then the
// code of each channel when quantize is on); the controller's answer to that sample, saturated to [dmin, dmax], is the duty of the NEXT period
// (one period of computation latency), so advance(u) applies the duty the last call kept and keeps u. The plant starts in the periodic steady
// state of its initial commands, with that duty held; dss is the duty.
// The pulse is centred by default (scenario.cpp's CENTRE = 1: G1 from (1 − D)T/2 to (1 + D)T/2, the dead time after its rising edge, G2 outside it),
// so the sample at the period's start (the reset) is where the inductor's current equals its mean; centre: false is the trailing edge, switched.js's.
//   output() -> { vo, il }: the ADC's readings (V and A) at the period's start; clean() the same without noise and quantization. view(plant, key)
//   is the plant seen by core/plant.js's simulate through one of them.
//   The current channel (adcI: { gain (V/A), vfs (V, bipolar: -vfs .. +vfs), bits, noise (A rms) }; none: exact) has a range and noise of its own;
//   the quantize and noise events act on both channels (the current's noise is on when the voltage's sigma is above zero).
//   initial: "vo" starts the plant in the steady state whose V(out) sample is vref (the default), "il" in the one whose current sample is iref.
//   events: [{ k, key: "vin" | "load" | "quantize" | "noise", value }] applied at period k's start, before the sample (the input's value is its target, the
//   load's in ohms, quantize a flag, noise the ADC's sigma in V; noise and quantize are the initial ones until then); vinSlew (V/ms; 0: a step) moves the input.
//   trace: the waveform, with 9 points per period (the sample, then 1 + 3 + 1 + 3), 12 when centred (1 + 3 + 1 + 3 + 1 + 3): t, vout, il, duty (the one in use), as arrays.
// referenceOf(...) is the reference the controller is given: a step of the command with the firmware's slew (V/ms, or A/ms for a current).
import { circuitOf, makeStepper, edgesOf } from "../../../assets/notes/widgets/switched.js";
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

// The plant seen through one reading, "vo" or "il": output() and clean() give that number, as core/plant.js's simulate takes it.
export function view(plant, key) {
  return { reset: o => plant.reset(o), output: () => plant.output()[key], clean: () => plant.clean()[key], advance: (u, Ts) => plant.advance(u, Ts),
           get dss() { return plant.dss; }, get trace() { return plant.trace; }, settleTime: plant.settleTime };
}

export function buckPlant({ spec, vin = 24, vref = 9, iref = 1, initial = "vo", load = 9, vinSlew = 0, events = [], noise = 0, quantize = true, points = 3, centre = true, adcI = null }) {
  const c = circuitOf(spec), T = c.T, dt = c.dt, full = 2 ** c.bits - 1;
  const x = new Float64Array(2), stepper = makeStepper("buck", c);
  const evs = events.filter(e => ["vin", "load", "quantize", "noise"].includes(e.key));
  let sigma = noise, quant = quantize;   // the ADC's, as the events leave them
  let g, vinNow, vinCmd, k, pending, duty, source, sourceI, sampled, tr;
  const voutOf = () => stepper.vout(x, g, 1);
  const quantI = i => {   // the current's ADC: the bipolar range -vfs .. +vfs of the sensed voltage gain·i, in the amperes it stands for
    const full = 2 ** adcI.bits - 1, code = Math.min(full, Math.max(0, Math.floor((adcI.gain * i + adcI.vfs) / (2 * adcI.vfs) * full + 0.5)));
    return (code / full * 2 * adcI.vfs - adcI.vfs) / adcI.gain;
  };

  const noRec = () => {};
  function period(d, rec) {
    let t = 0;
    for (const [mode, tau] of edgesOf(d, T, dt, centre)) {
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
  // the initial state: the duty whose periodic steady state puts the sample at vref (or iref), by the secant from the ideal duty
  const byCurrent = initial === "il", v0 = byCurrent ? iref * load : vref;
  g = 1 / load; vinNow = vin;
  x[0] = v0 / load; x[1] = v0;
  const sampleAt = d => { periodic(d); return byCurrent ? x[0] - iref : voutOf() - vref; };
  let d0 = Math.min(c.dmax, Math.max(c.dmin, v0 / vin)), d1 = Math.min(c.dmax, d0 + 0.01), f0 = sampleAt(d0), f1 = sampleAt(d1);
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
      g = 1 / load; vinNow = vinCmd = vin; sigma = noise; quant = quantize; k = 0; pending = duty = dss; source = rng(seed); sourceI = rng((seed ^ 0x9e3779b9) >>> 0); sampled = null;   // the current's noise has its own sequence: V(out)'s does not depend on it
      tr = { t: [], vout: [], il: [], duty: [] };
      applyEvents();
    },
    // what the ADC reads at the period's start, { vo, il }: noise, then the code (kept until the period is advanced; the noise of V(out) is drawn first)
    output() {
      if (!sampled) {
        const v = voutOf() + (sigma ? source.gauss(sigma) : 0);
        const i = x[0] + (sigma && adcI ? sourceI.gauss(adcI.noise) : 0);
        sampled = { vo: quant ? Math.min(full, Math.max(0, Math.floor(v / c.vfs * full + 0.5))) * c.vfs / full : v, il: quant && adcI ? quantI(i) : i };
      }
      return sampled;
    },
    clean: () => ({ vo: voutOf(), il: x[0] }),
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
