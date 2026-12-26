// M9. The records come back from the worker, one per saved run. Only the log
// columns are visible here. A twin preview never stands in for a saved run.
import { partsOf } from "./m9-delivery.js";
import { faultOf } from "./m9-criteria.js";
import { DEFAULT_MOTOR } from "./m9-plant.js";
import { latest, lowSupply, menuOf, ROLES } from "./m9-session.js";
import { CALIBRATION as C, COUNT, FLAGS, angleGap, arrival, finalDuty, finalSpeed, ladderBounds, lagCounts,
  speedOf, startTime, startsOf, timeTo } from "./m9-sim.js";
import { labelSpot, windowStats } from "./kit-page.js";
import { bucketsOf, stairs, watchTheme } from "../assets/notes/widgets/common.js";
import { FONT, css, cursorLine, localNumber, niceStep, sizeCanvas, timeGrid, trace, trimZeros, valueAxis } from "../assets/pcl/plot.js";

const limits = C.criteria, finite = Number.isFinite;
const fix = (v, d = 3) => !finite(v) ? "—" : (Number(v.toFixed(d)) || 0).toFixed(d);
const between = (v, a, b) => Math.min(b, Math.max(a, v));
const sequence = (n, fn) => Array.from({ length: n }, (_, k) => fn(k));
const note = (c, text) => c.el("p", { class: "m9-note", text });
const source = c => c.t(c.s.mode === "file" ? "x.record.example" : "x.kit.simulated");
const read = (c, key, args) => c.t("viz." + key, args);
const roleName = (c, role) => c.t("x.role." + role);
const originName = (c, which) => read(c, ({ s1: "twin", s2: "twin.refit", s3: "twin.second", final: "col.twin" })[which]);
const startSaved = c => c.s.answers["s2-kit-start"] && c.s.answers["s2-twin-start"];
const transfer = role => ROLES[role].session === 4;
const ladderNumber = (c, run) => c.s.runs.filter(r => r.role === "ladder").indexOf(run) + 1;
const ladderSpec = test => test === "ladder-b" ? C.ladderB : C.ladder;
const recordId = data => data.test + (data.role === "ladder" ? "-run" + data.kits[0].run.at : "");

function table({ el }, caption, headers, rows) {
  return el("div", { class: "m9-scroll", tabindex: 0, role: "region", "aria-label": caption },
    el("table", {}, el("caption", { text: caption }),
      el("thead", {}, el("tr", {}, ...headers.map(text => el("th", { scope: "col", text })))),
      el("tbody", {}, ...rows.map(([head, ...cells]) => el("tr", {}, el("th", { scope: "row", text: head }),
        ...cells.map(text => el("td", { text })))))));
}

// Read a pinned prediction, even when a later revision is now on the form.
const pinned = (a, at) => a && [a.first, ...a.later].find(e => e.at === at);
function before(c, run, field) {
  const entry = pinned(c.s.answers[field], run.base.answers[field]);
  return entry?.unsure ? c.tr("Unsure", "Não sei") + " · " + entry.doubt : entry?.value;
}
// As in motorFor, a later refit can be compared with a run made without
// one. Only the worker's confirms row marks a run of the current refit.
function refitName(c, run, part, index) {
  const saved = pinned(c.s.twins.s2, run.base.twins.s2);
  const fit = saved?.parameter ? saved : latest(c.s.twins.s2);
  const confirms = part?.rows?.find(r => r[1] === "confirms")?.[3 + index]?.[0];
  const status = !saved?.parameter ? c.tr("Comparison after the run", "Comparação posterior à corrida")
    : run.role !== "confirm" || confirms == null ? ""
    : confirms ? c.tr("Current confirmation", "Confirmação atual") : c.tr("Earlier confirmation", "Confirmação anterior");
  return [originName(c, "s2"), "v" + fit.at, c.t("x.param." + fit.parameter) + " = " + fit.value, status].filter(Boolean).join(" · ");
}
function missing(c, why) {
  const [reason, who] = String(why).split(" ");
  const where = { kit: "Kit", twin: read(c, "col.twin"), base: read(c, "t.base") }[who];
  return ["—", where, c.t("crit." + reason) || read(c, "none")].filter(Boolean).join(" ");
}

const pens = [
  ["--loop", [], "○"], ["--plant", [8, 4], "△"], ["--margin", [2, 3], "×"],
  ["--text", [10, 3, 2, 3], "□"], ["--muted", [4, 4], ""], ["--muted", [], ""],
];
function line(id, name, pen, values, digits, held = false, thin = false) {
  const [color, dash, mark] = pens[pen];
  return { id, name, color, dash, mark, values, digits, held, width: thin ? 1 : 1.8 };
}
function segments(profile, Ts) {
  const { starts, n } = startsOf(profile, 1 / Ts);
  return profile.map((p, i) => ({ ...p, k0: starts[i], k1: starts[i + 1] ?? n, from: profile[i - 1]?.ref ?? 0 }));
}
function series(log, run, profile, id, name, pen, model = false) {
  const { count, ref, u, Ts, n } = log, spans = segments(profile, Ts);
  const speed = speedOf(count, Ts), voltage = Float64Array.from(u, v => v * run.supply);
  const step = spans.find(x => x.kind === "speed" && x.ref !== 0);
  const lag = new Float64Array(transfer(run.role) && step ? n : 0).fill(NaN);
  // Only the closed-loop step has a lag. The last point is the very reading
  // used by computePart, before the coast, not an integral of centred speed.
  if (transfer(run.role) && step) for (let k = step.k0; k < Math.min(n, step.k1); k++)
    lag[k] = lagCounts(log, { k0: step.k0, k1: k + 1 });
  return { log, run, id, name, spans, count, ref, u, speed, voltage, lag, model,
    signal: (values, digits, held) => line(id, name, pen, values, digits, held, model && transfer(run.role)) };
}

function windows(c, data) {
  const { n, Ts, role, steps, spans, test } = data, views = [];
  const at = seconds => Math.round(seconds / Ts);
  const add = (id, name, a, b, origin = 0, more = {}) => {
    if (a < n && b > a) views.push({ id, name, a, b: Math.min(n - 1, b - 1), origin, ...more });
  };
  if (role === "ladder") {
    const spec = ladderSpec(test);
    const bounds = ladderBounds(spec, 1 / Ts);
    bounds.forEach(([a, b], i) => add("rep" + i, read(c, "repeat", { n: i + 1 }), a, b));
    for (const [sign, label] of [[1, "pos"], [-1, "neg"]]) {
      const up = spans.filter(p => p.volts * sign > 0).slice(0, spec.levels.length);
      add(label, read(c, "rise." + label), up[0].k0, up.at(-1).k1, up[0].k0);
    }
  }
  add("all", read(c, "all"), 0, n, transfer(role) ? spans[1].k0 : 0);
  if (role === "position") steps.forEach(({ k0, k1 }, i) => {
    add("move" + i, read(c, "move", { n: i + 1 }), k0 - at(0.02), k0 + at(0.25) + 1, k0);
    add("stop" + i, read(c, "stop", { n: i + 1 }), k1 - at(0.2), k1, k0, { stop: true });
  });
  else if (data.speed || transfer(role)) {
    steps.forEach(({ k0, k1, ref, from }, i) =>
      add("step" + i, read(c, "stretch", { x: from, y: ref }), k0, k1, k0));
    if (data.speed && c.s.answers["s2-where"] && steps.length) {
      const a = steps[0].k0;
      add("start", read(c, "start") + " · 150 ms", a, a + at(0.15) + 1, a, { start: true });
    }
  }
  return views;
}

