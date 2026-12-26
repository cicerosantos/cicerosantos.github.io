// The panel of M5's live bench, on top of its page (/control-lab/aeropendulum/): the transport under the title, the scene with the numbers of the sample on
// screen beside the operation column, the charts below them and the practice challenges. The scene is kit-3d-view.js's, the charts and the metrics are
// m5-scope.js's, and the plant and the controllers run in the worker of m5-live-engine.js. It is for exploring: nothing here is stored, and nothing of the lesson or of the delivery changes.
//   mountBench(root, { pt, getLua, revision }) → { showRun(series, ghost = null) }
//     getLua() → { src, knobs: { names, values }, expected: [{ name, value }] }, the lesson's code and knobs as they are now (it throws what the reader reads);
//     revision() → a number that grows when the lesson's code or settings change; series, ghost: sim.unpack's record of a run of the lesson's simulator
// The clock: 50 samples per second of real time, asked for in small batches with one batch at most on its way. A slow machine runs slower than real time:
// no sample is skipped. Every input belongs to a sample (m5-live.js), so what is recorded does not depend on the frames of the screen.
// A frame on screen is a copy of the record's one with spin, the integral of rotor over t since the first sample (s), for the drawing of the propeller.
import { num } from "/assets/pcl/i18n.js";
import { el } from "/assets/notes/widgets/common.js";
import { createBenchView } from "./kit-3d-view.js";
import { makeScope } from "./m5-scope.js";
import { liveEngine } from "./m5-live-engine.js";
import { LIMIT } from "./m5-live.js";
import { FS, RAD, DEFAULTS, MAX_ESTIMATOR, equilibrium } from "./m5-plant.js";
import { luaError } from "./kit-page.js";

const BATCH = 10;                       // the engine's most; also the most that waits for the clock, so a stall is not made up in a burst
const SWITCH_KEYS = ["noise", "quantizer", "saturation", "deadzone"];
// a copy of the sample with spin, from the sample before it (undefined at the first one): the trapezium of rotor over t
const spun = (f, before) => ({ ...f, spin: before ? before.spin + (before.rotor + f.rotor) / 2 * (f.t - before.t) : 0 });
// a frame of the engine against the record's copy of it: every field but spin, to the last bit
const sameFrame = (f, kept) => Object.keys(f).length === Object.keys(kept).length - 1 && Object.keys(f).every(k => Object.is(f[k], kept[k]));
// a failure of the worker, not of the run: no answer, or no worker. One of the run comes with the frames before it, and would come back with the same inputs
const isLoss = e => e?.code === "timeout" || e?.code === "loading" || (e?.code === "worker" && !e.frames);
const tenths = (n, total) => Math.floor(10 * n / total);

