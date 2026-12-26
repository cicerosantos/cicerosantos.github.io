// The oscilloscope for recorded scenarios: the live demo's charts, cursors, measurements and Bode
// window, reading frames from files. scope.html?c=<converter>&s=<scenario> opens one scenario of
// converters/<converter>/: converter.js describes its frames and its loop-gain model, and
// scenarios.json its controllers, events and the frame file of each pair.
import { DEFAULT_BODE, FORMULAS, frequencies, pidTo2p2z, designController as loopDesignController,
         pidEquivalent as loopPidEquivalent, retune as loopRetune, response as loopResponse,
         margins as loopMargins, targetMargins as loopTargetMargins } from "/assets/pcl/loop.js";
import { loadBuckManifest, isRecording, recordingBytes } from "/assets/pcl/buck-load.js";
import { t, tr, num, int, LANG, labHref } from "/assets/pcl/i18n.js";
import { FONT, css, niceStep, timeLabel as timeText, timeDivision, timeReading, cursorSpan, hideTimeLabels, hzText, engineering as engineeringText, reading as readingText,
         detailRange, autoRange, sizeCanvas, timeGrid, valueAxis, triggerMarker, trace as drawTrace,
         cursorLine, cursorDot, cursorTime, legendItem, drawBode as drawBodePlot, bodeLegend, marginsGrid, cellsGrid } from "/assets/pcl/plot.js";

const params = new URLSearchParams(location.search);
const consultation = params.get("from") === "buck-load-step";
if (consultation) {
  const back = document.getElementById("lesson-return");
  back.href = `/${LANG}/converters/buck-load-step/?resume=1`;
  back.textContent = LANG === "pt" ? "← Voltar à aula" : "← Back to lesson";
  back.hidden = false;
}
const NAME = /^[a-z0-9-]+$/.test(params.get("c") || "") ? params.get("c") : "buck";
const BASE = `converters/${NAME}/`;
const $ = id => document.getElementById(id);
function storage(key) { try { return localStorage.getItem(key); } catch (error) { return null; } }