// All arrays use the sample index of the log, including the 0.1 s lead of T.
// The zero of time changes for a zoom, never the zero of an angle difference.
function gap(a, b, steps) {
  const values = new Float64Array(Math.min(a.count.length, b.count.length)).fill(NaN);
  for (const { k0, k1 } of steps) for (let k = k0; k < Math.min(values.length, k1); k++)
    values[k] = a.count[k] - a.count[k0] - b.count[k] + b.count[k0];
  return values;
}
function extent(lines, a = 0, b = Infinity) {
  let high = 0;
  for (const { values } of lines) for (let k = a; k < values.length && k <= b; k++)
    if (finite(values[k])) high = Math.max(high, Math.abs(values[k]));
  return high;
}
function symmetric(high, counts = false) {
  const edge = counts ? [8, 16, 40, 80, 200].find(v => v >= high) || Math.ceil(high / 100) * 100
    : Math.max(5, Math.ceil(high / 5) * 5);
  return [-edge, edge];
}

function panelList(c, data, view, opts) {
  const { role, Ts, kits, twins, spans, steps, speed, preview } = data;
  const position = role === "position", t = transfer(role), s1 = !speed && !position && !t;
  const shown = x => x.run.role !== "correction" || x.run.at === opts.correction;
  const sources = [...kits.filter(shown), ...twins.filter(x => shown(x) && (!t || opts.twins || preview))];
  const signal = (key, digits, held, list = sources) => list.map(s => s.signal(s[key], digits, held));
  const panels = [];
  function panel(key, lines, range, more = {}) {
    if (lines.length) panels.push({ key, title: read(c, key), lines, range, bands: [], guides: [], zeros: [], ...more });
  }
  const count = signal("count", 0, true), command = signal("u", 3, true), velocities = signal("speed", 2);
  const ref = sources.find(x => x.run.role !== "open");
  if (ref && !s1) {
    const end = ref.spans.find(x => x.kind === "disarm")?.k0 ?? ref.log.n;
    const values = Float64Array.from(ref.ref.slice(0, end), v => position ? v / COUNT : v);
    (position ? count : velocities).push(line("ref", read(c, "reference"), 4, values, position ? 1 : 2, true, true));
  }
  if (s1) {
    panel("voltage", signal("voltage", 2, true, kits), [-7, 7]);
    if (role === "zero" || role === "small") {
      panel("angle", count, symmetric(extent(count), true));
      return panels;
    }
    const bands = role === "reserved" ? spans.filter(p => p.kind === "open").slice(-limits.reserved.steps)
      .map(p => [p.k1 - Math.round(limits.reserved.tail / Ts), p.k1]) : [];
    const levels = data.parts.find(p => p.kind === "reserved")?.rows;
    panel("speed", velocities, symmetric(extent(velocities)), { bands, levels });
    if (twins.length) {
      const diff = Float64Array.from(kits[0].speed, (v, k) => v - twins[0].speed[k]);
      const x = opts.fine ? 0.5 : 2;
      panel("residual", [line("K1 − G1", read(c, "residual"), 0, diff, 3)], [-x, x]);
    }
    return panels;
  }
  if (t) {
    const { ref, overshootSeen, overshootMost } = limits.transfer;
    const guides = [[ref * (1 + overshootSeen), read(c, "t.seen")], [ref * (1 + overshootMost), read(c, "t.most")]];
    panel("speed", velocities, [-0.5, 8], { guides,
      title: read(c, "speed") + c.tr(" · nominal centred window of 6 periods", " · janela centrada nominal de 6 períodos") });
    const withLag = sources.filter(x => x.run.role !== "open");
    panel("lag", signal("lag", 1, false, withLag), symmetric(extent([...kits, ...twins].map(x => ({ values: x.lag }))), true),
      { title: read(c, "lag") + c.tr(" · 0.6 s step · count change over 1 period", " · degrau de 0,6 s · variação da contagem em 1 período") });
    panel("command", command, [-1, 1]);
    panel("t.voltage", signal("voltage", 2, true), [-14, 14]);
    return panels;
  }
  const bands = position ? steps.map(p => [p.k0, p.k0 + Math.round(limits.position.window / Ts)]) : [];
  const range = position ? symmetric(extent(velocities)) : steps[0].ref < 0 ? [-14, 1] : [-1, 14];
  if (view.start) {
    const dir = Math.sign(steps[0].ref);
    const starts = sources.map(x => x.signal(Float64Array.from(x.count, v => dir * (v - x.count[steps[0].k0])), 0, true));
    panel("angle", starts, [0, 10], { guides: [[limits.speed.start.counts, read(c, "three")]],
      title: c.tr("Counts from the step in the target direction", "Contagens desde o degrau no sentido da referência") });
  }
  if (!position) panel("speed", velocities, range);
  if (view.stop) {
    const remaining = sources.map(x => x.signal(Float64Array.from(x.count, (v, k) => x.ref[k] / COUNT - v), 1, true));
    panel("missing", remaining, symmetric(extent(remaining, view.a, view.b), true),
      { reference: count.find(s => s.id === "ref") });
  } else if (position) panel("angle", count, symmetric(extent(count), true), { bands });
  if (!preview) {
    const against = which => kits.flatMap((kit, i) => {
      const model = data.models[i][which];
      return model ? [line("D" + (i + 1), kit.id + " − " + model.id, i, gap(kit, model, steps), 0, true)] : [];
    });
    const rep = kits.length < 2 ? [] : [line("R", read(c, "repetition"), 5, gap(kits[1], kits[0], steps), 0, true, true)];
    const first = against("s1"), revised = against(position ? "s3" : "s2");
    const all = [...first, ...revised, ...rep];
    const lines = [...(opts.which === "s1" ? first : revised), ...rep];
    const span = symmetric(extent(all, view.a, view.b), true);
    panel("gap", lines, span, { bands, zeros: steps.map(x => x.k0),
      title: [read(c, "gap"), read(c, "zeroed"), read(c, "scale", { n: span[1] })].join(" · ") });
  }
  panel("command", command, [-1, 1]);
  if (position) panel("speed", velocities, range);
  else if (!view.start) panel("angle", count, symmetric(extent(count), true));
  return panels;
}

