// M9: local, simulated or file-only. Session actions are the only way to
// change saved evidence. Drafts never count as predictions or measurements.
import { Engine } from "../assets/lua/engine.js";
import * as M from "./m9-session.js";
import * as D from "./m9-delivery.js";
import { caseOf } from "./m9-sim.js";
import { obsoleteGains, renewGains } from "./m9-engine.js";
import { words } from "./m9-strings.js";
import { partName, renderReport, renderStep } from "./m9-ui.js";
import { closeReplays } from "./m9-charts.js";

const lang = document.documentElement.lang.startsWith("pt") ? "pt" : "en";
const tr = (en, pt) => lang === "pt" ? pt : en;
const t = (key, args = {}) => (words[key]?.[lang] || "").replace(/\{(\w+)\}/g, (_, name) => args[name] ?? "");
const $ = id => document.getElementById(id);
const app = $("m9-screen"), status = $("m9-status"), header = $("m9-header"), progress = $("m9-progress");
const group = id => id.split("-")[0], stepName = id => t("step." + id) || id;
const summary = n => t("x.case", { n });
const groups = ["e", "s1", "s2", "s3", "t", "c"];
const codes = { e: tr("Entry", "Entrada"), s1: "S1", s2: "S2", s3: "S3", t: "T", c: "C" };
const allowed = s => groups.filter((_, n) => s.mode === "file" ? n <= 1 : s.scope !== "minimal" || n <= 2 || n === 5);
const stepsOf = s => [...new Set([...M.FIELDS.filter(f => !f.session).map(f => f.step), ...M.STEP_IDS, "c"])]
  .filter(id => allowed(s).includes(group(id)) && !(s.mode === "file" && id === "s1-1"));
const lock = (s, id) => group(id) === "e" ? null : M.lockOf(s, id);
const pending = s => M.nextOf(s)?.step || stepsOf(s).filter(k => !["c", "e"].includes(group(k))).at(-1);
const urlAt = () => new URL(location.href);
const map = JSON.parse(document.querySelector('script[type="importmap"]')?.textContent || "{}").imports || {};
const idOf = text => /^\d{1,6}$/.test(text ?? "") ? Number(text) : null;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "text") node.textContent = v;
    else if (k === "class") node.className = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (["value", "checked", "selected", "disabled"].includes(k)) node[k] = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.flat().filter(c => c !== undefined && c !== null && c !== false));
  return node;
}
const button = (text, onclick, classes = "") => el("button", { type: "button", text, onclick, class: classes });
const actions = (...items) => el("div", { class: "m9-actions" }, ...items);
const p = (text, classes) => el("p", { text, class: classes });
const box = (title, ...items) => el("details", { class: "m9-card" }, el("summary", { text: title }), ...items);
const link = (href, text) => el("a", { href, text });
const label = id => t("f." + id) || t("x.role." + id) || t("x.gains." + id) || t("x.supply." + id) || stepName(id);
let messageTimer;
function say(message, bad = false) {
  clearTimeout(messageTimer);
  status.className = message ? bad ? "m9-error" : "m9-confirm" : "";
  status.textContent = message || "";
  if (message) {
    const dismiss = button("×", () => say(""));
    dismiss.setAttribute("aria-label", t("x.close"));
    status.append(dismiss);
    if (!bad) messageTimer = setTimeout(() => {
      if (!status.contains(document.activeElement)) say("");
    }, 5500);
  }
}
function why(r) {
  if (r.timeout) return tr("The calculation took too long. Check the code and try again.", "O cálculo demorou demais. Confira o código e tente de novo.");
  if (r.cancelled) return tr("Calculation cancelled.", "Cálculo cancelado.");
  if (r.fatal) return tr("Could not load the simulation. Reload this page.", "Não foi possível carregar a simulação. Recarregue a página.");
  if (r.lua || r.why === "lua") return "Lua · " + (r.lua || r.detail || t("x.part.lua"));
  const x = r.why === "wrong-module" ? r.module : (r.needs || []).map(label).join(", ") || r.detail || "";
  const args = { x, n: D.MAX_BYTES, module: r.module || "", step: r.at || "" };
  if (r.why === "big") return t("x.file.big", args);
  return t("why." + r.why, args) || t("x.file." + r.why, args) || t("x.part." + r.why, args)
    || tr("Check your entries.", "Confira os valores preenchidos.") + (x ? " " + x : "");
}
const problem = r => say(why(r), true);
function download(name, text, mime = "text/plain") {
  const href = URL.createObjectURL(new Blob([text], { type: mime + ";charset=utf-8" }));
  const a = el("a", { href, download: name });
  document.body.append(a);
  a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
}
function picker(text, accept, limit, read, onSelect = () => {}, sizeHint = "") {
  const input = el("input", { type: "file", hidden: true, accept });
  let choice = 0;
  input.onchange = async () => {
    const file = input.files[0], start = generation;
    input.value = "";
    if (!file) return;
    const serial = ++choice;
    onSelect();
    if (file.size > limit) return say(tr("File too large", "Arquivo grande demais") + " · " + limit + " B" + sizeHint, true);
    try {
      const raw = await file.text();
      if (start === generation && choice === serial) await read(raw, file.name);
    } catch { if (start === generation && choice === serial) say(t("x.unreadable"), true); }
  };
  return el("span", {}, button(text, () => input.click()), input);
}