// The theme button, at the header's right end, works even when the converter is not found, so it comes
// first; redraw is set once the charts exist.
const THEMES = { auto: t("theme.auto"), light: t("theme.light"), dark: t("theme.dark") };
// The same icons as the theme button of /assets/site.js: auto (half dark), light (a sun), dark (a moon).
const THEME_ICONS = {
  auto: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  dark: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
};
let theme = storage("pcl-theme") || "auto", redraw = () => {};
function applyTheme() {
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  const button = $("theme");
  button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${THEME_ICONS[theme]}</svg>`;
  button.title = THEMES[theme];   // the only name: an aria-label as well would be read twice
  redraw();
}
$("theme").onclick = () => {
  const order = Object.keys(THEMES);
  theme = order[(order.indexOf(theme) + 1) % order.length];
  try { localStorage.setItem("pcl-theme", theme); } catch (error) { /* storage blocked */ }
  applyTheme();
};
applyTheme();

// An unknown converter has no panel. Keep the way back to the gallery available.
let converter;
try {
  converter = (await import(`./${BASE}converter.js`)).default;
} catch (error) {
  document.body.classList.add("not-found");
  document.title = $("title").textContent = t("scope.notfound");
  $("frame-info").classList.remove("loading");
  $("frame-info").replaceChildren(Object.assign(document.createElement("a"), { href: labHref("./"), textContent: t("scope.notfound.link") }));
  await new Promise(() => {});  // nothing more to run: the page's script stops here, with no error
}
const approved = scenario => NAME === "buck" && isRecording(scenario.id);
const requestedTime = params.get("us");
let lessonTime = consultation && /^-?\d+$/.test(requestedTime) && requestedTime >= -100 && requestedTime <= 500
  ? Number(requestedTime) : null;

function unavailable(label, retry) {
  setLoadState(null);
  $("frame-info").textContent = "";
  $("scope-message").textContent = tr({ en: `Could not load or verify ${label}.`, pt: `Não foi possível carregar ou verificar ${label}.` });
  $("scope-retry").textContent = tr({ en: "Retry", pt: "Tentar novamente" });
  $("scope-retry").onclick = () => { $("scope").focus(); retry(); };
  $("scope-error").hidden = false;
}

// No scenario labels or plots until the manifest is ready. Retrying repeats the
// request rather than reusing a failed fetch or a stale selection.
async function manifest() {
  document.body.classList.add("awaiting-frame");
  while (true) {
    $("scope-error").hidden = true;
    setLoadState("busy");
    try {
      if (NAME === "buck") return await loadBuckManifest();
      const response = await fetch(BASE + "scenarios.json", { cache: "no-cache" });
      if (!response.ok) throw new Error("Missing scenarios");
      return await response.json();
    } catch {
      await new Promise(retry => unavailable(NAME + "/scenarios.json", retry));
    }
  }
}
const spec = await manifest();
const { COL, COLUMNS, CHARTS, GATE } = converter;
const NARROW = matchMedia("(max-width: 800px)"), COARSE = matchMedia("(pointer: coarse)");  // the CSS's breakpoint and touch screens

const Y_MODES = { auto: t("y.auto"), detail: t("y.detail"), manual: t("y.manual") };
const Y_TITLE = t("y.title");

let frame = null;          // { meta, data: Float32Array, rows }
let view = null;           // [start, end] in us from the frame start
let cursorX = null;        // us from the frame start, under the mouse
let selection = null;      // [start, end] being dragged out to zoom into, us from the frame start
let frameEpoch = 0;        // counts changes of frame length: a drag belongs to one
let cursors = null;        // { a, b }: measurement cursors in us from the trigger, or null when hidden
let measuring = false;     // the measurement table is shown

// U+2212 for negative numbers, as in the table headings; the decimal point is the course's, in both languages.
const minus = num;
// A number never ends a line away from its unit: no-break space between them.
const glue = text => text.replace(/(\d) (?=[kmµ]?(?:Hz|V|A|s|Ω|dB)(?!\w))/g, "$1\u00a0");

function addButtons(container, choices, onclick, key) {
  for (const [value, label] of choices) {
    const button = document.createElement("button");
    button.textContent = label;
    button.dataset[key] = value;
    button.onclick = () => onclick(value, button);
    container.appendChild(button);
  }
}
$("zoom-in").onclick = () => zoom(0.5);
$("zoom-out").onclick = () => zoom(2);
$("zoom-fit").onclick = () => fit();

function press(button, on) {
  button.classList.toggle("on", on);
  button.setAttribute("aria-pressed", on ? "true" : "false");
}

const ohms = r => r >= 1000 ? `${minus(Number((r / 1000).toPrecision(3)))}\u00a0kΩ` : `${minus(Number(r.toPrecision(3)))}\u00a0Ω`;

// ---- time axis: frames are shown relative to the trigger, like an oscilloscope ----

// A time for the axis, with the digits its grid step needs; extra adds digits for cursor readouts.
const timeLabel = (us, span, extra = 0) => glue(timeText(us, span, minus, extra));
// A time read at a cursor, at the edge of a window or as a length: the unit follows the value, no zero at the end (plot.js)
const timeRead = (us, span, extra = 2) => glue(timeReading(us, span, minus, extra));

function fit() {
  if (!frame) return;
  view = [0, frame.meta.lengthUs];
  requestDraw();
}

function clampView(start, end) {
  const length = frame.meta.lengthUs, span = Math.min(Math.max(end - start, 0.05), length);
  start = Math.min(Math.max(start, 0), length - span);
  return [start, start + span];
}

function zoom(factor, centre) {
  if (!frame || !view) return;
  const c = centre ?? (view[0] + view[1]) / 2;
  view = clampView(c - (c - view[0]) * factor, c + (view[1] - c) * factor);
  requestDraw();
}

// ---- data access ----

function lowerBound(t) {
  // first row with time >= t (times are increasing)
  let lo = 0, hi = frame.rows;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frame.data[mid * COLUMNS] < t) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// The reference the firmware uses. At the start of each period it moves toward the commanded one by
// at most the slew rate (V/ms) times the period, then holds for the period. A frame starts from the
// value the firmware had then (vrefNow), which may be mid-ramp; a command acts in the period it
// arrives, so that period already has one step.
function vrefAt(t) {
  const P = frame.meta.periodUs, initial = frame.meta.initial;
  const approach = (from, to, rate, steps) => steps <= 0 ? from
    : rate ? from + Math.sign(to - from) * Math.min(Math.abs(to - from), rate * steps * P / 1000) : to;
  const periods = us => Math.floor(us / P + 1e-6);
  let from = initial.vrefNow ?? initial.vref, to = initial.vref, rate = initial.slew || 0, since = 0, lead = 0;
  for (const [at, name, v] of frame.meta.events) {
    if (at > t || (name !== "vref" && name !== "slew")) continue;
    from = approach(from, to, rate, periods(at - since) - 1 + lead);
    since = at; lead = 1;
    if (name === "vref") to = v; else rate = v;
  }
  return approach(from, to, rate, periods(t - since) + lead);
}

// The value under the cursor: on the straight line drawn between the rows, as the plot shows it; a
// gate changes only between the two rows kept around each edge, so it reads the nearest row.
function valueAt(column, t, digital = false) {
  if (column === "vref") return vrefAt(t);
  if (!digital) return interpolate(column, t);
  const i = Math.min(Math.max(lowerBound(t), 0), frame.rows - 1);
  const j = i > 0 && Math.abs(frame.data[(i - 1) * COLUMNS] - t) < Math.abs(frame.data[i * COLUMNS] - t) ? i - 1 : i;
  return frame.data[j * COLUMNS + column];
}

// Min/max per pixel column over the visible rows; keeps fast edges visible at any zoom.
function envelope(column, width, x0, x1) {
  const out = [];
  if (column === "vref") {
    const points = [];
    for (let i = 0; i <= 400; i++) points.push([x0 + (x1 - x0) * i / 400, vrefAt(x0 + (x1 - x0) * i / 400)]);
    for (const [at, name] of frame.meta.events)
      if ((name === "vref" || name === "slew") && at > x0 && at < x1) points.push([at - 1e-6, vrefAt(at - 1e-6)], [at, vrefAt(at)]);
    points.sort((a, b) => a[0] - b[0]);
    return { points, min: Math.min(...points.map(p => p[1])), max: Math.max(...points.map(p => p[1])) };
  }
  const first = Math.max(lowerBound(x0) - 1, 0), last = Math.min(lowerBound(x1) + 1, frame.rows);
  const scale = width / (x1 - x0), d = frame.data;
  let min = Infinity, max = -Infinity, bucket = null, bmin = 0, bmax = 0, bfirst = 0, blast = 0;
  // one row, or one block of rows from t to tEnd: its min, max, first and last values
  const add = (t, low, high, a, z, tEnd) => {
    const px = Math.floor((t - x0) * scale);
    if (px !== bucket) {
      if (bucket !== null) out.push([bucket, bfirst, bmin, bmax, blast]);
      bucket = px; bmin = low; bmax = high; bfirst = a;
    } else { if (low < bmin) bmin = low; if (high > bmax) bmax = high; }
    blast = z;
    if (tEnd >= x0 && t <= x1) { if (low < min) min = low; if (high > max) max = high; }
  };
  const rows = (i0, i1) => {
    for (let i = i0; i < i1; i++) { const t = d[i * COLUMNS], v = d[i * COLUMNS + column]; add(t, v, v, v, v, t); }
  };
  const blocks = frame.blocks;
  if (blocks && last - first > 2 * BLOCK * width) {  // zoomed out: whole blocks, each narrower than a pixel
    const b0 = Math.ceil(first / BLOCK), b1 = Math.floor(last / BLOCK), c = blocks.columns[column];
    rows(first, b0 * BLOCK);
    for (let k = b0; k < b1; k++) add(blocks.t0[k], c.min[k], c.max[k], c.first[k], c.last[k], blocks.t1[k]);
    rows(Math.max(b1 * BLOCK, b0 * BLOCK), last);
  } else rows(first, last);
  if (bucket !== null) out.push([bucket, bfirst, bmin, bmax, blast]);
  return { buckets: out, min, max, first, last };
}

// Min, max, first and last value of each column over blocks of BLOCK rows, and the integrals of the
// value and of its square between the block's rows, built once per frame: a zoomed-out view and the
// measurements read a few thousand blocks instead of a quarter of a million rows.
const BLOCK = 32;
function buildBlocks(data, rows) {
  const n = Math.floor(rows / BLOCK), t0 = new Float32Array(n), t1 = new Float32Array(n), columns = {};
  for (let c = 1; c < COLUMNS; c++)
    columns[c] = { min: new Float32Array(n), max: new Float32Array(n), first: new Float32Array(n), last: new Float32Array(n),
                   area: new Float64Array(n), square: new Float64Array(n) };
  for (let k = 0; k < n; k++) {
    const i0 = k * BLOCK, i1 = i0 + BLOCK;
    t0[k] = data[i0 * COLUMNS]; t1[k] = data[(i1 - 1) * COLUMNS];
    for (let c = 1; c < COLUMNS; c++) {
      let low = Infinity, high = -Infinity, area = 0, square = 0;
      for (let i = i0; i < i1; i++) {
        const v = data[i * COLUMNS + c];
        if (v < low) low = v;
        if (v > high) high = v;
        if (i > i0) {  // trapezoids, as statistics() integrates
          const u = data[(i - 1) * COLUMNS + c], dt = data[i * COLUMNS] - data[(i - 1) * COLUMNS];
          area += (v + u) / 2 * dt; square += (v * v + v * u + u * u) / 3 * dt;
        }
      }
      const b = columns[c];
      b.min[k] = low; b.max[k] = high; b.first[k] = data[i0 * COLUMNS + c]; b.last[k] = data[(i1 - 1) * COLUMNS + c];
      b.area[k] = area; b.square[k] = square;
    }
  }
  return { t0, t1, columns };
}

// ---- drawing ----

class Chart {
  constructor(element, spec) {
    this.element = element; this.spec = spec;
    this.first = element.dataset.chart === "0"; this.last = Number(element.dataset.chart) === CHARTS.length - 1;
    this.base = document.createElement("canvas");
    this.overlay = document.createElement("canvas");
    this.overlay.className = "overlay";
    this.base.setAttribute("role", "img"); this.base.setAttribute("aria-label", element.dataset.label);
    this.base.setAttribute("aria-describedby", "frame-info view-info");
    this.overlay.setAttribute("aria-hidden", "true");
    this.legend = document.createElement("div");
    this.legend.className = "legend";
    this.status = document.createElement("div");  // "loading…" over the dimmed chart, shown by #scope.busy
    this.status.className = "chart-status"; this.status.setAttribute("aria-hidden", "true");
    this.status.append(Object.assign(document.createElement("span"), { textContent: t("loading") }));
    element.append(this.base, this.overlay, this.legend, this.status);
    this.yMode = "auto";
    this.auto = {}; this.manual = {}; this.current = {};
    if (!spec.digital) {
      this.yButton = document.createElement("button");
      this.yButton.className = "ymode"; this.yButton.title = Y_TITLE; this.yButton.textContent = Y_MODES.auto;
      this.yButton.onclick = () => { this.yMode = this.yMode === "auto" ? "detail" : "auto"; this.auto = {}; this.draw(); };
      element.append(this.yButton);
    }
    // Same margins on every chart, so their time axes line up. On a narrow screen the legend takes its own
    // lines under the Y button (scope.css), so the plot starts lower.
    this.margin = { left: 50, right: 50, top: 0, bottom: this.last ? 22 : 16 };
    this.setTop();
    this.attachMouse();
  }

  size(canvas) { return sizeCanvas(canvas, this.element); }

  setTop() { this.margin.top = this.spec.digital ? 22 : NARROW.matches ? (COARSE.matches ? 82 : 70) : 34; }

  plotWidth() { return this.element.clientWidth - this.margin.left - this.margin.right; }
  x(t) { return this.margin.left + (t - view[0]) / (view[1] - view[0]) * this.plotWidth(); }

  draw() {
    const [g, w, h] = this.size(this.base);
    this.setTop();
    const m = this.margin, pw = w - m.left - m.right, ph = h - m.top - m.bottom;
    g.font = FONT;
    if (!frame || !view) { this.drawOverlay(); return; }  // no frame yet: the title and the legend, still
    const trigger = frame.meta.triggerUs, span = view[1] - view[0];
    this.envelopes = {};  // per column, for this draw: the axis range and the trace use the same one
    // vertical grid with time from the trigger
    timeGrid(g, { from: view[0] - trigger, to: view[1] - trigger, step: divisionStep(span, pw), x: t => this.x(t + trigger),
                  top: m.top, bottom: h - m.bottom, h, label: this.last ? t => timeLabel(t, span) : null });
    const scales = [];
    if (this.spec.digital) {
      const lanes = this.spec.digital;
      lanes.forEach(([label, column, color], lane) => {
        const top = m.top + lane * ph / lanes.length, height = ph / lanes.length;
        const y = v => top + height * (0.85 - 0.7 * v);
        this.trace(g, column, color, y, pw);
        g.fillStyle = css(color); g.fillText(tr(label).split(" ")[0], 6, y(0.5) + 4);
        scales.push({ column, y, unit: "", label });
      });
    } else {
      const sides = ["left", "right"].filter(side => this.spec[side]);
      for (const side of sides) {
        const ranges = this.spec[side].series.map(([, column]) => this.envelopes[column] = envelope(column, pw, view[0], view[1]));
        this.current[side] = this.yRange(side, Math.min(...ranges.map(r => r.min)), Math.max(...ranges.map(r => r.max)));
      }
      if (sides.length === 2 && this.yMode !== "manual") this.alignZero();
      const series = [];
      for (const side of sides) {
        const axis = this.spec[side], [low, high] = this.current[side];
        const y = valueAxis(g, { low, high, top: m.top, height: ph, x0: m.left, x1: w - m.right, side, unit: axis.unit, fmt: minus,
                                 color: sides.length === 2 ? axis.series[0][2] : "--muted", boldZero: sides.length === 2 });
        for (const [label, column, color, style] of axis.series) {
          series.push({ column, color, y, style: style || {} });
          scales.push({ column, y, unit: axis.unit, label });
        }
      }
      series.sort((a, b) => (a.style.order || 0) - (b.style.order || 0));
      for (const { column, color, y, style } of series) this.trace(g, column, color, y, pw, style);
    }
    // trigger and command markers
    const tx = this.x(trigger);
    if (tx >= m.left && tx <= w - m.right) triggerMarker(g, tx, m.top, h - m.bottom);
    this.scales = scales;
    if (this.yButton) {
      this.yButton.textContent = Y_MODES[this.yMode]; this.yButton.classList.toggle("manual", this.yMode === "manual");
      this.yButton.setAttribute("aria-label", `${Y_MODES[this.yMode]}: ${this.element.dataset.label}`);  // the four buttons, told apart
    }
    this.drawOverlay();
  }

  // Y range for one axis. Auto mode behaves like a scope's fixed V/div: the span is at least 20% of
  // the signal's magnitude, so a small ripple on a large DC level looks small, the limits fall on
  // round divisions, and the range is kept between frames until the signal leaves it or uses too
  // little of it.
  yRange(side, min, max) {
    if (!isFinite(min)) { min = 0; max = 1; }
    if (this.yMode === "manual" && this.manual[side]) return this.manual[side];
    if (this.yMode === "detail") return detailRange(min, max);
    return this.auto[side] = autoRange(min, max, this.auto[side]);
  }

  // Two axes on one chart: extend the ranges so that both zeros fall at the same height, as two scope
  // channels share the ground level. Only when both ranges include zero. When one signal is mostly
  // positive and the other mostly negative (the low-side switch: Vds up, Id down), zero goes to the
  // middle and each trace keeps its own half.
  alignZero() {
    const [l, r] = [this.current.left, this.current.right];
    if (!(l[0] <= 0 && l[1] >= 0 && r[0] <= 0 && r[1] >= 0)) return;
    const below = ([low, high]) => -low / (high - low);  // fraction of the height below zero
    if (!(l[1] > l[0] && r[1] > r[0])) return;
    const q = Math.abs(below(l) - below(r)) > 0.5 ? 0.5 : Math.max(below(l), below(r));
    if (q <= 0 || q >= 0.95) return;  // both above zero (nothing to do), or one all below it
    const extend = ([low, high]) => below([low, high]) < q ? [-q * high / (1 - q), high]
      : below([low, high]) > q ? [low, -low * (1 - q) / q] : [low, high];
    this.current.left = extend(l); this.current.right = extend(r);
  }

  zoomY(factor, clientY) {
    const rect = this.overlay.getBoundingClientRect(), m = this.margin;
    const fraction = (clientY - rect.top - m.top) / (rect.height - m.top - m.bottom);
    for (const side of Object.keys(this.current)) {
      const [low, high] = this.current[side], centre = high - fraction * (high - low);
      this.manual[side] = [centre - (centre - low) * factor, centre + (high - centre) * factor];
    }
    this.yMode = "manual";
    this.draw();
  }

  trace(g, column, color, y, pw, style = {}) {
    const e = this.envelopes?.[column] || envelope(column, pw, view[0], view[1]);
    drawTrace(g, { left: this.margin.left, width: pw, height: this.element.clientHeight, color, style,
                   points: e.points, buckets: e.buckets, x: t => this.x(t), y });
  }

  drawOverlay() {
    const [g, w, h] = this.size(this.overlay);
    const legend = [];
    const all = this.spec.digital || [...this.spec.left.series, ...(this.spec.right ? this.spec.right.series : [])];
    if (frame && view && selection) {
      const x0 = this.x(selection[0]), x1 = this.x(selection[1]), m = this.margin;
      g.fillStyle = css("--accent"); g.globalAlpha = 0.12; g.fillRect(x0, m.top, x1 - x0, h - m.top - m.bottom); g.globalAlpha = 1;
      g.strokeStyle = css("--accent"); g.lineWidth = 1;
      g.beginPath(); g.moveTo(x0 + 0.5, m.top); g.lineTo(x0 + 0.5, h - m.bottom); g.moveTo(x1 - 0.5, m.top); g.lineTo(x1 - 0.5, h - m.bottom); g.stroke();
      if (this.first) {
        const label = t("zoom.to", engineering((selection[1] - selection[0]) * 1e-6, "s"));
        g.font = FONT; g.fillStyle = css("--accent");
        g.fillText(label, Math.min(x0 + 4, w - m.right - g.measureText(label).width - 2), m.top + 12);
      }
    }
    const showCursor = frame && view && cursorX !== null && cursorX >= view[0] && cursorX <= view[1];
    if (showCursor) {
      const px = this.x(cursorX);
      cursorLine(g, px, this.margin.top, h - this.margin.bottom);
      for (const s of this.scales || []) cursorDot(g, px, s.y(valueAt(s.column, cursorX)), all.find(a => a[1] === s.column)[2]);
      if (this.last) {  // the time under the cursor, on the time axis; the axis labels its box would cover are painted over
        const span = view[1] - view[0], trigger = frame.meta.triggerUs, text = timeRead(cursorX - trigger, span);
        const avoid = cursorSpan(g, text, px, this.margin.left, w - this.margin.right);
        hideTimeLabels(g, { from: view[0] - trigger, to: view[1] - trigger, step: divisionStep(span, this.plotWidth()), x: t => this.x(t + trigger),
                            label: t => timeLabel(t, span), h, avoid });
        cursorTime(g, text, px, this.margin.left, w - this.margin.right, h);
      }
    }
    if (frame && view && cursors) this.drawCursors(g, w, h);
    for (const [label, column, color] of all) {
      let text = tr(label);
      if (showCursor) {
        const v = valueAt(column, cursorX, this.spec.digital);
        text += (this.spec.digital ? " <b class=\"state\">" : " <b>") + (this.spec.digital ? (v > 0.5 ? t("gate.on") : t("gate.off"))
          : reading(v, this.spec.left.series.some(s => s[1] === column) ? this.spec.left.unit : this.spec.right.unit)) + "</b>";
      }
      const dash = this.spec.digital ? null : all.find(a => a[1] === column)[3]?.dash;
      legend.push(legendItem(color, text, dash));
    }
    if (this.spec.title) legend.unshift(`<span>${tr(this.spec.title)}</span>`);
    this.legend.innerHTML = legend.join("");
  }

  // Cursors A and B in the text colour, which no trace uses: A dashed, B dotted, each with a lettered
  // tab at the top of every chart. An arrow at the edge marks one outside the view.
  drawCursors(g, w, h) {
    const m = this.margin, color = css("--measure"), panel = css("--panel");
    g.font = "bold 10px system-ui, sans-serif";
    for (const key of ["a", "b"]) {
      const t = cursors[key] + frame.meta.triggerUs, letter = key.toUpperCase();
      g.strokeStyle = g.fillStyle = color; g.lineWidth = 1.3;
      if (t < view[0] || t > view[1]) {
        const left = t < view[0], x = left ? m.left + 2 : w - m.right - 2, y = m.top + (key === "a" ? 8 : 22);
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + (left ? 8 : -8), y - 5); g.lineTo(x + (left ? 8 : -8), y + 5); g.fill();
        g.fillText(letter, x + (left ? 11 : -18), y + 4);
        continue;
      }
      const px = Math.round(this.x(t)) + 0.5;
      g.setLineDash(key === "a" ? [6, 3] : [1.5, 2.5]);
      g.beginPath(); g.moveTo(px, m.top); g.lineTo(px, h - m.bottom); g.stroke(); g.setLineDash([]);
      g.fillRect(px - 6, m.top, 12, 13);
      if (key === activeCursor && document.activeElement === $("scope")) { g.strokeStyle = css("--accent"); g.lineWidth = 2; g.strokeRect(px - 7, m.top - 1, 14, 15); }
      g.fillStyle = panel; g.textAlign = "center"; g.fillText(letter, px, m.top + 10); g.textAlign = "left";
    }
    g.font = FONT;
  }

  // The cursor within reach of the pointer, if any: 8 px for a mouse, 20 px for a finger.
  nearCursor(clientX) {
    if (!cursors || !frame || !view) return null;
    const rect = this.overlay.getBoundingClientRect();
    let best = null, distance = COARSE.matches ? 20 : 8;
    for (const key of ["a", "b"]) {
      const d = Math.abs(this.x(cursors[key] + frame.meta.triggerUs) - (clientX - rect.left));
      if (d <= distance) { best = key; distance = d; }
    }
    return best;
  }

  toFrameTime(clientX) {
    const rect = this.overlay.getBoundingClientRect();
    return view[0] + (clientX - rect.left - this.margin.left) / this.plotWidth() * (view[1] - view[0]);
  }

  attachMouse() {
    let drag = null;
    this.overlay.addEventListener("pointermove", event => {
      if (!frame || !view) return;
      if (drag && drag.epoch !== frameEpoch) drag = null;
      if (drag && drag.cursor) {
        const t = Math.min(Math.max(this.toFrameTime(event.clientX), 0), frame.meta.lengthUs);
        cursors[drag.cursor] = t - frame.meta.triggerUs;
        requestOverlay(); requestMeasure();
        return;
      }
      if (drag && drag.pending) {  // a finger: a sideways move zooms, a vertical one is the page's scroll
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if (Math.hypot(dx, dy) < 8) return;
        if (Math.abs(dx) <= Math.abs(dy)) { drag = null; return; }
        drag.pending = false;
      }
      if (drag && drag.pan) {
        const shift = (event.clientX - drag.x) / this.plotWidth() * (drag.view[1] - drag.view[0]);
        view = clampView(drag.view[0] - shift, drag.view[1] - shift);
        requestDraw();
        return;
      }
      if (drag) {  // selecting a time span to zoom into
        const t = Math.min(Math.max(this.toFrameTime(event.clientX), view[0]), view[1]);
        selection = [Math.min(drag.t, t), Math.max(drag.t, t)];
        cursorX = t;
        requestOverlay();
        return;
      }
      cursorX = this.toFrameTime(event.clientX);
      this.element.classList.toggle("near-cursor", this.nearCursor(event.clientX) !== null);
      requestOverlay();
    });
    this.overlay.addEventListener("pointerleave", event => {
      if (event.pointerType === "touch") return;  // a finger leaves when it lifts: the reading stays until the next touch
      cursorX = null; this.element.classList.remove("near-cursor"); requestOverlay();
    });
    this.overlay.addEventListener("pointerdown", event => {
      if (!view) return;
      const cursor = this.nearCursor(event.clientX), pan = !cursor && event.shiftKey;
      const touch = event.pointerType === "touch";
      drag = { x: event.clientX, y: event.clientY, view: [...view], cursor, pan, pending: touch && !cursor, t: this.toFrameTime(event.clientX), epoch: frameEpoch };
      if (touch) { cursorX = drag.t; requestOverlay(); }
      this.overlay.setPointerCapture(event.pointerId);
      if (pan) this.element.classList.add("dragging");
    });
    const stop = () => {
      // a selection wider than 4 px becomes the view; a plain click does nothing
      if (drag && drag.epoch === frameEpoch && selection && (selection[1] - selection[0]) / (view[1] - view[0]) * this.plotWidth() > 4) {
        view = clampView(selection[0], selection[1]);
        requestDraw();
      }
      drag = null; selection = null;
      this.element.classList.remove("dragging");
      requestOverlay();
    };
    this.overlay.addEventListener("pointerup", stop);
    this.overlay.addEventListener("pointercancel", () => { selection = null; stop(); });
    this.overlay.addEventListener("wheel", event => {
      if (!view) return;
      event.preventDefault();
      const delta = event.deltaY || event.deltaX;  // Shift+wheel scrolls sideways in some browsers
      if (event.shiftKey && !this.spec.digital) this.zoomY(delta < 0 ? 0.8 : 1.25, event.clientY);
      else zoom(delta < 0 ? 0.8 : 1.25, this.toFrameTime(event.clientX));
    }, { passive: false });
    this.overlay.addEventListener("dblclick", fit);
  }
}


// The charts, as the converter lists them; the first and the last get the cursor's labels and the time axis.
const charts = CHARTS.map((spec, i) => {
  const element = document.createElement("div");
  element.className = "panel chart" + (spec.size ? " " + spec.size : "");
  element.dataset.chart = i;
  element.dataset.label = tr(spec.label);
  $("scope").append(element);
  return new Chart(element, spec);
});

// The time grid's division: about one per 70 px of plot, from 3 to 8, so that the labels of a narrow
// chart stay apart.
function divisionStep(span, plotWidth) {
  return niceStep(span, Math.min(Math.max(Math.floor(plotWidth / 70), 3), 8));
}

// The time between the cursors and its inverse.
function deltaText() {
  const dt = Math.abs(cursors.b - cursors.a);
  return `ΔT ${engineering(dt * 1e-6, "s")}` + (dt > 0 ? ` · 1/ΔT ${engineering(1e6 / dt, "Hz")}` : "");
}

// Keep integer cursor times from the lesson in µs, even on the full 2 ms frame.
function cursorLabel(us, span) {
  return consultation && approved(current) && Number.isInteger(us) ? minus(us) + " µs" : timeRead(us, span);
}

function updateViewInfo() {
  if (!frame || !view) return;
  const trigger = frame.meta.triggerUs, span = view[1] - view[0];
  const step = divisionStep(span, charts[0].plotWidth());
  let text = t("view.div", glue(timeDivision(step, span, minus)));
  if (view[0] > 0 || view[1] < frame.meta.lengthUs) text += " · " + t("view.span", timeRead(view[0] - trigger, span), timeRead(view[1] - trigger, span));
  if (cursors) text += ` · A ${cursorLabel(cursors.a, span)} · B ${cursorLabel(cursors.b, span)} · ${deltaText()}`;
  $("view-info").textContent = text;
  $("view-info").title = text;
}

function drawAll() {
  charts.forEach(c => c.draw());
  updateViewInfo();
  requestMeasure();
}

// Mouse wheel, drag and resize events come faster than a redraw: draw at most once per screen frame,
// and the measurement table after that, so it never delays the charts.
let drawQueued = false, overlayQueued = false, measureQueued = false;
function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => { drawQueued = false; drawAll(); });
}
function requestOverlay() {
  if (overlayQueued) return;
  overlayQueued = true;
  requestAnimationFrame(() => { overlayQueued = false; charts.forEach(c => c.drawOverlay()); updateViewInfo(); });
}
function requestMeasure() {
  if (measureQueued) return;
  measureQueued = true;
  setTimeout(() => { measureQueued = false; measure(); }, 30);
}

// ---- measurements ----

// The analog traces, in table order, with their unit.
const MEASURED = CHARTS.filter(c => !c.digital).flatMap(c =>
  [["left", c.left], ["right", c.right]].filter(([, axis]) => axis).flatMap(([, axis]) => axis.series.map(([label, column, color]) => ({ label, column, color, unit: axis.unit }))));

// A measured value at the oscilloscope's resolution, 0.1 mV or 0.1 mA: millivolts below 1 V, three
// decimals above, and 0 below the resolution (an off switch's nanoamps are not a reading).
const reading = (v, unit) => glue(readingText(v, unit, minus));

// Linear interpolation of a column at time t (us from the frame start).
function interpolate(column, t) {
  const i = lowerBound(t);
  if (i <= 0) return frame.data[column];
  if (i >= frame.rows) return frame.data[(frame.rows - 1) * COLUMNS + column];
  const t0 = frame.data[(i - 1) * COLUMNS], t1 = frame.data[i * COLUMNS];
  const v0 = frame.data[(i - 1) * COLUMNS + column], v1 = frame.data[i * COLUMNS + column];
  return t1 > t0 ? v0 + (v1 - v0) * (t - t0) / (t1 - t0) : v1;
}

// Min, max, mean and RMS of a column from t0 to t1. The time steps are unequal, so the mean and RMS are
// integrals by trapezoids, not averages of the samples.
function statistics(column, t0, t1) {
  let previousT = t0, previousV = interpolate(column, t0), min = previousV, max = previousV, area = 0, square = 0;
  const step = (t, v) => {
    const dt = t - previousT;
    area += (v + previousV) / 2 * dt;
    square += (v * v + v * previousV + previousV * previousV) / 3 * dt;  // exact for a straight segment
    if (v < min) min = v;
    if (v > max) max = v;
    previousT = t; previousV = v;
  };
  const d = frame.data, blocks = frame.blocks, end = lowerBound(t1);  // rows before end are before t1
  let i = lowerBound(t0);
  while (i < end && d[i * COLUMNS] <= t0) i++;
  while (i < end) {
    if (blocks && i % BLOCK === 0 && i + BLOCK <= end && i / BLOCK < blocks.t0.length) {
      // a whole block: the segment into its first row, then its own integrals and extremes
      const k = i / BLOCK, c = blocks.columns[column];
      step(blocks.t0[k], c.first[k]);
      area += c.area[k]; square += c.square[k];
      if (c.min[k] < min) min = c.min[k];
      if (c.max[k] > max) max = c.max[k];
      previousT = blocks.t1[k]; previousV = c.last[k];
      i += BLOCK;
    } else { step(d[i * COLUMNS], d[i * COLUMNS + column]); i++; }
  }
  step(t1, interpolate(column, t1));
  const span = t1 - t0;
  return { min, max, mean: span > 0 ? area / span : previousV, rms: span > 0 ? Math.sqrt(square / span) : Math.abs(previousV) };
}

// Switching frequency and duty from the rising edges of the converter's gate column within the span.
function gateTiming(t0, t1) {
  const rises = [], d = frame.data, blocks = frame.blocks, hg = GATE;
  let i = Math.max(lowerBound(t0), 1);
  while (i < frame.rows && d[i * COLUMNS] <= t1) {
    const k = i / BLOCK;
    if (blocks && i % BLOCK === 0 && k < blocks.t0.length && blocks.t1[k] <= t1) {
      // a block that stays low, or stays high after a high row, has no rising edge
      const c = blocks.columns[hg];
      if (c.max[k] < 0.5 || (c.min[k] >= 0.5 && d[(i - 1) * COLUMNS + hg] >= 0.5)) { i += BLOCK; continue; }
    }
    if (d[(i - 1) * COLUMNS + hg] < 0.5 && d[i * COLUMNS + hg] >= 0.5) rises.push(d[i * COLUMNS]);
    i++;
  }
  if (rises.length < 2) return null;
  const first = rises[0], last = rises[rises.length - 1];
  return { frequency: (rises.length - 1) / (last - first) * 1e6, duty: statistics(GATE, first, last).mean };
}

// The span measured: between the cursors, or the view; with "whole periods", shortened to a whole
// number of PWM periods from its start, so the ripple does not bias the mean.
function measuredSpan() {
  const trigger = frame.meta.triggerUs, length = frame.meta.lengthUs;
  let [t0, t1] = cursors ? [Math.min(cursors.a, cursors.b) + trigger, Math.max(cursors.a, cursors.b) + trigger] : view;
  t0 = Math.min(Math.max(t0, 0), length); t1 = Math.max(Math.min(t1, length), t0);
  const P = frame.meta.periodUs, periods = Math.floor((t1 - t0) / P + 1e-6);
  const whole = $("whole-periods").checked && periods >= 1;
  if (whole) t1 = t0 + periods * P;
  return { t0, t1, periods: whole ? periods : null };
}

function measure() {
  const panel = $("measure");
  panel.hidden = !measuring && !cursors;
  $("scope").classList.toggle("measuring", !panel.hidden);
  press($("measure-toggle"), measuring);
  press($("cursors-toggle"), cursors !== null);
  if (panel.hidden || !frame || !view) return;
  const { t0, t1, periods } = measuredSpan(), trigger = frame.meta.triggerUs, span = view[1] - view[0];
  const timing = gateTiming(t0, t1);
  let gate = t(cursors ? "measure.cursors" : "measure.window", cursorLabel(t0 - trigger, span), cursorLabel(t1 - trigger, span)) +
    (periods ? ` (${t("measure.periods", periods)})` : "");
  if (consultation && approved(current) && cursors)
    gate += tr({ en: " · A and B mark times in this recording.", pt: " · A e B marcam instantes neste registro." });
  if (timing) gate += ` · ${t("measure.switching", engineering(timing.frequency, "Hz"))} · ${t("measure.duty", minus(timing.duty.toFixed(3)))}`;
  if (cursors) gate += ` · ${deltaText()}`;
  const at = (column, key) => column === "vref" ? vrefAt(cursors[key] + trigger) : interpolate(column, cursors[key] + trigger);
  const heads = [`<span class="sr-only">${t("measure.trace")}</span>`, ...(measuring ? ["measure.min", "measure.max", "measure.pp", "measure.mean", "measure.rms"].map(k => t(k)) : []), ...(cursors ? ["@A", "@B", "B − A"] : [])];
  const rows = MEASURED.map(({ label, column, color, unit }) => {
    const cells = [];
    if (measuring) {
      if (column === "vref") cells.push("", "", "", "", "");
      else {
        const s = statistics(column, t0, t1);
        cells.push(...[s.min, s.max, s.max - s.min, s.mean, s.rms].map(v => reading(v, unit)));
      }
    }
    if (cursors) {
      const a = at(column, "a"), b = at(column, "b");
      cells.push(reading(a, unit), reading(b, unit), reading(b - a, unit));
    }
    return `<tr style="--c:var(${color})"><th scope="row">${tr(label)}</th>${cells.map(c => `<td>${c}</td>`).join("")}</tr>`;
  });
  panel.innerHTML = `<table><caption class="gate">${gate}</caption><thead><tr>${heads.map(h => `<th scope="col">${h}</th>`).join("")}</tr></thead>` +
    `<tbody>${rows.join("")}</tbody></table>`;
}
// The trace names stay in view when a narrow screen scrolls the table sideways; a shadow shows it is scrolled.
$("measure").addEventListener("scroll", () => $("measure").classList.toggle("scrolled", $("measure").scrollLeft > 0));

$("measure-toggle").onclick = () => { measuring = !measuring; measure(); };
$("cursors-toggle").onclick = () => {
  if (cursors) cursors = null;
  else if (frame && view) {
    const trigger = frame.meta.triggerUs, span = view[1] - view[0];
    cursors = { a: view[0] + 0.4 * span - trigger, b: view[0] + 0.6 * span - trigger };
  }
  charts.forEach(c => c.drawOverlay());
  updateViewInfo(); measure();
};
$("whole-periods").onchange = measure;

// The keyboard, with the focus on the charts' area (Tab reaches it): ←/→ move the window by one
// division, + and − zoom around its centre, 0 or Home show the whole frame; with the cursors on, A and
// B choose the active one and Shift+←/→ moves it by a division (Alt: a tenth of it).
let activeCursor = "a";
$("scope").addEventListener("focus", () => charts.forEach(c => c.drawOverlay()));
$("scope").addEventListener("blur", () => charts.forEach(c => c.drawOverlay()));
$("scope").addEventListener("keydown", event => {
  if (event.target !== $("scope") || !frame || !view || event.ctrlKey || event.metaKey) return;
  if (document.body.classList.contains("awaiting-frame")) return;
  const key = event.key, step = divisionStep(view[1] - view[0], charts[0].plotWidth());
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const direction = key === "ArrowRight" ? 1 : -1;
    if (event.shiftKey && cursors) {
      const at = Math.min(Math.max(cursors[activeCursor] + frame.meta.triggerUs + direction * step * (event.altKey ? 0.1 : 1), 0), frame.meta.lengthUs);
      cursors[activeCursor] = at - frame.meta.triggerUs;
      requestOverlay(); requestMeasure();
    } else if (!event.shiftKey) { view = clampView(view[0] + direction * step, view[1] + direction * step); requestDraw(); }
    else return;
  } else if (key === "+" || key === "=") zoom(0.5);
  else if (key === "-" || key === "_" || key === "−") zoom(2);
  else if (key === "0" || key === "Home") fit();
  else if (cursors && (key === "a" || key === "A" || key === "b" || key === "B")) { activeCursor = key.toLowerCase(); requestOverlay(); }
  else return;
  event.preventDefault();
});

// The line of hints under the toolbar follows the pointer: a mouse or a finger.
function showHint() { $("scope-hint").textContent = t(COARSE.matches ? "scope.hint.touch" : "scope.hint.mouse"); }
showHint();
COARSE.addEventListener("change", showHint);
NARROW.addEventListener("change", requestDraw);
COARSE.addEventListener("change", requestDraw);

function describeFrame() {
  const m = frame.meta, length = m.lengthUs;
  const rate = value => value ? minus(value) + "\u00a0V/ms" : t("event.off");
  const events = m.events.map(([, name, value]) => name === "controller" ? t("event.controller")
    : name === "slew" ? t("event.slew", rate(value))
    : name === "vinSlew" ? t("event.vinSlew", rate(value))
    : name === "load" ? t("event.load", ohms(value))
    : t(name === "vref" ? "event.vref" : "event.vin", minus(value) + "\u00a0V"));
  $("frame-info").textContent = $("frame-info").title = `${timeRead(length, length)} · ${t("frame.points", int(m.rows))} · ` +
    t(m.trigger === "gate" ? "frame.trigger.gate" : "frame.trigger.event") + (events.length ? " · " + events.join(", ") : "");
  $("frame-info").classList.remove("loading");
}

// ---- scenarios: a controller and an event, each pair one recorded frame ----

const controllers = spec.controllers, eventsList = spec.events;
const scenarioOf = (controller, event) => spec.scenarios.find(s => s.controller === controller && s.event === event);
const frames = new Map();  // file: frame, so going back to a scenario is instant
let current = spec.scenarios.find(s => s.id === params.get("s")) || spec.scenarios[0];
let loading = 0;
let drawn = null;  // the scenario whose frame the charts show: the panel moves on before a slow or failed load does

// Captions revised after the recordings. The manifests are immutable QSPICE records and keep the earlier
// texts; the page shows these instead, by converter and controller id or scenario id.
const CAPTIONS = {
  "buckboost/2p2z": {
    en: "The Bode window’s default 2p2z uses matched poles and zeros. Both zeros at 1\u00a0kHz lie below the LC resonance (1.45–1.89\u00a0kHz). The high-frequency pole is at 40\u00a0kHz. With 12\u00a0V in and out, the loop crosses at 3\u00a0kHz at 2\u00a0A. The right-half-plane zero in the averaged model limits the crossover and falls from 20.9\u00a0kHz at 2\u00a0A to 13.7\u00a0kHz at 3\u00a0A. With the recorded controller’s coefficients held fixed and the output at 12\u00a0V, the sampled-data model gives 39–44° of phase margin and a minimum gain margin of about 11.7\u00a0dB across nine points (9, 12 and 15\u00a0V input, each at 1, 2 and 3\u00a0A).",
    pt: "O 2p2z inicial da janela de Bode usa o casamento de polos e zeros. Os dois zeros em 1\u00a0kHz ficam abaixo da ressonância LC (1.45–1.89\u00a0kHz). O polo de alta frequência fica em 40\u00a0kHz. Com 12\u00a0V na entrada e na saída, a malha cruza em 3\u00a0kHz com 2\u00a0A. O zero no semiplano direito do modelo médio limita o cruzamento e desce de 20.9\u00a0kHz com 2\u00a0A para 13.7\u00a0kHz com 3\u00a0A. Com os coeficientes do controlador gravado mantidos fixos e a saída em 12\u00a0V, o modelo amostrado dá margem de fase de 39–44° e margem de ganho mínima de cerca de 11.7\u00a0dB em nove pontos (entrada de 9, 12 e 15\u00a0V, cada uma com 1, 2 e 3\u00a0A).",
  },
  "boost/pid-vref-step": {
    en: "On the step from 48 to 40\u00a0V, the PID’s derivative kick drives the G1 duty ratio to zero for one period. The inductor current reverses in that period and reaches a minimum of −16\u00a0A about 50\u00a0µs after the step. Within five periods of the kick, the duty ratio is close to its pre-step value. The synchronous rectifier carries pulses of current from the output back to the input over about 0.25\u00a0ms.",
    pt: "No degrau de 48 para 40\u00a0V, o chute derivativo do PID leva a razão cíclica de G1 a zero por um período. A corrente no indutor se inverte nesse período e chega ao mínimo de −16\u00a0A cerca de 50\u00a0µs depois do degrau. Em até cinco períodos após o chute, a razão cíclica está perto do valor anterior ao degrau. O retificador síncrono conduz pulsos de corrente da saída de volta à entrada ao longo de cerca de 0.25\u00a0ms.",
  },
  "buckboost/pid-vref-step": {
    en: "On the step from 12 to 8\u00a0V, the PID’s derivative kick drops the G1 duty ratio to 0.08 for one period. The inductor current reverses in that period and reaches a minimum of −4\u00a0A about 40\u00a0µs after the step. Within five periods of the kick, the duty ratio is close to its pre-step value. Q1 carries pulses of current back to the input over about 0.1\u00a0ms.",
    pt: "No degrau de 12 para 8\u00a0V, o chute derivativo do PID derruba a razão cíclica de G1 para 0.08 por um período. A corrente no indutor se inverte nesse período e chega ao mínimo de −4\u00a0A cerca de 40\u00a0µs depois do degrau. Em até cinco períodos após o chute, a razão cíclica está perto do valor anterior ao degrau. Q1 conduz pulsos de corrente de volta à entrada ao longo de cerca de 0.1\u00a0ms.",
  },
};

addButtons($("controllers"), controllers.map(c => [c.id, tr(c.label)]), id => pickController(id), "id");
const eventLabel = event => NAME === "buck" && event.id === "load"
  ? tr({ en: "Load 9 → 4.5 Ω", pt: "Carga 9 → 4.5 Ω" }) : tr(event.label);
addButtons($("events"), eventsList.map(e => [e.id, eventLabel(e)]), id => choose(current.controller, id), "id");

// The event the last choice had to leave, for the sentence that says it changed.
let leftEvent = null;

// Another controller keeps the event when that pair was simulated, or takes the controller's first event.
function choose(controller, event) {
  const scenario = scenarioOf(controller, event) || spec.scenarios.find(s => s.controller === controller);
  leftEvent = scenario && scenario.event !== event ? event : null;
  if (scenario) show(scenario);
}

// A controller chosen on the panel or under Simulated: its design goes to the sliders, or the converter's
// starting design when it has none, and its scenario opens for the present event.
function pickController(id) {
  const chosen = controllers.find(c => c.id === id);
  Object.assign(design, chosen.design || converter.design, { k: null });
  bodeKey = "";
  choose(id, current.event);
  updateBode();
}

function markScenario() {
  for (const button of $("controllers").children) press(button, button.dataset.id === current.controller);
  for (const button of $("events").children) {
    press(button, button.dataset.id === current.event);
    button.disabled = !scenarioOf(current.controller, button.dataset.id);
    button.title = button.disabled ? t("not.simulated") : "";
  }
  const left = leftEvent && eventsList.find(e => e.id === leftEvent);
  // The sentence that says the event changed gives the same reason as the grey line, so it takes that line's place.
  $("event-disabled").hidden = !!left || ![...$("events").children].some(button => button.disabled);
  $("event-disabled").textContent = t("event.disabled");
  for (const button of $("bode-simulated").children) press(button, button.dataset.id === current.controller);
  const controller = controllers.find(c => c.id === current.controller), event = eventsList.find(e => e.id === current.event);
  $("controller-label").textContent = " · " + tr(controller.label);
  setAbout($("controller-about"), tr(CAPTIONS[`${NAME}/${controller.id}`] || controller.about) || "", controller.note, t("scope.details.controller", tr(controller.label)));
  const about = $("event-about"), loadStep = NAME === "buck" && event.id === "load";
  about.classList.toggle("load-step", loadStep);
  setAbout(about, tr(CAPTIONS[`${NAME}/${current.id}`] || event.about) || "", loadStep ? null : event.note, t("scope.details.event", eventLabel(event)));
  if (loadStep) {
    const detail = document.createElement("a");
    const anchor = LANG === "pt" ? "o-degrau-de-carga-v-i-2-f-c-c" : "the-load-step-v-i-2-f-c-c";
    detail.href = `/${LANG}/${event.note}/${consultation ? "?from=buck-load-step" : ""}#${anchor}`;
    detail.textContent = tr({ en: "How a load step works →", pt: "Entenda o degrau de carga →" });
    detail.className = "detail-link";
    about.append(detail);
  }
  $("event-switched").hidden = !left;  // outside the three-line clamp, so the reason is read in full
  $("event-switched").textContent = left ? t("event.switched", eventLabel(left)) : "";
  const reference = approved(current)
    ? tr({ en: " · V(ref) reconstructed from commands", pt: " · V(ref) reconstruída dos comandos" }) : "";
  $("scenario-name").textContent = `${tr(controller.label)} · ${eventLabel(event)}` + reference;
}

