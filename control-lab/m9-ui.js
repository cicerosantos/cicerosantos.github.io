// M9, the contents of one step. The page owns navigation, storage and the
// worker. Changing a draft never changes what a past run was made with.
import * as M from "./m9-session.js";
import { action, answerText, decimal, draft, field, invalid } from "./m9-fields.js";
import { evidence, preview } from "./m9-charts.js";
import { DEFAULT_MOTOR } from "./m9-plant.js";
import { CALIBRATION, EXAMPLES, reserved } from "./m9-sim.js";
import { REFIT } from "./m9-fit.js";
import { testId } from "./m9-vectors.js";
import { formatLog, MAX_TEXT } from "./m9-log.js";
import { cExample, COMMANDS, OUTPUT_NAME, studentPartOf } from "./m9-c-example.js";

const Kpos = CALIBRATION.criteria.position.kpos;
const example = kind => EXAMPLES[kind === "cascade" ? "position-cascade" : "speed-pi"].code;
const runs = (s, role, test = null) => s.runs.filter(r => r.role === role && (!test || r.test === test));
const frozen = s => s.runs.some(r => M.isClosed(r.test));
const savedSupply = (s, id) => M.latest(s.supplies[id])?.value;
const shown = n => Number.isFinite(n) ? String(Number(n.toPrecision(6))) : "—";

const stack = (c, ...children) => c.el("div", { class: "m9-stack" }, ...children);
const grid = (c, ...children) => c.el("div", { class: "m9-grid" }, ...children);
const actions = (c, ...children) => c.el("div", { class: "m9-actions" }, ...children);
const p = (c, text, cls = "") => text ? c.el("p", { class: cls, text }) : null;
const note = (c, text) => p(c, text, "m9-note");
const card = (c, title, ...children) => c.el("section", { class: "m9-card m9-stack" }, title && c.el("h3", { text: title }), ...children);
const details = (c, title, ...children) => c.el("details", {}, c.el("summary", { text: title }), stack(c, ...children));
const fields = (c, ...ids) => grid(c, ...ids.map(id => field(c, id)));
const go = (c, step, label = c.t("step." + step)) => c.button(label, () => c.go(step), "quiet");
const saved = (c, result, focus) => c.apply(result, { focus, message: c.t("x.saved") });
const q = (c, id) => p(c, c.t("q." + id));
const table = (c, title, headers, rows) => c.el("div", { class: "m9-scroll", tabindex: 0, role: "region", "aria-label": title },
  c.el("table", {}, c.el("caption", { text: title }),
    c.el("thead", {}, c.el("tr", {}, ...headers.map(text => c.el("th", { scope: "col", text })))),
    c.el("tbody", {}, ...rows.map(([text, ...values]) => c.el("tr", {},
      c.el("th", { scope: "row", text }), ...values.map(text => c.el("td", { text })))))));

function motor(c, which = "s1") {
  const { s, el, tr, t } = c, sheet = which === "sheet";
  const values = sheet ? DEFAULT_MOTOR : M.motorOf(s, which);
  if (!values) return null;
  const title = sheet ? tr("Nominal model · estimates", "Modelo nominal · estimativas")
    : which === "final" ? tr("Twin for the transfer", "Gêmeo da transferência")
      : t(which === "s2" ? "viz.twin.refit" : which === "s3" ? "viz.twin.second" : "viz.twin");
  return stack(c, el("strong", { text: title }),
    !sheet && M.latest(s.twins.s1)?.by === "given" && el("span", { class: "m9-chip", text: t("x.supplied") }),
    actions(c, ...M.PARAMETERS.map(k => el("span", { class: "m9-read", text: t("x.param." + k) + " = " + shown(values[k]) })),
      sheet && el("span", { class: "m9-read", text: "R = " + values.R.toFixed(2) + " Ω" })));
}

function supply(c, id) {
  const { s, t, tr } = c, volts = savedSupply(s, id), fixed = id === "t" && runs(s, "base").length;
  const savedLine = volts != null && p(c, t("x.saved") + " · " + volts + " V", "m9-read");
  if (fixed) return card(c, t("x.supply." + id), savedLine);
  const control = draft(c, "supply-" + id, t("x.supply"), { value: volts, min: 0 });
  const save = () => {
    const result = M.declare(s, id, decimal(control.input.value));
    if (result.why === "range") {
      const transfer = CALIBRATION.criteria.transfer;
      const limits = id === "t-low" ? [transfer.supply - transfer.supplyOff, transfer.supply + transfer.supplyOff] : CALIBRATION.declaredSupply;
      return invalid(c, control.input, t("x.supply") + " · " + limits.join(" … "));
    }
    if (saved(c, result, "save-supply-" + id)) control.clear();
  };
  return card(c, t("x.supply." + id),
    actions(c, action(c, "measure-" + id, t("x.supply.measure"), () => {
      const r = M.measure(s, id);
      c.apply(r, { message: t("x.supply.measured", { x: r.value }), focus: control.input.id });
    }, null, "")),
    s.measured[id] != null && p(c, t("x.supply.measured", { x: s.measured[id] })),
    control.box, savedLine, actions(c, action(c, "save-supply-" + id, tr("Save supply", "Salvar tensão"), save)));
}

function openText(c, control, accept, transform = text => text, done = c.t("x.draft")) {
  const { el, tr, t } = c;
  const read = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = "";
    const input = control.input, before = input.value;
    if (file.size > MAX_TEXT) return invalid(c, input, t("log.big"));
    try {
      const text = transform(await file.text());
      if (!c.isCurrent() || input.value !== before) return;
      if (!text || text.length > input.maxLength) return invalid(c, input, tr("Check the file and its length.", "Confira o arquivo e o tamanho."));
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      c.say(done);
    } catch {
      if (c.isCurrent()) c.say(tr("Cannot read this file.", "Não foi possível ler o arquivo."), true);
    }
  };
  return el("label", {}, t("x.record.file"), " · ", accept, el("input", { type: "file", accept, onchange: read }));
}

function downloadRun(c, r) {
  return action(c, "csv-" + r.at, recordName(c, r) + " (CSV)", async () => {
    const reply = await c.send("trace", { at: r.at, which: null });
    if (!c.isCurrent()) return;
    if (!reply.ok) return c.problem(reply);
    c.download("m9-" + r.test + "-" + r.run + ".csv", formatLog(reply.record), "text/csv");
  }, null, "");
}

function fileRun(c, request, lock, start) {
  const { t, tr } = c, { role } = request;
  const csv = draft(c, "csv-" + role, tr("Paste the example CSV", "Cole o CSV do exemplo"), { kind: "text", max: MAX_TEXT, rows: 4, code: true });
  const download = action(c, "example-" + role, tr("Download example CSV", "Baixar CSV do exemplo"), async () => {
    const r = await c.send("example", { request });
    if (!c.isCurrent()) return;
    if (!r.ok) return c.problem(r);
    c.download("m9-" + role + ".csv", r.csv, "text/csv");
  }, lock, "");
  const add = action(c, "import-" + role, t("x.record.add"), () => start(csv), lock);
  // Text in the box, from a file or pasted, is not a record yet.
  const pending = p(c, t("x.record.pending"), "m9-confirm");
  pending.id = "pending-" + role;
  const waiting = () => {
    pending.hidden = !csv.input.value.trim();
    if (!lock) pending.hidden ? add.removeAttribute("aria-describedby") : add.setAttribute("aria-describedby", pending.id);
  };
  csv.input.addEventListener("input", waiting);
  waiting();
  return details(c, t("x.record.example") + " · CSV",
    note(c, tr("You can also use the example directly above. The CSV must match this case and run.",
      "Você também pode usar o exemplo diretamente acima. O CSV precisa ser o deste caso e desta corrida.")),
    actions(c, download), openText(c, csv, ".csv,.txt", text => text, t("x.record.pending")), csv.box, pending,
    actions(c, add));
}

function warning(c, role) {
  const shut = M.closesOf(c.s, { role });
  return stack(c, ...[["twins.s1", "loop"], ["supplies.t", "base"], ["twins.s3", "position"]].map(([key, which]) =>
    shut.includes(key) && (which !== "position" || role === "position") && p(c, c.t("x.warn." + which), "m9-warn")));
}

function editor(c, kind, value, readOnly = false) {
  const { el, t, tr } = c;
  const id = "editor-" + kind, title = t("x.editor." + kind) + " · Lua";
  if (readOnly) return details(c, title + " · " + t("x.saved"), el("pre", { text: value }));
  const src = draft(c, id, title, { kind: "text", code: true, rows: 14, max: M.MAX_CODE, value });
  const box = stack(c, src.box, note(c, tr("Running saves this code with the run.", "Ao correr, o código fica salvo com a corrida.")),
    actions(c, action(c, "reset-" + id, tr("Load example", "Carregar exemplo"), () => {
      src.input.value = example(kind);
      src.input.dispatchEvent(new Event("input", { bubbles: true }));
      src.input.focus();
    }, null, "quiet")));
  if (kind === "correction") return box;
  return el("details", { open: c.get(id, null) !== null }, el("summary", { text: title }), box);
}

function gainLine(c, gains) {
  if (!gains) return null;
  return p(c, c.t("x.gains.used", { x: gains.Kp ?? "—", y: gains.Ki ?? "—" }) + (gains.Kpos != null ? " · Kpos = " + gains.Kpos : ""), "m9-read");
}

