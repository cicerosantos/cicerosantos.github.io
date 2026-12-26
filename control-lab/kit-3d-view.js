// The bench view of the control lab's modules: a stage with a 3D scene (Three.js, fetched only when the stage is seen) over a 2D drawing of the same
// bench, and the camera's buttons. It draws what it is given and nothing else: no clock and no plant here.
//   createBenchView(root, { module, pt, onHold }) -> { render(frame, options), destroy() }
//     root: an empty div; module: "M3", "M5"...; pt: Portuguese; onHold(angle | null): M5's arm held at angle (rad) by its tip, null when let go.
//     frame: the sample to show, in SI units, with the module's names; options: { ghost, forces, interactive, mass, ghostMass }, all optional. The tip can be
//     pulled only with options.interactive; the view does not clamp the angle to the stops, which are the plant's. Choosing 2D lasts while the view
//     does: nothing is stored.
// The model is kit-3d-models.js (buildModel) and the 2D drawing kit-3d-flat.js (drawFlat), both in the same coordinates: x to the right, y up,
// z to the viewer, the bench centred at the origin. The 2D drawing is the front view; it stays when there is no WebGL 2, when the context is
// lost and when the reader asks for it. In 3D the camera goes all the way round the bench and tilts between two limits; the stage says which
// side is seen. Styles: kit-3d.css (the page links it).
import { buildModel } from "./kit-3d-models.js";
import { drawFlat } from "./kit-3d-flat.js";

const THREE_URL = "/assets/vendor/three-0.180.0/three.module.min.js";
const DEG = Math.PI / 180;
const FRAME = { width: 2.8, height: 2.25 };                   // the least the camera shows, in the model's units
const ANGLED = { yaw: 16 * DEG, pitch: 9 * DEG }, FRONT = { yaw: 0, pitch: 0 };
const PITCH = [-10 * DEG, 40 * DEG], ZOOM = [0.8, 2.4], TURN = 10 * DEG, TILT = 5 * DEG, ZOOM_STEP = 1.2;
const EDGE_ON = 0.34;                                         // |cos yaw| under this (20° around a side view): M5's plane is too edge on to be pointed at
const ARM = { x: -0.48, y: 0.58, length: 1.25 };              // M5's pivot and arm in the model
const REACH = [-0.75 * Math.PI, Math.PI];                     // the angles the tip can be taken to
const LIFT = { M5: 0.06 };                                    // how far a model goes up the picture, so that its base clears the edge
const COLORS = {                                              // the names the drawings get, their CSS variables and a value if one is missing
  text: ["--text", "#1d2330"], muted: ["--muted", "#5d6779"], accent: ["--accent", "#2563eb"], vout: ["--vout", "#2563eb"], vref: ["--vref", "#64748b"],
  il: ["--il", "#0f766e"], lg: ["--lg", "#15803d"], margin: ["--margin", "#c2410c"], bad: ["--bad", "#dc2626"], grid: ["--grid", "#e6e9ee"], bg: ["--bg", "#f6f7f9"],
};
const TEXT = {
  stage: { en: "Bench view", pt: "Vista da bancada" },
  hint: { en: "Drag sideways to turn, all the way round. With the view focused: arrows turn and tilt it, + and − zoom, Home shows the front.",
    pt: "Arraste para os lados para girar, a volta toda. Com a vista em foco: as setas giram e inclinam, + e − aproximam e afastam, Home mostra a frente." },
  hint2d: { en: "2D front view, with no rotation. With the view focused: + and − zoom, Home restores the size.", pt: "Vista frontal em 2D, sem rotação. Com a vista em foco: + e − aproximam e afastam, Home volta ao tamanho inicial." },
  hintTip: { en: "With the tip of the arm focused (Tab reaches it while the run goes): arrows move it 5° (with Shift, 1°); Enter, space or Esc lets go. In a side view, drag the tip up or down.",
    pt: "Durante a corrida, use Tab para focar a ponta do braço. As setas movem 5° ou 1° com Shift. Enter, espaço ou Esc soltam o braço. Na vista de lado, arraste a ponta para cima ou para baixo." },
  // on the stage: what is seen, and how to turn it
  seenFront: { en: "Front", pt: "Frente" }, seenFrontAngled: { en: "Front, angled", pt: "Frente em ângulo" },
  seenRight: { en: "Right side", pt: "Lado direito" }, seenLeft: { en: "Left side", pt: "Lado esquerdo" },
  seenBack: { en: "Back", pt: "Trás" }, seenBackAngled: { en: "Back, angled", pt: "Trás em ângulo" },
  seenFlat: { en: "2D view", pt: "Vista 2D" }, seenFlatOnly: { en: "2D · no rotation", pt: "2D · sem rotação" },
  drag: { en: "↔ drag to turn", pt: "↔ arraste para girar" },
  dragAround: { en: "↔ turn: drag background", pt: "↔ girar: arraste o fundo" },      // while the tip can be pulled
  help: { en: "Camera and keyboard help", pt: "Ajuda da câmera e do teclado" },
  camera: { en: "Camera", pt: "Câmera" },
  left: { en: "Turn the view left", pt: "Girar a vista para a esquerda" },
  right: { en: "Turn the view right", pt: "Girar a vista para a direita" },
  out: { en: "Zoom out", pt: "Afastar" },
  in: { en: "Zoom in", pt: "Aproximar" },
  front: { en: "Front", pt: "Frente" }, frontTitle: { en: "Front view", pt: "Vista de frente" },
  angled: { en: "Angled", pt: "Em ângulo" }, angledTitle: { en: "Angled view", pt: "Vista em ângulo" },
  flat: { en: "2D drawing", pt: "Desenho em 2D" }, retry: { en: "Retry 3D", pt: "Tentar 3D" },
  tip: { en: "Tip of the arm: drag it, or move it with the arrows; Enter or Esc lets go", pt: "Arraste a ponta do braço ou mova com as setas. Enter ou Esc soltam o braço." },
  loading: { en: "Loading the 3D scene…", pt: "Carregando a cena 3D…" },
  webgl: { en: "This browser did not provide WebGL 2: the bench stays in 2D, with no rotation and the same run and controls. For 3D, turn on graphics acceleration or use another browser, then press “Retry 3D”.",
    pt: "Este navegador não forneceu WebGL 2: a bancada fica em 2D, sem rotação, com a mesma corrida e os mesmos controles. Para o 3D, ligue a aceleração gráfica ou use outro navegador e aperte “Tentar 3D”." },
  load: { en: "The 3D scene could not be loaded: the bench stays in 2D, with no rotation. Press “Retry 3D”; if it fails again, reload the page.",
    pt: "Não foi possível carregar a cena 3D: a bancada fica em 2D, sem rotação. Aperte “Tentar 3D”; se falhar de novo, recarregue a página." },
  lost: { en: "The 3D graphics context was lost: the bench changed to 2D, with no rotation. Press “Retry 3D” to try again.", pt: "O contexto gráfico 3D foi perdido: a bancada passou para 2D, sem rotação. Aperte “Tentar 3D” para tentar de novo." },
};

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));          // into −180°…180°
let views = 0;

