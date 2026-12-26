// The control lab's drafts and settings, with no page in them (tests/control_lab/test_page_store.py runs this file in node): every example has a
// draft of its own, kept in localStorage, plus "My controller", which no example overwrites, and the entry for a delivery file the student opened (kept only in the page, never stored). A text over
// the limits (drafts.js of the filter lab: the code's size) is refused whole, never cut.
// The stored format is { v: 1, current, settings, drafts: { <id>: { code, knobs, form } } }: knobs holds only the values the page holds apart (a knob
// whose call cannot be rewritten, or whose number would take the code over the limits; the code holds the others' values, knob-code.js), by name, read
// back as written (form: FORM); a draft of before (no form), with every knob that was changed, is brought to this by the page when it loads it; settings are the duration and the noise's seed, the same for every example. The plant's switches are
// not kept: a visit begins stopped at t = 0, with the plant in its initial state.
// The text is kept per case of the M1 table (m1-case.js): the pages write it under "pcl-control-lab:<caseId>.<casesVersion>" (readScoped, writeScoped), the key of
// before, "pcl-control-lab", being case 0's; this file only reads and writes the text.
// More than one page writes that text: the simulator (every tab of it) and the design page ("Open in the simulator" puts "My controller" there). A page never
// writes its drafts over another's: it remembers the drafts as it last read or wrote them (its base), and before each write it reads the text again and merges
// it draft by draft (mergeDrafts). A draft this page did not change since its base takes the value stored now (another tab's); one that only this page changed
// is this page's; one both changed (a conflict) keeps the stored value, and this page's version stays in the page only, never written and never dropped
// (syncDrafts: the conflict lasts until the student chooses, in the page, to save it as a file, to write it over the stored one, or to take the stored one).
// While a conflict is open the page writes nothing at all (syncDrafts' hold), not even the stored version again: its other changes stay in the page too, until
// no conflict is left. The one write then is the student's choice to write its version over the stored one: that draft alone, over the text read again just
// before (every other stored draft as it is there; the page's other versions stay in it). Nothing is kept apart in storage. A draft that exists only in the
// page (a conflict, a write held back, one storage refused, or the opened file's entry once the student changed it) is asked about before the page leaves it
// (localDrafts) and before a file put in the editor replaces it (control-lab.js). The settings are this page's when it
// changed them, else the stored ones; "current" is the example of the page that writes. LIMIT: the reading and the write are a few statements apart, not
// atomic: another tab's write in between is not seen.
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
    if (d.form === FORM) out.drafts[id].form = FORM;   // kept as it came: a page that writes the drafts it read (design.js) keeps their form
  }
  if (typeof data.current === "string" && ids.includes(data.current) && !UNSTORED.includes(data.current)) out.current = data.current;
  return out;
}

export const UNSTORED = ["file"];   // the entry of an opened delivery file: its code is the file's, and a visit begins from an example, never from a file

// The form of a draft whose knobs are what the page holds apart now ({ ..., form: 2 }): its code and its knobs are read back exactly as written, never
// brought into another form (a value held apart because its number would have taken the code over the limits stays apart when the code has room again:
// the page that wrote it holds it so, and a reading that changed it would take its own write for another tab's). A draft with no form is one of before
// (every knob changed kept apart): the page brings its values into the code once (control-lab.js keptOf).
export const FORM = 2;

// The text to keep, or null if it is too big: over MAX_STORED in all, or with a draft whose code is over the limits of one (checkCode), which parseStore
// would drop on the next reading (refused whole: the page keeps its drafts and says so, never writes one it cannot read back). An entry in UNSTORED is not
// kept; if it is the current one, fallback (the example before it) is. form: every draft is written in the form FORM (the simulator's drafts); else each
// draft is written as given (design.js: the drafts it read, with their form, and its own).
export function buildStore({ current, settings, drafts, fallback = null, form = false }) {
  const kept = Object.fromEntries(Object.entries(drafts).filter(([id]) => !UNSTORED.includes(id)).map(([id, d]) => [id, form ? { code: d.code, knobs: d.knobs ?? {}, form: FORM } : d]));
  let total = 0;
  for (const d of Object.values(kept)) { if (checkCode(d.code)) return null; total += d.code.length; }
  return total > MAX_STORED ? null : JSON.stringify({ v: 1, current: UNSTORED.includes(current) ? fallback : current, settings, drafts: kept });
}

// whether a draft differs from its example: another code, or a knob off its initial value
export const isAltered = (draft, base) => draft.code !== base.code || Object.keys(draft.knobs || {}).length > 0;