function piSource(c, kind = "pi") {
  const r = c.s.runs.findLast(r => kind === "cascade" ? r.role === "position" : ["main", "test", "confirm", "base"].includes(r.role));
  return c.get("editor-" + kind, r ? c.s.codes[r.code] : example(kind));
}

// Assemble the request again on click. Only the correction may change its
// gains here. The second record of a pair and the unchanged PI use saved code.
function runPanel(c, role, test = null) {
  const { s, t, tr } = c, spec = M.ROLES[role], these = runs(s, role, test);
  const pair = ["main", "test", "confirm", "position"].includes(role), twice = pair && !these.length;
  const title = t("x.role." + role), id = "run-" + role;
  const base = runs(s, "base")[0], fixed = role === "unchanged" ? base : pair && these[0];
  const kind = role === "position" ? "cascade" : role === "correction" ? "correction" : "pi";
  const closed = spec.session > 1 && role !== "open";
  const knobs = fixed ? fixed.knobs : { ...M.gainsOf(s, role), ...(role === "position" ? { Kpos } : {}) };
  const last = these.at(-1) ?? base;
  const code = fixed ? s.codes[fixed.code] : kind === "correction" && last ? s.codes[last.code] : piSource(c, kind);
  const names = ["Kp", "Ki"];
  const gains = kind === "correction" ? names.map(k =>
    draft(c, "correction-" + k, k, { value: last ? last.knobs[k] : knobs[k] })) : [];
  function request() {
    const basic = { role, ...(test ? { test } : {}) };
    if (!closed) return basic;
    const source = fixed ? code : c.get("editor-" + kind, code);
    const settings = gains.length ? Object.fromEntries(gains.flatMap(({ input }, i) =>
      input.value.trim() ? [[names[i], decimal(input.value)]] : [])) : knobs;
    return { ...basic, code: source, knobs: settings };
  }
  const picked = request();
  let lock = M.lockOf(s, picked);
  if (!lock && (role === "zero" || role === "small")) {
    const needs = ["s1-sign", "s1-turn"].filter(id => !s.answers[id]);
    if (needs.length) lock = { why: "answer", needs };
  }
  const finished = lock?.why === "done";
  const current = role === "correction" ? t("x.corrections") + " " + these.length + " / " + spec.every : "";
  // The ladder charts show both runs, newest first, even after a change of ladder.
  const records = actions(c, ...(role === "ladder" ? runs(s, role).reverse() : these).map(r => downloadRun(c, r)));
  // With no gap seen, a lock names the two results as their fields do.
  const named = l => l && M.valueOf(s, "s2-kind") === "effect" ?
    { ...l, needs: l.needs.map(id => t("f." + id + ".effect") ? id + ".effect" : id) } : l;
  if (finished) return card(c, title, note(c, [t("x.saved"), current].filter(Boolean).join(" · ")), closed && gainLine(c, these.at(-1)?.knobs),
    closed && these.length > 0 && editor(c, kind, s.codes[these.at(-1).code], true), records);

  async function start(csv = null) {
    const ask = request();
    for (const g of gains) if (g.input.value.trim() && !Number.isFinite(decimal(g.input.value))) return invalid(c, g.input, tr("Check the gain.", "Confira o ganho."));
    const now = M.lockOf(s, ask);
    if (now) return c.problem(named(now));
    let r = await c.send("run", { request: ask, ...(csv ? { csv: csv.input.value } : {}) });
    if (!c.isCurrent()) return;
    if (!r.ok) {
      if (csv && r.line) return invalid(c, csv.input, t("log." + r.needs[0], { n: r.line }) || c.why(r));
      return c.problem(r);
    }
    if (twice) {
      const second = await c.send("run", { request: ask, state: r.state });
      if (!c.isCurrent()) return;
      if (!second.ok) {
        const message = tr("First run saved.", "Primeira corrida salva.") + " " + c.why(second);
        c.apply(r, { message, focus: id });
        return;
      }
      r = second;
    }
    if (saved(c, r, "csv-" + r.at)) {
      csv?.clear();
      if (closed && !fixed) c.put("editor-" + kind, null);
      gains.forEach(g => g.clear());
    }
  }
  const label = role === "ladder" ? t("x.run.ladder") : twice ? t("x.run.twice") : t("x.run") + " · " + title;
  const controls = [];
  if (closed) {
    if (gains.length) controls.push(grid(c, ...gains.map(g => g.box)),
      note(c, tr("Clear a gain only if you removed its knob from the Lua code.",
        "Deixe um ganho em branco apenas se retirou o botão dele do Lua.")));
    else controls.push(gainLine(c, knobs));
    // On S2.5 a refitted PI also has a peak check, using this same editor.
    controls.push(editor(c, kind, code, !!fixed));
  }
  const confirm = denied => stack(c,
    ...(denied?.why === "prediction" ? denied.needs.filter(id => M.FIELD.get(id)?.step !== c.step)
      .map(id => field(c, id, { revise: true })) : []),
    actions(c, action(c, id, label, () => start(), named(denied))));
  const gate = stack(c, confirm(lock));
  const panel = card(c, title, current && note(c, current), ...controls,
    role === "base" && !lock && forecast(c, "t"), warning(c, role),
    spec.low && lowPreview(c, role, request),
    gate, records,
    s.mode === "file" && fileRun(c, picked, lock, start));
  // A change of source or just one knob can make the saved prediction too
  // old. Recheck in place, keeping the caret and all partially typed answers.
  if (role === "correction") panel.addEventListener("input", e => {
    if (e.target.id !== "editor-correction" && !gains.some(g => g.input === e.target)) return;
    const now = M.lockOf(s, request());
    if (JSON.stringify(now) === JSON.stringify(lock)) return;
    lock = now;
    gate.replaceChildren(confirm(now));
  });
  return panel;
}

// Keep only the latest calculation per panel. A new answer redraws the
// step, whereas editing a gain or the Lua changes the inputs in place.
function cachedPreview(c, key, inputs, draw) {
  const target = stack(c);
  function current() {
    const item = c.recall(key);
    if (!item || item.inputs === inputs()) return item;
    c.remember(key, null);
    target.replaceChildren();
  }
  c.onEdit.push(current);
  const item = current();
  if (item) target.append(draw(item.result));
  return { target, save: (signature, result) => {
    c.remember(key, { inputs: signature, result });
    if (c.isCurrent() && current()) target.replaceChildren(draw(result));
  } };
}

// A preview uses neither a run of the kit nor its hidden settings. Mark the
// supply actually used, especially before S2 has a multimeter reading.
function forecast(c, gainId, proposed = null) {
  const { t, tr, s } = c, id = gainId.slice(0, 2);
  const main = gainId === "s2" && runs(s, "main")[0];
  const source = () => main ? s.codes[main.code] : piSource(c);
  const savedGains = gainId === "t" ? M.gainsOf(s, "base") : s.gains[gainId];
  const which = gainId === "t" ? "final" : gainId === "s2" ? "s1" : id;
  const inputs = () => {
    const volts = savedSupply(s, id);
    if (gainId === "s1") return JSON.stringify([M.valueOf(s, "s1-ladder"), volts]);
    const g = proposed ? proposed(true) : savedGains;
    return JSON.stringify([volts, volts == null ? s.measured[id] : null, M.motorOf(s, which), source(), g?.Kp, g?.Ki]);
  };
  const { target, save } = cachedPreview(c, "forecast-" + c.step, inputs, r => {
    const origin = {
      nominal: tr("Nominal supply", "Fonte nominal"), measured: tr("Meter reading", "Leitura do multímetro"),
      declared: tr("Saved supply", "Tensão salva"), example: t("x.record.example"),
    }[r.source];
    const g = proposed ? proposed(true) : savedGains;
    return stack(c,
      p(c, origin + " · " + r.supply + " V" + (g ? " · Kp = " + g.Kp + " · Ki = " + g.Ki : "")),
      p(c, t("viz.r.peak-drive") + " · " + r.peaks.drive.toFixed(3) + " · " + t("viz.col.limit") + " " + DEFAULT_MOTOR.ilim + " A"),
      p(c, t("viz.r.peak-brake") + " · " + r.peaks.brake.toFixed(3)),
      r.twin && preview(c, r));
  });
  const show = async () => {
    const gains = proposed?.();
    if (proposed && !gains) return;
    const signature = inputs();
    const r = await c.send("forecast", { gainId, code: source(), gains });
    if (!c.isCurrent()) return;
    if (!r.ok) return c.problem(r);
    save(signature, r);
    c.say(t("x.ready"));
  };
  return stack(c, gainId === "t" && note(c, tr(
    "Check the current peaks on the main speed profile at the saved supply. The baseline uses the 0 → 4 rad/s step.",
    "Confira os picos de corrente no perfil principal de velocidade com a tensão salva. A corrida de base usa o degrau de 0 → 4 rad/s.")),
  main && note(c, tr("This preview uses the Lua saved with the main recording.", "Esta prévia usa o Lua salvo com a gravação principal.")),
  main && editor(c, "pi", source(), true),
  c.step === "s2-2" && !main && editor(c, "pi", source()),
  actions(c, action(c, "forecast-" + gainId, t("x.run.twin"), show, null, "")), target);
}

