// The M1 delivery file on a page (all three pages of the module mount it): the list of the three parts (what each is, how old, where it comes from, whether it is
// older than the form, what the teacher's check of it said), the buttons that save the file and start a new one, and the common header of the printed sheets.
// The parts are kept one key each (m1-store.js) and put together by m1-delivery.js; this file is the DOM and the words (i18n.js, m1.* keys). A page gives it its own
// part when the part is complete and current (offer), tells it that a file was opened (opened) and what its own check said (checked); it never runs another page's
// engine: the other parts are listed, with a link to the page that checks them.
// An opened file is the whole set: the parts it lacks are not kept from before, so one student's parts never mix with another's on a shared computer; the list says
// where each part comes from (the file's name, or this browser) and a set of both is said.
// Parts that exist only in this page. A part storage refuses (full, from the start or since) leaves the one stored before as it was and is HELD in this page over
// it, as a part of that set only: the set stored in a scope has an id (SET), new each time a set replaces it (a file opened, a new file) and made by the first
// write that goes through when the set has none. A held part is the set's while that id and the part stored under its name are still what they were when it was
// refused; with no id (none could be written) it is the set's only while nothing of the set (its id, its three parts) changed at all: no id is ever taken as the
// same set. Once that no longer holds (another tab opened a file, started a new one, kept or removed a part), it is APART: not in the list, not in the M1 file
// saved here, shown with its own buttons (save it in a file of its own, as often as needed; add it to the set now stored; discard it). Only the student's action
// stores, exports or discards it, and every action that writes or saves first reads the set again: when it is no longer the one the panel shows (another tab's
// change whose storage event has not come yet), nothing is done, the panel shows the set as it is and the student chooses again (what is written must be what the
// student saw). The same holds over a question to the student (ask): what the question was made of (the stored case, the set shown and the set of the scope the
// action changes) is read again after the answer, and any change stops the action. A part the page offers (offer) after the student's action began (a run of
// the analyzer or the simulator: mark, taken when the student acted, before any wait of the page) goes into the set only if the set has not changed since,
// by another tab or by a decision of the student here (a part added, kept again, a new set, a file opened: each one makes the runs asked before late); else
// it is kept apart, with its buttons, and the panel says so. The page's own parts offered in turn (one run after another) do not make each other late.
// LIMIT: localStorage has no compare-and-set across tabs. These writes read the set again just before them: a part put into the set (offered, kept again,
// added, each part of an opened file), a check's result (with the checks, and only for the part it checked) and the clearing of a new set; an opened file's
// checks are compared with the set's id only when the opening could write one (another tab's new set or file gives another id), with the whole set when it
// could not. A saved M1 file (its download) comes right after a last reading of the set too. That leaves a window of a few statements, not none: another
// tab's write that lands in it is not seen, and the two sets can mix. The others are not compared with the set right before them: an opened file's clearing
// and new id (they come right after canOpen, which reads the set shown again; after its question, the scope the file goes to as well, but with no question
// only the set shown, not another scope the file goes to), the stored case and the list of temporary scopes. Outside those windows, what the panel shows
// and what it compares with come from one reading of the set (load: its id and its three parts, each key once); the checks are read after it, apart, and
// tied to the parts by their file. Nothing here is atomic across tabs.
// CONTENTION (F5 of the seventh review of R7: a part another tab made in that window was written over, lost): each write of the set above runs inside a
// short claim of this panel's own (claim/release, synchronous, never across a question to the student): the panel writes its INTENT key (one per panel, the
// time in it), then reads the other panels' intents; another live one (younger than INTENT_LIFE) and nothing is claimed: the action is not done, as when the
// set has changed (a part goes apart with its buttons, never dropped; the panel shows the set and says so). Claimed, the set is read again (moved, stale) and
// written; the intent is removed at the end (finally). Two panels that claim at once may both give up, never both write, as far as the browser makes one
// tab's write of its intent seen by the other's reading after it (localStorage promises no order across tabs: this narrows the window, it does not close it).
// A panel that died inside a claim leaves an intent the others ignore once it is INTENT_LIFE old. With no room for the intent, the others' are still read and
// the action goes on. Claimed: a part kept (offer, "Try again to keep it", each part of an opened file), a part apart added, a new set, an opened file (all
// of opened, from the plan's case on) and a check's result; canOpen also says no while another panel's intent is live. Not claimed: the M1 file saved (it
// writes nothing), a page's own file entered (enter: the temporary scope's clearing), the stored case and the list of temporary scopes.
// A storage event never stores nor drops a part of the page. Leaving the scope
// (another case, a file of another case, the way back from a file, the simulator) or a new set asks first when the page holds such parts, and says they are lost.
// A part of an opened file that cannot be kept removes the old one, as the parts the file lacks are. Without storage (blocked: none, or it cannot be read) the
// parts live in this page only: the student opens the M1 file first, the page keeps its parts, and saving puts this page's part in it, the fallback the panel says.
// Then every part of the page (in the list or apart) exists in this page only, and every way out and every new set asks about all of them.
// What a check said is kept as data ({ ok, kind, data }) and worded here, in the page's language, whichever page made it.
// The case (m1-case.js). The panel is on one scope: the case the page is on (the stored one, or case 0), whose parts and checks it reads and writes, or the temporary
// scope of an opened file of another case (or of a mixed old envelope), which is that file's own (its identity in the key). A part offered by the page for another case
// than the scope's is not kept (it could only be a page showing a file of another case). Opening a file follows m1-case.js openPlan, told by the identity of what is
// opened (m1-delivery.js openIdentity: an envelope's own case): with no case stored the file's case is adopted; with one stored a file of another case, and a mixed
// envelope always, go to their temporary scope and the stored case's parts and checks are not touched. caseNotes() gives the sheet's data about the case
// (m1-delivery.js caseWarnings), which the panel and the sheet say in words, with the teacher's optional expected case and semester's dates (kept for the tab, in
// sessionStorage, so they follow the teacher over the three pages).
// A check is tied to the file it checks: opened() gives a token ({ id, scope, hash }) that the page hands back with its result (checked); a result whose file is no
// longer the one the panel holds (another file opened in this tab or in another on the same scope while the check ran) is not recorded, and the panel says so. The
// id is the envelope's whole identity, exact (m1-delivery.js envelopeIdentity: its version, its created, each part's file, savedAt and hash, with no hash of them), so
// two files that differ in a date only are two files, whatever their short keys (envelopeKey, the parts' "from" and the temporary scope's name) say; the part the
// page checks is compared exactly too (partKey). The page keeps the token with the run it starts for the file (its worker's request), so a late answer of a run started for another file is
// never handed in with the token of the one open now.
import { t, num, LOCALE, labHref } from "/assets/pcl/i18n.js";
import { el } from "/assets/notes/widgets/common.js";
import { download } from "/assets/lua/lab-files.js";
import { LAB_VERSION } from "./delivery.js";
import { PARTS, PAGES, build, idOf, envelopeKey, envelopeIdentity, partKey, missing, plantNotes, ageOf, fromFile, ownParts, mismatched, sources, fitMatch, fileNameOf, partIdentity, caseWarnings, strictTime, strictDate } from "./m1-delivery.js";
import { createStore, cleanEntry, MAX_ENTRY } from "./m1-store.js";
import { CASES, CASES_VERSION, hasCase } from "./cases.js";
import { DEFAULT_CASE, CASE_KEY, VIEW_KEY, VIEWS, scopeOf, scopeTag, sameCase, sameScope, readScoped, writeScoped, removeScoped, storedCase, setStoredCase, openPlan, switchCase, enterCase } from "./m1-case.js";
import { KEY } from "./m1-store.js";

