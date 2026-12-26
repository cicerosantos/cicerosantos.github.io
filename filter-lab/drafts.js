// The filter lab's limits on what the student types or pastes, and its drafts, with no page in them (tests/filter_lab
// runs this file in node): a text over the limits is refused whole, never cut; every example has a draft of its own,
// kept in localStorage, plus "My filter", an entry no example ever overwrites.
// The stored format is { v: 2, current, amp, drafts: { <id>: { code, fs, b, a, refEdited, knobs } } }: knobs holds only the
// values of the knobs whose call cannot be rewritten (the code holds the others' values, knob-code.js), by name; a draft of before, with the values of
// every knob that was changed, is brought to this by the page when it loads it (the values go into the code); refEdited says that the reference's boxes are the student's. The first version kept one draft,
// { example, code, fs, amp, b, a, refDirty }: it is read once and becomes the draft of that example.
export const MAX_CHARS = 20000;       // characters of the code
export const MAX_LINES = 500;         // lines of the code
export const MAX_LINE = 2000;         // characters of one line
export const MAX_COEFFS_TEXT = 4000;  // characters of a reference box
export const MAX_FS_TEXT = 12;        // characters of the sampling rate box
export const MAX_KNOBS = 8;           // knobs of a code, and so of a draft
export const MAX_KNOB_NAME = 24;      // characters of a knob's name
export const MAX_STORED = 120000;     // characters of code kept in all, over every draft
export const FS_RANGE = [100, 10e6];
export const AMP_RANGE = [0.001, 1];

// "My filter": a place for the student's own code, which no example replaces.
export const MINE = {
  id: "mine",
  title: { en: "My filter", pt: "Meu filtro" },
  fs: 48000,
  code: `-- My filter: define a function filter(x), called
-- for every sample; keep state in local variables.
-- knob() makes a knob and gives its value.
local alpha = knob("alpha", 0.1, 0.01, 1, "", "log")
local y = 0            -- state: the last output

function filter(x)
  y = y + alpha * (x - y)  -- your filter here
  return y
end
`,
  ref: null,
};

// Why a code is refused, or null if it is within the limits: { kind: "chars" | "lines" | "line", limit }.
export function checkCode(text) {
  if (typeof text !== "string") return { kind: "chars", limit: MAX_CHARS };
  if (text.length > MAX_CHARS) return { kind: "chars", limit: MAX_CHARS };
  let lines = 1, start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text.charCodeAt(i) === 10) {
      if (i - start > MAX_LINE) return { kind: "line", limit: MAX_LINE };
      if (i < text.length && ++lines > MAX_LINES) return { kind: "lines", limit: MAX_LINES };
      start = i + 1;
    }
  }
  return null;
}

// Whether a draft differs from its example's { code, fs }: the code or the rate is another, a knob is
// off its initial value, or the reference's boxes were edited (the boxes follow the rate and the knobs until then).
export const isAltered = (draft, base) =>
  draft.code !== base.code || draft.fs !== base.fs || draft.refEdited === true || Object.keys(draft.knobs || {}).length > 0;

const isNumber = (v, [low, high]) => typeof v === "number" && Number.isFinite(v) && v >= low && v <= high;
const isText = (v, max) => typeof v === "string" && v.length <= max;
// the knobs of a draft: up to MAX_KNOBS names, each with a number
export const cleanKnobs = knobs => {
  const out = {};
  if (!knobs || typeof knobs !== "object" || Array.isArray(knobs)) return out;
  for (const name of Object.keys(knobs).slice(0, MAX_KNOBS)) {
    // the rule of the Lua side: at most 24 characters (code points: an emoji is one), no control characters, valid text
    // defined, not assigned: a knob named "__proto__" is a value like any other, kept as an own property, and no prototype is changed
    if (name && [...name].length <= MAX_KNOB_NAME && !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(name) && typeof knobs[name] === "number" && Number.isFinite(knobs[name]))
      Object.defineProperty(out, name, { value: knobs[name], enumerable: true, writable: true, configurable: true });
  }
  return out;
};
// a draft with its reference's texts and no flag (a draft of before) keeps them: it is taken as edited
const clean = (draft, fallbackFs, refEdited) => {
  if (!draft || typeof draft !== "object" || checkCode(draft.code)) return null;
  const b = isText(draft.b, MAX_COEFFS_TEXT) ? draft.b : "", a = isText(draft.a, MAX_COEFFS_TEXT) ? draft.a : "";
  return { code: draft.code, fs: isNumber(draft.fs, FS_RANGE) ? draft.fs : fallbackFs, b, a,
           refEdited: refEdited ?? (draft.refEdited === true || (draft.refEdited === undefined && (b !== "" || a !== ""))), knobs: cleanKnobs(draft.knobs) };
};

// What was kept, as far as it is good: { current (an id of ids or null), amp (or null), phase ("cont", "wrap" or null), drafts }. Whatever has the
// wrong type, is out of range, is over the limits or belongs to no example is dropped; the drafts are kept in the
// order they come while their code stays within MAX_STORED. A text that is not JSON gives nothing.
export function parseStore(text, ids, fallbackFs = {}) {
  const out = { current: null, amp: null, phase: null, drafts: {} };
  let data = null;
  try { data = JSON.parse(text); } catch (error) { return out; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return out;
  const old = data.v === undefined && typeof data.example === "string";   // the first version: one draft
  const drafts = data.v === 2 && data.drafts && typeof data.drafts === "object" && !Array.isArray(data.drafts) ? data.drafts
               : old ? { [data.example]: data } : {};
  let total = 0;
  for (const id of Object.keys(drafts)) {
    if (!ids.includes(id)) continue;
    const draft = clean(drafts[id], fallbackFs[id], old ? data.refDirty === true : undefined);
    if (!draft || total + draft.code.length > MAX_STORED) continue;
    total += draft.code.length;
    out.drafts[id] = draft;
  }
  const current = old ? data.example : data.current;
  if (typeof current === "string" && ids.includes(current)) out.current = current;
  if (isNumber(data.amp, AMP_RANGE)) out.amp = data.amp;
  if (data.phase === "cont" || data.phase === "wrap") out.phase = data.phase;   // the phase chart: continuous, or wrapped to ±180°
  return out;
}

// The text to keep, or null if it is too big (the drafts' code over MAX_STORED).
export function buildStore({ current, amp, phase, drafts }) {
  let total = 0;
  for (const draft of Object.values(drafts)) total += draft.code.length;
  return total > MAX_STORED ? null : JSON.stringify({ v: 2, current, amp, ...(phase ? { phase } : {}), drafts });
}