// A long description keeps to three lines, with a button for the rest (aria-expanded). After the button
// comes the link to the course note that explains the case (the scenario's optional "note" slug).
function setAbout(note, text, slug, linkName) {
  note.textContent = text;
  if (!note.nextElementSibling?.classList.contains("more")) {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "more", hidden: true });
    button.setAttribute("aria-controls", note.id); button.setAttribute("aria-expanded", "false");
    button.onclick = () => { note.classList.toggle("open"); fitAbout(note); };
    note.after(button);
    button.after(Object.assign(document.createElement("a"), { className: "detail-link", hidden: true }));
  }
  const link = note.nextElementSibling.nextElementSibling;
  link.hidden = !slug;
  if (slug) {
    link.href = `/${LANG}/${slug}/${consultation ? "?from=buck-load-step" : ""}`; link.textContent = t("scope.details.link");
    link.setAttribute("aria-label", linkName);  // starts with the visible "Details", so the name includes the text
  }
  note.classList.remove("open");
  fitAbout(note);
}
function fitAbout(note) {
  const button = note.nextElementSibling, open = note.classList.contains("open");
  if (!button?.classList.contains("more")) return;
  button.hidden = false;
  note.classList.remove("open");
  const long = note.scrollHeight > note.clientHeight + 1;  // measured clipped, as the CSS clamps it
  note.classList.toggle("open", open);
  button.hidden = !long && !open;
  button.textContent = t(open ? "less" : "more");
  button.setAttribute("aria-expanded", open ? "true" : "false");
}
new ResizeObserver(() => { for (const id of ["controller-about", "event-about"]) fitAbout($(id)); }).observe($("controllers"));