export function mountBench(root, { pt = false, getLua, revision = () => 0 } = {}) {
  const L = (en, inPt) => (pt ? inPt : en);
  const fmt = (v, digits) => (Number.isFinite(v) ? num((+v.toFixed(digits) === 0 ? 0 : v).toFixed(digits)) : "—");
  const deg = (v, digits = 1) => (Number.isFinite(v) ? fmt(v / RAD, digits) + "°" : "—");
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const write = (node, words) => { if (node.textContent !== words) node.textContent = words; };
  const MODES = { pid: "PI-D", manual: L("Manual", "Manual"), lua: L("Your Lua", "Seu Lua") };
  const SWITCH_NAMES = { noise: L("Sensor noise", "Ruído do sensor"), quantizer: L("Encoder quantization", "Quantização do encoder"),
    saturation: L("Command limited to [0, 1]", "Comando limitado a [0, 1]"), deadzone: L("ESC dead zone", "Zona morta do ESC") };

  // ---- the state ----

  // what the controls say: the inputs of the next sample (angles in degrees here, rad in the input)
  const set = { mode: "pid", ref: 30, command: 0, kp: 0.15, ki: 1.1, kd: 0.07, anti: true, push: 60, theta0: 0, mass: 34, delay: 1, estimatorN: 1, seed: 1,
    noise: false, quantizer: true, saturation: true, deadzone: true };
  // the exploration: status is idle, starting, running, paused, replaying or recovering; dead: the engine has ended and only the record is left; lost: it
  // ended by a failure of the worker, and recover() can compute the record again (redone: the samples that it has compared)
  const S = { status: "idle", frames: [], inputs: [], cursor: -1, engine: null, gen: 0, busy: false, dead: false, lost: false, redone: 0, config: null, lua: null, rev: 0,
    hand: null, drag: null, kick: 0, repeat: null, acc: 0 };
  let R = null;                         // a run of the lesson's simulator on screen: { frames, ghost, cursor, playing }
  let B = null;                         // the kept run: { frames, inputs, mode, mass }
  let speed = 1, raf = 0, last = 0;
  let closedLoop = "pid";               // the controller of the last run that was not manual: what a challenge goes back to from the manual mode

  // ---- pieces ----

  const press = (button, on) => button.setAttribute("aria-disabled", String(!on));
  const btn = (id, label, action, attrs = {}) => el("button", { type: "button", class: "m5b-btn", id, text: label,
    onclick: e => { if (e.currentTarget.getAttribute("aria-disabled") !== "true") action(); }, ...attrs });
  function slider(id, label, min, max, step, value, shown, onInput) {
    const input = el("input", { type: "range", id, min, max, step }), out = el("output", { for: id });
    const put = v => {
      input.value = v;
      const words = shown(Number(input.value));
      write(out, words);
      input.setAttribute("aria-valuetext", words);
    };
    input.addEventListener("input", () => { put(input.value); onInput(Number(input.value)); paint(); });
    put(value);
    return { box: el("div", { class: "m5b-slider" }, el("div", { class: "m5b-slider-top" }, el("label", { for: id, text: label }), out), input), input, put };
  }
  const check = (id, label, checked, onChange) => {
    const input = el("input", { type: "checkbox", id, onchange: () => { onChange(input.checked); paint(); } });
    input.checked = checked;
    return { box: el("label", { class: "sw m5b-check" }, input, el("span", { text: label })), input };
  };
  const knobSlider = (key, label, min, max, step, shown) => slider(`m5b-${key}`, label, min, max, step, set[key], shown, v => { set[key] = v; });

  // ---- the header and the stage ----

  root.classList.add("kit-box", "m5b");
  root.setAttribute("aria-labelledby", "m5b-title");
  const viewRoot = el("div", { id: "m5b-view" });
  const forces = check("m5b-forces", L("Show forces", "Mostrar forças"), true, () => {});
  const legendA = el("span", { class: "m5b-a" }), legendB = el("span", { class: "m5b-b" });
  const arrows = el("details", { class: "m5b-arrows", id: "m5b-arrows" }, el("summary", { text: L("What the arrows show", "O que as setas mostram") }),
    el("ul", {}, ...[["thrust", L("Thrust: at the tip, tangent to the arm's path.", "Empuxo: na ponta, tangente à trajetória do braço.")],
      ["weight", L("Total weight: downwards, at the centre of mass.", "Peso total: para baixo, no centro de massa.")],
      ["torque", L("Inner arc: the torque of gravity about the pivot.", "Arco interno: o torque da gravidade no pivô.")],
      ["speed", L("Outer arc: the angular velocity ω.", "Arco externo: a velocidade angular ω.")],
      ["spin", L("The propeller's motion is illustrative: it does not show the RPM.", "O movimento da hélice é ilustrativo: não indica o RPM.")]]
      .map(([key, text]) => el("li", { class: `m5b-k-${key}`, text }))));
  const legend = el("div", { class: "m5b-runs" }, legendA, legendB, forces.box, arrows);

  // ---- the transport ----

  const run = btn("m5b-run", "", () => runPressed(), { class: "m5b-btn m5b-primary" });
  const recoverKey = btn("m5b-recover", L("Recover", "Recuperar"), () => recover(), { hidden: true });
  const back = btn("m5b-back", L("◂ 1 sample", "◂ 1 amostra"), () => move(-1), { "aria-label": L("1 sample back", "1 amostra atrás") });
  const step = btn("m5b-step", L("1 sample ▸", "1 amostra ▸"), () => move(1), { "aria-label": L("1 sample forward", "1 amostra à frente") });
  const replay = btn("m5b-replay", L("Replay", "Rever"), () => startReplay());
  const toLive = btn("m5b-live", L("Back to live", "Voltar ao vivo"), () => { stopReplay(); S.cursor = lastIndex(); paint(); run.focus(); });
  const reset = btn("m5b-reset", L("Reset", "Recomeçar"), () => resetRun());
  const keep = btn("m5b-keep", L("Keep as B", "Guardar como B"), () => keepRun());
  const drop = btn("m5b-drop", L("Discard B", "Descartar B"), () => { B = null; S.repeat = null; repeat.input.checked = false; say(L("B discarded.", "B descartada.")); paint(); run.focus(); });
  const scrub = el("input", { type: "range", id: "m5b-scrub", min: 0, max: 0, step: 1, "aria-label": L("Time on the record", "Instante do registro") });
  scrub.addEventListener("input", () => {
    if (R) { R.playing = false; R.cursor = Number(scrub.value); }
    else { pause(); S.cursor = Number(scrub.value); }
    paint();
  });
  const clock = el("span", { class: "m5b-clock", id: "m5b-clock" });
  const speeds = el("select", { id: "m5b-speed", "aria-label": L("Replay speed", "Velocidade da revisão"), onchange: () => { speed = Number(speeds.value); } },
    ...[0.25, 1, 4].map(v => el("option", { value: v, text: `${num(v)}×` })));
  speeds.value = "1";
  const status = el("p", { class: "m5b-status", id: "m5b-status", role: "status" });
  const transport = el("div", { class: "m5b-transport", role: "group", "aria-label": L("Run controls", "Controles da corrida") },
    el("div", { class: "m5b-keys" }, run, recoverKey, back, step, replay, toLive, reset, keep, drop),
    el("div", { class: "m5b-timeline" }, scrub, clock, speeds),
    status);
  const errorBox = el("div", { class: "kit-error", id: "m5b-error", role: "alert", hidden: true });
  const numbers = {};
  const tile = (key, label, wide) => el("div", { class: wide ? "m5b-num m5b-wide" : "m5b-num" }, el("dt", { text: label }), (numbers[key] = el("dd", { id: `m5b-n-${key}` })));
  const readouts = el("dl", { class: "m5b-numbers" }, tile("t", L("Time", "Tempo")), tile("theta", L("Angle θ", "Ângulo θ")), tile("ref", L("Target", "Alvo")),
    tile("u", L("Applied ua", "Aplicado ua")), tile("arm", L("Arm", "Braço"), true));

  // ---- the operation column ----

  const radios = Object.entries(MODES).map(([value, name]) => {
    const input = el("input", { type: "radio", name: "m5b-mode", id: `m5b-mode-${value}`, value, onchange: () => { set.mode = value; showError(null); paint(); } });
    input.checked = value === set.mode;
    return { input, box: el("label", {}, input, el("span", { text: name })) };
  });
  const modes = el("fieldset", { class: "m5b-modes" }, el("legend", { text: L("Who commands the motor", "Quem comanda o motor") }), ...radios.map(r => r.box));
  const modeHint = el("p", { class: "kit-hint", id: "m5b-mode-hint" });
  const ref = slider("m5b-ref", L("Target angle", "Ângulo alvo"), 0, 85, 1, set.ref, v => `${v}°`, v => { set.ref = v; });
  const quick = el("div", { class: "m5b-row m5b-quick", role: "group", "aria-label": L("Ready-made targets", "Alvos prontos") },
    ...[15, 30, 60].map(v => btn(`m5b-ref-${v}`, `${v}°`, () => { set.ref = v; ref.put(v); paint(); })));
  const command = knobSlider("command", L("Command u", "Comando u"), 0, 1, 0.002, v => fmt(v, 3));
  // a sample in words, for who does not see the scene or the charts
  const sampleWords = f => `θ ${deg(f.theta)}, ${L("target", "alvo")} ${deg(f.ref)}, ${L("applied ua", "aplicado ua")} ${fmt(f.ua, 3)}`;
  // said only when asked, from the command itself: it carries its time, so it is not taken for the value of now
  const reading = el("p", { class: "kit-hint", id: "m5b-reading", role: "status" });
  const commandRead = el("div", {}, el("p", { class: "kit-hint", id: "m5b-reading-help", text:
    L("On the command, press Enter to read the sample on screen.", "No comando, aperte Enter para ler a amostra da tela.") }), reading);
  command.input.setAttribute("aria-describedby", "m5b-reading-help");
  command.input.addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (e.repeat) return;
    const f = S.frames[S.cursor];
    reading.textContent = f ? `${L("Reading of the sample at", "Leitura da amostra em")} ${fmt(f.t, 2)} s, ${sampleWords(f)}` : L("No sample to read yet.", "Ainda não há amostra para ler.");
  });
  const kp = knobSlider("kp", "Kp (1/rad)", 0, 1, 0.01, v => fmt(v, 2));
  const ki = knobSlider("ki", "Ki (1/(rad·s))", 0, 3, 0.05, v => fmt(v, 2));
  const kd = knobSlider("kd", "Kd (s/rad)", 0, 0.3, 0.005, v => fmt(v, 3));
  const anti = check("m5b-anti", L("Anti-windup", "Anti-windup"), set.anti, v => { set.anti = v; });
  const gainsNow = el("span", { class: "m5b-now" });
  const gains = el("details", { class: "m5b-box", id: "m5b-gains" }, el("summary", {}, el("b", { text: L("Gains and anti-windup", "Ganhos e anti-windup") }), gainsNow),
    kp.box, ki.box, kd.box, anti.box);
  gains.open = window.matchMedia("(min-width: 1160px)").matches;
  const luaKnobs = el("p", { class: "kit-hint", id: "m5b-lua-knobs" });
  const luaStale = el("p", { class: "kit-note", id: "m5b-lua-stale", role: "status", text:
    L("The lesson's code or settings changed. This run still uses the earlier copy: reset to take the new one.", "O código ou os ajustes da aula mudaram. Esta corrida ainda usa a cópia anterior: recomece para pegar a nova.") });
  const luaBox = el("div", { class: "m5b-box" },
    el("p", { class: "kit-hint", text: L("Start takes a copy of the code and knobs of section 1. Editing them later does not change the run.", "Iniciar faz uma cópia do código e dos knobs da seção 1. Editar depois não muda a corrida.") }),
    luaKnobs, luaStale);

  const pushLeft = btn("m5b-push-left", L("◂ Push", "◂ Empurrar"), () => push(-1), { "aria-label": L("Push the arm left (angle down)", "Empurrar o braço para a esquerda (ângulo diminui)") });
  const pushRight = btn("m5b-push-right", L("Push ▸", "Empurrar ▸"), () => push(1), { "aria-label": L("Push the arm right (angle up)", "Empurrar o braço para a direita (ângulo aumenta)") });
  const strength = knobSlider("push", L("Push: angular velocity change Δω", "Empurrão: variação de velocidade angular Δω"), 15, 110, 5, v => `${v}°/s`);
  const holdButton = btn("m5b-hold", "", () => toggleHold());
  const holdAngle = slider("m5b-angle", L("Held angle", "Ângulo segurado"), -15, 100, 1, 0, v => `${num(v)}°`, v => { S.hand = clamp(v * RAD, DEFAULTS.thetaMin, DEFAULTS.thetaMax); });
  const repeat = check("m5b-repeat", L("Repeat B's actions at the same samples", "Repetir as ações de B nas mesmas amostras"), false, () => {});
  const repeatHint = el("p", { class: "kit-hint", text: L("Target, manual command, pushes and holds come from B. Gains and code are the ones set now.", "Alvo, comando manual, empurrões e seguradas vêm de B. Ganhos e código são os de agora.") });
  const disturbHint = el("p", { class: "kit-hint", id: "m5b-disturb-hint" });
  const disturb = el("fieldset", { class: "m5b-box" }, el("legend", { text: L("Disturb the arm", "Perturbar o braço") }),
    el("div", { class: "m5b-pair" }, pushLeft, pushRight, holdButton), strength.box, holdAngle.box, disturbHint, repeat.box, repeatHint);

  const theta0 = knobSlider("theta0", L("Initial angle", "Ângulo inicial"), 0, 75, 1, v => `${v}°`);
  const mass = knobSlider("mass", L("Mass at the tip", "Massa na ponta"), 20, 50, 1, v => `${v} g`);
  const velocityN = knobSlider("estimatorN", L("Velocity window N (samples)", "Janela da velocidade N (amostras)"), 1, MAX_ESTIMATOR, 1, v => String(v));
  const delay = el("select", { id: "m5b-delay", onchange: () => { set.delay = Number(delay.value); paint(); } },
    el("option", { value: 1, text: L("1 sample", "1 amostra") }), el("option", { value: 0, text: L("none", "nenhum") }));
  delay.value = "1";
  const seed = el("input", { type: "number", id: "m5b-seed", min: 1, max: 2147483647, step: 1, onchange: () => {
    const v = Math.round(Number(seed.value));
    if (seed.value !== "" && v >= 1 && v <= 2147483647) set.seed = v;
    seed.value = set.seed;
  } });
  seed.value = set.seed;
  const switches = SWITCH_KEYS.map(key => check(`m5b-sw-${key}`, SWITCH_NAMES[key], set[key], v => { set[key] = v; }));
  const setupNow = el("span", { class: "m5b-now" });
  const setupLock = el("p", { class: "kit-hint", text: L("Locked during a run: reset to change.", "Travado durante a corrida: recomece para mudar.") });
  const setup = el("details", { class: "m5b-box", id: "m5b-setup" }, el("summary", {}, el("b", { text: L("Set before the start", "Ajustes antes de iniciar") }), setupNow),
    setupLock, theta0.box, mass.box, velocityN.box,
    el("div", { class: "m5b-fields" },
      el("div", { class: "kit-field" }, el("label", { for: "m5b-delay", text: L("Computation delay", "Atraso de computação") }), delay),
      el("div", { class: "kit-field" }, el("label", { for: "m5b-seed", text: L("Noise seed", "Semente do ruído") }), seed)),
    ...switches.map(s => s.box));
  const controls = el("div", { class: "m5b-stack", id: "m5b-controls" }, modes, modeHint, el("div", { class: "m5b-box" }, ref.box, quick, command.box, commandRead), disturb, gains, luaBox, setup);

  const readerText = el("p", { class: "kit-text" });
  const reader = el("div", { class: "m5b-box m5b-stack", id: "m5b-reader", hidden: true }, el("h3", { text: L("Run of the simulator", "Corrida do simulador") }), readerText,
    btn("m5b-explore", L("Back to the exploration", "Voltar à exploração"), () => { R = null; say(""); paint(); run.focus(); }),
    el("a", { class: "m5b-link", href: "#sim-results", text: L("Back to the results", "Voltar aos resultados") }));

  // ---- the practice challenges ----

  // setup: what a challenge changes over prepare's defaults. With no mode, it keeps the closed-loop controller in use
  const CHALLENGES = [
    { title: L("Hold 30° by hand", "Segure 30° na mão"), setup: { mode: "manual", ref: 30 },
      goal: L("Manual mode. Move only the command until θ stays at 30 ± 1° for 5 s.", "Modo manual. Mova só o comando até θ ficar em 30 ± 1° por 5 s."),
      hint: L("Has your last change finished acting before you make the next one?", "A sua última mudança terminou de agir antes de você fazer a próxima?") },
    { title: L("Start hanging and let a controller hold 15°", "Comece pendurado e deixe um controlador segurar 15°"), setup: { mode: "pid", ref: 15 },
      goal: L("PI-D from θ = 0°. To use your code, choose \"Your Lua\" before Start; it must close the loop, that is, read the arm (the open-loop example does not). Aim: 15 ± 1° for 5 s. An integral term (Ki) adds up the error over time, and that sum is part of the command.",
        "PI-D a partir de θ = 0°. Para usar seu código, escolha \"Seu Lua\" antes de Iniciar; ele precisa fechar a malha, ou seja, ler o braço (o exemplo em malha aberta não lê). Meta: 15 ± 1° por 5 s. Um termo integral (Ki) acumula o erro no tempo, e essa soma faz parte do comando."),
      hint: L("The first time the arm crosses the target: does it stay there?", "Na primeira vez que o braço cruza o alvo: ele fica lá?") },
    { title: L("Now ask for 60° and change nothing else", "Agora peça 60° sem mudar mais nada"), setup: { ref: 60 },
      goal: L("Keep the 15° run as B before you set up. Same controller (PI-D or your Lua) and gains. Aim: 60 ± 1° for 5 s without touching a stop.",
        "Guarde a corrida de 15° como B antes de preparar. Mesmo controlador (PI-D ou seu Lua) e ganhos. Meta: 60 ± 1° por 5 s sem tocar um batente."),
      hint: L("Compare the two movements. Are they alike?", "Compare os dois movimentos. Eles se parecem?") },
    { title: L("Push the arm. What happens?", "Empurre o braço. O que acontece?"), setup: { ref: 30 },
      goal: L("With the same controller (PI-D or your Lua), wait until the arm is still, push it once, and follow how far it goes and how it comes back.",
        "Com o mesmo controlador (PI-D ou seu Lua), espere o braço parar, empurre uma vez e acompanhe até onde ele vai e como volta."),
      hint: L("What would happen with a fixed command instead? Try Manual.", "O que aconteceria com um comando fixo? Experimente Manual.") },
    { title: L("Hold, wait, release", "Segure, espere, solte"), setup: { mode: "pid", ref: 30 },
      goal: L("Start, hold the arm, move \"Held angle\" far from the target, wait a few seconds and release it. Keep that run as B, reset, change one thing (a gain, the anti-windup or your code) and repeat B's actions. Compare u while the arm is held and θ after the release.",
        "Inicie, segure o braço, leve o \"Ângulo segurado\" para longe do alvo, espere alguns segundos e solte. Guarde essa corrida como B, recomece, mude uma coisa (um ganho, o anti-windup ou seu código) e repita as ações de B. Compare u enquanto o braço está seguro e θ depois de soltar."),
      hint: L("What does the integral sum do while the arm cannot move? Does a limit on u limit the sum?", "O que a soma do integrador faz enquanto o braço não pode se mover? Limitar u limita a soma?") },
    { title: L("Change the mass and keep the code", "Mude a massa e mantenha o código"), setup: { mass: 45, ref: 30 },
      goal: L("Before you set up, keep as B a run at 30° with 34 g in which the arm came to rest. The setup puts 45 g at the tip; controller and gains stay as they are. With each arm at rest, compare θ and the command u for the two masses.",
        "Antes de preparar, guarde como B uma corrida a 30° com 34 g em que o braço parou. A preparação põe 45 g na ponta; controlador e ganhos ficam como estão. Com cada braço em repouso, compare θ e o comando u nas duas massas."),
      hint: L("Does the arm rest at the same angle with the same command? Which part of your controller made up for the mass, if any?",
        "O braço para no mesmo ângulo com o mesmo comando? Que parte do seu controlador compensou a massa, se alguma compensou?") },
    { title: L("One design from 15° to 60°. How could it fail?", "Um projeto de 15° a 60°. Como ele pode falhar?"), setup: { mode: "pid", ref: 15 },
      goal: L("Choose gains or code, write how it could fail, then test it going up and going down. Say which readings support your verdict.",
        "Escolha ganhos ou código, escreva como pode falhar e teste subindo e descendo. Diga quais leituras sustentam o seu veredito."),
      hint: L("Which move have you not tried yet?", "Qual movimento você ainda não experimentou?") },
  ];
  function prepare(wanted) {
    R = null;
    resetRun();
    // nothing of the last experiment comes along: no repetition of B, no manual command, the nominal mass. B, the gains and the code stay
    repeat.input.checked = false;
    Object.assign(set, { mode: set.mode === "manual" ? closedLoop : set.mode, theta0: 0, mass: 34, command: 0 }, wanted);
    for (const [key, control] of [["ref", ref], ["command", command], ["theta0", theta0], ["mass", mass]]) control.put(set[key]);
    for (const r of radios) r.input.checked = r.input.value === set.mode;
    say(L("Ready. Write your guess, then press Start.", "Pronto. Escreva seu palpite e aperte Iniciar."));
    paint();
    run.focus({ preventScroll: true });
    transport.scrollIntoView({ block: "nearest" });
  }
  const challenges = el("details", { class: "m5b-box m5b-challenges", id: "m5b-challenges" },
    el("summary", {}, el("b", { text: L("Practice: 7 challenges", "Prática: 7 desafios") })),
    el("p", { class: "kit-hint", text: L("Write what you expect, run, then judge it yourself and cite one reading of the chart. There is no score, and nothing is saved.",
      "Escreva o que espera, rode, depois julgue você mesmo e cite uma leitura do gráfico. Não há nota, e nada é salvo.") }),
    el("p", { class: "kit-note", text: L("These experiments can give away answers of the sessions. If you are preparing the delivery, write the sessions' predictions first.",
      "Estes experimentos podem antecipar respostas das sessões. Se você está preparando a entrega, escreva antes as previsões das sessões.") }),
    ...CHALLENGES.map((c, i) => el("details", { class: "m5b-challenge", id: `m5b-ch-${i + 1}` }, el("summary", { text: `${i + 1}. ${c.title}` }),
      el("p", { text: c.goal }),
      el("div", { class: "kit-field" }, el("label", { for: `m5b-guess-${i + 1}`, text: L("Your guess (not saved)", "Seu palpite (não é salvo)") }),
        el("textarea", { id: `m5b-guess-${i + 1}`, rows: 2, maxlength: 500 })),
      el("details", { class: "m5b-hint" }, el("summary", { text: L("Hint", "Pista") }), el("p", { text: c.hint })),
      btn(`m5b-setup-${i + 1}`, L("Set it up (resets the run)", "Preparar (recomeça a corrida)"), () => prepare(c.setup)))));

  // ---- the page's skeleton ----

  const scopeRoot = el("div", { id: "m5b-scope" });
  root.replaceChildren(
    el("div", { class: "m5b-head" }, el("h2", { id: "m5b-title", text: L("3D bench", "Bancada 3D") }),
      el("span", { class: "mode-tag", text: L("Not saved or delivered: write the sessions' predictions first", "Não é salva nem entregue: escreva antes as previsões das sessões") }),
      el("a", { class: "m5b-link", href: "#sim-box", text: L("Go to the simulator", "Ir para o simulador") })),
    transport, errorBox,
    el("div", { class: "m5b-grid" },
      el("div", { class: "m5b-main" }, viewRoot, legend, readouts),
      el("div", { class: "m5b-ops" }, reader, controls),
      el("div", { class: "m5b-charts" }, scopeRoot)),
    challenges);

  // the scene and the charts: if one of them cannot be made, the rest of the bench and of the page stays
  const failed = (node, e) => { console.warn(e); node.replaceChildren(el("p", { class: "kit-note", text: L("This part of the bench could not be drawn.", "Não foi possível desenhar esta parte da bancada.") })); };
  let view = null, scope = null;
  try { view = createBenchView(viewRoot, { module: "M5", pt, onHold }); } catch (e) { failed(viewRoot, e); }
  try { scope = makeScope(scopeRoot, { pt }); } catch (e) { failed(scopeRoot, e); }

  // the arm's tip pulled in the scene; it is called from inside view.render too, so it draws nothing
  function onHold(angle) {
    if (angle === null) S.drag = null;
    else if (!R && S.status === "running") S.drag = clamp(angle, DEFAULTS.thetaMin, DEFAULTS.thetaMax);
  }

  // ---- messages ----

  let note = "";                        // what was just done, over what the state says
  function say(words) { note = words; }
  function showError(...words) {
    const said = words.filter(Boolean);
    errorBox.hidden = !said.length;
    errorBox.replaceChildren(...said.map(text => el("p", { text })));
  }
  function errorWords(e) {
    if (e?.lua !== undefined) return luaError(e.lua, { channels: "m5.channels", fs: FS, src: S.lua?.src ?? "" }).text;
    if (e?.code === "knobs") return L("The knobs of section 1 are not the ones the code declares or uses. Fix them there and reset the bench.",
      "Os knobs da seção 1 não são os que o código declara ou usa. Ajuste-os lá e recomece a bancada.");
    if (e?.code === "timeout") return S.config?.mode === "lua"
      ? L("No answer in time: a call of your code took too long (an endless loop?) or the bench's worker stopped.", "Sem resposta a tempo: uma chamada do seu código demorou demais (um laço sem fim?) ou o worker da bancada parou.")
      : L("The bench's worker did not answer in time.", "O worker da bancada não respondeu a tempo.");
    if (e?.code === "diverged") return L(`The recovery stopped: computed again, the sample at ${fmt(e.t, 2)} s is not the one in the record. The record stays as it was, but this run cannot go on. Reset to start another.`,
      `A recuperação parou: recalculada, a amostra em ${fmt(e.t, 2)} s não é igual à do registro. O registro ficou como estava, mas esta corrida não pode continuar. Recomece para iniciar outra.`);
    if (e?.code === "loading" && S.frames.length) return L("The bench's files did not load. Check the connection before you try again.", "Os arquivos da bancada não carregaram. Verifique a conexão antes de tentar de novo.");
    if (e?.code === "loading") return L("The bench's files did not load. Check the connection and reload the page.", "Os arquivos da bancada não carregaram. Verifique a conexão e recarregue a página.");
    return L("The bench stopped: ", "A bancada parou: ") + (e?.message ?? e);
  }

  const recoverWords = () => L(`The record up to ${fmt(S.frames.at(-1).t, 2)} s is kept. Recover computes those samples again with this run's settings and stops there, paused.`,
    `O registro até ${fmt(S.frames.at(-1).t, 2)} s está guardado. Recuperar recalcula essas amostras com os ajustes desta corrida e para ali, em pausa.`)
    + (S.config.mode === "lua" ? L(" If your code has an endless loop, Continue will meet it again: fix the code and reset.", " Se o seu código tem um laço sem fim, Continuar vai cair nele de novo: corrija o código e recomece.") : "");

  // ---- the run ----

  const lastIndex = () => S.frames.length - 1;
  const reviewing = () => S.frames.length > 0 && S.cursor < lastIndex();
  const repeating = () => S.repeat !== null && S.frames.length < S.repeat.length;

  async function begin(running) {
    if (S.status !== "idle") return false;
    showError(null);
    say("");
    reading.textContent = "";
    const config = { mode: set.mode, theta0: set.theta0 * RAD, mass: set.mass / 1000, delay: set.delay, estimatorN: set.estimatorN, seed: set.seed,
      ...Object.fromEntries(SWITCH_KEYS.map(k => [k, set[k]])) };
    let lua = null;
    try {
      if (config.mode === "lua") lua = getLua();
    } catch (e) { showError(e.message); paint(); return false; }
    if (config.mode !== "manual") closedLoop = config.mode;
    const gen = ++S.gen;
    Object.assign(S, { status: "starting", config, lua, rev: revision(), dead: false, lost: false, acc: 0, repeat: repeat.input.checked && B ? B.inputs.slice() : null });
    paint();
    try {
      S.engine = liveEngine();
      await S.engine.start(config, lua);
    } catch (e) {
      if (gen !== S.gen) return false;
      fail(e);
      paint();
      return false;
    }
    if (gen !== S.gen) return false;
    S.status = running && !document.hidden && !R ? "running" : "paused";
    paint();
    if (S.status === "running") wake();
    return true;
  }
  // the engine has ended by an error: with no sample, back to the start; with some, the record is left. No action waits for a next sample, and the repetition
  // of B only stays for a run that can be recovered
  function fail(e) {
    S.engine?.close();
    const some = S.frames.length > 0, lost = some && isLoss(e);
    showError(errorWords(e), lost && recoverWords());              // before S.lua goes: the words of a Lua error take its source
    say("");
    Object.assign(S, { status: some ? "paused" : "idle", dead: some, lost, engine: null, hand: null, drag: null, kick: 0 });
    if (!lost) S.repeat = null;
    if (!some) Object.assign(S, { config: null, lua: null });
  }
  // the inputs of sample k: what the controls say, or B's actions (acts) while they are being repeated; past B's last sample, the rest of the batch keeps its
  // last target and command. The controls are not touched here: they take an action only once the record has it (advance)
  function inputOf(k, acts) {
    const was = acts?.[k], aim = was ?? acts?.at(-1), kick = S.kick;
    S.kick = 0;
    return { ref: (aim ? Math.round(aim.ref / RAD) : set.ref) * RAD, command: aim ? aim.command : set.command, kp: set.kp, ki: set.ki, kd: set.kd, anti: set.anti,
      kick: was ? was.kick : kick, hold: was ? was.hold : S.drag ?? S.hand };
  }
  async function advance(n) {
    if (S.busy || S.dead || !S.engine) return;
    n = Math.min(n, BATCH, LIMIT - S.frames.length);
    if (n < 1) return;
    const gen = S.gen, engine = S.engine, from = S.frames.length;
    const acts = S.repeat && from < S.repeat.length ? S.repeat : null;   // as the batch leaves: one that starts after B's end takes the controls
    const inputs = Array.from({ length: n }, (_, i) => inputOf(from + i, acts));
    S.busy = true;
    if (S.status === "paused") paint();      // no other step until this one is in the record
    const record = frames => {
      const following = S.cursor === lastIndex();
      for (const f of frames) S.frames.push(spun(f, S.frames.at(-1)));     // the worker's frames stay as they came
      S.inputs.push(...inputs.slice(0, frames.length));
      if (following) S.cursor = lastIndex();
      // the controls take the last repeated action that the record has, unless the repetition was ended while the batch was away (B discarded)
      if (acts && S.repeat && frames.length) {
        const done = inputs[frames.length - 1];
        ref.put(set.ref = Math.round(done.ref / RAD));
        command.put(set.command = done.command);
      }
    };
    try {
      const frames = await engine.advance(inputs);
      if (gen !== S.gen) return;
      record(frames);
      if (S.frames.length >= LIMIT) {
        engine.close();
        Object.assign(S, { status: "paused", dead: true, engine: null });
        say(L("The record is full (120 s). Review it, keep it as B, or reset.", "O registro está cheio (120 s). Reveja, guarde como B ou recomece."));
      }
    } catch (e) {
      if (gen !== S.gen) return;
      record(e.frames ?? []);
      fail(e);
    } finally {
      if (gen === S.gen) { S.busy = false; paint(); }
    }
  }
  // Another engine brought to the last sample of the record, by the same config, code and inputs, only when the student asks. The samples whose answer never
  // came are not among them. The record is compared, never written; a reset cancels (S.gen)
  async function recover() {
    if (!S.lost || S.status === "recovering") return;
    const gen = ++S.gen, total = S.inputs.length;
    Object.assign(S, { status: "recovering", cursor: lastIndex(), redone: 0 });
    say("");
    paint();
    try {
      const engine = S.engine = liveEngine();
      await engine.start(S.config, S.lua);
      if (gen !== S.gen) return;
      while (S.redone < total) {
        const from = S.redone, inputs = S.inputs.slice(from, from + BATCH), frames = await engine.advance(inputs);
        if (gen !== S.gen) return;
        const off = inputs.findIndex((_, i) => !frames[i] || !sameFrame(frames[i], S.frames[from + i]));
        if (off >= 0) throw Object.assign(new Error("the recovered run is not the record's"), { code: "diverged", t: S.frames[from + off].t });
        S.redone += inputs.length;
        if (tenths(S.redone, total) !== tenths(from, total)) paint();
      }
      Object.assign(S, { status: "paused", dead: false, lost: false, acc: 0, hand: null, drag: null, kick: 0 });
      showError(null);
      if (!R) say(L(`Recovered: the ${total} samples came out the same. Paused at the last one.`, `Recuperada: as ${total} amostras saíram iguais. Pausada na última.`)
        + (S.inputs.at(-1).hold !== null && !repeating() ? L(" The arm is let go on the next sample.", " O braço é solto na próxima amostra.") : ""));
    } catch (e) {
      if (gen !== S.gen) return;
      fail(e);
    }
    const focused = document.activeElement === recoverKey;
    paint();
    if (focused && recoverKey.hidden) (S.dead ? reset : run).focus();
  }
  function pause() {
    if (S.status === "running" || S.status === "replaying") { S.status = "paused"; S.drag = null; }
  }
  function stopReplay() { if (S.status === "replaying") S.status = "paused"; }
  function runPressed() {
    say("");
    if (R) {
      if (!R.playing && R.cursor >= R.frames.length - 1) R.cursor = 0;
      R.playing = !R.playing;
      R.acc = 0;
    } else if (S.status === "running" || S.status === "replaying") pause();
    else if (S.status === "idle") { begin(true); return; }
    else if (S.status === "paused" && !S.dead) { S.cursor = lastIndex(); S.status = "running"; S.acc = 0; }
    else return;
    paint();
    wake();
  }
  // one sample back or forward: on the record while there is one ahead, else one new sample
  async function move(way) {
    say("");
    if (R) { R.playing = false; R.cursor = clamp(R.cursor + way, 0, R.frames.length - 1); paint(); return; }
    if (S.status === "starting" || S.status === "recovering") return;
    pause();
    if (way < 0) S.cursor = Math.max(0, S.cursor - 1);
    else if (reviewing()) S.cursor++;
    else {
      if (S.busy) return;
      if (S.status === "idle" && !await begin(false)) return;
      await advance(1);
      return;
    }
    paint();
  }
  function startReplay() {
    pause();
    if (S.cursor >= lastIndex()) S.cursor = 0;
    S.status = "replaying";
    S.acc = 0;
    say("");
    paint();
    wake();
  }
  function resetRun() {
    S.gen++;
    S.engine?.close();
    Object.assign(S, { status: "idle", frames: [], inputs: [], cursor: -1, engine: null, busy: false, dead: false, lost: false, redone: 0, config: null, lua: null,
      hand: null, drag: null, kick: 0, repeat: null });
    showError(null);
    say("");
    reading.textContent = "";
    paint();
  }
  function keepRun() {
    if (!S.frames.length || repeating()) return;      // a B replaced halfway would not be the one whose actions are being repeated
    B = { frames: S.frames.slice(), inputs: S.inputs.slice(), mode: S.config.mode, mass: S.config.mass };
    say(L("Run kept as B. Reset, change something and start again to compare.", "Corrida guardada como B. Recomece, mude algo e inicie de novo para comparar."));
    paint();
  }
  function push(way) {
    S.kick = clamp(S.kick + way * set.push * RAD, -2, 2);
    const now = S.status === "running";
    say(S.hand !== null ? (now ? L("The arm is held: the push does not move it.", "O braço está seguro: o empurrão não o move.")
      : L("The arm is held: the push only acts if you release it before the next sample.", "O braço está seguro: o empurrão só age se você soltar antes da próxima amostra."))
      : now ? "" : L("The push acts on the next sample.", "O empurrão age na próxima amostra."));
    paint();
  }
  function toggleHold() {
    if (S.hand !== null) S.hand = null;
    else {
      const at = S.frames.length ? S.frames[lastIndex()].theta : set.theta0 * RAD;
      S.hand = clamp(at, DEFAULTS.thetaMin, DEFAULTS.thetaMax);
      holdAngle.put(Math.round(S.hand / RAD));
    }
    say(S.status === "running" ? "" : L("It takes effect on the next sample.", "Vale a partir da próxima amostra."));
    paint();
  }

  // ---- the clock: it runs only while something moves ----

  const moving = () => R?.playing || S.status === "running" || S.status === "replaying";
  function wake() {
    if (raf || !moving()) return;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }
  function tick(now) {
    raf = 0;
    const passed = Math.min(0.25, Math.max(0, (now - last) / 1000)) * FS;
    last = now;
    if (R?.playing || (!R && S.status === "replaying")) {
      const at = R ?? S, end = at.frames.length - 1;
      at.acc += passed * speed;
      const n = Math.floor(at.acc);
      if (n) {
        at.acc -= n;
        at.cursor = Math.min(end, at.cursor + n);
        if (at.cursor >= end) { if (R) R.playing = false; else S.status = "paused"; }
        paint();
      }
    } else if (S.status === "running") {
      S.acc = Math.min(BATCH, S.acc + passed);
      const n = Math.floor(S.acc);
      if (n && !S.busy) { S.acc -= n; advance(n); }
    }
    if (moving()) raf = requestAnimationFrame(tick);
  }

  // ---- what is on screen ----

  // the bench before the first sample: at rest at the initial angle, with the rotor at the speed that holds it there
  function restFrame() {
    const theta = set.theta0 * RAD;
    const { rotor, u } = equilibrium(theta, { params: { mMotor: set.mass / 1000 }, switches: Object.fromEntries(SWITCH_KEYS.map(k => [k, set[k]])) });
    return { t: 0, theta, omega: 0, rotor, spin: 0, ref: set.ref * RAD, a0: theta, a1: 0, u, ua: u, stop: false, saturated: false, held: false };
  }
  const describe = () => `${MODES[B.mode]}, ${fmt(B.mass * 1000, 0)} g, ${fmt(B.frames.length / FS, 2)} s`;

  function paint() {
    const at = R ?? S, frames = at.frames, cursor = at.cursor, sample = frames[cursor] ?? null, idle = !R && S.status === "idle";
    const other = R ? R.ghost : B?.frames ?? null;
    const atEnd = cursor === frames.length - 1, live = !R && S.status === "running";
    try {
      view?.render(sample ?? restFrame(), { ghost: other?.[cursor] ?? null, forces: forces.input.checked,
        interactive: live && atEnd && !repeating(), mass: R ? DEFAULTS.mMotor : S.config?.mass ?? set.mass / 1000,
        ghostMass: R ? DEFAULTS.mMotor : B?.mass ?? DEFAULTS.mMotor });
    } catch (e) { console.warn(e); }
    // Only the live PI-D has a gain record. Its inputs are committed alongside
    // the samples, so pending slider edits never change an earlier reading.
    const gainsA = !R && S.config?.mode === "pid" ? S.inputs : null;
    const gainsB = !R && B?.mode === "pid" ? B.inputs : null;
    try { scope?.draw(frames, cursor, other, gainsA, gainsB); } catch (e) { console.warn(e); }

    write(numbers.t, fmt(sample ? sample.t : 0, 2) + " s");
    write(numbers.theta, deg(sample ? sample.theta : set.theta0 * RAD));
    write(numbers.ref, deg(sample ? sample.ref : set.ref * RAD));
    write(numbers.u, sample ? fmt(sample.ua, 3) : "—");
    const events = !sample ? [] : [sample.held && L("held", "segurado"), !R && !sample.held && S.inputs[cursor]?.kick && L("pushed", "empurrado"),
      sample.stop && L("at a stop", "no batente"), sample.saturated && L("u limited", "u limitado")].filter(Boolean);
    // a run of the lesson does not record these: what is missing is not "free"
    const known = sample && [sample.held, sample.stop, sample.saturated].every(v => typeof v === "boolean");
    const arm = events.join(" · ") || (known ? L("free", "livre") : sample || R ? L("unavailable", "indisponível") : L("at rest", "em repouso"));
    write(numbers.arm, arm.charAt(0).toUpperCase() + arm.slice(1));
    numbers.arm.classList.toggle("m5b-alert", Boolean(sample?.stop));

    write(legendA, R ? L("A: simulator run", "A: corrida do simulador") : L("A: this run", "A: esta corrida"));
    write(legendB, R ? L("B: recorded run", "B: corrida registrada") : B ? `B: ${describe()}` : "");
    legendA.hidden = legendB.hidden = other === null;

    // the transport
    const playing = R ? R.playing : S.status === "running" || S.status === "replaying";
    write(run, playing ? L("Pause", "Pausar") : R ? L("Play", "Tocar") : idle ? L("Start", "Iniciar") : S.status === "starting" ? L("Starting…", "Iniciando…") : L("Continue", "Continuar"));
    press(run, R ? frames.length > 1 : playing || idle || (S.status === "paused" && !S.dead));
    const recovering = !R && S.status === "recovering";
    recoverKey.hidden = R !== null || !S.lost;
    press(recoverKey, !recovering);
    press(back, cursor > 0 && !recovering);
    press(step, R ? cursor < frames.length - 1 : idle || (S.status === "paused" && (reviewing() || (!S.dead && !S.busy))));
    replay.hidden = reset.hidden = keep.hidden = R !== null;
    press(replay, frames.length > 1 && (S.status === "paused"));
    toLive.hidden = R !== null || !reviewing() || S.status === "running";
    press(reset, !idle || !errorBox.hidden);
    press(keep, S.frames.length > 0 && !repeating());
    drop.hidden = R !== null || B === null;
    scrub.max = Math.max(0, frames.length - 1);
    scrub.value = Math.max(0, cursor);
    scrub.disabled = frames.length < 2 || recovering;
    const now = fmt(sample ? sample.t : 0, 2), end = fmt(frames.length ? frames.at(-1).t : 0, 2);
    write(clock, `${now} / ${end} s`);
    // the values only when the record is still: not one announcement per frame
    const ghost = other?.[cursor];
    scrub.setAttribute("aria-valuetext", !sample || moving() ? `${now} s` : `${now} s, ${sampleWords(sample)}${ghost ? `, B θ ${deg(ghost.theta)}` : ""}`);
    speeds.disabled = !R && S.status === "running";

    write(status, note || (R ? (R.playing ? L("Playing the recorded samples.", "Tocando as amostras gravadas.") : L("Simulator run: play it or move through it.", "Corrida do simulador: toque ou percorra."))
      : idle ? L("Stopped at the start. Press Start.", "Parado no início. Aperte Iniciar.")
      : S.status === "starting" ? L("Loading the bench…", "Carregando a bancada…")
      : S.status === "running" ? L("Running at 50 samples per second.", "Rodando a 50 amostras por segundo.")
      : S.status === "replaying" ? L("Replaying the record: nothing is computed again.", "Revendo o registro: nada é recalculado.")
      : recovering ? L(`Recovering the run: ${10 * tenths(S.redone, S.inputs.length)}%. Reset cancels it and clears the record.`, `Recuperando a corrida: ${10 * tenths(S.redone, S.inputs.length)}%. Recomeçar cancela e apaga o registro.`)
      : S.lost ? L("The run stopped. Recover it, review the record or reset.", "A corrida parou. Recupere, reveja o registro ou recomece.")
      : S.dead ? L("This run has ended. Review the record or reset.", "Esta corrida terminou. Reveja o registro ou recomece.")
      : reviewing() ? L("Reviewing the record. Continue goes back to the last sample.", "Revendo o registro. Continuar volta à última amostra.")
      : L("Paused. Step one sample, continue or go back.", "Pausado. Avance uma amostra, continue ou volte.")));

    // the operation column
    reader.hidden = R === null;
    controls.hidden = R !== null;
    for (const r of radios) r.input.disabled = !idle;
    write(modeHint, (set.mode === "pid" ? L("PI-D: P and I act on the error, D on the velocity estimated from the encoder.", "PI-D: P e I agem no erro, D na velocidade estimada pelo encoder.")
      : set.mode === "manual" ? L("You set the command. The target is only drawn.", "Você define o comando. O alvo é só desenhado.")
      : L("The function control(ref) of section 1 sets the command.", "A função control(ref) da seção 1 define o comando."))
      + (idle ? "" : L(" Reset to choose another.", " Recomece para escolher outro.")));
    command.box.hidden = commandRead.hidden = set.mode !== "manual";
    gains.hidden = set.mode !== "pid";
    luaBox.hidden = set.mode !== "lua";
    write(gainsNow, `Kp ${fmt(set.kp, 2)} · Ki ${fmt(set.ki, 2)} · Kd ${fmt(set.kd, 3)} · anti-windup ${set.anti ? L("on", "ligado") : L("off", "desligado")}`);
    write(luaKnobs, !S.lua ? "" : S.lua.expected.length ? L("Knobs of this run: ", "Knobs desta corrida: ") + S.lua.expected.map(k => `${k.name} = ${num(k.value)}`).join(", ")
      : L("This code has no knobs.", "Este código não tem knobs."));
    luaKnobs.hidden = !S.lua;
    luaStale.hidden = !S.lua || revision() === S.rev;
    ref.input.disabled = command.input.disabled = repeating();
    for (const b of quick.children) press(b, !repeating());

    const reachable = (S.status === "running" || S.status === "paused") && !S.dead && !reviewing() && !repeating();
    press(pushLeft, reachable);
    press(pushRight, reachable);
    press(holdButton, reachable);
    write(holdButton, S.hand === null ? L("Hold the arm", "Segurar o braço") : L("Release the arm", "Soltar o braço"));
    holdButton.setAttribute("aria-pressed", String(S.hand !== null));
    holdAngle.box.hidden = S.hand === null;
    write(disturbHint, idle ? L("Start the run to disturb the arm.", "Inicie a corrida para perturbar o braço.")
      : repeating() ? L("B's actions are being repeated.", "As ações de B estão sendo repetidas.")
      : L("While it runs, you can also drag the tip of the arm in the scene.", "Com a corrida em andamento, também dá para arrastar a ponta do braço na cena."));
    repeat.box.hidden = repeatHint.hidden = B === null;
    repeat.input.disabled = !idle;

    for (const node of [theta0.input, mass.input, velocityN.input, delay, seed, ...switches.map(s => s.input)]) node.disabled = !idle;
    setupLock.hidden = idle;
    write(setupNow, `θ₀ ${set.theta0}° · ${set.mass} g`);
  }

  // ---- what stops it ----

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden || !moving()) return;
    pause();
    if (R) R.playing = false;
    say(L("Paused: the tab was hidden.", "Pausado: a aba ficou oculta."));
    paint();
  });
  // an edit of the lesson: say that a run with its code still has the earlier copy
  document.addEventListener("input", e => { if (S.lua && !root.contains(e.target)) setTimeout(paint); });
  paint();

  // a run of the lesson's simulator, read only; the exploration waits as it is. The page brings the bench into sight and gives it the focus (m5.js)
  // a diverged run leaves values that are not finite from some sample on: the record shown ends before the first of them
  const framesOf = series => {
    const out = [];
    for (let k = 0; k < series.t.length; k++) {
      const f = spun(Object.fromEntries(["t", "ref", "a0", "a1", "theta", "omega", "rotor", "u", "ua"].map(name => [name, series[name][k]])), out.at(-1));
      if (![f.t, f.theta, f.omega, f.rotor, f.spin].every(Number.isFinite)) break;
      out.push(f);
    }
    return out;
  };
  return {
    showRun(series, ghost = null) {
      pause();
      const frames = framesOf(series);
      R = { frames, ghost: ghost ? framesOf(ghost) : null, cursor: frames.length ? 0 : -1, playing: false, acc: 0 };
      write(readerText, L(`${frames.length} samples, ${fmt(frames.length / FS, 2)} s. Looking at it here changes nothing in your lesson; your exploration is kept.`,
        `${frames.length} amostras, ${fmt(frames.length / FS, 2)} s. Ver a corrida aqui não muda nada na aula; sua exploração fica guardada.`));
      say("");
      paint();
    },
  };
}
