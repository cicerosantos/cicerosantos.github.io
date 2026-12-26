// {{widget timeline}}: the control period of a trailing-edge PWM as a timeline of lanes aligned in time,
// over three periods from the reset kTₛ: the ADC conversion of sample k, the interrupt latency, the
// execution up to the write to the CCR's preload ◆, the update event that copies the preload to the
// active register, the high-side gate with its falling edge, and t_c, t_m and t_d as in pwmtiming.
// No options.
//
// The sample is at φ·Tₛ after the reset (0 by default) and the three costs are fractions of Tₛ, didactic
// values and no measured budget. Instants count from the reset kTₛ; t_c and t_d are delays from the
// sample. One isolated write into a single preload register: no queue and no next interrupt. A write
// before (k+1)Tₛ is loaded there, a later one at (k+2)Tₛ; a write at exactly (k+1)Tₛ is not guaranteed
// either way, so both are shown. The sliders' ranges keep the write before (k+2)Tₛ, where this holds.
import { el, css, canvasPlot, legend, slider, choice, frame, num, rich, plainText, richText, FONT } from "./common.js";

export const LIMITS = { phase: [0, 0.5], adc: [0.02, 0.2], lat: [0.01, 0.35], exec: [0.05, 0.9], D: [0.1, 0.9] };
export const PRESETS = {   // writes at 0.4, 1 and 1.2 Tₛ
  ok: { phase: 0, adc: 0.1, lat: 0.05, exec: 0.25 },
  limit: { phase: 0, adc: 0.1, lat: 0.2, exec: 0.7 },
  late: { phase: 0, adc: 0.1, lat: 0.2, exec: 0.9 },
};
const STEP = 0.2;      // the previous duty is D ∓ STEP
const EPS = 1e-9;      // the sum of the costs carries rounding: 0.7 + 0.2 + 0.1 < 1 in floating point

// The stages, the write, the reset that loads it (both candidates at the limit) and the falling edge it
// moves: instants in Tₛ from the reset kTₛ. tc and td: the delays from the sample, at φ.
export function timeline({ phase, adc, lat, exec, D }) {
  for (const [key, v] of Object.entries({ phase, adc, lat, exec, D }))
    if (!(v >= LIMITS[key][0] - EPS && v <= LIMITS[key][1] + EPS)) throw new RangeError(`timeline: ${key} = ${v} out of range`);
  let start = phase;
  const stages = [["adc", adc], ["lat", lat], ["exec", exec]].map(([key, dur]) => ({ key, start, dur, end: (start += dur) }));
  const status = Math.abs(start - 1) <= EPS ? "limit" : start < 1 ? "ok" : "late";
  const write = status === "limit" ? 1 : start;
  const loads = { ok: [1], limit: [1, 2], late: [2] }[status];
  const Do = D >= 0.3 ? D - STEP : D + STEP;
  const edges = loads.map(n => n + D);
  return { phase, D, Do, stages, status, write, margin: 1 - write, loads, edges,
           tc: loads.map(n => n - phase), td: edges.map(e => e - phase),
           duty: (period, load = loads[0]) => (period >= load ? D : Do) };   // of period k + period
}