// While a frame loads the old charts stay, dimmed under "loading…" (#scope.busy); when it fails they stay
// dimmed (#scope.stale), with the message in the bad colour and a button to try again.
function setLoadState(state) {
  $("scope").classList.toggle("busy", state === "busy");
  $("scope").classList.toggle("stale", state !== null);
  $("scope").setAttribute("aria-busy", state === "busy" ? "true" : "false");
  $("measure").setAttribute("aria-busy", state === "busy" ? "true" : "false");
  $("measure").title = state ? t("load.measure.stale") : "";  // the table belongs to the frame still drawn, not to the pair named above
  $("frame-info").classList.toggle("loading", state === "busy");
  $("frame-info").classList.toggle("failed", state === "failed");
  if (state) $("frame-info").title = "";
  if (state === "busy") $("frame-info").textContent = t("loading");
  else if (state === "failed") {
    const retry = Object.assign(document.createElement("button"), { type: "button", className: "retry", textContent: t("load.retry") });
    retry.onclick = () => show(current);
    // The list and the header already name the new pair: say which one the dimmed charts still hold.
    const still = drawn ? ` (${t("load.still", `${tr(controllers.find(c => c.id === drawn.controller).label)} · ${eventLabel(eventsList.find(e => e.id === drawn.event))}`)})` : "";
    $("frame-info").replaceChildren(t("load.failed") + still + " ", retry);
  }
}