const sameKnobs = (a = {}, b = {}) => { const x = Object.entries(a).sort(), y = Object.entries(b).sort(); return x.length === y.length && x.every(([k, v], i) => k === y[i][0] && v === y[i][1]); };
// two drafts are the same: the same code and knobs (null: none, the example's own)
export const sameDraft = (a, b) => (!a && !b) || (!!a && !!b && a.code === b.code && sameKnobs(a.knobs, b.knobs));

// The drafts to store, merged draft by draft: base (this page's drafts as it last read or wrote them), mine (the page's now), theirs (stored now). Returns
// { drafts (to store), adopt: { id: draft or null } (stored values this page takes: it had not changed them), kept: [{ id, draft }] (this page's versions of the
// drafts both changed: syncDrafts keeps them in the page as conflicts), base (the new base, once the drafts are written) }. The entry of an opened file (UNSTORED) is not merged.
export function mergeDrafts({ base = {}, mine = {}, theirs = {} }) {
  const drafts = {}, adopt = {}, kept = [], next = {};
  for (const id of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    if (UNSTORED.includes(id)) continue;
    const b = base[id] ?? null, m = mine[id] ?? null, o = theirs[id] ?? null;
    let r;
    if (sameDraft(m, o)) r = m;
    else if (sameDraft(m, b)) { r = o; adopt[id] = o; }         // this page did not change it: the stored one (another tab's)
    else if (sameDraft(o, b) || !o) r = m;                       // only this page changed it (or the other went back to the example: nothing of it is lost)
    else { r = o; adopt[id] = o; if (m) kept.push({ id, draft: m }); }   // both changed it: the stored one stays, this page's is kept apart
    if (r) { drafts[id] = r; next[id] = r; }
  }
  return { drafts, adopt, kept, base: next };
}

// A write with the conflicts the page holds (conflicts: { id: the stored version the page last saw, which the student has not chosen about }). A draft in
// conflict is not merged: the stored version stays as it is and the page keeps its own (never adopted), even when the page's went back to the example
// (the student typed it back: the page offers no Restore example in a conflict). A conflict ends by itself only when both are the same again, or when the
// stored one went back to the example (this page's is written then: nothing of the other is lost); else the student chooses (the page).
// Returns { drafts (to store), adopt (the stored drafts this page takes: never one in conflict), conflicts (the ones open after this write, each with the stored
// version read now), fresh (the ids that came into conflict with this write), hold (a conflict is open: nothing is written, and the base is held), base (the
// new base once the drafts are written), held (the base when nothing is written, held back or refused: the base of before with what the page took, and the
// stored version of a draft in conflict) }.
export function syncDrafts({ base = {}, mine = {}, theirs = {}, conflicts = {} }) {
  const b = { ...base }, m = { ...mine }, open = {};
  for (const id of Object.keys(conflicts)) {
    if (UNSTORED.includes(id)) continue;
    const own = mine[id] ?? null, other = theirs[id] ?? null;
    if (sameDraft(own, other)) continue;              // the same now: nothing to choose
    if (!other) { delete b[id]; continue; }           // the stored one went back to the example: this page's is the draft, and is written
    open[id] = other; m[id] = other; b[id] = other;   // still both: the stored one stays as it is, and the page keeps its own
  }
  const r = mergeDrafts({ base: b, mine: m, theirs });
  const fresh = [];
  for (const k of r.kept) { open[k.id] = theirs[k.id]; delete r.adopt[k.id]; fresh.push(k.id); }
  const held = { ...b };
  for (const [id, d] of Object.entries(r.adopt)) { if (d) held[id] = d; else delete held[id]; }
  for (const [id, d] of Object.entries(open)) held[id] = d;
  return { drafts: r.drafts, adopt: r.adopt, conflicts: open, fresh, hold: Object.keys(open).length > 0, base: r.base, held };
}

// The drafts that exist only in the page, lost if it goes: the ids whose draft the page holds is not the one stored (stored: the stored drafts, or null when
// storage cannot be read). The entry of an opened file (UNSTORED) is never stored: it is one when the page changed it, i.e. when it is not the file as it was
// opened (opened: { id: that draft }), which the file gives again; an entry with no such draft given is not one.
export function localDrafts(drafts, stored, opened = {}) {
  const ids = Object.keys({ ...drafts, ...(stored || {}) }).filter(id => !UNSTORED.includes(id) && !sameDraft(drafts[id] ?? null, stored ? stored[id] ?? null : null));
  for (const id of UNSTORED) if (drafts[id] && opened[id] && !sameDraft(drafts[id], opened[id])) ids.push(id);
  return ids;
}
