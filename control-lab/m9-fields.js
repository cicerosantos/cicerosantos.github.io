// M9, the controls of a step. Only a button writes to the session. A draft can
// survive leaving the page, but cannot take the place of a saved prediction.
import * as M from "./m9-session.js";
import { testId } from "./m9-vectors.js";

export function action(ctx, id, label, click, lock = null, classes = "primary") {
  const { el } = ctx;
  const b = ctx.button(label, () => {
    if (!ctx.isCurrent()) return;
    if (lock) ctx.say(ctx.why(lock), true);
    else return click();
  }, classes);
  b.id = id;
  if (!lock) return b;
  b.setAttribute("aria-disabled", "true");
  b.setAttribute("aria-describedby", id + "-why");
  return el("div", { class: "m9-stack" }, b, el("p", { id: id + "-why", class: "m9-note", text: ctx.why(lock) }));
}

export function decimal(raw) {
  const value = raw.trim().replace(",", ".");
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) ? Number(value) : NaN;
}

export function invalid(ctx, input, message) {
  input.setAttribute("aria-invalid", "true");
  input.focus();
  ctx.say(message, true);
}

function control(ctx, id, kind, value, { options, max, rows, min, code } = {}) {
  const { el, t } = ctx;
  let input, count;
  if (kind === "choice") {
    input = el("select", { id }, el("option", { value: "", text: ctx.tr("Choose…", "Escolha…") }),
      ...options.map(([value, text]) => el("option", { value, text })));
  } else if (kind === "number") {
    // Decimal keyboards on some phones do not have a minus key.
    input = el("input", { id, type: "text", inputmode: min >= 0 ? "decimal" : "text", autocomplete: "off" });
  } else {
    input = el("textarea", { id, maxlength: max, rows: rows ?? (max > 500 ? 5 : 3),
      class: code && "m9-editor", spellcheck: code ? "false" : null, autocapitalize: code && "off" });
    if (max) {
      count = el("small", { class: "m9-note", id: id + "-count" });
      input.setAttribute("aria-describedby", count.id);
    }
  }
  input.value = String(value ?? "");
  function update() {
    input.removeAttribute("aria-invalid");
    if (count) count.textContent = t("x.chars", { n: input.value.length, x: max });
  }
  input.addEventListener("input", update);
  update();
  return { input, count };
}

// Non-answer drafts (volts, gains, code and pasted records). File reads go
// through the same input event as typing, even when replacing a previous draft.
export function draft(ctx, id, label, options = {}) {
  const { el, t } = ctx, { kind = "number", value = "", ...opts } = options;
  const { input, count } = control(ctx, id, kind, ctx.get(id, value), opts);
  const marker = el("small", { class: "m9-note", text: t("x.draft") });
  marker.hidden = ctx.get(id, null) === null;
  input.addEventListener("input", () => { ctx.put(id, input.value); marker.hidden = false; });
  const box = el("div", { class: "m9-field" }, el("label", { for: id, text: label }), input, count, marker);
  return { box, input, clear: () => ctx.put(id, null) };
}

const menu = id => id === "s2-confirm-run" || id === "s2-test-run";
const labelOf = (ctx, id, value) => ctx.t(menu(id) ? "menu." + value : "opt." + id + "." + value);

function choices(ctx, f) {
  const { s, t } = ctx, confirm = f.id === "s2-confirm-run";
  return f.options.flatMap(value => {
    // After the position run there is no way to add a second twin.
    if (f.id === "s3-decision" && value === "refit" && !M.motorOf(s, "s3")) return [];
    const label = labelOf(ctx, f.id, value);
    if (!menu(f.id)) return [[value, label]];
    const test = testId(value);
    if (confirm && M.menuOf(test).kind === "reverse") return [];
    return [[value, s.runs.some(r => r.test === test) ? label + " (" + t("x.menu.used") + ")" : label]];
  });
}

export function answerText(ctx, id, entry = M.latest(ctx.s.answers[id])) {
  if (!entry) return "";
  if (entry.unsure) return ctx.t("x.unsure") + " " + entry.doubt;
  return M.FIELD.get(id).kind === "choice" ? labelOf(ctx, id, entry.value) : String(entry.value);
}

