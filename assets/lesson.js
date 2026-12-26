// The generator embeds six lesson sections in the selected language.
import { at, loadRecording } from "./pcl/buck-load.js";
import { localNumber, reading } from "./pcl/plot.js";

const LANG = /^pt/i.test(document.documentElement.lang) ? "pt" : "en";
const num = localNumber(LANG);
const say = (en, pt) => LANG === "pt" ? pt : en;
const $ = selector => document.querySelector("#sheet " + selector);
const base = "/" + LANG + "/";
const context = "?from=buck-load-step";
const names = say(["Predict", "Observe", "Explain", "Compare", "Conclude"], ["Prever", "Observar", "Explicar", "Comparar", "Concluir"]);
const choices = say(["Rises", "Falls", "Stays the same", "Not sure yet"], ["Sobe", "Cai", "Fica igual", "Ainda não sei"]);
const oral = say(["Answered offline", "Not sure yet"], ["Respondi fora da tela", "Ainda não sei"]);
const labels = say(["Reason", "Reading A", "Explaining A", "Reading B", "Comparison"], ["Motivo", "Leitura de A", "Explicação de A", "Leitura de B", "Comparação"]);
const lesson = JSON.parse($("#lesson-content").textContent);
const ui = say([
  ["Before the step", "Reason for your prediction (optional)", "See the trace"],
  ["Recording A", "Your observation", "Explain the deviation"],
  ["Recording A", "Your explanation", "Read another trace"],
  ["Recording B · 1/2", "First reading of B", "Compare with A"],
  ["Recordings A and B · 2/2", "Evidence for your comparison", "Review answers"],
  ["Your review", "Conclusion (optional)", "Explore the buck"]
], [
  ["Antes do degrau", "Motivo da previsão (opcional)", "Ver o registro"],
  ["Registro A", "Sua observação", "Explicar o desvio"],
  ["Registro A", "Sua explicação", "Ler outro registro"],
  ["Registro B · 1/2", "Primeira leitura de B", "Comparar com A"],
  ["Registros A e B · 2/2", "Evidência da comparação", "Rever respostas"],
  ["Sua revisão", "Conclusão (opcional)", "Entender o buck"]
]);

const key = "pcl-buck-load-step-r4";
// The recording edition and the portal's resume key stay the same. R4 could accept
// a first reading during a failed download, so its B answers cannot unlock comparison.
const fresh = () => ({edition: 2, readingVersion: 1, step: 0, pair: false, mode: 0, table: false, cursor: 0, choice: -1, locked: false, readB: false,
  answers: Array(5).fill(""), oral: Array(5).fill(0), conclusion: "", conclusionOral: 0, revision: "", helped: [], focus: ""});
let legacyCopy;
function resume(data, original) {
  const next = {...fresh(), ...data};
  if (data.readingVersion === 1) return next;
  if (data.step < 3 && !data.readB && !data.pair && !data.answers.slice(3).some(Boolean) &&
      !data.oral.slice(3).some(Boolean) && !data.conclusion && !data.conclusionOral) return next;
  legacyCopy = original;
  return {...next, readingVersion: 1, repeatB: true, step: Math.min(3, data.step), pair: false, readB: false,
    mode: data.step >= 3 ? 1 : 0, cursor: data.step >= 3 ? 0 : data.cursor, focus: "",
    answers: [...data.answers.slice(0, 3), "", ""], oral: [...data.oral.slice(0, 3), 0, 0],
    conclusion: "", conclusionOral: 0,
    helped: data.helped.filter(id => !["comparisonHint", "comparison", "conclusion"].includes(id))};
}

function readAttempt() {
  try {
    const original = sessionStorage.getItem(key);
    const data = JSON.parse(original);
    if (data?.edition === 2 && Number.isInteger(data.step) && data.step >= 0 && data.step <= 4 &&
        Array.isArray(data.answers) && data.answers.length === 5 && data.answers.every(a => typeof a === "string") &&
        Array.isArray(data.oral) && data.oral.length === 5 && Array.isArray(data.helped) &&
        data.oral.every(v => [0,1,2].includes(v)) && typeof data.revision === "string" &&
        typeof data.pair === "boolean" && typeof data.table === "boolean" &&
        Number.isInteger(data.cursor) && data.cursor >= -100 && data.cursor <= 500 && [0,1].includes(data.mode) &&
        Number.isInteger(data.choice) && data.choice >= (data.step ? 0 : -1) && data.choice < 4 &&
        typeof (data.conclusion ?? "") === "string" && [0,1,2].includes(data.conclusionOral ?? 0)) return resume(data, original);
  } catch { /* No stored attempt when access is blocked or the entry is unreadable. */ }
  return null;
}
let state = readAttempt() || fresh(), writable = true, cached = false;

