// What the design page reads from its fields, as pure functions (no DOM: tests/control_lab/run_design_input.mjs runs them in node): a number with an
// SI prefix, the engineering text of a number, a list of roots in Hz, the constants of an expression, where a typed expression went wrong, and the
// sentence about the gap between the design view and the verdict.
import { evalZpk } from "./core/zpk.js";
import { zResponse } from "./core/margins.js";

const PREFIX = { p: 1e-12, n: 1e-9, u: 1e-6, "µ": 1e-6, "μ": 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };   // K is the only upper-case alias: 1P and 1N are not pico and nano

// A comma followed by exactly three digits ("1,000", "2,200k"): a decimal comma or a thousands mark, and the page cannot tell, so it refuses to guess.
export const ambiguousComma = text => /,\d{3}(?!\d)/.test(String(text));

// A number with an optional SI prefix ("22u", "200k", "4.5", "1e-3", "2,5k" with a decimal comma, "−3"), NaN when it is anything else (or ambiguous, see above).
export function quantity(text) {
  if (ambiguousComma(text)) return NaN;
  const s = String(text).replace(/[\s  ]/g, "").replace(/−/g, "-").replace(",", ".");
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)([pnuµμmkKMG])?$/.exec(s);
  if (!m) return NaN;
  const v = Number(m[1]) * (m[2] === undefined ? 1 : PREFIX[m[2]]);
  return Number.isFinite(v) ? v : NaN;
}

// A field in µs ("Delay (µs)"): a bare number is µs, a number with a prefix is the quantity in seconds ("7.28u" is 7.28 µs, "5m" is 5 ms). Returns seconds, NaN if not a number.
export const microseconds = text => (/[pnuµμmkKMG]\s*$/.test(String(text)) ? quantity(text) : quantity(text) * 1e-6);

// The text of a number as a field shows it, four significant digits and the prefix that keeps 1 … 999 in front: 22e-6 → "22u", 0.03 → "30m".
export function siText(v) {
  if (v === 0) return "0";
  const steps = [[1e9, "G"], [1e6, "M"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "u"], [1e-9, "n"], [1e-12, "p"]];
  const a = Math.abs(v), [scale, prefix] = steps.find(([s]) => a >= s * (1 - 1e-12)) ?? steps[steps.length - 1];
  return String(Number((v / scale).toPrecision(4))) + prefix;
}

// The text a plant field gets so that the design page reads back exactly v (design.js readPlant): siText when it gives v again, else the shortest text that does
// (String, then toExponential, both read by quantity with no prefix: Number(String(v)) is v). The page reads a field that shows the case's value as siText writes it
// as the case's exact number (active), whatever quantity reads in that text ("33u" is 1 ULP off 33e-6): that text is used when v is that number, and only then.
// For a sandbox design restored from its part: 33.333e-6 stays 33.333e-6 (siText would write 33.33u), the case's own 33e-6 shows 33u.
export function fieldText(v, active) {
  const own = siText(active);
  for (const text of [siText(v), String(v), v.toExponential()]) if (text === own ? v === active : quantity(text) === v) return text;
  return String(v);
}

// A list of roots in Hz: numbers (with a prefix) or f@zeta for a pair, separated by spaces or semicolons ("2k 2k", "0; 60k", "5k@0.3"). Returns
// { list } or { error: { key: "empty" | "number" | "zeta", token } }; an empty text is an empty list.
export function rootsList(text) {
  const tokens = String(text).split(/[\s;]+/).map(t => t.replace(/,$/, "")).filter(Boolean), list = [];
  for (const token of tokens) {
    if (ambiguousComma(token)) return { error: { key: "comma", token } };
    const [f, zeta, extra] = token.split("@");
    if (extra !== undefined) return { error: { key: "number", token } };
    const fv = quantity(f);
    if (!Number.isFinite(fv)) return { error: { key: "number", token } };
    if (zeta === undefined) { list.push(fv); continue; }
    const zv = quantity(zeta);
    if (!Number.isFinite(zv)) return { error: { key: "zeta", token } };
    if (!(fv > 0)) return { error: { key: "number", token } };
    list.push({ f: fv, zeta: zv });
  }
  return { list };
}

// Constants of an expression: name=value pairs separated by spaces, semicolons or commas ("K=1k wz=12566"). Returns { vars } or { error: { key: "pair" | "name" | "number" | "reserved", token } }.
export function constants(text) {
  const vars = {};
  for (const token of String(text).split(/[\s;]+|,(?=\s|$)/).filter(Boolean)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(token);
    if (!m) return { error: { key: /=/.test(token) ? "name" : "pair", token } };
    if (m[1] === "s" || m[1] === "pi") return { error: { key: "reserved", token } };
    if (ambiguousComma(m[2])) return { error: { key: "comma", token } };
    const v = quantity(m[2]);
    if (!Number.isFinite(v)) return { error: { key: "number", token } };
    vars[m[1]] = v;
  }
  return { vars };
}

// Where a typed expression went wrong, for the page to word in its language: { code, key (the i18n key), token (what is at the error), pos, length,
// caret (a line of spaces and ^ under the text), args }. The core's message is English; the code is what is mapped. A syntax error at the end of the
// text is "ends early", anywhere else "unexpected".
export function describeExprError(error, text) {
  const pos = Math.max(0, Math.min(error.pos, text.length)), length = Math.max(1, Math.min(error.length || 1, Math.max(1, text.length - pos)));
  const token = text.slice(pos, pos + length);
  let code = error.code;
  if (code === "syntax" && pos >= text.trimEnd().length) code = "ends";
  if (code === "char" && token === ",") code = "comma";
  const shown = text.length > 0 ? text : " ";
  const caret = " ".repeat(Math.min(pos, shown.length)) + "^" + "~".repeat(Math.max(0, Math.min(length, shown.length - pos) - 1));
  return { code, key: "ds.e.err." + code, token, pos, length, caret, args: [token, error.detail?.max ?? error.detail?.name ?? ""] };
}

// The gap between the design view and the verdict at the verdict's crossover f: what the exact sampled plant adds to the averaged one with the delay,
// and what the discretized controller adds to the continuous one, each in dB and degrees; and the margins. Pure numbers for the page's sentence.
export function gapAt(f, plant, controller, cz) {
  const Cs = evalZpk(controller.zpk, { re: 0, im: 2 * Math.PI * f }), Cz = zResponse(cz.zpk, plant.T)(f);
  const P = plant.exactAt(f), Pd = plant.designAt(f);
  const db = v => 20 * Math.log10(Math.hypot(v.re, v.im)), deg = (a, b) => { const d = (Math.atan2(a.im, a.re) - Math.atan2(b.im, b.re)) * 180 / Math.PI; return d - 360 * Math.round(d / 360); };
  return { plantDb: db(P) - db(Pd), plantDeg: deg(P, Pd), controllerDb: db(Cz) - db(Cs), controllerDeg: deg(Cz, Cs) };
}
