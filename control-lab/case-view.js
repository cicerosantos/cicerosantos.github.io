// The active case on the three pages of M1: the banner (which case and which plant the page works on, the notes about case 0 and about a file opened apart, the field that
// changes the stored case) and the page's texts that cite the plant's numbers. The pages mount it after the M1 panel (m1-panel.js, whose switchCase it calls: with parts
// saved the panel asks first, and every case's parts stay in their own scope), then call show(caseId) whenever the page goes to another case's plant (a file opened).
// A change of the stored case reloads the page: everything a page keeps is per case (m1-case.js).
// The texts: an element with data-case-text holds, for case 0, what its data-t says (the course's wording, with the numbers checked on it), and for cases 1 to 30 the
// string "<key>.case" made from the case's facts (i18n.js). The words are i18n.js's (case.*); the numbers are the table's (cases.js) and, for the duties, the page's plant's.
import { t, num } from "/assets/pcl/i18n.js";
import { el } from "/assets/notes/widgets/common.js";
import { caseSpec, caseParams, caseCommands, caseAnalyzerDefaults, hasCase, CASES } from "./cases.js";
import { storedCase, DEFAULT_CASE } from "./m1-case.js";
import { createStore } from "./m1-store.js";
import { buckPlant } from "./core/plants/buck.js";
import { CURRENT } from "./commands.js";

const short = v => num(String(Number(v.toPrecision(4))));

// A case's numbers as the texts write them: V, Ω, µH, µF, mΩ, kHz, A, ms
export function caseFacts(caseId) {
  const p = caseParams(caseId), c = caseCommands(caseId), spec = caseSpec(caseId);
  const voltage = buckPlant({ spec, vin: p.vin, vref: p.vout, load: p.load, quantize: false });
  const current = buckPlant({ spec, vin: p.vin, vref: p.vout, iref: c.iref[0], initial: "il", load: p.load, adcI: CURRENT.adcI, quantize: false });
  return {
    id: caseId, vin: short(p.vin), vin1: short(c.vin[1]), vout: short(p.vout), load: short(p.load), load1: short(c.load[1]), L: short(p.L * 1e6), C: short(p.C * 1e6), esr: short(p.esr * 1e3),
    fsw: short(p.fsw / 1e3), d0: num(voltage.dss.toFixed(3)), d0i: num(current.dss.toFixed(3)), iref0: short(c.iref[0]), iref1: short(c.iref[1]), voi: num(String(Number((c.iref[0] * p.load).toFixed(1)))),
    wait: short(caseAnalyzerDefaults(caseId).wait * 1e3),
  };
}
function paintTexts(facts) {
  for (const node of document.querySelectorAll("[data-case-text]")) node.textContent = facts.id === 0 ? t(node.dataset.t) : t(node.dataset.t + ".case", facts);
}

// host: the banner's element; m1: the page's M1 panel; query: what ?case= said (m1-case.js enterCase: null for a number that is no case); taken: the result of the change by link;
// guard: the page's own work that a reload loses (the simulator's drafts that exist only in it, control-lab.js): ask() is called once the way out is a real one
// (a good number, another case, or the way back), before the panel's question, and gives what the student let go (null: "no", nothing is done); leave(it) is
// called only when the reload is decided, just before it (the browser's own question is let go for that one navigation)
const NO_GUARD = { ask: () => [], leave() {} };
export function mountCase({ host, m1, query, taken = null, storage = null, guard = NO_GUARD }) {
  if (!storage) { try { storage = window.localStorage; } catch (error) { /* blocked */ } }
  let shown = 0;
  const name = el("strong", { class: "case-name" }), plant = el("span", { class: "case-plant" }), notes = el("div", { class: "case-notes" });
  const input = el("input", { id: "case-number", type: "text", inputmode: "numeric", maxlength: 2, autocomplete: "off", spellcheck: "false" });
  const button = el("button", { type: "submit", class: "quiet", text: t("case.change") });
  const back = el("button", { type: "button", class: "quiet", hidden: "" });
  const msg = el("p", { class: "case-msg", role: "status" });
  const form = el("form", { class: "case-form", novalidate: "" }, el("label", { for: "case-number", text: t("case.field", CASES.length - 1) }), input, button, back);
  host.replaceChildren(el("p", { class: "case-head" }, name, " ", plant), form, notes, msg);
  host.setAttribute("aria-label", t("case.aria"));

  const kept = () => storedCase(storage) ?? DEFAULT_CASE;
  const say = text => { msg.textContent = text; };
  function paint() {
    const view = m1.scope().view, facts = caseFacts(shown), stored = storedCase(storage), lines = [];
    host.classList.toggle("view", view);
    host.classList.toggle("public", !view && shown === 0);
    name.textContent = t(view ? "case.name.view" : "case.name", shown);
    plant.textContent = t("case.plant", facts);
    if (view) lines.push(stored ? t("case.note.view", shown, stored.caseId) : t("case.note.view.empty", shown));
    else if (!stored && shown !== 0) lines.push(t("case.note.empty", shown));
    else if (stored && stored.caseId !== shown) lines.push(t("case.note.other", stored.caseId, shown));
    if (shown === 0) lines.push(t("case.note.zero"));
    if (query === null) lines.push(t("case.note.badlink"));
    const alerts = lines.map(text => el("p", { text }));
    if (!view && hasCase(query) && taken?.changed && !taken.ok) {
      alerts.unshift(el("p", { class: "m1-warn", role: "alert", text: t("case.note.linkblocked", query, shown) }));
    } else if (hasCase(query) && taken?.moved) {   // the stored case changed in another tab while the link's question waited: the link changed nothing
      alerts.unshift(el("p", { class: "m1-warn", role: "alert", text: t("case.note.linkmoved", query, shown) }));
    }
    notes.replaceChildren(...alerts);
    back.hidden = !view;
    back.textContent = t("case.back", (stored ?? DEFAULT_CASE).caseId);
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    const text = input.value.trim(), next = Number(text);
    input.removeAttribute("aria-invalid");
    if (!/^\d{1,2}$/.test(text) || !hasCase(next)) { input.setAttribute("aria-invalid", "true"); say(t("case.invalid", CASES.length - 1)); return; }
    if (!m1.scope().view && next === shown && kept().caseId === next) { say(t("case.already", next)); return; }
    if (!createStore(storage).available()) { say(t("case.nostore")); return; }
    m1.exclusive(() => {
      if (input.value.trim() !== text) { say(t("m1.asked.changed")); return; }
      const held = guard.ask();
      if (!held) { input.value = String(shown); say(""); return; }   // the student said no: nothing changed
      const r = m1.switchCase(next);
      if (r.ok) { guard.leave(held); window.location.reload(); }
      else if (r.changed) say(t("case.nostore"));
      else { input.value = String(shown); say(r.moved ? t("m1.asked.changed") : ""); }   // the student said no, or another tab changed the case or the set meanwhile: nothing changed
    });
  });
  // the way back from a file reloads the page: the page's own work and the parts that exist only in it are asked about first (guard, m1-panel.js canLeave)
  back.addEventListener("click", () => {
    const held = guard.ask();
    if (!held || !m1.canLeave()) return;
    m1.leaving(); guard.leave(held);
    window.location.reload();
  });
  window.addEventListener("storage", paint);
  return {
    show(caseId) {
      shown = caseId;
      input.value = String(caseId);
      input.removeAttribute("aria-invalid");
      say("");
      paint();
      paintTexts(caseFacts(caseId));
    },
  };
}
