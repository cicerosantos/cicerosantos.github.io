// The project notebook is independent of the M1 envelope. Only the three lab pages own its parts.
import { LANG, tr, t } from "/assets/pcl/i18n.js";
import { download } from "/assets/lua/lab-files.js";
import { caseCommands, caseSpec } from "../cases.js";
import { CASE_KEY, DEFAULT_CASE, caseOfQuery, sameCase, storedCase } from "../m1-case.js";
import { createStore } from "../m1-store.js";
import { caseWarnings, PARTS, PAGES, idOf, isHash, sources } from "../m1-delivery.js";
import { caseLines } from "../m1-panel.js";
import { RUBRIC } from "../design-delivery.js";
import { LAB_VERSION } from "../delivery.js";

const $ = selector => document.querySelector(selector);
const say = (en, pt) => tr({en, pt});
const node = (tag, text) => Object.assign(document.createElement(tag), {textContent: text});
const spec = caseSpec(0), { vin, load, vref } = caseCommands(0);
const input = vin.join(" → ") + " V";
const duration = Math.abs(vin[1] - vin[0]) / spec.defaults.vinSlew;
const design = "m1-design-from-the-model", defense = "m1-design-defense";
const steps = [
  {
    title: say("Where does the loop cross 0 dB?", "Onde a malha cruza 0 dB?"),
    task: say("Open Design with the simulator’s buck. Check the plant, then compare the design and verdict plots. Locate every crossing. Use the centred PWM of this lab, even if your previous recording used trailing-edge PWM.",
      "Abra Projeto com o buck do simulador. Confira a planta e compare os gráficos de projeto e do veredito. Localize todos os cruzamentos. Aqui o pulso é centrado, mesmo que você tenha usado PWM por borda de descida antes."),
    lab: "design", guide: design, review: "control-basics/laplace-to-bode",
    fields: { model: say("Record k, f₀ and Q. Which crossing matters here and how does delay affect the phase?",
      "Registre k, f₀ e Q. Qual cruzamento importa aqui e como o atraso afeta a fase?") }
  },
  {
    title: say("Which 2p2z would you keep?", "Qual 2p2z você escolheria?"),
    task: say("Set your transient limits first. Then compare two 2p2z designs on the same plant with Matching. Check both verdicts against the nominal limits. Use Open in the simulator for each design and run the same test twice, once per candidate.",
      "Fixe primeiro os limites do transitório. Depois compare dois projetos 2p2z na mesma planta com o método Casamento. Confira os dois vereditos com as metas nominais. Use Abrir no simulador para cada projeto e faça o mesmo ensaio com os dois."),
    lab: "design", guide: defense, review: "digital-control/2p2z-compensator",
    fields: {
      specification: say("Before testing · Choose a reference or load step, a metric, an acceptable range and a tie-break rule.",
        "Antes dos ensaios · Escolha o degrau de referência ou carga, a métrica, a faixa aceitável e a regra de desempate."),
      "candidate-a": say("A · Gain, zeros, pole, crossings, margins and closed-loop poles", "A · Ganho, zeros, polo, cruzamentos, margens e polos de malha fechada"),
      "transient-a": say("A · Measured transient and unit. Is it in range?", "A · Leitura do transitório e unidade. Ficou na faixa?"),
      "candidate-b": say("B · Gain, zeros, pole, crossings, margins and closed-loop poles", "B · Ganho, zeros, polo, cruzamentos, margens e polos de malha fechada"),
      "transient-b": say("B · Measured transient and unit. Is it in range?", "B · Leitura do transitório e unidade. Ficou na faixa?"),
      choice: say("My choice", "Minha escolha"),
      constraint: say("Which constraint decided it? Explain one trade-off.", "Qual restrição decidiu a escolha? Explique o que ganhou e o que perdeu.")
    }
  },
  {
    title: say("Does the chosen design work in time?", "Como o controlador responde no tempo?"),
    task: say("In Design, select The simulator’s buck and restore your controller. Use this design in M1. Press Open in the simulator and check the code in My controller. Start separate runs for a reference step and a load step. Save the M1 file.",
      "Em Projeto, selecione O buck do simulador e reponha seu controlador. Use esse projeto no M1. Clique em Abrir no simulador e confira o código em Meu controlador. Faça ensaios separados com degrau de referência e de carga. Salve o arquivo M1."),
    lab: "design", second: "simulator", guide: design, review: "digital-control/discretization-table",
    fields: { nominal: say("Record the method, peak deviation and recovery. How do they support your choice?",
      "Registre o método, o desvio de pico e a recuperação. Como esses dados sustentam a escolha?") }
  },
  {
    title: say("How close is the measured plant?", "Quanto a medição se aproxima do modelo?"),
    task: say("Measure the default points in open loop. Show the sampled model’s curve. Compare one point near resonance and one near crossover, including units. Save the updated M1 file.",
      "Meça os pontos padrão em malha aberta. Mostre a curva do modelo amostrado. Compare um ponto perto da ressonância e outro perto do cruzamento, com unidades. Salve o arquivo M1 atualizado."),
    lab: "analyzer", guide: "m1-open-loop-test", review: "digital-control/sine-correlation-test",
    fields: { points: say("At each frequency, how far are gain and phase from the curve?", "Em cada frequência, quanto o ganho e a fase se afastam da curva?") }
  },
  {
    title: say("Does the choice survive a fit?", "A escolha se sustenta com o ajuste?"),
    task: say("Fit the points with delay and no zero. Check the residual and fit verdict. In Design, select the analyzer’s fit, restore the chosen controller and compare. Use this design in M1 and save all three parts before the next test.",
      "Ajuste os pontos com atraso e sem zero. Confira o resíduo e o veredito do ajuste. Em Projeto, escolha o ajuste do analisador, reponha o controlador e compare. Use esse projeto no M1 e salve as três partes antes do próximo ensaio."),
    lab: "analyzer", second: "design", guide: "m1-model-fit", review: "digital-control/model-fitting",
    fields: { fit: say("Record the fitted parameters and the verdict. What limits your confidence in the new margins?",
      "Anote os parâmetros ajustados e o veredito. O que limita sua confiança nas novas margens?") }
  },
  {
    title: say("Predict before testing", "Faça sua previsão antes do ensaio"),
    task: say(`First save the three-part M1 file. Another run replaces the simulation here. Predict the effect of a Vin ramp (${input} in ${duration} ms) at ${load[0]} Ω. Keep your gain fixed. The next step locks this record.`,
      `Antes, salve o M1 com as três partes. Outro ensaio substitui a simulação neste navegador. Preveja o efeito de uma rampa de Vin (${input} em ${duration} ms) com ${load[0]} Ω. Mantenha o ganho. O próximo passo fixa o registro.`),
    guide: defense, review: "control-basics/feedback-and-margins",
    fields: {
      fc: say("Model · Predict the new crossover and explain why", "Modelo · Preveja o novo cruzamento e explique por quê"),
      pm: say("Model · Predict the new phase margin and explain why", "Modelo · Preveja a nova margem de fase e explique por quê"),
      criterion: say("Trace · Predict the sign and size of the peak deviation and any ringing. What measurable result would make you revise the design?", "Traço · Preveja o sentido e o tamanho do desvio de pico e se haverá oscilação. Que resultado mensurável levaria você a rever o projeto?")
    }
  },
  {
    title: say("Challenge the design", "Teste a escolha"),
    task: say(`In Design, select The simulator’s buck again (${vin[0]} V). Keep your gain. Compare both Vin rows at ${load[0]} Ω in the corners table. Press Open in the simulator. In My controller, drag the cursor to 1 ms, flip Input step and press Play. Read the transient on the trace and the crossover and margins in the table.`,
      `Em Projeto, selecione de novo O buck do simulador (${vin[0]} V). Mantenha o ganho. Na tabela dos cantos, compare as linhas de Vin com ${load[0]} Ω. Clique em Abrir no simulador. Em Meu controlador, leve o cursor a 1 ms, acione Degrau de entrada e clique em Reproduzir. O traço mostra o transitório. Leia o cruzamento e as margens na tabela.`),
    lab: "simulator", second: "design", guide: defense, review: "digital-control/robust-design-operating-range",
    fields: {
      observed: say("Record both crossovers and phase margins. Cite the peak deviation, recovery time and any ringing from the trace.",
        "Anote os dois cruzamentos e margens de fase. Cite o desvio de pico, o tempo de recuperação e a oscilação, se houver."),
      decision: say("Decision", "Decisão"),
      reason: say("Compare with your prediction and criterion. Defend your decision with those readings.",
        "Compare com a previsão e o critério. Defenda a decisão com essas leituras.")
    }
  },
  {
    title: say("Save two separate files", "Salve dois arquivos separados"),
    task: say("Keep the three-part M1 file saved before the input step. A later run can replace its simulation in this browser. Reopen the saved file on each lab page to check its own part. Download or print your defense separately. This local practice ends here. Do not submit the files.",
      "Guarde o M1 de três partes salvo antes do degrau de entrada. Um ensaio posterior pode substituir a simulação neste navegador. Reabra o arquivo salvo em cada página para conferir a parte correspondente. Baixe ou imprima a defesa à parte. Esta prática local termina aqui. Não envie os arquivos."),
    lab: "design", second: "analyzer", third: "simulator", guide: defense, fields: {}
  }
];