// One worker owns the Lua host. Queue requests before starting their time
// limits. Navigating away invalidates results even if a computation finishes.
let generation = 0, engine, queue = Promise.resolve(), busy = null;
const memory = new Map(), computed = new Map();
let work = null, current = null, drafts = {}, conflict = false, volatile = false;
let stored = null, storedDraft = null, damage = null, displayedURL = location.href;
function cancel() {
  if (engine) {
    engine.kill();
    engine.fail({ cancelled: true });
    engine = null;
  }
}
async function call(op, s, data, epoch) {
  if (epoch !== generation) return { ok: false, cancelled: true };
  try {
    if (!engine || engine.dead) engine = new Engine("/control-lab/m9-worker.js", {
      deps: { controller: "/control-lab/lua-controller.js", loader: "/control-lab/graph-loader.js", prelude: "/control-lab/prelude.lua" },
    });
    const target = engine, ready = await target.ready;
    if (!ready.ok) return ready;
    target.prepared ??= target.send({ op: "prepare", map }, 30000);
    const prepared = await target.prepared;
    if (!prepared.ok) { target.kill(); return prepared; }
    if (epoch !== generation) return { ok: false, cancelled: true };
    const result = await target.send({ op, map, state: s, ...data }, ["verify", "export", "parts", "refit"].includes(op) ? 30000 : 10000);
    if (result.fatal) target.kill();
    if (result.ok && s === work && epoch === generation) {
      // Only part/parts validate the marks of the runs behind a result.
      // Export calculates the delivery without that check.
      const parts = op === "parts" ? result.parts : op === "part" ? [result.part] : [];
      for (const part of parts) {
        // The fit button works on the newest ladder, even if the report
        // still needs another one. Never replace its result with that preview.
        if (part.id === "fit" && !data.saved && part.run !== M.latest(s.twins.s1)?.run) continue;
        computed.set(part.id, part);
      }
    }
    return result;
  } catch (e) {
    cancel();
    return { ok: false, fatal: String(e.message || e) };
  }
}
async function send(op, data = {}, { quiet = false } = {}) {
  const epoch = generation, s = work;
  if (!quiet && busy) return { ok: false, why: "busy" };
  const owner = !quiet && document.activeElement;
  let cancelled = false;
  if (!quiet) {
    const stop = button(t("x.cancel"), () => { cancelled = true; cancel(); });
    busy = stop;
    app.inert = true;
    progress.replaceChildren(el("span", { role: "status", text: t("x.running") }), stop);
    progress.hidden = false;
    stop.focus({ preventScroll: true });
  }
  try {
    const task = queue.then(() => cancelled ? { ok: false, cancelled: true } : call(op, s, data, epoch));
    queue = task.catch(() => {});
    const result = await task;
    return cancelled || epoch !== generation ? { ok: false, cancelled: true } : result;
  } finally {
    if (!quiet) {
      app.inert = false; progress.hidden = true; busy = null;
      if (owner?.isConnected) owner.focus({ preventScroll: true });
    }
  }
}

// The session and its draft have separate clocks. Check both raw texts
// before any write, even if the storage event has not reached this tab.
const draftKey = n => M.keyOf(n) + "-draft";
const rawKey = n => M.keyOf(n) + "-damaged";
const path = n => M.keyOf(n);
const sameTab = () => !conflict && localStorage.getItem(path(work.caseId)) === stored &&
  localStorage.getItem(draftKey(work.caseId)) === storedDraft;