async function show(scenario) {
  const request = ++loading;
  current = scenario;
  // When checking a lesson recording, never show the previous traces under a new label.
  const verify = consultation || approved(scenario);
  $("scope-error").hidden = true;
  awaitRecording(verify);
  markScenario();
  const url = new URL(location.href);
  url.searchParams.set("c", NAME); url.searchParams.set("s", scenario.id);
  history.replaceState(null, "", url);
  let next = frames.get(scenario.file);
  if (!next) {
    setLoadState("busy");
    charts.forEach(c => c.drawOverlay());
    try {
      let bytes;
      if (approved(scenario)) {
        bytes = (await recordingBytes(scenario.id, spec)).buffer;
      } else {
        const response = await fetch(BASE + scenario.file, { cache: "no-cache" });
        if (!response.ok) throw new Error("Missing recording");
        bytes = await response.arrayBuffer();
      }
      if (loading !== request) return;
      next = parseFrame(bytes);
    } catch {
      if (loading === request) {
        if (verify) {
          const fromBode = !$("bode").hidden;
          if (fromBode) showBode(false);
          unavailable(scenario.id, () => show(scenario));
          if (fromBode) $("scope-retry").focus();
        } else setLoadState("failed");
      }
      return;
    }
    frames.set(scenario.file, next);
  }
  drawn = scenario;
  loadFrame(next);
  awaitRecording(false);
}