// Use the same drawing primitives as scopeCharts. This page replaces a step
// (and its canvases) on every save. Register theme/print watchers once and
// draw only the connected canvases, with a single snapped cursor per group.
const renders = new WeakMap(), prints = new WeakMap();
const resize = new ResizeObserver(entries => entries.forEach(({ target }) => renders.get(target)?.()));
watchTheme(() => document.querySelectorAll(".m9-chart-tools canvas").forEach(canvas => renders.get(canvas)?.()));
addEventListener("beforeprint", () => document.querySelectorAll(".m9-print-graph").forEach(box => prints.get(box)?.()));
addEventListener("afterprint", () => document.querySelectorAll(".m9-print-graph").forEach(box => box.replaceChildren()));

const left = 47, right = 23;
function draw(canvas, panel, view, Ts, sample, lang, print) {
  const [g, w, h] = sizeCanvas(canvas, print ? { clientWidth: 680, clientHeight: 160 } : canvas);
  if (w <= left + right || !h) return;
  const { a, b, origin } = view, { lines, range: [low, high] } = panel;
  const width = w - left - right, pitch = width / Math.max(1, b - a), top = 16, bottom = h - 24;
  const x = k => left + (k - a) * pitch, fmt = localNumber(lang);
  const from = (a - origin) * Ts, to = from + Math.max(1, b - a) * Ts;
  g.font = FONT;
  timeGrid(g, { from, to, top, bottom, h, x: t => x(origin + t / Ts),
    step: niceStep(to - from, Math.max(2, Math.min(9, Math.floor(width / 52)))),
    label: t => fmt(trimZeros(fix(t, 4))) });
  const y = valueAxis(g, { low, high, top, height: bottom - top, x0: left, x1: left + width,
    side: "left", color: "--muted", fmt, boldZero: true, minStep: panel.key === "gap" ? 1 : 0 });
  for (const k of panel.zeros) if (k >= a && k <= b) {
    g.fillStyle = css("--muted");
    g.fillText("0", x(k) - 3, 10);
    cursorLine(g, x(k), top, bottom);
  }
  g.save();
  g.beginPath(); g.rect(left - 1, top - 1, width + 2, bottom - top + 2); g.clip();
  const segment = (x1, x2, v, color, dash) => {
    g.strokeStyle = css(color); g.setLineDash(dash); g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(x1, y(v)); g.lineTo(x2, y(v)); g.stroke(); g.setLineDash([]);
  };
  panel.bands.forEach(([k0, k1], i) => {
    g.fillStyle = css("--muted"); g.globalAlpha = 0.13;
    g.fillRect(x(k0), top, x(k1) - x(k0), bottom - top); g.globalAlpha = 1;
    const values = panel.levels?.[i]?.[3];
    if (Array.isArray(values)) lines.forEach(({ color, dash }, j) => {
      if (finite(values[j])) segment(x(k0), x(k1), values[j], color, dash);
    });
  });
  for (const [v] of panel.guides) segment(left, left + width, v, "--muted", [2, 4]);
  for (const s of lines) {
    const { values, color } = s;
    let lo = a, hi = Math.min(values.length - 1, b);
    while (lo <= hi && !finite(values[lo])) lo++;
    while (hi >= lo && !finite(values[hi])) hi--;
    if (hi < lo) continue;
    const xs = sequence(hi - lo + 1, i => i + lo), vs = values.slice(lo, hi + 1);
    const points = b - a >= 300 ? bucketsOf(xs, vs, xs.length, a, b, width)
      : s.held ? stairs(xs, vs, hi) : { points: xs.map(k => [k, values[k]]) };
    trace(g, { left, width, height: h, color, style: s, ...points, x, y });
    if (s.mark && pitch >= 12) {
      g.fillStyle = css(color); g.textAlign = "center"; g.font = "bold 12px system-ui, sans-serif";
      for (const k of xs) g.fillText(s.mark, x(k), y(values[k]) + 4);
      g.textAlign = "left"; g.font = FONT;
    }
  }
  if (sample != null) cursorLine(g, x(sample), top, bottom);
  g.restore();

  // Label only where the trace leaves a clear space, even with other labels.
  const drawn = lines.map(s => (u, v) => {
    let lo = Infinity, hi = -Infinity;
    for (let k = Math.max(a, Math.floor(a + (u - left - 1) / pitch)); k <= Math.min(b, Math.ceil(a + (v - left + 1) / pitch)); k++) {
      const z = s.values[k];
      if (finite(z)) { lo = Math.min(lo, z); hi = Math.max(hi, z); }
    }
    return hi >= lo ? [y(hi), y(lo)] : null;
  });
  const used = panel.guides.map(([v]) => () => [y(v), y(v)]);
  lines.forEach((s, i) => {
    const tw = g.measureText(s.id).width;
    const spot = labelSpot({ own: drawn[i], others: [...drawn, ...used], width: tw + 3, left,
      right: Math.min(w - right, x(s.values.length - 1)), top, bottom });
    if (spot) {
      g.fillStyle = css("--text"); g.fillText(s.id, spot.x, spot.y);
      used.push((u, v) => u < spot.x + tw + 5 && v > spot.x - 5 ? [spot.y - 10, spot.y + 3] : null);
    }
    g.fillStyle = css(s.color);
    let last = -Infinity;
    for (let k = a; k <= b; k++) {
      const v = s.values[k];
      if (finite(v) && (v < low || v > high) && x(k) > last + 12) {
        g.fillText(v > high ? "▲" : "▼", x(k) - 5, v > high ? top - 3 : bottom + 9);
        last = x(k);
      }
    }
  });
}

function keys(c, panels) {
  const box = c.el("div", { class: "m9-keys" });
  const lines = new Map(panels.flatMap(p => p.lines.map(s => [s.id, s])));
  for (const s of lines.values()) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true"); svg.setAttribute("width", "36"); svg.setAttribute("height", "10");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", "M0 5H36"); path.setAttribute("stroke", "var(" + s.color + ")");
    path.setAttribute("stroke-width", String(s.width)); path.setAttribute("stroke-dasharray", s.dash.join(" ") || "none");
    svg.append(path);
    box.append(c.el("span", {}, svg, [s.mark, s.id, s.name].filter(Boolean).join(" ")));
  }
  return box;
}