const format = "pcl-buck-defense", version = 1;
const identity = {format, version, ...DEFAULT_CASE, lab: LAB_VERSION};
const key = `${format}:v${version}:0.${spec.casesVersion}:${LAB_VERSION}`;
const rescue = "pcl-unread:" + key;   // a stored draft this page could not read, kept as it was (readDraft)
const limit = 1500;
const options = {choice: ["A", "B"], decision: ["keep", "revise"]};
const labels = Object.assign({}, ...steps.map(s => s.fields));
const valid = (name, v) => typeof v === "string" && v.length <= limit && (!options[name] || options[name].includes(v));
const unavailable = () => ({source: "unavailable", id: null});
const blank = () => ({ ...identity, step: 1, answers: {}, sealedAt: null, specificationAt: null,
  m1: unavailable(), manual: "", history: [] });
const date = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const validRef = ref => ref?.source === "unavailable" ? ref.id === null :
  ["browser", "manual"].includes(ref?.source) && isHash(ref.id);
const validAnswers = a => a && typeof a === "object" && !Array.isArray(a) &&
  Object.entries(a).every(([k, v]) => Object.hasOwn(labels, k) && valid(k, v));
const archive = d => ({predictedAt: d.sealedAt, m1: d.m1, answers: {...d.answers}});
let storage;
try { storage = window.localStorage; storage.getItem(CASE_KEY); } catch { storage = null; }

