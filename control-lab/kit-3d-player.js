// The player of a recorded run on the control lab's bench (M3, M6, M7, M8, M9): the bench view (kit-3d-view.js) inside a <details>, with play, step,
// scrub and speed. It only reads the record: no plant, no worker and no storage here, and it never starts by itself.
//   mountPlayer(root, { pt, module }) -> { setRun(series, ghost = null), destroy() }
//     root: an empty div, the caller's; module: "M3", "M6", "M7", "M8" or "M9"; series, ghost: the arrays of sim.unpack, in SI units, with t in s,
//     ascending (M9: { t, theta, omega }). setRun(null) clears and hides. Another ghost over the same run keeps the instant.
// The sample shown is the last one at or before the instant: nothing is interpolated or extrapolated, neither here nor in the comparison.
// A record is replayed up to the first sample with an instant that is not finite or does not advance, or a position that is not finite, and the player says
// so. M8 also gets here, once per setRun, the drawn phase of the propellers (spin1, spin2), so that a sample looks the same however it was reached.
// The view is made when the <details> is first open, and released if root leaves the document. Styles: kit-3d-player.css and kit-3d.css.
import { createBenchView } from "./kit-3d-view.js";
import { DEFAULTS as DRONE } from "./m8-plant.js";

const DEG = 180 / Math.PI;
const SPEEDS = [0.05, 0.1, 0.25, 0.5, 1, 2];
const SPIN = 23;                      // rad/s of drawn turning at full thrust, as M5's
// the main readings of each module: the series, its name, the factor from SI, the unit and the decimals
const SHAFT = [["theta", "theta", 1, "rad", 3], ["omega", "omega", 1, "rad/s", 2]];
const READINGS = {
  M3: SHAFT, M9: SHAFT,
  M6: [["x", "ball", 1000, "mm", 1], ["alpha", "beam", DEG, "°", 2]],
  M7: [["x", "axle", 1000, "mm", 1], ["th", "tilt", DEG, "°", 2]],
  M8: [["theta", "angle", DEG, "°", 2], ["x", "axle", 1000, "mm", 1], ["z", "height", 1000, "mm", 1]],
};
// without these there is nothing to draw (a diverged run): the bench is left empty (M8 in the plane: x and z too)
const NEEDED = { M3: ["theta"], M9: ["theta"], M6: ["x", "alpha"], M7: ["x", "th"], M8: ["theta"] };
const TEXT = {
  title: { en: "Replay of the simulated run on the bench", pt: "Reprodução da corrida simulada na bancada" },
  play: { en: "Play", pt: "Reproduzir" },
  pause: { en: "Pause", pt: "Pausar" },
  back: { en: "Previous sample", pt: "Amostra anterior" },
  next: { en: "Next sample", pt: "Próxima amostra" },
  speed: { en: "Speed", pt: "Velocidade" },
  scrub: { en: "Instant of the run", pt: "Instante da corrida" },
  sample: { en: "sample", pt: "amostra" },
  of: { en: "of", pt: "de" },
  theta: { en: "Shaft angle θ", pt: "Ângulo do eixo θ" },
  omega: { en: "Shaft speed ω", pt: "Velocidade do eixo ω" },
  ball: { en: "Ball position x", pt: "Posição da bola x" },
  beam: { en: "Beam angle α", pt: "Ângulo da viga α" },
  axle: { en: "Position x", pt: "Posição x" },
  tilt: { en: "Tilt θ", pt: "Inclinação θ" },
  angle: { en: "Angle θ", pt: "Ângulo θ" },
  height: { en: "Height z", pt: "Altura z" },
  compared: { en: "comparison", pt: "comparação" },
  ghost: { en: "Translucent: the comparison run, at the same instant.", pt: "Translúcida: a corrida de comparação, no mesmo instante." },
  ghostOut: { en: "The comparison run has no sample at this instant: it is not drawn.", pt: "A corrida de comparação não tem amostra neste instante: ela não é desenhada." },
  ghostStage: { en: "The comparison run is not drawn: one run is on the seesaw and the other in the plane.", pt: "A corrida de comparação não é desenhada: uma é na gangorra e a outra, no plano." },
  lost: { en: "No finite value at this instant: the bench is not drawn.", pt: "Sem valor finito neste instante: a bancada não é desenhada." },
  cut: { en: "Record shortened. Samples replayed: {n} of {total}. The cut is at the first sample with an instant that is invalid or does not advance, or a position that is not finite.", pt: "Registro encurtado. Amostras reproduzidas: {n} de {total}. O corte é na primeira amostra com instante inválido ou que não avança, ou com posição não finita." },
  ghostCut: { en: "Comparison record shortened. Samples replayed: {n} of {total}.", pt: "Registro da comparação encurtado. Amostras reproduzidas: {n} de {total}." },
  limits: {
    en: "This replays the recorded simulation; it is not a new run nor a measurement of hardware. The screen skips samples, so fast motion may look still or reversed: use slow motion or one sample at a time. The drawing is schematic, and turning the camera changes only the view.",
    pt: "Isto reproduz a simulação gravada; não é uma nova corrida nem uma medida em hardware. A tela pula amostras, e um movimento rápido pode parecer parado ou invertido: use a câmera lenta ou uma amostra por vez. O desenho é esquemático, e girar a câmera muda só a vista.",
  },
  M3: { en: "The mark on the shaft shows the angle θ, seen from the front. Read the speed from ω, not from the picture.", pt: "A marca no eixo mostra o ângulo θ, visto de frente. Leia a velocidade em ω, não na figura." },
  M6: { en: "x is the ball's position on the beam, from its middle; a positive α lowers the right end. The base's tilt is not drawn.", pt: "x é a posição da bola na viga, a partir do meio; α positivo abaixa a ponta direita. A inclinação da base não é desenhada." },
  M7: { en: "The view follows the axle: the floor is a moving reference. A positive x goes to the right, and a positive θ leans to the right.", pt: "A vista acompanha o eixo das rodas: o chão é uma referência móvel. x positivo vai para a direita, e θ positivo inclina para a direita." },
  M8plane: { en: "Vertical plane. A positive θ lowers the right end; rotor 1 is on the left and rotor 2 on the right.", pt: "Plano vertical. θ positivo abaixa a ponta direita; o rotor 1 fica à esquerda e o rotor 2, à direita." },
  M8seesaw: { en: "Seesaw held at its pivot. A positive θ lowers the right end; rotor 1 is on the left and rotor 2 on the right.", pt: "Gangorra presa no pivô. θ positivo abaixa a ponta direita; o rotor 1 fica à esquerda e o rotor 2, à direita." },
};
TEXT.M9 = TEXT.M3;

