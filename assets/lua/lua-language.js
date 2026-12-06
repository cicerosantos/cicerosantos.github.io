// Lua for the code editor (code-editor.js): the highlighting, the indentation and the folding of blocks. It is a StreamLanguage of
// CodeMirror with a tokenizer of its own (the package's legacy Lua mode reads `a-b` and `math.pi` as one word), written for the
// Lua 5.4 the labs run: long brackets, `//`, `::labels::`, hexadecimal floats. The names the labs' sandbox gives the student
// (core.lua, the preludes) are coloured as the environment's: the lab passes the names its prelude adds (`knob`, `fs`, ...).
//   luaSupport(names)  the extensions: the language, its folding and what it tells the indentation and the brackets
//   blockRanges(state) Map of line number -> { from, to }: the block that opens on that line and closes on a later one (tested in node)
import { StreamLanguage, foldService, ensureSyntaxTree, syntaxTree } from "../vendor/codemirror-6.44.2/codemirror.min.js";

const KEYWORDS = new Set(["and", "break", "do", "else", "elseif", "end", "for", "function", "goto", "if", "in", "local", "not", "or",
  "repeat", "return", "then", "until", "while"]);
const ATOMS = new Set(["true", "false", "nil"]);
const OPENERS = new Set(["function", "if", "do", "repeat"]);   // closed by end (until, for repeat); `for` and `while` open with their `do`
// what core.lua gives the student (REAL, LIBS), with the members of the libraries
const GLOBALS = new Set(["assert", "error", "ipairs", "next", "pairs", "pcall", "select", "tonumber", "tostring", "type", "xpcall",
  "rawequal", "rawlen", "rawget", "rawset", "setmetatable", "getmetatable", "_VERSION"]);
const MEMBERS = {
  math: ["abs", "acos", "asin", "atan", "ceil", "cos", "deg", "exp", "floor", "fmod", "huge", "log", "max", "maxinteger", "min",
    "mininteger", "modf", "pi", "rad", "random", "randomseed", "sin", "sqrt", "tan", "tointeger", "type", "ult"],
  string: ["byte", "char", "find", "format", "gmatch", "gsub", "len", "lower", "match", "pack", "packsize", "rep", "reverse", "sub",
    "unpack", "upper"],
  table: ["concat", "insert", "move", "pack", "remove", "sort", "unpack"],
};
const LIBRARIES = Object.fromEntries(Object.entries(MEMBERS).map(([name, list]) => [name, new Set(list)]));
const CLOSING_LINE = /^(?:end|until|else|elseif)\b|^[)\]}]/;   // a line that starts by closing (or continuing) a block goes one level out

const startState = () => ({ line: 0, stack: [], mode: null, prev: "", owner: null, naming: false });
const copyState = s => ({ ...s, stack: s.stack.slice() });
const opens = state => state.stack.push(state.line);
const closes = state => state.stack.pop();   // an `end` with nothing open is the interpreter's error to report, not the editor's

// the rest of a string or a long bracket that goes on from an earlier line
function inside(stream, state) {
  const mode = state.mode;
  if (mode.long !== undefined) {
    while (!stream.eol()) {
      if (stream.next() === "]" && stream.match(new RegExp(`^={${mode.long}}\\]`))) { state.mode = null; break; }
    }
  } else {
    let escaped = false;
    if (mode.skip) {   // after \z at the end of a line: the spaces and line breaks go on being skipped, however many lines they take
      stream.eatSpace();
      if (stream.eol()) return mode.style;
      state.mode = { ...mode, skip: false };
    }
    while (!stream.eol()) {
      const ch = stream.next();
      if (escaped) { escaped = false; if (ch === "z") { stream.eatSpace(); if (stream.eol()) { state.mode = { ...mode, skip: true }; return mode.style; } } }   // \z skips the spaces and line breaks after it: the string goes on
      else if (ch === "\\") escaped = true;
      else if (ch === mode.quote) { state.mode = null; return mode.style; }
    }
    if (!escaped) state.mode = null;   // a quoted string ends with its line, unless the line ends with a backslash
  }
  return mode.style;
}
const longBracket = (stream, state, style) => {   // the opening bracket [=*[ is under the stream's position
  const level = stream.match(/^=*/)[0].length;
  stream.next();
  state.mode = { long: level, style };
  return inside(stream, state);
};