const TEXT = {
  en: {
    preset: "Example", presets: { ok: "on time", limit: "at the limit", late: "late" },
    sliders: { phase: "φ, sample instant (Tₛ)", adc: "ADC conversion (Tₛ)", lat: "latency (Tₛ)", exec: "execution (Tₛ)", D: "D (new duty)" },
    stages: { adc: "ADC conversion (trigger included)", lat: "interrupt latency", exec: "execution up to the CCR write" },
    head: ["stage (instants from the reset kTₛ, in Tₛ)", "starts at", "lasts", "ends at"],
    lanes: { adc: "ADC conversion", lat: "interrupt latency", exec: "execution → write to preload", upd: "update event (preload → active)", gate: "high-side gate" },
    load: "load",
    keys: { adc: "ADC sample (φ)", ccr: "write to CCR (preload)", upd: "update event", ghost: "previous duty", alt: "if loaded at (k+2)Tₛ", moved: "moved falling edge" },
    status: { ok: "On time.", limit: "At the limit.", late: "Late." },
    ok: (w, m, D, phi, tc, td) => `The write lands at ${w} after the reset kTₛ, ${m} before the reset at (k+1)Tₛ. That update event copies the preload to the active register, and the falling edge of period k+1 moves, ${D} after it. From the sample, taken at ${phi} after kTₛ: t_c = ${tc}, t_m = D·Tₛ = ${D} and t_d = t_c + t_m = ${td} = (1 + D − φ)·Tₛ.`,
    limit: (phi, td1, td2) => `φ and the three costs add up to exactly Tₛ: the write coincides with the update event at (k+1)Tₛ. Which comes first is not guaranteed. From the sample, taken at ${phi} after kTₛ, the load at (k+1)Tₛ gives t_d = ${td1}, and the load at (k+2)Tₛ gives t_d = ${td2}. Leave a margin.`,
    late: (w, over, D, phi, tc, td) => `The write lands at ${w} after the reset kTₛ, ${over} after the reset at (k+1)Tₛ. That update event still copies the old preload, so period k+1 repeats the previous duty; the new one is loaded at (k+2)Tₛ and the falling edge of period k+2 moves, ${D} after it. From the sample, taken at ${phi} after kTₛ: t_c = ${tc}, t_m = D·Tₛ = ${D} and t_d = t_c + t_m = ${td} = (2 + D − φ)·Tₛ.`,
    illus: "Relative values of a didactic example: no measured budget, of no microcontroller. Assumed: one isolated write into a single preload register, with no queue and no next interrupt. In a running loop, the routine of sample k+1 may overwrite a late value before (k+2)Tₛ, and then it is never applied. The previous duty, D ∓ 0.2, is illustrative. Moving φ shifts only the instants: it redoes neither the plant model nor the sample's ripple offset.",
    aria: text => `Timeline of one control period over three periods: ADC conversion, interrupt latency, execution, write to the preload, update events and high-side gate. ${text}`,
  },
  pt: {
    preset: "Exemplo", presets: { ok: "no prazo", limit: "no limite", late: "atrasada" },
    sliders: { phase: "φ, instante da amostra (Tₛ)", adc: "conversão do ADC (Tₛ)", lat: "latência (Tₛ)", exec: "execução (Tₛ)", D: "D (razão cíclica nova)" },
    stages: { adc: "conversão do ADC (com o disparo)", lat: "latência da interrupção", exec: "execução até a escrita no CCR" },
    head: ["etapa (instantes desde o reinício kTₛ, em Tₛ)", "começa em", "dura", "termina em"],
    lanes: { adc: "conversão do ADC", lat: "latência da interrupção", exec: "execução → escrita no *preload*", upd: "*update event* (*preload* → ativo)", gate: "*gate* da chave de cima" },
    load: "carga",
    keys: { adc: "amostra do ADC (φ)", ccr: "escrita no CCR (*preload*)", upd: "*update event*", ghost: "razão cíclica anterior", alt: "se carregar em (k+2)Tₛ", moved: "borda de descida movida" },
    status: { ok: "No prazo.", limit: "No limite.", late: "Atrasada." },
    ok: (w, m, D, phi, tc, td) => `A escrita chega em ${w} depois do reinício kTₛ, ${m} antes do reinício em (k+1)Tₛ. Esse *update event* copia o *preload* para o registrador ativo, e a borda de descida do período k+1 se move, ${D} depois dele. A partir da amostra, tomada ${phi} depois de kTₛ: t_c = ${tc}, t_m = D·Tₛ = ${D} e t_d = t_c + t_m = ${td} = (1 + D − φ)·Tₛ.`,
    limit: (phi, td1, td2) => `φ e os três custos somam exatamente Tₛ: a escrita coincide com o *update event* em (k+1)Tₛ. Não há garantia de qual vem primeiro. A partir da amostra, tomada ${phi} depois de kTₛ, a carga em (k+1)Tₛ dá t_d = ${td1}, e a carga em (k+2)Tₛ dá t_d = ${td2}. Deixe margem.`,
    late: (w, over, D, phi, tc, td) => `A escrita chega em ${w} depois do reinício kTₛ, ${over} depois do reinício em (k+1)Tₛ. Esse *update event* ainda copia o *preload* antigo, então o período k+1 repete a razão cíclica anterior; a nova é carregada em (k+2)Tₛ e a borda de descida do período k+2 se move, ${D} depois dele. A partir da amostra, tomada ${phi} depois de kTₛ: t_c = ${tc}, t_m = D·Tₛ = ${D} e t_d = t_c + t_m = ${td} = (2 + D − φ)·Tₛ.`,
    illus: "Valores relativos de um exemplo didático: nenhum orçamento medido, de nenhum microcontrolador. Hipótese: uma escrita isolada em um único registrador de *preload*, sem fila e sem a próxima interrupção. Em uma malha em operação, a rotina da amostra k+1 pode sobrescrever o valor atrasado antes de (k+2)Tₛ, e então ele nunca é aplicado. A razão cíclica anterior, D ∓ 0.2, é ilustrativa. Mover φ só desloca os instantes: não refaz o modelo da planta nem o deslocamento da amostra pelo *ripple*.",
    aria: text => `Linha do tempo de um período de controle, em três períodos: conversão do ADC, latência da interrupção, execução, escrita no *preload*, *update events* e *gate* da chave de cima. ${text}`,
  },
};