function protectedCase() {
  const asked = caseOfQuery(location.search);
  if (new URLSearchParams(location.search).getAll("case").length > 1 || (asked !== undefined && asked !== 0)) return true;
  if (!storage) return false;
  try { return storage.getItem(CASE_KEY) !== null && !sameCase(storedCase(storage), DEFAULT_CASE); }
  catch { return true; }
}

function protect() {
  const blocked = protectedCase();
  $("#blocked").hidden = !blocked;
  $("#workspace").hidden = blocked;
  $("#sheet").hidden = blocked || draft?.step !== steps.length;
  if (blocked) {
    $("#blocked h2").textContent = say("This project uses case 0 only", "Este projeto usa apenas o caso 0");
    $("#blocked p").textContent = say("The address or this browser indicates another or unknown case. Nothing was switched. Copy this address to a new private window with no saved case.",
      "O endereço ou o navegador indica outro caso ou um caso desconhecido. Nenhum caso foi trocado. Copie este endereço para uma nova janela privativa sem caso salvo.");
    $("#blocked code").textContent = location.origin + location.pathname + "?lang=" + LANG;
  }
  return blocked;
}

// A stored draft this page cannot read is never written over: it is copied apart first (rescue, untouched) and the notebook starts again. While that copy cannot
// be made (storage full, or another unread draft already kept there), save() writes nothing: lastSaved is then never what storage holds.
function readDraft() {
  let text;
  try { text = lastSaved = storage?.getItem(key); } catch { return blank(); }
  const d = parseDraft(text);
  if (d || text == null) return d ?? blank();
  try {
    const kept = storage.getItem(rescue);
    if (kept !== null && kept !== text) throw Error("taken");
    if (kept === null) storage.setItem(rescue, text);
    unread = "rescued";
  } catch { lastSaved = undefined; unread = "kept"; }
  return blank();
}
// The draft a stored text holds, or null when there is none or it is not one this page reads
function parseDraft(text) {
  try {
    const d = JSON.parse(text || "null");
    if (!d || Object.keys(identity).some(k => identity[k] !== d[k]) ||
        !Number.isInteger(d.step) || d.step < 1 || d.step > steps.length || !validAnswers(d.answers)) return null;
    const sealed = date(d.sealedAt);
    if (!sealed && d.step > 6) return null;
    const next = {...blank(), step: d.step, answers: d.answers, sealedAt: sealed ? d.sealedAt : null};
    // Earlier drafts did not capture a transient specification. Keep the student's work
    // and original prediction, but never backdate a new criterion or infer an old M1 ID.
    if (!Object.hasOwn(d, "history")) {
      if (sealed) next.history.push(archive(next));
      next.sealedAt = null;
      next.step = Math.min(d.step, 2);
      return next;
    }
    if (!Array.isArray(d.history) || !d.history.every(h => date(h?.predictedAt) && validAnswers(h.answers) && validRef(h.m1))
        || !validRef(d.m1) || typeof d.manual !== "string" || d.manual.length > 8) return null;
    if (date(d.specificationAt) && d.answers.specification?.trim()) next.specificationAt = d.specificationAt;
    if (!next.specificationAt && (sealed || d.step > 2)) return null;
    const required = steps.slice(0, Math.max(d.step - 1, sealed ? 6 : 0)).flatMap(s => Object.keys(s.fields));
    if (!required.every(k => d.answers[k]?.trim())) return null;
    return {...next, history: d.history, m1: d.m1, manual: d.manual};
  } catch { return null; }
}