function gainPanel(c, id) {
  const { s, t, tr } = c, first = id === "s2", which = id.slice(0, 2), g = s.gains[id];
  const fixed = first ? frozen(s) : runs(s, "base").length > 0;
  const fresh = g && (first || g.at > M.latest(s.twins[which]).at);
  const title = t("x.gains." + id), info = stack(c,
    fresh && gainLine(c, g), g?.by === "given" && note(c, t("x.supplied")),
    !first && !fresh && p(c, t("x.warn.gains"), "m9-warn"));
  if (fixed) return card(c, title, info, fresh && forecast(c, id));
  const controls = ["Kp", "Ki"].map(k => draft(c, id + "-" + k, k, { min: 0, value: fresh ? g[k] : "" }));
  function proposed(readOnly = false) {
    const [Kp, Ki] = controls.map(x => decimal(x.input.value));
    if (readOnly) return { Kp, Ki };
    const r = M.setGains(s, id, { Kp, Ki });
    if (!r.ok) {
      if (r.why === "value") {
        const bad = !(Kp >= 1e-6 && Kp <= 100) ? 0 : 1;
        invalid(c, controls[bad].input, bad ? "Ki · 0.000001 … 10000" : "Kp · 0.000001 … 100");
      } else c.problem(r);
      return null;
    }
    return { Kp, Ki };
  }
  const save = () => {
    const gains = proposed();
    if (gains && saved(c, M.setGains(s, id, gains), "save-gains-" + id)) controls.forEach(x => x.clear());
  };
  return card(c, title, info, grid(c, ...controls.map(x => x.box)),
    note(c, tr("The example PI takes Kp from 0.005 to 0.3 and Ki from 0.1 to 30.",
      "O PI de exemplo aceita Kp de 0.005 a 0.3 e Ki de 0.1 a 30.")),
    (first || id === "s3-end" || !M.valueOf(s, "s2-confirm-run") ||
      runs(s, "confirm", testId(M.valueOf(s, "s2-confirm-run"))).length > 0) && editor(c, "pi", piSource(c)),
    forecast(c, id, proposed),
    actions(c, action(c, "save-gains-" + id, tr("Save gains", "Salvar ganhos"), save)));
}

function fitTable(c, part) {
  const { t, tr } = c, rows = part.rows.filter(([kind]) => kind === "repeats");
  const values = part.rows.filter(([kind, k]) => kind === "fit" && k !== "rms");
  const n = rows[0].slice(3).filter(Array.isArray).length;
  return stack(c,
    table(c, t("viz.model.fit"), [t("viz.col.parameter"), t("viz.col.value"), t("viz.col.range")],
      values.map(([, k, , [v, lo, hi]]) => [t("x.param." + k), shown(v), shown(lo) + " … " + shown(hi)])),
    note(c, t("x.fit.repeats", { n })),
    details(c, t("viz.col.range"), table(c, tr("Estimates by repetition", "Estimativas por repetição"),
      [tr("Repetition", "Repetição"), ...rows.map(([, k]) => t("x.param." + k))],
      rows[0].slice(3).map((_, i) => [i + 1, ...rows.map(row => {
        const cell = row[i + 3];
        return Array.isArray(cell) ? shown(cell[0]) : t("fit." + cell) || t("viz.none");
      })]))));
}

function showPart(c, id, render) {
  const target = stack(c, note(c, c.t("x.running")));
  async function load() {
    const r = await c.send("part", { part: id }, { quiet: true });
    if (!c.isCurrent()) return;
    if (r.ok && r.part.rows) target.replaceChildren(render(c, r.part));
    else target.replaceChildren(p(c, c.why(r.ok ? r.part : r), "m9-error"),
      action(c, "retry-" + id, c.tr("Try again", "Tentar de novo"), load, null, "quiet"));
  }
  load();
  return target;
}

// v+ and v− are sizes. A minus sign is told apart from any other bad number.
function friction(c, id) {
  const say = (message, bad) => {
    const input = box.querySelector("#" + id);
    c.say(bad && !input.disabled && decimal(input.value) < 0 ? c.t("f." + id) + " — " + c.t("x.positive") : message, bad);
  };
  const box = field({ ...c, say }, id);
  return box;
}

function fitPanel(c) {
  const { s, t, tr } = c, own = M.latest(s.twins.s1);
  const recent = own?.run === runs(s, "ladder").at(-1)?.at && own?.by === "fit";
  const lock = M.lockOf(s, "fit") ?? (!s.answers["s1-expected"] ? { why: "answer", needs: ["s1-expected"] } : null);
  const fit = async () => {
    const r = await c.send("part", { part: "fit" });
    if (!c.isCurrent()) return;
    if (!r.ok) return c.problem(r);
    if (!r.part.motor) return c.say(t("fit." + r.part.detail) || c.why(r.part), true);
    saved(c, M.setTwin(s, r.part.motor, r.part.run), "fit");
  };
  return card(c, t("x.fit"), grid(c, field(c, "s1-hand-k"), friction(c, "s1-hand-vpos"), friction(c, "s1-hand-vneg"), field(c, "s1-expected")),
    !frozen(s) && actions(c, action(c, "fit", t("x.fit"), fit, lock)),
    recent && !lock ? showPart(c, "fit", fitTable) : motor(c),
    own && !recent && own.by === "fit" && note(c, tr("The saved fit uses the previous ladder.", "O ajuste salvo usa a escada anterior.")));
}