const timeName = (c, view) => read(c, view.origin ? "time.step" : "time");
function charts(c, data, view, panels, cursor) {
  const { el, lang } = c, { Ts } = data, { a, b, origin } = view;
  const readouts = [], box = el("div", { class: "m9-stack" }, keys(c, panels));
  const span = timeName(c, view) + " · " + fix((a - origin) * Ts) + " … " + fix((b - origin) * Ts);
  box.append(note(c, view.name + " · " + span));
  for (const p of panels) {
    const [low, high] = p.range;
    const label = [data.preview ? read(c, "col.twin") : source(c), p.title, low + " … " + high,
      view.name, span, ...p.lines.map(s => s.id + " " + s.name)].join(" · ");
    const canvas = el("canvas", { role: "img", "aria-label": label, class: p.key === "gap" ? "m9-gap" : "" });
    const output = el("div", { class: "m9-reading", "aria-hidden": "true" });
    const hints = p.guides.map(([v, name]) => name + " · " + trimZeros(fix(v)));
    for (const { id, values } of p.lines) {
      let n = 0;
      for (let k = a; k <= b; k++) if (values[k] < low || values[k] > high) n++;
      if (n) hints.push(id + " · " + read(c, "off", { n }));
    }
    box.append(el("figure", { class: "m9-chart" }, el("figcaption", {}, p.title, cursor && output),
      canvas, hints.length ? note(c, hints.join(" · ")) : null));
    const paint = () => draw(canvas, p, view, Ts, cursor?.k, lang, !cursor);
    if (!cursor) { paint(); continue; }
    const cells = p.lines.map(() => el("span"));
    output.append(...cells);
    readouts.push(() => {
      cells.forEach((node, i) => {
        const s = p.lines[i];
        node.textContent = s.id + " " + fix(s.values[cursor.k], s.digits);
      });
      paint();
    });
    renders.set(canvas, paint);
    resize.observe(canvas);
    const point = e => {
      const r = canvas.getBoundingClientRect(), fraction = (e.clientX - r.left - left) / (r.width - left - right);
      cursor.move(Math.round(a + (b - a) * fraction));
    };
    canvas.addEventListener("pointermove", e => { if (e.pointerType === "mouse") point(e); });
    canvas.addEventListener("pointerdown", point);
  }
  if (cursor) cursor.draw = () => readouts.forEach(show => show());
  return box;
}

// The table and the cursor share the unthinned columns. Include counts and
// commands even when another signal replaces them in a particular zoom.
function columns(c, data, panels) {
  const fields = [], seen = new Set();
  const add = (title, line) => {
    if (seen.has(line.values)) return;
    const refit = line.id.startsWith("GR") ? " · " + line.name : "";
    fields.push({ ...line, title: line.id + " · " + title + refit }); seen.add(line.values);
  };
  for (const p of panels) for (const s of p.reference ? [...p.lines, p.reference] : p.lines) {
    const counts = c.tr(" (counts)", " (contagens)");
    if (s.id === "ref") add(read(c, "reference") + (data.role === "position" ? counts : " (rad/s)"), s);
    else if (p.key === "gap") add(s.name + counts + " · " + read(c, "zeroed"), s);
    else add(p.title, s);
  }
  const showing = new Set(fields.map(f => f.id));
  for (const s of [...data.kits, ...data.twins]) if (showing.has(s.id)) {
    add(read(c, "command"), s.signal(s.u, 3));
    add(read(c, "angle"), s.signal(s.count, data.role === "ladder" && s.model ? 3 : 0));
    add(read(c, "speed"), s.signal(s.speed, 2));
  }
  return fields;
}
function sampleTools(c, data, view, fields, cursor, opts, remember) {
  const { el, tr, button } = c, { a, b, origin } = view, { Ts } = data;
  const time = k => fix((k - origin) * Ts);
  const label = read(c, "sample"), slider = el("input", { type: "range", min: a, max: b, step: 1, "aria-label": label });
  const here = el("span");
  cursor.move = k => {
    cursor.k = between(k, a, b);
    slider.value = cursor.k;
    here.textContent = label + " " + cursor.k + " · " + time(cursor.k) + " s";
    slider.setAttribute("aria-valuetext", [here.textContent, ...fields.map(f => f.title + " " + fix(f.values[cursor.k], f.digits))].join(" · "));
    cursor.draw();
  };
  slider.addEventListener("input", () => cursor.move(+slider.value));
  slider.addEventListener("keydown", e => {
    const k = cursor.k, next = { ArrowRight: k + 1, ArrowUp: k + 1, ArrowLeft: k - 1, ArrowDown: k - 1,
      PageUp: k + 10, PageDown: k - 10, Home: a, End: b }[e.key];
    if (finite(next)) { e.preventDefault(); cursor.move(next); }
  });
  const title = read(c, "samples"), header = [label, timeName(c, view), ...fields.map(f => f.title)];
  const row = k => [k, time(k), ...fields.map(f => fix(f.values[k], f.digits))];
  const entry = name => el("input", { type: "text", inputmode: "text", "aria-label": read(c, name) });
  const first = entry("from"), last = entry("to"), info = el("span", { role: "status" });
  const output = el("div", { class: "m9-stack" }), summary = el("div");
  let lo = a, hi = b, page = 0;
  if (opts.view === view.id && Number.isInteger(opts.a) && Number.isInteger(opts.b) &&
      a <= opts.a && opts.a <= opts.b && opts.b <= b) { lo = opts.a; hi = opts.b; }
  const csv = button(read(c, "samples.csv"), () => {
    const head = header.map(v => '"' + v.replaceAll('"', '""') + '"').join(",");
    const csvRow = k => [k, time(k), ...fields.map(f => finite(f.values[k]) ? f.values[k] : "")].join(",");
    c.download("m9-" + recordId(data) + "-" + view.id + ".csv", [head, ...sequence(hi - lo + 1, i => csvRow(lo + i))].join("\r\n") + "\r\n", "text/csv");
  });
  const previous = button(tr("Previous", "Anterior"), () => drawPage(page - 1));
  const next = button(tr("Next", "Próxima"), () => drawPage(page + 1));
  const nav = el("div", { class: "m9-actions" }, previous, next, info);
  const samples = el("details", {}, el("summary", { text: title }), nav, output);
  const heading = tr("Window statistics", "Estatísticas da janela");
  const statistics = el("details", {}, el("summary", { text: heading }), summary);
  function drawPage(index) {
    const pages = Math.ceil((hi - lo + 1) / 200);
    page = between(index, 0, pages - 1);
    previous.disabled = page === 0;
    next.disabled = page === pages - 1;
    const k = lo + 200 * page, n = Math.min(200, hi - k + 1);
    info.textContent = (page + 1) + " / " + pages;
    output.replaceChildren(table(c, title + " · " + k + " … " + (k + n - 1), header, sequence(n, j => row(j + k))));
  }
  function update() {
    first.value = time(lo); last.value = time(hi);
    if (!data.speed || c.s.answers["s2-where"]) {
      const names = ["first", "last", "mean", "min", "max"], indices = sequence(hi + 1, i => i);
      const rows = fields.map(f => {
        const stats = windowStats(indices, f.values, lo, hi);
        return [f.title, ...names.map(k => fix(stats?.[k], k === "mean" ? Math.max(f.digits, 2) : f.digits))];
      });
      summary.replaceChildren(table(c, heading + " · " + time(lo) + " … " + time(hi) + " s",
        [read(c, "col.reading"), ...names.map(k => read(c, "stat." + k))], rows));
    }
    if (samples.open) drawPage(0);
  }
  samples.addEventListener("toggle", () => { if (samples.open) drawPage(0); });
  const invalid = message => {
    csv.disabled = samples.hidden = statistics.hidden = true;
    c.say(message, true);
  };
  const apply = () => {
    const seconds = node => {
      const v = node.value.trim().replace(",", ".").replace("−", "-");
      return v ? Number(v) : NaN;
    };
    const x = seconds(first), y = seconds(last), tolerance = 1e-9; // seconds, as in windowStats
    if (!((a - origin) * Ts - tolerance <= x && x <= y && y <= (b - origin) * Ts + tolerance)) {
      return invalid(tr("Choose an interval within the displayed time range.", "Escolha um intervalo dentro da escala de tempo exibida."));
    }
    const start = Math.ceil((x - tolerance) / Ts) + origin, end = Math.floor((y + tolerance) / Ts) + origin;
    if (start > end) {
      return invalid(tr("No samples in this interval. Choose a different window.", "Não há amostras nesse intervalo. Escolha outra janela."));
    }
    lo = start; hi = end;
    if (csv.disabled) c.say("");
    csv.disabled = samples.hidden = statistics.hidden = false;
    Object.assign(opts, { view: view.id, a: lo, b: hi });
    remember();
    update();
  };
  for (const field of [first, last]) field.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); apply(); } });
  update();
  cursor.move(cursor.k);
  return el("div", { class: "m9-stack" }, el("label", { class: "m9-axis" }, here, slider),
    el("div", { class: "m9-axis" }, el("label", {}, read(c, "from") + " ", first), el("label", {}, read(c, "to") + " ", last),
      button(tr("Set window", "Definir janela"), apply), csv),
    note(c, tr("Both endpoints are included. A dash means the signal is unavailable at that sample. The CSV leaves it blank.",
      "A janela inclui os dois extremos. Um traço indica que não há sinal nessa amostra. No CSV, a célula fica vazia.")),
    samples, summary.childElementCount ? statistics : null);
}