function showStorage() {
  const box = $("m9-storage");
  box.replaceChildren();
  if (!work) return;
  if (conflict || volatile) box.append(el("div", { class: "m9-warn", role: "alert" },
    p(t(conflict ? "x.other-tab" : "x.not-saving")),
    actions(button(t("x.copy"), backup), conflict && button(t("x.reload"), () => location.reload()))));
  if (damage) box.append(el("div", { class: "m9-warn", role: "alert" },
    p(t("x.recovered", { x: damage.lost.map(label).join(", ") })),
    button(t("x.raw"), () => download("m9-recovery-" + work.caseId + ".txt", damage.raw))));
  if ($("m9-preserved")) $("m9-preserved").textContent = conflict || volatile ? "" : t("x.saved.browser");
}
function flagConflict() {
  if (conflict) return;
  conflict = true;
  showStorage();
}
function persist({ draftOnly = false, activating = false } = {}) {
  if (!work || conflict) return;
  const wasVolatile = volatile;
  try {
    if (!sameTab()) return flagConflict();
    const id = work.caseId;
    if (damage && localStorage.getItem(rawKey(id)) !== damage.raw) {
      // Preserve an earlier damaged copy as well, even after another recovery.
      const prior = localStorage.getItem(rawKey(id));
      if (prior !== null) localStorage.setItem(rawKey(id) + "-" + Date.now(), prior);
      localStorage.setItem(rawKey(id), damage.raw);
    }
    if (!draftOnly || volatile) {
      const raw = M.serialize(work);
      localStorage.setItem(path(id), raw);
      stored = raw;
    }
    const raw = JSON.stringify(drafts);
    localStorage.setItem(draftKey(id), raw);
    storedDraft = raw;
    volatile = false;
  } catch {
    volatile = true;
  }
  // Retry on every edit without announcing the same alert on every key.
  if (activating || volatile !== wasVolatile) showStorage();
}
function put(key, value) {
  if (value === null) delete drafts[key]; else drafts[key] = value;
  persist({ draftOnly: true });
}
function decodeDraft(raw) {
  if (!raw) return Object.create(null);
  const object = JSON.parse(raw);
  if (!object || Array.isArray(object) || typeof object !== "object") throw new Error("draft");
  return Object.assign(Object.create(null), object);
}
addEventListener("storage", event => {
  if (!work || (event.key !== null && ![path(work.caseId), draftKey(work.caseId)].includes(event.key))) return;
  try { if (!sameTab()) flagConflict(); } catch { flagConflict(); }
});
addEventListener("beforeunload", e => {
  if (work && (volatile || conflict)) { e.preventDefault(); e.returnValue = ""; }
});
function saveCopy(s, step, edits) {
  const copy = { format: "pcl-m9-work", version: 1, caseId: s.caseId, step, session: M.serialize(s), drafts: edits };
  download("m9-work-" + s.caseId + "-" + s.clock + ".json", JSON.stringify(copy), "application/json");
}
function backup() { saveCopy(work, current, drafts); }
function mayLeave() {
  if (busy) {
    say(tr("Wait for the current calculation to finish before changing cases.",
      "Aguarde o fim do cálculo antes de trocar de caso."), true);
    return false;
  }
  if (!work || !(volatile || conflict)) return true;
  return confirm(tr("Leave this tab's work without saving another copy? Cancel to download it first.",
    "Sair sem baixar outra cópia do trabalho desta aba? Cancele para baixar a cópia primeiro."));
}
function readLocal(id) {
  try {
    return { raw: localStorage.getItem(path(id)), draft: localStorage.getItem(draftKey(id)), damaged: localStorage.getItem(rawKey(id)) };
  } catch { return { raw: null, draft: null, blocked: true }; }
}
function activate(s, local, { draft = local.draft, step, damaged = null } = {}) {
  if (!["simulated", "file"].includes(s.mode)) return say(t("why.mode"), true);
  let edits;
  try { edits = decodeDraft(draft); }
  catch {
    if (damaged) return unreadable(s.caseId, local);
    edits = Object.create(null);
    damaged = { raw: draft, lost: [t("x.draft")] };
  }
  if (!mayLeave()) return;
  if (obsoleteGains(s)) {
    if (s.runs.some(run => M.isClosed(run.test))) {
      say(tr("This older copy includes runs made with outdated supplied gains. Keep it as a record. Use a new case to run the updated model.",
        "Esta cópia antiga tem corridas com ganhos fornecidos que ficaram desatualizados. Guarde o registro e use outro caso para testar o modelo atualizado."), true);
      status.append(button(t("x.copy"), () => saveCopy(s, step || edits.lastStep || pending(s), edits)));
      return;
    }
    if (!confirm(tr("The supplied gains predate the S1 fit. Recalculate them for the saved twin and keep your answers and runs?",
      "Os ganhos fornecidos são anteriores ao ajuste da S1. Recalculá-los para o gêmeo salvo e manter suas respostas e corridas?"))) return;
    const updated = renewGains(s);
    if (!updated.ok) return problem(updated);
    s = updated.state;
  }
  cancel(); memory.clear(); computed.clear();
  work = s; stored = local.raw; storedDraft = local.draft; drafts = edits;
  damage = damaged; volatile = !!local.blocked; conflict = false;
  $("m9-check").hidden = true;
  persist({ activating: true });
  go(step || edits.lastStep || pending(s), true);
  if (damage) say(t("x.unreadable"), true);
}
function unreadable(id, local) {
  say(t("x.unreadable"), true);
  const card = el("section", { class: "m9-card" }, p(summary(id)),
    button(t("x.raw"), () => download("m9-recovery-" + id + ".txt", JSON.stringify(local))));
  status.append(card);
}
function continueCase(id, step) {
  const local = readLocal(id);
  if (!local.raw) return say(t("x.empty"), true);
  let found;
  try { found = M.load(local.raw, id); } catch { return unreadable(id, local); }
  if (!found.ok) return unreadable(id, local);
  const damaged = found.lost.length ? { raw: local.raw, lost: found.lost } : null;
  return activate(found.state, local, { step, damaged });
}
function importCopy(text) {
  // A file read can end while the worker is verifying another file.
  if (busy) return mayLeave();
  const copy = JSON.parse(text), id = copy.caseId;
  // A delivery, or another file: the work is untouched, and the other button is named.
  if (copy.format !== "pcl-m9-work") return say(t(copy.format === D.FORMAT ? "x.open.delivery" : "x.open.other"), true);
  if (copy.version !== 1 || !Number.isInteger(id) ||
      id < 0 || id > M.EXAMPLE_CASE || typeof copy.session !== "string") return say(t("x.unreadable"), true);
  const next = M.load(copy.session, id), local = readLocal(id);
  if (!next.ok || next.state.mode === "bench") return say(t("x.unreadable"), true);
  if (copy.step !== undefined && typeof copy.step !== "string") return say(t("x.unreadable"), true);
  const draft = JSON.stringify(copy.drafts);
  decodeDraft(draft);
  const active = work?.caseId === id ? work : null;
  const saved = local.raw === null ? null : M.load(local.raw, id);
  if (saved && (!saved.ok || saved.lost.length)) return unreadable(id, local);
  // A full store or a concurrent tab may have left two distinct histories.
  // The new copy must preserve both, even if the user confirms the switch.
  for (const before of [active, saved?.state]) {
    if (!before) continue;
    if (before.clock > next.state.clock) return say(t("x.older"), true);
    if (next.lost.length || !M.continuesCase(before, next.state))
      return say(tr("This copy belongs to a different attempt. The saved case is unchanged.",
        "A cópia vem de outra tentativa. O caso salvo ficou intacto."), true);
  }
  if ((active || saved) && !confirm(tr("Use this copy in place of the local work and drafts?",
    "Substituir o trabalho e os rascunhos locais por esta cópia?"))) return;
  activate(next.state, local, { draft, step: copy.step, damaged: next.lost.length ? { raw: copy.session, lost: next.lost } : null });
}
const openCopy = () => picker(t("x.open"), ".json,application/json", 4 * 1024 * 1024, importCopy);
function casesList() {
  const ids = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i), m = /^pcl-m9-(\d{1,6})$/.exec(key);
      if (m && path(+m[1]) === key) ids.push(+m[1]);
    }
  } catch { return p(t("x.not-saving"), "m9-warn"); }
  if (!ids.length) return null;
  const list = el("ul", { class: "m9-cases" });
  for (const id of ids.sort((a, b) => a - b)) {
    const local = readLocal(id);
    const name = id === M.EXAMPLE_CASE ? t("x.kit.file.h") : summary(id);
    const raw = button(t("x.raw"), () => download("m9-local-" + id + ".txt", JSON.stringify(local)));
    let copy;
    try {
      const saved = M.load(local.raw, id), edits = decodeDraft(local.draft);
      if (saved.ok && saved.state.mode !== "bench" && !saved.lost.length) {
        copy = button(t("x.copy"), () => saveCopy(saved.state, edits.lastStep || pending(saved.state), edits));
      }
    } catch { /* Leave the original text available even for a broken record. */ }
    list.append(el("li", {}, button(name, () => continueCase(id)), el("details", {}, el("summary", { text: t("x.details") }),
      actions(copy, (!copy || local.damaged) && raw, button(t("x.erase"), () => {
        if (prompt(t("x.erase.confirm") + " " + id) !== String(id)) return;
        try {
          const latest = readLocal(id);
          if (local.raw !== latest.raw || local.draft !== latest.draft) return say(t("x.other-tab"), true);
          localStorage.removeItem(path(id)); localStorage.removeItem(draftKey(id));
          landing();
        } catch { say(t("x.not-saving"), true); }
      })))));
  }
  return el("section", { class: "m9-card" }, el("h2", { text: t("x.cases") }), list);
}