let draft, lastSaved, unread = null;   // unread: "rescued" (the unread draft was copied apart) or "kept" (it stays where it is, and nothing is saved)
function save() {
  if (protect()) return;
  let saved = false;
  try {
    // A guide may have opened the project again in another tab. Never overwrite a newer draft.
    if (storage && storage.getItem(key) === lastSaved) {
      const text = JSON.stringify(draft);
      storage.setItem(key, text);
      lastSaved = text;
      saved = true;
    }
  } catch { /* Keep the in-memory draft. */ }
  $("#saved").textContent = saved ? say("Saved here", "Salvo aqui") : say("This tab only", "Só nesta aba");
  $("#storage").hidden = saved && !unread;
  const note = unread === "rescued" ? say("The notes this browser kept for this project could not be read. They were kept apart, unchanged, and the project starts again here.",
    "Não foi possível ler as anotações que este navegador guardava para este projeto. Elas foram guardadas à parte, sem alteração, e o projeto recomeça aqui.")
    : unread === "kept" ? say("The notes this browser kept for this project could not be read, and this page does not write over them.",
      "Não foi possível ler as anotações que este navegador guardava para este projeto, e esta página não as sobrescreve.") : "";
  if (saved) { $("#storage").textContent = note; return; }
  $("#storage").textContent = (note ? note + " " : "") + say("Keep this tab open. Reloading or switching language can lose your notes. If the lab cannot store parts, open your latest M1 file first on each page, save again after each step and copy the controller code by hand.",
    "Mantenha esta aba aberta. Recarregar ou trocar de idioma pode apagar as anotações. Se a bancada não guardar as partes, abra o último M1 em cada página, salve de novo a cada etapa e copie o código do controlador à mão.");
}