// The 3D replays of the open screen (kit-3d-player.js). m9.js closes them before it draws another one.
const players = new Set();
export function closeReplays() {
  players.forEach(player => player.destroy());
  players.clear();
}

// The shaft of a record as the player reads it. The page gets the log columns only, so the angle and the speed
// come from the encoder's counts (the speed is the one of the speed plot), not from the model's state.
const motion = source => ({
  t: Float64Array.from(source.log.t_us, v => v * 1e-6),
  theta: Float64Array.from(source.count, v => v * COUNT),
  omega: source.speed,
});

// The runs the charts draw, each with the twin they compare it with. The twin is replayed, with the kit's record
// see-through over it; without a twin on the charts, the record alone.
function replayRuns(data, opts) {
  if (!data.kits.length) return data.twins.map(twin => ({ id: twin.id, run: twin, ghost: null }));
  const t = transfer(data.role);
  return data.kits.flatMap((kit, i) => {
    if (kit.run.role === "correction" && kit.run.at !== opts.correction) return [];
    const twin = t && !opts.twins ? null : data.models[i][t ? "final" : opts.which];
    return [{ id: kit.id, run: twin ?? kit, ghost: twin ? kit : null }];
  });
}

// One replay under the charts; show() follows what the charts show.
function replayBox(c, data, opts) {
  const { el, tr } = c, root = el("div"), info = el("p", { class: "m9-note" });
  const select = el("select", { onchange: () => update() });
  const choice = el("label", {}, tr("Run to replay", "Corrida a reproduzir") + " ", select);
  const node = el("div", { class: "m9-stack" }, choice, info, root);
  let player = null, runs = [], shown = null;
  function update() {
    shown = runs.find(x => x.id === select.value) ?? runs[0];
    if (!shown) return;
    const name = s => s.id + " " + s.name;
    info.textContent = [
      tr("Replay. Solid: ", "Reprodução. Em cor sólida: ") + name(shown.run) + ".",
      shown.ghost && tr("Translucent: ", "Translúcida: ") + name(shown.ghost) + ".",
      tr("θ and ω are estimated from the simulated encoder counts, ω with the window of the speed plot.",
        "θ e ω são estimados das contagens do encoder simulado, ω com a janela do gráfico de velocidade."),
    ].filter(Boolean).join(" ");
    try {
      player?.setRun(motion(shown.run), shown.ghost && motion(shown.ghost));
    } catch (e) { console.warn("m9: the 3D replay", e); }
  }
  function show() {
    runs = replayRuns(data, opts);
    const kept = select.value;
    select.replaceChildren(...runs.map(x => el("option", { value: x.id, text: x.id + " " + (x.ghost ?? x.run).name })));
    if (runs.some(x => x.id === kept)) select.value = kept;
    choice.hidden = runs.length < 2;
    node.hidden = !runs.length;
    update();
  }
  // Loaded apart: without it the charts are the same
  import("./kit-3d-player.js").then(({ mountPlayer }) => {
    if (!c.isCurrent()) return;
    player = mountPlayer(root, { pt: c.lang === "pt", module: "M9" });
    players.add(player);
    update();
  }).catch(e => console.warn("m9: the 3D replay", e));
  return { node, show };
}

function interactive(c, data) {
  const { el, tr } = c, views = windows(c, data), area = el("div", { class: "m9-stack" });
  const key = "charts-" + (data.preview ? "preview-" : "") + recordId(data);
  const saved = c.get(key, {}) || {}, refit = data.role === "position" ? "s3" : "s2";
  const corrections = data.kits.filter(x => x.run.role === "correction");
  const opts = { view: saved.view, a: saved.a, b: saved.b, fine: saved.fine === true, twins: saved.twins === true,
    which: saved.which === refit && data.models.some(m => m[refit]) ? refit : "s1",
    correction: (corrections.find(x => x.run.at === saved.correction) ?? corrections.at(-1))?.run.at };
  const remember = () => c.put(key, { ...opts });
  const controls = el("div", { class: "m9-actions" }), replay = replayBox(c, data, opts);
  const buttons = views.map(v => c.button(v.name, () => {
    Object.assign(opts, { view: v.id, a: null, b: null });
    remember(); render();
  }));
  function render() {
    const view = views.find(v => v.id === opts.view) ?? views[0];
    const panels = panelList(c, data, view, opts);
    const cursor = { k: view.a };
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(views[i] === view)));
    area.replaceChildren(charts(c, data, view, panels, cursor),
      sampleTools(c, data, view, columns(c, data, panels), cursor, opts, remember));
    replay.show();
  }
  const toggle = (name, label) => {
    controls.append(el("label", {}, el("input", { type: "checkbox", checked: opts[name],
      onchange: e => { opts[name] = e.target.checked; remember(); render(); } }), " " + label));
  };
  const choose = (name, label, pairs) => {
    const select = el("select", {}, ...pairs.map(([value, text]) => el("option", { value, text, selected: value === opts[name] })));
    select.addEventListener("change", () => { opts[name] = pairs[select.selectedIndex][0]; remember(); render(); });
    controls.append(el("label", {}, label + " ", select));
  };
  if (data.models.some(m => m[refit])) choose("which", read(c, "against"), ["s1", refit].map(key => [key, modelName(c, data, key)]));
  if (["ladder", "reserved"].includes(data.role) && data.twins.length) toggle("fine", read(c, "scale.residual", { x: 0.5 }));
  if (transfer(data.role) && !data.preview) toggle("twins", read(c, "t.twin"));
  if (corrections.length > 1) choose("correction", tr("Correction", "Correção"), corrections.map(x => [x.run.at, x.name]));
  if (buttons.length > 1) controls.append(...buttons);
  render();
  const print = el("div", { class: "m9-print-graph" });
  prints.set(print, () => {
    const paper = { ...opts, fine: false, which: "s1" };
    const selected = data.role === "ladder" ? views.slice(0, 1) : views;
    print.replaceChildren(...selected.map(v => charts(c, data, v, panelList(c, data, v, paper))));
  });
  return el("div", {}, el("div", { class: "m9-chart-tools m9-stack" }, controls, area, replay.node), print);
}

