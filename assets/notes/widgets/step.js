// {{widget step converter=buck design=2p2z event=load}}: the closed loop's step response, computed in
// the browser by switched.js: the switched circuit of the converter's netlist (switches with their
// Ron, body diodes in the dead time, inductor and capacitor with their resistances, the load as a
// conductance) integrated exactly interval by interval, under the firmware of scenario.cpp (ADC of
// vfs and bits, the 2p2z or PID exactly as it runs, the duty's clamp at [dmin, dmax], one period of
// computation latency, trailing-edge PWM with the dead time) and the scenario's commands and slews.
// Plots V(out) with its switching ripple, I(L) and the duty against time as the oscilloscope's
// charts (from the step, its trigger; the pointer reads every trace), and links to the same
// scenario simulated in QSPICE, which it matches within a few mV and tens of mA (see switched.js).
// Options: converter (buck | boost | buckboost), design (a controller id of scenarios.json, or
// custom, with fc, fz1, fz2, fp, form), event (vref | load | vin | vref-step | vref-up | vref-up-step).
// vin (V), load (Ω), tune=fixed (nominal gain) or retuned (at this point).
import { atPoint, pointLabel, stepFor, stepLabel } from "./operating-point.js";
import { designController, pidTo2p2z, retune } from "../../pcl/loop.js";
import { simulateSwitched, circuitOf } from "./switched.js";
import { loadConverter, pickDesign, tr, css, eng, el, frame, scopeLink, scopeCharts, bucketsOf, stairs, valueAt, timeLabel, timeDivision, reading, niceStep, CONVERTER_NAMES, rich } from "./common.js";

const TEXT = {
  en: { vout: "V(out)", vref: "V(ref)", il: "I(L)", duty: "duty", time: "ms", open: "compare with the QSPICE simulation",
        div: d => `${d}/div`, periods: n => `${n} periods`, trigger: "trigger: the step",
        charts: ["Output voltage and reference", "Inductor current", "Duty"],
        read: (peak, settle, ref) => `${ref ? "Overshoot past the final value" : "Largest deviation from the final value"}: ${peak}. Settled after ${settle}. (Both on the output's average over each period.)`,
        ripple: (v, i) => `Switching ripple before the step: ${v} in V(out), ${i} in I(L), peak to peak.`,
        clamp: "The duty hits its limit.",
        unsettled: "This window is too short to confirm settling and estimate the final value.", event: { vref: "reference", load: "load", vin: "input", "vref-step": "reference" },
        aria: (n, ev, peak, settle) => `Step response of the ${n} to a ${ev} step: output voltage, inductor current and duty against time; largest deviation ${peak}, settling ${settle}.`,
        model: "Switched circuit simulated in the browser: the netlist's switches and their resistance, the body diodes in the dead time, the inductor and capacitor with their resistances; the firmware's ADC, controller, duty clamp and one period of computation delay, with trailing-edge PWM." },
  pt: { vout: "V(out)", vref: "V(ref)", il: "I(L)", duty: "razão cíclica", time: "ms", open: "comparar com a simulação no QSPICE",
        div: d => `${d}/div`, periods: n => `${n} períodos`, trigger: "disparo: o degrau",
        charts: ["Tensão de saída e referência", "Corrente no indutor", "Razão cíclica"],
        read: (peak, settle, ref) => `${ref ? "Sobressinal além do valor final" : "Maior desvio em relação ao valor final"}: ${peak}. Acomodada após ${settle}. (Ambos na média da saída em cada período.)`,
        ripple: (v, i) => `Ondulação do chaveamento antes do degrau: ${v} em V(out), ${i} em I(L), de pico a pico.`,
        clamp: "A razão cíclica chega ao limite.",
        unsettled: "Esta janela é curta para confirmar a acomodação e estimar o valor final.", event: { vref: "referência", load: "carga", vin: "entrada", "vref-step": "referência" },
        aria: (n, ev, peak, settle) => `Resposta ao degrau de ${ev} do ${n}: tensão de saída, corrente no indutor e razão cíclica no tempo; maior desvio ${peak}, acomodação ${settle}.`,
        model: "Circuito chaveado simulado no navegador: as chaves do *netlist* e sua resistência, os diodos de corpo no tempo morto, o indutor e o capacitor com suas resistências; o ADC, o controlador, o limite da razão cíclica e um período de atraso de cálculo do firmware, com PWM de borda de descida." },
};

