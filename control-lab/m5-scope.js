// M5, "the aeropendulum": the scope of the live bench. Two charts over one time window and cursor (the angle against its target; the command asked against the
// one applied), side by side when the panel is wide (m5-scope.css), what was observed up to the cursor, and the values at it. m5-bench.js owns the transport and the data and calls draw(). Nothing after frames[index] is read,
// in either run, the scales included: a replay does not show its future. The frames are m5-live.js's, in SI; a run of the lesson has no stop, saturated or
// held, and what a run lacks reads "—", never "no". The run on screen is A and the one it is compared with is B, as in the bench; they are paired by t, not
// by position. Each change of a PI-D run's gains is marked on both charts, listed below the numbers and readable in the table.
//
//   makeScope(root, { pt }) → { draw(frames, index, ghostFrames = null, gainsA = null, gainsB = null), destroy() }
//   frames (A), ghostFrames (B): arrays of frames with t ascending; index: the sample under the cursor, inclusive
//   gainsA, gainsB: the confirmed inputs { kp, ki, kd } of a PI-D run, aligned with its frames by index and only appended to; null for any other run
import { RAD } from "./m5-plant.js";
import { num } from "/assets/pcl/i18n.js";
import { sizeCanvas, niceStep, css, trimZeros, FONT, timeGrid, valueAxis, trace, cursorLine, cursorDot, cursorSpan, cursorTime } from "/assets/pcl/plot.js";
import { el } from "/assets/notes/widgets/common.js";

const BAND = 1 * RAD + 1e-9;          // of the target, for the time observed near it; both limits are inside despite the rounding in radians
const AUTO = "auto", FULL = 10, STEP = 2;      // s: AUTO grows from STEP in steps of STEP with the time at the cursor, then follows its last FULL
const WINDOWS = [AUTO, FULL, 30, 0];  // s; 0: the whole run up to the cursor, FULL at least
const SAME_T = 1e-6;                  // s: two samples of the same instant
const LINE = {
  ref: { color: "--vref", width: 1.4, dash: [6, 4] }, theta: { color: "--vout", width: 2 },
  u: { color: "--running", width: 1.4, dash: [6, 4] }, ua: { color: "--lg", width: 2 },
  other: { color: "--margin", width: 2, dash: [2, 3] }, otherRef: { color: "--margin", width: 1.2, dash: [9, 3, 2, 3] },      // B, in the bench's colour for it
};
const GAINS = [["Kp", "kp", 2, "1/rad"], ["Ki", "ki", 2, "1/(rad·s)"], ["Kd", "kd", 3, "s/rad"]];      // name, field, decimals of the bench's slider, unit
const MARK = [{ color: "--text", dash: [1, 3] }, { color: "--margin", dash: [5, 2, 1, 2] }];      // a change of gains in A and in B: never solid, as the cursor is

// The samples of a run up to sample `last` and time `until`, ending at the first time that is not a number: a diverged run of the lesson leaves NaN there
function upTo(frames, last, until) {
  let n = 0;
  while (n <= last && Number.isFinite(frames[n]?.t) && frames[n].t <= until) n++;
  return n;
}

// The points of one signal in [from, frames[n − 1].t], in px on x: each pixel column keeps its first, lowest, highest and last value
function pointsOf(frames, n, get, from, x, held) {
  let k = n;
  while (k > 0 && frames[k - 1].t >= from) k--;
  const out = [];
  let col = null, at, first, low, high, last;
  const flush = () => {
    if (col === null) return;
    out.push([at, first]);
    if (low !== high) out.push([at, low], [at, high], [at, last]);
  };
  for (k = Math.max(0, k - 1); k < n; k++) {
    const v = get(frames[k]);
    if (!Number.isFinite(v)) continue;
    const px = x(frames[k].t);
    if (Math.floor(px) !== col) {
      flush();
      if (held && col !== null) out.push([px, last]);      // a held value stays until the sample that changes it
      col = Math.floor(px); at = px; first = low = high = v;
    } else { if (v < low) low = v; if (v > high) high = v; }
    last = v;
  }
  flush();
  return out;
}