function save() {
  if (!writable || cached) return;
  try {
    // Save the old attempt first. On quota failure the active key is left untouched.
    if (legacyCopy) {
      sessionStorage.setItem(key + "-before-verification", legacyCopy);
      legacyCopy = null;
    }
    sessionStorage.setItem(key, JSON.stringify(state));
  }
  catch {
    writable = false;
    $("#warning").hidden = false;
    $("#warning").textContent = say("Keep this tab open. Storage is unavailable. Links open separately. Reloading loses your answers.",
      "Mantenha esta aba aberta. Sem armazenamento, os links abrem em outra aba. Recarregar apaga suas respostas.");
    for (const a of document.querySelectorAll("#sheet a, .lang-switch")) {
      a.target = "_blank";
      a.rel = "noopener";
    }
    window.addEventListener("beforeunload", e => { if (state.choice >= 0) { e.preventDefault(); e.returnValue = true; } });
  }
}

$("#origin").textContent = say("QSPICE recording", "Registro do QSPICE");
$("#home").textContent = say("← Learning path", "← Percurso do curso");
$("#home").href = base;
$("#vin").textContent = say("Input 24 V", "Entrada 24 V");
$("#steps").ariaLabel = say("Lesson steps", "Etapas da aula");
$("#notice").textContent = say("Your answers stay in this tab.", "Suas respostas ficam nesta aba.");
$("#command").textContent = say("· reconstructed", "· reconstruída");
$("#plot").ariaLabel = say("Output voltage and reconstructed reference from −100 to 500 µs. Use the cursor or table to read values.",
  "Tensão de saída e referência reconstruída de −100 a 500 µs. Use o cursor ou a tabela para ler os valores.");
$("#time").ariaLabel = say("Time relative to the load step", "Tempo em relação ao degrau de carga");
$("#marks").ariaLabel = say("Jump to time in microseconds", "Ir para o instante em microssegundos");
$("#prev").textContent = say("Back", "Voltar");
$("#retry").textContent = say("Retry", "Tentar novamente");
$("#restart").textContent = say("Start over", "Refazer atividade");
$("#instrument").textContent = say("Oscilloscope", "Osciloscópio");
$("#theory").textContent = say("Load step", "Degrau de carga");
$("#theory").href = base + "control-basics/closed-loop-response/" + context + say("#the-load-step-v-i-2-f-c-c", "#o-degrau-de-carga-v-i-2-f-c-c");
$("#equation").textContent = say("Buck duty equation", "Equação da razão cíclica");
$("#equation").href = base + "equations/eq-buck-duty/" + context;
for (const link of $("#links").children) link.addEventListener("click", () => { state.focus = link.id; save(); });

// Keep axis help available during the first reading of A.
const axes = $("#hint").cloneNode(true);
axes.id = "axes";
$("#hint").before(axes);
const further = document.createElement("a");
further.id = "further";
further.textContent = say("Open A at −50 µs", "Abrir A em −50 µs");
further.href = "/power-labs/scope.html?c=buck&s=2p2z-load&lang=" + LANG + "&from=buck-load-step&us=-50";
further.onclick = () => { state.focus = further.id; save(); };
$("#solution").append(further);

$("#review summary").textContent = say("Revise", "Revisar");
$("#review label").textContent = say("What would you change?", "O que você mudaria?");
$("#revision").value = state.revision;
$("#revision").oninput = e => { state.revision = e.target.value; save(); };
function helpBox(el, content, id) {
  el.hidden = !content;
  if (!content) el.open = false;
  el.querySelector("summary").textContent = content?.title || "";
  el.querySelector("p").textContent = content?.text || "";
  el.ontoggle = () => {
    if (el.open && !state.helped.includes(id)) { state.helped.push(id); save(); }
  };
}