export const CHECKS = "pcl-m1-checks";   // { id (exact), key (short), name, at, created, lab, parts: { name: { ok, kind, data, hash } } }: what the pages said about the file opened last (per scope)
const DRAFTS = "pcl-control-lab";        // the simulator's drafts (control-lab.js STORE): kept per scope too, so a temporary scope's go with it
export const SET = "pcl-m1-set";         // per scope: the id of the set of parts stored there, new each time a set replaces it (an opened file, a new file)
export const TEACHER = "pcl-m1-teacher";   // sessionStorage: { expected, start, end }, the texts of the teacher's fields
const REFRESH = 1500;            // ms between two looks at whether a part is older than its form
const LAPSE = 1000;              // ms after which a way out the student authorized (leaving) and the browser did not take lapses: the browser asks again
export const INTENT = "pcl-m1-intent:";   // + the panel's own id: the time (ms) a panel began a write of the set (CONTENTION above); not scoped
const INTENT_LIFE = 5000;        // ms after which another panel's intent is taken as left by a panel that died inside its claim (a claim lasts a few statements)
const stored = () => { try { return window.localStorage; } catch (error) { return null; } };
// the stored case as stored (its text), for a question's before and after; null when it cannot be read
const caseText = storage => { try { return storage ? storage.getItem(CASE_KEY) : null; } catch (error) { return null; } };
// a storage the page can read (blocked: none, or reading throws); whether it has room is another question (m1-store.js available, and each write)
const readable = storage => { if (!storage) return false; try { storage.getItem(KEY("probe")); return true; } catch (error) { return false; } };
const ageText = a => (a.unit === "now" || a.unit === "unknown" ? t("m1.age." + a.unit) : t("m1.age." + a.unit, a.n));
const hzText = f => (f >= 1e3 ? `${num(String(Number((f / 1e3).toPrecision(4))))} kHz` : `${num(String(Number(f.toPrecision(4))))} Hz`);
const whatText = key => key.split(".").map(k => t("m1.design.what." + k)).join(" ");
// a date as the files write it (strictTime: a time with its zone); "?" for one that is not (a number, a day that does not exist), never read as another date
const when = iso => { const at = strictTime(iso); return Number.isNaN(at) ? "?" : new Date(at).toLocaleString(LOCALE); };

// The design part in a line, for the panel: where the plant is from, the controller in short and the verdict's phase margin ("2p2z, k = 0.2311"); null for a file that is not a design part's
export function designLine(file) {
  const c = file && file.controller, v = file && file.margins && file.margins.verdict, src = file && file.plant && file.plant.source;
  if (!c || !src) return null;
  const n = x => { const v = Number(x); return Number.isFinite(v) ? num(String(Number(v.toPrecision(4)))) : String(x); };
  const ctl = c.entry === "forms" ? `${c.forms.form}, ` + Object.entries(c.forms.values).filter(([k]) => (c.forms.form === "2p2z" ? k === "k" : true)).map(([k, x]) => `${k} = ${n(x)}`).join(", ")
    : t("m1.design.ctl." + c.entry);
  return t("m1.design.line", t("m1.design.src." + src), ctl, v && Number.isFinite(v.pm) ? `${num(v.pm.toFixed(1))}°` : "—");
}
// What a check said, in words: c = { ok, kind: "design" | "analyzer" | "simulator" | "unfinished", data, hash (the part's recorded plant hash is not the computed one) }
export function checkText(c) {
  let text;
  if (c.hash && (c.matched ?? c.ok) && c.kind !== "unfinished") return t("m1.check.hash");   // what was checked matched: only the hash is wrong, and only the hash is said
  if (c.kind === "unfinished") text = t("m1.check.unfinished");
  else if (c.ok) text = t(c.kind === "design" ? "m1.design.match" : "m1.check.ok");
  else if (c.kind === "design") text = c.data.error ? t("m1.design.fail") : t("m1.design.differ", c.data.differ.map(whatText).join(", "));
  else if (c.kind === "analyzer") {
    const d = c.data, problems = [];
    if (d.count) problems.push(t("an.file.differ.count"));
    else if (d.points.length) problems.push(t("an.file.differ.points", d.points.map(p => `${hzText(p.f)} (${p.what.map(w => t("an.file.what." + w)).join(", ")})`).join(", ")));
    if (d.failed) problems.push(t("m1.check.fitfailed"));
    else if (d.fit.length) problems.push(t("an.file.differ.fit", d.fit.map(k => t("an.file.fit." + k)).join(", ")));
    text = t("m1.check.differ", problems.join("; "));
  } else text = t("m1.check.differ", c.data.differ.map(k => t("ctl.metric.name." + k)).join(", "));
  return text + (c.hash ? " · " + t("m1.check.hash") : "");
}

// The teacher's fields (texts) as caseWarnings takes them: { options: { expected, semesterStart, semesterEnd }, bad: [what is ignored: "expected", "date", "order"] }
export function teacherOptions({ expected = "", start = "", end = "" } = {}) {
  const options = {}, bad = [];
  const n = String(expected).trim();
  if (n) { if (/^\d{1,2}$/.test(n) && hasCase(Number(n))) options.expected = Number(n); else bad.push("expected"); }
  const day = v => (v && !Number.isNaN(strictDate(v)) ? v : null), a = day(start), b = day(end);
  if ((start && !a) || (end && !b)) bad.push("date");
  if (a && b && strictDate(a) > strictDate(b)) bad.push("order");
  else { if (a) options.semesterStart = a; if (b) options.semesterEnd = b; }
  return { options, bad };
}
// What caseWarnings said (m1-delivery.js), in words: [{ ok, text }]
export function caseLines(result) {
  const part = n => (n === "envelope" ? t("m1.warn.envelope") : t("m1.part." + n)), parts = list => list.map(part).join(", ");
  const caseName = n => (n === null ? t("m1.warn.nocase") : t("m1.warn.casename", n));
  const items = list => list.map(d => t("m1.warn.date.item", part(d.part), t("m1.warn.field." + d.field), d.at)).join("; ");
  const say = w => {
    switch (w.kind) {
      case "expected": return t("m1.warn.expected", w.expected, w.cases.map(caseName).join(", "));
      case "mixed": return t("m1.warn.mixed", Object.entries(w.cases).map(([n, c]) => t("m1.warn.partcase", part(n), c)).join("; "));
      case "version": return t("m1.warn.version", w.parts.map(n => t("m1.warn.version.item", part(n), w.versions[n])).join(", "), w.current ?? CASES_VERSION);
      case "dates": return t("m1.warn.dates", w.from ? w.from.slice(0, 10) : "…", w.to ? w.to.slice(0, 10) : "…", items(w.dates));
      case "badDates": return t("m1.warn.badDates", items(w.dates));
      case "plantCase": return t("m1.warn.plantCase." + w.via, part(w.part), w.caseId, w.plantCase);
      default: return t("m1.warn." + w.kind, parts(w.parts));   // case0, legacy, invalid
    }
  };
  const out = result.warnings.map(w => ({ ok: false, text: say(w) }));
  if (result.match === true && Object.keys(result.cases).length) out.unshift({ ok: true, text: t("m1.warn.match", result.expected) });
  return out;
}

