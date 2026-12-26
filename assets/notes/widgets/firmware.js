// {{widget firmware event=start|trip|deadline}}. The live buck and the three
// fixed QSPICE records come from firmware-cases.js. The plots and the table
// use the same rows, including all three probes in the period of the trip.
import { canvasPlot, choice, css, el, frame, legend, line, num, panel, sig, slider, ticks, uid, vline } from "./common.js";
import { simulateFirmware } from "./firmware-cases.js";

const TEXT = {
  en: {
    start: "Start from zero", down: "Already running", direction: "Initial condition",
    periods: "Ramp periods (0 gives a step)", trip: "Trip after reset 4 (ns)",
    delay: "Late writes", none: "None", once: "Only k = 4", always: "From k = 4",
    view: "Time window", all: "Full run", zoom: "Zoom at event", restore: "Restore the recorded case",
    startUp: "Two valid samples and transfer of the prepared zero are assumed. The outputs are released at 10 µs. The first new command reaches the timer at 15 µs.",
    startDown: "The buck starts in operation at 9 V. The reference starts down at 10 µs. There is no enable sequence.",
    ramp(n, v, direction) {
      if (!n) return "The reference changes in one step.";
      const step = direction === "up" ? "increment" : "decrement";
      return n === 1 ? `1 ${step} of ${v} V.` : `${n} ${step}s of ${v} V, one per period.`;
    },
    tripAt: t => `An injected trip interrupts G1 at ${t} µs. Both outputs stay off while the controller keeps calculating. The load stays at 9 Ω.`,
    tripProbes: "Two extra points bracket the trip by 100 ns on either side.",
    deadline: "The reference steps from 9 to 8 V at 20 µs. The controller updates its history on every calculation.",
    delays: {
      none: "Each command enters the timer at the next reset.",
      once: "At 25 µs the timer repeats its previous value. The next write replaces command 4 before it can take effect.",
      always: "From k = 4 each command enters the timer two periods after its calculation.",
    },
    vout: "Output voltage (V)", il: "Inductor current (A)", duty: "Timer duty D", command: "Command u",
    ref: "Reference (V)", blocked: "Both outputs blocked", missed: "Late write", flag: "1 = yes",
    sample: "Sample", cursor: "Use the arrow keys to move one point at a time.",
    jsOnly: "JS simulation only. This setting has no QSPICE recording.",
    compared: n => `Largest absolute JS − QSPICE differences over all ${n} samples`,
    errors: n => `Blocked state differs at ${n} samples.`,
    limits: "Comparison limits are 25 mV, 60 mA and 0.008 in D. The blocked state must match at each point.",
    samples: "All samples", caption: "Samples in time order, including those outside the zoom",
    held: "D is the timer setting. Blocking overrides the outputs. The steps show the reference, the command and the flags for each period. They do not measure CPU time.",
    timing: "The 12-bit ADC samples at reset. The plotted readings are 100 ns later. Lines between voltage and current samples guide the eye. Peaks between samples can be missed.",
    model: "Simulated buck, 24 V input, 9 Ω load, trailing-edge PWM at 200 kHz. The 2p2z limits u to 0 … 0.9. The compare ratio is continuous. The window does not establish settling. Sensors and board protection are outside the model.",
    q: "QSPICE samples", marker: "Event", signal: "Signal", delta: "Max |JS − QSPICE|",
  },
  pt: {
    start: "Partida do zero", down: "Já em operação", direction: "Condição inicial",
    periods: "Períodos da rampa (0 dá um degrau)", trip: "Disparo após o início do período 4 (ns)",
    delay: "Escritas atrasadas", none: "Nenhuma", once: "Só k = 4", always: "Desde k = 4",
    view: "Janela de tempo", all: "Simulação inteira", zoom: "Ampliar o evento", restore: "Restaurar o caso gravado",
    startUp: "A partida supõe duas amostras válidas e a transferência do zero preparado. As saídas são liberadas em 10 µs. O primeiro comando novo chega ao temporizador em 15 µs.",
    startDown: "O buck já está em operação em 9 V. A referência começa a cair em 10 µs. Não há sequência de habilitação.",
    ramp(n, v, direction) {
      if (!n) return "A referência muda de uma vez.";
      const step = direction === "up" ? "incremento" : "decremento";
      return n === 1 ? `1 ${step} de ${v} V.` : `${n} ${step}s de ${v} V, um por período.`;
    },
    tripAt: t => `Um disparo injetado interrompe G1 em ${t} µs. As duas saídas ficam desligadas enquanto o controlador continua calculando. A carga permanece em 9 Ω.`,
    tripProbes: "Há dois pontos extras, 100 ns antes e 100 ns depois do disparo.",
    deadline: "A referência passa de 9 para 8 V em 20 µs. O controlador atualiza o histórico a cada cálculo.",
    delays: {
      none: "Cada comando entra no temporizador no início do período seguinte.",
      once: "Em 25 µs o temporizador repete o valor anterior. A escrita seguinte substitui o comando 4 antes que ele entre em vigor.",
      always: "Desde k = 4, cada comando entra no temporizador dois períodos depois do cálculo.",
    },
    vout: "Tensão de saída (V)", il: "Corrente no indutor (A)", duty: "Razão cíclica D do temporizador", command: "Comando u",
    ref: "Referência (V)", blocked: "Duas saídas bloqueadas", missed: "Escrita atrasada", flag: "1 = sim",
    sample: "Amostra", cursor: "Use as setas para percorrer um ponto de cada vez.",
    jsOnly: "Simulação só em JS. Não há gravação do QSPICE nesta configuração.",
    compared: n => `Maiores diferenças em módulo entre JS e QSPICE nas ${n} amostras`,
    errors: n => `O estado de bloqueio difere em ${n} amostras.`,
    limits: "Os limites da comparação são 25 mV, 60 mA e 0.008 em D. O estado de bloqueio deve coincidir em cada ponto.",
    samples: "Todas as amostras", caption: "Amostras em ordem de tempo, inclusive as que ficaram fora da ampliação",
    held: "D é a razão cíclica do temporizador. O bloqueio prevalece sobre as saídas. Os degraus mostram a referência, o comando e os indicadores de cada período. Eles não medem tempo de CPU.",
    timing: "O ADC de 12 bits amostra no início do período. Os pontos dos gráficos vêm 100 ns depois. As linhas entre amostras de tensão e corrente servem de guia. Um pico entre amostras pode ficar de fora.",
    model: "Buck simulado, entrada de 24 V, carga de 9 Ω e PWM de borda de descida a 200 kHz. O 2p2z limita u entre 0 e 0.9. A razão de comparação é contínua. A janela não comprova acomodação. O modelo não inclui sensores nem a proteção de uma placa.",
    q: "Amostras do QSPICE", marker: "Evento", signal: "Sinal", delta: "Máx. |JS − QSPICE|",
  },
};