// A frame file: a 4-byte length, the JSON metadata, then either float32 rows of COLUMNS values, as
// live.py sends them, or, when the metadata has "packing", the columns one after another as
// tools/frames.py writes them (time float32, gates one bit per row, the rest uint16 steps over
// their range). Either way the page works on float32 rows.
function parseFrame(buffer) {
  const length = new DataView(buffer).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
  const rows = meta.rows;
  if (!meta.packing) {
    const data = new Float32Array(buffer, 4 + length, rows * COLUMNS);
    return { meta, data, rows, blocks: buildBlocks(data, rows) };
  }
  const data = new Float32Array(rows * COLUMNS);
  let offset = 4 + length;
  meta.packing.list.forEach((column, c) => {
    if (column.type === "f32") {
      const values = new Float32Array(buffer, offset, rows);
      for (let i = 0; i < rows; i++) data[i * COLUMNS + c] = values[i];
      offset += rows * 4;
    } else if (column.type === "bit") {
      const bits = new Uint8Array(buffer, offset, (rows + 7) >> 3);
      for (let i = 0; i < rows; i++) data[i * COLUMNS + c] = (bits[i >> 3] >> (i & 7)) & 1;
      offset += bits.length;
    } else {
      const steps = new Uint16Array(buffer, offset, rows);
      for (let i = 0; i < rows; i++) data[i * COLUMNS + c] = column.low + steps[i] * column.step;
      offset += rows * 2;
    }
    offset += -offset & 3;
  });
  return { meta, data, rows, blocks: buildBlocks(data, rows) };
}