function refreshParts() {
  if (protect()) return;
  const parts = createStore(storage).all();
  $("#parts").replaceChildren(...PARTS.map(name => {
    const part = parts[name];
    const origin = !part ? say("Not saved", "Sem registro") : part.from ? t("m1.from", part.fromName || part.from)
      : say("This browser", "Neste navegador");
    const li = node("li", "");
    li.dataset.part = name;
    li.classList.toggle("present", !!part);
    li.append(node("b", t("m1.part." + name)), node("span", origin));
    return li;
  }));
  const notes = caseLines(caseWarnings(parts, {expected: 0})).map(line => line.text);
  const origin = sources(parts);
  if (origin.files.length && origin.own) notes.push(t("m1.origin.mixed", origin.files.join(", ")));
  else if (origin.files.length > 1) notes.push(t("m1.origin.files", origin.files.join(", ")));
  if (Object.keys(parts).length) notes.push(t("m1.id", idOf(parts)));
  if ($("#binding")) $("#binding").textContent = referenceLabel(draft.sealedAt ? draft.m1 : reference(parts));
  if (draft.sealedAt && draft.m1.id && draft.m1.id !== idOf(parts)) notes.push(say(
    "The parts now in this browser differ from the M1 reference in your defense. Keep the file saved before the ramp.",
    "As partes atuais do navegador diferem da referência na defesa. Guarde o arquivo salvo antes da rampa."));
  $("#warnings").replaceChildren(...notes.map(text => node("p", text)));
}

function reference(parts) {
  if (isHash(draft.manual)) return {source: "manual", id: draft.manual};
  if (PARTS.every(name => parts[name]) && caseWarnings(parts, {expected: 0}).match)
    return {source: "browser", id: idOf(parts)};
  return unavailable();
}
function referenceLabel(ref) {
  if (!ref.id) return say("M1 reference unavailable. No complete case 0 set identified.",
    "Referência M1 indisponível. Nenhum conjunto completo do caso 0 identificado.");
  const from = ref.source === "manual" ? say("manual", "manual") : say("browser", "navegador");
  return say("M1 reference", "Referência M1") + " · " + from + " · " + ref.id;
}
function referenceField(locked) {
  const label = node("label", say("Saved M1 reference · Optional override, 8 hexadecimal digits",
    "Referência do M1 salvo · Se quiser indicar outro conjunto, use os 8 dígitos hexadecimais"));
  label.htmlFor = "m1-reference";
  const field = Object.assign(document.createElement("input"), {id: label.htmlFor, type: "text",
    readOnly: locked, maxLength: 8, pattern: "[a-fA-F0-9]{8}", value: draft.manual});
  const binding = Object.assign(node("p", ""), {id: "binding"});
  $("#fields").append(binding, label, field);
}

const link = (id, text, url) => Object.assign(node("a", text), {id, href: url, target: "_blank", rel: "noopener"});
const guideUrl = slug => "/" + LANG + "/lab-guides/" + slug + "/";
const decision = v => v === "keep" ? say("Keep", "Manter") : say("Revise", "Rever");
const readout = (name, answers = draft.answers) => labels[name] + " — " +
  (name === "decision" ? decision(answers[name]) : answers[name]);

function field(name, title, locked) {
  const form = $("#fields");
  const value = draft.answers[name] || "";
  if (name === "choice") {
    const group = node("fieldset", "");
    group.disabled = locked;
    group.append(node("legend", title));
    for (const option of options.choice) {
      const label = node("label", option);
      label.prepend(Object.assign(document.createElement("input"), {type: "radio", name, value: option, checked: value === option, required: true}));
      group.append(label);
    }
    form.append(group);
    return;
  }
  const label = node("label", title);
  label.htmlFor = name;
  const input = document.createElement(name === "decision" ? "select" : "textarea");
  if (name === "decision") {
    input.add(new Option(say("Choose…", "Escolha…"), ""));
    for (const option of options.decision) input.add(new Option(decision(option), option));
  } else {
    input.rows = 3;
    input.maxLength = limit;
    input.readOnly = locked;
  }
  Object.assign(input, {id: name, name, value, required: !locked});
  form.append(label, input);
}

// Keep the wall-clock readings as recorded. An older draft may predate the
// transient criterion, so only insert it before the first attempt that used it.
const clockNotice = Object.assign(node("p", ""), {id: "clock-warning", hidden: true});
clockNotice.setAttribute("role", "status");
function clockWarning(exportedAt = null) {
  const times = draft.history.map(h => h.predictedAt);
  const first = draft.history.findIndex(h => h.answers.specification);
  times.splice(first < 0 ? times.length : first, 0, draft.specificationAt);
  times.push(draft.sealedAt, exportedAt);
  const values = times.filter(date).map(value => Date.parse(value));
  const reversed = values.some((value, i) => i > 0 && value < values[i - 1]);
  clockNotice.hidden = !reversed;
  clockNotice.textContent = !reversed ? "" : say(
    "Clock warning · A later step has an earlier timestamp. The original times are preserved. Check the device clock before interpreting the sequence.",
    "Aviso do relógio · Uma etapa posterior tem horário anterior. Os horários originais foram mantidos. Confira o relógio do dispositivo ao interpretar a sequência.");
  return reversed;
}