const us = t => Math.round(t * 1e9) / 1000;   // exact ns in the selectable cases
const time = t => num(us(t), 3);
const keys = ["vout", "il", "duty", "blocked"];  // the four recorded signals
const defaults = { start: { direction: "up", rampPeriods: 36 }, trip: { tripUs: 1.25 }, deadline: { delay: "once" } };
const zoom = { start: [0, 45], trip: [19, 26], deadline: [10, 45] };
const rowValues = (row, fields) => fields.map(k => typeof row[k] === "boolean" ? Number(row[k]) : num(row[k], 6));

// The trip control uses ns, not seconds. A period count has no SI prefix.
function parseTripNs(text) {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(?:[eE]([+-]?\d+))?\s*(ns|[uµμ]s|ms|s)?$/.exec(text.trim().replace(",", "."));
  if (!m) return NaN;
  // Convert once so half a nanosecond rounds the same in every unit.
  const exponent = { ns: 0, us: 3, "µs": 3, "μs": 3, ms: 6, s: 9 };
  return Number(m[1] + "e" + (Number(m[2] || 0) + exponent[m[3] || "ns"]));
}

function parsePeriods(text) {
  const m = /^(\d+)\s*(?:periods?|per[ií]odos?)?$/i.exec(text.trim());
  return m ? Number(m[1]) : NaN;
}