function loadFrame(next) {
  const previous = frame;
  frame = next;
  setLoadState(null);
  // Keep the zoom between frames of the same length, as on a scope; otherwise show it all.
  if (!view || !previous || previous.meta.lengthUs !== frame.meta.lengthUs) {
    view = [0, frame.meta.lengthUs];
    frameEpoch++; selection = null;  // a drag that started on the old frame ends without zooming
    if (cursors) cursors = { a: 0.4 * frame.meta.lengthUs - frame.meta.triggerUs, b: 0.6 * frame.meta.lengthUs - frame.meta.triggerUs };
  } else view = clampView(...view);
  if (lessonTime !== null && approved(current)) {
    // A and B in the scope are times within one recording, not controller IDs.
    cursors = { a: lessonTime, b: 500 };
    $("whole-periods").checked = false;
  }
  lessonTime = null;
  describeFrame();
  measure();
  drawAll();
  design.k = null;  // the gain follows the frame's operating point, whichever way the frame was reached
  bodeKey = ""; updateBode();
}

// ---- loop gain (Bode window) ----
// The converter's small-signal model, its operating point in the frame's initial state, and the
// controller exactly as the firmware runs it, in either form (both are 2p2z transfer functions).
const T = converter.T;
const FORMS = [["2p2z", t("form.2p2z")], ["pid", t("form.pid")]];
// The plot's frequency range, up to fs/2, and the sliders' ranges come from the converter (in Hz),
// or else loop.js's defaults, the buck's at 200 kHz.
const BODE = converter.bode || DEFAULT_BODE;
const FREQS = frequencies(BODE);
const SLIDERS = [  // key, label, range in Hz
  ["fc", t("slider.fc"), ...BODE.sliders.fc], ["fz1", t("slider.fz1"), ...BODE.sliders.fz1],
  ["fz2", t("slider.fz2"), ...BODE.sliders.fz2], ["fp", t("slider.fp"), ...BODE.sliders.fp]];
const design = { ...converter.design, k: null };
let bodeHover = null, bodeKey = "";

const operatingPoint = () => converter.operatingPoint(frame.meta.initial);

// loop.js's functions, bound to this converter's period, plant and the window's design.
function designController(d = design) { return loopDesignController(d, T); }
function pidEquivalent(d = design) { return loopPidEquivalent(d, T); }
// Gain K that puts the crossover at fc for the present operating point.
function retune() {
  const op = operatingPoint();
  design.k = loopRetune(design, T, f => converter.plant(f, op));
}
// The design and the simulated controller are the same one when their coefficients agree to 0.5% (0.04 dB
// of gain): the recorded coefficients are rounded, and the gain K comes from a search, so two routes to
// one design differ in the last digits (the boost's 2p2z by 0.2%).
const sameController = (a, b) => a.form === b.form &&
  a.values.every((v, i) => Math.abs(v - b.values[i]) <= 5e-3 * Math.max(Math.abs(v), Math.abs(b.values[i])));
function response(op, control) { return loopResponse(FREQS, f => converter.plant(f, op), control, T); }
function margins(curve) { return loopMargins(curve, FREQS); }
function designMargins(op, control) { return loopTargetMargins(FREQS, f => converter.plant(f, op), control, T, design.fc); }

const hz = f => glue(hzText(f, minus));
const engineering = (v, unit) => glue(engineeringText(v, unit, minus));

const sliderInputs = {};
for (const [key, label, low, high] of SLIDERS) {
  const input = Object.assign(document.createElement("input"), { type: "range", min: 0, max: 1000, step: 1 });
  const output = document.createElement("output");
  input.oninput = () => {
    let f = low * (high / low) ** (input.value / 1000);
    if (key === "fp") f = Math.max(f, 1.2 * Math.max(design.fz1, design.fz2));  // pole above both zeros:
    else if (key !== "fc") f = Math.min(f, design.fp / 1.2);                     // KP and KD stay positive
    design[key] = f;
    retune();
    bodeKey = "";
    updateBode();
  };
  sliderInputs[key] = { input, output, low, high };
  const name = document.createElement("label");
  name.textContent = label;
  input.id = "slider-" + key; name.htmlFor = input.id; output.htmlFor = input.id;
  $("bode-sliders").append(name, input, output);
}

function syncSliders() {
  for (const [key, { input, output, low, high }] of Object.entries(sliderInputs)) {
    input.value = Math.round(1000 * Math.log(design[key] / low) / Math.log(high / low));
    output.textContent = hz(design[key]);
    input.setAttribute("aria-valuetext", hz(design[key]));
  }
}


addButtons($("bode-form"), FORMS, value => { design.form = value; retune(); bodeKey = ""; updateBode(); }, "value");
let bodeData = null;
function updateBode() {
  if ($("bode").hidden || !frame) return;
  const op = operatingPoint();
  const running = frame.meta.initial.controller;
  if (design.k === null) retune();
  const control = designController();
  const key = JSON.stringify([op, running, control]);
  if (key === bodeKey) return;
  bodeKey = key;
  const applied = sameController(control, running);
  const curves = { plant: response(op, null), design: response(op, control), running: applied ? null : response(op, running) };
  bodeData = { op, control, running, applied, curves,
               margins: { design: designMargins(op, control), running: applied ? null : margins(curves.running) } };
  $("bode-op").textContent = converter.describe(op, ohms, minus);
  syncSliders();
  for (const button of $("bode-form").children) press(button, button.dataset.value === design.form);
  $("bode-formula").textContent = tr(FORMULAS[design.form]);
  const [kp, ki, kd, tf] = pidEquivalent();
  const [b0, b1, b2, p] = design.form === "pid" ? pidTo2p2z(control.values, T) : control.values;
  // Five columns: the 2p2z's b0, b1, b2, a1 = −(1 + p) and a2 = p; the PID's four gains leave the fifth empty.
  const cells = cellsGrid;
  $("bode-pid").innerHTML =
    `<span class="title">${t(design.form === "pid" ? "pid.gains" : "pid.equivalent")}</span>` +
    cells(["KP (1/V)", "KI (1/(V·s))", "KD (µs/V)", "TF (µs)"], [kp, ki, kd * 1e6, tf * 1e6].map(v => minus(Number(v.toPrecision(3))))) +
    `<span class="title">${t(design.form === "pid" ? "pid.as2p2z" : "coefficients")}</span>` +
    cells(["b0", "b1", "b2", "a1", "a2"], [b0, b1, b2, -(1 + p), p].map(v => minus(v.toPrecision(5))));
  $("bode-margins").innerHTML = marginsGrid(["", "margin.crossover", "margin.phase", "margin.gain"].map(k => k && t(k)),
    [[t(applied ? "row.designSimulated" : "row.design"), bodeData.margins.design], ...(applied ? [] : [[t("row.simulated"), bodeData.margins.running]])],
    { none: t("margin.none"), at: (gm, f) => t("margin.at", gm, f) }, minus);
  const m = bodeData.margins.design;
  const unstable = !m || m.pm <= 0 || (m.gm !== null && m.gm <= 0);
  // The target is where |L| = 1 is set; above it, at the LC peak, the gain can go over 0 dB again and the table shows that last crossing.
  const note = (unstable ? t("note.unstable", m && m.gain ? hz(m.gain.f) : null) : "") +
    (m && m.fc > 1.02 * design.fc ? t("note.target", hz(design.fc), hz(m.fc)) : "") + t("note.response");
  if ($("bode-note").textContent !== note) $("bode-note").textContent = note;  // a status region: announced only when it changes
  drawBode();
}