function sheet() {
  const paper = $("#sheet");
  paper.replaceChildren(node("h2", say("Design defense · Case 0", "Defesa do projeto · Caso 0")),
    node("p", $("#version").textContent + " · Vin " + input));
  paper.append(node("p", referenceLabel(draft.m1)), clockNotice);
  clockWarning();
  for (const s of steps.slice(0, 7)) {
    paper.append(node("h3", s.title));
    if (s.fields.specification) paper.append(node("p", say("Criterion recorded", "Critério registrado") + " · " + draft.specificationAt));
    if (s.fields.fc) paper.append(node("p", say("Prediction recorded", "Previsão registrada") + " · " + draft.sealedAt));
    for (const name of Object.keys(s.fields)) paper.append(node("p", readout(name)));
  }
  for (const old of draft.history) {
    paper.append(node("h3", say("Earlier prediction", "Previsão anterior") + " · " + old.predictedAt),
      node("p", referenceLabel(old.m1)));
    for (const name of ["fc", "pm", "criterion", "observed", "decision", "reason"])
      if (old.answers[name]) paper.append(node("p", readout(name, old.answers)));
  }
  paper.hidden = false;
  const button = (id, label, action) => {
    const b = Object.assign(node("button", label), {id, type: "button"});
    b.addEventListener("click", () => { if (!protect()) action(); });
    $("#review").append(b);
    return b;
  };
  button("export", say("Download defense", "Baixar defesa"), () => {
    const report = {...identity, language: LANG, vin, predictedAt: draft.sealedAt,
      specificationAt: draft.specificationAt, history: draft.history, m1: draft.m1,
      exportedAt: new Date().toISOString(), answers: draft.answers};
    if (clockWarning(report.exportedAt)) report.clockWarning = true;
    download("buck-defense-case0.json", "application/json", JSON.stringify(report, null, 2) + "\n");
  }).className = "primary";
  button("print", say("Print", "Imprimir"), () => window.print());
}

function unlockChoice() {
  const ready = ["candidate-a", "candidate-b", "transient-a", "transient-b"].every(k => draft.answers[k]?.trim());
  $("#fields fieldset").disabled = !ready || !!draft.sealedAt;
}