// The case a page starts on (each of the three calls it before building itself): ?case=N read once, stored (asking first when the case's scope holds parts) and taken off
// the address; then the stored case, or case 0. { caseId, casesVersion, query, taken } (m1-case.js enterCase).
export function startCase(storage = stored(), where = window.location, history = window.history) {
  let blocked = false, moved = false;
  const confirm = (from, to) => {
    if (!createStore(storage).available()) { blocked = true; return false; }
    // the stored case is read again after the answer: another tab that changed it meanwhile stops the link's change (taken.moved, said by the case's banner)
    const before = caseText(storage);
    if (!window.confirm(t("m1.case.switch", from, to))) return false;
    if (caseText(storage) !== before) { moved = true; return false; }
    return true;
  };
  const start = enterCase({ storage, location: where, history, hasParts: s => Object.keys(createStore(storage, s).all()).length > 0, confirm });
  // A failed write probe before the question is a storage failure, not a refusal by the student.
  if (blocked) start.taken = { ok: false, changed: true, asked: false };
  if (moved) start.taken = { ok: false, changed: false, asked: true, moved: true };
  return start;
}
// The checks kept in a scope, as far as they are good: { id, parts, ... } or the empty ones
export function readChecks(storage, scope) {
  try { const c = JSON.parse(readScoped(storage, CHECKS, scope)); if (c && typeof c.id === "string" && c.parts && typeof c.parts === "object" && !Array.isArray(c.parts)) return c; } catch (error) { /* none */ }
  return { id: null, parts: {} };
}
// The temporary scopes kept (VIEW_KEY), the newest first
export function readViews(storage) {
  try { const v = JSON.parse(storage.getItem(VIEW_KEY)); if (Array.isArray(v)) return v.filter(x => x && typeof x.tag === "string"); } catch (error) { /* none */ }
  return [];
}
// A temporary scope is in use (name: the file's): it goes first in the list, and the scopes past the last VIEWS are removed with every key they hold
function remember(storage, scope, name) {
  if (!storage || !scope.view) return;
  const tag = scopeTag(scope), list = readViews(storage).filter(x => x.tag !== tag);
  list.unshift({ tag, caseId: scope.caseId, casesVersion: scope.casesVersion, key: scope.key, name: typeof name === "string" ? name.slice(0, 80) : null, at: new Date().toISOString() });
  for (const old of list.splice(VIEWS)) {
    const s = { caseId: old.caseId ?? null, casesVersion: old.casesVersion ?? null, view: true, key: old.key ?? "-" };
    if (scopeTag(s) !== old.tag) continue;   // not one this file wrote: left alone
    for (const base of [...PARTS.map(KEY), CHECKS, DRAFTS, SET]) removeScoped(storage, base, s);
  }
  try { storage.setItem(VIEW_KEY, JSON.stringify(list)); } catch (error) { /* none */ }
}