export function stepController(info, chosen, design, tuneAt) {
  if (info.fixed && chosen) return chosen.controller;
  const T = info.converter.T;
  const control = designController({ ...design, k: retune(design, T, tuneAt) }, T);
  // Identical open-loop gains do not imply identical behaviour at the duty limits.
  return chosen?.id === "pid-velocity" && control.form === "pid"
    ? { form: "2p2z", values: pidTo2p2z(control.values, T) } : control;
}

export function stepMetrics({ vavg, code, vref }, pre, key, circuit) {
  const periods = vavg.length;
  if (!vavg.every(Number.isFinite)) return null;
  // settling, on the period averages: deviation from the final value (mean of the last 10% of the window)
  const tail = vavg.slice(-Math.round(periods / 10)), final = tail.reduce((a, b) => a + b, 0) / tail.length;
  // An average over a rising tail can look like a steady state. Require low
  // drift between the first and last quarters and a regulated ADC reading.
  // Compare the reference to the ADC, not to the period mean: ripple makes
  // those two voltage measurements systematically different.
  const lsb = circuit.vfs / (2 ** circuit.bits - 1), edge = Math.floor(tail.length / 4);
  const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
  const drift = mean(tail.slice(-edge)) - mean(tail.slice(0, edge));
  const target = vref.at(-1), measured = mean(code.slice(-tail.length)) * lsb;
  if (!vref.slice(-tail.length).every(v => v === target) || !Number.isFinite(measured) ||
      Math.abs(drift) > 1.5 * lsb || Math.abs(measured - target) > 1.5 * lsb) return null;
  const before = vavg[pre - 1], size = Math.max(Math.abs(final - before), 0.01 * Math.abs(final));
  let peak = 0, settleK = pre;
  // a load or input step: the largest deviation; a reference step: the overshoot past the final value
  const sign = Math.sign(final - before);
  for (let k = pre; k < periods; k++) peak = Math.max(peak, key === "vref" ? sign * (vavg[k] - final) : Math.abs(vavg[k] - final));
  // the band: 2% of the change (or of the peak deviation, for a load step), but at least 1.5 ADC LSB
  const band = Math.max(0.02 * Math.max(size, peak), 1.5 * lsb);
  for (let k = periods - 1; k >= pre; k--) if (Math.abs(vavg[k] - final) > band) { settleK = k + 1; break; }
  // Require the whole tail to lie within the band. A sloping tail need
  // not be an oscillation. In either case it gives no reliable final value.
  return settleK <= periods - tail.length ? { peak, settleK } : null;
}