function show(focus = true) {
  if (protect()) return;
  const n = draft.step, s = steps[n - 1], sealed = !!draft.sealedAt;
  const locked = sealed && n <= 6;
  $("#task").dataset.step = n;
  $("#step").textContent = say("Step", "Passo") + " " + n + " / " + steps.length;
  $("#track").replaceChildren(...steps.map((_, i) =>
    Object.assign(node("span", ""), {className: i === n - 1 ? "now" : i < n ? "done" : ""})));
  $("#question").textContent = s.title;
  $("#instruction").textContent = s.task;
  $("#rubric").hidden = n !== 2;
  $("#bench").replaceChildren();
  for (const [i, lab] of [s.lab, s.second, s.third].entries()) {
    if (!lab) continue;
    const manual = lab === "simulator" && n !== steps.length;
    const label = t("m1.part." + lab) + (manual ? say(" · Manual copy", " · Cópia manual") : "");
    const a = link(i === 0 ? "lab" : lab, label, PAGES[lab] + "?lang=" + LANG);
    if (lab === "design" && n === 7) $("#bench").prepend(a);
    else $("#bench").append(a);
  }
  $("#bench").append(link("guide", say("Step guide", "Roteiro do passo"), guideUrl(s.guide)));
  if (n === 3 || n === 7) $("#bench").append(Object.assign(node("span", say(
    "The direct simulator link does not transfer your code. Use it to paste the Lua manually if needed.",
    "O link direto do simulador não transfere o código. Use-o para colar o Lua à mão, se necessário.")), {className: "hint"}));
  $("#bench").append(Object.assign(node("span", say("Links open in a new tab. Return here to record your results.",
    "Os links abrem em outra aba. Volte aqui para anotar os resultados.")), {className: "hint"}));
  $("#record").replaceChildren();
  if (locked) $("#record").append(node("p", say("Locked with your prediction. Restart the test at step 6 to edit.",
    "Registro fixado com a previsão. Para editar, reinicie o ensaio no passo 6.")));
  if (n === 5) $("#record").append(Object.assign(node("p", say(
    "Without local storage, reopening a file with a nominal design may leave the analyzer’s fit unavailable. Keep the file and report this limitation. Complete the fit check in a browser with storage before claiming a design on the fit.",
    "Sem armazenamento local, reabrir um arquivo com projeto nominal pode deixar o ajuste do analisador indisponível. Guarde o arquivo e registre a limitação. Confira o ajuste em um navegador com armazenamento antes de declarar um projeto sobre ele.")), {id: "fit-limit"}));
  if (n === 2 && !draft.specificationAt && draft.answers["candidate-a"]) $("#record").append(node("p", say(
    "We kept your earlier entries. Record the new criterion and repeat both tests before choosing.",
    "Mantivemos as anotações anteriores. Registre o novo critério e refaça os dois ensaios antes da escolha.")));
  if (n === 6 && draft.history.length) {
    const earlier = node("details", "");
    earlier.append(node("summary", say("Earlier predictions", "Previsões anteriores") + " · " + draft.history.length));
    for (const old of draft.history) {
      earlier.append(node("p", old.predictedAt));
      for (const name of ["fc", "pm", "criterion"]) earlier.append(node("p", readout(name, old.answers)));
    }
    $("#record").append(earlier);
  }
  if (n === 7) {
    $("#record").append(clockNotice);
    clockWarning();
    $("#record").append(node("b", say("Your prediction", "Sua previsão")), node("p", referenceLabel(draft.m1)));
    for (const key of Object.keys(steps[5].fields)) $("#record").append(node("p", readout(key)));
  }
  $("#fields").replaceChildren();
  const pending = n === 2 && !draft.specificationAt;
  for (const [name, title] of Object.entries(s.fields)) {
    field(name, title, locked || (name === "specification" && !pending));
    if (pending) {
      const button = node("button", say("Record criterion", "Registrar critério"));
      button.type = "button";
      button.id = "commit-spec";
      button.onclick = () => {
        if (!$("#specification").reportValidity() || !draft.answers.specification?.trim()) return;
        draft.specificationAt = new Date().toISOString();
        save();
        show(false);
        $("#candidate-a").focus();
      };
      $("#fields").append(button);
      break;
    }
  }
  if (n === 2 && !pending) unlockChoice();
  if (n === 6) referenceField(locked);
  $("#review").replaceChildren();
  if (s.review) $("#review").append(link("revision", say("Review the theory", "Rever a teoria"), "/" + LANG + "/" + s.review + "/"));
  $("#sheet").hidden = true;
  if (n === steps.length) sheet();
  $("#next").hidden = pending || n === steps.length;
  $("#next").textContent = n === 6 && !sealed ? say("Record prediction", "Registrar previsão")
    : n === 7 ? say("Review defense", "Revisar defesa") : say("Continue", "Continuar");
  $("#prev").hidden = n === 1;
  $("#retry").hidden = !(n === 6 && sealed);
  refreshParts();
  if (focus) {
    $("#question").focus({preventScroll: true});
    $("#task").scrollIntoView({block: "start"});
  }
}