// Keep the entry form separate from stored work. A link from a guide can
// suggest a case and a scope. Only an explicit start creates the case.
function masthead(active) {
  const home = link("/labs/?lang=" + lang + "#control", tr("Control labs", "Laboratórios de controle"));
  const guides = link("/" + lang + "/lab-guides/m9-motor-twin/", tr("Session guide", "Roteiro das sessões"));
  const row = el("div", { class: "m9-head" }, actions(home, guides), el("span", { class: "m9-label", text: "M9 · 200 Hz" }));
  header.replaceChildren(row, el("h1", { text: t("x.page") }));
  if (!active) header.append(p(t("x.description"), "m9-lead"));
}
function radio(name, value, text, checked, onchange) {
  return el("label", { class: "m9-radio" }, el("input", { type: "radio", name, value, checked, onchange }), text);
}
function landing() {
  if (!mayLeave()) return;
  generation++; cancel(); memory.clear(); computed.clear();
  work = current = null; volatile = conflict = false;
  showStorage(); say(""); masthead(false);
  const url = urlAt(), fromLink = idOf(url.searchParams.get("case"));
  const supplied = fromLink !== null && fromLink < M.EXAMPLE_CASE;
  const demo = fromLink === M.EXAMPLE_CASE || url.searchParams.get("mode") === "file";
  const minimal = url.searchParams.get("scope") === "minimal";
  if (url.searchParams.has("work") || url.hash) {
    url.searchParams.delete("work"); url.hash = "";
    history.replaceState(null, "", url);
  }
  displayedURL = location.href;
  const form = el("form", { class: "m9-stack", id: "m9-start" });
  const number = el("input", { type: "text", inputmode: "numeric", id: "case-number", maxlength: 6,
    autocomplete: "off", value: supplied ? String(fromLink) : "", placeholder: "0–999998" });
  const line = el("div", { class: "m9-field" }, el("label", { for: number.id, text: t("x.case.number") }), number);
  const pick = el("fieldset", {}, el("legend", { text: tr("Choose a motor", "Escolha um motor") }),
    radio("source", "drawn", t("x.case.drawn"), !supplied && !demo, update),
    radio("source", "given", t("x.case.given"), supplied && !demo, update), line,
    radio("source", "file", t("x.kit.file.h"), demo, update));
  const scope = el("fieldset", {}, el("legend", { text: tr("Choose a route", "Escolha o percurso") }),
    radio("scope", "full", t("x.scope.full"), !minimal), radio("scope", "minimal", t("x.scope.minimal"), minimal));
  const start = el("button", { id: "start-case", type: "submit", class: "primary", text: t("x.begin") + " →" });
  form.append(pick, scope, p(t("x.scope.h"), "m9-note"), actions(start, openCopy(), verifyButton()));
  function update() {
    line.hidden = form.elements.source.value !== "given";
    scope.hidden = form.elements.source.value === "file";
  }
  update();
  form.onsubmit = event => {
    event.preventDefault();
    const source = form.elements.source.value, file = source === "file";
    let id = file ? M.EXAMPLE_CASE : idOf(number.value.trim());
    if (source === "drawn") {
      id = Math.floor(Math.random() * M.EXAMPLE_CASE);
      let attempt = 0;
      while (readLocal(id).raw && ++attempt < M.EXAMPLE_CASE) id = (id + 1) % M.EXAMPLE_CASE;
    }
    if (!file && (id === null || id >= M.EXAMPLE_CASE)) {
      say(tr("Enter a whole number from 0 to 999998.", "Digite um número inteiro de 0 a 999998."), true);
      number.focus(); return;
    }
    const local = readLocal(id);
    if (local.raw !== null) return continueCase(id);
    const s = file ? M.newState({ mode: "file" }) : M.newState({ caseId: id, numbered: source, scope: form.elements.scope.value });
    activate(s, local, { step: file ? "s1-2" : "s1-1", draft: null });
  };
  const path = el("ol", { class: "m9-route" }, ...["s1", "s2", "s3", "t"].map(id =>
    el("li", {}, el("span", { text: codes[id] }), el("div", {}, el("strong", { text: t("s." + id + ".t") }), p(t("s." + id + ".goal"))))));
  const description = el("section", { class: "m9-map" }, el("h2", { text: tr("From a record to a prediction", "Do registro à previsão") }),
    path, p(tr("All runs use a simulated kit. Your work stays in this browser unless you download it.",
      "Todas as corridas usam um kit simulado. Seu trabalho fica neste navegador e você pode baixar uma cópia."), "m9-note"));
  closeReplays();
  app.replaceChildren(el("div", { class: "m9-landing" }, el("div", { class: "m9-card" }, form), description));
  const list = casesList();
  if (list) app.append(list);
  $("m9-check").hidden = true;
}