// Comparison tables. Every test reading and every limit is the worker's
// computePart cell. Run-to-run spread is separate from kit minus model.
const col = (c, key) => read(c, "col." + key);
const result = (c, key) => read(c, "r." + key);
function numberFor(name, v, difference = false) {
  if (!finite(v)) return "—";
  if (name.endsWith("-time")) return fix(1000 * v, name === "start-time" ? 0 : 1);
  if (name.endsWith("gap") || name === "missing" && difference) return fix(v, 0);
  if (name === "overshoot") return fix(100 * v, 1);
  if (name === "lag" || name === "missing" || name === "lag-error") return fix(v, 1);
  if (name === "speed") return fix(v, difference ? 3 : 2);
  return fix(v, name === "final-duty" && difference ? 4 : 3);
}
function modelName(c, data, which) {
  if (which !== "s2") return originName(c, which);
  return [...new Set(data.models.map(m => m.s2?.name).filter(Boolean))].join(" / ");
}
// A stationary twin can make a comparison unavailable even when both kit
// readings exist. Validate the two records against the closed-loop profile.
function repetition(data, step, name) {
  const { kits, Ts, plan } = data;
  const { k0, k1, from, ref } = step;
  const duration = name === "move-gap" ? limits.position.window : name === "start-gap" ? limits.speed.start.window : null;
  const end = duration ? k0 + Math.round(duration / Ts) : k1;
  const beside = name === "half-time" ? C.estimator.N / 2 : 0;
  const span = { k0: name === "lag" ? k0 - 1 : k0, k1: end, beside };
  if (kits.length !== 2 || end > k1 || kits.some(({ log }) => log.Ts !== Ts || faultOf(log, plan, span))) return null;
  if (name.endsWith("gap")) return angleGap(kits[1].log, kits[0].log, { k0, k1: end });
  const readKit = log => {
    switch (name) {
      case "missing": return arrival(log, { k0, k1, band: 0 }).missing;
      case "lag": return lagCounts(log, step);
      case "start-time": return startTime(log, { k0, k1, counts: limits.speed.start.counts, way: Math.sign(ref) });
      case "half-time": return Math.abs(ref - from) < limits.speed.leastChange ? null : timeTo(log, { k0, k1, from, to: ref });
      case "final-duty": return finalDuty(log, { k0, k1, tail: limits.speed.tail });
    }
  };
  const [a, b] = kits.map(kit => readKit(kit.log));
  return finite(a) && finite(b) ? b - a : null;
}
function pairTables(c, data, part) {
  const out = [], { role, kits, steps } = data;
  const field = name => col(c, name);
  const position = role === "position";
  const name = modelName(c, data, part.motor);
  const distinct = part.rows.find(row => row[1] === "distinct")?.[3]?.[0];
  if (distinct < 2) out.push(note(c, c.t("crit.one-run")));
  for (const [j, step] of steps.entries()) {
    const { from, ref } = step;
    const kind = position ? "step" : Math.abs(ref - from) > limits.speed.large.above ? "large" : from === 0 ? "start" : "running";
    const title = name + " · " + read(c, "kind." + kind) + " · " + from + " → " + ref + (position ? " rad" : " rad/s");
    const rows = [];
    for (const [id, key, limit, ...cells] of part.rows) {
      if (id !== from + "-" + ref || (key === "start-time" && !startSaved(c))) continue;
      const repeat = repetition(data, step, key);
      cells.forEach((cell, i) => {
        const f = (v, diff = false) => numberFor(key, v, diff);
        const prediction = position && key === "missing" ?
          before(c, kits[i].run, (part.motor === "s3" ? "s3-second-" : "s3-stop-") + (j + 1)) : null;
        const values = Array.isArray(cell) ? [f(cell[0]), f(cell[1]), f(cell[2] ?? cell[0] - cell[1], true)] : ["—", "—", missing(c, cell)];
        rows.push([kits[i].id + " · " + result(c, key), ...(position ? [f(prediction)] : []), ...values, f(limit, true), f(repeat, true)]);
      });
    }
    out.push(table(c, title, [field("reading"), ...(position ? [field("prediction")] : []),
      field("measured"), field("twin"), field("difference"), field("limit"), field("repetition")], rows));
  }
  return out;
}

function reservedTable(c, data, part) {
  const levels = data.spans.filter(x => x.kind === "open").slice(-limits.reserved.steps);
  const rows = part.rows.map(([, , limit, cell], i) => {
    const v = levels[i].volts, prediction = v === 2.4 ? before(c, data.kits[0].run, "s1-speed") : null;
    const values = Array.isArray(cell) ? [fix(cell[0], 2), fix(cell[1], 2), fix(cell[2])] : ["—", "—", missing(c, cell)];
    return [(i + 1) + " · " + v, fix(prediction, 2), ...values, fix(limit, 2)];
  });
  return table(c, result(c, "speed"), ["level", "prediction", "measured", "twin", "difference", "limit"].map(k => col(c, k)), rows);
}

// A prediction stays when the student changes the ladder. If it was saved
// under the other one, it was for another voltage: say so beside the number.
function savedFor(c, run, field, i) {
  const at = run.base.answers[field], kept = c.s.answers["s1-ladder"];
  if (at === undefined || !kept || at > run.base.answers["s1-ladder"]) return "";
  const then = [kept.first, ...kept.later].findLast(e => e.at < at);
  if (kept.dropped || !then) return " · " + c.tr("saved before this ladder was chosen", "salva antes da escolha desta escada");
  const level = ladderSpec("ladder-" + then.value).levels[i];
  return level === ladderSpec(run.test).levels[i] ? "" : " · " + c.tr("saved for ", "salva para ") + level + " V";
}
// The levels ask for a calculation on the nominal model. The kit is another
// motor, so its measured speed cannot tell whether that calculation is right.
function nominalCheck(c, run) {
  const { K, vPos } = DEFAULT_MOTOR, unit = " (rad/s)", title = c.tr("Prediction and nominal model", "Previsão e modelo nominal");
  const rows = ladderSpec(run.test).levels.map((volts, i) => {
    const field = "s1-step-" + (i + 1);
    return [volts, (before(c, run, field) ?? "—") + savedFor(c, run, field, i), fix(K * (volts - vPos), 2)];
  });
  const sum = "ω = K(V − v+), K = " + Number(K.toPrecision(6)) + " rad/(s·V), v+ = " + vPos + " V";
  return [table(c, title, [col(c, "level"), col(c, "prediction") + unit, c.tr("Nominal model", "Modelo nominal") + unit], rows),
    note(c, c.tr("Nominal model: " + sum + ". If your prediction differs, check that you subtracted v+ from the voltage before multiplying by K. The speeds measured below also include the differences between this motor and the nominal one. Read them separately: being close to the measurement does not show that the calculation is right.",
      "Modelo nominal: " + sum + ". Se a sua previsão for diferente, confira se você subtraiu v+ da tensão antes de multiplicar por K. As velocidades medidas, abaixo, também incluem as diferenças entre este motor e o nominal. Leia-as em separado: ficar perto da medida não mostra que a conta está certa."))];
}

