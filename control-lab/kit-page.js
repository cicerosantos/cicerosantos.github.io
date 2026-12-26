// The page of the kits' modules (M5 to M8): startKit(config) builds everything below the header in #kit and runs it. It knows no module: fields, units, charts,
// readings, worksheet and texts come in the configuration (m5.js, m6.js), and nothing here asks which one it is.
//   1. simulator: the student's Lua on the virtual kit (kit-worker.js, op "simulate"), charts, a recorded run drawn over the current one, readings
//   2. frequency response, point by point (op "measure"), so it has progress and can be cancelled
//   3. record and delivery: the recorded runs and trials, worksheet, transfer, notes; save, open and check item by item (op "verify"), print
//
// The rule of the prediction: a run or a trial takes the text of the prediction field when it starts, and keeps that copy. Without one it is an exploration,
// which cannot be recorded. A recorded prediction has no field; the conclusion does.
//
// Units: the files and the firmware use rad, m and kg; the page shows degrees, mm and g (UNITS). A value of the file reaches the page only through toPage, and back
// only through toFile. The worksheet is the student's own and keeps the units it is written in.
//
// The rule of the knobs: the page is the source. Before a run the engine loads the code and says each knob's value (declare), the page shows that value, and the
// run takes what the knobs show as it is sent (simulate). If the code comes back having used any other value, the page drops the run and says so.
// A number out of a knob's range goes to the nearest end as it is entered. A text that is no number stays as it was left, with its message, and no run is made with it.
// What the student has in the knobs and no run has used goes away only after a question (the guard of the knobs, below): every path that puts other knobs on the page, or
// makes the controls again, goes through it.
//
// io: a module whose sim exports io(settings) → { inputs, outputs: ["PWM1", ...], refs: ["A0", ...] }, the ports of the stage that the settings choose, has the firmware's contract
// with more channels and outputs (kit-multi-prelude.lua and kit-multi-controller.js, which the page then gives to the worker). It is that export alone that asks for all of this; without
// it nothing here changes:
//   - the declarations take the settings, and the code is read again when the ports change with them. A setting whose text is no value of it counts there as the default.
//     The ports are of the choices alone (type "choice"), so io takes any of them with every other setting at its default. Each change of the ports has a number (portsNow), and an
//     error of the student's code in a declaration or a run asked for with an earlier one is not shown
//   - a step's reading goes by the run's own n and kStep: with no step, and with fewer than STEP_LEAST samples from it on, it says which of the two
//   - the errors have the words of that contract, with the ports of the run they are of
//   - a series with no value in the run is in no chart, reading or list of peaks. probe1 to probe4 are the run's probes, by the names of the reply's probeNames (a list)
//   - the summary, which is flat, has endWhy (a code of config.ends, or null) and endTime (s, or null) for a run that ended before its time, probeNames, and unwritten, the outputs
//     that the code never wrote (texts, the names apart by ", "). The end and the outputs never written are said above the result, in the card of the item, a file's too, and on paper,
//     where a run on screen that is not recorded has them under its name
//   - RUN_READOUTS are the readings of those four, for config.readouts
//
// UNUSED: sim or measure may export { value of a choice: [settings that do nothing with it] } (a stage's). With that value they are out of the form, the card and the paper, whatever their
// text, and the item has the module's default for each, which every stage takes. kit-delivery.js refuses a file with any other value there: the rule has this one source.
// The value of the choice is a text ("bench"): kit-delivery.js refuses the module, as it is loaded, whose UNUSED goes by a number.
// checkSettings: beside its error, in English, it may give key and args, the i18n key of the same words (a number in args is written as the page's). It is for what the page's fields
// cannot say, settings each right by itself and refused together.
//
// A number of a file stays that number while its field is not edited: the field shows it in the page's unit, and a run made again takes the number, not the text.
//
// What is outside the page: startKit returns { slot, shownRun, getLua, revision }, for what a module adds apart from it (m5.js's live bench). slot: an empty box at the
// start of the result. shownRun(): [series, ghost], the run on screen and the one drawn over it (or null), as sim.unpack gives them, in the files' units; null with no run.
// getLua(): { src, knobs: { names, values }, expected: [{ name, value }] }, what a run of the code and knobs on the page would take; it reads and changes nothing, and
// throws an Error with words for the student where a run could not be made of them as they are. revision(): a number that grows when that may have changed.
// A page whose #kit has data-replay has the 3D replay of the run on screen (kit-3d-player.js) in that box. It is loaded apart: without it the page is the same.
//
// The code: textarea#code is the page's copy of the text, read by ui.code.value everywhere. In a browser the labs' editor (assets/lua/code-editor.js, styled by
// code-editor.css) is loaded apart and takes its place in #code-editor, the textarea hidden. What the student writes there is in #code.value at once, with its input
// event, and its change event when the editor loses the focus. Without the editor (not loaded, or a DOM with no ranges) the textarea is what the student writes in.
//
// config: {
//   module ("M5"), sim, measure, delivery (the modules), paths { sim, measure, delivery } (as the import map has them), example (the first id),
//   notes: { example id: i18n key } what the page says beside an example while its code is on the page (optional),
//   titles: { example id: i18n key } a name for the list where the example's own title is too long for a phone (optional),
//   params { list (PARAMS), text (prefix of the names and notes), derived: [{ label, value, unit, note, asIs }], asIs: [names of list] },
//     the table turns rad, rad/s, m, kg and s into °, °/s, mm, g and ms; asIs keeps the unit given, for a speed or a pole that the texts have in rad/s (optional),
//   channels: the i18n key of what A0 and A1 are, for the errors (without io),
//   ports: { A0: i18n key, ..., PWM1: i18n key, ... } what each port is, for the errors (with io; a port left out goes by its name alone),
//   ends: { code: i18n key } why a run ended before its time, as the end of a sentence: "the robot fell" (with io),
//   knobUnits: { unit in the code: the same unit as the page writes it } for one that knob() has no room for, of 8 characters at most (optional),
//   fields: [{ key, label, unit, limit [lo, hi] (file units), type ("int" | "optional" | "choice"), options [[value, label]],
//             short (the name in the cards and on paper, where the form's says what only the form needs; optional) }], switches: [[key, label]],
//   only, optional, in readouts and in a chart's limits: { key of a choice or of a switch: [values, ...] }, the settings it is for. With others a reading is not in the list, and the limits
//     are not drawn. The limits of a chart may be a list, one for each stage: the first one for the settings is drawn. A field has none: UNUSED, above, says it for the page and for the file,
//   signals: { name: { label, unit, held } } of sim.SERIES,  charts: [{ title, height, unit, main, series: [{ name, color, dash, overlay }], limits { label, values } }],
//     the last chart has the time axis, so its series are in every run. In a chart with more than one series to overlay, each one of the recorded run has a colour, a dash and a
//     name of its own on the trace (OVERLAID), and the canvas's label says every signal there is, of both runs, by its name,
//   read: names of the signals in the table of readings, peaks { signal, least (file units), ref (the series it is read against, "ref" without it) } or, with io, a list, the first one
//     with both in the run,
//   readouts: [{ key (of summarize), label, unit | type ("bool" | "int" | "text" | "code"), step (needs a step in the run), codes, only }], headline: keys for the cards,
//   readoutsNote: the i18n key of what the page says over those readings (optional),
//   readNote: the i18n key of what it says over the table of the interval, after the hint that every page has there (optional),
//   labels { run: [...], f2: [...] } suggested in order,
//   f2 { note, fields, switches, freqs (text), amp (unit), range [lo, hi] Hz, phaseTop (degrees), gain (label), columns: [{ key, label, unit }],
//        reasons: { reason: i18n key } where the module's own words are other than kit.reason.<reason> (optional),
//        freqsHint: the i18n key of what is said under the frequencies, for an amplitude with no unit to write or for which 1@2 is no example (optional) },
//   worksheet: [{ title, fields: [{ id, label (with the unit) }] }], every id of the delivery's WORKSHEET once }
import { t, tr, num, LANG } from "/assets/pcl/i18n.js";
import { el, canvasPlot, panel, line, hline, vline, scopeCharts, bucketsOf, valueAt, ticks } from "/assets/notes/widgets/common.js";
import { css, niceStep, trimZeros } from "/assets/pcl/plot.js";
import { Engine } from "/assets/lua/engine.js";
import { explain, kind as typeName } from "/assets/lua/explain.js";
import { download, readText } from "/assets/lua/lab-files.js";
import { parseDeclared, fractionOf, valueAt as knobAt, clamp as knobClamp, roundValue, sameShape } from "/filter-lab/knobs.js";
import { snap } from "./core/measure.js";
import { knobsForHost, reservedKnob, wholeBeyond, unusedSettings, MAX_WHOLE } from "./kit-delivery.js";

const PREPARE_MS = 20000, SIM_MS = 8000, POINT_MS = 30000, VERIFY_RUN_MS = 8000;
const VERIFY_F2_MS = points => 30000 + 5000 * points;   // one message for the whole trial, up to 30 points
const RAD = Math.PI / 180;
const DRAWN = 1e300;                                            // the largest value a chart draws, in the page's unit
const STEP_LEAST = 5;                                           // samples from the step on, that one included, for its readings
// The colour and the dash of the traces of the recorded run, by the place of the series among the ones of its chart to overlay. The legend shows the colour alone
const OVERLAID = [["--margin", [2, 3]], ["--plant", [12, 4]], ["--loop", [12, 3, 2, 3]], ["--running", [5, 2]]];

// ---- units, numbers and signals: no page here (tests/control_lab/run_kit_page.mjs calls them apart) ----

const same = v => v;
const unit = (text, digits, toFile = same, toPage = same) => Object.freeze({ text, digits, toFile, toPage });
export const UNITS = Object.freeze({
  none: unit("", 3), u: unit("", 4), s: unit(" s", 2), hz: unit(" Hz", 3), db: unit(" dB", 2), pct: unit(" %", 1), phase: unit("°", 1), tilt: unit("°", 2),
  deg: unit("°", 2, v => v * RAD, v => v / RAD), degps: unit("°/s", 1, v => v * RAD, v => v / RAD),
  mm: unit(" mm", 2, v => v / 1000, v => v * 1000), mmps: unit(" mm/s", 1, v => v / 1000, v => v * 1000),
  g: unit(" g", 1, v => v / 1000, v => v * 1000), newton: unit(" N", 3),
});
// The value as a field shows it: 15° in rad comes back as "15", and typed again it is the same number of the file. The shortest text of 12 digits or more that
// does so; where the unit's conversion leaves none, 12 digits, and the field keeps the number itself (fieldGroup)
export function pageText(v, name = "none") {
  if (v === null) return "";
  const u = UNITS[name], shown = u.toPage(v);
  for (let digits = 12; digits <= 17; digits++) { const s = Number(shown.toPrecision(digits)); if (u.toFile(s) === v) return String(s); }
  return String(Number(shown.toPrecision(12)));
}
// A phase in the 360° that end at top, (top − 360, top]: one step for any number. The remainder of v comes first, and it is exact: top − v loses top in a large v
export function phaseIn(v, top) {
  if (v <= top && v > top - 360) return v;
  return top - (((top - v % 360) % 360) + 360) % 360;
}
// A typed number: decimal point or comma, U+2212 or hyphen; NaN for anything else, also for nothing
export const parseNumber = text => {
  const s = String(text).trim().replace(/\u2212/g, "-").replace(",", ".");
  return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? Number(s) : NaN;
};
const text = v => num(String(v));
const timeDigits = fs => (fs > 100 ? 3 : 2);                    // of an instant: two are one sample at 100 Hz, and five at 500 Hz
const listed = words => (words.length < 2 ? words.join("") : words.slice(0, -1).join(", ") + t("kit.and") + words.at(-1));
// Whether something with this only (startKit's config) is for these settings
const applies = (only, settings) => Object.entries(only ?? {}).every(([key, values]) => values.includes(settings[key]));
const fix = (v, digits) => (typeof v !== "number" || !Number.isFinite(v) ? "—" : text((+v.toFixed(digits) === 0 ? 0 : v).toFixed(digits)));
const show = (v, name, digits = UNITS[name].digits) => (typeof v !== "number" || !Number.isFinite(v) ? "—" : fix(UNITS[name].toPage(v), digits) + UNITS[name].text);
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);   // the charts' legends are HTML, and a label may come from a file

// Samples from t1 to t2, both included: the values at the ends, mean, least, largest and standard deviation, or null with no finite sample there
export function windowStats(ts, ys, t1, t2) {
  const inside = [];
  for (let k = 0; k < ts.length; k++) if (ts[k] >= t1 - 1e-9 && ts[k] <= t2 + 1e-9 && Number.isFinite(ys[k])) inside.push(ys[k]);
  if (!inside.length) return null;
  const mean = inside.reduce((a, b) => a + b, 0) / inside.length;
  return { first: inside[0], last: inside.at(-1), mean, min: Math.min(...inside), max: Math.max(...inside), std: Math.sqrt(inside.reduce((a, v) => a + (v - mean) ** 2, 0) / inside.length) };
}
// The span of a chart's axis for the lists of values drawn on it: { min, max }. The axis (plot.js valueAxis) walks its divisions by adding the step until it is
// 1e-9 past the top, which does not end for a step far below 1e-9 or below the last digit of the values. A span under 1e-7, or under a billionth of the values
// themselves, is no signal the chart can tell from a constant, and has the axis of one.
export function axisSpan(lists) {
  let min = Infinity, max = -Infinity;
  for (const ys of lists) for (const v of ys) if (Number.isFinite(v)) { if (v < min) min = v; if (v > max) max = v; }
  if (min <= max && !(max - min >= Math.max(1e-7, 1e-9 * Math.max(Math.abs(min), Math.abs(max))))) min = max = min / 2 + max / 2;
  return { min, max };
}
// The maxima of ys from t1 to t2 that rise and fall by at least `least`, each refined by the parabola through three samples (m5-sim.js counts its peaks so)
export function maximaOf(ts, ys, t1, t2, least) {
  const out = [];
  let rising = false, low = Infinity, high = -Infinity, at = 0;
  for (let k = 0; k < ts.length; k++) {
    const v = ys[k];
    if (ts[k] < t1 - 1e-9 || ts[k] > t2 + 1e-9 || !Number.isFinite(v)) continue;
    if (!rising) {
      if (v < low) low = v;
      if (v - low >= least) { rising = true; high = v; at = k; }
    } else if (v > high) { high = v; at = k; }
    else if (high - v >= least) {
      const a = ys[at - 1], c = ys[at + 1], bend = a - 2 * high + c, shift = bend < 0 ? (a - c) / (2 * bend) : 0;
      out.push({ t: ts[at] + shift * (ts[at + 1] - ts[at]), y: high, k: at });
      rising = false; low = v;
    }
  }
  return out;
}
// "0.5, 1@2; 3" → [{ f: 0.5, amp: null }, { f: 1, amp: 2 }, ...] with the numbers as typed, or { bad: "comma" | the token }
export function parseFreqs(source) {
  if (/\d,\d/.test(source)) return { bad: "comma" };   // 0,5 would be read as two frequencies
  const out = [];
  for (const token of source.split(/[\s,;]+/).filter(Boolean)) {
    const [f, amp, more] = token.split("@"), v = parseNumber(f), a = amp === undefined ? null : parseNumber(amp);
    if (more !== undefined || !Number.isFinite(v) || (a !== null && !Number.isFinite(a))) return { bad: token };
    out.push({ f: v, amp: a });
  }
  return out;
}
// The least and the largest value from x1 to x2 of the line through the first n points (xs rising), [min, max], or null where there is no line. It goes by the
// segments, each cut at x1 and x2, so nothing between two points is missed; a value that is not finite is no point, and the line goes over it, as the chart draws it
export function spanOf(xs, ys, n, x1, x2) {
  let min = Infinity, max = -Infinity, from = null;
  const see = v => { if (v < min) min = v; if (v > max) max = v; };
  for (let k = 0; k < n && !(from !== null && xs[from] > x2); k++) {
    if (!Number.isFinite(ys[k])) continue;
    if (xs[k] >= x1 && xs[k] <= x2) see(ys[k]);
    if (from !== null && xs[k] > xs[from]) for (const x of [x1, x2]) if (x > xs[from] && x < xs[k]) see(ys[from] + (ys[k] - ys[from]) * (x - xs[from]) / (xs[k] - xs[from]));
    from = k;
  }
  return min <= max ? [min, max] : null;
}
// Where the name of a recorded run goes, { x, y } of the text's left end and baseline: above or below its own trace, whole between left and right and clear of the
// other lines. own and others give the span of a line between two x, [min, max] or null (spanOf). The first place CLEAR away from every other line, or the farthest
// from them there is, but none that a line goes through: null, and the legend alone has the name. All in pixels.
const CLEAR = 4, ASCENT = 10, DESCENT = 3;
export function labelSpot({ own, others, width, left, right, top, bottom }) {
  if (width > right - left) return null;
  let best = null;
  for (const part of [0.7, 0.8, 0.6, 0.5, 0.9, 0.4, 0.3, 0.2, 0.1]) {
    const x = Math.min(left + part * (right - left), right - width), mine = own(x, x + width);
    if (!mine) continue;
    const lines = others.map(line => line(x, x + width)).filter(Boolean);
    for (const y of [mine[0] - 6, mine[1] + 14]) {
      if (y - ASCENT < top || y + DESCENT > bottom) continue;
      const gap = Math.min(Infinity, ...lines.map(([a, b]) => Math.max(a - (y + DESCENT), y - ASCENT - b)));   // below 0: the line goes through the name
      if (gap >= CLEAR) return { x, y };
      if (gap >= 0 && (!best || gap > best.gap)) best = { x, y, gap };
    }
  }
  return best && { x: best.x, y: best.y };
}
// The readings of the summary that every module with io has (see io, at the top), for its readouts
export const RUN_READOUTS = Object.freeze([
  { key: "endTime", label: "kit.r.endTime", unit: "s" }, { key: "endWhy", label: "kit.r.endWhy", type: "end" },
  { key: "unwritten", label: "kit.r.unwritten", type: "text" }, { key: "probeNames", label: "kit.r.probeNames", type: "text" },
].map(Object.freeze));
const freqsText = (freqs, amp) => freqs.map(q => (typeof q === "number" ? String(q) : `${q.f}@${pageText(q.amp, amp)}`)).join(", ");