function go(id, replace = false) {
  if (!work || busy) return;
  current = stepsOf(work).includes(id) ? id : pending(work);
  put("lastStep", current);
  const url = urlAt();
  for (const key of ["case", "scope", "mode"]) url.searchParams.delete(key);
  url.searchParams.set("work", work.caseId); url.hash = current;
  if (url.href !== location.href) history[replace ? "replaceState" : "pushState"](null, "", url);
  displayedURL = location.href;
  say(""); render("m9-title", true);
}
addEventListener("popstate", () => {
  const url = urlAt(), id = idOf(url.searchParams.get("work"));
  if (busy) { cancel(); busy = null; }
  if (work && id === work.caseId) go(url.hash.slice(1), true);
  else if (id !== null && readLocal(id).raw) continueCase(id, url.hash.slice(1));
  else landing();
  // A cancelled or unreadable destination leaves the current case in place.
  if (location.href !== displayedURL) history.replaceState(null, "", displayedURL);
});
// Within a virtual case the recordings, code used in them and revisions
// pinned by them are immutable. Later runs may enlarge a pair. A new S2
// refit can also affect the comparison with an earlier speed recording.
function retainResults(previous, next) {
  if (!computed.size || previous.clock === next.clock || next.delivered?.at === next.clock) return;
  const old = new Map(D.partsOf(previous, { saved: true }).map(part => [part.id, part]));
  const changed = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  const keep = new Set();
  for (const part of D.partsOf(next, { saved: true })) {
    if (!computed.has(part.id) || changed(old.get(part.id), part)) continue;
    switch (part.kind) {
      case "order":
        if (changed(M.deliverable(previous).answers, M.deliverable(next).answers) ||
            ["runs", "supplies", "gains", "twins", "notice", "low", "resumed"].some(key => changed(previous[key], next[key]))) continue;
        break;
      case "supplies":
        if (changed(previous.measured, next.measured)) continue;
        break;
      case "given":
        if (changed(previous.twins.s1, next.twins.s1) || changed(previous.gains.s2, next.gains.s2)) continue;
        break;
      case "c":
        if (changed(previous.c, next.c) || changed(previous.gains.s2, next.gains.s2)) continue;
        break;
      case "speed":
        if (part.motor === "s2" && changed(previous.twins.s2, next.twins.s2)) continue;
        break;
    }
    keep.add(part.id);
  }
  for (const id of computed.keys()) if (!keep.has(id)) computed.delete(id);
}
function commit(result, { message, focus, to } = {}) {
  if (!result.ok || !result.state) { problem(result); return false; }
  const previous = work;
  work = result.state;
  retainResults(previous, work);
  persist();
  const next = M.nextOf(work)?.step, advanced = next && next !== M.nextOf(previous)?.step;
  const note = message || (volatile || conflict ? "" : t("x.saved.browser"));
  const text = [note, advanced && stepName(next)].filter(Boolean).join(" · ");
  const active = focus || document.activeElement?.id;
  queueMicrotask(() => {
    if (work !== result.state) return;
    if (to) go(to); else render(active);
    say(text);
  });
  return true;
}
function context() {
  const s = work, step = current, epoch = generation;
  const isCurrent = () => generation === epoch && work === s;
  return { s, step, lang, tr, t, el, button, download, why, isCurrent,
    send: (...args) => isCurrent() ? send(...args) : Promise.resolve({ ok: false, cancelled: true }),
    get: (name, fallback = "") => drafts[name] ?? fallback,
    put: (name, value) => { if (epoch === generation) put(name, value); },
    remember: (key, value) => { if (epoch === generation) value === null ? memory.delete(key) : memory.set(key, value); },
    recall: key => memory.get(key),
    say: (...args) => { if (isCurrent()) say(...args); },
    problem: result => { if (isCurrent()) problem(result); },
    refresh: focus => { if (isCurrent()) render(focus || document.activeElement?.id); },
    go: id => { if (isCurrent()) go(id); },
    apply: (result, options) => isCurrent() && commit(result, options),
  };
}
function navigation(steps) {
  const currentGroup = group(current);
  const states = {};
  const tabs = el("nav", { class: "m9-tabs", "aria-label": tr("Sessions", "Sessões") });
  for (const key of allowed(work)) {
    const ids = steps.filter(x => group(x) === key);
    const to = ids.includes(pending(work)) ? pending(work) : ids[0];
    const title = t("s." + key + ".t") || stepName(to);
    const b = button(codes[key], () => go(to)), n = groups.indexOf(key);
    states[key] = n >= 1 && n <= 4 ? t("x.state." + M.sessionStatus(work, n)) :
      lock(work, ids[0]) ? t("x.state.locked") : "";
    b.setAttribute("aria-label", [title, states[key]].filter(Boolean).join(" · ")); b.title = title;
    if (currentGroup === key) b.setAttribute("aria-current", "page");
    if (states[key]) b.append(" ", el("small", { text: states[key] }));
    tabs.append(b);
  }
  const menu = el("nav", { class: "m9-steps", "aria-label": tr("Steps", "Passos") });
  const select = el("select", { id: "m9-select", "aria-label": tr("Choose a step", "Escolha um passo"), onchange: e => go(e.target.value) });
  for (const id of steps) {
    const locked = !!lock(work, id);
    const state = states[group(id)];
    select.append(el("option", { value: id, selected: current === id, text: [codes[group(id)], state, stepName(id),
      locked && state !== t("x.state.locked") && tr("step locked", "passo travado")].filter(Boolean).join(" · ") }));
    if (group(id) !== currentGroup) continue;
    const b = button(stepName(id), () => go(id));
    if (locked) b.append(" ", el("small", { text: t("x.state.locked") }));
    if (current === id) b.setAttribute("aria-current", "step");
    menu.append(b);
  }
  return { tabs, menu, select };
}
function aid() {
  const key = group(current), session = groups.indexOf(key);
  const tray = el("div", { class: "m9-stack m9-aid" });
  tray.append(box(tr("What the simulation includes", "O que a simulação inclui"),
    ...["known", "left-out", "only-simulated", "static"].map(key => p(t("x." + key)))));
  if (session > 0 && session < 4) {
    const hints = box(t("x.hint", { n: "1 · 2" }), p(t("x.hint.h"), "m9-note"));
    hints.id = "m9-hints";
    for (const n of [1, 2]) {
      const id = session + "-" + n, title = t("x.hint", { n });
      if (work.hints[id]) hints.append(el("strong", { text: title }), p(t("hint." + id)));
      else {
        const denied = M.lockOf(work, { hint: session, n });
        const show = button(title, () => {
          if (denied) return problem(denied);
          commit(M.openHint(work, session, n), { focus: "m9-hints-title", message: t("hint." + id) });
        });
        if (denied) show.setAttribute("aria-disabled", "true");
        hints.append(show);
      }
    }
    hints.querySelector("summary").id = "m9-hints-title";
    tray.append(hints);
  }
  // The example record stops at S1, which has no lag angle.
  const names = ["u", "V", "R", "omega", "K", "tau", "v", "count", "residual", ...(work.mode === "file" ? [] : ["lag"])];
  tray.append(box(t("x.h.symbols"), ...names.map(k => p(t("x.symbol." + k)))));
  if (session <= 1) tray.append(box(t("x.h.example"), p(t("x.example.note"), "m9-note"),
    ...Array.from({ length: 10 }, (_, i) => p(t("x.example." + (i + 1))))));
  if (session > 0 && session <= 4) {
    const prefix = "rubric." + key.toUpperCase() + "-";
    tray.append(box(t("x.h.rubric"), ...Object.keys(words).filter(k => k.startsWith(prefix)).map(k => p(t(k))),
      p(t("x.rubric.points"), "m9-note"), session < 4 && p(t("x.rubric.hint"), "m9-note")));
  }
  return tray;
}