function history(ctx, f, kept) {
  const { el, t, s } = ctx, stays = f.kept || s.revealed !== null || kept.later.length > 0;
  const line = (label, a) => el("p", {}, el("strong", { text: label }), " ", answerText(ctx, f.id, a));
  return el("div", { class: "m9-stack" }, line(t(stays ? "x.first" : "x.saved"), kept.first),
    ...kept.later.map((a, i) => line(t("x.revision", { n: i + 1 }), a)),
    kept.dropped > 0 && el("small", { class: "m9-note", text: ctx.tr("Revisions omitted", "Revisões omitidas") + " · " + kept.dropped }));
}

export function field(ctx, id, { prefix = "", revise = false } = {}) {
  const { s, el, t, tr } = ctx, f = M.FIELD.get(id), lock = M.lockOf(s, id);
  if (lock) return null;  // asked only after the choice, observation or run that makes it relevant
  const kept = s.answers[id], last = M.latest(kept), key = "answer-" + id;
  const data = ctx.get(key, null);
  const value = data?.value ?? last?.value ?? "";
  const effect = M.valueOf(s, "s2-kind") === "effect" && t("f." + id + ".effect");
  const title = prefix + (effect || t("f." + id));
  // Item (3) now has its own calculation, separate from (4).
  const help = id === "t-plan-how" ? "" : t("f." + id + ".h");
  const { input, count } = control(ctx, id, f.kind, value, { ...f, options: f.kind === "choice" && choices(ctx, f) });
  const normal = el("div", { class: "m9-stack" }, el("label", { for: id, text: title }), input, count);
  const marker = el("small", { class: "m9-note", text: t("x.draft") });
  marker.hidden = !data;
  let unsure, doubt, alternative;
  if (f.unsure) {
    unsure = el("input", { type: "checkbox", id: id + "-unsure", checked: data?.unsure ?? !!last?.unsure });
    const other = control(ctx, id + "-doubt", "text", data?.doubt ?? last?.doubt ?? "", { max: M.TEXT.doubt });
    doubt = other.input;
    alternative = el("div", {}, el("label", {}, unsure, " ", t("x.unsure")),
      el("div", {}, el("label", { for: doubt.id, text: tr("Your question", "Sua dúvida") }), doubt, other.count,
        el("small", { class: "m9-note", text: t(f.session === 4 ? "x.unsure.t.h" : "x.unsure.h") })));
    const toggle = () => {
      input.disabled = unsure.checked;
      alternative.lastElementChild.hidden = !unsure.checked;
      if (unsure.checked) input.removeAttribute("aria-invalid");
      else doubt.removeAttribute("aria-invalid");
    };
    unsure.addEventListener("change", toggle);
    toggle();
  }
  function changed() {
    ctx.put(key, { value: input.value, unsure: !!unsure?.checked, doubt: doubt?.value ?? "" });
    marker.hidden = false;
  }
  input.addEventListener("input", changed);
  doubt?.addEventListener("input", changed);
  unsure?.addEventListener("change", changed);

  const stays = f.kept || s.revealed !== null;
  function save() {
    const value = f.kind === "number" ? decimal(input.value) : input.value;
    const a = unsure?.checked ? { unsure: true, doubt: doubt.value } : { value };
    const result = M.save(s, id, a);
    if (!result.ok && result.why === "value") {
      const expected = a.unsure ? tr("Describe your doubt.", "Descreva a dúvida.")
        : f.kind === "number" ? tr("Enter a number", "Digite um número") + " (" + f.min + " … " + f.max + ")."
          : f.kind === "choice" ? tr("Choose an option.", "Escolha uma opção.") : tr("Write an answer.", "Escreva uma resposta.");
      return invalid(ctx, a.unsure ? doubt : input, title + " — " + expected);
    }
    if (ctx.apply(result, { message: t("x.saved"), focus: "edit-" + id })) ctx.put(key, null);
  }
  const saveButton = action(ctx, "save-" + id, t("x.save"), save);
  saveButton.setAttribute("aria-label", t("x.save") + " · " + title);
  const form = el("div", { class: "m9-stack" }, normal, help && el("small", { class: "m9-note", text: help }), alternative,
    stays && el("small", { class: "m9-note", text: kept ? t("x.revise.h", { n: M.MAX_LATER }) : t("x.save.first") }),
    marker, el("div", { class: "m9-actions" }, saveButton));
  if (!kept) return el("div", { class: "m9-field", "data-id": id }, form);
  const summary = el("summary", { id: "edit-" + id, text: stays ? t("x.revise") : tr("Edit answer", "Editar resposta") });
  const wrapper = el("details", { open: revise || !!data }, summary, form);
  return el("div", { class: "m9-field", "data-id": id }, el("strong", { text: title }), history(ctx, f, kept), wrapper);
}