function table(caption, headings, rows) {
  return el("div", { class: "w-table-wrap", tabindex: 0, role: "region", "aria-label": caption },
    el("table", { class: "w-table" }, el("caption", { text: caption }),
      el("thead", {}, el("tr", {}, ...headings.map(text => el("th", { scope: "col", text })))),
      el("tbody", {}, ...rows.map(([head, ...cells]) => el("tr", {}, el("th", { scope: "row", text: head }),
        ...cells.map(text => el("td", { text })))))));
}

function samples(s, run) {
  const fields = [...keys, "ref", "command"];
  if (run.kind === "deadline") fields.push("missed");
  const headings = (source, names) => names.map(k => source + " · " + s[k]);
  const recorded = run.reference?.rows;
  return table(s.caption + " · " + s.flag,
    ["k", "t (µs)", ...headings("JS", fields), ...headings("QSPICE", recorded ? keys : [])],
    run.rows.map((r, i) => [r.k, time(r.t), ...rowValues(r, fields), ...(recorded ? rowValues(recorded[i], keys) : [])]));
}

function comparison(s, run) {
  if (!run.reference) return el("p", { text: s.jsOnly });
  const q = run.reference.rows;
  const max = key => Math.max(...run.rows.map((r, i) => Math.abs(r[key] - q[i][key])));
  const mismatches = run.rows.filter((r, i) => r.blocked !== q[i].blocked).length;
  return el("div", { class: "w-readout" },
    table(s.compared(q.length), [s.signal, s.delta], [
      ["V(out)", sig(1000 * max("vout"), 5) + " mV"], ["I(L)", sig(1000 * max("il"), 5) + " mA"], ["D", sig(max("duty"), 5)],
    ]), el("p", { class: "w-note", text: s.errors(mismatches) + " " + s.limits }));
}

// A command is indexed by the reset that sampled its input. QSPICE supplies
// dots at probe times only. Never move a probe to a reset or to the trip.
function tracks(run, event, a, b) {
  const { rows, periods, T, eventTime } = run, end = us(periods * T);
  const analog = (key, color) => ({ key, color, xs: rows.map(r => us(r.t)), ys: rows.map(r => r[key]) });
  function steps(key, color, dash = []) {
    const points = rows.filter((r, i) => !i || (key === "blocked" ? r.blocked !== rows[i - 1].blocked : r.k !== rows[i - 1].k));
    const xs = points.map(r => us(event === "trip" && key === "blocked" && r.blocked ? eventTime : r.k * T));
    return { key, color, dash, xs: [...xs, end], ys: [...points, points.at(-1)].map(r => +r[key]), step: true };
  }
  const lines = [
    [analog("vout", "--vout"), steps("ref", "--muted", [6, 4])],
    [analog("il", "--il")],
    [steps("duty", "--loop"), steps("command", "--margin", [6, 4])],
    [steps("blocked", "--text"), ...(event === "deadline" ? [steps("missed", "--alt1", [6, 4])] : [])],
  ];
  return lines.map((series, i) => {
    if (i === 3) return { series, min: -0.15, max: 1.15, ticks: [0, 1] };
    // Include both ends of a segment crossing a window boundary.
    const values = series.flatMap(({ xs, ys }) => ys.filter((_, n) => (xs[n + 1] ?? xs[n]) >= a && (xs[n - 1] ?? xs[n]) <= b));
    for (const r of run.reference?.rows || []) if (us(r.t) >= a && us(r.t) <= b) values.push(r[series[0].key]);
    const lo = Math.min(...values), hi = Math.max(...values);
    const pad = Math.max(i === 2 ? 0.01 : 0.005, (hi - lo) * 0.1);
    const min = lo - pad, max = hi + pad;
    return { series, min, max, ticks: ticks(min, max, 4) };
  });
}