function start() {
  $("h1").textContent = say("Defend a buck controller", "Defenda um controlador para o buck");
  document.title = $("h1").textContent + " · M1";
  $("#course").textContent = say("M1 · Guided project · Case 0", "M1 · Projeto guiado · Caso 0");
  $("#intro").textContent = say("Choose a 2p2z, test the plant and justify your design at a different input voltage. Case 0 is the course example.",
    "Escolha um 2p2z, meça a planta e justifique o projeto em outra tensão de entrada. O caso 0 é o exemplo do curso.");
  if (protect()) return;
  draft = readDraft();
  $("#plant h2").textContent = tr(spec.title);
  $("#parameters").textContent = `R = ${load[0]} Ω · V(ref) = ${vref[0]} V`;
  $("#delivery h2").textContent = say("M1 parts in this browser", "Partes do M1 neste navegador");
  $("#version").textContent = say("Case 0 · Table", "Caso 0 · Tabela") + " v" + spec.casesVersion + " · " + LAB_VERSION;
  $("#defense-guide").textContent = say("Design defense guide", "Roteiro da defesa");
  $("#defense-guide").href = guideUrl(defense);
  $("#rubric").textContent = say("Nominal · Stable", "Nominal · Estável") + ` · fc = ${RUBRIC.fc} ± ${RUBRIC.fcTolerance} Hz · ` +
    say("PM", "MF") + ` ≥ ${RUBRIC.pm}° · ` + say("GM", "MG") + ` ≥ ${RUBRIC.gm} dB`;
  $("#prev").textContent = say("Back", "Voltar");
  $("#retry").textContent = say("Restart test", "Reiniciar ensaio");
  $("#fields").addEventListener("input", ({target}) => {
    if (draft.sealedAt && draft.step <= 6) return;
    if (target.id === "m1-reference") {
      // only the hex letters: a reference keeps its length (toLowerCase turns "İ" into two code units, past the 8 readDraft takes back)
      draft.manual = target.value.replace(/[A-F]/g, c => c.toLowerCase());
      save();
      refreshParts();
      return;
    }
    target.setCustomValidity(target.value.trim() ? "" : say("Enter a response.", "Registre sua resposta."));
    if (target.value) draft.answers[target.name] = target.value;
    else delete draft.answers[target.name];
    if (target.id === "candidate-a") $("#candidate-b").setCustomValidity("");
    if (draft.step === 2 && draft.specificationAt) unlockChoice();
    save();
  });
  $("#prev").addEventListener("click", () => {
    if (draft.step > 1) { draft.step--; save(); show(); }
  });
  $("#retry").addEventListener("click", () => {
    if (!confirm(say("Keep the dated prediction in the history and start another test?",
      "Manter a previsão datada no histórico e começar outro ensaio?"))) return;
    draft.history.push(archive(draft));
    draft.m1 = unavailable();
    draft.manual = "";
    for (const key of Object.keys(steps[6].fields)) delete draft.answers[key];
    draft.sealedAt = null;
    save();
    show();
  });
  $("#task").addEventListener("submit", event => {
    event.preventDefault();
    if (protect() || draft.step >= steps.length) return;
    if (draft.step === 2 && !draft.specificationAt) return;
    const a = draft.answers;
    for (const [name, answer] of new FormData(event.currentTarget)) {
      if (!answer.trim()) {
        const field = document.getElementById(name);
        field.setCustomValidity(say("Enter a response.", "Registre sua resposta."));
        field.reportValidity();
        return;
      }
      a[name] = answer;
    }
    if (draft.step === 2 && a["candidate-a"].trim() === a["candidate-b"].trim()) {
      $("#candidate-b").setCustomValidity(say("Describe a different design.", "Descreva outro projeto."));
      $("#candidate-b").reportValidity();
      return;
    }
    if (draft.step === 6 && !draft.sealedAt) {
      draft.m1 = reference(createStore(storage).all());
      draft.sealedAt = new Date().toISOString();
    }
    draft.step++;
    save();
    show();
  });
  // No adoption or case parameter, even if the active case changes in a different tab.
  $("#workspace").addEventListener("click", event => {
    if (event.target.closest("a") && protect()) event.preventDefault();
  }, true);
  window.addEventListener("storage", refreshParts);
  window.addEventListener("focus", refreshParts);
  window.addEventListener("pageshow", refreshParts);
  save();
  show(false);
  fetch("../buck-circuit.svg", {cache: "no-cache"}).then(r => {
    if (!r.ok) throw Error(r.status);
    return r.text();
  }).then(text => {
    const svg = new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
    if (svg.localName !== "svg") return;
    if (LANG === "pt") svg.setAttribute("aria-label", "Buck síncrono com indutor até a saída, capacitor e carga. O firmware lê V(out) em A0 e a corrente do indutor em A1 e comanda as duas chaves.");
    $("#circuit").append(svg);
  }).catch(() => { /* The textual plant specification is always available. */ });
}
start();