// ---- the errors of the student's Lua, in the module's words ("@refa1" and the prelude's codes; Lua's own through the shared explain) ----

const LUA_CODES = new Set(["nofunction", "oldform", "returnvalue", "timeout", "pwmtype", "pwmnan", "pwminf", "pwmload", "readload", "channel", "refcontrol", "reftwice", "refa1",
  "probeload", "probename", "probetwo", "probetype", "probenan", "probeinf"]);
// Lua's comments and texts, long ones included, in code that compiled
const NOT_CODE = /--\[(=*)\[[^]*?\]\1\]|--[^\n]*|\[(=*)\[[^]*?\]\2\]|"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'/g;
// What the student wrote as the channel: the error of analogRead(A3) says only "nil", which is what a name never defined is worth. It is told only when the error's
// line has a call of analogRead or reference, outside texts and comments, with a pin's name (A3, B0), a number or a text as it is, and no other call of anything,
// which may be analogRead by another name, nor one that may go on in the next line. null for the rest, which the line does not settle: a variable, an expression,
// nothing, or two calls
export function channelWritten(src, line) {
  const lines = src.replace(NOT_CODE, s => (s.startsWith("--") ? s.replace(/[^\n]/g, " ") : `"${s.slice(1, -1).replace(/[^\n]/g, "_")}"`)).split("\n"), code = lines[line - 1] ?? "";
  const call = /\b(?:analogRead|reference)\s*\(\s*([A-Za-z]\d+|\d+|"_*")\s*\)/.exec(code);
  // the last name of the line may be called, or be indexed and then called, at the start of the next code there is
  if (/^\s*[({"[.:]/.test(lines.slice(line).join("\n"))) return null;
  // the rest of the line, each text in it as one mark: f(x), f"x", f{x}, a bracket that may go on with the line before, or a for with an iterator
  if (!call || /(?:^|[\w)\]'])\s*[({']|\bin\b/.test((code.slice(0, call.index) + ";" + code.slice(call.index + call[0].length)).replace(/"_*"/g, "'"))) return null;
  const at = call.index + call[0].lastIndexOf(call[1]), written = src.split("\n")[line - 1].slice(at, at + call[1].length);   // the same places, with the text
  return written.length <= 24 && !/^A?[01]$/.test(written) ? written : null;
}
// The codes of kit-multi-prelude.lua and kit-multi-controller.js, and their words: some say another thing there, with the ports of the stage
const MULTI = Object.freeze({
  nofunction: "kit.multi.nofunction", oldform: "kit.multi.oldform", returnvalue: "kit.multi.returnvalue", timeout: "kit.lua.timeout", nul: "kit.multi.nul",
  "args:pwmWrite": "kit.multi.args.pwmWrite", "args:analogRead": "kit.multi.args.analogRead", "args:probe": "kit.multi.args.probe",
  outneeded: "kit.multi.outneeded", outfirst: "kit.multi.outfirst", valueneeded: "kit.multi.valueneeded", output: "kit.multi.output", channel: "kit.multi.channel", portvalue: "kit.multi.portvalue",
  pwmtype: "kit.lua.pwmtype", pwmnan: "kit.lua.pwmnan", pwminf: "kit.lua.pwminf", pwmload: "kit.lua.pwmload", readload: "kit.lua.readload",
  refcontrol: "kit.lua.refcontrol", reftwice: "kit.lua.reftwice", refmany: "kit.multi.refmany", refchannel: "kit.multi.refchannel",
  probeload: "kit.lua.probeload", probename: "kit.lua.probename", probemany: "kit.multi.probemany", probetype: "kit.lua.probetype", probenan: "kit.lua.probenan", probeinf: "kit.lua.probeinf",
});
const PORT = /^(?:A|PWM)\d$/;
// what Lua says by itself of a port called, or given to a function of the library
const PORT_USED = /^(?:attempt to call a port value\b|bad argument #\d+ to '[^']*' \(.*got port\)$)/;
function multiWords(body, { line, src, io, ports }) {
  const m = /^@(args:\w+|\w+)(?::([\s\S]*))?$/.exec(body);
  if (!m) return PORT_USED.test(body) ? t("kit.multi.port") : null;
  const detail = m[2] ?? "", channels = Array.from({ length: io.inputs }, (_, i) => "A" + i), named = names => listed(names.map(name => (ports[name] ? `${name} (${t(ports[name])})` : name)));
  // a port where its value was meant, which this stage lacks: how to use it is no advice
  const code = m[1] === "portvalue" && PORT.test(detail) && ![...channels, ...io.outputs].includes(detail) ? (detail.startsWith("A") ? "channel" : "output") : m[1];
  const key = Object.hasOwn(MULTI, code) ? MULTI[code] : null;
  if (key === null) return null;
  if (code === "outneeded") return t(key, named(io.outputs));
  if (code === "refchannel") return t(key, detail, named(io.refs));
  if (code === "channel" || code === "output") {
    // the error names a port or a number; for anything else it has only the type, and the line may say what was written
    const all = code === "channel" ? channels : io.outputs, said = PORT.test(detail) || Number.isFinite(Number(detail || NaN)) ? detail : code === "channel" ? channelWritten(src, line) : null;
    if (said === null || all.includes(said)) return code === "channel" ? t("kit.multi.nochannel", named(all)) : t("kit.multi.nooutput", named(all));
    return t(key, said, named(all));
  }
  return t(key, code === "pwmtype" || code === "probetype" ? typeName(detail, LANG) : detail);
}
// src: the code that ran. io and ports: for a module with io, the ports of the run's settings and what each one is
export function luaError(raw, { channels, fs, src, io = null, ports = {} }) {
  const special = body => {
    if (io) { const words = multiWords(body, { line: Number(/^\d+\|code:(\d+): /.exec(raw)?.[1]), src, io, ports }); return words === null ? null : { en: words, pt: words }; }
    const m = /^@(\w+)(?::([\s\S]*))?$/.exec(body);
    if (!m || !LUA_CODES.has(m[1])) return null;
    const detail = m[2] ?? "", number = detail !== "" && Number.isFinite(Number(detail)), said = number ? detail : typeName(detail, LANG);
    if (m[1] === "channel" && !number) {
      const what = channelWritten(src, Number(/^\d+\|code:(\d+): /.exec(raw)?.[1])), words = what === null ? t("kit.lua.nochannel", t(channels)) : t("kit.lua.channel", what, t(channels));
      return { en: words, pt: words };
    }
    const words = t("kit.lua." + m[1], m[1] === "probetwo" ? detail : said, t(channels));
    return { en: words, pt: words };
  };
  const r = explain(raw, { lang: LANG, special, labels: { line: n => t("kit.lua.line", n), code: () => t("kit.lua.code"), sample: n => t("kit.lua.sample", n, fix((n - 1) / fs, timeDigits(fs))), lua: () => t("kit.lua.says") } });
  const original = r.original && !r.original.startsWith("@") ? r.original : null;
  return { line: r.line, text: [`${r.where}${r.when ? " " + r.when : ""}: ${r.text}`, original && r.explained ? t("kit.lua.original", original) : original].filter(Boolean).join("\n") };
}

// ---- the page ----

class FieldError extends Error { constructor(input, message) { super(message); this.input = input; } }

export function startKit(cfg) {
  const { sim, measure, delivery } = cfg, FS = sim.FS, LIMITS = delivery.LIMITS, MODULE = cfg.module, TIME = timeDigits(FS);
  const ui = {};                               // the elements, by name
  const items = { run: [], f2: [] };           // the recorded ones, in the file's order
  let current = null, trial = null;            // the last run and the last F2 trial on screen: { ..., prediction, fresh, record }. fresh: no code or setting changed since it was asked for
  let simRev = 0, f2Rev = 0, codeRev = 0;      // changes of the code or a setting of the simulator, of the measurement's, and of the code alone. The knobs' are moves
  let cleanCode = "", dirty = false, busy = null, cancelled = false;
  const moved = { run: false, f2: false };     // a setting or a knob of the part changed since it was loaded or recorded: a file would replace it
  let overlay = null;                          // { record, view } drawn over the current run
  let overlayRev = 0, overlayDue = null, overlaying = false;   // the choices made in its list; the record chosen whose curve is not made yet; whether one is being made
  const touched = new Map();                   // the values the student set, by name: only these go to a declaration, so a new default in the code counts for the others
  let moves = 0;                               // how many times one was moved
  let typings = 0;                             // how many times a knob's field was written in
  let readCode = null;                         // the code whose knobs on the page are those of its declaration, or null while there is none
  let player = null, replayed = [null, null];  // the 3D replay, when it is there, and the run and the overlay it was last given
  const unused = new Set();                    // of those, the names of the ones that no run has used. In a browser a click elsewhere enters a text first
  let editor = null, codeTyped = false;        // the code editor, once loaded; codeTyped: the student wrote in it since its last change event
  let editorError = null;                      // the error of the simulator there is, which the editor shows too

  // ---- the worker ----

  const importMap = (() => { try { return JSON.parse(document.querySelector('script[type="importmap"]').textContent).imports || {}; } catch (e) { return {}; } })();
  const CONTRACT = sim.io ? { controller: "/control-lab/kit-multi-controller.js", prelude: "/control-lab/kit-multi-prelude.lua" } : { controller: "/control-lab/lua-controller.js", prelude: "/control-lab/prelude.lua" };
  let engine = null;
  function stop(e, reply) { e.kill(); e.fail(reply); }       // the calls still waiting get the reply too
  // One message; the reply, or { ok: false } with lua, timeout, cancelled or fatal (loading: before the message was sent). It does not throw.
  async function call(message, ms) {
    try {
      if (!engine || engine.dead) {
        engine = new Engine("/control-lab/kit-worker.js", { deps: { ...CONTRACT, loader: "/control-lab/graph-loader.js" } });
      }
      const e = engine, ready = await e.ready;
      if (!ready.ok) { stop(e, ready); return { ...ready, loading: true }; }
      e.prepared ??= e.send({ op: "prepare", paths: Object.values(cfg.paths), map: importMap }, PREPARE_MS);
      const loaded = await e.prepared;
      if (!loaded.ok) { stop(e, loaded); return { ...loaded, loading: true }; }
      e.warm = true;
      const reply = await e.send({ ...message, map: importMap }, ms);
      if (!reply.ok && reply.lua === undefined && !e.dead) stop(e, { fatal: reply.fatal });   // a graph that failed stays failed in that worker
      return reply;
    } catch (e) { return { ok: false, fatal: String(e?.message || e), loading: true }; }
  }
  const failure = (reply, ms) => (reply.timeout ? t(reply.loading ? "kit.err.loading" : "kit.err.timeout", ms / 1000) : t("kit.err.worker", reply.fatal || ""));

  let notice = null;                           // "wait" in the status of the part that was refused: what was there comes back at the end
  function claim(what) {
    if (busy) {
      if (what === "check") say("", t("kit.busy"));
      else if (what !== busy && !notice) { notice = [what, ui[what + "State"].dataset.state, ui[what + "Status"].textContent, what === "sim" ? knobRefused : null]; setStatus(what, "running", t("kit.busy")); }
      return false;
    }
    busy = what; cancelled = false;
    for (const b of [ui.run, ui.measure, ui.open]) b.setAttribute("aria-disabled", "true");
    ui.cancelF2.hidden = what !== "f2"; ui.cancelCheck.hidden = what !== "check";
    paintBusy();
    return true;
  }
  // The items stay as they are while a file is checked or a run is made: the check counts them, and a run belongs to its item
  const holds = () => busy === "check" || busy === "sim";
  function paintBusy() {
    for (const rec of [...items.run, ...items.f2]) if (holds()) rec.removeButton.setAttribute("aria-disabled", "true"); else rec.removeButton.removeAttribute("aria-disabled");
    if (ui.runRecord) { paintRecord("run"); paintRecord("f2"); }
  }
  function release() {
    const [stopper, starter] = { f2: [ui.cancelF2, ui.measure], check: [ui.cancelCheck, ui.open] }[busy] ?? [], at = document.activeElement;
    busy = null;
    for (const b of [ui.run, ui.measure, ui.open]) b.removeAttribute("aria-disabled");
    // the button that cancels goes away, with the focus on it or, where a click gives none, on nothing: back to the one that started the task
    if (starter && (at === stopper || (cancelled && (!at || at === document.body)))) starter.focus();
    ui.cancelF2.hidden = ui.cancelCheck.hidden = true;
    paintBusy();
    if (notice) {                                // what was there is from before what changed meanwhile, the text of a knob that held a run included
      setStatus(...notice); knobRefused = notice[3] ?? knobRefused; notice = null;
      paintMatch(); paintOrphan();
    }
    if (knobsDue) readKnobs();
  }
  function cancel() { cancelled = true; if (engine && !engine.dead) stop(engine, { cancelled: true }); }

  // ---- pieces of the page ----

  const button = (label, onclick, attrs = {}) => el("button", { type: "button", class: "quiet", text: label, onclick, ...attrs });
  const hint = (id, words) => el("p", { class: "kit-hint", id, text: words });
  const field = (id, label, control, ...more) => el("div", { class: "kit-field" }, el("label", { for: id, text: label }), control, ...more);
  const textInput = (id, attrs = {}) => el("input", { type: "text", id, inputmode: "decimal", spellcheck: "false", autocomplete: "off", ...attrs });
  const area = (id, rows, max, attrs = {}) => el("textarea", { id, rows, maxlength: max, ...attrs });
  const scroll = (label, table) => el("div", { class: "kit-scroll", role: "region", "aria-label": label, tabindex: "0" }, table);
  function table(caption, heads, rows) {
    return scroll(caption, el("table", { class: "kit-table" }, el("caption", { text: caption }),
      el("thead", {}, el("tr", {}, ...heads.map(h => el("th", { scope: "col", text: h })))),
      el("tbody", {}, ...rows.map(([head, ...cells]) => el("tr", {}, el("th", { scope: "row", text: head }), ...cells.map(c => el("td", { text: c })))))));
  }
  const list = pairs => el("dl", { class: "kit-dl" }, ...pairs.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })]));
  const statusBox = name => {
    ui[name + "Status"] = el("span", { text: t("kit.state." + name) });
    ui[name + "State"] = el("div", { class: "status", "data-state": "idle", role: "status", "aria-live": "polite" }, el("span", { class: "dot", "aria-hidden": "true" }), ui[name + "Status"]);
    return ui[name + "State"];
  };
  function setStatus(name, state, words) {
    ui[name + "State"].dataset.state = state;
    ui[name + "Status"].textContent = words;
    if (name === "sim") editor?.setStatus(state, words);        // the full-screen bar's
  }
  const errorBox = name => (ui[name + "Error"] = el("div", { class: "kit-error", id: name + "-error", role: "alert", tabindex: "-1", hidden: true }));
  // A field is described by a message only while the message is that field's
  function describe(input, id, on) {
    const ids = (input.getAttribute("aria-describedby") ?? "").split(" ").filter(s => s && s !== id);
    if (on) ids.push(id);
    if (ids.length) input.setAttribute("aria-describedby", ids.join(" ")); else input.removeAttribute("aria-describedby");
  }
  // error: null, an Error, or { message, line, input, quiet }. The focus goes to the field, or to the message when there is none; quiet leaves it where it is.
  function showError(name, inputs, error) {
    const box = ui[name + "Error"], of = error?.input ?? (error?.line ? ui.code : null);
    for (const input of inputs) { input.removeAttribute("aria-invalid"); describe(input, box.id, input === of); }
    box.hidden = !error;
    box.replaceChildren();
    const inEditor = () => { if (name === "sim") { editorError = error; paintEditor(); } };      // the code is the simulator's
    if (!error) return inEditor();
    box.append(el("p", { text: error.message }));
    if (error.line) box.append(button(t("kit.lua.goto", error.line), () => gotoLine(error.line)));
    if (error.input) error.input.setAttribute("aria-invalid", "true");
    if (!error.quiet) (error.input ?? box).focus();
    inEditor();                                // after the focus: the page stays where that left it
  }
  // The simulator's message, with its status: "it did not finish: see the message" goes away with the message
  function simError(error) { showError("sim", simInputs(), error); paintOrphan(); }
  function paintOrphan() { if (busy !== "sim" && ui.simError.hidden && knobRefused === null && ["error", "timeout"].includes(ui.simState.dataset.state)) paintState(); }
  // An error in the previous code no longer describes the editor. Keep other fields' errors.
  function codeChanged() {
    codeRev++;
    if (!editorError?.lua && editorError?.input !== ui.code) return;
    ui.simError.hidden = true;
    describe(ui.code, ui.simError.id, false);
    ui.code.removeAttribute("aria-invalid");
    editorError = null;
    paintEditor();
  }
  function gotoLine(n) {
    if (editor) {
      const { doc } = editor.view.state, line = doc.line(Math.min(Math.max(n, 1), doc.lines));
      editor.focus();
      editor.view.dispatch({ selection: { anchor: line.from, head: line.to }, scrollIntoView: true });
      return;
    }
    const lines = ui.code.value.split("\n"), at = lines.slice(0, n - 1).reduce((a, l) => a + l.length + 1, 0);
    ui.code.focus();
    ui.code.setSelectionRange(at, at + (lines[n - 1] ?? "").length);
    ui.code.scrollTop = Math.max(0, (n - 4) * 19);   // the line's height in kit.css
  }

  // ---- the code editor (see the top) ----

  // What #code and the simulator's message say, in the editor too
  function paintEditor() {
    if (!editor) return;
    const content = editor.view.contentDOM;
    for (const name of ["aria-describedby", "aria-invalid"]) {
      const value = ui.code.getAttribute(name);
      if (value === null) content.removeAttribute(name); else content.setAttribute(name, value);
    }
    if (!editorError) editor.clearError();
    else if (!editorError.line) editor.setMessage(editorError.message);
    else {
      // markError brings the line into sight by scrolling the page too, which would take it from the message that has the focus: the page goes back
      const left = window.scrollX, top = window.scrollY;
      editor.markError(editorError.line, editorError.message);
      requestAnimationFrame(() => window.scrollTo({ left, top, behavior: "instant" }));
    }
  }
  function putEditor(createCodeEditor) {
    const box = el("div", { class: "kit-editor", id: "code-editor" }), focused = document.activeElement === ui.code, { value, selectionStart, selectionEnd, scrollTop } = ui.code;
    ui.code.after(box);
    const ports = sim.io ? ["A0", "A1", "A2", "A3", "A4", "A5", "PWM1", "PWM2"] : ["A0", "A1"];
    let made;
    try {
      made = createCodeEditor(box, {
        doc: value, label: t("kit.code"), describedBy: "code-hint", phrases: t("editor.phrases"),
        names: ["control", "knob", "Ts", "fs", "f32", "to_q15", "from_q15", "sat16", "asr", "analogRead", "pwmWrite", "reference", "probe", ...ports],
        fullscreen: { enter: t("filter.fullscreen"), exit: t("filter.fullscreen.exit"), run: t("kit.run") },
        onRun: () => simulate(),
        onChange(text, { user }) {
          if (!user) return;                     // showCode: #code has the text already
          codeTyped = true;
          ui.code.value = text;
          ui.code.dispatchEvent(new Event("input", { bubbles: true }));
        },
      });
    } catch (e) { box.remove(); throw e; }
    editor = made;
    made.view.contentDOM.addEventListener("blur", () => {
      if (!codeTyped) return;
      codeTyped = false;
      ui.code.dispatchEvent(new Event("change", { bubbles: true }));
    });
    if (focused) { made.view.dispatch({ selection: { anchor: selectionStart, head: selectionEnd } }); made.focus(); }      // the student was already writing
    made.scrollTop = scrollTop;
    ui.code.hidden = true;
    ui.code.focus = () => { made.focus(); made.view.dom.scrollIntoView({ block: "nearest" }); };
    ui.code.parentNode.querySelector("label").addEventListener("click", () => made.focus());
    ui.codeHint.textContent = t("filter.hint.full");
    made.setStatus(ui.simState.dataset.state, ui.simStatus.textContent);
    paintEditor();
  }
  function mountEditor() {
    if (typeof document.createRange !== "function") return;      // CodeMirror needs a real document
    import("/assets/lua/code-editor.js").then(({ createCodeEditor }) => putEditor(createCodeEditor)).catch(e => console.warn("kit: the code editor", e));
  }
  // A code that the page puts there: another history, as in a textarea
  function showCode(code) {
    ui.code.value = code;
    codeTyped = false;
    if (editor && editor.getValue() !== ui.code.value) editor.setValue(ui.code.value, { keepUndo: false });
  }

  // ---- the fields of a group (the simulator's, the measurement's): built, read into the file's units, written back ----

  function fieldGroup(prefix, fields, switches, { DEFAULT_SETTINGS: defaults, UNUSED }, edited) {
    if ([...fields.map(f => f.only), ...switches.map(s => s[2])].some(Boolean)) throw new Error("kit-page: which settings do nothing in a stage is the module's to say (UNUSED), not the page's (only)");
    const inputs = new Map(), idle = settings => new Set(unusedSettings(UNUSED, settings));
    const onedit = () => { place(); edited(); };
    const boxes = fields.map(f => {
      const id = `${prefix}-${f.key}`;
      const input = f.type === "choice"
        ? el("select", { id, onchange: onedit }, ...f.options.map(([value, label]) => el("option", { value: String(value), text: t(label) })))
        : textInput(id, { oninput: onedit });
      inputs.set(f.key, input);
      return field(id, t(f.label), input);
    });
    const checks = switches.map(([key, label]) => {
      const input = el("input", { type: "checkbox", id: `${prefix}-sw-${key}`, onchange: onedit });
      inputs.set(key, input);
      return el("label", { class: "sw" }, input, el("span", { text: t(label) }));
    });
    const chosen = () => Object.fromEntries(fields.filter(f => f.type === "choice").map(f => [f.key, readOne(f)]));
    // a setting that does nothing with the choices there are is out of the form
    const place = () => { if (UNUSED) { const out = idle(chosen()); fields.forEach((f, i) => { boxes[i].hidden = out.has(f.key); }); switches.forEach(([key], i) => { checks[i].hidden = out.has(key); }); } };
    const held = new Map();                      // for each field: the number written there and its text. While the text is that one, the number is the field's
    const write = s => {
      for (const f of fields) {
        const shown = inputs.get(f.key).value = f.type === "choice" ? String(s[f.key]) : pageText(s[f.key], f.unit);
        held.set(f.key, { shown, value: s[f.key] });
      }
      for (const [key] of switches) inputs.get(key).checked = s[key];
      place();
    };
    const readOne = f => {
      const input = inputs.get(f.key), typed = input.value, own = held.get(f.key);
      if (typed === own.shown) return own.value;
      if (f.type === "choice") return f.options.find(([value]) => String(value) === typed)[0];
      if (f.type === "optional" && typed.trim() === "") return null;
      const u = UNITS[f.unit ?? "none"], v = u.toFile(parseNumber(typed)), [lo, hi] = f.limit;
      if (f.type === "int" && !Number.isInteger(v)) throw new FieldError(input, t("kit.err.int", t(f.label), text(lo), text(hi)));
      if (!(v >= lo && v <= hi)) throw new FieldError(input, hi === Infinity ? t("kit.err.least", t(f.label), text(pageText(lo, f.unit))) : t("kit.err.range", t(f.label), text(pageText(lo, f.unit)), text(pageText(hi, f.unit))));
      return v;
    };
    write(defaults);
    return {
      inputs, write, chosen, el: el("div", { class: "kit-grid" }, ...boxes),
      switches: el("fieldset", { class: "kit-switches" }, el("legend", { text: t("kit.switches") }), ...checks),
      // lenient: a text that is no value of its field gives the default, and no error
      read(check, lenient = false) {
        const out = idle(chosen()), value = f => {
          if (out.has(f.key)) return defaults[f.key];
          try { return readOne(f); } catch (e) { if (lenient) return defaults[f.key]; throw e; }
        };
        const s = Object.fromEntries([...fields.map(f => [f.key, value(f)]), ...switches.map(([key]) => [key, out.has(key) ? defaults[key] : inputs.get(key).checked])]);
        const c = check(s);
        if (!c.ok) throw new Error(c.key ? t(c.key, ...(c.args ?? []).map(v => (typeof v === "number" ? text(v) : v))) : t("kit.err.settings", c.error));
        return c.settings;
      },
      // the settings in words, for a card and for the paper. unused: the key of one that the item did not use, left out, as are the ones that do nothing with the settings at
      words(s, unused, at = s) {
        const out = idle(at).add(unused);
        return [...fields.filter(f => !out.has(f.key)).map(f => [t(f.short ?? f.label), f.type === "choice" ? t(f.options.find(([value]) => value === s[f.key])[1]) : s[f.key] === null ? "—" : text(pageText(s[f.key], f.unit))]),
          ...switches.filter(([key]) => !out.has(key)).map(([key, label]) => [t(label), t(s[key] ? "kit.on" : "kit.off")])];
      },
      // Separate the example's own settings from other changes to the module's defaults, including on a card read from a file.
      changes(s, unused, example) {
        const usual = this.words(defaults, unused, s), preset = example && this.words(example, unused, s);
        const inherited = [], changed = [];
        this.words(s, unused).forEach((pair, i) => {
          if (pair[1] !== usual[i][1]) (pair[1] === preset?.[i][1] ? inherited : changed).push(pair);
        });
        return { inherited, changed };
      },
    };
  }

  // ---- 1. the simulator ----

  // The list of examples says what the code on the page is: the example it is, or was before the student edited it, or, in one more option that is there only then
  // (own, its text), a code that came with a file or a recorded run and is no example's. "Restore example" names the example it puts in the place of such a code
  let shownExample = cfg.example, own = null;
  const exampleName = id => (cfg.titles?.[id] ? t(cfg.titles[id]) : tr(sim.EXAMPLES[id].title));
  const exampleOf = code => Object.keys(sim.EXAMPLES).find(k => sim.EXAMPLES[k].code === code);
  function paintExamples() {
    ui.example.replaceChildren(...(own === null ? [] : [el("option", { value: "", text: own })]), ...Object.keys(sim.EXAMPLES).map(id => el("option", { value: id, text: exampleName(id) })));
    ui.example.value = own === null ? shownExample : "";
    ui.restore.textContent = own === null ? t("kit.restore") : t("kit.restore.named", exampleName(shownExample));
  }
  function showExample(id, from = null) {      // from: what the list calls the code when it is no example's
    own = id === undefined ? from : null;
    shownExample = id ?? shownExample;
    paintExamples();
    const note = cfg.notes?.[id];
    ui.exampleNote.textContent = note ? t(note) : "";
    ui.exampleNote.hidden = !note;
  }
  const codeEdited = () => ui.code.value !== cleanCode;
  // A code from an example, a file or the record, with its own knobs and settings: the three always go in together, so what the page shows is what a run takes.
  // The knobs on the page are the declarations of one code (knobsCode): of another one they go away now, and its own come when the engine has read them.
  function install(code, knobs, settings, from = null) {
    showCode(code); cleanCode = code; codeChanged();
    showExample(exampleOf(code), from);
    touched.clear(); unused.clear();
    for (const [k, v] of Object.entries(knobs)) touched.set(k, v);
    simFields.write(settings);
    moved.run = false;
    for (const row of knobRows) paintKnob(row, true);
    if (code !== knobsCode || knobRows.some(row => row.gone)) { renderKnobs("", code); readCode = null; }
    knobsDue = true;
    simEdited();
  }
  const settingEdited = () => {
    moved.run = true; simEdited();
    if (readDue()) { unread = true; readKnobs(); }         // the message there is, if any, is of the other ports: a declaration that is taken clears it
  };
  function simEdited() {
    simRev++;
    if (current) current.fresh = false;
    if (busy !== "sim") paintState();
    paintMatch();
  }
  // Why the run on screen is not of what the page shows, or null: a knob's text that is no number ("knob"); the code, a setting or the number in a knob's field, entered or
  // only typed, is not the run's ("edited"); a knob moved before the run was sent, which has it, and the prediction is from before ("early"). The notice, the status and the
  // record all go by this
  function staleBy() {
    if (badKnob()) return "knob";
    const shown = shownKnobs();
    return !current.fresh || Object.entries(current.knobs).some(([k, v]) => shown.get(k) !== v) ? "edited" : current.early ? "early" : null;
  }
  function paintState() {
    const by = current && staleBy();
    if (!current) setStatus("sim", "idle", t("kit.state.sim"));
    else if (by) setStatus("sim", "edited", t(by === "early" ? "kit.state.early" : "kit.state.edited"));
    else setStatus("sim", "ready", current.done);
  }
  let knobRefused = null;                      // the name of the knob whose text held the run, while the status says so
  function paintMatch() {
    const by = current && staleBy(), state = ui.simState.dataset.state;
    ui.simResults.classList.toggle("outdated", !!by);
    ui.simStale.textContent = t(by === "knob" ? "kit.stale.knob" : by !== "early" ? "kit.stale" : current.prediction ? "kit.stale.early" : "kit.stale.early.none");
    if (busy !== "sim" && (knobRefused !== null ? !knobRows.some(row => row.k.name === knobRefused && isBad(row)) : current && (state === "ready" || state === "edited"))) { knobRefused = null; paintState(); }
    paintRecord("run");
  }

  // ---- the guard of the knobs ----
  // What the student has there and a run has not: a text that the page did not write (pendingTexts), being written or no number, and a value set in a knob (unused).
  //   other knobs on the page (an example, a file, a recorded run): mayReplace asks, once; the page showing a run by itself does not when knobsHeld
  //   the controls made again (renderKnobs, after any declaration): each text goes to the knob of its name. One no longer declared keeps its control while its text is no
  //     number, and otherwise its value is kept for when it is declared again
  //   a run (simulate): it takes the numbers (takeTyped), and is refused while there is a text that is none (refuseBad), before the declaration and again before it is sent
  //   the slider: moving it is the student's own act, and its value takes the place of the text in the field, a number or not, with no question
  let knobRows = [], knobsCode = null;
  const isBad = row => !Number.isFinite(parseNumber(row.input.value)), badKnob = () => knobRows.find(isBad);
  // the second: the declaration changed under a text of the student's, who then wrote again the number that the page had there
  const pendingTexts = () => knobRows.filter(row => row.input.value !== row.shown || parseNumber(row.shown) !== knobValue(row.k)
    || (row.editing && knobsCode !== ui.code.value));     // the same number typed again while F2 holds the new declaration
  const knobsHeld = () => unused.size > 0 || pendingTexts().length > 0;
  // words: what else would be lost, each one a question; by: whose knobs come, or null when the page's stay or the words speak of them already
  function mayReplace(words, by) {
    const lost = [...words, ...(by !== null && knobsHeld() ? [t("kit.replace.knobs", by)] : [])];
    return !lost.length || window.confirm(lost.join("\n"));
  }
  function refuseBad(quiet) {
    const bad = knobRows.filter(isBad);
    if (!bad.length) return false;
    for (const row of bad) checkKnob(row, true);
    setStatus("sim", "error", t("kit.state.knob", bad[0].name));
    knobRefused = bad[0].k.name;
    if (!quiet) { bad[0].input.focus(); inView(bad[0]); }
    return true;
  }
  // A knob's message is its own, beside its field: there from when the text was left, or a run was asked for with it (tell), until the text is a number
  function checkKnob(row, tell = false) {
    const on = isBad(row) && (tell || !row.error.hidden), words = !on ? "" : t("kit.err.range", row.name, text(row.k.min), text(row.k.max)) + (row.gone ? " " + t("kit.err.knobgone") : "");
    row.error.hidden = !on;
    if (row.error.textContent !== words) row.error.textContent = words;
    if (on) row.input.setAttribute("aria-invalid", "true"); else row.input.removeAttribute("aria-invalid");
    describe(row.input, row.error.id, on);
  }
  const inView = row => row.el.scrollIntoView({ block: "nearest" });      // a browser brings the field alone, and the message is under it

  const knobValue = k => (touched.has(k.name) ? knobClamp(k, touched.get(k.name)) : k.initial);
  // The value is kept by the knob's name, the initial one too: the knob may go away, and come back declared with another. Only a run that used it lets it go (simulate)
  function setKnob(row, v) {
    const { k } = row;
    // the value it has already, and that the page showed: the declaration may have changed under a text that is no number, and its new value was never in the field
    if (v === knobValue(k) && v === parseNumber(row.shown) && ui.code.value === knobsCode) return;
    unused.add(k.name); touched.set(k.name, v);
    moves++; moved.run = true;
  }
  function knobRow(k, i) {                     // shown: the last text there that the page wrote, or took
    const id = "knob-" + i, name = k.unit ? `${k.name} (${cfg.knobUnits?.[k.unit] ?? k.unit})` : k.name, row = { k, name, shown: "", gone: false };
    const there = act => () => {                 // and not a control that was made again since
      if (!knobRows.includes(row)) return;
      const before = moves;
      act();
      if (moves !== before && busy !== "sim") paintState();      // over an error too
      paintMatch();
    };
    row.range = el("input", { type: "range", min: "0", max: "1000", step: "1", "aria-label": name, oninput: there(() => {
      const at = row.range.value;
      setKnob(row, roundValue(row.k, knobAt(row.k, Number(at) / 1000)));
      paintKnob(row, true);
      row.range.value = at;                    // where the student has it: the place of the rounded value may be the one before, and an arrow key would not leave it
    }) });
    const enter = () => { setKnob(row, knobClamp(row.k, parseNumber(row.input.value))); paintKnob(row, true); };
    row.input = textInput(id, { oninput: there(() => { row.editing = true; typings++; checkKnob(row); }), onfocus: () => { if (!row.error.hidden) inView(row); },
      onblur: there(() => {
        // Retyping the original text has no change event. Keep that choice when the new declaration is still due.
        if (row.editing && knobsCode !== ui.code.value && !isBad(row)) enter();
        row.editing = false; checkKnob(row, true);
      }),
      onchange: there(() => { if (isBad(row)) checkKnob(row, true); else enter(); }) });
    row.error = el("p", { class: "kit-knob-error", id: id + "-error", role: "alert", hidden: true });
    row.el = el("div", { class: "kit-knob" }, el("div", { class: "kit-knob-top" }, el("label", { for: id, text: name }), row.input), row.error, row.range);
    return row;
  }
  // declared: the engine's text; code: the one that declared them; sent: the values it was given. What it made of each one (in its range, whole for a whole knob) is
  // the knob's value now, unless the student moved it since
  function renderKnobs(declared, code, sent = new Map()) {
    const next = parseDeclared(declared), at = document.activeElement, held = knobRows.find(r => at === r.input || at === r.range), texts = pendingTexts(), gone = [];
    for (const row of texts) if (!next.some(k => k.name === row.k.name)) {
      if (isBad(row)) gone.push(row.k); else setKnob(row, knobClamp(row.k, parseNumber(row.input.value)));
    }
    knobsCode = code;
    for (const k of next) if (touched.has(k.name)) {
      const v = touched.get(k.name) === sent.get(k.name) ? k.value : touched.get(k.name);
      if (v === k.initial && !unused.has(k.name)) touched.delete(k.name); else touched.set(k.name, v);
    }
    const all = [...next, ...gone], keep = sameShape(knobRows.map(r => r.k), all);
    if (!keep) {
      knobRows = all.map(knobRow);
      ui.knobs.replaceChildren(...knobRows.map(r => r.el));
      for (const row of knobRows) {
        paintKnob(row, true);
        const old = texts.find(r => r.k.name === row.k.name);
        if (old) { row.input.value = old.input.value; row.shown = old.shown; row.editing = old.editing; checkKnob(row, !old.error.hidden); }
      }
    }
    ui.knobsBox.hidden = !all.length;
    knobRows.forEach((row, i) => { row.k = all[i]; row.gone = i >= next.length; paintKnob(row, false, texts.some(r => r.k.name === row.k.name)); checkKnob(row, row.gone); });
    if (held && !keep) {                         // the knob with the focus was made again, or is no longer declared
      const row = knobRows.find(r => r.k.name === held.k.name) ?? knobRows[0];
      (!row ? ui.code : at === held.range ? row.range : row.input).focus();
    }
  }
  // a text the student is still writing (theirs) stays, unless always, and so does one that says the value in another way (0,5)
  function paintKnob(row, always = false, theirs = false) {
    const v = knobValue(row.k);
    if (always || (!theirs && row.input.value === row.shown && parseNumber(row.shown) !== v)) { row.editing = false; row.input.value = row.shown = String(v); checkKnob(row); }
    row.range.value = String(Math.round(fractionOf(row.k, v) * 1000));
    row.range.setAttribute("aria-valuetext", text(v));
  }
  // A value typed and not entered yet is on the page too, so a run takes it; a text that is no number stays (refuseBad)
  function takeTyped() {
    for (const row of pendingTexts()) if (!isBad(row)) {
      const typed = parseNumber(row.input.value), v = knobClamp(row.k, typed);
      setKnob(row, v);
      row.editing = false;
      row.shown = row.input.value;
      paintKnob(row, v !== typed); checkKnob(row);
    }
  }
  const shownKnobs = () => new Map(knobRows.map(r => [r.k.name, parseNumber(r.input.value)]));      // read from the controls themselves
  // The knobs of the code, from its loading alone: a run could fail for its settings, and the values kept for the code (a file's) would go unseen into the next
  // one. A code that does not load has a message here, and simulate() asks again before each run.
  let knobsDue = false;                         // asked for while the engine was busy: release() reads them
  let unread = false;                           // the message of the simulator is that the knobs could not be read
  const hostKnobs = knobs => knobsForHost(Object.fromEntries(knobs));
  // The ports of the settings on the page, by a number that is another one after each change of them (0 for ever in a module with no io), and the number there was when the code
  // was last read: the same code may be an error with other ports. They are of the choices alone, so settings that the module refuses together do not hide a change of the stage.
  // Such settings (one may be half written) are told of when something is asked for; a code not read for them (refusedRead) is read when they are right
  let portsRev = 0, portsRead = 0, portsLast = null, refusedRead = false;
  function portsNow() {
    if (!sim.io) return 0;
    const ports = JSON.stringify(sim.io({ ...sim.DEFAULT_SETTINGS, ...simFields.chosen() }));
    if (ports !== portsLast) { portsLast = ports; portsRev++; }
    return portsRev;
  }
  const settingsHere = () => simFields.read(sim.checkSettings, true), settingsRight = () => { try { settingsHere(); return true; } catch (e) { return false; } };
  const portsMoved = () => portsNow() !== portsRead, readDue = () => portsMoved() || (refusedRead && settingsRight());
  // A declaration that the page does not take (a whole knob beyond MAX_WHOLE) is a reply that is not ok, with the knob's name in whole: nothing is run with it
  async function declare(src, knobs, settings) {
    const reply = await call({ op: "declare", sim: cfg.paths.sim, src, knobs: hostKnobs(knobs), ...(sim.io && { settings }) }, SIM_MS), whole = reply.ok ? wholeBeyond(reply.knobs) : null;
    return whole === null ? reply : { ok: false, whole };
  }
  // A run, which another knob's new value may have taken to such a declaration: the worker refuses it before control is called, and the reply is the same
  async function runOf(src, settings, knobs) {
    const reply = await call({ op: "simulate", sim: cfg.paths.sim, rules: "/control-lab/kit-delivery.js", src, settings, knobs }, SIM_MS);
    return reply.whole === undefined ? reply : { ok: false, whole: reply.whole };
  }
  async function readKnobs() {
    knobsDue = !!busy;
    if (!busy) await declaredKnobs();
  }
  async function declaredKnobs() {
    const rev = codeRev, src = ui.code.value, sent = new Map(touched), ports = portsRead = portsNow();
    let settings = null, reply = null;
    refusedRead = false;
    if (sim.io) try { settings = settingsHere(); } catch (e) { reply = { ok: false, refused: e.message }; refusedRead = true; }
    reply ??= await declare(src, sent, settings);
    if (rev !== codeRev || ports !== portsNow() || reply.cancelled) return reply;      // of another code or of other ports: the change asked for its own reading
    if (reply.ok) knobsRead(reply, src, sent);
    else {
      const why = errorOf(reply, src, settings);
      knobsDue = false;
      simError({ ...why, message: (reply.whole === undefined && reply.refused === undefined ? t("kit.err.knobs") + "\n" : "") + why.message, quiet: true });
      unread = true;
    }
    return reply;
  }
  function knobsRead(reply, src, sent) {        // of the code on the page
    knobsDue = portsMoved();                       // the ports changed while a run was asked for: the code is read with them after it
    renderKnobs(reply.knobs, src, sent);
    readCode = src;
    if (unread) simError(null);
    unread = false;
    paintMatch();
  }
  const luaWords = (lua, src, settings) => luaError(lua, { channels: cfg.channels, fs: FS, src, io: sim.io?.(settings) ?? null, ports: cfg.ports });
  function errorOf(reply, src, settings) {      // Lua errors can lack a line, for example when control is missing
    if (reply.refused !== undefined) return { message: reply.refused };
    if (reply.whole !== undefined) return { message: t("kit.err.knobwhole", reply.whole, text(MAX_WHOLE)) };
    if (reply.lua === undefined) return { message: failure(reply, SIM_MS) };
    const lua = luaWords(reply.lua, src, settings);
    return { message: lua.text, line: lua.line, lua: true };
  }

  function loadExample(id) {
    const ex = sim.EXAMPLES[id];
    install(ex.code, {}, ex.settings);
    simError(null);
    return readKnobs();
  }
  function chooseExample(id) {
    const ex = sim.EXAMPLES[id], name = exampleName(id), run = current?.record;
    const questions = [];
    if (codeEdited() || own !== null) questions.push(t("kit.example.replace", name));
    else if (run && (current.fresh || moved.run) && !knobsHeld()) {
      // Restoring an unchanged example should leave its run current.
      if (current.fresh && current.code === ex.code && knobRows.every(({ k }) => current.knobs[k.name] === k.initial)
          && Object.entries(current.settings).every(([k, v]) => v === ex.settings[k])) return showExample(id);
      questions.push(t("kit.example.recorded", name, run.label));
    }
    if (!mayReplace(questions, `“${name}”`)) { paintExamples(); return; }
    return loadExample(id);
  }
  const simInputs = () => [ui.code, ...simFields.inputs.values()];

  // record: a recorded run to make again on screen, which install() has just put there, with the file's settings as they are; quiet: an error does not take the focus.
  // A knob moved before the run is sent is in it (the result is out of date all the same: its prediction is from before; early: nothing else changed). The code changed, a recorded run whose
  // knob was moved, or a value in the run that was not on the page as it was sent (a knob that another one brings): the run is dropped. quiet is also the page showing a
  // run by itself: a text being written in a knob is newer than that, half a number too, and it is left as it is, with no run. So it is in a recorded run the student asked
  // to see, and there the page says that the run was dropped. What goes wrong takes the focus only while it is where it was when the run was asked for: the student may be
  // writing somewhere else by then
  async function simulate(record = null, quiet = false) {
    if (!claim("sim")) return false;
    knobRefused = null;
    const at = document.activeElement, away = () => document.activeElement !== at;
    try {
      let job;
      try {
        if (ui.code.value.length > LIMITS.code) throw new FieldError(ui.code, t("kit.err.code", LIMITS.code));
        job = record ? { code: record.code, settings: record.settings, prediction: record.prediction }
          : { code: ui.code.value, settings: simFields.read(sim.checkSettings), prediction: ui.prediction.value.trim() ? ui.prediction.value : "" };
        takeTyped();
        if (!unread || !badKnob()) showError("sim", simInputs(), null);      // that the code does not load is still so when a knob holds the run
        if (refuseBad(false)) return false;
        unread = false;
      } catch (e) {
        unread = false;
        showError("sim", simInputs(), e);
        setStatus("sim", "error", t("kit.state.error"));
        return false;
      }
      const rev = simRev, code = codeRev, movesBefore = moves, t0 = performance.now(), sent = new Map(touched);
      const drop = key => { unread = false; simError({ message: t(key), quiet: true }); setStatus("sim", "error", t("kit.state.error")); return false; };
      let shown = null, early = false;
      portsRead = portsNow(); refusedRead = false;
      setStatus("sim", engine?.warm && !engine.dead ? "running" : "loading", t(engine?.warm && !engine.dead ? "kit.state.running" : "kit.state.loading"));
      let reply = await declare(job.code, sent, job.settings);               // the knobs first, on the page before the run takes them
      if (reply.ok) {
        if (code !== codeRev) return drop("kit.drop.code");
        knobsRead(reply, job.code, sent);
        if (record && pendingTexts().length) {
          if (!quiet) return drop("kit.drop.knobs");
          paintState(); return false;
        }
        takeTyped();
        if (refuseBad(away())) return false;
        if (record && movesBefore !== moves) return drop("kit.drop.knobs");
        shown = shownKnobs();
        early = moves > movesBefore;
        reply = await runOf(job.code, job.settings, hostKnobs(shown));
      }
      if (!reply.ok) {
        // an error of the code with other ports than the page's: it may be none with these, and the code is read again with them after this
        if (reply.lua !== undefined && portsMoved()) { knobsDue = true; return drop("kit.drop.stage"); }
        const why = errorOf(reply, job.code, job.settings), old = ui.code.value !== job.code;
        if (!old) knobsDue = portsMoved();                     // told here, but for ports that changed meanwhile
        unread = false;                                        // the message is of the run, and a reading of the code does not take it away
        simError({ ...why, message: (old ? t("kit.lua.old") + "\n" : "") + why.message, line: old ? null : why.line, quiet: old || quiet || away() });
        setStatus("sim", reply.timeout ? "timeout" : "error", t("kit.state.error"));
        return false;
      }
      const used = parseDeclared(reply.knobs), reserved = used.find(k => reservedKnob(k.name));
      if (reserved) {                                          // the file would not take it: said now, not when everything is saved
        unread = false;
        simError({ message: t("kit.err.knobname", reserved.name), quiet: ui.code.value !== job.code || away() });
        setStatus("sim", "error", t("kit.state.error"));
        return false;
      }
      if (!used.every(k => shown.get(k.name) === k.value)) { knobsDue = true; return drop("kit.drop.knobs"); }      // release() reads the knobs there are now
      current = { ...job, knobs: Object.fromEntries(used.map(k => [k.name, k.value])), reply, summary: sim.summarize({ ...reply, packed: reply.samples }), counts: { n: reply.n, kStep: reply.kStep }, view: viewOf(reply), fresh: rev === simRev, early, record };
      if (record) record.view = current.view;
      current.done = t(notices(current.summary).length ? "kit.state.notice" : "kit.state.ready", fix((performance.now() - t0) / 1000, 2));
      for (const k of used) if (touched.get(k.name) === k.value) {      // not one set again meanwhile, nor one this code did not declare
        unused.delete(k.name);
        if (k.value === k.initial && ui.code.value === job.code) touched.delete(k.name);      // used at its initial value, it is as if it was not moved
      }
      renderRun();
      paintState();
      return true;
    } finally { release(); }
  }

  // ---- for what is outside the page (see the top) ----

  // The values are the numbers in the knobs' fields, each in its knob's range, as takeTyped would enter them
  function getLua() {
    const src = ui.code.value, bad = badKnob();
    if (src.length > LIMITS.code) throw new Error(t("kit.err.code", LIMITS.code));
    if (bad) throw new Error(t("kit.err.range", bad.name, text(bad.k.min), text(bad.k.max)));
    if (readCode !== src || knobsDue) throw new Error(LANG === "pt"
      ? "Os knobs do código da aula ainda não foram lidos. Saia do campo do código ou rode o simulador da aula, corrija o erro que ele mostrar e tente de novo."
      : "The knobs of the lesson's code have not been read yet. Leave the code field or run the lesson's simulator, fix any error it shows and try again.");
    const expected = knobRows.map(row => ({ name: row.k.name, value: knobClamp(row.k, parseNumber(row.input.value)) }));
    const reserved = expected.find(k => reservedKnob(k.name));
    if (reserved) throw new Error(t("kit.err.knobname", reserved.name));
    return { src, knobs: hostKnobs(expected.map(k => [k.name, k.value])), expected };
  }
  const revision = () => codeRev + moves + typings;

  const shownRun = () => (current ? [current.view.raw, overlay?.view.raw ?? null] : null);
  // The replay is told only of another run or overlay: a redraw for any other reason leaves it where the student has it
  function replay() {
    if (!player) return;
    const [series, ghost] = shownRun() ?? [null, null];
    if (series === replayed[0] && ghost === replayed[1]) return;
    replayed = [series, ghost];
    try { player.setRun(series, ghost); } catch (e) { console.warn("kit: the 3D replay", e); }
  }
  function mountReplay(root) {
    import("./kit-3d-player.js")
      .then(({ mountPlayer }) => { player = mountPlayer(root, { pt: LANG === "pt", module: MODULE }); replay(); })
      .catch(e => console.warn("kit: the 3D replay", e));
  }

  // The record in the page's units, by the signal's name
  function viewOf(reply) {
    const raw = sim.unpack(reply.samples, reply.n);
    const data = Object.fromEntries(Object.entries(cfg.signals).map(([name, s]) => [name, Array.from(raw[name], UNITS[s.unit].toPage)]));
    // what the charts take: the span of two values beyond DRAWN may be no number, and then neither is any place on the canvas. The table has them all the same
    const drawn = Object.fromEntries(Object.entries(data).map(([name, ys]) => [name, ys.map(v => (Math.abs(v) <= DRAWN ? v : NaN))]));
    const beyond = new Set(Object.keys(data).filter(name => data[name].some(v => Math.abs(v) > DRAWN)));
    // instants by a division, which gives the number nearest to them: 57 samples are 1.14 s, and 57·0.02 is 1.1400000000000001
    return { raw, t: Array.from(raw.t), data, drawn, beyond, n: reply.n, end: reply.n / FS, last: (reply.n - 1) / FS, step: reply.kStep !== null && reply.kStep < reply.n ? reply.kStep / FS : null, probeName: reply.probeName, probeNames: reply.probeNames ?? [], seen: new Set(Object.keys(data).filter(name => data[name].some(Number.isFinite))) };
  }
  // A signal with no value in the run is in no chart, reading or list of peaks: the probe of any module and, with io, every signal, which may be another stage's
  const absent = (name, view) => (!!sim.io || name === "probe") && !view.seen.has(name);
  const probeOf = (name, view) => { const said = name === "probe" ? view?.probeName : /^probe[1-9]$/.test(name) ? view?.probeNames[Number(name.slice(5)) - 1] : ""; return said ? ` ${said}` : ""; };
  const signalLabel = (name, view) => t(cfg.signals[name].label) + probeOf(name, view);
  const traceLabel = (name, view) => signalLabel(name, view) + (view.beyond.has(name) ? ` (${t("kit.chart.beyond", text(DRAWN))})` : "");

  const axis = { min: 0, max: 1, step: 0.1, trigger: null, label: v => text(trimZeros(v.toFixed(3))) + " s", cursor: v => text(v.toFixed(3)) + " s" };
  let charts = null, specs = [], chartBoxes = [], chartNames = [], instants = [], pointed = null;      // pointed: the chart with the pointer, by its place
  // a chart of one probe, of the four there may be, has its name in the title: the other charts of probes have the same title
  const titleOf = (chart, view) => t(chart.title) + (chart.series.length === 1 && chart.series[0].name !== "probe" ? probeOf(chart.series[0].name, view) : "");
  const limitsOf = chart => [chart.limits ?? []].flat().find(l => applies(l.only, current?.settings ?? {})) ?? null;
  const severalOver = chart => chart.series.filter(s => s.overlay).length > 1;
  function buildCharts() {
    instants = cfg.charts.map(() => el("span", { class: "kit-chart-at" }));
    chartNames = cfg.charts.map(c => el("span", { text: t(c.title) }));
    specs = cfg.charts.map((c, i) => ({
      height: c.height, aria: t(c.title), unit: UNITS[c.unit].text.trim(), mode: "detail", series: [],
      extra(g, y, plot) {
        instants[i].textContent = "";            // written again under a pointer, by the traces' at (drawCharts)
        const x = v => plot.left + (v - axis.min) / (axis.max - axis.min) * (plot.right - plot.left);
        g.lineWidth = 1;
        g.strokeStyle = css("--bad"); g.setLineDash([2, 4]);
        for (const v of limitsOf(c)?.values ?? []) { const py = y(UNITS[c.unit].toPage(v)); g.beginPath(); g.moveTo(plot.left, py); g.lineTo(plot.right, py); g.stroke(); }
        g.strokeStyle = css("--cursor"); g.setLineDash([1, 3]);
        for (const v of readWindow()) { g.beginPath(); g.moveTo(x(v), plot.top); g.lineTo(x(v), plot.bottom); g.stroke(); }
        g.setLineDash([]);
        // the recorded run's name on its own trace: the legend's colour is not the only way to tell the two apart
        const theirs = overlay ? c.series.filter(s => s.overlay && !absent(s.name, overlay.view)) : [], names = [];      // names: the places taken, as the spans of a line
        for (const over of theirs) {
          // one pixel more on each side: the traces are drawn by whole columns
          const time = px => axis.min + (px - plot.left) / (plot.right - plot.left) * (axis.max - axis.min);
          const drawn = (view, name) => (x1, x2) => { const span = spanOf(view.t, view.drawn[name], view.n, time(x1 - 1), time(x2 + 1)); return span && [y(span[1]), y(span[0])]; };
          const others = [...c.series.map(s => drawn(current.view, s.name)), ...theirs.filter(s => s !== over).map(s => drawn(overlay.view, s.name)), ...(limitsOf(c)?.values ?? []).map(v => () => { const py = y(UNITS[c.unit].toPage(v)); return [py, py]; }), ...names];
          // where the chart has more than one to overlay, the signal's name goes with the run's: a probe's is the code's own
          const words = overlay.record.label + (severalOver(c) ? ": " + (probeOf(over.name, overlay.view).trim() || signalLabel(over.name, overlay.view)) : ""), width = g.measureText(words).width;
          const spot = labelSpot({ own: drawn(overlay.view, over.name), others, width, left: plot.left, right: Math.min(plot.right, x(overlay.view.end)), top: plot.top, bottom: plot.bottom });
          if (spot) { g.fillStyle = css("--text"); g.fillText(words, spot.x, spot.y); names.push((x1, x2) => (x1 < spot.x + width && x2 > spot.x ? [spot.y - ASCENT, spot.y + DESCENT] : null)); }
        }
      },
    }));
    charts = scopeCharts(ui.charts, { x: axis, lang: LANG, charts: specs });
    // each one with its name above it, and beside it, over the readings, the instant of the pointer when it is in that chart: scopeCharts writes the instant only under the
    // last chart, which may be off the screen. It is the very number that scopeCharts asks the traces for (drawCharts), and not one worked out again here. The canvas's own
    // label begins with the name, so a reader that speaks has it once
    const plots = [...ui.charts.children];
    chartBoxes = plots.map((plot, i) => {
      const canvas = [...plot.children].find(n => n.getContext);
      canvas.addEventListener("pointermove", () => { pointed = i; });
      canvas.addEventListener("pointerleave", () => { pointed = null; });
      const scale = [...plot.children].find(n => n.classList.contains("w-ymode"));
      const title = el("p", { class: "kit-chart-title", "aria-hidden": "true" }, chartNames[i], instants[i]);
      return el("div", { class: "kit-chart" }, el("div", { class: "kit-chart-head" }, scale, title), plot);
    });
    ui.charts.replaceChildren(...chartBoxes);
    // plot.js writes the axis's unit after a space, for every page; a degree sign takes none, so these canvases write it without
    for (const plot of plots) for (const canvas of plot.children) if (canvas.getContext) {
      const g = canvas.getContext("2d"), write = g.fillText.bind(g);
      g.fillText = (words, ...at) => write(String(words).replace(/ °$/, "°"), ...at);
    }
  }
  function drawCharts() {
    const view = current?.view;
    if (!view) return;
    axis.max = 1.03 * Math.max(view.end, overlay?.view.end ?? 0);
    axis.step = niceStep(axis.max, window.matchMedia("(max-width: 640px)").matches ? 4 : 8);
    axis.trigger = view.step;
    const series = (c, s, v, label, dash) => ({
      label: escapeHtml(label), color: s.color, style: dash ? { dash } : { width: 1.8 },
      data: (x0, x1, width) => ({ ...bucketsOf(v.t, v.drawn[s.name], v.n, x0, x1, width), ...c.span }),   // the axis shows the whole of each run, so its span is of them all
      at: x => {                                // x: the pointer's instant, asked for while a chart is drawn
        if (c.place === pointed) instants[pointed].textContent = "t = " + axis.cursor(x);
        return valueAt(v.t, v.drawn[s.name], x, v.n, !!cfg.signals[s.name].held);
      },
      read: y => fix(y, UNITS[c.unit].digits) + UNITS[c.unit].text,
    });
    cfg.charts.forEach((chart, i) => {
      const mine = chart.series.filter(s => !absent(s.name, view)), theirs = overlay ? chart.series.filter(s => s.overlay && !absent(s.name, overlay.view)) : [], limits = limitsOf(chart);
      const c = { ...chart, place: i, span: axisSpan([...mine.map(s => view.drawn[s.name]), ...theirs.map(s => overlay.view.drawn[s.name])]) };
      specs[i].series = [
        ...mine.map(s => series(c, s, view, traceLabel(s.name, view), s.dash)),
        ...theirs.map(s => { const [color, dash] = OVERLAID[chart.series.filter(q => q.overlay).indexOf(s) % OVERLAID.length]; return series(c, { ...s, color }, overlay.view, `${overlay.record.label}: ${traceLabel(s.name, overlay.view)}`, dash); }),
        ...(limits ? [{ label: escapeHtml(t(limits.label)), color: "--bad", style: { dash: [2, 4] }, data: () => ({ buckets: [], min: Infinity, max: -Infinity }), at: () => NaN, read: () => "" }] : []),
      ];
      chartBoxes[i].hidden = !mine.length && !theirs.length;
      const main = mine.some(s => s.name === c.main) ? c.main : mine[0]?.name, title = titleOf(c, mine.length ? view : overlay?.view), u = UNITS[c.unit];
      const told = (v, name, words) => { const s = windowStats(v.t, v.data[name], 0, v.end); return s ? t("kit.chart.aria", words, ...[s.first, s.last, s.min, s.max].map(y => fix(y, u.digits) + u.text)) : words; };
      // what only the recorded run has is nowhere else in words: its signal, by the run's name, after what is there of this run. In a chart with several to overlay one signal's
      // numbers after the title would not say whose they are: there each one is by its name, of this run and of the recorded one
      const each = severalOver(c), only = theirs.filter(s => each || !mine.some(m => m.name === s.name)).map(s => told(overlay.view, s.name, `${overlay.record.label}: ${traceLabel(s.name, overlay.view)}`));
      chartNames[i].textContent = title;
      charts.label(i, [...(each ? [title + ".", ...mine.map(s => told(view, s.name, traceLabel(s.name, view)))] : [main ? told(view, main, title) : only.length ? title + "." : title]), ...only].join(" "));
    });
    charts.render();
    replay();
  }

  // Why a run has no readings of a step, or null: there is no step in it, or it stopped (or was asked to) too soon after it. counts: the run's own { n, kStep }, of a module with io;
  // the others have no end but the duration, and one text for both
  function stepless(settings, counts) {
    if (!sim.io) return settings.stepTime !== null && Math.round(settings.stepTime * FS) < Math.round(settings.duration * FS) - 4 ? null : "kit.r.nostep";
    const { n, kStep } = counts;
    return kStep === null || kStep >= n ? "kit.r.nostep" : n - kStep < STEP_LEAST ? "kit.r.fewsamples" : null;
  }
  // the summary's readings, by name; a step's own only when the run has them
  function readouts({ summary, settings, counts }) {
    const why = stepless(settings, counts);
    return cfg.readouts.filter(r => applies(r.only, settings)).map(r => [r.key, t(r.label), r.step && why ? t(why) : readout(r, summary[r.key])]);
  }
  const itemReadouts = rec => readouts({ summary: rec.shown, settings: rec.settings, counts: rec.counts });      // of a card and on paper, by the run made here
  const readout = (r, v) => (v === null || v === undefined || v === "" ? "—" : r.type === "bool" ? t(v ? "kit.yes" : "kit.no") : r.type === "code" ? t(r.codes + v) : r.type === "end" ? endWords(v) : r.type === "int" || r.type === "text" ? text(v) : show(v, r.unit, r.unit === "s" ? TIME : undefined));
  // What the student has to know of a run before reading it, from its summary: that it ended before its time, and the outputs that the code never wrote
  const endWords = code => (Object.hasOwn(cfg.ends ?? {}, code) ? t(cfg.ends[code]) : String(code));
  function notices({ endWhy, endTime, unwritten }) {
    if (!sim.io) return [];
    const names = unwritten ? unwritten.split(", ").map(name => (cfg.ports?.[name] ? `${name} (${t(cfg.ports[name])})` : name)) : [];
    return [...(endWhy ? [t("kit.end", fix(endTime, TIME), endWords(endWhy))] : []), ...(names.length ? [t("kit.unwritten", listed(names))] : [])];
  }
  const noticeLines = summary => notices(summary).map(words => el("p", { class: "kit-note", text: words }));
  function noticeBox() { const box = el("div", { class: "kit-readings", hidden: true }); box.tell = summary => { box.replaceChildren(...(summary ? noticeLines(summary) : [])); box.hidden = !box.children.length; }; return box; }

  let windowSet = false;                       // the student chose the window: a new run keeps it while it fits
  const readWindow = () => { const a = parseNumber(ui.t1.value), b = parseNumber(ui.t2.value); return a >= 0 && b >= a ? [a, b] : []; };
  function renderReadings() {
    if (!current) return;
    const { view } = current, [a, b] = readWindow();
    for (const input of [ui.t1, ui.t2]) input.removeAttribute("aria-invalid");
    if (a === undefined) { for (const input of [ui.t1, ui.t2]) input.setAttribute("aria-invalid", "true"); ui.readings.replaceChildren(el("p", { class: "kit-hint", text: t("kit.read.bad") })); return; }
    const rows = cfg.read.filter(name => !absent(name, view)).map(name => {
      const u = UNITS[cfg.signals[name].unit], s = windowStats(view.t, view.data[name], a, b);
      return [signalLabel(name, view), ...["first", "last", "mean", "min", "max", "std"].map(k => (s ? fix(s[k], u.digits + (k === "std" ? 1 : 0)) + u.text : "—"))];
    });
    ui.readings.replaceChildren(
      table(t("kit.read.caption", fix(a, TIME), fix(b, TIME)), [t("kit.read.signal"), t("kit.read.first"), t("kit.read.last"), t("kit.read.mean"), t("kit.read.min"), t("kit.read.max"), t("kit.read.std")], rows), ...peaksTable(view, a, b));
    charts.render();
  }
  // The peaks of the first signal that the run has with its reference, or of the first it has, without the column of the reference; nothing when it has none
  function peaksTable(view, a, b) {
    const all = [cfg.peaks].flat().map(p => ({ ref: "ref", ...p })).filter(p => !absent(p.signal, view)), at = all.find(p => !absent(p.ref, view)) ?? all[0];
    if (!at) return [];
    const { signal, least, ref } = at, u = UNITS[cfg.signals[signal].unit], found = maximaOf(view.t, view.data[signal], a, b, u.toPage(least)), shown = found.slice(0, 12), against = !absent(ref, view);
    return [found.length ? table(t("kit.read.peaks", signalLabel(signal, view), shown.length, found.length), [t("kit.read.peak"), t("kit.read.time"), t("kit.read.value"), ...(against ? [t("kit.read.offref")] : [])],
      shown.map((p, i) => [String(i + 1), fix(p.t, 3) + " s", fix(p.y, u.digits) + u.text, ...(against ? [fix(p.y - view.data[ref][p.k], u.digits) + u.text] : [])])) : el("p", { class: "kit-hint", text: t("kit.read.nopeaks") })];
  }

  function renderRun() {
    const { view, summary } = current, [, b] = readWindow();
    ui.simResults.hidden = false;
    if (!windowSet || !(b <= view.end)) { ui.t1.value = pageText(view.step ?? 0); ui.t2.value = pageText(view.last); windowSet = false; }
    if (!charts) buildCharts();
    drawCharts();
    ui.simPrediction.textContent = current.prediction || t("kit.pred.none");
    ui.simNotices?.tell(summary);
    ui.simReadouts.replaceChildren(...list(readouts(current).map(([, k, v]) => [k, v])).children);
    renderReadings();
    paintMatch();
  }

  // A recorded run to draw over the one there is. One that came with a file and was not shown yet has no curve, and is made again for it, from the record's own code,
  // settings and knobs, which its card says. That is no run of the student's: the editor, the knobs, the readings and the record stay as they are, and only the
  // curve, under its label, comes of it. So the rule of the knobs (simulate) is not of this call.
  // The list may be changed while a curve is made: the reply is kept in its record, and what is drawn, or said of an error, is of the last choice (overlayRev) alone, which
  // may need a curve of its own then
  async function chooseOverlay() {
    const rev = ++overlayRev, record = items.run.find(r => r.label === ui.overlay.value) ?? null;
    overlay = record?.view ? { record, view: record.view } : null;
    overlayDue = record && !overlay ? record : null;
    drawCharts();                              // the curve of the choice before goes away at once: while the new one is made, no chart has a run that the list does not say
    if (!overlayDue || overlaying) return;
    if (!claim("sim")) { overlayDue = null; ui.overlay.value = ""; return; }
    overlaying = true;
    try {
      let reply = await declare(record.code, Object.entries(record.knobs), record.settings);       // for what the page does not take
      if (reply.ok) reply = await runOf(record.code, record.settings, knobsForHost(record.knobs));
      if (reply.ok) record.view = viewOf(reply);
      if (rev === overlayRev) {
        overlayDue = null;
        if (reply.ok) overlay = { record, view: record.view };
        else { ui.overlay.value = ""; simError({ message: t("kit.overlay.failed", record.label) }); }
      }
    } finally { overlaying = false; release(); }
    if (overlayDue) return chooseOverlay();
    drawCharts();
  }
  function renderOverlayChoices() {
    const keep = [overlay?.record, overlayDue].find(r => r && items.run.includes(r))?.label ?? "";      // a run may be recorded while a curve is made
    if (!keep) { overlay = overlayDue = null; overlayRev++; }
    ui.overlay.replaceChildren(el("option", { value: "", text: t("kit.overlay.none") }), ...items.run.map(r => el("option", { value: r.label, text: r.label })));
    ui.overlay.value = keep;
    ui.overlay.disabled = !items.run.length;
    drawCharts();
  }

  // ---- recording: the same for a run and for a trial ----

  const last = kind => (kind === "run" ? current : trial);
  // why the result on screen cannot be recorded: [key, ...args], or null
  function refusal(kind) {
    const x = last(kind);
    if (busy === "check") return ["kit.check.busy"];
    if (!x) return ["kit.rec.nothing"];
    if (x.record) return ["kit.rec.done", x.record.label];
    if (x.partial) return ["kit.rec.partial"];
    if (!x.prediction) return ["kit.rec.noprediction"];
    const by = kind === "run" ? staleBy() : x.fresh ? null : "edited";
    if (by) return [by === "knob" ? "kit.stale.knob" : by === "early" ? "kit.rec.early" : "kit.rec.stale"];
    if (items[kind].length >= LIMITS[kind === "run" ? "runs" : "f2"]) return ["kit.rec.full", LIMITS[kind === "run" ? "runs" : "f2"]];
    return null;
  }
  const labelsInUse = () => new Set([...items.run, ...items.f2].map(r => r.label));
  function suggested(kind) {
    const names = cfg.labels[kind], used = labelsInUse(), after = names.indexOf(items[kind].at(-1)?.label) + 1;
    const free = [...names.slice(after), ...names].find(n => !used.has(n));
    if (free) return free;
    for (let n = 1; ; n++) if (!used.has(`${kind === "run" ? "R" : "F"}${n}`)) return `${kind === "run" ? "R" : "F"}${n}`;
  }
  function paintRecord(kind) {
    const r = ui[kind + "Record"], why = refusal(kind);
    if (why) r.button.setAttribute("aria-disabled", "true"); else r.button.removeAttribute("aria-disabled");
    r.hint.setAttribute("aria-live", busy === "check" ? "off" : "polite");   // the two rows show why the check holds them, and the verdict alone tells it
    r.hint.textContent = why ? t(...why) : t("kit.rec.ready");
    r.hint.dataset.state = why ? "refused" : "ready";
    if (!why && !r.label.value) r.label.value = suggested(kind);
  }
  function recordRow(kind, title) {
    const id = kind + "-label";
    const r = ui[kind + "Record"] = { label: textInput(id, { inputmode: "text", maxlength: LIMITS.label, "aria-describedby": kind + "-record-hint" }), hint: el("p", { class: "kit-hint", id: kind + "-record-hint", role: "status", "aria-live": "polite" }) };
    r.button = button(title, () => record(kind), { class: "run kit-small" });
    return el("div", { class: "kit-record" }, field(id, t("kit.rec.label"), r.label), r.button, r.hint);
  }
  function record(kind) {
    const r = ui[kind + "Record"], x = last(kind), box = kind === "run" ? "sim" : "f2";
    r.label.removeAttribute("aria-invalid");
    if (refusal(kind)) { paintRecord(kind); return; }
    const label = r.label.value.trim().normalize("NFC");
    const bad = !label || label.length > LIMITS.label || /[\u0000-\u001f\u007f-\u009f]/.test(label) ? t("kit.rec.badlabel", LIMITS.label) : labelsInUse().has(label) ? t("kit.rec.repeated", label) : null;
    if (bad) { r.hint.textContent = bad; r.hint.dataset.state = "refused"; r.label.setAttribute("aria-invalid", "true"); r.label.focus(); return; }
    const { prediction, code, knobs, settings, freqs, reply, summary, counts, view } = x;
    const rec = { kind, label, prediction, conclusion: "", code, knobs, settings, freqs, reply, summary, shown: summary, counts, view, cited: false, verdict: null };
    x.record = rec;
    add(rec);
    if (kind === "run" && ui.code.value === code) cleanCode = code;
    moved[kind] = false;                                     // what is recorded is what the fields say: a change would have refused it
    const pred = kind === "run" ? ui.prediction : ui.f2Prediction;
    if (pred.value === prediction) pred.value = "";          // a text changed after the run is the next run's
    r.label.value = "";
    dirty = true;
    showError(box, kind === "run" ? simInputs() : f2Inputs(), null);
    if (kind === "run") paintOrphan();
    paintRecord(kind);
    clearVerdict();
  }
  function add(rec) {
    items[rec.kind].push(rec);
    ui[rec.kind + "List"].append(card(rec));
    renderChoices();
  }
  function remove(rec) {
    if (holds()) { if (busy === "check") sayChecking(); else say("", t("kit.busy")); return; }
    if (!window.confirm(t("kit.log.confirm", rec.label))) return;
    const group = items[rec.kind], at = group.indexOf(rec);
    group.splice(at, 1);
    rec.node.remove();
    for (const x of [current, trial]) if (x?.record === rec) x.record = null;   // still on screen with its own prediction: it can be recorded again
    dirty = true;
    renderChoices();
    paintRecord(rec.kind);
    clearVerdict();
    (group[Math.min(at, group.length - 1)]?.title ?? ui.logTitle).focus();
  }
  function renderChoices() {
    renderOverlayChoices();
    const all = [...items.run, ...items.f2];
    ui.logEmpty.hidden = all.length > 0;
    ui.logCount.textContent = t("kit.log.count", items.run.length, LIMITS.runs, items.f2.length, LIMITS.f2);
    ui.cites.replaceChildren(el("legend", { text: t("kit.transfer.cites") }), ...(all.length ? all.map(rec => {
      const input = el("input", { type: "checkbox", onchange: () => { rec.cited = input.checked; changed(); } });
      input.checked = rec.cited;
      return el("label", { class: "sw" }, input, el("span", { text: rec.label }));
    }) : [el("p", { class: "kit-hint", text: t("kit.transfer.nothing") })]));
  }

  // ---- 2. the frequency response ----

  const f2Inputs = () => [ui.freqs, ...f2Fields.inputs.values()];
  let heldFreqs = null;                                       // { shown, freqs }: the list written there from a trial, its own while the text is that one
  const f2SettingEdited = () => { moved.f2 = true; f2Edited(); };
  function f2Edited() {
    f2Rev++;
    if (trial) trial.fresh = false;
    if (busy !== "f2") setStatus("f2", trial ? "edited" : "idle", t(trial ? "kit.state.edited" : "kit.state.f2"));
    ui.f2Results.classList.toggle("outdated", !!trial);
    paintRecord("f2");
  }
  function readF2() {
    const settings = f2Fields.read(measure.checkSettings), parsed = parseFreqs(ui.freqs.value), u = UNITS[cfg.f2.amp];
    const bad = (key, ...args) => { throw new FieldError(ui.freqs, t(key, ...args)); };
    if (parsed.bad) bad(parsed.bad === "comma" ? "kit.err.comma" : "kit.err.token", parsed.bad);
    if (parsed.length < 1 || parsed.length > measure.MAX_POINTS) bad("kit.err.count", measure.MAX_POINTS);
    // a module's own range has both its ends; without one it is what sampling allows, which has neither
    const [lo, hi] = measure.LIMITS.f ?? [0, FS / 2], [aLo, aHi] = measure.LIMITS.amp, own = heldFreqs?.shown === ui.freqs.value ? heldFreqs.freqs : null;
    const freqs = parsed.map(({ f, amp }, i) => {
      if (!(f > 0 && f >= lo && f <= hi && f < FS / 2)) bad(measure.LIMITS.f ? "kit.err.freq" : "kit.err.freqopen", text(f), text(lo), text(hi));
      const a = amp === null ? null : own ? own[i].amp : u.toFile(amp);
      if (a !== null && !(a >= aLo && a <= aHi)) bad("kit.err.amp", text(f), text(pageText(aLo, cfg.f2.amp)), text(pageText(aHi, cfg.f2.amp)) + u.text);
      let n = Infinity;
      try { n = Math.ceil(settings.wait * FS) + snap(f, 1 / FS, settings.periods, settings.window).N; } catch (e) { /* no window fits this frequency */ }
      // up to a quarter of the sampling rate a window is too long only for its periods; near the half, only for telling the frequency from its image
      if (n > (measure.LIMITS.samples ?? 1e9)) { if (f > FS / 4) bad("kit.err.near", text(f), text(FS / 2)); else bad("kit.err.long", text(f), text(settings.periods)); }
      return a === null ? f : { f, amp: a };
    });
    return { settings, freqs };
  }
  async function runMeasure() {
    if (!claim("f2")) return false;
    try {
      let job;
      try { job = readF2(); showError("f2", f2Inputs(), null); } catch (e) { showError("f2", f2Inputs(), e); setStatus("f2", "error", t("kit.state.error")); return false; }
      const prediction = ui.f2Prediction.value.trim() ? ui.f2Prediction.value : "", rev = f2Rev, points = [], total = job.freqs.length;
      ui.model.checked = false;                               // a new answer comes without the model's, and the old one, still on screen, loses it now
      if (trial) renderTrial();
      ui.progress.hidden = false; ui.progress.max = total; ui.progress.value = 0;
      for (const f of job.freqs) {
        setStatus("f2", "running", t("kit.f2.progress", points.length + 1, total));
        const reply = await call({ op: "measure", measure: cfg.paths.measure, freqs: [f], settings: job.settings }, POINT_MS);
        if (cancelled) break;
        if (!reply.ok) {
          showError("f2", f2Inputs(), { message: failure(reply, POINT_MS) });
          setStatus("f2", reply.timeout ? "timeout" : "error", t("kit.state.error"));
          return false;
        }
        points.push(...reply.points);
        ui.progress.value = points.length;
      }
      if (!points.length) { setStatus("f2", "idle", t("kit.f2.cancelled", 0, total)); return false; }
      const partial = points.length < total, fresh = rev === f2Rev, reply = { points };
      trial = { ...job, prediction, reply, summary: measure.summarize(reply), partial, fresh, record: null };
      renderTrial();
      const ok = trial.summary.points.filter(p => p.accepted).length;
      setStatus("f2", !fresh || partial ? "edited" : "ready", !fresh ? t("kit.state.edited") : partial ? t("kit.f2.cancelled", points.length, total) : t("kit.f2.ready", ok, total));
      return true;
    } finally { ui.progress.hidden = true; release(); }
  }

  const phaseOf = v => phaseIn(v, cfg.f2.phaseTop);
  const usedF = p => p.fUsed ?? p.f;
  // settings: the trial's. Only with its noise on may an answer that changes at half the amplitude be the scatter of the measurement
  const pointState = (p, settings) => (p.accepted ? t("kit.f2.accepted") : t("kit.f2.refused", t(cfg.f2.reasons?.[p.reason] ?? (p.reason === "half" && settings.noise ? "kit.reason.half.noise" : "kit.reason." + p.reason))));
  let curve = null;                                           // the model's, for the trial on screen, made when it is asked for
  function modelCurve() {
    if (!ui.model.checked || !trial) return null;
    if (curve?.trial === trial) return curve;
    const [lo, hi] = bodeRange(), at = freqs => measure.modelCurve({ settings: trial.settings, freqs }).map(p => ({ ...p, deg: p.deg === null ? null : phaseOf(p.deg) }));
    return (curve = { trial, line: at(Array.from({ length: 160 }, (_, i) => Math.min(hi, lo * (hi / lo) ** (i / 159)))), points: at(trial.summary.points.map(p => Math.min(hi, Math.max(lo, usedF(p))))) });
  }
  function bodeRange() {
    const fs = trial.summary.points.map(usedF), [lo, hi] = cfg.f2.range, [least, most] = measure.LIMITS.f ?? [0.001, FS / 2 - 0.01];
    return [Math.max(least, Math.min(lo, ...fs.map(f => f * 0.9))), Math.min(most, Math.max(hi, ...fs.map(f => f * 1.1)))];
  }
  function f2Table(tr_, settings, model = null) {
    const heads = [t("kit.f2.col.f"), ...cfg.f2.columns.map(c => t(c.label)), t(cfg.f2.gain), t("kit.f2.col.phase"), ...(model ? [t("kit.f2.col.modelGain"), t("kit.f2.col.modelPhase")] : []), t("kit.f2.col.state")];
    const points = tr_.points;
    return table(t("kit.f2.caption", points.filter(p => p.accepted).length, points.length), heads, points.map((p, i) => [fix(usedF(p), 3) + " Hz", ...cfg.f2.columns.map(c => show(p[c.key], c.unit)),
      show(p.db, "db"), p.deg === null ? "—" : show(phaseOf(p.deg), "phase"), ...(model ? [show(model[i].db, "db"), show(model[i].deg, "phase")] : []), pointState(p, settings)]));
  }
  function renderTrial() {
    ui.f2Results.hidden = false;
    ui.f2Results.classList.toggle("outdated", !trial.fresh);
    ui.f2PredictionShown.textContent = trial.prediction || t("kit.pred.none");
    ui.f2Table.replaceChildren(f2Table(trial.summary, trial.settings, modelCurve()?.points));
    ui.bodeKey.hidden = !ui.model.checked;
    ui.bodeRead.textContent = t("kit.f2.point");               // the reading was of what was drawn before; the drawing writes it again under a pointer
    const ok = trial.summary.points.filter(p => p.accepted).length;
    bode.label(t("kit.f2.aria", ok, trial.summary.points.length));
    bode.render();
    paintRecord("f2");
  }
  let bode = null;
  function drawBode(g, w, h, pointer) {
    if (!trial) return;
    const [lo, hi] = bodeRange(), model = modelCurve(), pts = trial.summary.points.filter(p => p.db !== null && p.deg !== null).map(p => ({ ...p, x: usedF(p), deg: phaseOf(p.deg) }));
    const left = 52, right = 14, top = 22, gap = 34, bottom = 22, width = w - left - right, magH = (h - top - gap - bottom) * 0.55, phH = h - top - gap - bottom - magH;
    const range = (values, step) => { const v = values.filter(Number.isFinite); return v.length ? [Math.floor((Math.min(...v) - 2) / step) * step, Math.ceil((Math.max(...v) + 2) / step) * step] : [-step, step]; };
    const [dbLo, dbHi] = range([...pts.map(p => p.db), ...(model?.line.map(p => p.db) ?? [])], 10), [phLo, phHi] = range([...pts.map(p => p.deg), ...(model?.line.map(p => p.deg) ?? [])], 45);
    const x = { min: lo, max: hi, log: true, format: f => text(trimZeros(f.toFixed(2))) + " Hz" };
    const mag = panel(g, { left, top, width, height: magH }, x, { min: dbLo, max: dbHi, ticks: ticks(dbLo, dbHi, 5), format: v => text(v) + " dB", label: t(cfg.f2.gain) }, { xLabels: false });
    const ph = panel(g, { left, top: top + magH + gap, width, height: phH }, x, { min: phLo, max: phHi, ticks: Array.from({ length: Math.round((phHi - phLo) / 45) + 1 }, (_, i) => phLo + 45 * i), format: v => text(v) + "°", label: t("kit.f2.col.phase") });
    for (const v of [-90, -180]) if (v > phLo && v < phHi) hline(g, ph, v);
    if (model) { const xs = model.line.map(p => p.f); line(g, mag, xs, model.line.map(p => p.db), { color: "--plant", width: 2 }); line(g, ph, xs, model.line.map(p => p.deg), { color: "--plant", width: 2 }); }
    // accepted: a filled dot; refused: a cross
    for (const p of pts) for (const [area_, v] of [[mag, p.db], [ph, p.deg]]) {
      const px = area_.X(p.x), py = area_.Y(v);
      g.beginPath();
      if (p.accepted) { g.fillStyle = css("--loop"); g.arc(px, py, 4.2, 0, 2 * Math.PI); g.fill(); }
      else { g.strokeStyle = css("--bad"); g.lineWidth = 2; g.moveTo(px - 4, py - 4); g.lineTo(px + 4, py + 4); g.moveTo(px - 4, py + 4); g.lineTo(px + 4, py - 4); g.stroke(); }
    }
    if (pointer && pts.length && pointer.x >= left && pointer.x <= left + width) {
      const near = pts.reduce((a, p) => (Math.abs(mag.X(p.x) - pointer.x) < Math.abs(mag.X(a.x) - pointer.x) ? p : a));
      vline(g, mag, near.x, "--cursor", []); vline(g, ph, near.x, "--cursor", []);
      ui.bodeRead.textContent = `${fix(near.x, 3)} Hz: ${show(near.db, "db")}, ${show(near.deg, "phase")} (${pointState(near, trial.settings)})`;
    } else ui.bodeRead.textContent = t("kit.f2.point");
  }

  // ---- 3. the record: a card for each item ----

  const changed = () => { dirty = true; clearVerdict(); };
  // The knobs of a run, by what they are: [[key of the title, { name: value }]]. The readings of a run that came with a file are the ones made here, with the knobs that the
  // check says (rec.ran): the initial value of one the file leaves out, the end of the range for one beyond it. Those are the run's, and where the file says another value
  // both are there. Until it is made again there is only the file's word. rec.knobs stays the file's: it is what is made again and saved
  function knobSets(rec) {
    const file = ["kit.log.knobs.file", rec.knobs];
    if (!rec.verdict) return [["kit.log.knobs", rec.knobs]];
    if (!rec.ran) return [file];
    return Object.entries(rec.knobs).every(([k, v]) => rec.ran[k] === v) ? [["kit.log.knobs", rec.ran]] : [file, ["kit.log.knobs.here", rec.ran]];
  }
  const codeWords = rec => (rec.kind === "run" ? knobSets(rec).flatMap(([key, knobs]) => Object.entries(knobs).map(([k, v]) => [key === "kit.log.knobs" ? t("kit.log.knob", k) : `${t(key)}: ${k}`, text(v)]))
    : [[t("kit.f2.freqs"), text(freqsText(rec.freqs, cfg.f2.amp))]]);
  const fieldsOf = rec => (rec.kind === "run" ? simFields : f2Fields);
  const unusedOf = rec => (rec.kind === "f2" && rec.freqs.every(q => typeof q === "object") ? "amp" : null);      // every point has its own amplitude: the one for all is of none
  // the card's line: the knobs of a run, and what its settings, or a trial's, have that is not the module's default
  function setupLine(rec) {
    const group = (key, pairs, ...args) => el("span", {}, t(key, ...args) + ": ", ...(pairs.length ? pairs.flatMap(([k, v], i) => [el("span", { text: `${k} = ${v}${i < pairs.length - 1 ? " ·" : ""}` }), " "]) : [t("kit.log.none")]));
    const id = rec.kind === "run" ? exampleOf(rec.code) : undefined;
    const { inherited, changed } = fieldsOf(rec).changes(rec.settings, unusedOf(rec), sim.EXAMPLES[id]?.settings);
    return [...(rec.kind === "run" ? knobSets(rec).map(([key, knobs]) => group(key, Object.entries(knobs).map(([k, v]) => [k, text(v)]))) : []),
      ...(inherited.length ? [group("kit.log.example", inherited, exampleName(id))] : []),
      ...(changed.length || !inherited.length ? [group("kit.log.changed", changed)] : [])];
  }
  const settingsWords = rec => [...codeWords(rec), ...fieldsOf(rec).words(rec.settings, unusedOf(rec))];
  function card(rec) {
    const id = `item-${++serial}`;
    rec.title = el("h4", { id, tabindex: "-1", text: `${rec.label} · ${t("kit.kind." + rec.kind)}` });
    const state = el("p", { class: "kit-verdict" }), diffs = el("ul", { class: "kit-diffs" }), headline = el("p", { class: "kit-headline" }), setup = el("p", { class: "kit-setup" }), more = el("div", { class: "kit-more" }), noted = sim.io && rec.kind === "run" ? noticeBox() : null;
    const conclusion = area(id + "-conclusion", 3, LIMITS.conclusion, { oninput: () => { rec.conclusion = conclusion.value; changed(); } });
    conclusion.value = rec.conclusion;
    rec.paint = () => {
      const v = rec.verdict;
      state.dataset.state = v?.state ?? "made";
      state.textContent = t("kit.check." + (v?.state ?? "made"), v?.why ?? "");
      diffs.replaceChildren(...(v?.lines ?? []).map(s => el("li", { text: s })));
      const rows = rec.shown && rec.kind === "run" ? itemReadouts(rec) : [];
      headline.textContent = !rec.shown ? t("kit.log.notmade") : rec.kind === "f2" ? t("kit.f2.ready", rec.shown.points.filter(p => p.accepted).length, rec.shown.points.length)
        : cfg.headline.map(key => rows.find(r => r[0] === key)).filter(Boolean).map(([, k, value]) => `${k}: ${value}`).join(" · ");
      noted?.tell(rec.shown);
      setup.replaceChildren(...setupLine(rec));
      more.replaceChildren(list(settingsWords(rec)), ...(!rec.shown ? [] : [rec.kind === "run" ? list(rows.map(([, k, value]) => [k, value])) : f2Table(rec.shown, rec.settings)]));
    };
    rec.paint();
    rec.removeButton = button(t("kit.log.remove"), () => remove(rec), { "aria-label": t("kit.log.remove.aria", rec.label), "aria-disabled": holds() ? "true" : null });
    rec.node = el("article", { class: "kit-card", "aria-labelledby": id }, rec.title, state, diffs, headline, ...(noted ? [noted] : []), setup,
      el("p", { class: "kit-sub", text: t("kit.pred.fixed") }), el("p", { class: "kit-text", text: rec.prediction }),
      field(id + "-conclusion", t("kit.log.conclusion", rec.label), conclusion),
      el("details", {}, el("summary", { text: t("kit.log.more") }), more),
      el("div", { class: "kit-row" }, button(t("kit.log.show"), () => showItem(rec), { "aria-label": t("kit.log.show.aria", rec.label) }), rec.removeButton));
    return rec.node;
  }
  let serial = 0;
  async function showItem(rec, ask = true) {
    if (busy) { say("", t("kit.busy")); return; }
    if (rec.kind === "run") {
      if (ask && !mayReplace(codeEdited() ? [t("kit.log.replace", rec.label)] : [], rec.label)) return;
      if (ask) expand("sim-box");
      install(rec.code, rec.knobs, rec.settings, rec.verdict ? t("kit.example.file") : t("kit.example.item", rec.label));   // a verdict: it came with a file
      // to the result, unless the student began something else meanwhile: the focus is somewhere else, or something changed, or a knob has a text of theirs
      const at = document.activeElement;
      if (await simulate(rec, !ask) && ask && document.activeElement === at && !staleBy() && !pendingTexts().length) ui.simResults.focus();
      return;
    }
    if (!rec.shown) { say("bad", t("kit.log.notmade")); return; }
    if (ask) expand("f2-box");
    installTrial(rec);
    f2Edited();
    ui.model.checked = false;
    trial = { settings: rec.settings, freqs: rec.freqs, prediction: rec.prediction, reply: rec.reply, summary: rec.shown, partial: false, fresh: true, record: rec };
    renderTrial();
    setStatus("f2", "ready", t("kit.f2.ready", rec.shown.points.filter(p => p.accepted).length, rec.shown.points.length));
    if (ask) ui.f2Results.focus();
  }
  function installTrial(rec) {
    f2Fields.write(rec.settings);
    ui.freqs.value = freqsText(rec.freqs, cfg.f2.amp);
    heldFreqs = { shown: ui.freqs.value, freqs: rec.freqs };
    moved.f2 = false;
  }

  // ---- the file ----

  let opened = null;                                          // while the verdict of the file that is open is there: its lines
  function clearVerdict() { opened = null; ui.verdict.className = "verdict"; ui.verdict.replaceChildren(); }
  function say(state, words, lines = []) {
    opened = null;
    ui.verdict.className = "verdict " + state;
    ui.verdict.replaceChildren(el("p", { text: words }), ...(lines.length ? [el("ul", {}, ...lines.map(s => el("li", { text: s })))] : []));
  }
  const refused = r => t("kit.why." + r.why, r.module || "") + (r.at ? ` (${r.at})` : "");

  const sheetInputs = new Map();
  function readSheet() {
    return Object.fromEntries(delivery.WORKSHEET.map(({ id, min, max }) => {
      const input = sheetInputs.get(id);
      input.removeAttribute("aria-invalid");
      if (input.value.trim() === "") return [id, null];
      const v = parseNumber(input.value);
      if (!(v >= min && v <= max)) throw new FieldError(input, t("kit.err.range", input.words, text(min), text(max)));
      return [id, v];
    }));
  }
  const allInputs = () => [...sheetInputs.values()];
  function save() {
    if (busy) { say("", t("kit.busy")); return; }
    showError("file", allInputs(), null);
    if (!items.run.length && !items.f2.length) { say("bad", t("kit.save.nothing")); return; }
    let sheet;
    try { sheet = readSheet(); } catch (e) { clearVerdict(); showError("file", allInputs(), e); return; }
    // what a file already had keeps its own summary and its own knobs: saving again must not turn a result that differs into one that matches. So does an item that the check
    // refused, a declaration beyond MAX_WHOLE included: it is the student's file, and is saved as it came, to be refused again where it is opened
    const made = r => (r.reply ? { result: r.reply } : { summary: r.summary }), words = ({ label, prediction, conclusion, settings }) => ({ label, prediction, conclusion, settings });
    const out = delivery.build({ caseId: 0, notes: ui.notes.value, runs: items.run.map(r => ({ ...words(r), code: r.code, knobs: r.knobs, ...made(r) })), f2: items.f2.map(r => ({ ...words(r), freqs: r.freqs, ...made(r) })),
      worksheet: sheet, transfer: { decision: ui.decision.value, cites: [...items.run, ...items.f2].filter(r => r.cited).map(r => r.label) } });
    if (!out.ok) {
      const most = out.why === "big" ? out.largest : null;
      say("bad", t("kit.save.failed", most ? t("kit.save.big", text(out.bytes), text(LIMITS.bytes)) : refused(out)), most ? [t("kit.save.largest", t("kit.part." + most.part), text(most.bytes), most.labels.join(", "))] : []);
      return;
    }
    download(out.fileName, "application/json", out.text);
    dirty = false;
    say("ok", t("kit.save.done", out.fileName));
  }

  // Leaving the page asks about what was written or recorded, and about a knob's text that is no number, which was left half way; a file, which takes the place of the
  // settings and the knobs too, asks about them as well
  const written = () => dirty || codeEdited() || ui.prediction.value.trim() !== "" || ui.f2Prediction.value.trim() !== "";
  const unsaved = () => written() || moved.run || moved.f2 || knobsHeld();

  // A path of the check in words, with the file's value and the one made again, in the page's unit but otherwise as they are: a phase is not turned. Nine digits
  // tell apart any two numbers beyond the check's tolerance (1e-8)
  function diffLine(rec, recomputed, path) {
    const keys = path.split(".").slice(2), [part, ...rest] = keys;
    const get = o => rest.reduce((v, k) => v?.[k], o), value = (v, u = "none") => (typeof v === "number" ? text(Number(UNITS[u].toPage(v).toPrecision(9))) + UNITS[u].text : v === undefined || v === null ? "—" : String(v));
    if (part === "knobs") return t("kit.check.knob", rest.join("."));
    const point = rec.kind === "f2" && rest[0] === "points" && rest.length > 2, key = rest.at(-1), said = o => { const v = get(o); return known?.type === "end" && typeof v === "string" ? endWords(v) : sim.io && v === "" ? "—" : value(v, known?.unit); };
    const known = point ? [...cfg.f2.columns, { key: "db", label: cfg.f2.gain, unit: "db" }, { key: "deg", label: "kit.f2.col.phase", unit: "phase" }].find(c => c.key === key) : cfg.readouts.find(r => r.key === key);
    const name = (point ? t("kit.check.point", Number(rest[1]) + 1) + " " : "") + (known ? t(known.label) : key);
    return t("kit.check.values", name, said(rec.summary), said(recomputed));
  }
  let checking = "";                                          // the progress of the check, said with what it holds meanwhile when it starts and to who asks for that
  const sayChecking = () => say("", checking, [t("kit.check.busy")]);
  // the item that comes next: only the progress changes, so only it is told (the verdict is not atomic). Something written meanwhile may have emptied the verdict
  function sayNext(words) {
    const first = !checking, [line_] = ui.verdict.children;
    checking = words;
    if (first) sayChecking(); else if (line_) line_.textContent = words; else say("", words);
  }
  async function checkItem(rec, source, index) {
    const reply = await call({ op: "verify", delivery: cfg.paths.delivery, text: source, kind: rec.kind, index }, rec.kind === "run" ? VERIFY_RUN_MS : VERIFY_F2_MS(rec.freqs.length));
    if (cancelled) return { state: "skipped" };
    if (!reply.ok) return { state: "failed", stuck: reply.loading, why: failure(reply, rec.kind === "run" ? VERIFY_RUN_MS : VERIFY_F2_MS(rec.freqs.length)) };
    const v = reply.verdict, noise = v.warnings.includes("noise") ? [t("kit.why.noise")] : [];
    if (!v.ok) return { state: "failed", why: v.lua ? luaWords(v.lua, rec.code, rec.settings).text : refused(v) };
    rec.shown = v.recomputed; rec.ran = v.knobs; rec.counts = v.counts;
    if (v.matches) return { state: "match", lines: noise };
    const lines = v.diffs.slice(0, 6).map(path => diffLine(rec, v.recomputed, path));
    return { state: "differ", lines: [...lines, ...(v.diffs.length > 6 ? [t("kit.check.more", v.diffs.length - 6)] : []), ...noise] };
  }
  async function openFile() {
    const file = ui.file.files[0];
    ui.file.value = "";
    if (!file) return;
    if (busy) { say("", t("kit.busy")); return; }
    const state = () => JSON.stringify([simRev, f2Rev, moves, pendingTexts().map(r => [r.k.name, r.input.value])]), before = state(), read = await readText(file);
    if (read.why) { say("bad", t(read.why === "big" ? "kit.why.big" : "kit.why.json")); return; }
    const parsed = delivery.parse(read.text);
    if (!parsed.ok) { say("bad", refused(parsed)); return; }
    if (busy) { say("", t("kit.busy")); return; }
    // an example chosen, or anything changed, while the file was being read is newer than the choice of the file
    const newer = before !== state();
    if (!mayReplace(newer ? [t("kit.open.newer")] : unsaved() ? [t("kit.open.replace")] : [], newer || !parsed.data.runs.length ? null : file.name)) {      // without a run the knobs here stay
      const kept = opened;                                    // the verdict there is of the file opened before, which may have the same name
      say("", t(kept ? "kit.open.kept.before" : "kit.open.kept", file.name), kept ?? []);
      opened = kept;
      return;
    }
    if (!claim("check")) return;
    const { data } = parsed;
    let tally, count, rev, stopped;
    try {
      items.run = []; items.f2 = []; overlay = null; current = null; trial = null;
      for (const name of ["runList", "f2List"]) ui[name].replaceChildren();
      ui.simResults.hidden = ui.f2Results.hidden = true;
      replay();
      for (const input of [ui.prediction, ui.f2Prediction, ui.runRecord.label, ui.f2Record.label]) input.value = "";
      showError("file", allInputs(), null); showError("sim", simInputs(), null); showError("f2", f2Inputs(), null);
      const from = (kind, x) => ({ kind, reply: null, shown: null, view: null, cited: data.transfer.cites.includes(x.label), verdict: { state: "pending" }, ...x });
      for (const r of data.runs) add(from("run", { ...r, code: data.codes[r.code] }));
      for (const a of data.f2) add(from("f2", a));
      for (const [id, input] of sheetInputs) input.value = pageText(data.worksheet[id]);
      ui.decision.value = data.transfer.decision;
      ui.notes.value = data.notes;
      const r = items.run.at(-1);                             // the last run's code, knobs and settings on the page, where the work goes on. Without a run the page
      if (r) install(r.code, r.knobs, r.settings, t("kit.example.file")); else simEdited();   // keeps its own, and what was not saved of them
      // As for a run, restore the last trial before the check, so a later edit wins.
      if (items.f2.length) installTrial(items.f2.at(-1));
      f2Edited();
      dirty = false;
      rev = simRev;
      const all = [...items.run.map((rec, i) => [rec, i]), ...items.f2.map((rec, i) => [rec, i])], progress = n => t("kit.open.checking", file.name, n + 1, all.length);
      let stuck = null;                                       // no engine at all: the other items get the same answer, without waiting for it again
      checking = "";
      sayNext(progress(0));
      if (r) {                                                // the knobs first: the student may go on with them while the items are made again
        const reply = await declaredKnobs();
        if (reply.loading && !cancelled) stuck = { state: "failed", stuck: true, why: failure(reply, SIM_MS) };
      }
      for (const [n, [rec, index]] of all.entries()) {
        if (n) sayNext(progress(n));
        rec.verdict = cancelled ? { state: "skipped" } : stuck ?? await checkItem(rec, read.text, index);
        if (rec.verdict.stuck) stuck = rec.verdict;
        rec.paint();
      }
      tally = state => all.filter(([rec]) => rec.verdict.state === state).length;
      count = all.length;
      stopped = cancelled;
    } finally { release(); }
    // the last run is drawn, unless the code, a setting or a knob changed during the check, or a knob's value is being written: that is the student's work now, and
    // showing the run would replace it
    if (rev === simRev && !knobsHeld() && items.run.length && !stopped && items.run.at(-1).verdict.state !== "failed") await showItem(items.run.at(-1), false);
    const wrong = ["differ", "failed"].filter(s => tally(s)), done = count - tally("skipped"), lines = wrong.map(s => t("kit.open." + s, tally(s)));
    const words = stopped ? t("kit.open.stopped", file.name, done, tally("match"), count) : t("kit.open.done", file.name, tally("match"), count);
    say(wrong.length ? "bad" : tally("match") === count ? "ok" : "", words, lines);
    opened = [words, ...lines];
    // to the verdict from where opening the file left the focus (release() brings it there from the button that stops), and from nowhere else: the student may be
    // writing. Stopped, it stays on the button that opens a file
    const at = document.activeElement;
    if (!stopped && (!at || at === document.body || at === ui.open || at === ui.file)) ui.verdict.focus();
  }

  // ---- paper: the record as text, and the charts on screen in the light theme ----

  function fillSheet() {
    const codes = [...new Set(items.run.map(r => r.code))], p = words => el("p", { class: "kit-text", text: words || "—" });
    const item = rec => el("section", {}, el("h3", { text: `${rec.label} · ${t("kit.kind." + rec.kind)}` }), el("p", { text: t("kit.check." + (rec.verdict?.state ?? "made"), rec.verdict?.why ?? "") }), ...(rec.kind === "run" && rec.shown ? noticeLines(rec.shown) : []),
      el("h4", { text: t("kit.pred.fixed") }), p(rec.prediction), el("h4", { text: t("kit.log.conclusion", rec.label) }), p(rec.conclusion),
      list([...(rec.kind === "run" ? [[t("kit.code"), t("kit.sheet.code", codes.indexOf(rec.code) + 1)]] : []), ...settingsWords(rec)]),
      ...(!rec.shown ? [] : [rec.kind === "run" ? list(itemReadouts(rec).map(([, k, v]) => [k, v])) : f2Table(rec.shown, rec.settings)]));
    const cited = [...items.run, ...items.f2].filter(r => r.cited).map(r => r.label).join(", ");
    ui.sheet.replaceChildren(el("h2", { text: t("kit.h.log") }), ...[...items.run, ...items.f2].map(item), ...(items.run.length + items.f2.length ? [] : [p(t("kit.log.empty"))]),
      el("h2", { text: t("kit.h.sheet") }), ...cfg.worksheet.map(g => el("section", {}, el("h3", { text: t(g.title) }), list(g.fields.map(f => [sheetInputs.get(f.id).words, text(sheetInputs.get(f.id).value.trim() || "—")])))),
      el("h2", { text: t("kit.h.transfer") }), p(ui.decision.value), p(t("kit.sheet.cites", cited || "—")), el("h2", { text: t("kit.notes") }), p(ui.notes.value),
      ...codes.flatMap((c, i) => [el("h2", { text: t("kit.sheet.code", i + 1) }), el("pre", { text: c })]));
  }
  let theme;                                                  // the screen's, while the paper is made (undefined: not printing)
  function beforePrint() {
    // The plots need their width when common.js redraws them, even before print styles take effect.
    document.getElementById("sim-box").classList.add("kit-print");
    fillSheet();
    ui.paperRun.textContent = t("kit.sheet.screen", current?.record?.label ?? t("kit.sheet.unrecorded"));
    ui.paperNotices?.replaceChildren(...(current && !current.record?.shown ? noticeLines(current.summary) : []));      // a recorded one has them in the record
    const root = document.documentElement;
    if (theme === undefined) theme = root.getAttribute("data-theme");
    root.setAttribute("data-theme", "light");
  }
  function afterPrint() {
    document.getElementById("sim-box").classList.remove("kit-print");
    if (theme === undefined) return;
    if (theme === null) document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", theme);
    theme = undefined;
  }

  // ---- the page, built once ----

  const PAGE_UNITS = { rad: ["°", 1 / RAD], "rad/s": ["°/s", 1 / RAD], m: ["mm", 1000], kg: ["g", 1000], s: ["ms", 1000] };
  function paramsTable() {
    const value = (v, u, asIs) => { const [name, k] = (!asIs && PAGE_UNITS[u]) || [u, 1]; return text(Number((v * k).toPrecision(6))) + (name && name !== "°" && name !== "°/s" ? " " : "") + name; };
    const { list: params, text: prefix, derived = [], asIs = [] } = cfg.params;
    return table(t("kit.params.caption"), [t("kit.params.name"), t("kit.params.value"), t("kit.params.origin"), t("kit.params.note")], [
      ...Object.entries(params).map(([k, p]) => [t(prefix + k), value(p.value, p.unit, asIs.includes(k)), t("kit.origin." + p.label), t(prefix + k + ".n")]),
      ...derived.map(d => [t(d.label), value(d.value, d.unit, d.asIs), t("kit.origin.derived"), t(d.note)])]);
  }

  const simFields = fieldGroup("sim", cfg.fields, cfg.switches, sim, settingEdited);
  const f2Fields = fieldGroup("f2", cfg.f2.fields, cfg.f2.switches, measure, f2SettingEdited);
  // Keep the controls and plots mounted. Each heading independently toggles its own body.
  const toggles = new Map();
  function section(id, title, ...body) {
    const toggle = button(title, () => toggle.setAttribute("aria-expanded", String(toggle.getAttribute("aria-expanded") !== "true")), {
      class: "kit-toggle", "aria-expanded": String(id === "sim-box"), "aria-controls": id + "-body",
    });
    toggles.set(id, toggle);
    return el("section", { class: "kit-box kit-section", id, "aria-labelledby": id + "-h" },
      el("h2", { id: id + "-h" }, toggle), el("div", { class: "kit-body", id: id + "-body" }, ...body));
  }
  function expand(id) { toggles.get(id).setAttribute("aria-expanded", "true"); }
  function revealFragment() {
    const target = location.hash && document.getElementById(location.hash.slice(1));
    const box = target && target.closest(".kit-section");
    if (box) { expand(box.id); target.scrollIntoView(); }
  }
  const predictionField = (id, key) => field(id, t("kit.pred"), (ui[key] = area(id, 3, LIMITS.prediction, { "aria-describedby": id + "-hint" })), hint(id + "-hint", t("kit.pred.hint")));

  ui.example = el("select", { id: "example", onchange: () => chooseExample(ui.example.value) });
  ui.restore = button(t("kit.restore"), () => chooseExample(shownExample), { id: "restore-example" });
  paintExamples();
  ui.exampleNote = el("p", { class: "kit-note", id: "example-note", role: "note", hidden: true });
  let leaving = false;                                        // Escape, then Tab, leaves the code instead of writing two spaces
  ui.code = el("textarea", { id: "code", class: "kit-code", rows: 18, spellcheck: "false", autocomplete: "off", autocapitalize: "off", "aria-describedby": "code-hint",
    oninput: () => { codeChanged(); simEdited(); }, onchange: readKnobs, onkeydown: e => {
      if (e.key === "Tab" && !e.shiftKey && !leaving) {
        e.preventDefault();
        const { selectionStart: a, selectionEnd: b, value } = ui.code;
        ui.code.value = value.slice(0, a) + "  " + value.slice(b);
        ui.code.setSelectionRange(a + 2, a + 2);
        codeChanged(); simEdited();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); simulate(); }
      leaving = e.key === "Escape";
    } });
  ui.knobs = el("div", { class: "kit-knobs-grid" });
  ui.knobsBox = el("fieldset", { class: "kit-knobs", hidden: true }, el("legend", { text: t("kit.knobs") }), ui.knobs);
  ui.run = el("button", { type: "button", class: "run", id: "run", text: t("kit.run"), onclick: () => simulate() });
  ui.charts = el("div", { class: "kit-charts" });
  ui.overlay = el("select", { id: "overlay", onchange: chooseOverlay });
  ui.t1 = textInput("read-from", { oninput: () => { windowSet = true; renderReadings(); } });
  ui.t2 = textInput("read-to", { oninput: () => { windowSet = true; renderReadings(); } });
  ui.readings = el("div", { class: "kit-readings" });
  ui.simReadouts = el("dl", { class: "kit-dl", id: "sim-readouts" });
  ui.simPrediction = el("p", { class: "kit-text", id: "sim-prediction-shown" });
  ui.simResults = el("div", { class: "kit-results", id: "sim-results", tabindex: "-1", role: "group", "aria-label": t("kit.h.results"), hidden: true },
    (ui.simStale = el("p", { class: "kit-stale", text: t("kit.stale") })), (ui.slot = el("div")), el("p", { class: "kit-sub", text: t("kit.pred.fixed") }), ui.simPrediction,
    ...(sim.io ? [ui.simNotices = noticeBox()] : []),
    field("overlay", t("kit.overlay"), ui.overlay), (ui.paperRun = el("p", { class: "kit-paper" })), ...(sim.io ? [ui.paperNotices = el("div", { class: "kit-paper" })] : []), ui.charts,
    el("h3", { text: t("kit.h.readouts") }), ...(cfg.readoutsNote ? [hint("readouts-note", t(cfg.readoutsNote))] : []), ui.simReadouts,
    el("h3", { text: t("kit.h.window") }), hint("read-hint", t("kit.read.hint")), ...(cfg.readNote ? [hint("read-note", t(cfg.readNote))] : []), el("div", { class: "kit-grid" }, field("read-from", t("kit.read.from"), ui.t1), field("read-to", t("kit.read.to"), ui.t2)), ui.readings,
    recordRow("run", t("kit.rec.run")));

  ui.freqs = textInput("f2-freqs", { inputmode: "text", value: cfg.f2.freqs, oninput: f2SettingEdited, "aria-describedby": "f2-freqs-hint" });
  ui.freqs.value = cfg.f2.freqs;
  ui.measure = el("button", { type: "button", class: "run", id: "measure", text: t("kit.f2.run"), onclick: () => runMeasure() });
  ui.cancelF2 = button(t("kit.cancel"), cancel, { id: "f2-cancel", hidden: true });
  ui.progress = el("progress", { "aria-label": t("kit.f2.running"), hidden: true });
  ui.model = el("input", { type: "checkbox", id: "f2-model", onchange: () => { if (trial) renderTrial(); } });
  ui.bode = el("div", { id: "f2-bode" });
  ui.bodeKey = el("span", {}, el("i", { class: "w-key", style: "--c: var(--plant)" }), t("kit.f2.key.model"));
  ui.bodeRead = el("p", { class: "kit-hint", text: t("kit.f2.point") });
  ui.f2Table = el("div", {});
  ui.f2PredictionShown = el("p", { class: "kit-text", id: "f2-prediction-shown" });
  ui.f2Results = el("div", { class: "kit-results", id: "f2-results", tabindex: "-1", role: "group", "aria-label": t("kit.h.f2results"), hidden: true },
    el("p", { class: "kit-stale", text: t("kit.stale") }), el("p", { class: "kit-sub", text: t("kit.pred.fixed") }), ui.f2PredictionShown,
    el("label", { class: "sw" }, ui.model, el("span", { text: t("kit.f2.model") })),
    ui.bode, el("div", { class: "w-legend" }, el("span", {}, el("i", { class: "w-key dot", style: "--c: var(--loop)" }), t("kit.f2.key.ok")), el("span", {}, el("i", { class: "w-key cross", style: "--c: var(--bad)" }), t("kit.f2.key.bad")), ui.bodeKey),
    ui.bodeRead, ui.f2Table, recordRow("f2", t("kit.rec.f2")));

  ui.logTitle = el("h3", { tabindex: "-1", text: t("kit.h.log") });
  ui.logCount = el("p", { class: "kit-hint", role: "status", "aria-live": "polite" });
  ui.logEmpty = el("p", { class: "kit-help", text: t("kit.log.empty") });
  ui.runList = el("div", { class: "kit-cards", id: "run-list" });
  ui.f2List = el("div", { class: "kit-cards", id: "f2-list" });
  const sheetGroups = cfg.worksheet.map(g => el("fieldset", { class: "kit-set" }, el("legend", { text: t(g.title) }), el("div", { class: "kit-grid" }, ...g.fields.map(f => {
    const input = textInput("ws-" + f.id, { oninput: changed }), words = t(f.label);
    input.words = words;
    sheetInputs.set(f.id, input);
    return field("ws-" + f.id, words, input);
  }))));
  ui.decision = area("decision", 6, LIMITS.decision, { oninput: changed });
  ui.cites = el("fieldset", { class: "kit-switches", id: "cites" });
  ui.notes = area("notes", 6, LIMITS.notes, { oninput: changed, "aria-describedby": "notes-hint" });
  ui.file = el("input", { type: "file", id: "file", accept: ".json,application/json", hidden: true, onchange: openFile });
  ui.open = button(t("kit.open"), () => ui.file.click(), { id: "open" });
  ui.cancelCheck = button(t("kit.open.stop"), cancel, { id: "check-cancel", hidden: true });
  ui.verdict = el("div", { class: "verdict", id: "verdict", role: "status", "aria-live": "polite", "aria-atomic": "false", tabindex: "-1" });
  ui.sheet = el("div", { class: "kit-sheet", id: "sheet", "aria-hidden": "true" });

  document.getElementById("params").append(paramsTable());
  document.getElementById("kit").append(
    section("sim-box", t("kit.h.sim"),
      el("div", { class: "kit-row" }, field("example", t("kit.example"), ui.example), ui.restore), ui.exampleNote,
      field("code", t("kit.code"), ui.code, (ui.codeHint = hint("code-hint", t("kit.code.hint")))), ui.knobsBox, simFields.el, simFields.switches,
      predictionField("prediction", "prediction"), el("div", { class: "runbar" }, ui.run, statusBox("sim")), errorBox("sim"), ui.simResults),
    section("f2-box", t("kit.h.f2"),
      el("p", { class: "kit-help", text: t(cfg.f2.note) }), f2Fields.el, cfg.f2.switches.length ? f2Fields.switches : null,
      field("f2-freqs", t("kit.f2.freqs"), ui.freqs, hint("f2-freqs-hint", cfg.f2.freqsHint ? t(cfg.f2.freqsHint) : t("kit.f2.freqs.hint", UNITS[cfg.f2.amp].text.trim()))),
      predictionField("f2-prediction", "f2Prediction"), el("div", { class: "runbar" }, ui.measure, ui.cancelF2, ui.progress, statusBox("f2")), errorBox("f2"), ui.f2Results),
    section("delivery-box", t("kit.h.delivery"),
      el("p", { class: "kit-help", text: t("kit.delivery.note") }), ui.logTitle, ui.logCount, ui.logEmpty, ui.runList, ui.f2List,
      el("h3", { text: t("kit.h.sheet") }), el("p", { class: "kit-help", text: t("kit.sheet.note") }), ...sheetGroups,
      el("h3", { text: t("kit.h.transfer") }), field("decision", t("kit.transfer.decision"), ui.decision), ui.cites,
      field("notes", t("kit.notes"), ui.notes, hint("notes-hint", t("kit.notes.hint"))), errorBox("file"),
      el("div", { class: "filebar" }, el("button", { type: "button", class: "run", id: "save", text: t("kit.save", MODULE), onclick: save }), ui.open, ui.cancelCheck, button(t("kit.print"), () => window.print(), { id: "print" }), ui.file, ui.verdict)),
    ui.sheet);
  bode = canvasPlot(ui.bode, { height: 420, hover: true, draw: drawBode });

  // The capture phase runs before common.js's own listener on the same event, which draws the charts again: by then the theme is the paper's
  addEventListener("beforeprint", beforePrint, { capture: true });
  addEventListener("afterprint", afterPrint, { capture: true });
  addEventListener("beforeunload", e => { if (written() || badKnob()) e.preventDefault(); });

  renderChoices();
  paintRecord("run"); paintRecord("f2");
  loadExample(cfg.example);
  mountEditor();
  if (document.getElementById("kit").getAttribute("data-replay") !== null) {
    const root = el("div");
    ui.slot.append(root);
    mountReplay(root);
  }
  revealFragment();
  addEventListener("hashchange", revealFragment);
  // Following the bench's link a second time does not change the fragment.
  addEventListener("click", e => {
    if (!location.hash || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (e.target.closest?.('a[href^="#"]')?.hash === location.hash) revealFragment();
  });
  return Object.freeze({ slot: ui.slot, shownRun, getLua, revision });
}