function ladderTable(c, data) {
  const { kits, twins, spans, Ts } = data;
  const v = kits[0].speed, fit = twins[0]?.speed;
  const rows = spans.filter(p => p.volts).map(p => {
    const mid = Math.floor((p.k0 + p.k1) / 2);
    const tail = v.slice(mid, p.k1).reduce((a, b) => a + b, 0) / (p.k1 - mid);
    const row = [fix(p.k0 * Ts), p.volts, fix(tail, 2)];
    if (fit) {
      const diff = (start, end) => v.slice(start, end).map((w, j) => w - fit[start + j]);
      const mean = diff(mid, p.k1).reduce((a, b) => a + b, 0) / (p.k1 - mid);
      row.push(fix(mean), fix(Math.max(...diff(p.k0, mid).map(Math.abs))));
    }
    return row;
  });
  const title = c.tr("Ladder levels", "Patamares da escada");
  const extra = fit ? [c.tr("Mean residual (rad/s)", "Resíduo médio (rad/s)"), c.tr("Peak |residual| (rad/s)", "Máx. |resíduo| (rad/s)")] : [];
  return c.el("details", {}, c.el("summary", { text: title }), ...nominalCheck(c, kits[0].run), note(c, c.tr(
    "Means use the second half of each level. Transition peaks use the first half.",
    "As médias usam a segunda metade de cada patamar. Os picos das transições usam a primeira metade.")),
  table(c, title, [read(c, "time"), col(c, "level"), result(c, "speed"), ...extra], rows));
}

function transferTable(c, data) {
  const rows = [], tr = c.tr;
  const bool = x => x == null ? "—" : x ? tr("Yes", "Sim") : tr("No", "Não");
  for (const [i, kit] of data.kits.entries()) {
    const { run } = kit, model = data.models[i].final;
    const part = data.parts.find(p => p.rows && ["transfer", "open"].includes(p.kind) && p.runs.includes(c.s.runs.indexOf(run)));
    if (!part) continue;
    const cell = (id, name) => part.rows.find(r => r[0] === id && r[1] === name)?.[3];
    const add = (name, value, twin, expected, limit) => rows.push([kit.name, result(c, name), value, twin ?? "—", expected ?? "—", limit ?? "—"]);
    if (run.role === "open") {
      const [a, b] = cell("open", "speed");
      add("open-speed", fix(a, 2), fix(b, 2), fix(before(c, run, "t-open-speed"), 2));
      continue;
    }
    const [lag, twinLag] = cell("step", "lag"), [over, twinOver] = cell("step", "overshoot");
    const expected = run.role === "correction" ? "t-plan-lag" : "t-lag";
    add("lag", fix(lag, 1), fix(twinLag, 1), fix(before(c, run, expected), 1));
    const show = v => finite(v) ? numberFor("overshoot", v) : missing(c, "no-crossing");
    add("overshoot", show(over), show(twinOver), null, run.role === "base" ? null : show(limits.transfer.overshootMost));
    for (const [, name, limit, value] of part.rows) {
      if (name === "lag-ratio" || name === "lag-error") add(name, Array.isArray(value) ? numberFor(name, value[2]) : missing(c, value),
        null, null, numberFor(name, limit));
      if (name === "overshoot-seen" && run.role === "correction") add(name, bool(value[0]), null, bool(value[1]));
    }
    const step = kit.spans[1];
    const largest = s => fix(Math.max(...s.u.slice(step.k0, step.k1).map(Math.abs)));
    add("largest-duty", largest(kit), largest(model));
    const speed = s => fix(finalSpeed(s.log, step), 2);
    add("final-speed", speed(kit), speed(model), run.role === "unchanged" ? fix(before(c, run, "t-final-speed"), 2) : null);
  }
  return table(c, tr("Transfer", "Transferência"),
    [tr("Run", "Corrida"), ...["reading", "measured", "twin", "prediction", "limit"].map(k => col(c, k))], rows);
}

function measures(c, data) {
  const { role, parts, kits } = data, out = [];
  if (data.preview || data.speed && !c.s.answers["s2-where"]) return out;
  if (role === "ladder") return [ladderTable(c, data)];
  if (role === "zero" || role === "small") return [table(c, read(c, "angle"),
    ["Kit", read(c, "stat.first"), read(c, "stat.last")], kits.map(k => [k.id, k.count[0], k.count.at(-1)]))];
  if (data.speed || role === "position") {
    out.push(note(c, c.tr("Repetition is run 2 minus run 1. For the largest angle gap it is the largest absolute gap between those runs, over the same interval.",
      "A repetição é a corrida 2 menos a 1. Na maior diferença de ângulo, é a maior diferença em módulo entre essas corridas no mesmo intervalo.")));
    if (["test", "confirm"].includes(role)) {
      const rows = kits.flatMap(({ id, run }) => {
        const effect = before(c, run, "s2-kind") === "effect";
        const fields = role === "confirm" ? ["s2-expected"] : [
          ...(effect ? ["s2-effect"] : ["s2-cause", "s2-rival"]), "s2-if-first", "s2-if-second"];
        return fields.map(key => [id, c.t("f." + key + (effect && key.startsWith("s2-if-") ? ".effect" : "")), before(c, run, key) ?? "—"]);
      });
      out.push(table(c, col(c, "prediction"), ["Kit", col(c, "reading"), col(c, "prediction")], rows));
    }
  }
  if (transfer(role)) out.push(transferTable(c, data), note(c, c.tr(
    "The table gives the lag at the last sample of the 0.6 s step. Final speed in closed loop is the mean over the last 0.2 s of that step.",
    "A tabela mostra o atraso na última amostra do degrau de 0,6 s. A velocidade final em malha fechada é a média dos últimos 0,2 s desse degrau.")));
  for (const part of parts) {
    if (!part.rows) out.push(note(c, c.why(part)));
    else if (part.kind === "reserved") out.push(reservedTable(c, data, part));
    else if (part.kind === "speed" || part.kind === "position") out.push(...pairTables(c, data, part));
    else if (part.kind === "peak") out.push(table(c, c.t("menu.main") + " · " + originName(c, part.motor),
      ["reading", "twin", "limit"].map(k => col(c, k)),
      part.rows.map(([, name, limit, cell]) => [result(c, "peak-" + name), fix(cell[1]), fix(limit)])));
  }
  return out;
}