function token(stream, state) {
  if (stream.sol()) state.line++;
  if (state.mode) return inside(stream, state);
  if (stream.eatSpace()) return null;
  const ch = stream.next();
  let style, prev = ch, owner = null;
  if (ch === "-" && stream.eat("-")) {
    style = "comment";
    if (stream.peek() === "[" && stream.match(/^\[=*\[/, false)) { stream.next(); style = longBracket(stream, state, "comment"); }
    else stream.skipToEnd();
    prev = "";
  } else if (ch === '"' || ch === "'") {
    state.mode = { quote: ch, style: "string" };
    style = inside(stream, state);
    prev = "";
  } else if (ch === "[" && stream.match(/^=*\[/, false)) {
    style = longBracket(stream, state, "string");
    prev = "";
  } else if (/\d/.test(ch) || (ch === "." && /\d/.test(stream.peek() || ""))) {
    stream.backUp(1);
    stream.match(/^0[xX][0-9a-fA-F]*\.?[0-9a-fA-F]*(?:[pP][+-]?\d+)?/) || stream.match(/^\d*\.?\d*(?:[eE][+-]?\d+)?/);
    style = "number";
    prev = "";
  } else if (/[A-Za-z_]/.test(ch)) {
    stream.eatWhile(/\w/);
    ({ style, prev, owner } = word(stream, state, stream.current()));
  } else if (ch === ".") {
    if (stream.match(/^\.?\.?/)[0]) { style = "operator"; prev = "op"; }   // .. and ...
    else { style = "punctuation"; owner = state.prev === "word" ? state.owner : null; }   // math.pi: the owner stays
  } else if ("([{".includes(ch)) { opens(state); style = "punctuation"; state.naming = false; }
  else if (")]}".includes(ch)) { closes(state); style = "punctuation"; }
  else if (",;:".includes(ch)) {
    if (ch === ":" && stream.eat(":")) style = "operator";   // ::label::
    else style = "punctuation";
  } else {
    stream.match(/^(?:\/|<|>|=)/);   // //, <<, >>, ==, <=, >=
    if (ch === "~") stream.eat("=");
    style = "operator";
  }
  state.prev = prev;
  state.owner = owner;
  return style;
}

// the style of a name and what the next token needs to know of it
function word(stream, state, text) {
  if (ATOMS.has(text)) return { style: "atom", prev: "word" };
  if (KEYWORDS.has(text)) {
    if (OPENERS.has(text)) opens(state);
    else if (text === "end" || text === "until") closes(state);
    if (text === "function") state.naming = true;
    return { style: "keyword", prev: "keyword" };
  }
  const afterDot = state.prev === "." || state.prev === ":";
  const calls = !!stream.match(/^\s*\(/, false);
  let style = "variableName", owner = null;
  if (state.naming) style = "variableName.function";   // function a.b:c(
  else if (afterDot) {
    if (state.owner && LIBRARIES[state.owner]?.has(text)) style = "variableName.standard";
    else style = calls ? "variableName.function" : "propertyName";
  } else if (LIBRARIES[text]) { style = "variableName.standard"; owner = text; }
  else if (GLOBALS.has(text) || state.names.has(text)) style = "variableName.standard";
  else if (calls) style = "variableName.function";
  return { style, prev: "word", owner };
}

// distinct lines with something open: `f(function()` opens two things on one line and indents once
function depthOf(stack) {
  let depth = 0;
  for (let i = 0; i < stack.length; i++) if (i === 0 || stack[i] !== stack[i - 1]) depth++;
  return depth;
}

function parser(names) {
  const known = new Set(names);
  return {
    name: "lua",
    startState: () => ({ ...startState(), names: known }),
    copyState,
    token,
    blankLine: state => { state.line++; },
    indent(state, textAfter, cx) {
      if (state.mode) return null;   // inside a long string or comment: the line is left as typed
      return cx.unit * Math.max(0, depthOf(state.stack) - (CLOSING_LINE.test(textAfter.trimStart()) ? 1 : 0));
    },
    mergeTokens: false,
    languageData: {
      indentOnInput: /^\s*(?:end|until|else|elseif|\)|\]|\})$/,
      commentTokens: { line: "--", block: { open: "--[[", close: "]]" } },
      closeBrackets: { brackets: ["(", "[", "{", '"', "'"] },
    },
  };
}

// ---- folding: function…end, if…end, do…end (for, while), repeat…until and {…}, found on the tokens (never on words in strings or comments)
const cache = new WeakMap();   // syntax tree -> its ranges
export function blockRanges(state) {
  const tree = ensureSyntaxTree(state, state.doc.length, 200) || syntaxTree(state);
  let found = cache.get(tree);
  if (found) return found;
  found = new Map();
  const doc = state.doc, stack = [];
  const close = (kinds, at) => {
    const top = stack[stack.length - 1];
    if (!top || !kinds.includes(top.kind)) return;   // unbalanced code: no fold, never a wrong one
    stack.pop();
    const first = doc.lineAt(top.at), last = doc.lineAt(at);
    const old = found.get(first.number);
    if (last.number > first.number && (!old || at > old.to)) found.set(first.number, { from: first.to, to: at });   // the outermost block of the line
  };
  tree.iterate({
    enter(node) {
      if (node.name === "keyword") {
        const text = doc.sliceString(node.from, node.to);
        if (OPENERS.has(text)) stack.push({ kind: text, at: node.from });
        else if (text === "end") close(["function", "if", "do"], node.from);
        else if (text === "until") close(["repeat"], node.from);
      } else if (node.name === "punctuation") {
        const text = doc.sliceString(node.from, node.to);
        if (text === "{") stack.push({ kind: "{", at: node.from });
        else if (text === "}") close(["{"], node.from);
      }
    },
  });
  cache.set(tree, found);
  return found;
}

export function luaSupport(names = []) {
  return [StreamLanguage.define(parser(names)), foldService.of((state, lineStart) => blockRanges(state).get(state.doc.lineAt(lineStart).number) ?? null)];
}