// the last sample at or before the instant (t ascending); the first one before the record
function sampleAt(t, instant) {
  let low = 0, high = t.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (t[middle] <= instant + 1e-9) low = middle;
    else high = middle - 1;
  }
  return low;
}
const frameAt = (series, i) => Object.fromEntries(Object.entries(series).filter(([, v]) => v?.length === series.t.length).map(([name, v]) => [name, v[i]]));
const has = (series, name) => Array.prototype.some.call(series[name] ?? [], Number.isFinite);

// The drawn turning of one rotor, by the trapezoid rule over the record's instants: its speed is taken as SPIN·sign·√(|thrust|/Fmax), an
// illustration (no RPM in the model). A thrust that is not finite counts as none.
function phase(t, thrust = []) {
  const speed = i => (Number.isFinite(thrust[i]) ? SPIN * Math.sign(thrust[i]) * Math.sqrt(Math.abs(thrust[i]) / DRONE.Fmax) : 0);
  const angle = new Float64Array(t.length);
  for (let i = 1; i < t.length; i++) angle[i] = angle[i - 1] + (speed(i - 1) + speed(i)) / 2 * (t[i] - t[i - 1]);
  return angle;
}

// The record as it is replayed, in new arrays (the caller's are not touched): { series, kept, total, plane, needed }. With nothing to keep,
// the first sample stays, so that there is a record to say it about.
function usable(source, module) {
  const total = source.t.length, plane = module === "M8" && has(source, "x") && has(source, "z");
  const needed = plane ? [...NEEDED[module], "x", "z"] : NEEDED[module];
  let kept = 0;
  while (kept < total && Number.isFinite(source.t[kept]) && (kept === 0 || source.t[kept] > source.t[kept - 1])
    && needed.every(name => Number.isFinite(source[name]?.[kept]))) kept++;
  const series = Object.fromEntries(Object.entries(source).filter(([, v]) => v?.length === total).map(([name, v]) => [name, v.slice(0, Math.max(1, kept))]));
  if (module === "M8") Object.assign(series, { spin1: phase(series.t, series.thrust1), spin2: phase(series.t, series.thrust2) });
  return { series, kept, total, plane, needed };
}

