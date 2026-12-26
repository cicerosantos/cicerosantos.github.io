// The M1 case a browser works on, the case a file is for, and the scope of every key the control lab keeps, with no page in it (tests/control_lab/test_m1_scope.py
// runs it in node with a stand-in for localStorage). Pure: no DOM; the pages pass storage, the address and window.confirm in.
//
// The stored case. One key (CASE_KEY) holds { caseId, casesVersion }: the case the student was given (?case=N, read once and taken off the address), or the case of
// the first file opened in a browser that had none (a student on another computer). With none stored the pages are on case 0, the course's worked example.
//
// The scopes. Every key the pages keep is per case: the M1 parts (m1-store.js), the panel's checks (m1-panel.js) and the simulator's drafts (control-lab.js, and the
// design page's "Open in the simulator") are written as "<base>:<caseId>.<casesVersion>". The keys of before, with no scope, are case 0's: case 0 of the first table
// reads them when its own key is not there, and removing a key of case 0 removes both, so an old part never comes back. A file of ANOTHER case opened in a browser
// that has a case stored (a teacher checking deliveries, a student who opens a classmate's file), and an old envelope whose parts are of more than one case, go to a
// temporary scope of their own: "view.<caseId>.<casesVersion>.<key>", the key being the identity of what was opened (m1-delivery.js openIdentity: the envelope's case,
// its parts and the plant hashes they declare, or the text of a page's file). Its parts, its checks and the simulator's drafts are kept there, so the three pages see
// each other's checks of THAT file, two tabs on two files never read each other's, and nothing of the stored case is read or written. The list VIEW_KEY keeps the
// last VIEWS temporary scopes; an older one is removed (m1-panel.js).
//
// The case of a file. Each page's file (version 2) and the M1 envelope (version 2) say { caseId, casesVersion }; a file of version 1 says none and is case 0 of the first
// table, which is the course's plant those files were made on. A case is never edited, only retired (cases.js), so an old table's case is the same row.
import { CASES, CASES_VERSION, hasCase, caseParams, getCase } from "./cases.js";

export const CASE_KEY = "pcl-m1-case";
export const VIEW_KEY = "pcl-m1-view";        // [{ tag, caseId, casesVersion, key, name, at }]: the temporary scopes kept, the newest first
export const VIEWS = 8;                       // how many temporary scopes are kept
export const LEGACY_FILE_VERSION = 1;          // the version of a page's file and of the envelope with no case in them
export const FILE_VERSION = 2;                 // the version that carries { caseId, casesVersion }
export const DEFAULT_CASE = Object.freeze({ caseId: 0, casesVersion: CASES_VERSION });

export const validVersion = v => Number.isInteger(v) && v >= 1 && v <= CASES_VERSION;
export const validIdentity = x => !!x && typeof x === "object" && hasCase(x.caseId) && validVersion(x.casesVersion);
export const sameCase = (a, b) => !!a && !!b && a.caseId === b.caseId && a.casesVersion === b.casesVersion;
export const identityOf = (caseId, casesVersion = CASES_VERSION) => ({ caseId, casesVersion });

// The case a page's file (or an envelope) is for, from its own fields: { caseId, casesVersion, legacy } or null (the file is refused: "case").
// Version 1 must carry no case (it is case 0 of the first table); version 2 must carry a valid one. Any other version is the caller's to refuse ("version").
export function fileIdentity(data) {
  if (!data || typeof data !== "object") return null;
  if (data.version === LEGACY_FILE_VERSION) return data.caseId === undefined && data.casesVersion === undefined ? { caseId: 0, casesVersion: 1, legacy: true } : null;
  return validIdentity(data) ? { caseId: data.caseId, casesVersion: data.casesVersion, legacy: false } : null;
}

// ---- scopes and keys ----
// scope: { caseId, casesVersion, view, key } (view: a temporary scope, key the identity of the file it holds; caseId and casesVersion are null for a mixed envelope)
export const scopeOf = (identity, view = false) => ({ caseId: identity.caseId, casesVersion: identity.casesVersion, view: !!view, key: view ? viewKeyOf(identity) : null });
export const viewScope = identity => scopeOf(identity, true);
const viewKeyOf = identity => (typeof identity.key === "string" && /^[0-9a-z]{1,16}$/.test(identity.key) ? identity.key : "-");
export const scopeTag = s => (s.view ? `view.${s.caseId ?? "x"}.${s.casesVersion ?? "x"}.${s.key ?? "-"}` : `${s.caseId}.${s.casesVersion}`);
export const scopedKey = (base, s) => `${base}:${scopeTag(s)}`;
export const legacyKey = (base, s) => (!s.view && s.caseId === 0 && s.casesVersion === 1 ? base : null);
export const sameScope = (a, b) => !!a && !!b && a.caseId === b.caseId && a.casesVersion === b.casesVersion && !!a.view === !!b.view && (a.view ? a.key === b.key : true);
const guard = f => { try { return f(); } catch (error) { return undefined; } };
// the text kept under base in a scope: its own key, else, for case 0 of the first table, the key of before
export function readScoped(storage, base, s) {
  if (!storage) return null;
  const own = guard(() => storage.getItem(scopedKey(base, s)));
  if (typeof own === "string") return own;
  const old = legacyKey(base, s);
  const text = old ? guard(() => storage.getItem(old)) : null;
  return typeof text === "string" ? text : null;
}
// true when written; never throws
export const writeScoped = (storage, base, s, text) => !!storage && guard(() => { storage.setItem(scopedKey(base, s), text); return true; }) === true;
export function removeScoped(storage, base, s) {
  if (!storage) return;
  guard(() => storage.removeItem(scopedKey(base, s)));
  const old = legacyKey(base, s);
  if (old) guard(() => storage.removeItem(old));
}

