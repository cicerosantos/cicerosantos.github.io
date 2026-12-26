// The knobs in the student's text, with no page in it (tests/filter_lab/test_knob_code.py runs this file in node; the filter lab and the control
// lab share it): finds the call knob("Name", value, min, max, ...) of a Lua code and the number written as its value, and rewrites that number.
// Turning a knob writes its value into the code, so the code holds it (a saved .lua reproduces the simulation or the measurement).
// A call can be rewritten only if the name is a string literal that appears in exactly one call outside comments and strings, and the second
// argument is a numeric literal (a sign allowed): `knob("K", 2 * 3, ...)`, a name that is not a literal and a second call of the same name are not.
// The text is read as Lua reads it: `--` comments, `--[[ ]]` and `--[==[ ]==]` long comments, quoted strings and long strings are skipped.

const isIdStart = c => /[A-Za-z_]/.test(c);
const isIdChar = c => /\w/.test(c);
const SPACE = /\s/;

// the opening of a long bracket at i ("[[", "[==["): { open, close }, or null
function longBracket(code, i) {
  const m = /^\[(=*)\[/.exec(code.slice(i, i + 40));
  return m ? { open: m[0], close: "]" + m[1] + "]" } : null;
}
// the index after the long bracket that opens at i (the end of the text if it never closes)
function afterLong(code, i, bracket) {
  const end = code.indexOf(bracket.close, i + bracket.open.length);
  return end < 0 ? code.length : end + bracket.close.length;
}
// the index after the comment that begins at i (a line's or a long one)
function afterComment(code, i) {
  const bracket = longBracket(code, i + 2);
  if (bracket) return afterLong(code, i + 2, bracket);
  const end = code.indexOf("\n", i);
  return end < 0 ? code.length : end + 1;
}
// the index after the quoted string that begins at i (a line break, or the end of the text, ends an unclosed one)
function afterString(code, i) {
  const quote = code[i];
  let j = i + 1;
  while (j < code.length && code[j] !== quote && code[j] !== "\n") j += code[j] === "\\" ? 2 : 1;
  return code[j] === quote ? j + 1 : j;
}
// the next index at or after i that is not a space or a comment
function skip(code, i) {
  for (;;) {
    while (i < code.length && SPACE.test(code[i])) i++;
    if (code[i] === "-" && code[i + 1] === "-") i = afterComment(code, i);
    else return i;
  }
}

// A quoted string with no escape at i: { text, end }, or null
function plainString(code, i) {
  if (code[i] !== '"' && code[i] !== "'") return null;
  const end = afterString(code, i);
  if (code[end - 1] !== code[i] || end - i < 2) return null;
  const text = code.slice(i + 1, end - 1);
  return text.includes("\\") ? null : { text, end };
}

const NUMBER = /([+-]?)\s*((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/y;
// A numeric literal at i that is the whole argument (a comma or the closing parenthesis follows): { from, to, text, value, end }, or null. A sign
// belongs to the literal; `0x10`, `1/3`, `-x` and a number followed by an operator are not literals.
function literal(code, i) {
  NUMBER.lastIndex = i;
  const m = NUMBER.exec(code);
  if (!m) return null;
  const end = skip(code, NUMBER.lastIndex);
  if (code[end] !== "," && code[end] !== ")") return null;
  return { from: i, to: NUMBER.lastIndex, text: m[0], value: (m[1] === "-" ? -1 : 1) * Number(m[2]), end };
}
const isInteger = text => /^[+-]?\s*\d+$/.test(text);
// Whether the second argument, starting at i (after its comma) and not a literal, is an expression in sight (`2*1`, `x`): not when it is missing (a comma,
// the closing parenthesis, or the end of the text follows, a comment that runs to the end included), nor a number with only spaces and comments after it
// to the end of the text (a literal cut short, or its comma hidden for a while by a long comment opened after it).
function expressionAt(code, i) {
  const at = skip(code, i);
  if (at >= code.length || code[at] === "," || code[at] === ")") return false;
  NUMBER.lastIndex = at;
  return !(NUMBER.exec(code) && skip(code, NUMBER.lastIndex) >= code.length);
}

// Every call of knob(...) with a literal name, in order: { name, from, to, text, value, min, max, integer, expression }. from/to/text: the second argument's
// literal (null when it is not one); min and max (numbers, or null) are the literals of the third and fourth; integer: what the Lua side makes
// of them (all three integers and a linear scale), or null when the scale is not a literal and so it is not known; expression: expressionAt.
function calls(code) {
  const out = [];
  let i = 0;
  const n = code.length;
  while (i < n) {
    const c = code[i];
    if (c === "-" && code[i + 1] === "-") { i = afterComment(code, i); continue; }
    if (c === '"' || c === "'") { i = afterString(code, i); continue; }
    if (c === "[") { const b = longBracket(code, i); if (b) { i = afterLong(code, i, b); continue; } }
    if (/\d/.test(c)) { while (i < n && /[\w.]/.test(code[i])) i++; continue; }   // 1e5, 0x1F: not a name
    if (!isIdStart(c)) { i++; continue; }
    let j = i + 1;
    while (j < n && isIdChar(code[j])) j++;
    if (code.slice(i, j) === "knob" && !member(code, i)) { const call = readCall(code, j); if (call) out.push(call); }
    i = j;
  }
  return out;
}
// whether the name at i is a field (a.knob, a:knob), not the function; `..` is a concatenation
function member(code, i) {
  let p = i - 1;
  while (p >= 0 && SPACE.test(code[p])) p--;
  return code[p] === ":" || (code[p] === "." && code[p - 1] !== ".");
}
function readCall(code, after) {
  let k = skip(code, after);
  if (code[k] !== "(") return null;
  const name = plainString(code, skip(code, k + 1));
  if (!name) return null;
  // expression: the second argument is in sight and is not a literal (expressionAt); false when it is a literal, missing or out of sight
  // arg: where the second argument begins (after its comma), or -1 when there is no comma
  const call = { name: name.text, from: -1, to: -1, text: null, value: null, min: null, max: null, integer: null, expression: false, arg: -1 };
  k = skip(code, name.end);
  if (code[k] !== ",") return call;
  call.arg = k + 1;
  const value = literal(code, skip(code, k + 1));
  if (!value) { call.expression = expressionAt(code, k + 1); return call; }
  Object.assign(call, { from: value.from, to: value.to, text: value.text, value: value.value });
  // the range, then the unit and the scale: only to know the range and whether the knob is an integer
  let next = value.end;
  const range = [];
  for (let a = 0; a < 2 && code[next] === ","; a++) {
    const lit = literal(code, skip(code, next + 1));
    if (!lit) break;
    range.push(lit);
    next = lit.end;
  }
  if (range.length < 2) return call;
  [call.min, call.max] = [range[0].value, range[1].value];
  let scale = "lin";
  if (code[next] === ",") {   // the unit: a string or nil; then the scale: a string
    let p = skip(code, next + 1);
    const unit = plainString(code, p) || (/^nil\b/.test(code.slice(p, p + 4)) ? { end: p + 3 } : null);
    scale = null;
    if (unit) {
      p = skip(code, unit.end);
      if (code[p] === ")") scale = "lin";
      else if (code[p] === ",") scale = plainString(code, skip(code, p + 1))?.text ?? null;
    }
  }
  call.integer = scale === null ? null : scale === "lin" && isInteger(value.text) && isInteger(code.slice(range[0].from, range[0].to)) && isInteger(code.slice(range[1].from, range[1].to));
  return call;
}

// The knobs of a code that can be rewritten, by name: { from, to, text, value, min, max, integer } of the second argument's literal. A name that
// is in no call, in more than one, or whose second argument is not a literal is not in the map.
export function knobLiterals(code) {
  const seen = new Map();
  for (const call of calls(String(code))) seen.set(call.name, seen.has(call.name) ? null : call);
  const out = new Map();
  for (const [name, call] of seen) if (call && call.text !== null) { const { from, to, text, value, min, max, integer } = call; out.set(name, { from, to, text, value, min, max, integer }); }
  return out;
}
// The names of the calls whose second argument is an expression in sight (`2*1`, even after a comment): the knob is declared, but not by a number of the
// code. A call whose second argument is missing, cut short by the end of the text, or hidden by a comment that runs to the end of the text is not one.
export function knobExpressions(code) {
  const out = new Set();
  for (const call of calls(String(code))) if (call.expression) out.add(call.name);
  return out;
}
// The tokens of the argument that begins at i, as one text: up to the comma or the closing parenthesis that ends it (one inside parentheses, brackets,
// braces or a string does not), or the end of the text. Spaces and comments are not tokens, so `2*1`, `2 * 1` and `2 --[[x]] *1` are the same text, and
// `1` and `1.0` are not (a number keeps its own text). A token is a number, a name, a string or long string as written, or an operator ("..", "==").
const OPERATORS = ["...", "..", "==", "~=", "<=", ">=", "//", "::", "<<", ">>"];
function argumentText(code, i) {
  const tokens = [];
  let depth = 0;
  for (;;) {
    i = skip(code, i);
    if (i >= code.length) break;
    const c = code[i];
    if (depth === 0 && (c === "," || c === ")")) break;
    let j;
    if (c === '"' || c === "'") j = afterString(code, i);
    else if (c === "[" && longBracket(code, i)) j = afterLong(code, i, longBracket(code, i));
    else if (/\d/.test(c) || (c === "." && /\d/.test(code[i + 1] ?? ""))) {
      const exponent = /^0[xX]/.test(code.slice(i, i + 2)) ? /[pP]/ : /[eE]/;
      j = i + 1;
      while (j < code.length && (/[\w.]/.test(code[j]) || (/[+-]/.test(code[j]) && exponent.test(code[j - 1])))) j++;
    } else if (isIdStart(c)) { j = i + 1; while (j < code.length && isIdChar(code[j])) j++; }
    else {
      j = i + (OPERATORS.find(op => code.startsWith(op, i))?.length ?? 1);
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);   // a stray "]" or "}" opens nothing to close
    }
    tokens.push(code.slice(i, j));
    i = j;
  }
  return tokens.join(" ");
}
// The second argument of each knob whose value is in sight, by name: { ref, literal }. ref: its tokens as one text (argumentText), the same for the same
// argument whatever spaces and comments are around it; literal: whether it is a numeric literal (knobLiterals). In sight: a literal, or an expression
// (knobExpressions); a name in more than one call, or whose second argument is missing, cut short or hidden to the end of the text, is not in the map.
export function knobArguments(code) {
  code = String(code);
  const seen = new Map();
  for (const call of calls(code)) seen.set(call.name, seen.has(call.name) ? null : call);
  const out = new Map();
  for (const [name, call] of seen) {
    if (!call || call.arg < 0 || (call.text === null && !call.expression)) continue;
    out.set(name, { ref: argumentText(code, call.arg), literal: call.text !== null });
  }
  return out;
}
// The literal of one knob's value, or null
export const findKnobLiteral = (code, name) => knobLiterals(code).get(name) ?? null;

// The number of a literal's text
export function literalValue(text) {
  const m = /^([+-]?)\s*(.*)$/s.exec(text);
  return m ? (m[1] === "-" ? -1 : 1) * Number(m[2]) : NaN;
}

// A value as a Lua literal, in the notation of the literal it replaces: exponent form stays exponent form (1.5e-6 → 2.2e-6) and a float written
// with a point stays one (4.0 → 5.0: an integer would make the knob an integer knob). When the value is the one of `base` (the example's own
// literal) or of `current`, that text is returned as it is, so going back to a value restores the same text.
export function formatLiteral(value, current, base = null) {
  if (!Number.isFinite(value)) return current;
  for (const text of [base, current]) if (typeof text === "string" && literalValue(text) === value) return text;
  if (/[eE]/.test(current)) {
    const [mantissa, exponent] = value.toExponential().split("e");
    return `${mantissa}${/[E]/.test(current) ? "E" : "e"}${exponent.startsWith("+") && !/[eE]\+/.test(current) ? exponent.slice(1) : exponent}`;
  }
  const text = String(value);
  return /\./.test(current) && !/[.eE]/.test(text) ? text + ".0" : text;
}

// The code with the knob's value literal replaced by `text`, or null if the call cannot be rewritten
export function setKnobLiteral(code, name, text) {
  const found = findKnobLiteral(code, name);
  return found ? code.slice(0, found.from) + text + code.slice(found.to) : null;
}

// The values a file carries (by name) written into the literals of its code, each kept in the range the call states and whole for an integer knob;
// { code, rest }: the new code, and the values of the knobs that cannot be rewritten (the range is not literal either, or the call is not one) as
// they came, for the page to hold apart. accept(code), when given, says whether a code may be the result (the editor's limits: a longer literal can
// take a code of exactly MAX_CHARS over it): a value whose rewriting gives a code it refuses is not written, its literal keeps its text and the value
// goes to rest as it came, like one that cannot be rewritten. Each value is tried in turn on the code the ones before left. Every name is kept as an
// own property of rest, "__proto__" too.
export function applyFileKnobs(code, knobs, accept = () => true) {
  const rest = {};
  const hold = (name, value) => Object.defineProperty(rest, name, { value, enumerable: true, writable: true, configurable: true });
  for (const [name, value] of Object.entries(knobs || {})) {
    const found = findKnobLiteral(code, name);
    if (!found || found.min === null || found.max === null || found.integer === null || !Number.isFinite(value)) { hold(name, value); continue; }
    let v = Math.min(Math.max(value, found.min), found.max);
    if (found.integer) v = Math.min(Math.max(Math.round(v), found.min), found.max);
    const next = code.slice(0, found.from) + formatLiteral(v, found.text) + code.slice(found.to);
    if (next !== code && !accept(next)) { hold(name, value); continue; }
    code = next;
  }
  return { code, rest };
}