let players = 0;

export function mountPlayer(root, { pt, module } = {}) {
  const say = key => TEXT[key][pt ? "pt" : "en"];
  const locale = pt ? "pt-BR" : "en";
  const fixed = (value, digits) => (Number.isFinite(value) ? value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—");
  const element = (tag, className, attributes = {}, ...children) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    node.append(...children);
    return node;
  };
  const listening = new AbortController(), signal = listening.signal;
  const listen = (target, type, handler) => target.addEventListener(type, handler, { signal });
  const id = `b3p-speed-${++players}`;

  const bench = element("div", "");
  const playButton = element("button", "b3p-play", { type: "button" }, say("play"));
  const backButton = element("button", "", { type: "button", "aria-label": say("back"), title: say("back") }, "|◀");
  const nextButton = element("button", "", { type: "button", "aria-label": say("next"), title: say("next") }, "▶|");
  const speed = element("select", "", { id }, ...SPEEDS.map(v => element("option", "", { value: String(v) }, v.toLocaleString(locale) + "×")));
  speed.value = "1";
  const scrub = element("input", "b3p-scrub", { type: "range", min: "0", step: "1", "aria-label": say("scrub") });
  const clock = element("p", "b3p-clock");
  const readings = element("dl", "b3p-readings");
  const compared = element("p", "b3p-note");
  const shortened = element("p", "b3p-note");
  const lost = element("p", "b3p-note", {}, say("lost"));
  const view3d = element("p", "b3p-limit");
  const details = element("details", "b3p", {},
    element("summary", "", {}, say("title")),
    element("div", "b3p-body", {},
      bench,
      element("div", "b3p-controls", {}, playButton, backButton, nextButton, element("span", "b3p-speed", {}, element("label", "", { for: id }, say("speed")), speed)),
      scrub, clock, readings, shortened, compared, lost,
      element("p", "b3p-limit", {}, say("limits")), view3d));
  details.hidden = true;
  root.append(details);

  let view = null, run = null, ghost = null, record = null, twin = null, shown = [], cells = [];     // record, twin: what usable() says of run and ghost
  let instant = 0, index = -1, pending = 0, anchor = null, playing = null, dead = false;     // playing: the AbortController of what is watched while it plays

  const end = () => run.t[run.t.length - 1];

  // ---- what is on the screen at the instant ----
  function show() {
    if (!run || !details.open || dead) return;
    if (!view) view = createBenchView(bench, { module, pt });
    index = sampleAt(run.t, instant);
    const frame = frameAt(run, index), drawn = record.needed.every(name => Number.isFinite(frame[name]));
    let other = null, message = "";
    if (ghost) {
      if (record.plane !== twin.plane) message = say("ghostStage");
      else if (run.t[index] < ghost.t[0] - 1e-9 || run.t[index] > ghost.t[ghost.t.length - 1] + 1e-9) message = say("ghostOut");
      else { other = frameAt(ghost, sampleAt(ghost.t, run.t[index])); message = say("ghost"); }
    }
    view.render(drawn ? frame : null, other ? { ghost: other } : {});
    lost.hidden = drawn;
    compared.hidden = !message;
    if (compared.textContent !== message) compared.textContent = message;
    shown.forEach(([name, , factor, unit, digits], k) => {
      const value = v => (Number.isFinite(v) ? `${fixed(v * factor, digits)}${unit === "°" ? "" : " "}${unit}` : "—");
      cells[k].textContent = value(frame[name]) + (other ? ` (${say("compared")}: ${value(other[name])})` : "");
    });
    const time = `t = ${fixed(run.t[index], 3)} s`;
    clock.textContent = `${time} ${say("of")} ${fixed(end(), 3)} s · ${say("sample")} ${(index + 1).toLocaleString(locale)} ${say("of")} ${run.t.length.toLocaleString(locale)}`;
    scrub.value = String(index);
    scrub.setAttribute("aria-valuetext", time);
    backButton.setAttribute("aria-disabled", String(index === 0));
    nextButton.setAttribute("aria-disabled", String(index === run.t.length - 1));
  }

  // ---- the clock: the run's own time, against the screen's, only while it plays ----
  function tick(now) {
    pending = 0;
    if (!playing) return;
    if (!root.isConnected) { release(); return; }
    anchor ??= { now, instant };
    instant = Math.min(end(), anchor.instant + Math.max(0, now - anchor.now) / 1000 * Number(speed.value));
    if (instant >= end()) pause();
    if (sampleAt(run.t, instant) !== index) show();
    if (playing) pending = requestAnimationFrame(tick);
  }
  function play() {
    if (playing || !run || run.t.length < 2 || !details.open || document.hidden) return;
    if (sampleAt(run.t, instant) === run.t.length - 1) instant = run.t[0];
    playing = new AbortController();
    document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); }, { signal: playing.signal });
    anchor = null;
    playButton.textContent = say("pause");
    readings.setAttribute("aria-live", "off");
    show();
    pending = requestAnimationFrame(tick);
  }
  function pause() {
    cancelAnimationFrame(pending);
    pending = 0;
    playing?.abort();
    playing = null;
    playButton.textContent = say("play");
    readings.setAttribute("aria-live", "polite");
  }
  function go(to) {
    if (!run) return;
    pause();
    instant = run.t[Math.max(0, Math.min(run.t.length - 1, to))];
    show();
  }
  function release() {
    pause();
    view?.destroy();
    view = null;
  }

  listen(playButton, "click", () => (playing ? pause() : play()));
  listen(backButton, "click", () => go(index - 1));
  listen(nextButton, "click", () => go(index + 1));
  listen(scrub, "input", () => go(Number(scrub.value)));
  listen(speed, "change", () => { anchor = null; });
  listen(details, "toggle", () => (details.open ? show() : pause()));
  // root changes size when it leaves the document and when it comes back: no watcher of the whole page is left behind
  const sizes = new ResizeObserver(() => {
    if (!root.isConnected) release();
    else if (!view) show();
  });
  sizes.observe(root);
  pause();

  return {
    setRun(series, other = null) {
      if (dead) return;
      const given = series?.t?.length ? usable(series, module) : null, next = given?.series ?? null;
      const same = next !== null && run !== null && ["t", ...READINGS[module].map(r => r[0])].every(name =>
        next[name]?.length === run[name]?.length && Array.prototype.every.call(next[name] ?? [], (v, i) => Object.is(v, run[name][i])));
      if (!same) pause();
      run = next;
      record = given;
      twin = next && other?.t?.length ? usable(other, module) : null;
      ghost = twin?.kept ? twin.series : null;
      details.hidden = !run;
      // the view goes too: hidden, root has no size, and its leaving the document would not be seen
      if (!run) { release(); return; }
      if (!same) instant = run.t[0];
      scrub.max = String(run.t.length - 1);
      playButton.setAttribute("aria-disabled", String(run.t.length < 2));
      const notes = [["cut", record], ["ghostCut", twin]].filter(([, r]) => r && r.kept < r.total)
        .map(([key, r]) => say(key).replace("{n}", r.kept.toLocaleString(locale)).replace("{total}", r.total.toLocaleString(locale)));
      shortened.textContent = notes.join(" ");
      shortened.hidden = !notes.length;
      // a reading without a single number in the run is one the module does not have there (the seesaw's x and z)
      shown = READINGS[module].filter(([name], k) => k === 0 || has(run, name));
      readings.replaceChildren(...shown.map(([, label]) => element("div", "", {}, element("dt", "", {}, say(label)), element("dd", ""))));
      cells = [...readings.querySelectorAll("dd")];
      view3d.textContent = say(module === "M8" ? (record.plane ? "M8plane" : "M8seesaw") : module);
      index = -1;
      show();
    },
    destroy() {
      if (dead) return;
      release();
      dead = true;
      listening.abort();
      sizes.disconnect();
      details.remove();
    },
  };
}
