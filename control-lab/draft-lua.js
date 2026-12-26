// The .lua a draft is saved as when the student keeps it apart (a draft in conflict), and its reading back: the same code and the same knobs, never
// a version that runs otherwise. No page in it (tests/control_lab/test_draft_lua.py runs this file in node).
//   recoveryLua(draft)  the file's text for { code, knobs }: the knobs' values go into the code's numbers (knob-code.js); the code is written as it is,
//                       with no line break added (a code of exactly MAX_CHARS characters, or MAX_LINES lines, is read back). When a value cannot go into
//                       the code (a knob whose call cannot be rewritten: knob("K", 1*1, ...)), or the plain code would not come back as it is, one first
//                       line is written before it, a Lua comment the page reads (the envelope):
//                           -- pcl-control-lab draft v1 {"chars":<the code's length>,"hash":"<FNV-1a of it>","knobs":{<name>:<value>,...}}
//                       and the code follows it, exactly (the file still runs as Lua: the line is a comment). A value whose literal would take the
//                       code over the editor's limits (a code of exactly MAX_CHARS characters, 1 → 1.5) is not written in it: it stays apart in the
//                       envelope, so the file is one the reading takes back.
//   readRecovery(text)  null for a file with no envelope (the page reads it as any .lua: parseLua), or { code, knobs } ready to apply: the envelope is
//                       read before parseLua and only as a whole. Its line, its JSON, the keys (exactly chars, hash, knobs), the knobs (names and
//                       values as a draft's, store.js: none dropped, at most MAX_KNOBS), the code's length and hash, and the code's own limits
//                       (checkCode) must all hold, and a value that would take the code over them when written in it stays apart (knobs), the
//                       code as it came; else null, and the page reads the file as plain Lua
//                       (the envelope's line is then a comment of the code, its values readable but not applied).
// When the envelope is written: knobs left apart; a code that begins with the envelope's mark (a student's comment like it: it would be taken for
// one); a code with a carriage return (parseLua turns line breaks into \n); a code that begins with a byte order mark (the browser drops it when it
// reads the file). LIMITS: a code with a control character other than tab and the line breaks is refused by the page's reading (lab-files.js,
// looksBinary), envelope or not; a lone surrogate is written as U+FFFD by the browser (the hash then differs: null). -0 is written as 0. A draft
// whose own code is already over the limits gives a file the reading refuses (the store never keeps one: store.js). Every name the Lua side takes
// comes back, "__proto__" too (cleanKnobs and applyFileKnobs keep own properties).
import { checkCode } from "../filter-lab/drafts.js";
import { cleanKnobs } from "./delivery.js";
import { applyFileKnobs } from "../assets/lua/knob-code.js";

export const MARK = "-- pcl-control-lab draft v";   // what begins an envelope's line, of any version
export const VERSION = 1;
const HEAD = MARK + VERSION + " ";
export const MAX_HEAD = 4096;   // characters of the envelope's line (8 knobs of 24 code points with their values fit many times)

// FNV-1a over the UTF-16 code units, as 8 hex digits: what tells that the code after the envelope is the one written
export function codeHash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

// whether a plain code would come back as it is through the page's reading (readText, then parseLua) without being taken for an envelope
const plainSafe = code => !code.startsWith(MARK) && !code.includes("\r") && !code.startsWith("\ufeff");

// a code the editor and the reading keep (checkCode): what a value going into the code's numbers may give
const withinLimits = code => !checkCode(code);

export function recoveryLua(draft) {
  const w = applyFileKnobs(String(draft?.code ?? ""), cleanKnobs(draft?.knobs), withinLimits);
  const rest = Object.entries(w.rest);
  if (!rest.length && plainSafe(w.code)) return w.code;
  return HEAD + JSON.stringify({ chars: w.code.length, hash: codeHash(w.code), knobs: Object.fromEntries(rest) }) + "\n" + w.code;
}

const plainObject = o => !!o && typeof o === "object" && !Array.isArray(o) && Object.getPrototypeOf(o) === Object.prototype;

export function readRecovery(text) {
  if (typeof text !== "string" || !text.startsWith(MARK)) return null;
  const end = text.indexOf("\n");
  if (end < 0 || end > MAX_HEAD) return null;
  const head = text.slice(0, end);
  if (!head.startsWith(HEAD) || head.includes("\r")) return null;
  let data;
  try { data = JSON.parse(head.slice(HEAD.length)); } catch (error) { return null; }
  if (!plainObject(data) || Object.keys(data).sort().join() !== "chars,hash,knobs") return null;
  const { chars, hash, knobs } = data;
  if (!Number.isInteger(chars) || typeof hash !== "string" || !/^[0-9a-f]{8}$/.test(hash) || !plainObject(knobs)) return null;
  const names = Object.keys(knobs), clean = cleanKnobs(knobs);
  if (Object.keys(clean).length !== names.length || names.some(k => !Object.hasOwn(clean, k) || clean[k] !== knobs[k])) return null;
  const code = text.slice(end + 1);
  if (code.length !== chars || codeHash(code) !== hash || checkCode(code)) return null;
  // the values go into the code's numbers when its calls allow it and the code stays within the limits (a file made by hand); a value that would
  // take it over them stays apart, as written
  const w = applyFileKnobs(code, clean, withinLimits);
  if (checkCode(w.code)) return null;
  return { code: w.code, knobs: w.rest };
}