// What the run showed from its first sample to the cursor. saturated and stop are null in a run that does not record them
function observed(frames, n) {
  const now = frames[n - 1];
  let peak = null, saturated = null, stop = null;
  for (let k = 0; k < n; k++) {
    const f = frames[k];
    if (Number.isFinite(f.ua)) peak = Math.max(peak ?? 0, Math.abs(f.ua));
    if (typeof f.saturated === "boolean") saturated = (saturated ?? 0) + f.saturated;
    if (typeof f.stop === "boolean") stop = (stop ?? 0) + f.stop;
  }
  // back from the cursor, with the same target and within the band
  const near = f => f.ref === now.ref && Math.abs(f.ref - f.theta) <= BAND;
  let j = n - 1, within = null, held = false;
  if (near(now)) {
    while (j > 0 && near(frames[j - 1])) j--;
    within = now.t - frames[j].t;
    for (let k = j; k < n; k++) if (frames[k].held === true) held = true;
  }
  return { peak, saturated, stop, within, held };
}

// The first of the highest angles from the first sample of a run to the cursor, or to its end if it ended before; null without an angle
function highest({ frames, n }) {
  let at = null;
  for (let k = 0; k < n; k++) if (Number.isFinite(frames[k].theta) && (!at || frames[k].theta > at.theta)) at = frames[k];
  return at;
}

// The changes of gains inside the window: a faint line at each, under the traces, and its words in the strip above the plot. What would touch shares one label
function gainMarks(g, events, { x, left, end, top, bottom }) {
  const columns = [];      // one per pixel column that has a change
  for (const e of events) {
    const px = Math.floor(x(e.t)) + 0.5;
    let c = columns.at(-1);
    if (c?.first !== px) columns.push(c = { first: px, last: px, bits: [0, 0], n: [0, 0] });
    c.bits[e.who] |= e.bits; c.n[e.who]++;
  }

  g.save();
  g.lineWidth = 1; g.globalAlpha = 0.6;
  MARK.forEach(({ color, dash }, who) => {
    g.strokeStyle = css(color); g.setLineDash(dash); g.beginPath();
    let drawn = -Infinity;      // dense changes: lines at least 4 px apart
    for (const c of columns) {
      if (!c.n[who] || c.first - drawn < 4) continue;
      drawn = c.first;
      g.moveTo(drawn, top - 1); g.lineTo(drawn, bottom);
    }
    g.stroke();
  });
  g.restore();

  g.font = "600 10px system-ui, sans-serif";
  const fit = c => {
    c.parts = [0, 1].filter(who => c.n[who]).map(who => {
      const words = (who ? "B " : "") + GAINS.filter((_, i) => c.bits[who] & (1 << i)).map(([name]) => name).join(" ") + (c.n[who] > 1 ? ` ×${c.n[who]}` : "");
      return { who, words, width: g.measureText(words).width };
    });
    const width = c.parts.reduce((sum, p) => sum + p.width + 7, -7);
    c.lx = Math.max(left, Math.min(c.first - 1, end - width)); c.end = c.lx + width;
    return c;
  };
  const join = (a, b) => {
    a.last = b.last;
    for (const who of [0, 1]) { a.bits[who] |= b.bits[who]; a.n[who] += b.n[who]; }
    fit(a);
  };
  const labels = [];
  for (const c of columns) {
    const before = labels.at(-1);
    if (before && c.first < before.end + 8) join(before, c); else labels.push(fit(c));
    // a label pushed back from the right edge may reach the one before it
    while (labels.length > 1 && labels.at(-1).lx < labels.at(-2).end + 8) { const next = labels.pop(); join(labels.at(-1), next); }
  }
  for (const c of labels) {
    let px = c.lx;
    for (const p of c.parts) { g.fillStyle = css(MARK[p.who].color); g.fillText(p.words, px, top - 5); px += p.width + 7; }
    if (c.last > c.first) { g.strokeStyle = css("--muted"); g.beginPath(); g.moveTo(c.first, top - 1.5); g.lineTo(c.last, top - 1.5); g.stroke(); }      // what a label of several covers
  }
  g.font = FONT;
}

