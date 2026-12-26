// What the three pages of M1 keep of their part between visits and between tabs, with no page in it (tests/control_lab/test_m1_delivery.py runs it in node
// with a stand-in for localStorage): one key per part, so a tab writes only its own part and two tabs never lose each other's (a read-modify-write of one
// blob would). An entry is { savedAt, plantHash (computed from the part), claimed (the hash the opened file said, or null), file (the page's delivery file),
// inputs (what the page's form held when it was saved, or null: the entry came from an opened file), from (the id of the opened file it came from, or null),
// fromName (its name) }. The savedAt is any string (one that is no date is kept, for the sheet to say: m1-delivery.js caseWarnings). Storage that is blocked or full makes put() false, and the panel says so.
// The keys are per case (m1-case.js): "pcl-m1-<part>:<caseId>.<casesVersion>", or ":view.<caseId>.<casesVersion>.<key>" for the temporary scope of one opened file
// (its identity in the key). The keys of before,
// "pcl-m1-<part>" with no scope, are read as case 0's, and removing case 0's part removes them too.
import { PARTS, isHash } from "./m1-delivery.js";
import { DEFAULT_CASE, scopeOf, scopedKey, readScoped, writeScoped, removeScoped } from "./m1-case.js";

export const KEY = name => "pcl-m1-" + name;   // the base of a part's key (with no scope: the key of before, case 0's)
export const MAX_ENTRY = 150000;   // characters of one entry

const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
export function cleanEntry(data) {
  if (!object(data) || !object(data.file) || typeof data.savedAt !== "string" || !isHash(data.plantHash)) return null;
  return { savedAt: data.savedAt, plantHash: data.plantHash, claimed: isHash(data.claimed) ? data.claimed : null, file: data.file, inputs: typeof data.inputs === "string" ? data.inputs : null,
    from: typeof data.from === "string" ? data.from : null, fromName: typeof data.fromName === "string" ? data.fromName.slice(0, 80) : null };
}

// storage: a localStorage, or anything that has getItem, setItem and removeItem (and may throw); null for none. scope: m1-case.js's (default case 0)
export function createStore(storage, scope = scopeOf(DEFAULT_CASE)) {
  const guard = f => { try { return f(); } catch (error) { return undefined; } };
  return {
    scope,
    keyOf: name => scopedKey(KEY(name), scope),
    available: () => !!storage && guard(() => { storage.setItem("pcl-m1-probe", "1"); storage.removeItem("pcl-m1-probe"); return true; }) === true,
    get(name) {
      const text = readScoped(storage, KEY(name), scope);
      if (typeof text !== "string" || text.length > MAX_ENTRY) return null;
      try { return cleanEntry(JSON.parse(text)); } catch (error) { return null; }
    },
    put(name, entry) {
      const text = JSON.stringify(entry);
      if (text.length > MAX_ENTRY) return false;
      return writeScoped(storage, KEY(name), scope, text);
    },
    remove(name) { removeScoped(storage, KEY(name), scope); },
    clear() { for (const n of PARTS) this.remove(n); },
    all() { const out = {}; for (const n of PARTS) { const e = this.get(n); if (e) out[n] = e; } return out; },
  };
}