export default async function mount(body, options, { lang }) {
  const s = TEXT[lang];
  const info = atPoint(await loadConverter(options.converter || "buck"), options);
  const { converter: c, name, spec } = info, T = c.T, cname = CONVERTER_NAMES[name];
  const { chosen, design } = pickDesign(info, options);
  const { event, key, value, defaults, recording, op, tuneAt } = stepFor(info, options, chosen);
  const control = stepController(info, chosen, design, tuneAt);
  const sim = spec.simulation || {}, circuit = circuitOf(spec);
  const pre = sim.pre ?? 40, periods = spec.periods ?? 400;
  const label = event.startsWith("vref-up") ? (lang === "pt" ? "subida da referência" : "rising reference") : s.event[event];
  const out = simulateSwitched({
    name, circuit, vin: defaults.vin, vref: defaults.vref, r: defaults.load, control,
    slew: defaults.slew ?? 0, vinSlew: defaults.vinSlew ?? 0, periods, events: [{ k: pre, key, value }],
  });
  const t0 = pre * T, n = out.n;
  const result = stepMetrics(out, pre, key, circuit);
  const clamps = out.dutyK.some(d => d <= circuit.dmin + 1e-9 || d >= circuit.dmax - 1e-9);
  // ripple: peak to peak over the periods before the step, averaged
  const rippleOf = v => {
    let sum = 0, count = 0, lo = Infinity, hi = -Infinity, k = 0;
    for (let i = 0; i < n && out.t[i] < t0; i++) {
      const kk = Math.min(periods - 1, Math.floor(out.t[i] / T + 1e-9));
      if (kk !== k) { if (k >= 5) { sum += hi - lo; count++; } k = kk; lo = Infinity; hi = -Infinity; }
      lo = Math.min(lo, v[i]); hi = Math.max(hi, v[i]);
    }
    return count ? sum / count : 0;
  };

  const ui = frame(body);
  if (!info.nominal || !info.fixed) ui.foot.append(el("p", { class: "w-note", text: pointLabel({ ...info, op }, lang) }));
  // Times in µs from the step, as the oscilloscope shows a frame from its trigger.
  const us = Float64Array.from(out.t.subarray(0, n), t => (t - t0) * 1e6);
  const kus = Array.from(out.tk, t => (t - t0) * 1e6), end = (periods - pre) * T * 1e6;
  const vrefs = Array.from(out.vref), duties = Array.from(out.dutyK);
  const xmin = us[0], xmax = end, span = xmax - xmin;
  const toolbar = el("div", { class: "w-toolbar" });
  ui.plots.append(toolbar);
  const charts = scopeCharts(ui.plots, { lang, x: {
      min: xmin, max: xmax, step: niceStep(span, 8), trigger: 0,
      label: v => timeLabel(v, span, f), cursor: v => timeLabel(v, span, f, 2) },
    charts: [
      { height: 190, aria: "", unit: "V", mode: "detail", series: [
        { label: s.vout, color: "--vout", data: (a, b, w) => bucketsOf(us, out.vout, n, a, b, w), at: v => valueAt(us, out.vout, v, n), read: v => reading(v, "V", f) },
        { label: s.vref, color: "--vref", style: { dash: [5, 3], width: 1.2, order: -1 }, data: () => stairs(kus, vrefs, end), at: v => valueAt(kus, vrefs, v, kus.length, true), read: v => reading(v, "V", f) }] },
      { height: 150, aria: "", unit: "A", mode: "detail", series: [
        { label: s.il, color: "--il", data: (a, b, w) => bucketsOf(us, out.il, n, a, b, w), at: v => valueAt(us, out.il, v, n), read: v => reading(v, "A", f) }] },
      { height: 140, aria: "", unit: "", mode: "detail", series: [
        { label: s.duty, color: "--lg", style: { width: 1.6 }, data: () => stairs(kus, duties, end), at: v => valueAt(kus, duties, v, kus.length, true), read: v => f(v.toFixed(3)) }],
        extra: (g, y, p) => {  // the duty's clamp
          g.strokeStyle = css("--bad"); g.lineWidth = 1; g.setLineDash([2, 3]);
          for (const lim of [circuit.dmin, circuit.dmax]) { const py = y(lim); if (py >= p.top && py <= p.bottom) { g.beginPath(); g.moveTo(p.left, py); g.lineTo(p.right, py); g.stroke(); } }
          g.setLineDash([]);
        } }] });
  const f = charts.fmt;
  toolbar.append(el("span", { text: s.div(timeDivision(niceStep(span, 8), span, f)) }),
    el("span", { text: `${s.periods(periods)} · ${s.trigger} · ${(recording && tr(spec.events.find(e => e.id === event)?.label, lang)) || stepLabel({ defaults, key, value }, label)}` }));
  let aria = s.unsettled;
  if (result) {
    const peak = eng(result.peak, "V", lang), settle = eng((result.settleK - pre) * T, "s", lang);
    ui.readout.append(el("p", { text: s.read(peak, settle, key === "vref") }));
    aria = s.aria(cname, label, peak, settle);
  } else ui.readout.append(el("p", { class: "w-bad", text: s.unsettled }));
  ui.readout.append(el("p", { text: s.ripple(eng(rippleOf(out.vout), "V", lang), eng(rippleOf(out.il), "A", lang)) }));
  if (clamps) ui.readout.append(el("p", { class: "w-note", text: s.clamp }));
  ui.readout.append(el("p", { class: "w-note" }, ...rich(s.model)));
  ui.controls.remove();
  if (recording) ui.foot.append(scopeLink(lang, name, recording, s.open));
  s.charts.forEach((name, i) => charts.label(i, `${name}. ${aria}`));

}