function drawBode() {
  const element = $("bode-plot"), canvas = element.querySelector("canvas");
  if ($("bode").hidden || !bodeData) return;
  const ratio = window.devicePixelRatio || 1, w = element.clientWidth, h = element.clientHeight;
  canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
  const g = canvas.getContext("2d");
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.font = FONT;
  const { curves, margins: m } = bodeData;
  const i = drawBodePlot(g, w, h, { freqs: FREQS, range: BODE, curves, marks: design, margin: m.design, hover: bodeHover,
                                    labels: { pm: t("bode.pm"), gm: t("bode.gm") }, fmt: minus });
  const legend = [["--plant", t("bode.plant"), "dashed", curves.plant], ["--loop", t(bodeData.applied ? "bode.loopApplied" : "bode.loop"), "solid", curves.design]];
  if (curves.running) legend.push(["--running", t("bode.loopSimulated"), "solid", curves.running]);
  $("bode-legend").innerHTML = bodeLegend(legend, i, FREQS, minus, LANG) +
    `<span style="color:var(--loop)">${t("bode.zeros")}</span><span style="color:var(--loop)">${t("bode.pole")}</span>`;
}

$("bode-plot").addEventListener("pointermove", event => {
  bodeHover = event.clientX - $("bode-plot").getBoundingClientRect().left; drawBode();
});
$("bode-plot").addEventListener("pointerleave", () => { bodeHover = null; drawBode(); });
// The controllers with simulated scenarios: each opens its scenario for the present event, and sets
// the sliders to its design when it has one.
addButtons($("bode-simulated"), controllers.map(c => [c.id, tr(c.label)]), id => pickController(id), "id");

// Verification temporarily hides the plot and the Bode sheet. Release its focus trap
// and restore it only when the new recording can be displayed.
function awaitRecording(waiting) {
  document.body.classList.toggle("awaiting-frame", waiting);
  $("bode-toggle").disabled = waiting;
  syncModal();
}

// On a narrow screen the window is a sheet over the page: a modal dialog, with the page behind it inert.
function syncModal() {
  const modal = !$("bode").hidden && NARROW.matches && !document.body.classList.contains("awaiting-frame");
  $("bode").setAttribute("aria-modal", modal ? "true" : "false");
  document.querySelector("header").inert = document.querySelector("main").inert = modal;
  if (modal && !$("bode").contains(document.activeElement)) $("bode-close").focus();
}
// Placed where it was left, but never larger than the window nor below its bottom edge, so that the
// × stays in reach after the window shrinks (a phone turned, a zoom of 200 %).
function placeBode(box) {
  const place = JSON.parse(storage("pcl-bode-place") || "null"), scope = document.querySelector(".scope").getBoundingClientRect();
  if (!place) { box.style.top = scope.top + 40 + "px"; return; }  // below the oscilloscope's toolbar
  const shortest = Math.min(400, innerHeight - 16), width = Math.min(place.width, innerWidth - 16);
  const top = Math.min(Math.max(place.top, 0), innerHeight - 8 - shortest);
  Object.assign(box.style, { left: Math.min(Math.max(place.left, 0), innerWidth - Math.max(width, 340)) + "px", top: top + "px", right: "auto",
                             width: width + "px", height: Math.max(Math.min(place.height, innerHeight - top - 8), shortest) + "px" });
}
// moveFocus: the person opened or closed it, so the focus goes to the × or back to the button.
function showBode(visible, moveFocus = false) {
  const box = $("bode");
  if (visible && box.hidden && !box.style.top && !NARROW.matches) placeBode(box);
  box.hidden = !visible;
  press($("bode-toggle"), visible);
  try { localStorage.setItem("pcl-bode", visible ? "1" : "0"); } catch (error) { /* storage blocked */ }
  bodeKey = "";
  syncModal();
  updateBode();
  if (moveFocus) (visible ? $("bode-close") : $("bode-toggle")).focus();
}
$("bode-toggle").onclick = () => showBode($("bode").hidden, true);
$("bode-close").onclick = () => showBode(false, true);
NARROW.addEventListener("change", syncModal);
// Escape closes the window, as the × does, and the choice is kept the same way. On the sheet, Tab
// goes round inside it.
document.addEventListener("keydown", e => {
  if ($("bode").hidden || document.body.classList.contains("awaiting-frame")) return;
  if (e.key === "Escape") showBode(false, true);
  else if (e.key === "Tab" && NARROW.matches) {
    const items = [...$("bode").querySelectorAll("button, input, summary, a[href]")].filter(item => !item.disabled && item.offsetParent !== null);
    const first = items[0], last = items[items.length - 1];
    if (!$("bode").contains(document.activeElement)) { first.focus(); e.preventDefault(); }
    else if (e.shiftKey && document.activeElement === first) { last.focus(); e.preventDefault(); }
    else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault(); }
  }
});
new ResizeObserver(() => drawBode()).observe($("bode-plot"));

// Drag by the title bar, kept inside the window.
{
  let drag = null;
  const head = $("bode-head"), box = $("bode");
  head.addEventListener("pointerdown", event => {
    if (event.target.closest("button")) return;
    const rect = box.getBoundingClientRect();
    drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
    head.setPointerCapture(event.pointerId);
  });
  head.addEventListener("pointermove", event => {
    if (!drag) return;
    const rect = box.getBoundingClientRect();
    const leftPx = Math.min(Math.max(event.clientX - drag.dx, 0), window.innerWidth - rect.width);
    const topPx = Math.min(Math.max(event.clientY - drag.dy, 0), window.innerHeight - 40);
    Object.assign(box.style, { left: leftPx + "px", top: topPx + "px", right: "auto", bottom: "auto" });
  });
  const stop = () => { drag = null; remember(); };
  head.addEventListener("pointerup", stop);
  head.addEventListener("pointercancel", stop);
  const remember = () => {
    if (box.hidden || NARROW.matches) return;
    const rect = box.getBoundingClientRect();
    try { localStorage.setItem("pcl-bode-place", JSON.stringify({ left: rect.left, top: rect.top, width: rect.width, height: rect.height })); }
    catch (error) { /* storage blocked */ }
  };
  new ResizeObserver(remember).observe(box);
}
// A chart changes size with the window, and also when the measurement table opens or the header wraps.
const resized = new ResizeObserver(requestDraw);
for (const chart of document.querySelectorAll(".chart")) resized.observe(chart);
redraw = () => { drawAll(); drawBode(); };
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
const start = controllers.find(c => c.id === current.controller);
if (start.design) Object.assign(design, start.design, { k: null });
for (const button of $("bode-form").children) press(button, button.dataset.value === design.form);
document.title = $("title").textContent = tr(spec.title);
show(current);
// Reopened as it was left, except on narrow screens, where it would cover the oscilloscope.
if (storage("pcl-bode") === "1" && !NARROW.matches) showBode(true);

// Use one controller group at either width so selection, keyboard focus and the tab
// order follow the visible buttons. Keep the first trace beside the controls even
// when the measurement table is open.
function placeControls() {
  const group = $("controllers"), focused = document.activeElement;
  if (NARROW.matches) {
    $("scope-hint").before(group, $("event-switched"));
    $("scope").querySelector(".chart").after($("measure"));
  } else {
    $("controller-about").before(group);
    $("events").after($("event-switched"));
    $("scope-hint").after($("measure"));
  }
  if (group.contains(focused) || $("measure").contains(focused)) focused.focus({ preventScroll: true });
}
placeControls();
NARROW.addEventListener("change", placeControls);

$("scenario-change").onclick = () => {
  $("events").closest(".group").scrollIntoView({ block: "start" });
  $("events").querySelector("button.on").focus({ preventScroll: true });
};