const position = () => state.step === 4 ? 5 : state.step === 3 && state.pair ? 4 : state.step;
const written = i => i === 5 ? state.conclusion : state.answers[i];
const spoken = i => i === 5 ? state.conclusionOral : state.oral[i];
const answered = i => written(i)?.trim() || spoken(i);
names.forEach((name,i) => {
  const button = document.createElement("button");
  button.innerHTML = "<span>0" + (i + 1) + "</span>" + name;
  button.setAttribute("aria-label",name);
  button.onclick = () => show(i);
  $("#steps").append(button);
});
choices.forEach((choice,i) => {
  const button = document.createElement("button");
  button.textContent = choice;
  button.onclick = () => { state.choice = i; refresh(); };
  $(".choices").append(button);
});
function refresh() {
  [...$(".choices").children].forEach((b,i) => b.setAttribute("aria-pressed",state.choice === i));
  const i = position();
  $("#next").disabled = (i === 0 ? state.choice < 0 : i !== 5 && !answered(i)) || busy;
  // A delayed or rejected frame cannot support a first reading.
  $("#note").disabled = busy && i > 0;
  for (const input of $("#oral").querySelectorAll("input")) input.disabled = busy || (i === 3 && state.readB);
  const attempted = !busy && answered(i);
  helpBox(axes, i === 1 && lesson[0].tip, "axes");
  helpBox($("#hint"), (i === 0 || attempted) && lesson[i].tip,
    ["axes", "observation", "hint", null, "comparisonHint"][i]);
  helpBox($("#solution"), attempted && lesson[i].answer,
    [null, null, "solution", null, "comparison", "conclusion"][i]);
  further.hidden = i !== 5 || !attempted;
  $("#review").hidden = i !== 2 || !attempted;
  save();
}
$("#note").oninput = e => {
  if (e.target.disabled || e.target.readOnly) return;
  const i = position();
  if (i === 5) {
    state.conclusion = e.target.value;
    state.conclusionOral = 0;
  } else {
    state.answers[i] = e.target.value;
    state.oral[i] = 0;
  }
  for (const input of $("#oral").querySelectorAll("input")) input.checked = false;
  refresh();
};
[...$("#oral").querySelectorAll("input")].forEach((input,j) => {
  input.nextElementSibling.textContent = oral[j];
  input.onchange = () => {
    if (input.disabled) return;
    const i = position();
    if (i === 5) state.conclusionOral = j + 1;
    else state.oral[i] = j + 1;
    refresh();
  };
});

function show(step, pair = false, restore = false) {
  state.step = step;
  if (step > 0) state.locked = true;
  for (const button of $(".choices").children) button.disabled = state.locked;
  state.pair = step === 3 && pair && !!answered(3);
  const i = position();
  if (i >= 4) state.readB = true;
  $("#note").readOnly = (i === 0 && state.locked) || (i === 3 && state.readB);
  if ($("#note").readOnly) $("#note").setAttribute("aria-describedby","memory");
  else $("#note").removeAttribute("aria-describedby");
  if (i < 3) state.mode = 0;
  else if (i === 3 || !restore && i === 4) state.mode = 1;
  [...$("#steps").children].forEach((b,j) => {
    b.disabled = j > step;
    if (j === step) b.setAttribute("aria-current","step");
    else b.removeAttribute("aria-current");
  });
  const {title: heading, prompt: description} = lesson[i];
  const [subheading,label,action] = ui[i];
  document.title = heading;
  $("#step").textContent = "Buck · " + names[step] + " · " + (step + 1) + "/5";
  $("h1").textContent = heading;
  $("h2").textContent = subheading;
  $("#prompt p").textContent = description;
  $(".choices").hidden = step !== 0;
  $("#oral").hidden = step === 0;
  $("#written label").textContent = label;
  $("#note").value = written(i) || "";
  [...$("#oral").querySelectorAll("input")].forEach((b,j) => { b.checked = spoken(i) === j+1; });
  $("#memory").classList.toggle("summary", step === 4);
  if (step === 4) {
    $("#memory").tabIndex = 0;
    $("#memory").setAttribute("role","region");
    $("#memory").ariaLabel = say("Your answers", "Suas respostas");
  } else {
    $("#memory").removeAttribute("tabindex");
    $("#memory").removeAttribute("role");
    $("#memory").removeAttribute("aria-label");
  }
  $("#memory").textContent = step === 2 ? say("Initial prediction · ","Previsão inicial · ") + choices[state.choice] : step === 4 ?
    [say("Prediction","Previsão") + " · " + choices[state.choice], ...labels.map((s,k) => answered(k) && s + " · " + (state.answers[k].trim() || oral[state.oral[k]-1])),
      state.revision && say("Revision · ","Revisão · ") + state.revision].filter(Boolean).join("\n") : "";
  for (const el of $("#entry").querySelectorAll("details")) el.open = false;
  $("#prev").hidden = !step;
  $("#next").textContent = action + "   →";
  $("#restart").hidden = step !== 4 && !(step === 0 && state.locked);
  if (!step && state.locked) $("#memory").textContent = say("Prediction recorded. Revise it in Explain.", "Previsão registrada. Revise em Explicar.");
  if (i === 3 && state.repeatB && !state.readB) $("#memory").textContent = say(
    "We kept your work on A. An earlier version could accept answers before B loaded. Read B again before comparing and concluding.",
    "Mantivemos seu registro de A. A versão anterior aceitava respostas antes de carregar B. Leia B de novo antes de comparar e concluir.");
  if (i === 3 && state.readB) $("#memory").textContent = say("Your first reading is saved and cannot be edited. Continue to compare.",
    "A primeira leitura fica salva sem alterações. Avance para comparar.");
  $("#links").hidden = !step || i === 3;
  if (!restore) { $("h1").focus({preventScroll:true}); window.scrollTo(0,0); }
  return render();
}