// host: the element the panel is drawn in; page: "design" | "analyzer" | "simulator"; current(): what this page's form holds now (a text), to tell a part older than it;
// scope: the case the page is on ({ caseId, casesVersion }, m1-case.js activeCase; default case 0); storage: a localStorage (default the window's)
export function mountM1({ host, page, current, scope: start = DEFAULT_CASE, storage = stored() }) {
  let scope = scopeOf(start, !!start.view), store = createStore(storage, scope);
  // Storage the page can read. A browser whose storage is full is one (a part it refuses is held, below), even when it was full when the page opened: only a
  // storage that is not there or cannot be read is blocked.
  const usable = readable(storage);
  // storage with no room when the page opened, and no write of this page gone through since: the page says how to work with no room (m1.blocked)
  let roomless = usable && !store.available();
  let parts = {}, checks = { id: null, parts: {} }, message = "", messageKind = "";
  // held: the parts storage refused, by name: { entry, over, set }, kept in this page as parts of the set storage holds (over: the text stored for that name
  // then, null for none; set: the set's id then, SET, or null when none could be written). away: the parts of this page that are no longer the set's
  // ([{ n, name, entry, exported }], n a number of their own for their buttons): never stored, saved with a set or dropped but by the student's action.
  // seen: the set as the panel last read it (its id and its three parts, as stored), with this page's own writes since put in it (never read again: a write
  // of another tab that lands right after one of this page's is a change the next comparison sees): what every action that writes or saves compares first.
  // epoch: counts the sets the panel has shown, one more each time the set shown is another or another tab changed it (load) and each time a decision of the
  // student here changed it (a file opened, a new one, another scope, a part added or kept again: bump). The page's own part offered keeps it, so that one run
  // after another goes in. mark() gives it to an action whose part comes later (offer): a run asked before any of these changes is late.
  // why of a part apart: "full" (storage refused it, then the set changed), "moved" (the set changed while the page made or kept it) or "busy" (no lock) or "replaced" (the
  // student added another part of its name to the set).
  let held = {}, away = [], serial = 0, seen = null, epoch = 0, leaving = false, lapse = 0;
  const setOf = () => readScoped(storage, SET, scope);
  // a scope's set as stored, each key read once: [its id, its three parts] (texts, null for none); as a text, snapOf (the panel's own scope's: snapshot)
  const readSet = s => [readScoped(storage, SET, s), ...PARTS.map(n => readScoped(storage, KEY(n), s))];
  const snapOf = s => (usable ? JSON.stringify(readSet(s)) : null);
  const snapshot = () => snapOf(scope);
  // a part's entry from its stored text, as the store reads one (m1-store.js get); null for none or one that is not good
  const entryOf = text => { if (typeof text !== "string" || text.length > MAX_ENTRY) return null; try { return cleanEntry(JSON.parse(text)); } catch (error) { return null; } };
  // another tab changed the set since the panel last read it (its storage event has not come yet, or has just come)
  const moved = () => usable && snapshot() !== seen;
  // what a question to the student is made of: the stored case, the set shown and the sets of the scopes the action changes (others), as stored now; on the
  // simulator's page, the drafts of those scopes too (the page writes them after the question: control-lab.js, the file opened)
  const draftsOf = s => (page === "simulator" ? [readScoped(storage, DRAFTS, s)] : []);
  const look = others => (usable ? JSON.stringify([caseText(storage), snapshot(), ...draftsOf(scope), ...others.flatMap(s => [snapOf(s), ...draftsOf(s)])]) : null);
  // this page wrote into the set it showed: seen takes what it wrote ([slot, text]: 0 the id, 1 to 3 the parts), with nothing read again
  const SLOT = Object.fromEntries(PARTS.map((n, i) => [n, i + 1]));
  const seenOf = () => (seen === null ? [null, null, null, null] : JSON.parse(seen));
  const own = (...changes) => { const a = seenOf(); for (const [slot, text] of changes) a[slot] = text; seen = JSON.stringify(a); };
  // a new set in the scope: a new id, or none when it cannot be written (then no part of before is told as this one's: its id was one); the id, or null
  const newSet = () => {
    const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
    if (writeScoped(storage, SET, scope, id)) return id;
    removeScoped(storage, SET, scope);
    return null;
  };
  // the set emptied and a new one begun (a new set, a file opened, the temporary scope entered): its id, or null; seen is that empty set
  const emptied = () => { store.clear(); const id = newSet(); seen = JSON.stringify([id, null, null, null]); return id; };
  // the set's id for a part kept over it: one is made first when the set shown has none (one stored before this key), so that another tab's new set is told from it
  const ownSet = () => { const id = seenOf()[0]; return id === null ? newSet() : id; };
  // A part of this page was written (text) into the set shown (compared just before): the set gets an id when it has none, which the parts held here with no id
  // take (the set is the one they were refused over: nothing changed since). A part another tab holds with no id goes apart there, the set having changed under it.
  const wrote = (name, text) => {
    roomless = false;
    const id = ownSet();
    for (const u of Object.values(held)) if (u.set === null) u.set = id;
    own([0, id], [SLOT[name], text]);
  };
  // the parts held here whose set another tab replaced, or whose part it stored or removed (any change, for a part held with no id), since: apart from now on.
  // texts: the set as load read it (readSet), the same reading as the list's and seen's
  const detach = texts => {
    const id = texts[0];
    for (const name of PARTS) {
      const u = held[name];
      if (u && (u.set === null || id !== u.set || texts[SLOT[name]] !== u.over)) { away.push({ n: ++serial, name, entry: u.entry, exported: false, why: "full" }); delete held[name]; }
    }
  };
  // The set as stored now, with the parts held here over it; a change since the panel last read it takes the held parts that are no longer the set's apart. One
  // reading of the set's four keys makes all three: what the panel compares with (seen), the held parts kept or put apart (detach) and the list (parts), so the
  // list is always the set seen says (never a part another tab wrote between two readings, with seen the set before it: what is saved or written is what the
  // student saw). With storage blocked the parts are this page's own, in memory, and stay.
  const load = () => {
    if (usable) {
      const texts = readSet(scope), now = JSON.stringify(texts);
      if (now !== seen) { detach(texts); seen = now; epoch++; }
      parts = {};
      for (const name of PARTS) { const e = entryOf(texts[SLOT[name]]); if (e) parts[name] = e; }
      for (const [name, u] of Object.entries(held)) parts[name] = u.entry;
    }
    checks = readChecks(storage, scope);
  };
  // The parts that exist only in this page, [{ name, entry }]: the held and the apart ones; with storage blocked, every part of the list and the apart ones.
  const pageOnly = () => [...(usable ? PARTS.filter(n => held[n]).map(n => ({ name: n, entry: held[n].entry })) : PARTS.filter(n => parts[n]).map(n => ({ name: n, entry: parts[n] }))),
    ...away.map(a => ({ name: a.name, entry: a.entry }))];
  // a decision of the student here changed the set: the runs asked before it are late (offer)
  const bump = () => { epoch++; };
  // CONTENTION (above): this panel's intent key, the claims under way (nested: keep inside the loop of "Try again", of an opened file), another panel's live intent
  const me = INTENT + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  let claims = 0;
  const others = () => {
    if (!usable) return false;
    try {
      const n = storage.length;
      for (let i = 0; i < n; i++) {
        const k = storage.key(i);
        if (typeof k !== "string" || !k.startsWith(INTENT) || k === me) continue;
        const at = Number(storage.getItem(k));
        if (Number.isFinite(at) && Math.abs(Date.now() - at) < INTENT_LIFE) return true;
      }
    } catch (error) { /* the keys cannot be listed: none seen */ }
    return false;
  };
  // whether this panel may write the set now: its intent written first, then the others' read; another live one and nothing is claimed (its own removed)
  const claim = () => {
    if (!usable) return true;
    if (claims > 0) { claims++; return true; }
    try { storage.setItem(me, String(Date.now())); } catch (error) { /* no room for it: the others' are still read */ }
    if (others()) { try { storage.removeItem(me); } catch (error) { /* none */ } return false; }
    claims = 1;
    return true;
  };
  const release = () => { if (claims > 0 && --claims === 0) { try { storage.removeItem(me); } catch (error) { /* none */ } } };
  // f inside a claim; busy() when another panel is writing the set (nothing done by this one)
  const claimed = (f, busy) => { if (!claim()) return busy(); try { return f(); } finally { release(); } };
  // A Web Lock covers one synchronous action, including the page's continuation. Never queue
  // a student's decision behind another tab. Even an uncontested grant takes a task, so
  // compare the click's state again (a storage event may have refreshed seen by then).
  let pending = false, inside = false;
  const exclusive = (action, targets = [], refused = unavailable(), watchForm = true, capture = look) => {
    if (!usable || inside) return action();
    let locks;
    try { locks = window.navigator?.locks; } catch { return refused("retry"); }
    if (!locks?.request) return action();
    if (pending) return refused();
    const before = capture(targets), generation = epoch, local = serial, inputs = watchForm && current();
    pending = true;
    const run = lock => {
      const valid = lock && generation === epoch && local === serial && before === capture(targets) &&
        (!watchForm || inputs === current());
      pending = false;
      if (!valid) return refused(lock ? "retry" : "busy");
      inside = true;
      try { return action(); } finally { inside = false; }
    };
    const failed = error => {
      const waiting = pending;
      pending = false;
      console.error(error);
      // Never repeat a callback that may already have written.
      try { return waiting ? refused("retry") : unavailable()("retry"); } catch (failure) { console.error(failure); }
    };
    try {
      return locks.request("pcl-m1", { mode: "exclusive", ifAvailable: true }, run).catch(failed);
    } catch (error) { return failed(error); }
  };
  const itemText = x => `${t("m1.part." + x.name)} (${x.entry.from ? t("m1.from", x.entry.fromName || "?") : t("m1.local.made")})`;
  const localText = list => t("m1.local", list.map(itemText).join("; "));
  const saveChecks = () => writeScoped(storage, CHECKS, scope, JSON.stringify(checks));
  // the panel goes to another scope: its parts and checks are that scope's; the parts of this page only go (the caller asked first: canOpen, canEnter, switchCase)
  const enter = next => { if (sameScope(next, scope)) return; scope = next; store = createStore(storage, scope); held = {}; away = []; parts = {}; seen = null; bump(); load(); };
  // a part of this page put apart (why: "full" or "moved"), never dropped
  const putApart = (name, entry, why) => { away.push({ n: ++serial, name, entry, exported: false, why }); };
  load();
  const session = () => { try { return window.sessionStorage ?? null; } catch (error) { return null; } };
  const teacher = { expected: "", start: "", end: "" };
  try { const kept = JSON.parse(session().getItem(TEACHER)); for (const k of Object.keys(teacher)) if (typeof kept[k] === "string") teacher[k] = kept[k]; } catch (error) { /* none */ }

  const list = el("ul", { class: "m1-list" }), notes = el("div", { class: "m1-notes" }), msg = el("p", { class: "m1-msg", role: "status" });
  // Separate from msg so completing the pending action cannot erase the refusal.
  const refusal = el("p", { id: "m1-open-refused", class: "m1-warn m1-msg", role: "alert" });
  refusal.hidden = true;
  const save = el("button", { type: "button", id: "m1-save", class: "quiet", text: t("m1.save") });
  const fresh = el("button", { type: "button", id: "m1-new", class: "quiet", text: t("m1.new") });
  // the parts kept in this page only: the held ones (the notice and "Try again to keep it") and the apart ones (the notice, and a row each with its buttons). Built
  // once, and a row once for its part, so that a button keeps its focus over the panel's refresh.
  const fullText = el("p", { class: "m1-help m1-warn" }), apartText = el("p", { class: "m1-help m1-warn" });
  const retry = el("button", { type: "button", id: "m1-retry", class: "quiet", text: t("m1.apart.keep") });
  const awayList = el("ul", { class: "m1-list m1-apart-list" });
  const apartBox = el("div", { class: "m1-apart" }, fullText, el("div", { class: "m1-actions" }, retry), apartText, awayList);
  const awayRows = new Map();   // n -> { node, text } of a part apart
  let listed = "";              // the parts apart the list shows (their n)
  const dates = [];
  const field = (key, name, attrs) => {
    const input = el("input", { id: "m1-teacher-" + key, autocomplete: "off", ...attrs });
    input.value = teacher[key];
    if (attrs.type === "date") {
      // Invalid or incomplete native dates have an empty value and need not fire input while it stays empty.
      dates.push(input);
      input.addEventListener("keyup", render);
      input.addEventListener("blur", render);
    }
    input.addEventListener("input", () => {
      teacher[key] = input.value;
      try { session().setItem(TEACHER, JSON.stringify(teacher)); } catch (error) { /* kept in the page only */ }
      render();
    });
    return el("label", { class: "m1-field" }, el("span", { text: t(name) }), input);
  };
  const teacherBad = el("p", { class: "m1-help m1-warn", role: "status" });
  const check = el("details", { class: "m1-teacher" }, el("summary", { text: t("m1.teacher") }), el("p", { class: "m1-help", text: t("m1.teacher.help") }),
    el("div", { class: "m1-fields" }, field("expected", "m1.teacher.expected", { type: "text", inputmode: "numeric", maxlength: 2 }),
      field("start", "m1.teacher.start", { type: "date" }), field("end", "m1.teacher.end", { type: "date" })), teacherBad);
  check.open = Object.values(teacher).some(Boolean);
  host.replaceChildren(el("h2", { id: "m1-h", text: t("m1.title") }), el("p", { class: "m1-help", text: t("m1.intro") }), list, notes, apartBox, el("div", { class: "m1-actions" }, save, fresh), msg, refusal, check);
  host.setAttribute("aria-labelledby", "m1-h");

  const older = (name, e) => name === page && e.inputs !== null && current() !== e.inputs;
  const checkOf = (name, e) => (e.from && checks.key === e.from ? checks.parts[name] ?? null : null);
  const shown = (name, e) => { const c = checkOf(name, e); return c && { ...c, matched: c.ok, ok: c.ok && !c.hash }; };
  // what the set says about its case; the envelope's own date goes in when the set is an opened file's
  const about = options => caseWarnings(parts, { created: checks.id && PARTS.some(n => parts[n] && parts[n].from === checks.key) ? checks.created ?? null : null, ...options });
  // the notes about the set, for the panel and the sheet
  function setNotes(cls) {
    const n = plantNotes(parts), s = sources(parts), bad = mismatched(parts), out = [], onFit = parts.design && parts.design.file && parts.design.file.plant && parts.design.file.plant.source === "fit";
    // a design on the analyzer's fit is for another plant than the lab's by construction: what the set says is whether the fit is the analyzer part's, not the sandbox note
    if (onFit) out.push(el("p", { class: cls, text: t({ same: "m1.fit.same", differs: "m1.fit.differs", othercase: "m1.fit.othercase" }[fitMatch(parts)] ?? (parts.analyzer ? "m1.fit.nofit" : "m1.fit.nopart")) }));
    else if (n.sandbox) out.push(el("p", { class: cls, text: t("m1.plant.sandbox") }));
    if (n.mixed.length) out.push(el("p", { class: cls + " m1-warn", text: t("m1.plant.mixed", n.mixed.map(x => t("m1.part." + x)).join(", ")) }));
    if (bad.length) out.push(el("p", { class: cls + " m1-warn", text: t("m1.hash.bad", bad.map(x => t("m1.part." + x)).join(", ")) }));
    if (s.files.length && s.own) out.push(el("p", { class: cls + " m1-warn", text: t("m1.origin.mixed", s.files.join(", ")) }));
    else if (s.files.length > 1) out.push(el("p", { class: cls + " m1-warn", text: t("m1.origin.files", s.files.join(", ")) }));
    for (const line of caseLines(about(teacherOptions(teacher).options))) out.push(el("p", { class: cls + (line.ok ? " m1-match" : " m1-warn"), text: line.text }));
    return out;
  }
  function render() {
    list.replaceChildren(...PARTS.map(name => {
      const e = parts[name], bits = [];
      const label = name === page ? el("strong", { text: t("m1.part." + name) + " (" + t("m1.here") + ")" }) : el("a", { href: labHref(PAGES[name]), text: t("m1.part." + name) });
      if (!e) bits.push(el("span", { class: "m1-missing", text: t("m1.missing") }));
      else {
        bits.push(el("span", { text: t("m1.saved", ageText(ageOf(e.savedAt))) }));
        bits.push(el("span", { text: e.from ? t("m1.from", e.fromName || "?") : t("m1.own") }));
        const line = name === "design" ? designLine(e.file) : null;
        if (line) bits.push(el("span", { class: "m1-line", text: line }));
        if (older(name, e)) bits.push(el("span", { class: "m1-older", text: t("m1.older") }));
        if (held[name] && held[name].entry === e) bits.push(el("span", { class: "m1-older", text: t("m1.unsaved") }));
        if (e.from) {
          const c = shown(name, e);
          if (c) bits.push(el("span", { class: c.ok ? "m1-ok" : "m1-bad", text: (c.ok ? "✓ " : "✗ ") + checkText(c) }));
          else bits.push(el("span", { class: "m1-pending", text: t(name === page ? "m1.pending.here" : "m1.pending") }));
        }
      }
      return el("li", {}, label, ...bits.flatMap((b, i) => [i ? " · " : " — ", b]));
    }));
    const out = setNotes("m1-help");
    const here = Object.keys(held).length > 0;
    // no storage, or no room since the page opened and no part held to say it by
    if (!usable || (roomless && !here)) out.push(el("p", { class: "m1-help m1-warn", text: t("m1.blocked") }));
    out.push(el("p", { class: "m1-help", text: Object.keys(parts).length ? t("m1.id", idOf(parts)) : t("m1.none") }));
    notes.replaceChildren(...out);
    const set = (node, text) => { if (node.textContent !== text) node.textContent = text; node.hidden = !text; };
    set(fullText, here ? t("m1.full") : "");
    retry.hidden = !here;
    // why each part is apart: storage refused it first ("full"), the set changed while the page made or kept it ("moved"), another was added in its place ("replaced")
    const apartOf = why => [...new Set(away.filter(a => (a.why ?? "full") === why).map(a => t("m1.part." + a.name)))].join(", ");
    set(apartText, [["full", "m1.apart.other"], ["moved", "m1.apart.moved"], ["busy", "m1.apart.busy"], ["replaced", "m1.apart.replaced"]].map(([why, key]) => (apartOf(why) ? t(key, apartOf(why)) : "")).filter(Boolean).join(" "));
    const nodes = away.map(row), keys = away.map(a => a.n).join(",");
    if (keys !== listed) {   // the rows change only when the parts apart do: a button keeps its focus
      awayList.replaceChildren(...nodes);
      listed = keys;
      for (const n of awayRows.keys()) if (!away.some(a => a.n === n)) awayRows.delete(n);
    }
    awayList.hidden = !away.length;
    apartBox.hidden = !here && !away.length;
    const { bad } = teacherOptions(teacher);
    if (!bad.includes("date") && dates.some(input => input.validity?.badInput)) bad.push("date");
    const wrong = bad.map(k => t("m1.teacher.bad." + k, CASES.length - 1)).join(" ");
    if (teacherBad.textContent !== wrong) teacherBad.textContent = wrong;   // a live region: written only when it changes
    teacherBad.hidden = !wrong;
    msg.textContent = message; msg.className = "m1-msg " + messageKind; msg.hidden = !message;
  }
  // A part kept: in memory, and in storage if it can be. When it cannot (the panel says it), this one is held in the page over what storage holds: the part
  // stored before stays as it was, or (drop: a part of an opened file, whose set replaces the old one) is removed, never left to be read with the file's other
  // parts. The caller has read the set first (it is the one shown), and it is read again just before the write (the window of the LIMIT above, as small as it can
  // be): changed by another tab in between, nothing is written and the part is put apart (null; the caller loads the set and says so). A part held here
  // under that name stays held: the caller's load (detach) puts it apart when it is no longer the set's, as when the change is seen before keep (the same
  // rule at both readings); it is never dropped for the part refused. Whether it was stored.
  // Only offer can encounter a busy claim here. Retry and open already own it.
  const keep = (name, e, drop = false) => {
    parts[name] = e;
    if (!usable) return false;
    const apart = () => { if (!held[name] || held[name].entry !== e) putApart(name, e, "moved"); return null; };
    return claimed(() => {
      if (moved()) return apart();
      if (store.put(name, e)) { delete held[name]; wrote(name, JSON.stringify(e)); return true; }
      if (drop) store.remove(name);
      const over = drop ? null : seenOf()[SLOT[name]], set = ownSet();
      held[name] = { entry: e, over, set };
      own([0, set], [SLOT[name], over]);
      return false;
    }, () => "busy");
  };
  // Another tab changed the set since the panel last showed it: nothing is done; the panel shows the set as it is now (a part held here that is no longer the
  // set's goes apart) and the student chooses again. Whether it had.
  const stale = () => {
    if (!moved()) return false;
    load();
    message = t("m1.set.changed"); messageKind = "warn";
    render();
    return true;
  };
  const warnRefusal = text => {
    load(); message = text; messageKind = "warn"; render();
    if (msg.style) msg.style.scrollMarginBlock = "0.5rem";
    msg.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };
  // A refused Web Lock alone says nothing about changes in another tab.
  const unavailable = (value, generation = epoch) => (reason = "busy") => {
    // A storage event may already have loaded the new set into seen.
    const changed = generation !== epoch || moved();
    warnRefusal(t(changed ? "m1.set.changed" : reason === "retry" ? "m1.set.retry" : "m1.set.busy"));
    return value;
  };
  // A question to the student before an action that changes the scopes `others` (and the stored case, or the set shown): what the question was made of is read
  // again after the answer, and a change (another tab, while the student answered) stops the action; the panel shows what is stored now and says so. true: go
  // on; false: the student said no; null: stopped by a change. Every question of the panel before a write goes through here. before: what the question was made
  // of, read by the caller before it wrote the question (else now); the set shown is compared too (seen), so a change between the panel's last reading and
  // the question stops the action as well.
  let stopped = false;   // the last question was stopped by a change (switchCase tells its caller)
  const ask = (text, others = [], before = look(others)) => {
    stopped = false;
    if (!window.confirm(text)) return false;
    if (look(others) === before && !moved()) return true;
    stopped = true;
    load();
    message = t("m1.asked.changed"); messageKind = "warn";
    render();
    return null;
  };
  // The file of a set of parts, downloaded: build reads it back (m1-delivery.js), so a set that would not open again (parts of more than one case, from a mixed
  // old file) is not saved; case 0, the course's public example and not a student's delivery, is asked about first. Whether it was saved (else the message says why).
  const download1 = set => {
    let text, caseId;
    try {
      text = build(set, { lab: LAB_VERSION, caseId: scope.caseId ?? undefined, casesVersion: scope.casesVersion ?? undefined });
      caseId = JSON.parse(text).caseId;   // the envelope's own case (not the stored one: a teacher may be on the temporary scope of a file)
    } catch (error) { message = t("m1.save.incoherent"); messageKind = "bad"; return false; }
    if (caseId === 0) {
      const go = ask(t("m1.save.case0.confirm"));   // the question waits for the student, and another tab may change the set meanwhile
      if (go === false) { message = t("m1.save.case0.cancelled"); messageKind = "warn"; }
      if (go !== true) return false;
    }
    if (stale()) return false;   // read again just before the download
    download(fileNameOf(caseId), "application/json", text);
    return true;
  };
  // The M1 file of the set the list shows: read again first, so that what is saved is the set stored now, as the student sees it (never a part held here with a
  // set another tab has put since, nor a set the list no longer shows).
  save.addEventListener("click", () => {
    if (pending) return unavailable()();
    if (stale()) return;
    if (!Object.keys(parts).length) { message = t("m1.save.none"); messageKind = "bad"; render(); return; }
    if (!download1(parts)) { render(); return; }
    const gone = missing(parts);
    message = gone.length ? t("m1.save.some", Object.keys(parts).length, gone.map(x => t("m1.part." + x)).join(", ")) : t("m1.save.all");
    messageKind = gone.length ? "warn" : "ok";
    render();
  });
  // The parts held here, stored now in the set they were refused over, which the list shows (read again first); one that storage still refuses stays held.
  // A part stored is the student's decision: the runs asked before it are late (bump).
  // The whole loop is one claim (CONTENTION): no other panel's set lands between two of its parts.
  retry.addEventListener("click", () => {
    if (!usable || !Object.keys(held).length) return;
    exclusive(() => claimed(retryHeld, unavailable()));
  });
  const retryHeld = () => {
    if (stale()) return;
    let changed = false, kept = false;
    for (const [name, u] of Object.entries(held)) {
      const r = keep(name, u.entry);
      if (r === null) changed = true;   // the set changed just before a write: the rest are not written
      if (r === true) kept = true;
    }
    if (kept) bump();
    load();
    if (changed) { message = t("m1.set.changed"); messageKind = "warn"; render(); return; }
    const still = Object.keys(held).length > 0;
    message = t(still ? "m1.apart.still" : "m1.apart.kept"); messageKind = still ? "warn" : "ok";
    render();
  };
  // A part apart, by the student's choice on its row. Each reads the set again first when it writes or saves.
  const find = n => away.find(a => a.n === n) ?? null;
  // added to the set the list shows, where it replaces the part of its name (said in the notice); a part held here under that name goes apart in its place,
  // never dropped. With no room it stays apart, as it was. With storage blocked the set is the page's own list: the part of that name there goes apart in
  // its place. The student's decision: the runs asked before it are late (bump).
  const addApart = n => {
    const a = find(n);
    if (!a) return;
    if (usable) { exclusive(() => find(n) === a && claimed(() => addStored(a), unavailable())); return; }
    const before = parts[a.name];
    away = away.filter(x => x !== a);
    if (before) putApart(a.name, before, "replaced");
    parts[a.name] = a.entry;
    bump();
    message = t("m1.apart.added"); messageKind = "ok";
    render();
  };
  // the same with storage, inside a claim (CONTENTION): read again, then written; the part stays apart when another panel is writing the set
  const addStored = a => {
    if (stale()) return;
    if (!store.put(a.name, a.entry)) { message = t("m1.apart.addfull"); messageKind = "warn"; render(); return; }
    away = away.filter(x => x !== a);
    const before = held[a.name];
    if (before) { delete held[a.name]; putApart(a.name, before.entry, "replaced"); }
    wrote(a.name, JSON.stringify(a.entry));
    bump();
    load();
    message = t("m1.apart.added"); messageKind = "ok";
    render();
  };
  // saved in a file of its own (the set stored is not touched), as often as the student wants: it stays in the page until the student discards or adds it
  const exportApart = n => {
    const a = find(n);
    if (!a || stale()) return;
    if (!download1({ [a.name]: a.entry })) { render(); return; }
    a.exported = true;
    message = t("m1.apart.saved", itemText(a)); messageKind = "ok";
    render();
  };
  // discarded, asked first: it exists in this page only
  const dropApart = n => {
    const a = find(n);
    if (!a || !window.confirm(t("m1.apart.drop.confirm", itemText(a)))) return;
    away = away.filter(x => x !== a);
    message = t("m1.apart.dropped", itemText(a)); messageKind = "ok";
    render();
  };
  // the row of a part apart: what it is, and its buttons (named with it for assistive technology)
  function row(a) {
    let r = awayRows.get(a.n);
    if (!r) {
      const text = el("span", { id: "m1-apart-text-" + a.n });
      const button = (kind, key, act) => el("button", { type: "button", id: `m1-apart-${kind}-${a.n}`, class: "quiet", "aria-describedby": "m1-apart-text-" + a.n, text: t(key), onclick: () => act(a.n) });
      r = { text, node: el("li", {}, text, " ", el("span", { class: "m1-actions" }, button("save", "m1.apart.export", exportApart), button("add", "m1.apart.add", addApart), button("drop", "m1.apart.drop", dropApart))) };
      awayRows.set(a.n, r);
    }
    const words = [itemText(a), t("m1.saved", ageText(ageOf(a.entry.savedAt))), a.name === "design" ? designLine(a.entry.file) : null, a.exported ? t("m1.apart.exported") : null].filter(Boolean).join(" · ");
    if (r.text.textContent !== words) r.text.textContent = words;
    return r.node;
  }
  // A new set: the student is asked first, told of the parts that exist in this page only (they go too); the set is read again before and after the question.
  fresh.addEventListener("click", () => {
    if (stale()) return;
    const local = pageOnly();
    if ((Object.keys(parts).length || local.length) && ask(t("m1.new.confirm") + (local.length ? " " + localText(local) : "")) !== true) return;
    exclusive(() => claimed(() => {   // after the question
      if (stale()) return;   // read again just before the writes
      parts = {}; checks = { id: null, parts: {} }; held = {}; away = [];
      if (usable) emptied();
      bump();
      removeScoped(storage, CHECKS, scope);
      message = t("m1.new.done"); messageKind = "ok"; render();
    }, unavailable()));
  });
  window.addEventListener("storage", () => { load(); render(); });
  // leaving the page by the browser (a link, a reload, the tab closed) while it holds parts of its own: the browser asks; the page's own ways out ask first
  // (canEnter, switchCase, canLeave) and say so with leaving(). That leave is for the one navigation that follows: the first beforeunload takes it (a browser
  // fires it as the navigation starts, before location.href or reload() return), it lapses after LAPSE ms when none came, and the page shown again (pageshow:
  // back from the browser's cache) is protected again.
  window.addEventListener("beforeunload", event => {
    if (!pending && leaving) { leaving = false; clearTimeout(lapse); return; }
    if (!pending && !pageOnly().length) return;
    event.preventDefault(); event.returnValue = "";
  });
  window.addEventListener("pageshow", () => { leaving = false; clearTimeout(lapse); });
  const leave = () => { leaving = true; clearTimeout(lapse); lapse = setTimeout(() => { leaving = false; }, LAPSE); };
  setInterval(render, REFRESH);
  render();

  // the parts stored in a scope (what opening a file or changing the case would replace or leave there): read now; with storage blocked, the page's own
  const storedIn = s => (usable ? createStore(storage, s).all() : sameScope(s, scope) ? parts : {});
  // canOpen() below, but for another panel's intent
  const canOpen = plan => {
    if (stale()) return false;
    const target = plan ? plan.scope : scope, before = look([target]);   // what the question is made of, read before it is written
    const own = !usable || target.view ? [] : ownParts(storedIn(target)), local = pageOnly();
    if (!own.length && !local.length) return !stale();   // no question: the set is read once more, the last time before the file replaces it
    const text = [own.length ? t("m1.open.replace", own.map(x => t("m1.part." + x)).join(", ")) : "", local.length ? localText(local) : "", t("m1.open.ask")].filter(Boolean).join(" ");
    return ask(text, [target], before) === true;
  };
  // opened() below, inside its claim
  const openedIn = (env, name, plan) => {
    if (plan) {
      if (plan.adopt) setStoredCase(storage, plan.scope);
      enter(plan.scope);
      remember(storage, scope, name);
    }
    const set = fromFile(env, name), id = envelopeIdentity(env), key = envelopeKey(env);
    // the old set goes first, its room being the file's, and the scope's set is a new one: a part another tab keeps over the old set is apart from now on. The
    // parts of this page only go (canOpen asked).
    held = {}; away = []; parts = {};
    let made = null;   // the id of the file's set, as written here (null: it could not be)
    if (usable) made = emptied();
    bump();
    let changed = false;   // another tab wrote between two of these writes (the LIMIT above): the rest are put apart, and the set is shown as it is
    for (const n of PARTS) if (set[n] && keep(n, set[n], true) === null) changed = true;
    // Read again before the checks: another tab that replaced the file's set meanwhile (opened its own file, started a new one: another id; with no id,
    // any change) stopped the opening, and the checks stored are that set's, never written over with this file's name; the panel shows them as they are.
    const replaced = usable && (made === null ? changed || moved() : setOf() !== made);
    if (replaced) { warnRefusal(t("m1.set.changed")); return null; }
    if (usable) checks = readChecks(storage, scope);   // the checks another page made of the same file in the meantime
    const same = checks.id === id;
    if (!same) checks = { id, key, parts: {} };
    Object.assign(checks, { name, at: new Date().toISOString(), created: env.created, lab: env.lab });
    // not written (QuotaExceededError, storage blocked): checks kept of another file are removed, never left for this file's parts (whose short key may be
    // the other's) to be read with on the next load; this same file's are left as they are (what the pages checked of it stays true)
    if (!saveChecks() && !same) removeScoped(storage, CHECKS, scope);
    if (changed) { load(); message = t("m1.set.changed"); messageKind = "warn"; } else message = "";
    render();
    return { id, key, scope: { ...scope }, hash: mismatched(set), part: set[page] ? partKey(set[page]) : null };
  };
  // checked() below, inside its claim: c is the result with its hash
  const checkedIn = (c, token) => {
    if (moved()) load();   // the part compared below is the one stored now (another tab's change whose event has not come)
    if (usable) checks = readChecks(storage, scope);
    const same = !token || (sameScope(token.scope, scope) && checks.id === token.id && checks.key === token.key && !!parts[page] && parts[page].from === token.key
      && token.part !== null && partKey(parts[page]) === token.part);
    if (same) { checks.parts[page] = c; saveChecks(); }
    else { message = t("m1.check.moved"); messageKind = "warn"; }
    render();
  };
  const panel = {
    // Called before reading a file or advancing the page's opening counter.
    refuseSecondOpen(name) {
      refusal.hidden = !pending;
      refusal.textContent = pending ? t("m1.open.refused", name) : "";
      if (pending) refusal.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      return pending;
    },
    exclusive,   // page transactions (open/enter and switchCase), including their synchronous UI updates
    // the scope the panel is on: { caseId, casesVersion, view }
    scope: () => ({ ...scope }),
    // this page's part, complete and current: file is its delivery file as an object; hash the plant it is for, computed by the page. A part of another case than
    // the scope's, or any part while the panel shows a file of another case (view), is not kept: false then. It goes into the set only when the set is still the
    // one the panel showed when the student's action began: mark, what mark() gave then (a run of the analyzer or the simulator, whose part comes later), or now
    // (none given). When another tab changed it since (another set or none, a part kept or removed in it, whether its storage event has come or not), the part
    // is not put in a set the student has not seen: it is kept apart in this page, with its buttons (add it to the set, save it alone, discard it), the panel
    // shows the set as it is and says so. Whether it was kept in the set (stored, or held when storage refused it).
    offer(file, plantHash, mark = null, done = () => {}) {
      const id = partIdentity(file);
      if (scope.view || !id || !sameCase(id, scope)) return false;
      const entry = { savedAt: new Date().toISOString(), plantHash, claimed: null, file, inputs: current(), from: null, fromName: null };
      const late = () => { load(); message = t("m1.set.offer"); messageKind = "warn"; render(); return false; };
      const apart = () => { putApart(page, entry, "moved"); return late(); };
      if (moved() || (mark !== null && mark !== epoch)) return apart();
      const offered = epoch;
      // Keep the exact file and inputs of the click even if the form changes meanwhile.
      const refused = reason => {
        if (moved() || epoch !== offered) return apart();
        putApart(page, entry, "busy");
        return unavailable(false)(reason);
      };
      return exclusive(() => {
        const saved = keep(page, entry);
        if (saved === "busy") return refused();
        if (saved === null) return late();
        message = ""; render(); done();
        return true;
      }, [], refused, false);
    },
    // The set the panel shows now, for an action whose part comes later (offer's mark): changed after it, the part goes apart.
    mark: () => epoch,
    // What opening a file of the case `identity` ({ caseId, casesVersion }) does here (m1-case.js openPlan): { scope, adopt }
    plan: identity => openPlan(storedCase(storage), identity),
    // whether an envelope may be opened: it replaces the whole set of the scope it goes to (plan's; the panel's own when none is given), so the parts the student made
    // there (not from a file) are asked about first, and so are the parts that exist only in this page (held or apart, in any case: the page leaves them). The
    // temporary scope never holds the student's own parts. The set shown is read again first: changed by another tab since the panel showed it, nothing is opened
    // (false) and the panel shows it as it is. The question (ask) is about the scope the file goes to, which may not be the one shown (from a temporary scope to
    // the stored case): that scope's set, the set shown and the stored case are read again after the answer, and a change stops the opening (false).
    // Another panel writing the set now (its intent, CONTENTION) stops it too, as a change; nothing is claimed here (opened claims).
    canOpen(plan = null) {
      const go = canOpen(plan);
      if (go && others()) { unavailable()(); return false; }
      return go;
    },
    // whether a page's own file (not an envelope) may be opened under plan: when it takes the panel to another scope (a file of another case, or the temporary
    // scope, which is emptied), the parts that exist only in this page are lost, and the student is asked first (ask: the stored case, which the plan may
    // adopt, and the scope it goes to are read again after the answer)
    canEnter(plan) {
      const local = pageOnly();
      if (!local.length || (!plan.scope.view && sameScope(plan.scope, scope))) return true;
      return ask(localText(local) + " " + t("m1.leave.ask"), [plan.scope]) === true;
    },
    // The page opened a file that is not an envelope (a page's own file) under plan (canEnter said yes): the panel goes to the plan's scope (adopting the case when
    // none was stored); the temporary scope is emptied, its parts being of the last envelope shown. Nothing of the stored case is written.
    enter(plan, name = null) {
      if (plan.adopt) setStoredCase(storage, plan.scope);
      enter(plan.scope);
      if (plan.scope.view) {
        parts = {}; checks = { id: null, parts: {} }; held = {}; away = [];
        if (usable) emptied();
        bump();
        removeScoped(storage, CHECKS, scope); remember(storage, scope, name);
      }
      render();
    },
    // Whether the page may leave itself (the way back from a file, "Open in the simulator"): asked when it holds parts of its own, which are lost. Nothing of M1
    // is written after it (the page that goes reads what it writes again itself: design.js openInSimulator).
    canLeave() { if (pending) return unavailable(false)(); const local = pageOnly(); return !local.length || window.confirm(localText(local) + " " + t("m1.leave.ask")); },
    // the page goes now (asked first): the browser is not asked again for that navigation (beforeunload above)
    leaving() { leave(); },
    // Changing the stored case by hand (the case field of the pages): { ok, changed, asked, moved } (m1-case.js switchCase; moved: the stored case or the set
    // changed in another tab while the student answered, and nothing was done). With parts stored in the scope the case leaves, the student is asked first; with
    // parts that exist only in this page, which the page loses as it builds itself again, the question says so (and is asked even when the stored case does not
    // change: the way back from a file). Each question goes through ask. The panel goes to the new case's scope; the page builds itself again for it (a reload
    // is enough: everything it keeps is per case).
    switchCase(caseId, confirm = (from, to) => ask(t("m1.case.switch", from, to)) === true) {
      stopped = false;
      const local = pageOnly();
      if (local.length && hasCase(caseId)) {
        const from = (storedCase(storage) ?? DEFAULT_CASE).caseId;
        const text = from !== caseId ? t("m1.case.switch", from, caseId) + " " + localText(local) : localText(local) + " " + t("m1.leave.ask");
        if (ask(text) !== true) return { ok: false, changed: false, asked: true, moved: stopped };
        confirm = () => true;   // asked once, with the parts of this page in the question
      }
      const r = switchCase(storage, caseId, { hasParts: s => Object.keys(storedIn(s)).length > 0, confirm });
      if (stopped) return { ...r, moved: true };
      if (r.ok) leave();   // the page builds itself again (case-view.js reloads it)
      if (r.ok && r.changed) { enter(scopeOf(storedCase(storage) ?? DEFAULT_CASE)); render(); }
      return r;
    },
    // An envelope was opened (name: the file's) under plan (m1-case.js openPlan; the panel's own scope when none is given): it replaces the whole set of the plan's
    // scope, each part marked as the file's; the checks of the same file are kept (it is opened on each page in turn), another file's start again.
    // Returns the token of this opening, { id, scope, hash }, for checked().
    // All of it is one claim (CONTENTION): with another panel writing the set, nothing is done (no case adopted, no scope entered, nothing cleared or
    // written, the parts of this page only kept). A null token stops the page too.
    opened(env, name, plan = null) {
      return claimed(() => openedIn(env, name, plan), unavailable(null));
    },
    // What this page's check of its part said: { ok, kind, data, fileHash } (the page's, in data, not in words; fileHash false: the plant hash the part's own file
    // declares is not its case's). A hash recorded in the file that is not the part's is said too. token: what opened() gave when the check began; the result is
    // recorded only while the panel still holds that file (the checks are read again first: another tab may have opened another file on the same scope). Returns
    // whether the part is the file's (its check and its hashes), recorded or not.
    // With another panel writing the set (CONTENTION), the result is not recorded and the panel says so.
    checked(result, token = null) {
      const { fileHash, ...rest } = result;
      const hash = (token ? token.hash : mismatched(parts)).includes(page) || fileHash === false;
      const c = { ...rest, hash };
      const generation = epoch, originalCase = caseText(storage);
      const missed = (reason = "busy") => {
        const changed = generation !== epoch || moved() || originalCase !== caseText(storage);
        warnRefusal(t(changed ? "m1.check.moved" : reason === "busy" ? "m1.check.busy" : "m1.check.retry"));
      };
      // Recording a check never replaces drafts. Autosave may run while the grant is pending.
      const checkState = () => JSON.stringify([caseText(storage), snapshot()]);
      exclusive(() => claimed(() => checkedIn(c, token), missed), [], missed, false, checkState);
      return !c.hash && c.ok;
    },
    // a refusal of the file opened, or a note, in the panel's message line
    say(kind, text) { message = text; messageKind = kind; render(); },
    // What the set says about its case, for the teacher's sheet (m1-delivery.js caseWarnings): options { expected, semesterStart, semesterEnd }. The page words it.
    caseNotes: (options = {}) => about(options),
    // the common header of a printed sheet: the file (its name, who made it, when it was opened), the parts and what was checked, and that the id is not a signature
    sheet(into) {
      const rows = PARTS.map(name => {
        const e = parts[name], c = e && shown(name, e);
        return el("tr", {}, el("th", { scope: "row", text: t("m1.part." + name) }), el("td", { text: e ? when(e.savedAt) : t("m1.missing") }),
          el("td", { text: !e ? "" : c ? (c.ok ? "✓ " : "✗ ") + checkText(c) : e.from ? t("m1.pending.print") : t("m1.own") }));
      });
      // the file named is the one whose checks are kept, and only while a part of the list comes from it; parts from a file whose details are not kept
      // (an opening another tab stopped) are said by their file's name only
      const s = sources(parts), { options } = teacherOptions(teacher), of = about(options).caseId;
      const named = !!checks.name && PARTS.some(n => parts[n] && parts[n].from === checks.key);
      const head = !s.files.length ? t("m1.sheet.own") : named ? t("m1.sheet.file", checks.name, checks.lab || "?", when(checks.created), when(checks.at)) : t("m1.sheet.files", s.files.join(", "), s.files.length);
      const given = [of === null ? "" : t("m1.sheet.case", of), options.expected === undefined ? "" : t("m1.teacher.sheet.expected", options.expected),
        options.semesterStart || options.semesterEnd ? t("m1.teacher.sheet.window", options.semesterStart ?? "…", options.semesterEnd ?? "…") : ""].filter(Boolean).join(" ");
      into.append(el("h2", { text: t("m1.sheet.title") }),
        el("p", { class: "m1-help", text: head + " " + t("m1.sheet.printed", when(new Date().toISOString()), LAB_VERSION) }),
        el("p", { class: "m1-help", text: Object.keys(parts).length ? t("m1.sheet.id", idOf(parts)) : t("m1.none") }),
        ...(given ? [el("p", { class: "m1-help", text: given })] : []),
        el("table", { class: "m1-table" }, el("thead", {}, el("tr", {}, ...["part", "saved", "state"].map(c => el("th", { scope: "col", text: t("m1.sheet.col." + c) })))), el("tbody", {}, ...rows)),
        ...setNotes("m1-help"));
    },
    parts: () => parts,
    // the parts that exist in this page only, [{ name, entry }] (held or apart; with storage blocked, every part of the page): what a way out asks about
    local: () => pageOnly(),
    refresh: render,
  };
  // Direct callers also take the lock. Within a page transaction these calls
  // run inline, keeping the token and the page update in the same task.
  const { opened, enter: enterFile, switchCase: change } = panel;
  panel.opened = (env, name, plan) => exclusive(() => opened(env, name, plan), plan ? [plan.scope] : [], unavailable(null));
  panel.enter = (plan, name) => exclusive(() => enterFile(plan, name), [plan.scope]);
  panel.switchCase = (id, confirm) => exclusive(() => change(id, confirm), [], unavailable({ ok: false, changed: false, asked: false, moved: true }));
  return panel;
}