const left = 54, right = 12;
function draw(g, w, h, view, cursor) {
  if (!view || w <= left + right) return;
  const { run, a, b, charts, labels } = view;
  const width = w - left - right, pitch = (h - 24) / charts.length;
  const x = { min: a, max: b, format: v => num(+v.toFixed(3)) + " µs" };
  charts.forEach(({ series, min, max, ticks }, index) => {
    const top = index * pitch + 24, height = pitch - 34;
    const box = { top, height, left, width };
    const y = { min, max, ticks, format: v => num(+v.toFixed(4)) };
    const p = panel(g, box, x, y, { xLabels: index === charts.length - 1 });
    g.fillStyle = css("--text");
    g.fillText("JS · " + labels[index], 8, top - 8, w - 16);
    vline(g, p, us(run.eventTime), "--trigger", [3, 3], 1.6);
    vline(g, p, us(cursor.t), "--cursor", []);
    for (const track of series) line(g, p, track.xs, track.ys, { ...track, width: 1.8 });
    const main = series[0];
    const dot = (r, radius, ring) => {
      const t = us(r.t);
      if (t < a || t > b) return;
      g.beginPath();
      g.arc(p.X(t), p.Y(+r[main.key]), radius, 0, 2 * Math.PI);
      if (ring) g.stroke(); else g.fill();
    };
    const spacing = width * us(run.T) / (b - a);
    g.fillStyle = css(main.color);
    for (const r of run.rows) dot(r, spacing < 5 ? 1 : 1.8, false);
    g.strokeStyle = css("--alt3"); g.lineWidth = spacing < 5 ? 0.9 : 1.3;
    const radius = Math.max(1.5, Math.min(3.8, spacing * 0.42));
    for (const r of run.reference?.rows || []) dot(r, radius, true);
    g.strokeStyle = css("--text"); g.lineWidth = 1.7;
    dot(cursor, 5, true);
  });
}