$("#next").onclick = () => {
  if (state.step === 4) {
    const url = base + "converters/buck-ccm-steady-state/?trail=buck-digital-loop";
    if (writable) location.assign(url); else window.open(url,"_blank","noopener");
  } else if (position() === 3) show(3,true);
  else show(state.step+1);
};
$("#prev").onclick = () => show(position() === 4 ? 3 : state.step-1,state.step === 4);
$("#restart").onclick = () => {
  state = fresh();
  $("#revision").value = "";
  show(0);
};

let ticket = 0, busy = false, frame, frameId;
const voltage = value => reading(value, "V", num);
const time = us => num(us) + " µs";
const scenario = () => state.mode ? "pid-load" : "2p2z-load";

async function render() {
  const request = ++ticket, id = scenario();
  const comparing = position() >= 4;
  busy = true;
  refresh();
  const scope = $("#scope");
  const height = scope.offsetHeight || $("#status").offsetHeight;
  scope.hidden = $("#topology").hidden = $("#retry").hidden = true;
  $("#instrument").hidden = $("#source").hidden = true;
  $(".tools").hidden = !state.step;
  $("#title").textContent = state.mode ? "B · PID" : "A · 2p2z";
  $("#title").hidden = comparing;
  $("#switches").hidden = !comparing;
  $("#aa").setAttribute("aria-pressed", !state.mode);
  $("#bb").setAttribute("aria-pressed", !!state.mode);
  $("#toggle").disabled = true;
  $("#toggle").textContent = state.table ? say("Chart","Gráfico") : say("Table","Tabela");
  $("#status").style.minHeight = state.step && height ? height + "px" : "";
  $("#status").hidden = false;
  $("#status span").textContent = say("Loading…", "Carregando…");
  try {
    if (!state.step) {
      const res = await fetch("/power-labs/converters/buck/topology.svg", {cache: "no-cache"});
      if (!res.ok) throw Error("Circuit unavailable");
      const svg = await res.text();
      if (request !== ticket) return;
      $("#drawing").innerHTML = svg;
      if (LANG === "pt") $("#drawing svg").setAttribute("aria-label","Buck síncrono com fonte à esquerda, duas chaves, indutor L e capacitor C. A carga R está ligada à saída V(out), à direita.");
      $("#topology").hidden = false;
    } else {
      // Only reuse the currently displayed recording when advancing within a step.
      // The label, cursor, table and drawing all refer to this same verified frame.
      const data = frameId === id ? frame : await loadRecording(id);
      if (request !== ticket) return;
      frame = data;
      frameId = id;
      $("#toggle").disabled = false;
      $("#instrument").hidden = !comparing;
      $("#source").textContent = "QSPICE · " + id + say(" · Trailing-edge PWM. V(ref) is reconstructed from the command.",
        " · PWM de borda de descida. V(ref) é reconstruída a partir do comando.");
      $("#source").hidden = false;
      scope.hidden = false;
      view();
    }
    $("#status").hidden = true;
    busy = false;
    refresh();
  } catch {
    if (request !== ticket) return;
    frameId = frame = null;
    scope.hidden = $("#instrument").hidden = $("#source").hidden = true;
    $("#toggle").disabled = true;
    $("#status span").textContent = state.step
      ? say("Recording unavailable or invalid", "Registro indisponível ou inválido") + " · " + id
      : say("Circuit unavailable.", "Circuito indisponível.");
    $("#retry").hidden = false;
  }
}