const isWorkCopy = text => {
  try { return JSON.parse(text).format === "pcl-m9-work"; } catch { return false; }
};

// Verification has its own read-only output, including partial files.
// It never loads another person's answers as the current session.
function verifyButton() {
  const panel = $("m9-check");
  return picker(t("x.verify"), ".json,application/json", D.MAX_BYTES, async (text, name) => {
    const epoch = generation, file = D.parse(text);
    if (!file.ok) return file.why === "format" && isWorkCopy(text) ? say(t("x.verify.copy"), true) : problem(file);
    const read = file.data.session;
    // The reader also knows bench files, but this page only checks virtual ones.
    if (!["simulated", "file"].includes(read.mode)) return say(t("x.verify.virtual"), true);
    const r = await send("verify", { text });
    if (generation !== epoch) return;
    if (!r.ok) return problem(r);
    const v = r.verdict;
    // The file passed the check, so its parts can be named from what it says was run.
    const names = new Map(D.partsOf(read, { saved: true }).map(part => [part.id, partName({ s: read, t, tr }, part)]));
    const named = id => names.get(id) ?? id;
    const verdict = id => t("x.verify." + id) || tr("near", "perto");
    const counts = ["same", "near", "different", "skipped"].map(k => v[k] + " " + verdict(k));
    const list = el("ul", {}, ...v.parts.map(row => {
      const differences = row.diffs?.length && box(tr("Differences", "Diferenças") + " (" + row.diffs.length + ")",
        ...row.diffs.map(d => p(d.at + " · " + tr("file", "arquivo") + " " + (d.said ?? "—") +
          " · " + tr("here", "aqui") + " " + (d.again ?? "—"))));
      return el("li", {}, el("strong", { text: named(row.id) + " · " + verdict(row.status) }),
        row.why && p(why(row)),
        ...(row.beside || []).map(x => p(named(x.id) + " · " + verdict(x.status))),
        differences || null);
    }));
    panel.className = "m9-card"; panel.tabIndex = -1;
    panel.replaceChildren(el("h2", { text: t("x.verify") }), p(name, "m9-read"), p(counts.join(" · ")), p(t("x.delivery.word"), "m9-note"),
      list, button(t("x.close"), () => { panel.hidden = true; $("m9-title")?.focus(); }));
    panel.hidden = false; panel.focus();
  }, () => { panel.hidden = true; panel.replaceChildren(); say(""); },
  tr(". For a work copy, use “Open a copy”.", ". Se for uma cópia de trabalho, use “Abrir cópia”."));
}
async function deliver() {
  const s = work, n = M.blanksOf(s).length;
  if (n && !confirm(t(M.finished(s) ? "x.delivery.ask" : "x.delivery.ask.partial", { n }))) return;
  const r = await send("export");
  if (s !== work) return;
  if (!r.ok) return problem(r);
  download(r.file.fileName, r.file.text, "application/json");
  const marked = M.markDelivered(s);
  // Meter readings have no timestamp. Keep a comparison point with this
  // case's drafts, without changing the session or the delivery format.
  drafts.deliveryMeter = { at: marked.state.delivered.at, caseId: s.caseId, readings: s.measured };
  commit(marked, { message: tr("File generated", "Arquivo gerado") + " · " + r.file.fileName });
}
function blankList(missing, title) {
  const blanks = box(t(title, { n: missing.length })), list = el("ul");
  const observed = ["zero", "small"].every(role => work.runs.some(run => run.role === role));
  const effect = M.valueOf(work, "s2-kind") === "effect";
  for (const m of missing) {
    const f = M.FIELDS.find(x => x.id === m.id);
    const target = f?.step || "s2-5";
    const later = target === "s1-1" && m.id.endsWith("-seen") && !observed;
    const note = later ? tr(" (after both runs)", " (depois das duas corridas)") : "";
    // The two results of S2 carry other names when no gap was seen. What the decision still asks for is not a field.
    const name = !f ? t("x.evidence." + m.id) : label(effect && t("f." + m.id + ".effect") ? m.id + ".effect" : m.id);
    list.append(el("li", {}, button(codes[group(target)] + " · " + stepName(target) + " · " + name + note, () => go(target), "quiet")));
  }
  blanks.append(list);
  return blanks;
}
function delivery() {
  const s = work, missing = M.blanksOf(s), lock = M.lockOf(s, "reveal"), room = M.roomOf(s);
  const title = el("h2", { id: "m9-delivery", tabindex: "-1", text: t("x.delivery") });
  const panel = el("section", { class: "m9-card m9-stack", "aria-labelledby": title.id }, title,
    p(t("x.delivery.word"), "m9-note"),
    p((M.finished(s) ? tr("Ready for final delivery", "Pronto para a entrega final") :
      tr("Partial delivery", "Entrega parcial")) + " · " + Math.floor(room.left / 1024) + " KiB " +
        tr("available after reserving the results", "livres após reservar os resultados"), "m9-read"));
  const next = M.nextOf(s)?.step;
  if (next) panel.append(p(t("x.delivery.next", { x: codes[group(next)] + " · " + stepName(next) })));
  if (missing.some(m => M.FIELD.get(m.id)?.step === "s2-0")) panel.append(p(t("x.delivery.read-c"), "m9-note"));
  if (missing.length) panel.append(blankList(missing, "x.delivery.blank"));
  const exportButton = button(t("x.deliver"), deliver, "primary");
  exportButton.id = "m9-export";
  panel.append(actions(exportButton, verifyButton(), button(t("x.print"), printWork)));
  if (s.revealed !== null) {
    panel.append(el("strong", { text: t("x.revealed") }), p(t("reveal." + caseOf(s.caseId).type)));
  } else if (s.mode === "simulated") {
    const reveal = button(t("x.reveal"), () => {
      if (lock) return problem(lock);
      if (confirm(t("x.reveal.confirm", { n: missing.length }))) commit(M.reveal(s), { focus: title.id });
    });
    reveal.id = "m9-reveal";
    if (lock) {
      reveal.setAttribute("aria-disabled", "true");
      reveal.setAttribute("aria-describedby", "m9-reveal-lock");
    }
    panel.append(actions(reveal, lock && el("span", { class: "m9-note", id: "m9-reveal-lock", text: why(lock) })));
  }
  return panel;
}
// ---- the printed report ----
// The results of a case are not in its saved copy. Pressing Print asks the
// worker for the ones that are missing. The browser's own command (Ctrl+P)
// cannot wait, so its report says what is missing and where to press.
// Why a part could not be calculated is kept by state: a new one starts clean.
const failures = new WeakMap();
let preparing = null;           // the generation whose report is on its way

