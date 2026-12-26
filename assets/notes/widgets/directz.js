// {{widget directz}}: three fixed controllers, one moving buck plant. Both
// the traces and the accessible table show small-signal samples, not ripple.
import { choice, el, frame, loadConverter, num, scopeCharts, slider, stairs } from "./common.js";
import { directResponse } from "./directz-model.js";

const TEXT = {
  en: {
    design: "Controller", step: "Reference step", span: "Samples", l: "Increase in L",
    zero: "Sampling zero", duty: "Requested duty change", y: "ADC and capacitor voltage changes",
    inside: "The requested duty stays within the limits over 301 samples.",
    outside: k => `The requested duty first exceeds the limits at k = ${k}. The model keeps the request unchanged.`,
    model: "The buck uses trailing-edge PWM. The controller stays at its 24 V, 22 µH design. D sets the input voltage through 9 V / D. The steps join samples 5 µs apart. This linear model omits ripple, quantization and saturation.",
    table: "Read the plotted samples", caption: "Requested changes at each sample", ref: "step",
    limits: "Duty limits", reset: "Restore the nominal case",
  },
  pt: {
    design: "Controlador", step: "Degrau de referência", span: "Amostras", l: "Aumento de L",
    zero: "Zero de amostragem", duty: "Variação pedida da razão cíclica", y: "Variações da leitura do ADC e da tensão no capacitor",
    inside: "A razão cíclica pedida fica dentro dos limites nas 301 amostras.",
    outside: k => `A razão cíclica pedida sai dos limites pela primeira vez em k = ${k}. O modelo mantém o pedido.`,
    model: "O buck usa PWM de borda de descida. O controlador mantém o projeto para 24 V e 22 µH. D define a tensão de entrada pela relação 9 V / D. Os degraus unem amostras a cada 5 µs. O modelo linear omite a ondulação, a quantização e a saturação.",
    table: "Ler as amostras dos gráficos", caption: "Variações pedidas a cada amostra", ref: "degrau",
    limits: "Limites da razão cíclica", reset: "Restaurar o caso nominal",
  },
};

export default async function mount(body, options, { lang }) {
  const info = await loadConverter("buck"), ui = frame(body), s = TEXT[lang];
  const initial = { D: .375, lPercent: 0, mode: "b", step: .1, count: 10 };
  const state = { ...initial };
  let run;
  const x = { min: 0, max: state.count, step: 2, label: v => String(v),
    cursor: v => "k = " + Math.min(state.count - 1, Math.floor(v)) };
  const show = v => num(v, 4, lang);
  const series = (label, key, color, dash = false) => ({
    label, color, style: dash ? { dash: [4, 3] } : {},
    data: () => stairs(run.k.slice(0, state.count), run[key].slice(0, state.count), state.count),
    at: v => run[key][Math.min(state.count - 1, Math.floor(v))], read: show,
  });
  const charts = scopeCharts(ui.plots, { x, lang, charts: [
    { height: 190, unit: "", aria: s.duty, series: [series("u[k]", "u", "--il")] },
    { height: 206, unit: "V", aria: s.y, series: [
      series("y[k]", "y", "--vout"), series("vC[k]", "vc", "--lg", true),
      series(s.ref, "ref", "--muted", true),
    ] },
  ] });
  const select = (key, label, options) => choice(ui.controls, { label, options, value: state[key],
    onchange: value => { state[key] = value; refresh(); } });
  const mode = select("mode", s.design, [["a", "Deadbeat (a)"], ["b", "Deadbeat (b)"], ["2p2z", "2p2z"]]);
  const step = select("step", s.step, [[.1, "0.1 V"], [1, "1 V"]]);
  const span = select("count", s.span, [10, 60, 301].map(n => [n, "0–" + (n - 1)]));
  const duty = slider(ui.controls, { label: "D", min: .375, max: .5, step: .001, value: initial.D,
    format: v => num(v, 3, lang), oninput: v => { state.D = v; refresh(); } });
  const L = slider(ui.controls, { label: s.l, min: 0, max: 20, step: 1, value: 0,
    format: v => v + "%", oninput: v => { state.lPercent = v; refresh(); } });
  ui.controls.append(el("button", { type: "button", text: s.reset, onclick: () => {
    Object.assign(state, initial);
    duty.set(state.D); L.set(state.lPercent); mode.set(state.mode); step.set(String(state.step)); span.set(String(state.count));
    refresh();
  } }));
  const rows = el("tbody");
  const headings = ["k", "u[k]", "D + u[k]", "y[k] (V)", "vC[k] (V)"];
  const table = el("table", { class: "w-table" }, el("caption", { text: s.caption }),
    el("thead", {}, el("tr", {}, ...headings.map(text => el("th", { scope: "col", text })))), rows);
  ui.foot.append(el("p", { class: "w-note", text: s.model }),
    el("details", {}, el("summary", { text: s.table }),
      el("div", { class: "w-table-wrap", tabindex: "0", role: "region", "aria-label": s.caption }, table)));
  function refresh() {
    run = directResponse(info, state);
    run.ref = run.k.map(() => state.step);
    x.max = state.count;
    x.step = state.count === 10 ? 2 : state.count === 60 ? 10 : 50;
    const { vin, inductance, zero, dmin, dmax, clipped } = run;
    ui.readout.replaceChildren(
      el("p", { text: `Vin = ${num(vin, 2, lang)} V · L = ${num(inductance * 1e6, 2, lang)} µH · ${s.zero} = ${show(zero)}` }),
      el("p", { text: `${s.limits} [${dmin}, ${dmax}]. ${clipped === null ? s.inside : s.outside(clipped)}`,
        class: clipped === null ? "" : "w-bad" }));
    rows.replaceChildren(...run.k.slice(0, state.count).map(k =>
      el("tr", {}, el("th", { scope: "row", text: k }),
        ...[run.u[k], state.D + run.u[k], run.y[k], run.vc[k]].map(v => el("td", { text: show(v) })))));
    charts.render();
  }
  refresh();
}