// Only runs of a single profile share a plot, except the transfer. There the
// step is aligned, and the longer open-loop record has its own end.
function describe(role, test, kits, twins, models, parts) {
  const sources = [...kits, ...twins], first = sources[0];
  const { spans, log: { Ts } } = first, n = Math.max(...sources.map(x => x.log.n));
  const steps = spans.filter((p, i) => i > 0 && (p.kind === "speed" || p.kind === "position"));
  const speed = ROLES[role].session === 2;
  const plan = (speed || role === "position") && kits.length === 2 ? spans.flatMap(p =>
    Array(p.k1 - p.k0).fill({ ref: p.ref ?? 0, state: p.kind === "disarm" ? 0 : FLAGS.armed | FLAGS.loop })) : null;
  return { role, test, kits, twins, models, parts, steps, spans, plan, n, Ts, speed, preview: !kits.length };
}
function viewOf(c, data) {
  const { el, tr } = c, { role, test, preview } = data;
  const title = preview ? tr("Twin preview", "Prévia do gêmeo") : source(c);
  const name = role === "main" ? c.t("menu.main") : menuOf(test) ? c.t("menu." + menuOf(test).id)
    : transfer(role) && !preview ? tr("Transfer", "Transferência") : roleName(c, role);
  const ladder = role === "ladder" ? " " + test.at(-1).toUpperCase() + " · " +
    read(c, "col.run", { n: ladderNumber(c, data.kits[0].run) }) : "";
  return el("section", { class: "m9-card m9-charts m9-stack" },
    el("h3", { text: title + " · " + name + ladder }),
    !["zero", "small"].includes(role) && note(c, transfer(role) || data.speed ? tr(
      "The speed plot and sample table use the same centred window for kit and twin. It spans 6 periods (30 ms), so the speed may appear to change up to 15 ms before the shaft responds. The estimator assumes the shaft was at rest before the record. At the last three samples of each run, the window shortens to 5, 4 and 3 periods.",
      "O gráfico de velocidade e a tabela de amostras usam a mesma janela centrada para o kit e o gêmeo. A janela abrange 6 períodos (30 ms). Por isso, o gráfico pode mostrar uma mudança até 15 ms antes de o eixo reagir. O estimador supõe que o eixo estava em repouso antes do registro. Nas três últimas amostras de cada corrida, a janela se reduz a 5, 4 e 3 períodos.") : read(c, "estimator")),
    (transfer(role) && data.steps.length > 0 || data.speed && !preview && c.s.answers["s2-where"]) && note(c, tr(
      "The lag angle uses the change in count since the previous sample (5 ms).",
      "O ângulo de atraso usa a variação da contagem desde a amostra anterior (5 ms).")),
    role === "position" && note(c, read(c, "angle.origin")),
    interactive(c, data), ...measures(c, data));
}
function transferPen(c, run, n) {
  const { role } = run;
  const [id, pen] = { base: ["B", 0], open: [c.tr("OL", "MA"), 2], unchanged: ["PI", 1], correction: ["C" + n, 3] }[role];
  return [id, read(c, "t." + role, { n }) + " · " + run.supply + " V", pen];
}
function sameSeries(a, b) {
  return a.n === b.n && ["ref", "count", "u"].every(key => a[key].every((v, k) => b[key][k] === v));
}
async function load(c, role, indices, more) {
  const { s } = c, kits = [], twins = [], models = [];
  const test = s.runs[indices[0]].test;
  const wanted = partsOf(s).filter(p => ["speed", "position", "reserved", "open", "transfer", "peak"].includes(p.kind) &&
    (p.id === more || p.runs.some(i => indices.includes(i))));
  const canMeasure = ROLES[role].session !== 2 || s.answers["s2-where"];
  const parts = canMeasure ? wanted : [];
  const request = async (op, args) => {
    const reply = await c.send(op, args, { quiet: true });
    if (!reply.ok || !c.isCurrent()) throw reply;
    return reply;
  };
  if (parts.length) {
    const reply = await request("parts", { ids: parts.map(p => p.id) });
    parts.forEach((p, i) => Object.assign(p, reply.parts[i]));
  }
  let corrections = 0;
  for (const [j, i] of indices.entries()) {
    const run = s.runs[i], group = {};
    models.push(group);
    const motors = wanted.filter(p => p.runs.includes(i) && p.kind !== "peak").map(p => p.motor || "s1");
    if (role === "ladder" && latest(s.twins.s1)?.run === run.at && s.answers["s1-expected"]) motors.push("s1");
    if (run.role === "correction") corrections++;
    const [id, name, pen] = transfer(role) ? transferPen(c, run, corrections) :
      ["K" + (j + 1), read(c, "kit", { n: role === "ladder" ? ladderNumber(c, run) : j + 1, x: source(c) }), j];
    for (const which of motors.length ? motors : [null]) {
      const { record, profile, twin } = await request("trace", { at: run.at, which });
      if (!kits[j]) kits.push(series(record, run, profile, id, name, pen));
      if (!twin) continue;
      const label = transfer(role) ? name + " · " + read(c, "col.twin")
        : role === "ladder" ? read(c, "model.fit")
        : which === "s2" ? refitName(c, run, parts.find(p => p.motor === which && p.runs.includes(i)), j) : originName(c, which);
      const shared = !transfer(role) && models[0][which];
      if (shared && shared.name === label && sameSeries(shared.log, twin)) {
        group[which] = shared;
        continue;
      }
      const code = transfer(role) ? id + "g" : ({ s1: "G1", s2: "GR", s3: "G2" })[which];
      const style = transfer(role) ? pen : which === "s1" ? 2 : 3;
      group[which] = series(twin, run, profile, code + (shared ? "b" : ""), label + (shared ? " · " + id : ""), style, true);
      twins.push(group[which]);
    }
  }
  return viewOf(c, describe(role, test, kits, twins, models, parts));
}

export function evidence(c, { role, test = null, part = null }) {
  const groups = new Map(), wrap = c.el("div", { class: "m9-stack" });
  c.s.runs.forEach((r, i) => {
    if (transfer(role) ? !transfer(r.role) : r.role !== role || test && r.test !== test) return;
    const key = transfer(role) ? "t" : role === "ladder" ? r.at : r.test;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  for (const indices of [...groups.values()].reverse()) {
    const box = c.el("div", { role: "status", text: c.t("x.running") });
    wrap.append(box);
    load(c, role, indices, part).then(section => {
      if (c.isCurrent()) box.replaceWith(section);
    }).catch(error => {
      if (!c.isCurrent()) return;
      if (error instanceof Error) console.error(error);
      box.className = "m9-error";
      box.replaceChildren(c.why(error instanceof Error ? { fatal: true } : error), " ",
        c.button(c.tr("Try again", "Tentar de novo"), () => c.refresh()));
    });
  }
  return wrap;
}

export function preview(c, { profile, twin, role = "main", supply }) {
  const run = { role, supply: supply ?? lowSupply(c.s) };
  const id = transfer(role) ? "G" : "PI";
  const model = series(twin, run, profile, id, read(c, "col.twin"), 2, true);
  return viewOf(c, describe(role, role, [], [model], [], []));
}