export default function mount(body, { event }, { lang }) {
  if (!Object.hasOwn(defaults, event)) throw new RangeError("firmware event");
  const s = TEXT[lang] || TEXT.en, ui = frame(body), state = { ...defaults[event] };
  const resets = [];
  let view, at, close = false;
  const header = el("div", { class: "w-readout", "aria-live": "polite" });
  body.prepend(ui.controls, header);
  const flags = event === "deadline" ? [s.blocked, s.missed, s.flag] : [s.blocked, s.flag];
  const names = [s.vout, s.il, s.duty + " · " + s.command, flags.join(" · ")];
  const chart = canvasPlot(ui.plots, { height: 490, hover: true, draw(g, w, h) {
    draw(g, w, h, view, view?.run.rows[at]);
  } });
  const guide = el("div"), reading = el("div", { class: "w-readout" });
  const id = uid("firmware-sample");
  const cursor = el("input", { id, type: "range", step: 1, oninput: () => select(+cursor.value) });
  const cursorLabel = el("label", { for: id, text: s.sample });
  const sampleTime = el("span");
  ui.plots.append(guide, el("div", { class: "w-sliders" }, cursorLabel, cursor, sampleTime), reading);
  const detail = el("details", {}, el("summary", { text: s.samples }), el("div"));
  detail.addEventListener("toggle", () => { if (detail.open) fillTable(); });
  const fillTable = () => detail.lastElementChild.replaceWith(samples(s, view.run));
  const check = el("div");
  ui.foot.append(el("div", { class: "w-readout", style: "width:100%" },
    detail, check, ...[s.timing + (event === "trip" ? " " + s.tripProbes : ""), s.held, s.model]
      .map(text => el("p", { class: "w-note", text }))));

  function change(key, value) { state[key] = value; refresh(); }
  if (event === "start") {
    const direction = choice(ui.controls, { label: s.direction, value: state.direction,
      options: [["up", s.start + " · 0 → 9 V"], ["down", s.down + " · 9 → 0 V"]], onchange: v => change("direction", v) });
    const periods = slider(ui.controls, { label: s.periods, min: 0, max: 100, step: 1, value: state.rampPeriods,
      format: String, parse: parsePeriods, oninput: v => change("rampPeriods", v) });
    resets.push(() => { direction.set(state.direction); periods.set(state.rampPeriods); });
  } else if (event === "trip") {
    const trip = slider(ui.controls, { label: s.trip, min: 500, max: 1500, step: 1, value: state.tripUs * 1000,
      format: String, parse: parseTripNs, oninput: v => change("tripUs", v / 1000) });
    resets.push(() => trip.set(state.tripUs * 1000));
  } else {
    const delay = choice(ui.controls, { label: s.delay, value: state.delay,
      options: ["none", "once", "always"].map(key => [key, s[key]]), onchange: v => change("delay", v) });
    resets.push(() => delay.set(state.delay));
  }
  const span = choice(ui.controls, { label: s.view, options: [["all", s.all], ["zoom", s.zoom]], value: "all",
    onchange: value => { close = value === "zoom"; refresh(); } });
  ui.controls.append(el("button", { type: "button", text: s.restore, onclick: () => {
    Object.assign(state, defaults[event]);
    resets.forEach(reset => reset());
    close = false; span.set("all"); refresh();
  } }));

  function select(index) {
    at = index;
    const { rows, reference } = view.run, r = rows[at];
    const stamp = time(r.t) + " µs";
    cursor.value = at;
    sampleTime.textContent = stamp;
    const values = p => `V(out) = ${num(p.vout, 5)} V · I(L) = ${num(p.il, 5)} A · D = ${num(p.duty, 6)} · ${s.blocked} = ${+p.blocked}`;
    const details = [`k = ${r.k} · JS · ${values(r)}`, `JS · ${s.ref} = ${num(r.ref, 4)} V · u = ${num(r.command, 6)}` +
      (event === "deadline" ? ` · ${s.missed} = ${+r.missed}` : "")];
    if (reference) details.push("QSPICE · " + values(reference.rows[at]));
    cursor.setAttribute("aria-valuetext", [stamp, ...details].join(" · "));
    reading.replaceChildren(...details.map(text => el("p", { text })), el("p", { class: "w-note", text: s.cursor }));
    chart.render();
  }
  function point(e) {
    const rect = chart.canvas.getBoundingClientRect(), fraction = (e.clientX - rect.left - left) / (rect.width - left - right);
    if (fraction < 0 || fraction > 1) return;
    const t = view.a + fraction * (view.b - view.a);
    let next = +cursor.min;
    for (let i = next + 1; i <= +cursor.max; i++) {
      if (Math.abs(t - us(view.run.rows[i].t)) < Math.abs(t - us(view.run.rows[next].t))) next = i;
    }
    if (next !== at) select(next);
  }
  chart.canvas.addEventListener("pointerdown", point);
  chart.canvas.addEventListener("pointermove", e => { if (e.pointerType === "mouse") point(e); });

  function refresh() {
    const run = simulateFirmware(event === "start" ? "startup" : event, state);
    const { rows, reference, T, periods, eventTime } = run;
    const [a, b] = close ? zoom[event] : [0, us(periods * T)];
    const description = event === "trip" ? s.tripAt(time(eventTime))
      : event === "deadline" ? s.deadline + " " + s.delays[state.delay]
      : (state.direction === "up" ? s.startUp : s.startDown) + " " +
        s.ramp(state.rampPeriods, sig(9 / (state.rampPeriods || 1), 5), state.direction);
    const marker = s.marker + " · " + time(eventTime) + " µs";
    const source = reference ? "JS + QSPICE" : "JS";
    const title = `Buck · 2p2z · ${source} · ${a}–${b} µs`;
    header.replaceChildren(el("strong", { text: title }), el("p", { text: description }));
    const items = [["--muted", "JS · " + s.ref, "dashed"],
      ["--margin", "JS · " + s.command, "dashed"], ["--trigger", marker, "dotted"]];
    if (event === "deadline") items.push(["--alt1", "JS · " + s.missed, "dashed"]);
    if (reference) items.push(["--alt3", s.q, "ring"]);
    guide.replaceChildren(legend(items));
    view = { run, a, b, charts: tracks(run, event, a, b), labels: names };
    chart.label([title, ...names, ...items.map(k => k[1])].join(" · "));
    cursor.min = rows.findIndex(r => us(r.t) >= a);
    cursor.max = rows.findLastIndex(r => us(r.t) <= b);
    select(rows.findIndex(r => r.t >= eventTime));
    if (detail.open) fillTable();
    else detail.lastElementChild.replaceChildren();
    check.replaceChildren(comparison(s, run));
  }
  refresh();
}