// ---- the stored case ----
export function storedCase(storage) {
  const text = storage ? guard(() => storage.getItem(CASE_KEY)) : null;
  if (typeof text !== "string") return null;
  try { const d = JSON.parse(text); return validIdentity(d) ? identityOf(d.caseId, d.casesVersion) : null; } catch (error) { return null; }
}
export const setStoredCase = (storage, identity) => validIdentity(identity) && !!storage && guard(() => { storage.setItem(CASE_KEY, JSON.stringify(identityOf(identity.caseId, identity.casesVersion))); return true; }) === true;
// the case the pages are on: the stored one, else case 0
export const activeCase = storage => storedCase(storage) ?? { ...DEFAULT_CASE };

// ?case=N: undefined when the address has none, null when it is not a case of the table, else the number
export function caseOfQuery(search) {
  const q = new URLSearchParams(search || "");
  if (!q.has("case")) return undefined;
  const text = q.get("case").trim();
  return /^\d{1,3}$/.test(text) && hasCase(Number(text)) ? Number(text) : null;
}
// The address without ?case= (the other parameters kept, for the page's own reading): what history.replaceState gets
export function withoutCase(location) {
  const q = new URLSearchParams(location.search || "");
  q.delete("case");
  const rest = q.toString();
  return location.pathname + (rest ? "?" + rest : "") + (location.hash || "");
}

// Changing the stored case: { ok, changed, asked }. A change while the scope the pages are on holds parts asks first (confirm(from, to) true goes on): it starts a
// new M1 file for the new case, and the old case's parts stay in their scope, found again by going back to it. Nothing changes when confirm says no.
export function switchCase(storage, caseId, { hasParts = () => false, confirm = () => true } = {}) {
  if (!hasCase(caseId)) return { ok: false, changed: false, asked: false };
  const now = storedCase(storage), next = identityOf(caseId);
  if (sameCase(now, next)) return { ok: true, changed: false, asked: false };
  const from = now ?? { ...DEFAULT_CASE };
  let asked = false;
  if (hasParts(scopeOf(from))) { asked = true; if (!confirm(from.caseId, caseId)) return { ok: false, changed: false, asked }; }
  return { ok: setStoredCase(storage, next), changed: true, asked };
}
// The page's start: ?case=N read once (stored by switchCase, with its question), the address cleaned, and the case the page is on returned.
// history may be null (node); location is { pathname, search, hash }.
export function enterCase({ storage, location, history = null, hasParts, confirm }) {
  const wanted = location ? caseOfQuery(location.search) : undefined;
  let taken = null;
  if (wanted !== undefined) {
    if (history) guard(() => history.replaceState(null, "", withoutCase(location)));
    if (wanted !== null) taken = switchCase(storage, wanted, { hasParts, confirm });
  }
  return { ...activeCase(storage), query: wanted, taken };
}

// What opening a file does, with `stored` the stored case (or null) and `file` the identity of what is opened (m1-delivery.js openIdentity: { caseId, casesVersion,
// mixed, key }; for an envelope, the ENVELOPE's case, never one of its parts'):
//   a mixed envelope        always the temporary scope of its own: its case is not one, so it is never adopted nor opened over a stored case's parts
//   none stored             adopt the file's case (it becomes the stored one) and open into its scope
//   stored, the same case   open into the stored case's scope, as before
//   stored, another case    open into the temporary scope of that file: the stored case and its parts are not touched
export function openPlan(stored, file) {
  if (file.mixed || !validIdentity(file)) return { scope: viewScope({ caseId: null, casesVersion: null, key: file.key }), adopt: false };
  if (!stored) return { scope: scopeOf(file), adopt: true };
  if (sameCase(stored, file)) return { scope: scopeOf(stored), adopt: false };
  return { scope: viewScope(file), adopt: false };
}

// ---- the table's plant of a case ----
const PARTS = ["L", "rl", "ron", "C", "esr", "fsw", "dt"];
const near = (a, b) => typeof a === "number" && Math.abs(a - b) <= 1e-9 * Math.abs(b);
// The plant a part of a case is recomputed on: the case's own numbers from the table, never the file's. The operating point is the one of the case's switches (its
// Vin and its load, each of its two values) the file's numbers name, and the case's initial one when they name none. { params, matched } with matched false when the
// file's numbers are not that case's plant (another case's, a sandbox, or numbers edited).
export function tablePlant(caseId, declared = null) {
  const c = getCase(caseId), base = caseParams(caseId);
  if (!declared || typeof declared !== "object") return { params: base, matched: false };
  const vin = c.commands.vin.find(v => near(declared.vin, v)), load = c.commands.load.find(v => near(declared.load, v));
  const parts = PARTS.every(k => near(declared[k], base[k])) && near(declared.vout, base.vout) && declared.modulator === base.modulator;
  return { params: { ...base, ...(vin !== undefined ? { vin } : {}), ...(load !== undefined ? { load } : {}) }, matched: parts && vin !== undefined && load !== undefined };
}
// Which case of the table a set of plant numbers is (its parts, Vout and modulator, at one of its switches' operating points): the first case, or null
export function caseOfParams(params) {
  for (const c of CASES) if (tablePlant(c.case, params).matched) return c.case;
  return null;
}