export function createBenchView(root, { module, pt, onHold } = {}) {
  const say = key => TEXT[key][pt ? "pt" : "en"];
  const element = (tag, className, attributes = {}) => {
    const node = document.createElement(tag);
    node.className = className;
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  };
  const listening = new AbortController(), signal = listening.signal;
  const listen = (target, type, handler) => target.addEventListener(type, handler, { signal });

  const hint = element("p", "b3d-hint", { id: `b3d-hint-${++views}` });
  const stage = element("div", "b3d-stage", { role: "group", tabindex: "0", "aria-label": say("stage"), "aria-describedby": hint.id });
  const flat = element("canvas", "b3d-canvas", { "aria-hidden": "true" });
  const handle = element("button", "b3d-tip", { type: "button", "aria-label": say("tip"), title: say("tip") });
  handle.hidden = true;
  // the two words on the stage: the view's name is told when it changes; the drag's hint is for the pointer only (the keyboard has its help below)
  const seenFrom = element("span", "b3d-badge b3d-seen", { "aria-live": "polite" });
  const dragHint = element("span", "b3d-badge b3d-drag", { "aria-hidden": "true" });
  stage.append(flat, seenFrom, dragHint, handle);
  const bar = element("div", "b3d-bar", { role: "group", "aria-label": say("camera") });
  const note = element("p", "b3d-note", { role: "status" });
  const button = (group, text, title, action) => {
    const node = element("button", "b3d-button", { type: "button", "aria-label": title, title });
    node.textContent = text;
    listen(node, "click", action);
    group.append(node);
    return node;
  };
  const group = () => bar.appendChild(element("span", "b3d-group"));
  const turning = group(), zooming = group(), views3d = group(), modes = group();

  let frame = null, options = {}, width = 0, height = 0, pending = 0, seen = false, dead = false;
  let yaw = ANGLED.yaw, pitch = ANGLED.pitch, zoom = 1;
  let preferFlat = false, failure = null, loading = false, scene3d = null;     // failure: a key of TEXT
  let held = null, grip = null, orbit = null;                                  // held: the angle given to onHold; grip, orbit: the pointer's drags

  const in3d = () => scene3d !== null && !preferFlat && failure === null;
  const view = () => (in3d() ? { yaw, pitch } : FRONT);
  // the height looked at: from above, the front of the base goes down the picture, and stays in it; the lift fades out towards the steepest view
  const aim = tilt => -0.35 * Math.sin(tilt) - (LIFT[module] ?? 0) * clamp(1 - tilt / PITCH[1], 0, 1);
  const scale = () => Math.min(width / FRAME.width, height / FRAME.height) * zoom;

  // ---- the colours of the theme, as hex ----
  const ink = document.createElement("canvas").getContext("2d");
  let colors = null;
  function readColors() {
    const style = getComputedStyle(root);
    colors = {};
    for (const [name, [variable, fallback]] of Object.entries(COLORS)) {
      ink.fillStyle = fallback;
      ink.fillStyle = style.getPropertyValue(variable).trim() || fallback;      // the canvas writes an opaque colour back as #rrggbb
      colors[name] = ink.fillStyle;
    }
    const n = parseInt(colors.bg.slice(1), 16);
    colors.dark = 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255) < 128;
  }

  // ---- drawing, once per change ----
  function invalidate() {
    if (!pending && !dead) pending = requestAnimationFrame(draw);
  }
  function draw() {
    pending = 0;
    if (!width || !height) return;
    if (!colors) readColors();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (in3d()) {
      try { drawScene(dpr); } catch (error) {
        const lost = scene3d.renderer.getContext().isContextLost();   // a lost context has its own message, and nothing to report
        if (!lost) console.warn(error);
        fail(lost ? "lost" : "load");
        return;
      }
    } else drawDrawing(dpr);
    if (scene3d) scene3d.canvas.hidden = !in3d();
    flat.hidden = in3d();
    placeHandle();
    placeWords();
  }
  // positive yaw: seen from the right
  function side() {
    const facing = Math.cos(yaw);
    if (Math.abs(facing) < EDGE_ON) return yaw > 0 ? "seenRight" : "seenLeft";
    if (facing > 0) return Math.abs(yaw) < 8 * DEG ? "seenFront" : "seenFrontAngled";
    return Math.abs(yaw) > 172 * DEG ? "seenBack" : "seenBackAngled";
  }
  function placeWords() {
    const three = in3d();
    const seen3d = say(three ? side() : preferFlat || failure !== null ? "seenFlatOnly" : "seenFlat");
    if (seenFrom.textContent !== seen3d) seenFrom.textContent = seen3d;
    dragHint.hidden = !three;                       // in 2D the drawing's own legend has that corner
    const how = three ? say(canHold() ? "dragAround" : "drag") : "";
    if (dragHint.textContent !== how) dragHint.textContent = how;
  }
  function drawDrawing(dpr) {
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (flat.width !== w || flat.height !== h) { flat.width = w; flat.height = h; }
    const ctx = flat.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!frame) return;
    ctx.setTransform(dpr * scale(), 0, 0, -dpr * scale(), w / 2, h / 2 + aim(0) * dpr * scale());
    ctx.save();
    drawFlat(ctx, module, frame, options, colors);
    ctx.restore();
  }
  function drawScene(dpr) {
    const { renderer, scene, camera, model, shadow } = scene3d, unit = scale();
    const size = `${width} ${height} ${dpr}`;
    if (scene3d.size !== size) {                 // setting a canvas's size, even to the same one, makes its buffer again
      scene3d.size = size;
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
    }
    camera.left = -width / 2 / unit; camera.right = -camera.left;
    camera.top = height / 2 / unit; camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    camera.position.set(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)).multiplyScalar(10);
    camera.position.y += aim(pitch);
    camera.lookAt(0, aim(pitch), 0);
    scene.environmentIntensity = colors.dark ? 0.7 : 0.9;
    shadow.material.opacity = colors.dark ? 0.5 : 0.24;
    model.object.visible = !!frame;
    if (frame) {
      model.update(frame, options, colors);
      if (!scene3d.grounded) { scene3d.grounded = true; ground(scene3d.THREE, model.object, shadow); }
    }
    shadow.visible = !!frame;
    renderer.render(scene, camera);
  }

  // ---- the 3D scene ----
  // A studio for the metals' highlights: a grey room with a few bright panels, filtered into an environment map
  function studio(THREE, renderer) {
    const room = new THREE.Scene(), parts = [];
    room.background = new THREE.Color(0x6b7280);
    for (const [level, x, y, z, w, h] of [[5, -4, 4, 3, 4, 3], [2.5, 5, 1, 2, 1.5, 6], [1.6, 0, 6, -1, 7, 4], [3, 2, 2, -5, 5, 0.8], [0.9, 0, -5, 1, 9, 9]]) {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1).multiplyScalar(level), side: THREE.DoubleSide }));
      panel.position.set(x, y, z);
      panel.lookAt(0, 0, 0);
      room.add(panel);
      parts.push(panel.geometry, panel.material);
    }
    const generator = new THREE.PMREMGenerator(renderer), target = generator.fromScene(room, 0.04);
    generator.dispose();
    for (const part of parts) part.dispose();
    return target;
  }
  // A soft dark ellipse for under the model
  function contactShadow(THREE) {
    const paper = element("canvas", "");
    paper.width = paper.height = 128;
    const ctx = paper.getContext("2d"), fade = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    fade.addColorStop(0, "rgba(0,0,0,1)"); fade.addColorStop(0.45, "rgba(0,0,0,.55)"); fade.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 128, 128);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(paper), transparent: true, depthWrite: false }));
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  }
  // Under what the first frame shows: Box3.setFromObject would count the hidden parts too (a ballast, a compared run)
  function ground(THREE, object, shadow) {
    const box = new THREE.Box3();
    object.updateMatrixWorld(true);
    object.traverseVisible(part => {
      if (!part.isMesh) return;
      part.geometry.computeBoundingBox();
      box.union(part.geometry.boundingBox.clone().applyMatrix4(part.matrixWorld));
    });
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
    shadow.scale.set(size.x * 1.15, Math.max(size.z * 1.3, 0.6), 1);
    shadow.position.set(center.x, box.min.y - 0.005, center.z);
  }
  async function start3d() {
    if (dead || loading || !seen || preferFlat || failure !== null || scene3d) return;
    // asked of the canvas itself before anything is fetched: a browser without WebGL 2 gets no error in its console and no download
    const canvas = element("canvas", "b3d-canvas", { "aria-hidden": "true" });
    const context = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true });
    if (!context) { fail("webgl"); return; }
    loading = true;
    update();
    let renderer = null;
    try {
      const THREE = await import(THREE_URL);
      if (dead) return;
      renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
      renderer.setClearColor(0x000000, 0);
      renderer.toneMapping = THREE.NeutralToneMapping;
      const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 30), environment = studio(THREE, renderer);
      scene.environment = environment.texture;
      const key = new THREE.DirectionalLight(0xffffff, 1.6), rim = new THREE.DirectionalLight(0xbcd4ff, 1.1);
      key.position.set(-2, 3, 4);
      rim.position.set(3, 1.5, -2);
      const model = buildModel(THREE, module), shadow = contactShadow(THREE);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3f4a, 0.55), key, rim, model.object, shadow);
      const lost = event => { event.preventDefault(); fail("lost"); };
      canvas.addEventListener("webglcontextlost", lost);
      scene3d = { THREE, canvas, renderer, scene, camera, model, shadow, environment, lost };
      canvas.hidden = true;
      stage.prepend(canvas);
    } catch (error) {
      // a context that is lost or that three.js refuses is told on the page; only the rest is worth the console
      failure = context.isContextLost() ? "lost" : /WebGL/.test(error?.message) ? "webgl" : "load";
      if (failure === "load") console.warn(error);
      renderer?.dispose();
    } finally {
      loading = false;
      if (!dead) update();
    }
  }
  function stop3d() {
    if (!scene3d) return;
    const { canvas, renderer, model, shadow, environment, lost } = scene3d;
    scene3d = null;
    canvas.removeEventListener("webglcontextlost", lost);
    model.dispose();
    shadow.geometry.dispose(); shadow.material.map.dispose(); shadow.material.dispose();
    environment.dispose();
    renderer.dispose();
    if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
    canvas.remove();
  }
  function fail(key) {
    if (grip) release();                        // a pull measured on the 3D view does not carry to the drawing
    failure = key;
    stop3d();
    update();
  }

  // ---- the controls ----
  const turnLeft = button(turning, "↺", say("left"), () => look(yaw - TURN, pitch));
  const turnRight = button(turning, "↻", say("right"), () => look(yaw + TURN, pitch));
  const zoomOut = button(zooming, "−", say("out"), () => zoomTo(zoom / ZOOM_STEP));
  const zoomIn = button(zooming, "+", say("in"), () => zoomTo(zoom * ZOOM_STEP));
  button(views3d, say("front"), say("frontTitle"), () => preset(FRONT));
  const angled = button(views3d, say("angled"), say("angledTitle"), () => preset(ANGLED));
  const toggle = button(modes, say("flat"), say("flat"), () => {
    preferFlat = !(preferFlat || failure !== null);
    failure = null;
    update();
    start3d();
  });
  // the buttons, the texts and the drawing, after anything that changes what can be done
  function update() {
    const two = preferFlat || failure !== null;
    // after a failure the same button is an action, not a switch: it says what it does and has no pressed state
    const does = say(failure !== null ? "retry" : "flat");
    if (toggle.textContent !== does) {
      toggle.textContent = toggle.title = does;
      toggle.setAttribute("aria-label", does);
    }
    if (failure !== null) toggle.removeAttribute("aria-pressed");
    else toggle.setAttribute("aria-pressed", String(preferFlat));
    for (const node of [turnLeft, turnRight, angled]) node.disabled = !in3d();
    zoomOut.setAttribute("aria-disabled", String(zoom <= ZOOM[0]));
    zoomIn.setAttribute("aria-disabled", String(zoom >= ZOOM[1]));
    const message = failure !== null ? say(failure) : loading && !preferFlat ? say("loading") : "";
    if (note.textContent !== message) note.textContent = message;
    const words = say(two ? "hint2d" : "hint") + (module === "M5" && typeof onHold === "function" ? " " + say("hintTip") : "");
    if (hint.textContent !== words) hint.textContent = words;
    stage.dataset.view = in3d() ? "3d" : "2d";
    invalidate();
  }
  function look(toYaw, toPitch) {
    yaw = wrap(toYaw);
    pitch = clamp(toPitch, ...PITCH);
    invalidate();
  }
  function zoomTo(value) {
    zoom = clamp(value, ...ZOOM);
    update();
  }
  function preset(to) {
    zoom = 1;
    look(to.yaw, to.pitch);
    update();
  }

  listen(stage, "keydown", event => {
    if (event.target !== stage || event.ctrlKey || event.metaKey || event.altKey) return;
    const turns = in3d() ? { ArrowLeft: [-TURN, 0], ArrowRight: [TURN, 0], ArrowUp: [0, TILT], ArrowDown: [0, -TILT] }[event.key] : null;
    if (turns) look(yaw + turns[0], pitch + turns[1]);
    else if (event.key === "+" || event.key === "=") zoomTo(zoom * ZOOM_STEP);
    else if (event.key === "-") zoomTo(zoom / ZOOM_STEP);
    else if (event.key === "Home") preset(FRONT);
    else return;
    event.preventDefault();
  });
  // turning by drag: a finger's vertical movement stays the page's (touch-action in the CSS), so it only turns sideways
  listen(stage, "pointerdown", event => {
    if (event.target === handle || !in3d() || event.button !== 0 || orbit || grip) return;   // a second finger does not turn a pulled arm's view
    orbit = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw, pitch, tilts: event.pointerType !== "touch" };
    stage.setPointerCapture(event.pointerId);
  });
  listen(stage, "pointermove", event => {
    if (orbit?.id !== event.pointerId) return;
    look(orbit.yaw - (event.clientX - orbit.x) * 0.4 * DEG, orbit.tilts ? orbit.pitch + (event.clientY - orbit.y) * 0.3 * DEG : orbit.pitch);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) listen(stage, type, event => { if (orbit?.id === event.pointerId) orbit = null; });

  // ---- M5's tip: a button over it, so that it takes the finger (and the keyboard) and the rest of the stage does not ----
  const canHold = () => module === "M5" && typeof onHold === "function" && options.interactive === true && Number.isFinite(frame?.theta);
  // where a point of the plane z = 0 is seen, in px from the stage's corner, and back (the camera is orthographic)
  function toStage(x, y) {
    const v = view(), unit = scale();
    return [width / 2 + x * Math.cos(v.yaw) * unit, height / 2 - ((y - aim(v.pitch)) * Math.cos(v.pitch) - x * Math.sin(v.pitch) * Math.sin(v.yaw)) * unit];
  }
  function angleAt(event) {
    const box = stage.getBoundingClientRect(), v = view(), unit = scale();
    const x = (event.clientX - box.left - stage.clientLeft - width / 2) / unit / Math.cos(v.yaw);
    const y = aim(v.pitch) + ((height / 2 - (event.clientY - box.top - stage.clientTop)) / unit + x * Math.sin(v.pitch) * Math.sin(v.yaw)) / Math.cos(v.pitch);
    const angle = Math.atan2(x - ARM.x, ARM.y - y);              // 0 hanging, positive to the right
    return angle < -0.75 * Math.PI ? Math.PI : angle;            // above the pivot it does not jump from one stop to the other
  }
  function placeHandle() {
    const shown = canHold() && width > 0;
    if (handle.hidden === shown) handle.hidden = !shown;
    if (!shown) return;
    const [x, y] = toStage(ARM.x + ARM.length * Math.sin(frame.theta), ARM.y - ARM.length * Math.cos(frame.theta));
    handle.style.transform = `translate(${x}px, ${y}px)`;
  }
  function hold(angle) {
    held = angle;
    handle.classList.add("b3d-held");
    onHold(angle);
  }
  function release() {
    grip = null;
    if (held === null) return;
    held = null;
    handle.classList.remove("b3d-held");
    onHold(null);
  }
  listen(handle, "pointerdown", event => {
    if (event.button !== 0 || orbit || grip || !canHold()) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    // Taking it does not move it. Near a side view the pointer's x says nothing of the angle: up and down raise and lower the tip instead
    grip = Math.abs(Math.cos(view().yaw)) < EDGE_ON
      ? { id: event.pointerId, from: frame.theta, y: event.clientY, rise: frame.theta < 0 ? -1 : 1 }
      : { id: event.pointerId, offset: frame.theta - angleAt(event) };
    hold(frame.theta);
  });
  listen(handle, "pointermove", event => {
    if (grip?.id !== event.pointerId) return;
    hold(grip.rise ? clamp(grip.from + grip.rise * (grip.y - event.clientY) / (ARM.length * scale()), ...REACH) : angleAt(event) + grip.offset);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) listen(handle, type, event => { if (grip?.id === event.pointerId) release(); });
  listen(handle, "keydown", event => {
    const mirrored = Math.cos(view().yaw) < -1e-6 ? -1 : 1;               // from behind, left and right are still the screen's
    const way = { ArrowRight: mirrored, ArrowUp: 1, ArrowLeft: -mirrored, ArrowDown: -1 }[event.key];
    if (way && canHold()) hold(clamp((held ?? frame.theta) + way * (event.shiftKey ? 1 : 5) * DEG, ...REACH));
    else if (["Enter", " ", "Escape"].includes(event.key)) release();
    else return;
    event.preventDefault();
  });
  listen(handle, "blur", release);
  listen(window, "blur", release);

  // ---- what redraws: size, theme and coming into sight ----
  root.classList.add("b3d-bench");
  const help = element("details", "b3d-help"), summary = element("summary", "");
  summary.textContent = say("help");
  help.append(summary, hint);
  root.append(stage, bar, help, note);
  const sizes = new ResizeObserver(() => {
    width = stage.clientWidth;
    height = stage.clientHeight;
    invalidate();
  });
  sizes.observe(stage);
  const sight = new IntersectionObserver(entries => {
    if (!entries.some(e => e.isIntersecting)) return;
    seen = true;
    sight.disconnect();
    start3d();
  });
  sight.observe(stage);
  const retheme = () => { colors = null; invalidate(); };
  const theme = new MutationObserver(retheme);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  listen(window.matchMedia("(prefers-color-scheme: dark)"), "change", retheme);
  update();

  return {
    render(next, given = {}) {
      if (dead) return;
      frame = next;
      options = given;
      if (!canHold()) release();
      invalidate();
    },
    destroy() {
      if (dead) return;
      release();
      dead = true;
      cancelAnimationFrame(pending);
      listening.abort();
      sizes.disconnect(); sight.disconnect(); theme.disconnect();
      stop3d();
      root.replaceChildren();
      root.classList.remove("b3d-bench");
    },
  };
}
