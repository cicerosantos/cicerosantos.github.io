// The control lab's drafts and settings, with no page in them (tests/control_lab/test_page_store.py runs this file in node): every example has a
// draft of its own, kept in localStorage, plus "My controller", which no example overwrites, and the entry for a delivery file the student opened (kept only in the page, never stored). A text over
// the limits (drafts.js of the filter lab: the code's size) is refused whole, never cut.
// The stored format is { v: 1, current, settings, drafts: { <id>: { code, knobs } } }: knobs holds only the values that are not the
// initial ones, by name; settings are the duration and the noise's seed, the same for every example. The plant's switches are
// not kept: a visit begins stopped at t = 0, with the plant in its initial state.
import { checkCode } from "../filter-lab/drafts.js";
import { PERIODS, cleanKnobs } from "./delivery.js";

export const MAX_STORED = 120000;   // characters of code kept in all, over every draft
export const DEFAULT_SETTINGS = { periods: 2000, seed: 1 };

// the settings as far as they are good, else the default's, field by field
export function cleanSettings(s) {
  const d = DEFAULT_SETTINGS, o = s && typeof s === "object" ? s : {};
  return { periods: PERIODS.includes(o.periods) ? o.periods : d.periods, seed: Number.isInteger(o.seed) && o.seed >= 0 && o.seed <= 2 ** 32 - 1 ? o.seed : d.seed };
}

// What was kept, as far as it is good: { current (an id of ids or null), settings, drafts }; whatever has the wrong type, is over the
// limits or belongs to no example is dropped. A text that is not JSON gives the defaults.
export function parseStore(text, ids) {
  const out = { current: null, settings: cleanSettings(null), drafts: {} };
  let data = null;
  try { data = JSON.parse(text); } catch (error) { return out; }
  if (!data || typeof data !== "object" || Array.isArray(data) || data.v !== 1) return out;
  out.settings = cleanSettings(data.settings);
  const drafts = data.drafts && typeof data.drafts === "object" && !Array.isArray(data.drafts) ? data.drafts : {};
  let total = 0;
  for (const id of Object.keys(drafts)) {
    const d = drafts[id];
    if (!ids.includes(id) || UNSTORED.includes(id) || !d || typeof d !== "object" || checkCode(d.code) || total + d.code.length > MAX_STORED) continue;
    total += d.code.length;
    out.drafts[id] = { code: d.code, knobs: cleanKnobs(d.knobs) };
  }
  if (typeof data.current === "string" && ids.includes(data.current) && !UNSTORED.includes(data.current)) out.current = data.current;
  return out;
}

export const UNSTORED = ["file"];   // the entry of an opened delivery file: its code is the file's, and a visit begins from an example, never from a file

// The text to keep, or null if it is too big. An entry in UNSTORED is not kept; if it is the current one, fallback (the example before it) is.
export function buildStore({ current, settings, drafts, fallback = null }) {
  const kept = Object.fromEntries(Object.entries(drafts).filter(([id]) => !UNSTORED.includes(id)));
  let total = 0;
  for (const d of Object.values(kept)) total += d.code.length;
  return total > MAX_STORED ? null : JSON.stringify({ v: 1, current: UNSTORED.includes(current) ? fallback : current, settings, drafts: kept });
}

// whether a draft differs from its example: another code, or a knob off its initial value
export const isAltered = (draft, base) => draft.code !== base.code || Object.keys(draft.knobs || {}).length > 0;
