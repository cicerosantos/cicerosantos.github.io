// The filter lab's knobs, with no page in them (tests/filter_lab runs this file in node): the numbers of a knob (where
// its pointer is, what a step or a typed text means, how a value is written) and the reading of the declarations the Lua
// side sends back. A knob is { name, initial, min, max, unit, scale ("lin" | "log"), integer, value }.
export const MAX_KNOBS = 8, MAX_NAME = 24, MAX_UNIT = 8;

// The declarations as the prelude wrote them: knobs apart by U+001E, fields by U+001F (name, initial, min, max, unit,
// scale, integer 0/1, current). Anything that does not read as a knob is left out.
export function parseDeclared(text) {
  if (typeof text !== "string" || !text) return [];
  const out = [];
  for (const row of text.split("\u001e").slice(0, MAX_KNOBS)) {
    const [name, initial, min, max, unit, scale, integer, value] = row.split("\u001f");
    const numbers = [initial, min, max, value].map(Number);
    if (!name || numbers.some(v => !Number.isFinite(v)) || (scale !== "lin" && scale !== "log")) continue;
    out.push({ name, initial: numbers[0], min: numbers[1], max: numbers[2], unit: unit ?? "", scale, integer: integer === "1", value: numbers[3] });
  }
  return out;
}

// A knob's position as a fraction of its travel, 0 to 1: linear, or logarithmic (equal ratios, equal travel).
export function fractionOf(knob, value) {
  const v = Math.min(Math.max(value, knob.min), knob.max);
  return knob.scale === "log" ? Math.log(v / knob.min) / Math.log(knob.max / knob.min) : (v - knob.min) / (knob.max - knob.min);
}

// The value at a fraction of the travel, in range and, for an integer knob, whole.
export function valueAt(knob, fraction) {
  const f = Math.min(Math.max(fraction, 0), 1);
  const v = knob.scale === "log" ? knob.min * (knob.max / knob.min) ** f : knob.min + f * (knob.max - knob.min);
  return clamp(knob, v);
}

export function clamp(knob, value) {
  const v = Math.min(Math.max(value, knob.min), knob.max);
  return knob.integer ? Math.min(Math.max(Math.round(v), knob.min), knob.max) : v;
}

// One step from a value, direction +1 or -1: small (an arrow key, 1 % of the travel), large (Page Up and Down, 10 %) or
// fine (Shift, 0.2 %). An integer knob moves by one at least; a log knob moves by the same ratio.
export function step(knob, value, direction, size = "small") {
  const share = { small: 0.01, large: 0.1, fine: 0.002 }[size];
  if (knob.integer) {
    const whole = Math.max(1, Math.round((knob.max - knob.min) * share));
    return clamp(knob, value + direction * whole);
  }
  return valueAt(knob, fractionOf(knob, value) + direction * share);
}

// The unit prefixes of the units a value may be written with: 1.00 kHz, 470 µF
const SI = new Set(["Hz", "s", "F", "H", "Ω", "V", "A", "W"]);
const PREFIXES = [[1e9, "G"], [1e6, "M"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "µ"], [1e-9, "n"], [1e-12, "p"]];

// A value as text: three significant digits (an integer as it is), with an SI prefix for a unit that takes one
// ("1.00 kHz"), else the unit as it is ("0.707", "12 dB"). The minus sign is U+2212.
export function formatValue(value, knob) {
  const text = n => String(n).replace("-", "−");
  if (knob.integer) return text(Math.round(value)) + (knob.unit ? " " + knob.unit : "");
  if (SI.has(knob.unit) && value !== 0) {
    const [scale, prefix] = PREFIXES.find(([s]) => Math.abs(value) >= s * 0.9995) || PREFIXES[PREFIXES.length - 1];
    return text((value / scale).toPrecision(3)) + " " + prefix + knob.unit;
  }
  const plain = text(Number(value.toPrecision(3)));
  return plain + (knob.unit ? " " + knob.unit : "");
}

// What a typed text means for a knob: a number, with a decimal point or comma, an SI prefix and the unit if the unit takes one
// ("1k", "1.5 kHz"); for another unit the letters after the number are ignored. The result is clamped; null if it is not a number.
export function parseText(text, knob, parseTyped) {
  const t = String(text).replace(/[\s  ]/g, "").replace(/−/g, "-").replace(",", ".");
  let v;
  if (SI.has(knob.unit)) v = parseTyped(t);
  else { const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\D*$/i.exec(t); v = m ? Number(m[1]) : NaN; }
  return Number.isFinite(v) ? clamp(knob, v) : null;
}

// The values to send for a panel: the current values by name, in declaration order, for the names that exist.
export const valuesFor = (list, values) => list.filter(k => values.has(k.name)).map(k => [k.name, values.get(k.name)]);

// Whether two lists of knobs have the same panel: same names, ranges, scales and units (a change of the values alone does not
// rebuild the panel).
export const sameShape = (a, b) => a.length === b.length && a.every((k, i) =>
  k.name === b[i].name && k.min === b[i].min && k.max === b[i].max && k.unit === b[i].unit && k.scale === b[i].scale && k.integer === b[i].integer);

// The values that differ from the initial one, by name: what a draft keeps.
export const changedValues = list => Object.fromEntries(list.filter(k => k.value !== k.initial).map(k => [k.name, k.value]));