export function makeScope(root, { pt }) {
  const say = (en, br) => (pt ? br : en);
  const fixed = (v, digits) => (Number.isFinite(v) ? num((Math.abs(v) < 0.5 / 10 ** digits ? 0 : v).toFixed(digits)) : "—");
  const signed = (v, digits) => (Number.isFinite(v) && v >= 0.5 / 10 ** digits ? "+" : "") + fixed(v, digits);
  const withUnit = (text, unit) => (text === "—" ? text : text + unit);
  const flag = v => (typeof v === "boolean" ? (v ? say("yes", "sim") : say("no", "não")) : "—");
  const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };

  // ---- the parts, built once ----

  const time = el("span", { class: "m5b-sc-time" });
  const windowName = w => (w === AUTO ? say(`auto (up to ${FULL} s)`, `automática (até ${FULL} s)`) : w ? `${w} s` : say("all", "tudo"));
  const select = el("select", {}, ...WINDOWS.map(w => el("option", { value: String(w), text: windowName(w) })));
  select.value = AUTO;

  const key = (name, words) => {
    const line = LINE[name], swatch = el("i", { "aria-hidden": "true", class: line ? "m5b-sc-line" : `m5b-sc-${name}` });
    if (line) Object.assign(swatch.style, { borderTopColor: `var(${line.color})`, borderTopStyle: line.dash ? (line.dash[0] < 4 ? "dotted" : "dashed") : "solid" });
    return el("span", {}, swatch, words);
  };
  const keys = {
    other: [key("other", say("B: angle θ", "B: ângulo θ")), key("other", say("B: applied ua", "B: aplicado ua"))],
    otherRef: key("otherRef", say("B: target", "B: alvo")),
    held: [key("held", say("arm held by hand", "braço seguro pela mão")), key("held", say("arm held by hand", "braço seguro pela mão"))],
  };
  const chart = (title, kind, legend) => {
    const canvas = el("canvas", { role: "img", class: `m5b-sc-canvas m5b-sc-${kind}` });
    return { canvas, box: el("div", { class: "m5b-sc-chart" }, el("h3", { text: title }), el("p", { class: "m5b-sc-legend" }, ...legend), canvas) };
  };
  const angle = chart(say("Angle (°)", "Ângulo (°)"), "angle", [
    key("theta", say("angle θ", "ângulo θ")), key("ref", say("target", "alvo")), key("error", say("error", "erro")), keys.other[0], keys.otherRef, keys.held[0]]);
  const command = chart(say("Command (0 to 1)", "Comando (0 a 1)"), "command", [
    key("ua", say("applied ua", "aplicado ua")), key("u", say("asked u", "pedido u")), keys.other[1], keys.held[1]]);

  const stats = el("dl", { class: "m5b-sc-stats" });
  const stat = words => {
    const value = el("dd");
    stats.append(el("div", {}, el("dt", { text: words }), value));
    return value;
  };
  const shown = {
    error: stat(say("Error now (target − θ)", "Erro agora (alvo − θ)")),
    speed: stat(say("Speed ω now", "Velocidade ω agora")),
    within: stat(say("Seen within ±1° of the target, without leaving", "Visto a ±1° do alvo, sem sair")),
    command: stat(say("Applied |ua|: now · largest", "|ua| aplicado: agora · maior")),
    saturated: stat(say("Command limited (saturated)", "Comando limitado (saturado)")),
    stop: stat(say("Arm at a stop", "Braço no batente")),
  };

  const ROWS = [
    [say("Angle θ (°)", "Ângulo θ (°)"), f => fixed(f.theta / RAD, 2)],
    [say("Target (°)", "Alvo (°)"), f => fixed(f.ref / RAD, 2)],
    [say("Error (°)", "Erro (°)"), f => signed((f.ref - f.theta) / RAD, 2)],
    [say("Speed ω (°/s)", "Velocidade ω (°/s)"), f => fixed(f.omega / RAD, 1)],
    [say("Sensor A0 (°)", "Sensor A0 (°)"), f => fixed(f.a0 / RAD, 2)],
    [say("Estimated speed A1 (°/s)", "Velocidade estimada A1 (°/s)"), f => fixed(f.a1 / RAD, 1)],
    [say("Asked u", "Pedido u"), f => fixed(f.u, 3)],
    [say("Applied ua", "Aplicado ua"), f => fixed(f.ua, 3)],
    [say("Saturated", "Saturado"), f => flag(f.saturated)],
    [say("At a stop", "No batente"), f => flag(f.stop)],
    [say("Held by hand", "Seguro pela mão"), f => flag(f.held)],
  ];
  const PEAK_ROWS = [      // read from the sample of the peak, not from the one at the cursor
    [say("Peak θ up to the cursor (°)", "Pico de θ até o cursor (°)"), f => fixed(f.theta / RAD, 2)],
    [say("First time at peak θ (s)", "Primeiro instante no pico de θ (s)"), f => fixed(f.t, 2)],
  ];
  const GAIN_ROWS = GAINS.map(([name, field, digits, unit]) => [      // read from the input of the sample at the cursor
    say(`${name} in use (${unit})`, `${name} em uso (${unit})`), input => fixed(input?.[field], digits),
  ]);
  const otherHead = el("th", { scope: "col", text: "B" });
  const cells = [...ROWS, ...PEAK_ROWS, ...GAIN_ROWS].map(([words]) => ({ words, mine: el("td"), other: el("td") }));
  const table = el("table", { class: "m5b-sc-table" },
    el("thead", {}, el("tr", {}, el("th", { scope: "col", text: say("At the cursor", "No cursor") }), el("th", { scope: "col", text: "A" }), otherHead)),
    el("tbody", {}, ...cells.map(c => el("tr", {}, el("th", { scope: "row", text: c.words }), c.mine, c.other))));

  const changesTitle = el("summary"), changesList = el("ol", { tabindex: "0", "aria-label": say("Gain changes up to the cursor", "Ajustes dos ganhos até o cursor") });
  const changes = el("details", { class: "m5b-sc-changes", id: "m5b-changes" }, changesTitle, changesList);

  root.classList.add("m5b-sc");
  root.replaceChildren(
    el("div", { class: "m5b-sc-head" }, time, el("label", {}, say("Time window", "Janela de tempo"), select)),
    el("div", { class: "m5b-sc-charts" }, angle.box, command.box), stats, changes,
    el("p", { class: "m5b-sc-note", text: say(
      "These count only what was seen up to the cursor: the time within ±1° is not the settling time. For the overshoot and settling time of a single step, run it in the simulator below and read its results.",
      "Contam só o que foi visto até o cursor: o tempo a ±1° não é o tempo de acomodação. Para a ultrapassagem e o tempo de acomodação de um degrau isolado, rode-o no simulador abaixo e leia os resultados.") }),
    el("details", { class: "m5b-sc-more" }, el("summary", { text: say("All values at the cursor", "Todos os valores no cursor") }), table));

  // ---- the changes of gains ----

  // The samples of each record whose confirmed gains differ from those of the sample before. A record only grows at its end, so it is scanned once
  const scans = new WeakMap();
  function changesOf(frames, gains, n, who) {
    if (!Array.isArray(gains)) return [];
    let scan = scans.get(gains);
    if (scan?.frames !== frames) scans.set(gains, scan = { frames, next: 1, found: [] });
    for (; scan.next < Math.min(n, gains.length); scan.next++) {
      const k = scan.next, said = [];
      let bits = 0;
      GAINS.forEach(([name, field, digits], i) => {
        const was = gains[k - 1]?.[field], is = gains[k]?.[field];
        if (!Number.isFinite(was) || !Number.isFinite(is) || was === is) return;
        bits |= 1 << i;
        said.push(say(`${name} from ${fixed(was, digits)} to ${fixed(is, digits)}`, `${name} de ${fixed(was, digits)} para ${fixed(is, digits)}`));
      });
      const t = frames[k].t;
      if (bits) scan.found.push({ k, t, who, bits, text: `t = ${fixed(t, 2)} s · ${who ? "B" : "A"} · ${said.join(" · ")}` });
    }
    let end = scan.found.length;
    while (end && scan.found[end - 1].k >= n) end--;
    return scan.found.slice(0, end);
  }

  // The history's lines in the page: only those that differ from the events are removed or added
  const listed = [];
  function history(events) {
    let same = 0;
    while (same < listed.length && same < events.length && listed[same].text === events[same].text) same++;
    for (const line of listed.splice(same)) line.node.remove();
    const added = events.slice(same).map(({ text }) => ({ text, node: el("li", { text }) }));
    changesList.append(...added.map(line => line.node));
    for (const line of added) listed.push(line);
    changes.hidden = !events.length;
    changes.setAttribute("data-count", String(events.length));
    set(changesTitle, say(`Gain changes (${events.length})`, `Ajustes dos ganhos (${events.length})`));
  }

  // ---- one chart ----

  function paint({ canvas }, { run, other, from, to, T, low, high, lines, error, empty, marks }) {
    if (!canvas.clientWidth) return;
    const [g, w, h] = sizeCanvas(canvas, canvas);
    // right: more than half of the widest time label; top: the strip of the gains' labels, kept without them so the grid does not move
    const left = 40, right = 20, top = 15, bottom = 22, pw = w - left - right, ph = h - top - bottom;
    const x = t => left + (t - from) / (to - from) * pw;
    g.font = FONT;
    const y = valueAxis(g, { low, high, top, height: ph, x0: left, x1: left + pw, side: "left", color: "--muted", unit: "", fmt: num, boldZero: true });
    const step = niceStep(to - from, Math.max(2, Math.min(8, Math.floor(pw / 60)))), label = t => num(trimZeros(t.toFixed(2))) + " s";
    const cursor = run ? label(T) : null;
    timeGrid(g, { from, to, step, x, top, bottom: top + ph, h, label, avoid: run ? cursorSpan(g, cursor, x(T), left, left + pw) : null });
    if (!run) {
      if (empty) { g.fillStyle = css("--muted"); g.textAlign = "center"; g.fillText(empty, left + pw / 2, top + ph / 2); g.textAlign = "left"; }
      return;
    }
    const { frames, n } = run;
    let k0 = n - 1;
    while (k0 > 0 && frames[k0].t > from) k0--;

    g.save();
    g.beginPath(); g.rect(left, top, pw, ph); g.clip();
    // the hand's intervals, up to the cursor
    g.fillStyle = css("--muted"); g.globalAlpha = 0.16;
    for (let k = k0; k < n; k++) {
      if (frames[k].held !== true) continue;
      let end = k;
      while (end + 1 < n && frames[end + 1].held === true) end++;
      g.fillRect(x(frames[k].t), top, Math.max(2, x(frames[Math.min(end + 1, n - 1)].t) - x(frames[k].t)), ph);
      k = end;
    }
    if (error) {      // the area between the target and the angle
      g.fillStyle = css("--vout"); g.globalAlpha = 0.14; g.beginPath();
      for (let k = k0 + 1, a = k0; k < n; k++) {
        const x0 = x(frames[a].t), x1 = x(frames[k].t);
        if (x1 - x0 < 1 && k < n - 1) continue;
        const y0 = y(frames[a].ref / RAD), y1 = y(frames[a].theta / RAD);
        if (Number.isFinite(y0 + y1)) g.rect(x0, Math.min(y0, y1), x1 - x0, Math.abs(y1 - y0));
        a = k;
      }
      g.fill();
    }
    g.restore();

    gainMarks(g, marks, { x, left, end: w - 2, top, bottom: top + ph });
    cursorLine(g, x(T), top, top + ph);
    for (const line of lines) {
      const of = line.other ? other : run;
      if (!of?.n) continue;
      const style = LINE[line.style];
      // the clip is 2 px wider than the plot: a step at either end keeps its whole width
      trace(g, { left: left - 2, width: pw + 4, height: h, color: style.color, style, points: pointsOf(of.frames, of.n, line.get, from, x, line.held), x: v => v, y });
    }
    for (const line of lines) {
      const f = line.other ? other?.at : run.frames[n - 1], v = f ? line.get(f) : NaN;
      if (line.dot && Number.isFinite(v)) cursorDot(g, x(T), y(v), LINE[line.style].color);
    }
    cursorTime(g, cursor, x(T), left, left + pw, h);
  }

  // ---- a draw ----

  let last = [[], -1, null, null, null], width = 0, gone = false;

  function render() {
    if (gone) return;
    const [frames, index, ghost, gainsA, gainsB] = last;
    const n = Array.isArray(frames) && index >= 0 ? upTo(frames, Math.min(Math.floor(index), frames.length - 1), Infinity) : 0;
    const run = n ? { frames, n } : null, now = run ? frames[n - 1] : null, T = now ? now.t : 0;
    let other = null;
    if (run && Array.isArray(ghost)) {
      const m = upTo(ghost, ghost.length - 1, T + SAME_T);
      // the comparison's sample of the same instant: none when that run had already ended
      if (m) other = { frames: ghost, n: m, at: Math.abs(ghost[m - 1].t - T) <= SAME_T ? ghost[m - 1] : null };
    }
    const span = select.value === AUTO ? Math.min(FULL, Math.max(STEP, Math.ceil((T - SAME_T) / STEP) * STEP)) : Number(select.value);
    const from = span ? Math.max(0, T - span) : 0, to = span ? from + span : Math.max(FULL, T);

    // the scales: the two runs from their first sample to the cursor, so they only grow as it advances
    let aLow = 0, aHigh = 30, cLow = 0, cHigh = 1, held = false;
    const angleFit = v => { if (Number.isFinite(v)) { aLow = Math.min(aLow, v / RAD); aHigh = Math.max(aHigh, v / RAD); } };
    const commandFit = v => { if (Number.isFinite(v)) { cLow = Math.min(cLow, v); cHigh = Math.max(cHigh, v); } };
    for (let k = 0; k < n; k++) {
      const f = frames[k];
      angleFit(f.ref); angleFit(f.theta); commandFit(f.u); commandFit(f.ua);
      if (f.held === true && f.t >= from) held = true;
    }
    let targetsDiffer = false;
    for (let k = 0, i = 0; k < (other?.n ?? 0); k++) {
      const f = other.frames[k];
      angleFit(f.ref); angleFit(f.theta); commandFit(f.ua);
      while (i < n - 1 && frames[i].t < f.t - SAME_T) i++;
      if (Math.abs(frames[i].t - f.t) <= SAME_T && Math.abs(frames[i].ref - f.ref) > 1e-9) targetsDiffer = true;
    }
    aLow = Math.floor(aLow / 15) * 15; aHigh = Math.ceil(aHigh * 1.04 / 15) * 15;
    cLow = Math.floor(cLow * 4) / 4; cHigh = Math.ceil(cHigh * 4) / 4;

    for (const k of [...keys.other, otherHead, ...cells.map(c => c.other)]) k.hidden = !other;
    keys.otherRef.hidden = !targetsDiffer;
    for (const k of keys.held) k.hidden = !held;

    // the changes of both runs up to the cursor, in time order, A first at the same instant
    const mine = run ? changesOf(frames, gainsA, n, 0) : [], theirs = other ? changesOf(ghost, gainsB, other.n, 1) : [];
    const events = [];
    for (let i = 0, j = 0; i < mine.length || j < theirs.length;)
      events.push(j >= theirs.length || (i < mine.length && mine[i].t <= theirs[j].t + SAME_T) ? mine[i++] : theirs[j++]);
    history(events);

    const empty = say("No samples yet", "Ainda sem amostras");
    const theta = f => f.theta / RAD, ref = f => f.ref / RAD;
    const shared = { run, other, from, to, T, empty, marks: events.filter(e => e.t >= from - SAME_T) };
    paint(angle, { ...shared, low: aLow, high: aHigh, error: true, lines: [
      ...(targetsDiffer ? [{ style: "otherRef", get: ref, held: true, other: true }] : []),
      { style: "ref", get: ref, held: true, dot: true }, { style: "theta", get: theta, dot: true }, { style: "other", get: theta, other: true, dot: true }] });
    paint(command, { ...shared, empty: null, low: cLow, high: cHigh, error: false, lines: [
      { style: "ua", get: f => f.ua, held: true, dot: true }, { style: "u", get: f => f.u, held: true, dot: true }, { style: "other", get: f => f.ua, held: true, other: true, dot: true }] });

    // the numbers
    set(time, now ? `t = ${fixed(T, 2)} s` : empty);
    const seen = run ? observed(frames, n) : null;
    const count = c => (c === null || c === undefined ? "—" : say(`${fixed(c * 0.02, 2)} s (${c} of ${n} samples)`, `${fixed(c * 0.02, 2)} s (${c} de ${n} amostras)`));
    set(shown.error, withUnit(signed(now ? (now.ref - now.theta) / RAD : NaN, 1), "°"));
    set(shown.speed, withUnit(fixed(now ? now.omega / RAD : NaN, 0), "°/s"));
    set(shown.within, !seen ? "—" : seen.within === null ? say("outside ±1° now", "fora de ±1° agora")
      : fixed(seen.within, 2) + " s" + (seen.held ? say(" (arm held)", " (braço seguro)") : ""));
    set(shown.command, `${fixed(now ? Math.abs(now.ua) : NaN, 2)} · ${fixed(seen ? seen.peak : NaN, 2)}`);
    set(shown.saturated, count(seen?.saturated));
    set(shown.stop, count(seen?.stop));
    ROWS.forEach(([, read], i) => {
      set(cells[i].mine, now ? read(now) : "—");
      set(cells[i].other, other?.at ? read(other.at) : "—");
    });
    const peak = run && highest(run), otherPeak = other && highest(other);
    PEAK_ROWS.forEach(([, read], i) => {
      const c = cells[ROWS.length + i];
      set(c.mine, peak ? read(peak) : "—");
      set(c.other, otherPeak ? read(otherPeak) : "—");
    });
    GAIN_ROWS.forEach(([, read], i) => {
      const c = cells[ROWS.length + PEAK_ROWS.length + i];
      set(c.mine, read(run ? gainsA?.[n - 1] : null));
      set(c.other, read(other?.at ? gainsB?.[other.n - 1] : null));
    });

    const beside = (read, unit) => (other?.at ? " B: " + withUnit(read(other.at), unit) + "." : "");
    angle.canvas.setAttribute("aria-label", !now ? say("Angle chart: no samples yet.", "Gráfico do ângulo: ainda sem amostras.") : say(
      `Angle at t = ${fixed(T, 2)} s: angle ${fixed(theta(now), 1)}°, target ${fixed(ref(now), 1)}°.`,
      `Ângulo em t = ${fixed(T, 2)} s: ângulo ${fixed(theta(now), 1)}°, alvo ${fixed(ref(now), 1)}°.`) + beside(f => fixed(theta(f), 1), "°"));
    command.canvas.setAttribute("aria-label", !now ? say("Command chart: no samples yet.", "Gráfico do comando: ainda sem amostras.") : say(
      `Command at t = ${fixed(T, 2)} s: asked ${fixed(now.u, 2)}, applied ${fixed(now.ua, 2)}.`,
      `Comando em t = ${fixed(T, 2)} s: pedido ${fixed(now.u, 2)}, aplicado ${fixed(now.ua, 2)}.`) + beside(f => fixed(f.ua, 2), ""));
  }

  // ---- redrawn when the window, the width or the theme changes, also while paused ----

  select.addEventListener("change", render);
  const sized = new ResizeObserver(() => { if (root.clientWidth !== width) { width = root.clientWidth; render(); } });
  sized.observe(root);
  const themed = new MutationObserver(render);
  themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const dark = window.matchMedia("(prefers-color-scheme: dark)");
  dark.addEventListener("change", render);
  render();

  return {
    draw(frames, index, ghostFrames = null, gainsA = null, gainsB = null) { last = [frames, index, ghostFrames, gainsA, gainsB]; render(); },
    destroy() {
      gone = true;
      sized.disconnect(); themed.disconnect();
      dark.removeEventListener("change", render);
      root.classList.remove("m5b-sc");
      root.replaceChildren();
    },
  };
}