$("#retry").onclick = async () => {
  const request = ticket + 1;
  await render();
  if (request === ticket) $(busy ? "#retry" : state.step ? "#time" : ".choices button").focus();
};
$("#toggle").onclick = () => { state.table = !state.table; view(); save(); };
for (const [id, mode] of [["aa",0],["bb",1]]) $("#" + id).onclick = () => {
  if (state.mode === mode) return;
  state.mode = mode;
  render();
};

function setCursor(us) {
  if (busy) return;
  state.cursor = us;
  updateCursor();
  save();
}
$("#time").oninput = e => setCursor(e.target.valueAsNumber);
for (const us of [-50, 0, 30, 80, 130]) {
  const button = document.createElement("button");
  button.dataset.us = us;
  button.textContent = (us > 0 ? "+" : "") + num(us);
  button.ariaLabel = time(us);
  button.onclick = () => setCursor(us);
  $("#marks").append(button);
}

// All 601 integer microseconds are available. Only the selected row is in the tab order.
const table = $("#table");
const rows = $("#rows");
let tableFrame;
function populateTable() {
  if (tableFrame === frame) return;
  const cells = [];
  for (let us = -100; us <= 500; us++) {
    const { vout, vref } = at(frame, us);
    cells.push('<tr data-us="' + us + '"><td><button tabindex="-1">' + num(us) + '</button></td><td>' +
      voltage(vout) + '</td><td>' + voltage(vref) + '</td></tr>');
  }
  table.tBodies[0].innerHTML = cells.join("");
  tableFrame = frame;
}
table.onclick = event => {
  const row = event.target.closest("tr[data-us]");
  if (row) setCursor(+row.dataset.us);
};
table.onkeydown = event => {
  const us = state.cursor;
  const target = {ArrowUp: us - 1, ArrowDown: us + 1, PageUp: us - 10, PageDown: us + 10, Home: -100, End: 500}[event.key];
  if (!Number.isInteger(target)) return;
  event.preventDefault();
  setCursor(Math.max(-100, Math.min(500, target)));
  table.querySelector(".active button").focus({preventScroll: true});
};

function view() {
  $("#plot").style.display = state.table ? "none" : "block";
  rows.hidden = !state.table;
  $("#toggle").textContent = state.table ? say("Chart","Gráfico") : say("Table","Tabela");
  if (state.table) populateTable();
  else draw();
  updateCursor();
}

function updateCursor() {
  const us = state.cursor;
  const { vout, vref } = at(frame, us);
  $("#time").value = us;
  $("output").textContent = time(us) + " · " + voltage(vout);
  const label = time(us) + ", V(out) " + voltage(vout) + ", V(ref) " + voltage(vref);
  $("#time").setAttribute("aria-valuetext", label);
  $("#instrument").href = "/power-labs/scope.html?c=buck&s=" + scenario() + "&lang=" + LANG + "&from=buck-load-step&us=" + us;
  for (const b of $("#marks").querySelectorAll("button")) b.setAttribute("aria-pressed", +b.dataset.us === us);
  if (!state.table) return drawCursor();
  const previous = table.querySelector("tr.active");
  if (previous) {
    previous.classList.remove("active");
    const button = previous.querySelector("button");
    button.tabIndex = -1;
    button.removeAttribute("aria-current");
    button.removeAttribute("aria-label");
  }
  const row = table.tBodies[0].rows[us + 100];
  row.classList.add("active");
  const button = row.querySelector("button");
  button.tabIndex = 0;
  button.setAttribute("aria-current", "true");
  button.ariaLabel = label;
  const top = row.getBoundingClientRect().top - rows.getBoundingClientRect().top;
  const header = table.tHead.offsetHeight;
  rows.scrollTop += top - header - (rows.clientHeight - header - row.offsetHeight) / 2;
}