// Automatic S2 readings must wait for the corresponding observations, even
// when a partial delivery has calculated them. Raw plots are still visible.
// The fit also waits for the student: for the expected residual, and for the
// button that saves it.
const OBSERVE = { speed: ["s2-where", "s2-kit-start", "s2-twin-start"], fit: ["s1-expected"] };
function reportItems(s) {
  const own = M.latest(s.twins.s1);
  return D.partsOf(s, { saved: true }).filter(part => part.kind !== "run").map(part => {
    const needs = (part.id === "s2-peak" ? ["s2-where"] : OBSERVE[part.kind] ?? []).filter(id => !s.answers[id]);
    if (needs.length) return { ...part, lock: { why: "answer", needs } };
    const lock = part.kind === "c" && M.lockOf(s, "c");
    if (lock) return { ...part, lock };
    if (part.kind === "fit" && own?.by !== "fit") return { ...part, lock: { why: "twin", needs: ["s1"] } };
    const result = computed.get(part.id);
    return { ...part, result, failed: result ? undefined : failures.get(s)?.get(part.id) };
  });
}
// A copy opened in another browser can repeat a run with other last digits.
const reportWhy = r => r.why === "record" && r.detail === "mark" ?
  tr("This browser did not repeat a simulated run exactly. Print from the browser in which it was made.",
    "Este navegador não repetiu uma corrida simulada com exatidão. Imprima no navegador em que ela foi feita.") : why(r);
const uncalculated = s => reportItems(s).filter(item => !item.lock && !item.result).map(item => item.id);

// The charts and tables of the open step ask for some of the same results.
async function idle() {
  let last;
  do {
    last = queue;
    await last;
    await new Promise(resolve => setTimeout(resolve));     // lets them queue the next request
  } while (last !== queue);
}
// The parts share records, so ask for all of them at once. If one is refused,
// ask one by one, for it not to hide the others. Do not insist after a cancel,
// a timeout or a dead worker. → null, or the reply to tell the student
async function calculate(s, here) {
  const reasons = new Map(), stops = r => r.cancelled || r.timeout || r.fatal;
  failures.set(s, reasons);
  const ids = uncalculated(s);
  if (!ids.length) return null;
  const all = await send("parts", { ids, saved: true });
  if (all.ok) return null;
  let failed = all;
  if (!stops(all)) for (const id of ids) {
    if (!here()) return failed;
    const one = await send("part", { part: id, saved: true });
    if (!one.ok) { failed = one; reasons.set(id, one); }
    if (stops(one)) break;
  }
  const left = uncalculated(s);
  for (const id of left) if (!reasons.has(id)) reasons.set(id, failed);
  return left.length ? failed : null;
}
async function printWork() {
  const s = work, epoch = generation, here = () => work === s && generation === epoch;
  if (preparing === epoch) return;
  preparing = epoch;
  let failed;
  try {
    say(tr("Preparing the report…", "Preparando o relatório…"));
    clearTimeout(messageTimer);          // stays until the report is ready
    await idle();
    if (here()) failed = await calculate(s, here);
  } finally { if (preparing === epoch) preparing = null; }
  // Another step, case or answer has taken the place of this request.
  if (!here()) return;
  if (!failed) { say(""); return print(); }
  say(reportWhy(failed), true);
  status.append(button(tr("Print without these results", "Imprimir sem estes resultados"), () => {
    if (here()) { say(""); print(); }
  }));
}
function printReport() {
  const target = $("m9-print");
  target.replaceChildren();
  if (!work) return target.append(p(tr("Open a case to print its report.", "Abra um caso para imprimir o relatório.")));
  const items = reportItems(work), missing = uncalculated(work).length, failed = items.some(item => item.failed);
  const advice = preparing === generation ?
    tr("The page is still calculating. Cancel this print and wait for it to open again.",
      "A página ainda está calculando. Cancele esta impressão e espere ela abrir de novo.")
    : failed ? tr("The reasons are under “Results”.", "Os motivos estão em “Resultados”.")
      : tr("Cancel this print and press “Print” in “Delivery”.", "Cancele esta impressão e aperte “Imprimir” em “Entrega”.");
  const notice = [conflict && t("x.other-tab"),
    missing > 0 && tr("Incomplete report. Missing results: ", "Relatório incompleto. Resultados que faltam: ") + missing + ". " + advice];
  target.append(...renderReport({ ...context(), s: M.deliverable(work), why: reportWhy }, {
    items, versions: { ...D.versionsHere(), firmware: M.firmwareOf(work) }, notice: notice.filter(Boolean).join(" "),
  }));
}
addEventListener("beforeprint", printReport);
addEventListener("afterprint", () => $("m9-print").replaceChildren());