// t_c, t_m, t_d with a real subscript, and *term* in italics, as nodes (as in pwmtiming).
const subscripted = str => str.split(/\bt_(c|m|d)\b/).map((part, i) => (i % 2 ? el("span", {}, el("i", { text: "t" }), el("sub", { text: part })) : part));
const marked = str => rich(str).flatMap(part => (typeof part === "string" ? subscripted(part) : [part])).filter(p => p !== "");

const X0 = -0.12, X1 = 3.04;   // the window, in Tₛ
const LANES = { adc: [14, 19, "--il"], lat: [42, 47, "--muted"], exec: [70, 75, "--alt3"] };   // label, bar, colour

export default function mount(body, options, { lang }) {
  const s = TEXT[lang] || TEXT.en;
  const state = { ...PRESETS.ok, D: 0.375 };
  const fix = v => num(v, 2, lang), T = v => `${num(Number(v.toFixed(3)), undefined, lang)} Tₛ`;
  const ui = frame(body);
  const box = el("div", { class: "w-pwmt" }), keys = el("div"), table = el("table", { class: "w-table" }), text = el("p"), status = el("strong");
  ui.plots.append(box);
  let t = null;
  const plot = canvasPlot(box, { height: 264, draw });
  box.append(keys, el("div", { class: "w-table-wrap" }, table));
  ui.readout.append(el("p", {}, status, " ", text));

  const preset = choice(ui.controls, { label: s.preset, options: Object.keys(PRESETS).map(k => [k, s.presets[k]]), value: "ok",
    onchange: v => { Object.assign(state, PRESETS[v]); for (const k in PRESETS[v]) sliders[k].set(state[k]); update(); } });
  const sliders = {};
  for (const key of ["phase", "adc", "lat", "exec", "D"]) sliders[key] = slider(ui.controls, {
    label: s.sliders[key], min: LIMITS[key][0], max: LIMITS[key][1], step: key === "D" ? 0.005 : 0.01, value: state[key],
    format: v => num(v, key === "D" ? 3 : 2, lang),
    oninput: v => { state[key] = v; if (key !== "D") preset.set("custom"); update(); } });
  ui.foot.append(el("p", { class: "w-note" }, ...marked(s.illus)));

  function update() {
    t = timeline(state);
    const td = t.td.map(T), phi = T(t.phase);
    const line = t.status === "limit" ? s.limit(phi, ...td)
      : s[t.status](T(t.write), T(Math.abs(t.margin)), T(t.D), phi, T(t.tc[0]), td[0]);
    status.textContent = s.status[t.status];
    status.className = t.status === "ok" ? "w-ok" : "w-bad";
    text.replaceChildren(...marked(line));
    table.replaceChildren(
      el("thead", {}, el("tr", {}, ...s.head.map(h => el("th", { scope: "col", text: h })))),
      el("tbody", {}, ...t.stages.map(g => el("tr", {}, el("th", { scope: "row", text: s.stages[g.key] }),
        ...[g.start, g.dur, g.end].map(v => el("td", { text: fix(v) }))))));
    keys.replaceChildren(legend([
      ["--il", s.keys.adc, "tri"], ["--margin", s.keys.ccr, "diamond"], ["--alt1", s.keys.upd, "dashed"], ["--hg", s.keys.ghost, "dashed"],
      ...(t.status === "limit" ? [["--margin", s.keys.alt, "dashed"]] : []), ["--bad", s.keys.moved, "ring"]]));
    plot.label(plainText(s.aria(`${s.status[t.status]} ${line.replace(/\bt_(c|m|d)\b/g, "t$1")}`)));
    plot.render();
  }

  function draw(g, w) {
    if (!t) return;
    const left = 8, right = w - 8, X = v => left + (v - X0) / (X1 - X0) * (right - left);
    const upd = { label: 100, y: 110 }, gate = { label: 140, top: 146, h: 22 }, ann = { top: 188, step: 22 }, axis = 256;
    const labels = [];   // the lanes' names, drawn last on the panel's colour, so no line crosses them
    const label = (name, y) => labels.push([name, y]);
    // the resets
    g.lineWidth = 1; g.strokeStyle = css("--grid");
    for (let v = 0; v <= 3; v++) { const px = Math.round(X(v)) + 0.5; g.beginPath(); g.moveTo(px, 6); g.lineTo(px, axis - 14); g.stroke(); }
    g.strokeStyle = css("--alt1"); g.setLineDash([4, 3]); g.lineWidth = 1.2;
    for (let v = 1; v <= 3; v++) { g.beginPath(); g.moveTo(X(v), upd.y - 4); g.lineTo(X(v), gate.top + gate.h); g.stroke(); }
    g.setLineDash([]);

    // the costs, one lane each, with the duration after the bar
    for (const stage of t.stages) {
      const [ly, y, color] = LANES[stage.key], end = X(stage.end);
      label(s.lanes[stage.key], ly);
      g.fillStyle = css(color); g.fillRect(X(stage.start), y, Math.max(2, end - X(stage.start)), 10);
      if (stage.key === "exec") {
        g.fillStyle = css("--margin"); g.beginPath();
        g.moveTo(end, y - 1); g.lineTo(end + 6, y + 5); g.lineTo(end, y + 11); g.lineTo(end - 6, y + 5); g.closePath(); g.fill();
      }
      const dur = `${fix(stage.dur)} Tₛ`;
      g.font = FONT; g.textAlign = "left";
      g.fillStyle = css("--panel"); g.fillRect(end + 8, y - 1, g.measureText(dur).width + 4, 12);
      g.fillStyle = css("--text"); g.fillText(dur, end + 10, y + 9);
    }
    const sx = X(t.phase), sy = LANES.adc[1] + 12;   // the sample, dotted down to the delays it starts
    g.strokeStyle = css("--il"); g.lineWidth = 1; g.setLineDash([2, 3]);
    g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx, ann.top + ann.step * (t.status === "limit" ? 1 : 2)); g.stroke(); g.setLineDash([]);
    g.fillStyle = css("--il"); g.beginPath(); g.moveTo(sx, sy - 14); g.lineTo(sx + 6, sy); g.lineTo(sx - 6, sy); g.closePath(); g.fill();

    // the update events: the one that loads the write is filled and named; at the limit, both candidates
    label(s.lanes.upd, upd.label);
    for (let v = 1; v <= 3; v++) {
      const px = X(v), loads = t.loads.includes(v);
      g.fillStyle = g.strokeStyle = css("--alt1"); g.lineWidth = 1.6;
      g.beginPath(); g.moveTo(px - 6, upd.y); g.lineTo(px + 6, upd.y); g.lineTo(px, upd.y + 10); g.closePath();
      if (loads && t.status !== "limit") g.fill(); else { g.fillStyle = css("--panel"); g.fill(); g.stroke(); }
      if (!loads) continue;
      g.fillStyle = css("--text"); g.font = "600 11px system-ui, sans-serif"; g.textAlign = "left";
      g.fillText(s.load + (t.status === "limit" ? " ?" : ""), px + 9, upd.y + 9);
      g.font = FONT;
    }

    // the gate: on from each reset for the period's duty
    label(s.lanes.gate, gate.label);
    const gy = on => (on ? gate.top + 2 : gate.top + gate.h);
    const wave = (duty, color, dash, alpha, width, fill) => {
      g.strokeStyle = g.fillStyle = css(color); g.lineWidth = width;
      if (fill) { g.globalAlpha = 0.14; for (let n = 0; n < 3; n++) g.fillRect(X(n), gy(true), X(n + duty(n)) - X(n), gy(false) - gy(true)); }
      g.globalAlpha = alpha; g.setLineDash(dash); g.beginPath(); g.moveTo(X(X0), gy(false));
      for (let n = 0; n < 3; n++) {
        const a = X(n), b = X(n + duty(n));
        g.lineTo(a, gy(false)); g.lineTo(a, gy(true)); g.lineTo(b, gy(true)); g.lineTo(b, gy(false));
      }
      g.lineTo(X(3), gy(false)); g.stroke(); g.globalAlpha = 1; g.setLineDash([]);
    };
    wave(() => t.Do, "--hg", [4, 3], 0.6, 1.4, false);
    wave(n => t.duty(n), "--hg", [], 1, 2, true);
    if (t.status === "limit") {   // loaded at (k+2)Tₛ instead, only period k+1 differs
      const b = X(1 + t.duty(1, t.loads[1]));
      g.strokeStyle = css("--margin"); g.lineWidth = 1.6; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(X(1), gy(true)); g.lineTo(b, gy(true)); g.lineTo(b, gy(false)); g.stroke(); g.setLineDash([]);
    }

    // the moved edge, ringed and dotted down to its bracket
    const last = ann.top + ann.step * (t.status === "limit" ? 1 : 2);
    for (const e of t.edges) {
      g.strokeStyle = css("--bad"); g.lineWidth = 2; g.beginPath(); g.arc(X(e), gate.top + gate.h / 2 + 1, 6, 0, 7); g.stroke();
      g.setLineDash([2, 3]); g.lineWidth = 1; g.beginPath(); g.moveTo(X(e), gate.top + gate.h + 4); g.lineTo(X(e), last + 4); g.stroke(); g.setLineDash([]);
    }

    // brackets: t_c, t_m, t_d; at the limit, the two possible t_d
    const bracket = (a, b, row, sub, color = "--text") => {
      const y = ann.top + ann.step * row, xa = X(a), xb = X(b);
      g.strokeStyle = g.fillStyle = css(color); g.lineWidth = 1.4;
      g.beginPath(); g.moveTo(xa, y - 5); g.lineTo(xa, y + 5); g.moveTo(xb, y - 5); g.lineTo(xb, y + 5); g.moveTo(xa, y); g.lineTo(xb, y); g.stroke();
      // "t" with its subscript over the bracket when it fits, else to its right (or left at the edge)
      g.font = "italic 13px system-ui, sans-serif"; const wt = g.measureText("t").width;
      g.font = FONT; const lw = wt + g.measureText(sub).width + 1, inside = xb - xa >= lw + 12;
      let lx = inside ? (xa + xb) / 2 - lw / 2 : xb + 6;
      if (lx + lw > right) lx = xa - 6 - lw;
      const ly = inside ? y - 3 : y + 3;
      if (inside) { g.fillStyle = css("--panel"); g.fillRect(lx - 2, ly - 11, lw + 4, 12); }
      g.fillStyle = css(color); g.textAlign = "left";
      g.font = "italic 13px system-ui, sans-serif"; g.fillText("t", lx, ly);
      g.font = FONT; g.fillText(sub, lx + wt + 1, ly + 3);
    };
    if (t.status === "limit") t.edges.forEach((e, i) => bracket(t.phase, e, i, "d ?", "--bad"));
    else {
      bracket(t.phase, t.loads[0], 0, "c");
      bracket(t.loads[0], t.edges[0], 1, "m");
      bracket(t.phase, t.edges[0], 2, "d", "--bad");
    }

    g.fillStyle = css("--muted"); g.font = FONT;
    for (let v = 0; v <= 3; v++) {
      g.textAlign = v === 3 ? "right" : "center";
      g.fillText(v === 0 ? "kTₛ" : `(k+${v})Tₛ`, v === 3 ? right : X(v), axis);
    }
    g.textAlign = "left";
    for (const [name, y] of labels) {
      const x = X(0) + 10;
      g.fillStyle = css("--panel"); g.fillRect(x - 2, y - 10, richText(g, name, x, y, true) + 4, 13);
      g.fillStyle = css("--muted"); richText(g, name, x, y);
    }
  }
  update();
}