// The grid and full recorded polyline change only with the frame or viewport.
// Compute the two endpoints by interpolation and retain every interior sample.
const plot = $("#plot");
let width, height;
const x = us => 38 + (us + 100) * (width - 56) / 600;
const y = v => height - 24 - (v - 8.5) * (height - 49) / 0.9;
function drawCursor() {
  const marker = plot.querySelector("g");
  if (!marker || !frame) return;
  marker.setAttribute("transform", "translate(" + x(state.cursor) + " 0)");
  marker.querySelector("circle").setAttribute("cy", y(at(frame, state.cursor).vout));
}
function draw() {
  const w = plot.clientWidth, h = plot.clientHeight;
  if (!frame || !state.step || !w || !h) return;
  width = w;
  height = h;
  let s = "";
  const line = (a,b,c,d,color="grid",dash="") =>
    s += '<path stroke="var(--'+color+')" stroke-dasharray="'+dash+'" d="M'+a+' '+b+' L'+c+' '+d+'"/>';
  const text = (a,b,t,align="end",color="muted") =>
    s += '<text x="'+a+'" y="'+b+'" font-size="12" text-anchor="'+align+'" fill="var(--'+color+')">'+t+'</text>';
  for (const v of [8.5,8.8,9,9.2,9.4]) {
    text(31,y(v)+4,v.toFixed(1));
    line(x(-100),y(v),x(500),y(v));
  }
  for (let us = -100; us <= 500; us += 100) {
    line(x(us),25,x(us),h-24);
    text(x(us),h-6,num(us),"middle");
  }
  text(31,14,"V");
  text(8,h-6,"µs","middle");
  line(x(0),21,x(0),h-24,"trigger","4 3");
  text(x(0)+4,14,"R · 9 → 4.5 Ω","start","margin");
  const { time, vout, meta } = frame;
  const points = [x(-100) + "," + y(at(frame,-100).vout)];
  for (let i = 0; i < time.length; i++) {
    const us = time[i] - meta.triggerUs;
    if (us > 500) break;
    if (us >= -100) points.push(x(us) + "," + y(vout[i]));
  }
  points.push(x(500) + "," + y(at(frame,500).vout));
  s += '<polyline stroke="var(--vout)" stroke-width="1.6" stroke-linejoin="round" fill="none" points="' + points.join(" ") + '"/>';
  line(x(-100),y(9),x(500),y(9),"vref","6 4");
  s += '<g>';
  line(0,24,0,h-24,"cursor","3 2");
  plot.innerHTML = s + '<circle r="4.5" fill="var(--vout)" stroke="var(--panel)" stroke-width="1.5"/></g>';
  drawCursor();
}

new ResizeObserver(draw).observe(plot);
const firstRender = show(state.step, state.pair, true);
document.addEventListener("DOMContentLoaded", () => {
  const link = document.querySelector(".lang-switch");
  if (!link) return;
  if (!writable) { link.target = "_blank"; link.rel = "noopener"; }
  link.addEventListener("click", () => { state.focus = "language"; save(); });
});
// A second visit to this lesson can advance the same attempt while this copy
// is frozen in the back/forward cache. Read the tab's latest answers before
// letting any refresh of this copy write to sessionStorage.
window.addEventListener("pagehide", event => { cached = event.persisted; });
window.addEventListener("pageshow", async event => {
  const latest = event.persisted && writable && readAttempt();
  cached = false;
  if (latest && JSON.stringify(latest) !== JSON.stringify(state)) {
    const returnTo = state.focus;
    state = latest;
    state.focus ||= returnTo;
    $("#revision").value = state.revision;
    await show(state.step, state.pair, true);
  } else {
    await firstRender;
  }
  if (state.focus === "language") {
    document.querySelector(".lang-switch")?.focus();
    state.focus = "";
    save();
  }
  if (["instrument","theory","equation","further"].includes(state.focus)) {
    if (state.focus === "further" && !$("#solution").hidden) $("#solution").open = true;
    const link = $("#" + state.focus);
    link.focus({preventScroll:true});
    link.scrollIntoView({block:"center"});
    state.focus = "";
    save();
  }
});