function render(focus, navigate = false) {
  generation++;
  closeReplays();
  const s = work, id = current, key = group(id), session = groups.indexOf(key), steps = stepsOf(s);
  const oldDetails = navigate ? [] : [...app.querySelectorAll("details[open][id]")].map(node => node.id);
  masthead(true);
  const label = el("div", { class: "m9-tags" },
    el("strong", { text: summary(s.caseId) }), el("span", { class: "m9-chip", text: t("x.kit." + s.mode) }),
    s.mode !== "file" && el("span", { text: s.scope === "full" ? tr("Full", "Completa") : tr("Short", "Curta") }),
    el("span", { id: "m9-preserved", class: "m9-note", text: conflict || volatile ? "" : t("x.saved.browser") }));
  const files = actions(button(t("x.copy"), backup), openCopy(), button(t("x.another"), landing),
    button(t("x.delivery"), () => $("m9-delivery").focus()));
  const top = el("div", { class: "m9-top" }, label, files);
  const { tabs, menu, select } = navigation(steps);
  const title = el("h2", { id: "m9-title", tabindex: "-1", text: stepName(id) });
  const article = el("section", { class: "m9-stack", "aria-labelledby": title.id },
    el("div", { class: "m9-caption" }, key !== "c" && p(t("s." + key + ".t"), "m9-label"), title,
      key !== "c" && p(t("s." + key + ".goal"), "m9-note")));
  const reason = lock(s, id);
  const next = M.nextOf(s)?.step, index = steps.indexOf(id);
  if (reason) {
    const denied = el("section", { class: "m9-card m9-stack" }, p(why(reason), "m9-warn"));
    const target = key === "c" ? "s2-1" : next;
    if (target && target !== id) denied.append(actions(button("→ " + stepName(target), () => go(target))));
    const first = steps.find(k => group(k) === key);
    if (session >= 2 && session <= 4 && M.lockOf(s, first) && (!s.twins.s1 || (session > 2 && !s.gains.s2))) {
      const resume = button(t("x.resume"), async () => {
        if (!confirm(t("x.resume.h"))) return;
        const r = await send("resume", { session });
        if (work === s) commit(r, { to: first, message: t("x.supplied") });
      });
      resume.id = "resume-" + key;
      denied.append(p(t("x.resume.h")), actions(resume));
    }
    article.append(denied);
  } else {
    if (s.resumed[session]) article.append(p(t("x.supplied") + " · " + t("x.resume.h"), "m9-note"));
    article.append(renderStep(context()));
  }
  const controls = actions();
  if (index > 0) controls.append(button("← " + t("x.back"), () => go(steps[index - 1])));
  const after = steps[index + 1];
  if (after && after !== "c" && !lock(s, after)) {
    const advance = button(stepName(after) + " →", () => go(after), "primary"); advance.id = "m9-next";
    controls.append(advance);
  }
  if (next && next !== id && next !== after) controls.append(button(t("x.next") + " " + stepName(next), () => go(next)));
  if (!next) controls.append(button(t("x.delivery") + " →", () => $("m9-delivery").focus()));
  article.append(controls);
  const blanks = M.blanksOf(s).filter(m => m.session === session);
  if (blanks.length) article.append(blankList(blanks, "x.blank"));
  const rail = el("div", { class: "m9-stack m9-rail" }, menu, !reason && aid());
  app.replaceChildren(top, tabs, select, el("div", { class: "m9-desk" }, rail, article), delivery());
  for (const id of oldDetails) if ($(id)?.tagName === "DETAILS") $(id).open = true;
  if (focus) {
    const target = $(focus) || title;
    for (let box = target.closest("details"); box; box = box.parentElement.closest("details")) box.open = true;
    target.focus({ preventScroll: !navigate });
    if (navigate) target.scrollIntoView({ block: "nearest" });
  }
}

document.title = "M9 · " + t("x.page");
document.querySelector('meta[name="description"]').content = t("x.description");
document.documentElement.classList.remove("i18n-pending");
landingFromUrl();
function landingFromUrl() {
  const url = urlAt(), n = idOf(url.searchParams.get("work"));
  if (n !== null && readLocal(n).raw) {
    // Keep the entry form and any recovery notice if the case cannot open.
    landing();
    continueCase(n, url.hash.slice(1));
    return;
  }
  landing();
}