function secondTwin(c, which) {
  const { s, t, tr, el } = c, manual = which === "s3", old = M.latest(s.twins[which]);
  const closed = runs(s, "base").length || (manual && runs(s, "position").length);
  const title = t(manual ? "x.second" : "x.refit");
  if (closed) return old?.parameter ? card(c, title, motor(c, which)) : null;
  const select = draft(c, which + "-param", t("x.refit.which"), {
    kind: "choice", options: Object.keys(REFIT).map(k => [k, t("x.param." + k)]), value: old?.parameter ?? "tau",
  });
  const result = c.recall("refit");
  const refit = async () => {
    const parameter = select.input.value;
    const r = await c.send("refit", { which: parameter });
    if (!c.isCurrent()) return;
    if (!r.ok) return c.say(t("fit." + r.why) || c.why(r), true);
    const next = M.refit(s, which, { parameter, value: r.fit.twin[parameter] });
    if (saved(c, next, "refit-" + which)) {
      c.remember("refit", { at: next.state.clock, ...r.fit });
      select.clear();
    }
  };
  const entry = draft(c, which + "-value", t("viz.col.value"), { min: 0, value: old?.value });
  if (manual) {
    // The slider covers the same search interval as S2. A typed proposal
    // outside that interval still goes through the session's own validation.
    const slider = el("input", { type: "range", step: "any" });
    const tune = () => {
      const key = select.input.value, bounds = REFIT[key]?.range;
      slider.hidden = !bounds;
      if (!bounds) return;
      slider.setAttribute("aria-label", t("x.param." + key));
      [slider.min, slider.max] = bounds;
      const typed = decimal(entry.input.value);
      slider.value = Number.isFinite(typed) ? typed : M.motorOf(s)[key];
    };
    slider.addEventListener("input", () => {
      entry.input.value = shown(Number(slider.value));
      entry.input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    select.input.addEventListener("change", () => {
      entry.input.value = "";
      entry.input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    entry.input.addEventListener("input", tune);
    tune();
    entry.box.append(slider);
  }
  const save = () => {
    const change = { parameter: select.input.value, value: decimal(entry.input.value) };
    const r = M.refit(s, which, change);
    if (r.why === "value") return invalid(c, entry.input, t("x.param." + change.parameter) + " · " + tr("Check the value.", "Confira o valor."));
    if (saved(c, r, "refit-" + which)) { select.clear(); entry.clear(); }
  };
  const remove = () => saved(c, M.refit(s, which, null), "refit-" + which);
  const panel = stack(c, select.box, manual && entry.box,
    actions(c, action(c, "refit-" + which, t(manual ? "x.second" : "x.refit.search"), manual ? save : refit),
      old?.parameter && action(c, "drop-" + which, t("x.second.drop"), remove, null, "quiet")),
    motor(c, which), !manual && old?.parameter && result?.at === old.at && stack(c,
      p(c, t("x.refit.result", { x: shown(result.before), y: shown(result.after) })),
      result.edge && note(c, t("x.refit.edge"))));
  return el("details", { class: "m9-card", open: !!old?.parameter || c.get(select.input.id, null) !== null },
    el("summary", { text: title }), panel);
}

function chart(c, role, test = null) {
  return runs(c.s, role, test).length ? evidence(c, { role, test }) : null;
}

function entry(c) {
  const { step, lang, el, tr } = c, i = Number(step.at(-1)) - 1;
  const [session, number] = [[1, 3], [2, 3], [3, 3], [2, 1], [2, 4]][i];
  const slug = ["m3-measure-the-motor", "m3-velocity-loop", "m3-position-cascade"][session - 1];
  return card(c, c.t("x.before"), fields(c, ...M.FIELDS.filter(f => f.step === step).map(f => f.id)),
    actions(c, el("a", { href: "/" + lang + "/lab-guides/" + slug + "/", text: "M3 · S" + session + " · " + tr("Step ", "Passo ") + number }),
      i === 3 && el("a", { href: "/" + lang + "/digital-control/motor-cascade-control/", text: tr("Motor cascade", "Cascata do motor") })));
}

function firstSession(c) {
  const { s, step, t, tr } = c;
  const chosen = M.valueOf(s, "s1-ladder"), ladder = chosen === "b" ? CALIBRATION.ladderB : CALIBRATION.ladder;
  const source = s.mode === "file" ? t("x.record.example") : t("x.supply.s1") + " · " + savedSupply(s, "s1") + " V";
  switch (step) {
    case "s1-1": {
      const both = runs(s, "zero").length && runs(s, "small").length;
      return stack(c, supply(c, "s1"), card(c, t("x.before"), fields(c, "s1-sign", "s1-turn")),
        grid(c, runPanel(c, "zero"), runPanel(c, "small")),
        chart(c, "zero"), chart(c, "small"),
        both > 0 && card(c, t("x.after"), fields(c, "s1-zero-seen", "s1-sign-seen", "s1-turn-seen")));
    }
    case "s1-2": {
      const predicted = !M.lockOf(s, "s1-3") && s.answers["s1-peak"];
      return stack(c, card(c, t("x.before"), motor(c, "sheet"), note(c, source), field(c, "s1-ladder")),
        chosen && card(c, t("viz.r.speed"), grid(c, ...ladder.levels.map((v, i) => field(c, "s1-step-" + (i + 1), { prefix: v + " V · " })))),
        chosen && card(c, t("f.s1-peak"), field(c, "s1-peak"), predicted && forecast(c, "s1")));
    }
    case "s1-3":
      return stack(c, note(c, source), p(c, answerText(c, "s1-ladder")), runPanel(c, "ladder", "ladder-" + chosen), chart(c, "ladder"));
    case "s1-4":
      return stack(c, chart(c, "ladder"), fitPanel(c), s.twins.s1 && card(c, t("x.after"),
        q(c, "s1-residual"), field(c, "s1-residual"), q(c, "s1-range"), field(c, "s1-range")));
    case "s1-5":
      return stack(c, card(c, t("x.before"), motor(c), note(c, source),
        table(c, t("viz.voltage"), [tr("Duration (s)", "Duração (s)"), t("viz.voltage")],
          reserved().map(x => [x.time, x.volts ?? tr("Coasting", "Roda livre")])), field(c, "s1-speed", { revise: M.lockOf(s, { role: "reserved" })?.why === "prediction" })),
        runPanel(c, "reserved"), chart(c, "reserved"),
        runs(s, "reserved").length > 0 && card(c, t("x.after"), q(c, "s1-why"), field(c, "s1-why")));
  }
}

function cGuide(c) {
  return c.el("a", { href: "/" + c.lang + "/digital-control/motor-lua-to-c/", text: c.tr("From Lua to portable C", "De Lua para C portátil") });
}

function cIntro(c) {
  const { s, el, tr, t } = c;
  const nominal = k => Number(example("pi").split('knob("' + k + '", ')[1].split(",")[0]);
  const gains = M.gainsOf(s, "main") ?? { Kp: nominal("Kp"), Ki: nominal("Ki") };
  const src = studentPartOf(cExample({ ...gains, Kpos }).text);
  return stack(c, card(c, t("x.before"), field(c, "s2-route"), cGuide(c),
    note(c, s.gains.s2 ? t("x.gains.s2") : tr("Example gains. Save yours in the next step.", "Ganhos do exemplo. Salve os seus no próximo passo.")),
    details(c, "C · " + t("x.editor.pi") + " + " + t("x.editor.cascade"), el("pre", { text: src })),
    ...["pi", "cascade"].map(kind => details(c, t("x.editor." + kind) + " · Lua", el("pre", { text: example(kind) })))),
  card(c, tr("Find these parts in C", "Localize no C"), fields(c, "s2-c-gain", "s2-c-limit", "s2-c-state"),
    actions(c, go(c, "s2-1"), go(c, "c", t("x.c.compare"))),
    !s.c?.test && note(c, "C · " + t("x.c.not-done"))));
}

function cResult(c, part) {
  const { t, tr } = c;
  return grid(c, ...["speed", "position"].map(kind => {
    const row = name => part.rows.find(r => r[0] === kind && r[1] === name);
    const [, , y, value] = row("largest"), first = row("first")?.[3];
    const title = t("x.editor." + (kind === "speed" ? "pi" : "cascade"));
    if (typeof value === "string") {
      const [why, x] = value.split(" ");
      return card(c, title, p(c, t("c." + why, { x }) || t("x.c.not-done")));
    }
    const [x, , same] = value;
    const [lua, number] = first?.[2].split(" ") ?? [];
    return card(c, title, p(c, t(same ? "x.c.checked" : "x.c.different")),
      p(c, t("x.c.largest", { x: x === "infinite" ? "∞" : x, y })),
      first && p(c, t("x.c.first", { n: first[1], x: first[0] })),
      first && p(c, t("x.c.values", { x: lua, y: number })),
      !row("covered")[3][0] && p(c, t("x.c.uncovered"), "m9-warn"),
      note(c, tr("Inputs compared", "Entradas comparadas") + " · " + row("used")[3]));
  }));
}

function cPanel(c) {
  const { s, t, tr, el } = c;
  const gains = { ...M.gainsOf(s, "main"), Kpos }, file = cExample(gains);
  // An omitted loop or source stays empty on the next comparison.
  const old = key => s.c ? s.codes[s.c[key]] ?? "" : undefined;
  const area = (id, label, value, max = M.MAX_CODE) => draft(c, "c-" + id, label, { value, max, kind: "text", code: true, rows: 10 });
  const a = area("source", t("x.c.source"), old("source") ?? studentPartOf(file.text));
  const b = area("speed", t("x.editor.pi") + " · Lua", old("speed") ?? piSource(c));
  const d = area("position", t("x.editor.cascade") + " · Lua", old("position") ?? piSource(c, "cascade"));
  const out = area("test", t("x.c.paste"), s.c?.test ? M.unpackTest(s.c.test) : "", MAX_TEXT);
  const compare = () => {
    const source = a.input.value, test = out.input.value;
    if (!test.trim()) return invalid(c, out.input, t("x.c.paste"));
    if (!b.input.value.trim() && !d.input.value.trim()) return invalid(c, b.input, tr("Give at least one Lua controller.", "Informe ao menos um controlador Lua."));
    const r = M.saveC(s, { test, source: source.trim() ? studentPartOf(source) ?? source : null,
      speed: b.input.value.trim() ? b.input.value : null, position: d.input.value.trim() ? d.input.value : null });
    if (r.why === "record") {
      const line = /line (\d+)/.exec(r.detail)?.[1];
      return invalid(c, out.input, t("c." + r.needs[0], { n: line }) || c.why(r));
    }
    if (saved(c, r, "compare-c")) [a, b, d, out].forEach(control => control.clear());
  };
  return stack(c,
    card(c, "1 · " + file.name, cGuide(c), gainLine(c, gains),
      p(c, tr("Download the C99 example with your saved gains. Edit and run it on your computer. The page reads text only.",
        "Baixe o exemplo em C99 com os ganhos salvos. Edite e execute no computador. A página só lê texto.")),
      actions(c, action(c, "download-c", tr("Download ", "Baixar ") + file.name, () => c.download(file.name, file.text, "text/x-csrc"))),
      ...COMMANDS.map(cmd => stack(c, el("strong", { text: cmd.system }), el("pre", { text: cmd.build + "\n" + cmd.run })))),
    card(c, "2 · C + Lua", note(c, t("x.small-screen")),
      p(c, tr("Open your .c file or paste the part between the YOUR CONTROLLER marks. Leave a Lua box empty to skip that loop.",
        "Abra seu arquivo .c ou cole o trecho entre as marcas YOUR CONTROLLER. Deixe uma caixa de Lua vazia para omitir aquela malha.")),
      openText(c, a, ".c", text => studentPartOf(text) ?? text), a.box, grid(c, b.box, d.box)),
    card(c, "3 · " + OUTPUT_NAME, openText(c, out, ".txt"), out.box,
      actions(c, action(c, "compare-c", t("x.c.compare"), compare)),
      note(c, tr("Only the saved inputs appear in the comparison. The page cannot check which C file produced the output.",
        "A comparação usa as entradas salvas. A página não consegue conferir qual arquivo C produziu a saída."))),
    s.c?.test ? showPart(c, "c", cResult) : note(c, "C · " + t("x.c.not-done")));
}

function menuRuns(c, role) {
  const { s, t } = c, choice = role === "test" ? "s2-test-run" : "s2-confirm-run";
  const selected = M.valueOf(s, choice), test = selected ? testId(selected) : null;
  const lock = M.lockOf(s, { role, ...(test ? { test } : {}) });
  const ids = role === "test" ? ["s2-if-first", "s2-if-second", "s2-keeps"] : ["s2-expected"];
  const ready = ids.some(id => !M.lockOf(s, id));
  return stack(c, card(c, t("x.role." + role), field(c, choice),
    ready && role === "test" && q(c, "s2-if-first"),
    ready && role === "test" && q(c, M.valueOf(s, "s2-kind") === "effect" ? "s2-keeps.effect" : "s2-keeps"),
    ready && grid(c, ...ids.map(id => field(c, id, { revise: lock?.why === "prediction" && lock.needs.includes(id) })))),
    test && runPanel(c, role, test), test && chart(c, role, test));
}

// One comparison at a time. Never combine records from different profiles
// on the same axis or use today's draft to describe an earlier experiment.
function review(c, roles) {
  const { s, t, tr, el } = c, groups = new Map();
  for (const r of s.runs) if (roles.includes(r.role)) groups.set(r.test, r.role);
  if (!groups.size) return null;
  const key = "compare-" + c.step, last = c.get(key), chosen = groups.has(last) ? last : groups.keys().next().value;
  const role = groups.get(chosen), selected = runs(s, role, chosen);
  const select = el("select", { id: key }, ...Array.from(groups, ([test, role]) => {
    const menu = M.menuOf(test);
    return el("option", { value: test, text: menu ? t("menu." + menu.id) : t("x.role." + role) });
  }));
  select.value = chosen;
  select.addEventListener("change", () => { c.put(key, select.value); c.refresh(key); });
  return card(c, tr("Compare records", "Comparar registros"),
    el("label", { for: key, text: tr("Choose a profile", "Escolha o perfil") }), select,
    note(c, t("x.role." + role) + " · " + selected.length + " / 2"),
    chart(c, role, chosen));
}

function endGains(c, which) {
  if (M.valueOf(c.s, which + "-decision") !== "refit") return null;
  if (!M.motorOf(c.s, which)) return p(c, c.t(which === "s3" ? "q.s3-decision" : "q.s2-rule.refit"), "m9-warn");
  return stack(c, q(c, which + "-end"), gainPanel(c, which + "-end"));
}

function secondSession(c) {
  const { s, t, tr, step } = c;
  switch (step) {
    case "s2-0": return cIntro(c);
    case "s2-1":
      return stack(c, card(c, t("x.before"), motor(c), savedSupply(s, "s1") != null && note(c, t("x.supply.s1") + " · " + savedSupply(s, "s1") + " V"),
        c.el("a", { href: "/" + c.lang + "/digital-control/motor-cascade-control/", text: tr("Velocity loop and gains", "Malha de velocidade e ganhos") })),
        gainPanel(c, "s2"), s.gains.s2 && actions(c, go(c, "c", t("x.c.compare"))));
    case "s2-2": {
      const acknowledged = s.notice !== null, declared = !!s.supplies.s2;
      return stack(c, supply(c, "s2"),
        card(c, t("x.before"), q(c, "s2-use"), p(c, t("x.notice"), "m9-warn"),
          !acknowledged && actions(c, action(c, "notice", t("x.notice.read"), () => saved(c, M.showNotice(s), declared ? "forecast-s2" : "measure-s2"))),
          acknowledged && declared && stack(c, gainLine(c, M.gainsOf(s, "main")), p(c, t("menu.main")), forecast(c, "s2"),
            q(c, "s2-gap"), field(c, "s2-gap"))));
    }
    case "s2-3": {
      const done = runs(s, "main").length === 2;
      return stack(c, q(c, "s2-use"), runPanel(c, "main"), chart(c, "main"),
        done && card(c, t("x.after"), field(c, "s2-where")),
        done && s.answers["s2-where"] && stack(c,
          card(c, t("viz.r.lag"), q(c, "s2-sum.a"), q(c, "s2-sum"), fields(c, "s2-sum", "s2-sum-why")),
          card(c, t("viz.start"), q(c, "s2-kit-start"), fields(c, "s2-kit-start", "s2-twin-start"))));
    }
    case "s2-4": {
      const effect = M.valueOf(s, "s2-kind") === "effect";
      return stack(c, card(c, t("x.before"), q(c, "s2-use"), p(c, t("menu.main")),
        p(c, t("q.s2-stretch", { x: answerText(c, "s2-where") })), q(c, "s2-effect"),
        field(c, "s2-kind"), fields(c, "s2-cause", "s2-rival", "s2-effect")),
      menuRuns(c, "test"),
      runs(s, "test").length > 0 && card(c, t("x.after"), q(c, effect ? "s2-fell.effect" : "s2-fell"), field(c, "s2-fell")),
      actions(c, go(c, "s2-3", t("menu.main"))));
    }
    case "s2-5":
      return stack(c, card(c, t("x.before"), q(c, "s2-use"), ...["twice", "accept", "refit", "reject"].map(x => q(c, "s2-rule." + x)), motor(c)),
        secondTwin(c, "s2"), review(c, ["main", "test"]), menuRuns(c, "confirm"),
        card(c, t("x.after"), field(c, "s2-decision"), q(c, "s2-tested"), field(c, "s2-tested"),
          M.valueOf(s, "s2-decision") === "reject" && stack(c, q(c, "s2-reject"), field(c, "s2-reject"))),
        endGains(c, "s2"));
  }
}

function thirdSession(c) {
  const { s, t, step } = c;
  switch (step) {
    case "s3-1": {
      const lock = M.lockOf(s, { role: "position" });
      return stack(c, supply(c, "s3"), card(c, t("x.before"), q(c, "s3-use"), q(c, "s3-gains"), gainLine(c, M.gainsOf(s, "position")),
        motor(c), fields(c, "s3-stop-1", "s3-stop-2"), q(c, "s3-risk"), field(c, "s3-risk")),
      q(c, "s3-decision"), secondTwin(c, "s3"),
      M.motorOf(s, "s3") && grid(c, ...[1, 2].map(n => field(c, "s3-second-" + n, { revise: lock?.why === "prediction" }))));
    }
    case "s3-2": return stack(c, q(c, "s3-use"), q(c, "s3-gains"), runPanel(c, "position"), chart(c, "position"));
    case "s3-3": return stack(c, q(c, "s3-use"), chart(c, "position"));
    case "s3-4": return stack(c, q(c, "s3-decision"), q(c, "s3-3"), chart(c, "position"),
      card(c, t("x.after"), field(c, "s3-decision"), q(c, "s3-largest"), field(c, "s3-largest"), q(c, "s3-range"), field(c, "s3-range")),
      motor(c, "s3"), endGains(c, "s3"));
  }
}

function lowPreview(c, role, request) {
  const { s, t, tr } = c;
  const id = "low-" + role, base = runs(s, "base")[0];
  const inputs = () => JSON.stringify([M.lowSupply(s), M.motorOf(s, "final"), base.scale, M.openDuty(s), request()]);
  const { target, save } = cachedPreview(c, id, inputs, last => stack(c,
    note(c, tr("Last twin run", "Última corrida do gêmeo") + " · " + last.supply + " V"),
    last.knobs && gainLine(c, last.knobs), preview(c, last)));
  const show = async () => {
    const ask = request(), signature = inputs();
    const r = await c.send("low", { request: ask });
    if (!c.isCurrent()) return;
    if (!r.ok) return c.problem(r);
    // Only the next render may show the result, after committing sawLow.
    if (saved(c, r, id)) save(signature, {
      profile: r.profile, twin: r.twin, role, supply: M.lowSupply(s), knobs: ask.knobs,
    });
  };
  return stack(c, actions(c, action(c, id, t("x.run.twin") + " · " + t("x.role." + role), show, null, "")), target);
}

function transfer(c) {
  const { s, t, tr, step } = c, base = runs(s, "base")[0], duty = M.openDuty(s);
  const statement = n => p(c, t("t.statement." + n));
  const terms = () => card(c, t("x.h.statement"), statement(11), statement(12), statement(13));
  const setup = () => card(c, t("x.role.base"), motor(c, "final"), gainLine(c, base?.knobs),
    note(c, t("x.supply.t") + " · " + base.supply + " V"), p(c, t("x.open.duty", { x: duty })));
  switch (step) {
    case "t-1": {
      const lock = M.lockOf(s, { role: "base" });
      return stack(c, card(c, t("x.h.statement"), statement(1), statement(2), motor(c, "final")),
        supply(c, "t"), lock?.why === "new-gains" && actions(c, go(c, lock.needs[0] === "s2-end" ? "s2-5" : "s3-4", t("x.gains." + lock.needs[0]))),
        runPanel(c, "base"), chart(c, "base"));
    }
    case "t-2": {
      const items = [["t-quantities"], ["t-open-speed"], ["t-lag", "t-lag-how"],
        ["t-plan", "t-plan-lag", "t-plan-how", "t-plan-overshoot"], ["t-final-speed", "t-final-why"]];
      const lock = M.lockOf(s, "t-3");
      return stack(c, setup(), chart(c, "base"), terms(), statement(1), statement(3),
        ...items.map((ids, i) => card(c, t("t.statement." + (i + 4)),
          grid(c, ...ids.map(id => field(c, id, { revise: lock?.why === "prediction" && lock.needs.includes(id) }))))));
    }
    case "t-3":
      return stack(c, setup(), terms(), supply(c, "t-low"), statement(14),
        runPanel(c, "open"), runs(s, "open").length > 0 && runPanel(c, "unchanged"),
        runs(s, "unchanged").length > 0 && runPanel(c, "correction"), chart(c, "base"));
    case "t-4":
      return stack(c, setup(), terms(), chart(c, "base"),
        card(c, t("x.after"), statement(10), fields(c, "t-compare", "t-cost", "t-untested")),
        details(c, t("x.editor.correction"), ...runs(s, "correction").map((r, i) =>
          stack(c, p(c, t("viz.t.correction", { n: i + 1 })), gainLine(c, r.knobs), c.el("pre", { text: s.codes[r.code] })))),
        actions(c, go(c, "t-3", tr("Return to the 9 V runs", "Voltar às corridas a 9 V"))));
  }
}

export function renderStep(c) {
  const { s, step, t } = c;
  if (step.startsWith("e-")) return stack(c, q(c, step), entry(c));
  const lock = M.lockOf(s, step);
  if (lock) return stack(c, p(c, c.why(lock), "m9-note"));
  if (step === "c") return cPanel(c);
  const render = { s1: firstSession, s2: secondSession, s3: thirdSession, t: transfer }[step.split("-")[0]];
  const onEdit = [];
  const content = stack(c, p(c, t("q." + step)), render({ ...c, onEdit }));
  if (onEdit.length) content.addEventListener("input", () => onEdit.forEach(check => check()));
  return content;
}

// A run as the charts and the report call it, not by its id or the kit's counter.
function recordName(c, r) {
  return M.ROLES[r.role].session === 4 ? runTitle(c, r) : runTitle(c, r) + " · " + runNumber(c, r);
}
// A part of the check of a file, in words. part: one of partsOf for c.s.
export function partName(c, part) {
  const { tr } = c;
  if (part.kind === "run") return tr("Record made again: ", "Registro refeito: ") + recordName(c, c.s.runs[part.runs[0]]);
  if (part.kind === "peak") return tr("Current peaks: ", "Picos de corrente: ") + partTitle(c, part) +
    (part.id === "t-peak" ? tr(" · transfer", " · transferência") : "");
  if (["reserved", "open", "transfer"].includes(part.kind)) return tr("Readings: ", "Leituras: ") + partTitle(c, part);
  return partTitle(c, part);
}

// ---- the printed report ----
// m9.js decides which results the student may see already. This part only
// words them. Codes and answers are always text nodes. Digits and units are
// the ones of the comparison tables on the page (numberFor in m9-charts.js).
const entriesOf = kept => kept ? [kept.first, ...kept.later] : [];
const capital = text => text.charAt(0).toUpperCase() + text.slice(1);
const sessionCode = step => step.split("-")[0].toUpperCase();
function digits(name, v, difference = false) {
  if (!Number.isFinite(v)) return "—";
  const [x, n] = name.endsWith("-time") ? [1000 * v, name === "start-time" ? 0 : 1]
    : name === "overshoot" ? [100 * v, 1]
    : name.endsWith("gap") || name === "missing" && difference ? [v, 0]
    : ["lag", "missing", "lag-error"].includes(name) ? [v, 1]
    : name === "speed" ? [v, difference ? 3 : 2]
    : [v, name === "final-duty" && difference ? 4 : 3];
  return (Number(x.toFixed(n)) || 0).toFixed(n);
}
function noReading(c, why) {
  const [reason, who] = String(why).split(" ");
  const where = { kit: "Kit", twin: c.t("viz.col.twin"), base: c.t("viz.t.base") }[who];
  return [where, c.t("crit." + reason) || c.t("viz.none")].filter(Boolean).join(": ");
}
const definitions = (c, rows) => c.el("dl", {}, ...rows.filter(Boolean).flatMap(([name, ...values]) =>
  [c.el("dt", { text: name }), ...values.map(text => c.el("dd", { text }))]));

function runTitle(c, r) {
  const { t, tr } = c, menu = M.menuOf(r.test);
  if (r.role === "main") return t("menu.main");
  if (r.role === "ladder") return capital(t("x.role.ladder")) + " " + r.test.at(-1).toUpperCase();
  if (r.role === "position") return tr("Position cascade", "Cascata de posição") + ": " + CALIBRATION.criteria.position.refs.join(" → ") + " rad";
  if (r.role === "correction") return t("viz.t.correction", { n: runs(c.s, "correction").indexOf(r) + 1 });
  if (M.ROLES[r.role].session === 4) return t("viz.t." + r.role);
  return capital(t("x.role." + r.role)) + (menu ? " · " + t("menu." + menu.id) : "");
}
// Number runs as the charts do, not by the kit's internal counter.
function runNumber(c, r) {
  return c.t("viz.col.run", { n: runs(c.s, r.role, r.role === "ladder" ? null : r.test).indexOf(r) + 1 });
}
function runName(c, r) {
  const alike = runs(c.s, r.role, r.role === "ladder" ? null : r.test);
  return runTitle(c, r) + (alike.length > 1 && r.role !== "correction" ? " · " + runNumber(c, r) : "");
}
function twinName(c, which) {
  const own = which === "final" ? runs(c.s, "base")[0]?.base.final ?? "s1" : which;
  return c.t({ s1: "viz.twin", s2: "viz.twin.refit", s3: "viz.twin.second" }[own]);
}

// A run pins the choice in force when it started. That choice only
// explains an answer saved after it. An older answer may have survived
// several changes of ladder or of the question in S2.
function choiceAt(s, choice, id, entry) {
  const kept = s.answers[choice];
  if (!entry) return M.valueOf(s, choice); // a blank on the current form
  const then = entriesOf(kept).findLast(e => e.at < entry.at);
  if (!then) return null;
  if (!kept.dropped || then === M.latest(kept) || then.at + 1 === entry.at) return then.value;
  const pinned = s.runs.some(r => r.base.answers[id] === entry.at && r.base.answers[choice] === then.at);
  return pinned ? then.value : null;
}
function answerName(c, id, entry) {
  const { s, t, tr } = c, name = t("f." + id);
  const level = /^s1-step-(\d)$/.exec(id)?.[1];
  if (level) {
    const ladder = choiceAt(s, "s1-ladder", id, entry);
    const volts = ladder && (ladder === "b" ? CALIBRATION.ladderB : CALIBRATION.ladder).levels[level - 1];
    return (volts ? volts + " V" : tr("Unknown ladder", "Escada desconhecida")) + " · " + name;
  }
  const effect = t("f." + id + ".effect");
  if (!effect) return name;
  const kind = choiceAt(s, "s2-kind", id, entry);
  if (kind) return kind === "effect" ? effect : name;
  const neutral = id === "s2-fell" ? effect : tr("Result ", "Resultado ") + (id === "s2-if-first" ? 1 : 2);
  return neutral + tr(" · unknown choice", " · escolha desconhecida");
}
const answerLine = (c, id, entry) => entry.unsure ?
  c.tr("I don't know yet. My doubt: ", "Ainda não sei. Minha dúvida: ") + entry.doubt : answerText(c, id, entry);
// The prediction that a run was made with, even after a later revision.
function predicted(c, r, id) {
  const entry = entriesOf(c.s.answers[id]).find(e => e.at === r.base.answers[id]);
  return entry ? answerLine(c, id, entry) : "—";
}
function answerRows(c, { id, prediction, kind }) {
  const { s, t, tr } = c, kept = s.answers[id], all = entriesOf(kept);
  const suffix = prediction && kind !== "text" && !id.startsWith("s1-hand-") ? " · " + tr("prediction", "previsão") : "";
  const rows = [];
  for (const [i, entry] of all.entries()) {
    const title = answerName(c, id, entry) + suffix;
    if (rows.at(-1)?.[0] !== title) rows.push([title]);
    let text = answerLine(c, id, entry);
    if (all.length > 1 || kept.dropped) {
      const used = s.runs.filter(r => r.base.answers[id] === entry.at).map(r => runName(c, r));
      text = (i ? t("x.revision", { n: i }) : t("x.first")) + ": " + text +
        (used.length ? " (" + tr("saved before: ", "salva antes de: ") + used.join("; ") + ")" : "");
    }
    rows.at(-1).push(text);
  }
  if (kept.dropped) rows.at(-1).push(tr("Revisions omitted: ", "Revisões omitidas: ") + kept.dropped);
  return rows;
}

// The clock also counts the entry and the reveal, which no delivery has.
function lastChange(s) {
  return Math.max(0, ...[s.answers, s.supplies, s.twins].flatMap(Object.values).flatMap(entriesOf).map(e => e.at),
    ...[...Object.values(s.gains), ...s.runs, ...s.low.seen].map(e => e.at), ...Object.values(s.hints), ...Object.values(s.resumed), s.notice, s.low.first, s.c?.at ?? 0);
}
function changesSinceDelivery(c) {
  const { s, tr } = c, at = s.delivered.at;
  const changed = tr(", changed since then", ", com alterações posteriores");
  if (lastChange(s) > at) return changed;
  if (s.clock === at || !Object.keys(s.measured).length) return "";
  const meter = c.get("deliveryMeter", null);
  if (meter?.caseId !== s.caseId || meter.at !== at || !meter.readings)
    return tr(". This copy cannot show whether meter readings changed since then.",
      ". Esta cópia não informa se houve mudanças nas leituras do multímetro desde então.");
  return M.SUPPLIES.some(id => s.measured[id] !== meter.readings[id]) ? changed : "";
}
function reportOverview(c) {
  const { s, t, tr } = c, file = s.mode === "file", d = s.delivered, next = M.nextOf(s)?.step;
  const evidence = {
    "s2-contrast": tr("Effect of changing one parameter", "Efeito de mudar um parâmetro"),
    "s2-confirmation": tr("Confirming run, made twice", "Corrida de confirmação, feita duas vezes"),
  };
  const blanks = M.blanksOf(s).map(({ id }) => {
    const step = M.FIELD.get(id)?.step ?? "s2-5";
    return sessionCode(step) + " · " + t("step." + step) + ": " + (evidence[id] ?? answerName(c, id));
  });
  const saved = !d ? tr("Delivery not saved yet", "Entrega ainda não salva")
    : (d.last ? tr("Final delivery saved", "Entrega final salva") : tr("Partial delivery saved", "Entrega parcial salva")) +
      changesSinceDelivery(c);
  return definitions(c, [
    [tr("Work", "Trabalho"), file ? tr("Fixed example record, the same for everyone. Session 1 only.", "Registro de exemplo fixo, igual para todos. Só a Sessão 1.")
      : t("x.case", { n: s.caseId }) + " · " + t("x.kit.simulated") + " · " + (s.numbered === "given" ?
        tr("number given by the teacher", "número dado pelo professor") : tr("number drawn by the page", "número sorteado pela página"))],
    !file && [tr("Route", "Percurso"), t("x.scope." + s.scope)],
    [tr("Progress", "Situação"), (next ? tr("Work in progress, next step ", "Trabalho em andamento, próximo passo ") + sessionCode(next) + " · " + t("step." + next)
      : tr("Required steps complete", "Etapas obrigatórias concluídas")) + " · " + saved],
    blanks.length > 0 && [tr("Still blank", "Ainda em branco") + " (" + blanks.length + ")", ...blanks],
  ]);
}

function reportSupplies(c) {
  const { s, t, tr } = c, ids = M.SUPPLIES.filter(id => s.supplies[id] || s.measured[id] != null);
  return ids.length > 0 && table(c, tr("Supply voltage", "Tensão da fonte"),
    [tr("Supply", "Fonte"), tr("Meter reading (V)", "Leitura do multímetro (V)"), tr("Saved supply (V)", "Tensão salva (V)")],
    ids.map(id => [capital(t("x.supply." + id)), s.measured[id] ?? "—",
      entriesOf(s.supplies[id]).map(e => e.value).join(" → ") || "—"]));
}

function reportModels(c) {
  const { s, t, tr } = c, own = M.latest(s.twins.s1), rows = [];
  entriesOf(s.twins.s1).forEach((e, i, all) => {
    const run = s.runs.find(r => r.at === e.run);
    rows.push([twinName(c, "s1") + (all.length > 1 ? " · " + tr("version ", "versão ") + (i + 1) : ""),
      ...M.PARAMETERS.map(k => shown(e[k])), run ? tr("fit to ", "ajuste de ") + runName(c, run) : t("x.supplied")]);
  });
  for (const which of ["s2", "s3"]) entriesOf(s.twins[which]).forEach((e, i, all) => {
    const values = e.parameter ? { ...own, [e.parameter]: e.value } : {};
    rows.push([twinName(c, which) + (all.length > 1 ? " · " + tr("version ", "versão ") + (i + 1) : ""),
      ...M.PARAMETERS.map(k => shown(values[k])), e.parameter ? tr("changed: ", "mudou: ") + t("x.param." + e.parameter) : tr("taken away", "retirado")]);
  });
  const gains = M.GAINS.filter(id => s.gains[id]), base = runs(s, "base")[0];
  return [
    rows.length > 0 && table(c, tr("Models", "Modelos"), [t("viz.col.twin"), ...M.PARAMETERS.map(k => t("x.param." + k)), tr("Source", "Origem")], rows),
    base && p(c, tr("Twin used in the transfer: ", "Gêmeo usado na transferência: ") + twinName(c, "final") + "."),
    gains.length > 0 && table(c, tr("Gains", "Ganhos"), [tr("Set", "Conjunto"), "Kp", "Ki", tr("Source", "Origem")],
      gains.map(id => [t("x.gains." + id), s.gains[id].Kp, s.gains[id].Ki, s.gains[id].by === "given" ? t("x.supplied") : tr("calculated by the student", "calculados pelo aluno")])),
  ];
}

const codeName = (c, i) => c.tr("Code ", "Código ") + (i + 1);
function reportRuns(c) {
  const { s, tr } = c;
  return s.runs.length > 0 && table(c, tr("Runs made", "Corridas feitas"),
    [tr("Run", "Corrida"), tr("Session", "Sessão"), tr("Supply (V)", "Fonte (V)"), tr("Gains or command", "Ganhos ou comando"), tr("Code", "Código")],
    s.runs.map(r => [runName(c, r), sessionCode(M.ROLES[r.role].step), r.supply,
      r.u !== null ? "u = " + r.u : Object.entries(r.knobs ?? {}).map(([k, v]) => k + " = " + v).join(" · ") || "—",
      r.code === null ? "—" : codeName(c, r.code)]));
}

// Each function takes a part of partsOf and its rows, as computePart gives them.
function fitReport(c, part, rows) {
  const { t, tr } = c, values = rows.filter(([kind, k]) => kind === "fit" && k !== "rms"), repeats = rows.filter(([kind]) => kind === "repeats");
  const rms = rows.find(([kind, k]) => kind === "fit" && k === "rms")[3][0];
  return [
    table(c, partTitle(c, part), [t("viz.col.parameter"), t("viz.col.value"), t("viz.col.range")],
      values.map(([, k, , [v, lo, hi]]) => [t("x.param." + k), shown(v), shown(lo) + " … " + shown(hi)])),
    p(c, tr("Residual of the fit (rms): ", "Resíduo do ajuste (rms): ") + shown(rms) + " rad/s"),
    note(c, t("x.fit.repeats", { n: repeats[0].slice(3).filter(Array.isArray).length })),
    table(c, tr("Estimates by repetition", "Estimativas por repetição"), [tr("Repetition", "Repetição"), ...repeats.map(([, k]) => t("x.param." + k))],
      repeats[0].slice(3).map((_, i) => [i + 1, ...repeats.map(row => {
        const cell = row[i + 3];
        return Array.isArray(cell) ? shown(cell[0]) : t("fit." + cell) || t("viz.none");
      })])),
  ];
}
function reservedReport(c, part, rows) {
  const { t } = c, run = c.s.runs[part.runs[0]];
  return table(c, runTitle(c, run) + " · " + t("viz.r.speed"),
    ["level", "prediction", "measured", "twin", "difference", "limit"].map(k => t("viz.col." + k)),
    rows.map(([id, , limit, cell], i) => {
      const volts = id.split("-").at(-1), values = Array.isArray(cell) ?
        [digits("speed", cell[0]), digits("speed", cell[1]), digits("speed", cell[2], true)] : ["—", "—", noReading(c, cell)];
      return [(i + 1) + " · " + volts, volts === "2.4" ? predicted(c, run, "s1-speed") : "—", ...values, digits("speed", limit)];
    }));
}
// As on the page, a later refit can also be compared with an earlier run.
function comparedRun(c, part, rows, i) {
  const { s, t, tr } = c, run = s.runs[part.runs[i]];
  if (part.motor !== "s2") return runNumber(c, run);
  const pinned = entriesOf(s.twins.s2).find(e => e.at === run.base.twins.s2), change = pinned?.parameter ? pinned : M.latest(s.twins.s2);
  const confirms = rows.find(row => row[1] === "confirms")?.[3 + i]?.[0];
  return [runNumber(c, run), t("x.param." + change.parameter) + " = " + shown(change.value),
    !pinned?.parameter ? tr("compared after the run", "comparada depois da corrida") : run.role === "confirm" && confirms != null &&
      (confirms ? tr("current confirmation", "confirmação atual") : tr("earlier confirmation", "confirmação anterior"))].filter(Boolean).join(" · ");
}
function pairReport(c, part, rows) {
  const { s, t, tr } = c, position = part.kind === "position", unit = position ? " rad" : " rad/s", ids = [...new Set(rows.map(([id]) => id))];
  const title = runTitle(c, s.runs[part.runs[0]]) + " · " + twinName(c, part.motor), distinct = rows.find(row => row[1] === "distinct")?.[3]?.[0];
  const body = rows.filter(([id]) => id !== "runs").flatMap(([id, name, limit, ...cells]) => cells.map((cell, i) => {
    const [, from, to] = /^(-?[\d.]+)-(-?[\d.]+)$/.exec(id), run = s.runs[part.runs[i]];
    const values = Array.isArray(cell) ? [digits(name, cell[0]), digits(name, cell[1]), digits(name, cell[2] ?? cell[0] - cell[1], true)] : ["—", "—", noReading(c, cell)];
    const said = position && (name === "missing" ? predicted(c, run, (part.motor === "s3" ? "s3-second-" : "s3-stop-") + (ids.indexOf(id) + 1)) : "—");
    return [from + " → " + to + unit, t("viz.r." + name), comparedRun(c, part, rows, i), ...(position ? [said] : []), ...values, digits(name, limit, true)];
  }));
  return [table(c, title, [t("viz.col.stretch"), t("viz.col.reading"), tr("Run", "Corrida"), ...(position ? [t("viz.col.prediction")] : []),
    ...["measured", "twin", "difference", "limit"].map(k => t("viz.col." + k))], body),
  distinct < 2 && note(c, t("crit.one-run"))];
}
function transferReport(c, part, rows) {
  const { s, t, tr } = c, run = s.runs[part.runs[0]], out = [];
  const yes = v => v == null ? "—" : v ? tr("Yes", "Sim") : tr("No", "Não");
  const add = (name, measured, twin = "—", said = "—", limit = "—") => out.push([t("viz.r." + name) || name, measured, twin, said, limit]);
  for (const [id, name, limit, cell] of rows) {
    if (id === "open") {
      if (name === "speed") add("open-speed", digits("speed", cell[0]), digits("speed", cell[1]), predicted(c, run, "t-open-speed"));
      else add(t("viz.command"), cell[0]);
    } else if (id === "supply") {
      const which = name === "base" ? tr("Supply in the baseline record (V)", "Tensão no registro de base (V)") : tr("Supply in this record (V)", "Tensão neste registro (V)");
      add(which, Array.isArray(cell) ? cell[0] + (cell[2] === false ? " · " + t("crit.supply") : "") : noReading(c, cell));
    } else if (id === "step") {
      const most = rows.find(row => row[0] !== "step" && row[1] === name)?.[2];
      add(name, digits(name, cell[0]), digits(name, cell[1]), name === "lag" && run.role !== "base" ?
        predicted(c, run, run.role === "correction" ? "t-plan-lag" : "t-lag") : "—", digits(name, most));
    } else if (name === "overshoot-seen") add(name, yes(cell[0]), "—", yes(cell[1]));
    // The overshoot itself is in the line above. Only its refusal is new.
    else if (name !== "overshoot" || !Array.isArray(cell)) add(name, Array.isArray(cell) ? digits(name, cell[2]) : noReading(c, cell), "—", "—", digits(name, limit));
  }
  return table(c, runTitle(c, run) + " · " + run.supply + " V", ["reading", "measured", "twin", "prediction", "limit"].map(k => t("viz.col." + k)), out);
}
const REPORTS = {
  fit: fitReport, reserved: reservedReport, speed: pairReport, position: pairReport, open: transferReport, transfer: transferReport,
  supplies: (c, part, rows) => table(c, partTitle(c, part), [c.tr("Supply", "Fonte"), c.tr("Voltage (V)", "Tensão (V)")],
    rows.map(([id, , , [v]]) => [capital(c.t("x.supply." + id)), v])),
  given: (c, part, rows) => table(c, partTitle(c, part), [c.t("viz.col.parameter"), c.t("viz.col.value")],
    rows.map(([, k, , [v]]) => [c.t("x.param." + k) || k, shown(v)])),
  peak: (c, part, rows) => table(c, partTitle(c, part), ["reading", "twin", "limit"].map(k => c.t("viz.col." + k)),
    rows.map(([, name, limit, cell]) => [c.t("viz.r.peak-" + name), digits(name, cell[1]), digits(name, limit)])),
  c: (c, part, rows) => cResult(c, { rows }),
  order: (c, part, rows) => rows.length ? table(c, partTitle(c, part), [c.tr("Item", "Item"), c.tr("What does not match", "O que não confere")],
    rows.map(([at, why, , needs]) => {
      const run = c.s.runs[/^run-(\d+)$/.exec(at)?.[1]];
      return [run ? runName(c, run) : twinName(c, "s1"), c.why({ why, needs: needs.replace(/^unknown ?/, "").split(" ").filter(Boolean) })];
    })) : p(c, c.tr("Order of the work: no step out of order.", "Ordem do trabalho: nenhum passo fora de ordem.")),
};
function partTitle(c, part) {
  const { t, tr } = c, run = c.s.runs[part.runs?.[0]];
  switch (part.kind) {
    case "supplies": return tr("Supply readings, calculated again", "Leituras da fonte, refeitas");
    case "fit": return t("viz.model.fit") + " · " + runName(c, run);
    case "given": return tr("Supplied values, calculated again", "Valores fornecidos, refeitos");
    case "peak": return t("menu.main") + " · " + twinName(c, part.motor);
    case "c": return tr("C and Lua", "C e Lua");
    case "order": return tr("Order of the work", "Ordem do trabalho");
    case "speed": case "position": return runTitle(c, run) + " · " + twinName(c, part.motor);
    default: return runTitle(c, run);
  }
}
// Why a result is not in the report, in words that say what to do next.
function noResult(c, { result, lock, failed }) {
  const { t, tr } = c;
  if (lock) return c.why(lock);
  if (failed) return c.why(failed);
  if (!result) return tr("Not calculated yet.", "Ainda não calculado.");
  if (result.why === "no-controller") return tr("No Lua controller was given for the comparison.", "Nenhum controlador Lua foi informado para a comparação.");
  return result.why === "fit" && t("fit." + result.detail) || result.why === "lua" && c.why(result) ||
    t("x.part." + result.why, { x: result.detail }) || c.why(result);
}
function reportPart(c, item) {
  if (!item.result?.rows) return p(c, partTitle(c, item) + ": " + noResult(c, item));
  return REPORTS[item.kind](c, item, item.result.rows);
}

function reportHistory(c) {
  const { s, t, tr } = c, events = s.runs.map(r => [r.at, runName(c, r)]);
  const add = (at, text) => { if (at != null) events.push([at, text]); };
  for (const [id, at] of Object.entries(s.hints)) add(at, "S" + id[0] + " · " + t("x.hint", { n: id[2] }));
  for (const [n, at] of Object.entries(s.resumed)) add(at, (n === "4" ? "T" : "S" + n) + " · " + tr("started with supplied values", "começou com valores fornecidos"));
  add(s.notice, tr("Read the note about today's kit", "Leu o aviso sobre o kit de hoje"));
  add(s.low.first, tr("First twin run at the lower supply", "Primeira corrida do gêmeo com a fonte reduzida"));
  add(s.c?.at, tr("Saved the C and Lua comparison", "Salvou a comparação entre C e Lua"));
  add(s.revealed, tr("Revealed the case", "Revelou o caso"));
  add(s.delivered?.at, s.delivered?.last ? tr("Saved the final delivery", "Salvou a entrega final") : tr("Saved a partial delivery", "Salvou uma entrega parcial"));
  return events.length > 0 && c.el("ol", {}, ...events.sort(([a], [b]) => a - b).map(([, text]) => c.el("li", { text })));
}
function reportC(c, items) {
  const { s, t, tr } = c, part = items.find(item => item.kind === "c");
  if (!s.c?.test) return p(c, t("x.c.compare") + ": " + t("x.c.not-done") + ".");
  const given = [["source", "C"], ["speed", "Lua · " + t("x.editor.pi")], ["position", "Lua · " + t("x.editor.cascade")]];
  return [definitions(c, [
    [tr("Gains printed by the C program", "Ganhos impressos pelo programa em C"), s.c.test.gains.replaceAll("=", " = ").replaceAll(/ (?=K)/g, " · ")],
    ...given.map(([key, name]) => [name, s.c[key] === null ? tr("not provided", "não informado") : codeName(c, s.c[key])]),
  ]), part && reportPart(c, part)];
}
function reportCodes(c) {
  const { s, t } = c;
  return s.codes.flatMap((source, i) => {
    const role = s.runs.find(r => r.code === i)?.role;
    const kind = s.c?.source === i ? "C" : "Lua · " + t("x.editor." + (role === "correction" ? "correction" :
      role === "position" || !role && s.c?.position === i ? "cascade" : "pi"));
    return [c.el("h4", { text: codeName(c, i) + " · " + kind }), c.el("pre", { text: source })];
  });
}

// items: the parts of partsOf, each with its result, lock or failure.
// notice: what is still missing.
export function renderReport(c, { items, versions, notice = null }) {
  const { s, el, t, tr } = c, file = s.mode === "file";
  const section = (title, ...children) => {
    const body = children.flat(2).filter(Boolean);
    return body.length ? el("section", {}, el("h3", { text: title }), ...body) : null;
  };
  const answered = M.FIELDS.filter(f => f.session && s.answers[f.id]);
  const sessions = [1, 2, 3, 4].map(n => {
    const mine = answered.filter(f => f.session === n), steps = [...new Set(mine.map(f => f.step))];
    return section(t("s." + (n === 4 ? "t" : "s" + n) + ".t"), n === 2 && steps.length > 0 && p(c, t("q.s2-use")),
      steps.map(step => [el("h4", { text: t("step." + step) }),
        definitions(c, mine.filter(f => f.step === step).flatMap(f => answerRows(c, f)))]));
  });
  return [el("h2", { text: "M9 · " + tr("Reading report", "Relatório de leitura") }),
    notice && p(c, notice, "m9-warn"), p(c, t("x.delivery.word")), reportOverview(c), ...sessions,
    section(tr("Supply, models and gains", "Fonte, modelos e ganhos"), reportSupplies(c), reportModels(c)),
    section(tr("Runs", "Corridas"), reportRuns(c)),
    section(tr("Results", "Resultados"), items.filter(item => item.kind !== "c").map(item => reportPart(c, item))),
    !file && section(tr("C and Lua", "C e Lua"), reportC(c, items)),
    section(tr("History, in the order it happened", "Histórico, na ordem em que aconteceu"), reportHistory(c)),
    section(tr("Saved code", "Código salvo"), reportCodes(c)),
    section(tr("Versions, for checking", "Versões, para conferência"), p(c, [
      [tr("Motor model", "Modelo do motor"), versions.plant], [tr("calibration", "calibração"), versions.calibration],
      [tr("inputs of the C test", "entradas do teste do C"), versions.vectors],
      versions.firmware.length > 0 && [tr("source of the C output", "origem da saída do C"), versions.firmware.join(", ")],
    ].filter(Boolean).map(row => row.join(" ")).join(" · ")))].filter(Boolean);
}
