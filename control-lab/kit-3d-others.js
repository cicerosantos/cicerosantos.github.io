// The 3D models of the virtual kit's benches other than M5's (kit-3d-models.js), with no page and no renderer in them:
// buildOther(THREE, module) → { object, update(frame, options, colors), dispose() }. Modules: "M3" and "M9" (the same DC motor), "M6", "M7", "M8".
//
// The volume and the colours are kit-3d-models.js's: centred on the origin, about 2.4 wide × 1.8 high, y up, z towards the viewer, everything moves in
// the plane XY; colors are the site's variables as hex, and every material is one of them or a mix of two.
//
// What each scene reads, in SI units with the plant's names and signs, and options { ghost: frame | null, forces }. What options.forces adds, the signs and
// the colours are kit-3d-flat.js's (the measures are not: each view has its own). The blue (--vout) marks a0 (M7: a2, the accelerometer's tilt).
//   M3, M9  { theta, omega, u, a0 }: the output shaft seen from its front, theta = 0 up and positive counterclockwise. With forces, the velocity arc: from the
//           pointer to where it would be in LOOKAHEAD seconds at omega. ref is not drawn: it is an angle or a speed, by the controller, and the frame does not say.
//   M6      { x, v, alpha, u, ref, a0 }: alpha > 0 puts the right end down; x and ref from the middle of the beam; the base's tilt is not drawn (so no force
//           is either). With forces, the ball's velocity.
//   M7      { x, v, th, om, u1, ref_x, a2 }: x > 0 to the right, th > 0 leans right; the view goes with the axle, and the floor's marks (every 0.1 m, the long
//           ones every 0.5 m) move under it. A ghost or a reference out of the view leaves an arrow at that edge. With forces, gravity's torque (short radius),
//           the tilt's velocity (long radius) and the axle's velocity (under the floor).
//   M8      { theta, omega, x, z, thrust1, thrust2, u1, u2, spin1, spin2, ref_th, ref_x, a0 }: with x and z finite, the vertical plane (x in ±xMax, z in
//           0..zMax); else the seesaw. theta > 0 puts the right end down; rotor 1 (--il) on the left, rotor 2 (--lg) on the right. The turning is an illustration
//           (no RPM in the model): spin1 and spin2 are its phases, integrated by the player over the record. With forces, the two thrusts along the body's
//           axis and the angular velocity's arc.
import { DEFAULTS as BEAM } from "./m6-plant.js";
import { DEFAULTS as ROBOT } from "./m7-plant.js";
import { DEFAULTS as DRONE } from "./m8-plant.js";

const LOOKAHEAD = 0.15;               // s
const degree = Math.PI / 180;

const num = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function buildOther(THREE, module) {
  const build = { M3: buildMotor, M9: buildMotor, M6: buildBallBeam, M7: buildRobot, M8: buildDrone }[module];
  if (!build) throw new Error(`kit-3d-others: no model for ${module}`);
  const kit = workshop(THREE), scene = build(THREE, kit);
  return {
    object: kit.object,
    update(frame, options = {}, colors) {
      kit.paint(colors);
      scene(frame, options, colors);
    },
    dispose() {
      for (const thing of kit.owned) thing.dispose();
      kit.object.clear();
    },
  };
}

// The parts every bench is made of: M5's materials (the same recipes) and small solids
function workshop(THREE) {
  const object = new THREE.Group(), owned = [], painted = [], labels = [];
  const own = thing => { owned.push(thing); return thing; };
  const paintedMaterial = (material, recipe) => { painted.push({ material, recipe }); return own(material); };
  const solid = (recipe, metalness, roughness) => paintedMaterial(new THREE.MeshStandardMaterial({ metalness, roughness }), recipe);
  const flat = (recipe, more = {}) => paintedMaterial(new THREE.MeshBasicMaterial({ toneMapped: false, side: THREE.DoubleSide, ...more }), recipe);
  const glyph = (recipe, more = {}) => flat(recipe, { depthTest: false, depthWrite: false, transparent: true, ...more });   // drawn over the hardware
  const plain = name => (c, mix) => mix(name, name, 0);
  const materials = {
    aluminium: solid((c, mix) => (c.dark ? mix("muted", "text", 0.45) : mix("muted", "bg", 0.45)), 0.55, 0.34),
    steel: solid((c, mix) => mix("muted", "text", 0.2), 0.6, 0.3),
    anodized: solid((c, mix) => (c.dark ? mix("bg", "muted", 0.5) : mix("text", "muted", 0.3)), 0.45, 0.42),
    rubber: solid((c, mix) => (c.dark ? mix("bg", "muted", 0.22) : mix("text", "bg", 0.06)), 0, 0.92),
    deck: solid((c, mix) => (c.dark ? mix("bg", "muted", 0.34) : mix("muted", "bg", 0.62)), 0.3, 0.55),
    dial: solid((c, mix) => (c.dark ? mix("bg", "muted", 0.16) : mix("bg", "muted", 0.08)), 0, 0.85),
    blue: solid(plain("vout"), 0.35, 0.4),
    orange: solid(plain("margin"), 0.15, 0.45),
    green: solid(plain("lg"), 0, 0.5),
    teal: solid(plain("il"), 0.3, 0.42),
    reading: flat(plain("vout")),
    ink: flat(plain("text")),
    faint: flat((c, mix) => mix("muted", "bg", 0.15)),
    target: flat((c, mix) => mix("vref", "text", 0.25)),
    // the compared run: see-through, and pushed back so that where the two coincide only the run is seen
    phantom: flat((c, mix) => mix("muted", "text", 0.15), { transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }),
  };
  const { aluminium, steel, rubber, deck, anodized, blue, orange } = materials;

  const mesh = (geometry, material, x = 0, y = 0, z = 0, parent = object) => {
    const m = new THREE.Mesh(own(geometry), material);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const group = (parent = object, x = 0, y = 0, z = 0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };
  const box = (w, h, d, material, x, y, z, parent) => mesh(new THREE.BoxGeometry(w, h, d), material, x, y, z, parent);
  // A cylinder along an axis ("x", "y" or "z")
  const rod = (radius, length, axis, material, x, y, z, parent, segments = 28) => {
    const m = mesh(new THREE.CylinderGeometry(radius, radius, length, segments), material, x, y, z, parent);
    if (axis === "x") m.rotation.z = -Math.PI / 2; else if (axis === "z") m.rotation.x = Math.PI / 2;
    return m;
  };
  // A socket head screw, its head facing +y or +z: the head and the hexagonal socket
  const screw = (x, y, z, axis, parent, r = 0.018) => {
    rod(r, 0.012, axis, steel, x, y, z, parent, 18);
    const up = axis === "y" ? [0, 0.007, 0] : [0, 0, 0.007];
    rod(r * 0.48, 0.002, axis, rubber, x + up[0], y + up[1], z + up[2], parent, 6);
  };
  const tube = (points, radius, material, parent = object) => {
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)), false, "centripetal");
    return mesh(new THREE.TubeGeometry(curve, 64, radius, 8, false), material, 0, 0, 0, parent);
  };
  // A ring, or the part of it from the angle a0 to a1 (from the +x axis), in the plane XY, from z to z + depth
  const ring = (r0, r1, a0, a1, depth, material, x, y, z, parent) => {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, r1, a0, a1, false);
    if (a1 - a0 < 2 * Math.PI) {
      shape.absarc(0, 0, r0, a1, a0, true);
      shape.closePath();
    } else shape.holes.push(new THREE.Path().absarc(0, 0, r0, a0, a1, true));
    return mesh(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 64 }), material, x, y, z, parent);
  };
  const triangle = (points, material, x, y, z, parent) => {
    const shape = new THREE.Shape(points.map(p => new THREE.Vector2(...p)));
    return mesh(new THREE.ShapeGeometry(shape), material, x, y, z, parent);
  };
  // A part between two points of a plane of constant z: a unit long along y, stretched and turned
  const span = (part, x0, y0, x1, y1) => {
    part.position.x = (x0 + x1) / 2;
    part.position.y = (y0 + y1) / 2;
    part.scale.y = Math.max(Math.hypot(x1 - x0, y1 - y0), 1e-3);
    part.rotation.z = Math.atan2(x0 - x1, y1 - y0);
  };
  // A short text on a scale: digits and units only, the same in both languages
  const label = (text, x, y, z, parent, height = 0.075) => {
    if (typeof document === "undefined") return;
    const canvas = document.createElement("canvas");
    canvas.width = 256; canvas.height = 96;
    const texture = own(new THREE.CanvasTexture(canvas));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    mesh(new THREE.PlaneGeometry(height * 8 / 3, height), own(new THREE.MeshBasicMaterial({ map: texture, transparent: true, toneMapped: false, depthWrite: false })), x, y, z, parent);
    labels.push({ canvas, texture, text });
  };
  // The base: a deck on rubber feet, with the two stripes on its front edge. top: the deck's upper face
  const base = (top, back = -0.49, front = 0.27) => {
    const depth = front - back;
    box(2.4, 0.075, depth, deck, 0, top - 0.0375, (front + back) / 2);
    box(2.4, 0.016, 0.012, anodized, 0, top - 0.068, front + 0.002);
    box(0.34, 0.022, 0.012, blue, -0.93, top - 0.033, front + 0.003);
    box(0.12, 0.022, 0.012, orange, -0.68, top - 0.033, front + 0.003);
    for (const x of [-1.08, 1.08]) for (const z of [back + 0.08, front - 0.09]) {
      rod(0.07, 0.04, "y", rubber, x, top - 0.094, z);
      screw(x, top + 0.005, z, "y");
    }
  };
  // The electronics box on the deck, with a lamp: green, red while the command is beyond its limits
  const driver = (x, top, z, parent = object) => {
    const width = 0.42;
    box(width, 0.15, 0.22, anodized, x, top + 0.075, z, parent);
    box(width, 0.018, 0.23, blue, x, top + 0.159, z, parent);
    box(width - 0.04, 0.11, 0.012, deck, x, top + 0.077, z + 0.113, parent);
    for (let i = 0; i < 3; i++) screw(x - 0.01 + i * 0.065, top + 0.07, z + 0.122, "z", parent, 0.015);
    const lamp = own(new THREE.MeshBasicMaterial({ toneMapped: false }));
    rod(0.018, 0.012, "z", lamp, x - width / 2 + 0.085, top + 0.09, z + 0.123, parent);
    return (colors, limited) => lamp.color.set(limited ? colors.bad : colors.lg);
  };
  // An arrow over the hardware, from (x, y) towards (dx, dy), a unit vector
  const arrow = (material, parent = object) => {
    const g = group(parent), shaft = rod(0.012, 1, "y", material, 0, 0, 0, g, 12);
    const head = mesh(new THREE.ConeGeometry(0.035, 0.07, 20), material, 0, 0, 0, g);
    for (const part of [shaft, head]) part.renderOrder = 10;
    return (x, y, dx, dy, length, z = 0.4) => {
      g.visible = length > 0.075;
      if (!g.visible) return;
      g.position.set(x, y, z);
      g.rotation.z = Math.atan2(-dx, dy);
      shaft.scale.y = length - 0.06;
      shaft.position.y = shaft.scale.y / 2;
      head.position.y = length - 0.035;
    };
  };
  // An arc over the hardware, around the centre given to it, from the angle `from` (from the +x axis) turning by `turn` (counterclockwise), with a head
  const curved = (material, radius, width = 0.018) => {
    const N = 48, geometry = new THREE.BufferGeometry(), position = new THREE.BufferAttribute(new Float32Array((N + 1) * 6 + 9), 3), index = [];
    for (let i = 0; i < N; i++) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3);
    index.push(2 * N + 2, 2 * N + 3, 2 * N + 4);
    geometry.setAttribute("position", position);
    geometry.setIndex(index);
    const line = mesh(geometry, material);
    line.frustumCulled = false;
    line.renderOrder = 9;
    line.visible = false;
    return (x, y, from, turn, scale = 1) => {
      const head = 0.055 / radius, point = (k, r, a) => position.setXYZ(k, r * Math.cos(a), r * Math.sin(a), 0);
      line.visible = Math.abs(turn) > head * 1.15;
      if (!line.visible) return;
      line.position.set(x, y, 0.4);
      line.scale.setScalar(scale);
      const end = from + turn - Math.sign(turn) * head;
      for (let i = 0; i <= N; i++) {
        const a = from + (end - from) * i / N;
        point(2 * i, radius - width / 2, a);
        point(2 * i + 1, radius + width / 2, a);
      }
      point(2 * N + 2, radius - 0.032, end);
      point(2 * N + 3, radius + 0.032, end);
      point(2 * N + 4, radius, from + turn);
      position.needsUpdate = true;
    };
  };

  let painting = "";
  function paint(colors) {
    const key = JSON.stringify(colors);
    if (key === painting) return;
    painting = key;
    const mix = (a, b, t) => new THREE.Color(colors[a]).lerp(new THREE.Color(colors[b]), t);
    for (const { material, recipe } of painted) material.color.copy(recipe(colors, mix));
    for (const { canvas, texture, text } of labels) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = "600 66px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = colors.text;
      ctx.fillText(text, canvas.width / 2, canvas.height / 2);
      texture.needsUpdate = true;
    }
  }

  return { object, owned, own, paint, materials, flat, glyph, plain, mesh, group, box, rod, screw, tube, ring, triangle, span, label, base, driver, arrow, curved };
}

// ---- M3 and M9: the gearmotor, seen from its shaft's end ----
function buildMotor(THREE, kit) {
  const { materials: m, group, box, rod, screw, tube, ring, triangle, label } = kit;
  const TOP = -0.98, CY = 0.02;
  kit.base(TOP, -0.78);

  // the mount: an L bracket under the gearbox, with its gussets
  box(0.34, -TOP + CY - 0.2, 0.06, m.aluminium, 0, (TOP + CY - 0.2) / 2, -0.11);
  box(0.62, 0.04, 0.36, m.anodized, 0, TOP + 0.02, -0.2);
  for (const x of [-0.25, 0.25]) for (const z of [-0.31, -0.09]) screw(x, TOP + 0.047, z, "y");
  for (const x of [-0.19, 0.19]) box(0.035, 0.32, 0.12, m.anodized, x, TOP + 0.2, -0.17);

  // the gearmotor along z, from the front: gearbox, motor can, encoder disc and its cable
  rod(0.25, 0.3, "z", m.aluminium, 0, CY, -0.23, undefined, 48);
  rod(0.258, 0.03, "z", m.steel, 0, CY, -0.34, undefined, 48);
  rod(0.225, 0.25, "z", m.anodized, 0, CY, -0.48, undefined, 48);
  rod(0.232, 0.03, "z", m.blue, 0, CY, -0.54, undefined, 48);
  rod(0.215, 0.025, "z", m.green, 0, CY, -0.63, undefined, 48);
  box(0.13, 0.09, 0.045, m.rubber, 0.13, CY - 0.1, -0.665);
  tube([[0.16, CY - 0.12, -0.67], [0.45, -0.55, -0.7], [0.62, TOP + 0.06, -0.56], [0.82, TOP + 0.07, -0.2]], 0.016, m.blue);
  tube([[0.1, CY - 0.12, -0.67], [0.34, -0.66, -0.73], [0.55, TOP + 0.04, -0.64], [0.95, TOP + 0.07, -0.22]], 0.016, m.rubber);

  // the angle scale: a ring around the gearbox, ticks every 15°, longer every 45°, 0° up and positive counterclockwise
  const DIAL = -0.1, SURFACE = DIAL + 0.027, at = (r, a) => [-r * Math.sin(a), CY + r * Math.cos(a)];
  ring(0.46, 0.8, 0, 2 * Math.PI, 0.025, m.dial, 0, CY, DIAL);
  ring(0.79, 0.81, 0, 2 * Math.PI, 0.03, m.aluminium, 0, CY, DIAL);
  ring(0.455, 0.47, 0, 2 * Math.PI, 0.03, m.aluminium, 0, CY, DIAL);
  for (let d = 0; d < 360; d += 15) {
    const long = d % 90 === 0 ? 0.1 : d % 45 === 0 ? 0.075 : 0.042, [x, y] = at(0.775 - long / 2, d * degree);
    const tick = box(d % 45 === 0 ? 0.011 : 0.006, long, 0.002, d % 45 === 0 ? m.ink : m.faint, x, y, SURFACE);
    tick.rotation.z = d * degree;
  }
  for (const [d, text] of [[0, "0°"], [90, "90°"], [180, "180°"], [270, "−90°"]]) label(text, ...at(0.56, d * degree), SURFACE + 0.004);
  // the spokes that hold the scale, from the gearbox
  for (const a of [45, 135, 225, 315]) {
    const [x, y] = at(0.36, a * degree), spoke = box(0.05, 0.28, 0.025, m.anodized, x, y, DIAL - 0.03);
    spoke.rotation.z = a * degree;
    screw(...at(0.492, a * degree), SURFACE + 0.004, "z", undefined, 0.014);
  }
  // the front plate of the gearbox and its screws, the bearing boss
  rod(0.22, 0.03, "z", m.steel, 0, CY, -0.065, undefined, 48);
  for (const a of [45, 135, 225, 315]) screw(...at(0.175, a * degree), -0.044, "z");
  rod(0.085, 0.07, "z", m.aluminium, 0, CY, -0.02);
  rod(0.035, 0.2, "z", m.steel, 0, CY, 0.09);

  // what turns: the hub on the shaft, its set screw and holes, and the pointer
  const shaft = group(kit.object, 0, CY, 0);
  rod(0.13, 0.05, "z", m.anodized, 0, 0, 0.09, shaft, 40);
  rod(0.133, 0.014, "z", m.blue, 0, 0, 0.074, shaft, 40);
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3 + Math.PI / 6;
    rod(0.022, 0.006, "z", m.rubber, 0.09 * Math.cos(a), 0.09 * Math.sin(a), 0.117, shaft, 18);
  }
  triangle([[-0.035, 0], [0.035, 0], [0.008, 0.73], [-0.008, 0.73]], m.orange, 0, 0, 0.135, shaft);
  box(0.055, 0.16, 0.02, m.orange, 0, -0.13, 0.135, shaft);
  rod(0.045, 0.03, "z", m.steel, 0, 0, 0.145, shaft);
  box(0.034, 0.012, 0.004, m.rubber, 0, 0, 0.163, shaft);

  const lamp = kit.driver(0.92, TOP, -0.04);
  tube([[0.08, CY - 0.2, -0.28], [0.3, -0.55, 0], [0.5, TOP + 0.05, 0.12], [0.73, TOP + 0.08, 0.03]], 0.014, m.orange);

  const ghost = kit.group(kit.object, 0, CY, 0.001);
  triangle([[-0.035, 0], [0.035, 0], [0.008, 0.73], [-0.008, 0.73]], m.phantom, 0, 0, 0.13, ghost);
  rod(0.028, 0.008, "z", m.phantom, 0, 0.73, 0.13, ghost);

  // the encoder's reading, outside the scale, and the velocity's arc, outside both
  const reading = group(kit.object, 0, CY, 0);
  triangle([[0, 0.815], [-0.04, 0.875], [0.04, 0.875]], m.reading, 0, 0, SURFACE, reading);
  const speed = kit.curved(kit.glyph(kit.plain("il")), 0.915);

  return (frame, options, colors) => {
    const theta = num(frame.theta), omega = num(frame.omega), other = options.ghost;
    shaft.rotation.z = theta;
    ghost.visible = !!other && Number.isFinite(other.theta);
    if (ghost.visible) ghost.rotation.z = other.theta;
    reading.visible = Number.isFinite(frame.a0);
    if (reading.visible) reading.rotation.z = frame.a0;
    speed(0, CY, Math.PI / 2 + theta, options.forces ? clamp(LOOKAHEAD * omega, -2.4, 2.4) : 0);
    lamp(colors, Math.abs(num(frame.u)) > 1);
  };
}

// ---- M6: the ball on the beam, the servo's horn and rod under it ----
function buildBallBeam(THREE, kit) {
  const { materials: m, mesh, group, box, rod, screw, tube, triangle, span, label } = kit;
  const TOP = -0.62, PY = 0.18, UNITS = 4, END = BEAM.xMax * UNITS, BALL = 0.1, TRACK = 0.04;   // UNITS per metre
  const HORN = 0.2, ATTACH = { x: 0.6, y: -0.13 }, SERVO = { x: ATTACH.x - HORN, y: PY + ATTACH.y - 0.42 };
  const LINK = Math.hypot(SERVO.x + HORN - ATTACH.x, PY + ATTACH.y - SERVO.y);
  kit.base(TOP);

  // the column: two cheeks with the beam's shaft through them, on a flange
  for (const z of [-0.16, 0.07]) box(0.15, PY - TOP, 0.04, m.aluminium, 0, (PY + TOP) / 2, z);
  for (const z of [-0.16, 0.07]) rod(0.038, 0.04, "z", m.aluminium, 0, PY, z);
  box(0.13, 0.2, 0.19, m.anodized, 0, TOP + 0.14, -0.045);
  box(0.42, 0.04, 0.34, m.anodized, 0, TOP + 0.02, -0.045);
  for (const x of [-0.16, 0.16]) for (const z of [-0.17, 0.08]) screw(x, TOP + 0.047, z, "y");

  // the servo behind its horn, on a pedestal
  box(0.3, SERVO.y - 0.09 - TOP, 0.13, m.anodized, SERVO.x + 0.04, (SERVO.y - 0.09 + TOP) / 2, -0.04);
  box(0.34, 0.2, 0.19, m.rubber, SERVO.x + 0.07, SERVO.y, -0.015);
  box(0.44, 0.03, 0.06, m.rubber, SERVO.x + 0.07, SERVO.y - 0.055, -0.015);
  box(0.34, 0.035, 0.196, m.blue, SERVO.x + 0.07, SERVO.y + 0.045, -0.015);
  for (const x of [-0.13, 0.27]) screw(SERVO.x + x, SERVO.y - 0.035, 0.022, "z");
  rod(0.065, 0.03, "z", m.anodized, SERVO.x, SERVO.y, 0.095);
  const horn = group(kit.object, SERVO.x, SERVO.y, 0.12);
  box(HORN, 0.055, 0.022, m.orange, HORN / 2, 0, 0, horn);
  rod(0.048, 0.024, "z", m.orange, 0, 0, 0, horn);
  rod(0.033, 0.026, "z", m.orange, HORN, 0, 0, horn);
  screw(0, 0, 0.017, "z", horn, 0.022);
  const link = rod(0.016, 1, "y", m.steel, 0, 0, 0.165);
  const ends = [0, 1].map(() => {
    const g = group(kit.object, 0, 0, 0.165);
    rod(0.034, 0.034, "z", m.aluminium, 0, 0, 0, g);
    screw(0, 0, 0.022, "z", g, 0.016);
    return g;
  });
  const lamp = kit.driver(-0.82, TOP, -0.05);
  tube([[SERVO.x + 0.2, SERVO.y - 0.07, -0.11], [0.45, TOP + 0.05, -0.3], [0, TOP + 0.03, -0.36], [-0.62, TOP + 0.07, -0.17]], 0.014, m.orange);

  // the beam: a track with two low lips, a ruler on its front, the distance sensor as the left stop and a rubber post as the right one
  const beam = group(kit.object, 0, PY, 0), STOP = END + BALL, REACH = STOP + 0.07;
  box(2 * REACH, TRACK, 0.21, m.aluminium, 0, TRACK / 2, 0, beam);
  for (const z of [-0.096, 0.096]) box(2 * REACH, 0.028, 0.018, m.steel, 0, TRACK + 0.014, z, beam);
  box(2 * REACH, 0.11, 0.012, m.dial, 0, -0.055, 0.099, beam);
  box(2 * REACH, 0.01, 0.016, m.anodized, 0, -0.112, 0.099, beam);
  for (let i = -5; i <= 5; i++) {
    const long = i === 0 || Math.abs(i) === 5 ? 0.055 : i % 2 === 0 ? 0.042 : 0.028;
    box(0.008, long, 0.002, i % 5 === 0 ? m.ink : m.faint, i * END / 5, -long / 2 - 0.002, 0.107, beam);
  }
  for (const [cm, x] of [["−20", -0.8], ["−10", -0.4], ["10", 0.4], ["20", 0.8]]) label(cm, x, -0.072, 0.107, beam, 0.066);
  label("cm", 1.02, -0.072, 0.107, beam, 0.06);
  rod(0.045, 0.2, "z", m.steel, 0, 0, -0.045, beam);
  rod(0.03, 0.02, "z", m.orange, 0, 0, 0.115, beam);
  box(0.06, 0.07, 0.03, m.anodized, ATTACH.x, ATTACH.y + 0.03, 0.13, beam);
  box(0.07, 0.2, 0.22, m.blue, -STOP - 0.035, TRACK + 0.1, 0, beam);
  for (const z of [-0.05, 0.05]) rod(0.035, 0.012, "x", m.anodized, -STOP - 0.001, TRACK + 0.13, z, beam);
  screw(-STOP - 0.035, TRACK + 0.04, 0.117, "z", beam, 0.014);
  const bumpers = [-1, 1].map(side => {
    const material = kit.own(new THREE.MeshStandardMaterial({ metalness: 0, roughness: 0.9 }));
    box(0.03, 0.14, 0.2, material, side * (STOP + 0.015), TRACK + 0.07, 0, beam);
    return material;
  });
  box(0.035, 0.16, 0.21, m.anodized, STOP + 0.048, TRACK + 0.08, 0, beam);

  // the ball: a band and a dot make its rolling seen
  const rolling = (parent, shell, marks) => {
    const g = group(parent, 0, TRACK + BALL, 0);
    mesh(new THREE.SphereGeometry(BALL, 40, 24), shell, 0, 0, 0, g);
    mesh(new THREE.TorusGeometry(BALL, 0.009, 8, 56), marks, 0, 0, 0, g).rotation.x = Math.PI / 2;
    mesh(new THREE.SphereGeometry(0.022, 16, 10), marks, 0, 0.6 * BALL, 0.79 * BALL, g);
    return g;
  };
  const ball = rolling(beam, m.orange, m.anodized);

  const ghost = group(kit.object, 0, PY, 0);
  box(2 * REACH, TRACK, 0.21, m.phantom, 0, TRACK / 2, 0, ghost);
  box(2 * REACH, 0.11, 0.012, m.phantom, 0, -0.055, 0.099, ghost);
  const ghostBall = rolling(ghost, m.phantom, m.phantom);

  const goal = triangle([[0, 0], [-0.045, -0.085], [0.045, -0.085]], m.target, 0, -0.12, 0.115, beam);
  const velocity = kit.arrow(kit.glyph(kit.plain("il")));
  const reading = box(0.022, 0.07, 0.012, m.reading, 0, TRACK + 2 * BALL + 0.055, 0, beam);        // the sensor's reading, over the ball

  // where the horn has to be for the rod to reach the beam: the branch that is horizontal with the beam level
  const linkage = alpha => {
    const x = ATTACH.x * Math.cos(alpha) + ATTACH.y * Math.sin(alpha), y = PY - ATTACH.x * Math.sin(alpha) + ATTACH.y * Math.cos(alpha);
    const dx = x - SERVO.x, dy = y - SERVO.y, d = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx) - Math.acos(clamp((HORN * HORN + d * d - LINK * LINK) / (2 * HORN * d), -1, 1));
    const px = SERVO.x + HORN * Math.cos(angle), py = SERVO.y + HORN * Math.sin(angle);
    horn.rotation.z = angle;
    span(link, px, py, x, y);
    ends[0].position.set(px, py, 0.165);
    ends[1].position.set(x, y, 0.165);
  };
  const place = (g, x) => {
    const at = clamp(num(x), -BEAM.xMax, BEAM.xMax) * UNITS;
    g.position.x = at;
    g.rotation.z = -at / BALL;
  };
  linkage(0);

  return (frame, options, colors) => {
    const alpha = num(frame.alpha), x = num(frame.x), other = options.ghost;
    beam.rotation.z = -alpha;
    linkage(alpha);
    place(ball, x);

    ghost.visible = !!other && Number.isFinite(other.alpha) && Number.isFinite(other.x);
    if (ghost.visible) {
      ghost.rotation.z = -other.alpha;
      place(ghostBall, other.x);
    }
    goal.visible = Number.isFinite(frame.ref);
    if (goal.visible) goal.position.x = clamp(frame.ref, -BEAM.xMax, BEAM.xMax) * UNITS;

    bumpers.forEach((material, i) => material.color.set(Math.abs(x) >= BEAM.xMax - 1e-9 && (x > 0) === (i === 1) ? colors.bad : m.rubber.color));
    reading.visible = Number.isFinite(frame.a0);
    if (reading.visible) reading.position.x = clamp(frame.a0, -BEAM.xMax, BEAM.xMax) * UNITS;
    const local = ball.position.x, up = TRACK + 2 * BALL + 0.14, c = Math.cos(alpha), s = Math.sin(alpha);
    const v = num(frame.v), way = Math.sign(v);
    velocity(local * c + up * s, PY - local * s + up * c, way * c, -way * s, options.forces ? Math.min(0.5, 2.5 * Math.abs(v)) : 0);
    lamp(colors, Math.abs(num(frame.u)) > 1);
  };
}

// ---- M7: the robot on two wheels, seen from the side ----
function buildRobot(THREE, kit) {
  const { materials: m, mesh, group, box, rod, screw, tube, triangle } = kit;
  const UNITS = 5, R = ROBOT.r * UNITS, FLOOR = -0.66, AXLE = FLOOR + R, VIEW = 1.17;     // UNITS per metre
  kit.base(FLOOR, -0.49, 0.45);

  // the floor's marks, on its front edge and across it
  const marks = Array.from({ length: 6 }, () => {
    const g = group(kit.object, 0, FLOOR, 0);
    const front = box(0.014, 0.05, 0.004, m.ink, 0, -0.026, 0.459, g), across = box(0.012, 0.003, 0.88, m.faint, 0, 0.002, -0.01, g);
    return { g, front, across };
  });

  // a plumb line behind the robot: the vertical its tilt is seen against
  for (let y = AXLE + 0.3; y < 0.9; y += 0.085) box(0.007, 0.048, 0.003, m.faint, 0, y, -0.42);

  const wheels = [];
  const wheel = (parent, z) => {
    const g = group(parent, 0, 0, z), face = Math.sign(z);
    mesh(new THREE.TorusGeometry(R - 0.033, 0.033, 14, 56), m.rubber, 0, 0, 0, g);
    mesh(new THREE.TorusGeometry(R - 0.064, 0.011, 8, 56), m.aluminium, 0, 0, face * 0.012, g);
    for (let i = 0; i < 5; i++) {
      const a = i * 2 * Math.PI / 5, spoke = box(R - 0.065, 0.026, 0.022, m.aluminium, (R - 0.065) / 2 * Math.cos(a), (R - 0.065) / 2 * Math.sin(a), face * 0.012, g);
      spoke.rotation.z = a;
    }
    rod(0.045, 0.06, "z", m.anodized, 0, 0, face * 0.012, g);
    rod(0.02, 0.01, "z", m.orange, 0, 0, face * 0.047, g);
    box(0.016, 0.05, 0.004, m.orange, 0, R - 0.033, face * 0.034, g);        // a mark on the tyre: the turning is seen
    wheels.push(g);
    return g;
  };

  const robot = group(kit.object, 0, AXLE, 0), body = group(robot);
  // the gearmotors and their mount at the axle
  for (const side of [-1, 1]) {
    rod(0.02, 0.34, "z", m.steel, 0, 0, side * 0.17, body);
    rod(0.085, 0.14, "z", m.aluminium, 0, 0, side * 0.085, body, 36);
    rod(0.088, 0.02, "z", m.blue, 0, 0, side * 0.03, body, 36);
  }
  box(0.3, 0.05, 0.32, m.anodized, 0, 0.11, 0, body);
  // three decks on four standoffs: the battery, the controller with the sensor, the top with its bumpers
  for (const [y, material] of [[0.29, m.deck], [0.65, m.deck], [1.01, m.anodized]]) {
    box(0.46, 0.035, 0.34, material, 0, y, 0, body);
    for (const x of [-0.18, 0.18]) screw(x, y + 0.024, 0.13, "y", body);
  }
  for (const x of [-0.18, 0.18]) for (const z of [-0.13, 0.13]) {
    rod(0.018, 0.9, "y", m.steel, x, 0.565, z, body, 16);
    for (const y of [0.33, 0.69, 0.97]) rod(0.028, 0.03, "y", m.aluminium, x, y, z, body, 6);
  }
  box(0.14, 0.12, 0.2, m.anodized, 0, 0.19, 0, body);
  box(0.28, 0.19, 0.22, m.blue, 0, 0.404, 0, body);
  box(0.05, 0.19, 0.226, m.orange, -0.07, 0.404, 0, body);
  box(0.32, 0.018, 0.25, m.green, 0, 0.715, 0, body);
  box(0.11, 0.05, 0.1, m.rubber, -0.06, 0.748, 0.02, body);
  box(0.07, 0.03, 0.07, m.anodized, 0.08, 0.74, 0.06, body);
  for (let i = 0; i < 5; i++) box(0.018, 0.045, 0.02, m.aluminium, -0.1 + i * 0.05, 0.745, 0.115, body);
  const lampMaterial = kit.own(new THREE.MeshBasicMaterial({ toneMapped: false }));
  rod(0.018, 0.012, "z", lampMaterial, 0.13, 0.72, 0.132, body);
  for (const side of [-1, 1]) rod(0.028, 0.3, "z", m.rubber, side * 0.235, 1.01, 0, body);
  rod(0.028, 0.14, "y", m.aluminium, 0, 1.075, 0, body);
  rod(0.05, 0.02, "y", m.orange, 0, 1.15, 0, body);
  tube([[0.13, 0.4, 0.1], [0.215, 0.52, 0.13], [0.12, 0.7, 0.13]], 0.012, m.orange, body);
  tube([[-0.14, 0.31, 0.1], [-0.22, 0.2, 0.14], [-0.05, 0.03, 0.15]], 0.012, m.rubber, body);
  wheel(robot, -0.27);
  wheel(robot, 0.27);

  const ghost = group(kit.object, 0, AXLE, -0.002), ghostBody = group(ghost);
  for (const y of [0.29, 0.65, 1.01]) box(0.46, 0.035, 0.34, m.phantom, 0, y, 0, ghostBody);
  for (const x of [-0.18, 0.18]) rod(0.018, 0.9, "y", m.phantom, x, 0.565, 0.13, ghostBody, 16);
  box(0.28, 0.19, 0.22, m.phantom, 0, 0.404, 0, ghostBody);
  const ghostWheel = group(ghost, 0, 0, 0.268);
  mesh(new THREE.TorusGeometry(R - 0.033, 0.033, 10, 48), m.phantom, 0, 0, 0, ghostWheel);
  box(0.016, 0.05, 0.004, m.phantom, 0, R - 0.033, 0.034, ghostWheel);
  box(R * 1.5, 0.022, 0.022, m.phantom, 0, 0, 0, ghostWheel);

  // the reference: a flag standing behind the robot, or an arrow at the edge it is beyond
  const flag = group(kit.object, 0, FLOOR, -0.4);
  rod(0.011, 0.46, "y", m.target, 0, 0.23, 0, flag, 12);
  triangle([[0, 0], [0.16, -0.055], [0, -0.11]], m.target, 0, 0.46, 0, flag);
  const chevron = [[0.08, 0], [-0.03, 0.065], [-0.03, -0.065]];
  const beyond = triangle(chevron, m.target, 0, FLOOR + 0.12, 0.45), ghostBeyond = triangle(chevron, m.faint, 0, AXLE + 0.45, 0.45);
  // a chevron at the edge, towards what is at `offset` units from the axle, out of the view
  const edge = (mark, offset, visible) => {
    mark.visible = visible;
    if (!visible) return;
    mark.position.x = Math.sign(offset) * 1.2;
    mark.rotation.z = offset > 0 ? 0 : Math.PI;
  };
  const gravity = kit.curved(kit.glyph(kit.plain("margin")), 0.42), tipping = kit.curved(kit.glyph(kit.plain("il")), 0.9);
  const driving = kit.arrow(kit.glyph(kit.plain("lg")));
  // the accelerometer's tilt, a2: a mark over the body
  const reading = group(kit.object, 0, AXLE, 0);
  triangle([[0, 1.2], [-0.045, 1.29], [0.045, 1.29]], m.reading, 0, 0, 0.2, reading);

  return (frame, options, colors) => {
    const x = num(frame.x), th = num(frame.th), other = options.ghost, travel = x * UNITS;
    body.rotation.z = -th;
    for (const g of wheels) g.rotation.z = -x / ROBOT.r;

    const step = 0.1 * UNITS, first = Math.ceil((travel - VIEW) / step);
    marks.forEach((mark, i) => {
      const k = first + i, at = k * step - travel, long = k % 5 === 0;
      mark.g.visible = at <= VIEW;
      mark.g.position.x = at;
      mark.front.material = long ? m.blue : m.ink;
      mark.across.material = long ? m.blue : m.faint;
    });

    const compared = !!other && Number.isFinite(other.th) && Number.isFinite(other.x), gap = compared ? (other.x - x) * UNITS : NaN;
    ghost.visible = compared && Math.abs(gap) <= 1.1;
    edge(ghostBeyond, gap, compared && !ghost.visible);
    if (ghost.visible) {
      ghost.position.x = gap;
      ghostBody.rotation.z = -other.th;
      ghostWheel.rotation.z = -other.x / ROBOT.r;
    }
    const target = Number.isFinite(frame.ref_x) ? (frame.ref_x - x) * UNITS : NaN;
    flag.visible = Math.abs(target) <= VIEW;
    if (flag.visible) flag.position.x = target;
    edge(beyond, target, Math.abs(target) > VIEW);

    reading.visible = Number.isFinite(frame.a2);
    if (reading.visible) reading.rotation.z = -frame.a2;
    // gravity's torque pushes the way the body already leans
    gravity(0, AXLE, Math.PI / 2 - th, options.forces ? clamp(-1.6 * Math.sin(th), -1.2, 1.2) : 0);
    tipping(0, AXLE, Math.PI / 2 - th, options.forces ? clamp(-LOOKAHEAD * num(frame.om), -1.2, 1.2) : 0);
    const v = num(frame.v);
    driving(0, FLOOR - 0.14, Math.sign(v), 0, options.forces ? Math.min(0.7, 1.5 * Math.abs(v)) : 0, 0.5);
    lampMaterial.color.set(Math.abs(num(frame.u1)) > 1 ? colors.bad : colors.lg);
  };
}

// ---- M8: the drone, held by its middle on the seesaw or free in the vertical plane ----
function buildDrone(THREE, kit) {
  const { materials: m, mesh, group, box, rod, screw, tube, ring, triangle, label } = kit;
  const TOP = -0.78, PIVOT = 0.02, ARM = 0.9, PROP = 0.3, MOTOR = 0.135;            // the seesaw: ARM units are the plant's L
  const UNITS = 1.45, ZERO = -0.76, SMALL = DRONE.L * UNITS / ARM;                    // the plane: UNITS per metre, ZERO the height z = 0
  const blade = kit.own(new THREE.SphereGeometry(1, 20, 10));
  // The drone, built at the seesaw's size: the bar, a motor and its propeller at each end, the electronics at the middle
  const drone = parent => {
    const body = group(parent);
    box(2 * ARM, 0.055, 0.09, m.anodized, 0, 0, 0, body);
    box(2 * ARM - 0.1, 0.012, 0.094, m.aluminium, 0, 0, 0, body);
    box(0.3, 0.12, 0.14, m.deck, 0, 0.002, 0, body);
    box(0.24, 0.035, 0.145, m.blue, 0, 0.078, 0, body);
    box(0.09, 0.028, 0.09, m.green, -0.02, 0.108, 0, body);
    for (const x of [-0.11, 0.11]) screw(x, -0.03, 0.076, "z", body, 0.015);
    const discs = [];
    const rotors = [-1, 1].map((side, i) => {
      const x = side * ARM, color = i === 0 ? m.teal : m.green;
      rod(0.068, 0.11, "y", m.aluminium, x, 0.03, 0, body);
      rod(0.074, 0.028, "y", color, x, 0.062, 0, body);
      rod(0.05, 0.035, "y", m.rubber, x, -0.035, 0, body);
      rod(0.014, 0.08, "y", m.steel, x, 0.11, 0, body);
      tube([[0.14 * side, -0.035, 0.04], [0.5 * side, -0.04, 0.05], [x - 0.09 * side, -0.02, 0.045]], 0.01, color, body);
      const rotor = group(body, x, MOTOR, 0);
      for (const turn of [0, Math.PI]) {
        const half = group(rotor);
        half.rotation.y = turn;
        const leaf = new THREE.Mesh(blade, color);
        leaf.position.x = PROP / 2;
        leaf.scale.set(PROP / 2, 0.007, 0.038);
        leaf.rotation.x = 0.3;
        half.add(leaf);
      }
      rod(0.034, 0.032, "y", m.anodized, 0, 0, 0, rotor);
      mesh(new THREE.SphereGeometry(0.024, 18, 10), m.aluminium, 0, 0.018, 0, rotor);
      // the disc the blades sweep, seen only while there is thrust
      const material = kit.flat((c, mix) => mix(i === 0 ? "il" : "lg", "muted", 0.35),{ transparent: true, opacity: 0, depthWrite: false });
      const disc = rod(PROP, 0.012, "y", material, x, MOTOR, 0, body, 48);
      discs.push(disc);
      return rotor;
    });
    return { body, rotors, discs };
  };
  // Its see-through copy, without the discs
  const phantom = parent => {
    const copy = drone(parent);
    for (const disc of copy.discs) disc.removeFromParent();
    copy.body.traverse(part => { if (part.isMesh) part.material = m.phantom; });
    return copy;
  };

  // ---- the seesaw ----
  const seesaw = group();
  {
    const stand = group(seesaw);
    const part = (w, h, d, material, x, y, z) => box(w, h, d, material, x, y, z, stand);
    for (const z of [-0.096, 0.096]) {
      part(0.11, PIVOT - TOP, 0.026, m.aluminium, 0, (PIVOT + TOP) / 2, z);
      rod(0.055, 0.026, "z", m.aluminium, 0, PIVOT, z, stand);
    }
    part(0.1, 0.34, 0.165, m.anodized, 0, TOP + 0.17, 0);
    part(0.5, 0.045, 0.36, m.anodized, 0, TOP + 0.022, 0);
    for (const x of [-0.19, 0.19]) for (const z of [-0.12, 0.12]) screw(x, TOP + 0.052, z, "y", stand);
    rod(0.024, 0.25, "z", m.steel, 0, PIVOT, 0, stand);
    screw(0, PIVOT, 0.133, "z", stand, 0.035);
    // the angle scales, behind each end of the bar: ticks every 10° to the stops
    for (const side of [-1, 1]) {
      const middle = side > 0 ? 0 : Math.PI;
      ring(0.56, 0.72, middle - DRONE.stop - 4 * degree, middle + DRONE.stop + 4 * degree, 0.022, m.dial, 0, PIVOT, -0.2, stand);
      for (let d = -40; d <= 40; d += 10) {
        const a = middle + d * degree, long = d === 0 ? 0.085 : d % 20 === 0 ? 0.062 : 0.038, r = 0.71 - long / 2;
        const tick = part(long, d === 0 ? 0.011 : 0.007, 0.002, d % 20 === 0 ? m.ink : m.faint, r * Math.cos(a), PIVOT + r * Math.sin(a), -0.176);
        tick.rotation.z = a;
      }
      for (const d of [-30, 0, 30]) label(`${Math.abs(d)}°`, side * 0.595 * Math.cos(d * degree), PIVOT + 0.595 * Math.sin(d * degree) - (d === 0 ? 0.062 : 0), -0.174, stand, 0.052);
      part(0.56, 0.035, 0.02, m.anodized, side * 0.3, PIVOT, -0.215);
      screw(side * 0.585, PIVOT + 0.042, -0.17, "z", stand, 0.012);
    }
    // the stops: rubber posts the bar touches at ±stop
    const R = 0.46, BUMPER = 0.035, BAR = 0.0275, c = Math.cos(DRONE.stop), s = Math.sin(DRONE.stop);
    const x = R * c - (BAR + BUMPER) * s, y = R * s + (BAR + BUMPER) * c;
    seesaw.userData.bumpers = [-1, 1].map(side => {
      const material = kit.own(new THREE.MeshStandardMaterial({ metalness: 0, roughness: 0.9 }));
      const strut = part(Math.hypot(x, y - 0.3), 0.04, 0.025, m.aluminium, side * x / 2, PIVOT - (y + 0.3) / 2, -0.135);
      strut.rotation.z = -side * Math.atan2(y - 0.3, x);
      rod(BUMPER, 0.19, "z", material, side * x, PIVOT - y, -0.055, stand);
      screw(side * x, PIVOT - y, 0.045, "z", stand, 0.014);
      return material;
    });
  }
  const lamp = kit.driver(-0.82, TOP, -0.05, seesaw);
  kit.base(TOP);
  tube([[0, PIVOT - 0.04, -0.12], [-0.09, -0.3, -0.16], [-0.12, TOP + 0.07, -0.2], [-0.62, TOP + 0.08, -0.12]], 0.014, m.blue, seesaw);
  const goalArm = group(seesaw, 0, PIVOT, -0.172);
  triangle([[0.73, 0], [0.82, 0.042], [0.82, -0.042]], m.target, 0, 0, 0, goalArm);

  const held = group(seesaw, 0, PIVOT, 0), live = drone(held);
  const ghostHeld = group(seesaw, 0, PIVOT, -0.002), ghostLive = phantom(ghostHeld);

  // ---- the plane: the floor is the deck; the limits of the travel and the ceiling are dashed, with a height scale on the left ----
  const plane = group();
  const right = DRONE.xMax * UNITS, ceiling = ZERO + DRONE.zMax * UNITS;
  for (const side of [-1, 1]) for (let y = ZERO + 0.04; y < ceiling; y += 0.13) box(0.008, 0.07, 0.004, m.faint, side * right, y, -0.1, plane);
  for (let x = -right + 0.04; x < right; x += 0.13) box(0.07, 0.008, 0.004, m.faint, x, ceiling, -0.1, plane);
  box(0.035, ceiling - TOP, 0.035, m.aluminium, -1.08, (ceiling + TOP) / 2, -0.12, plane);
  box(0.16, 0.035, 0.14, m.anodized, -1.08, TOP + 0.017, -0.12, plane);
  for (let i = 0; i <= 6; i++) box(i % 5 === 0 ? 0.09 : 0.055, 0.008, 0.004, i % 5 === 0 ? m.ink : m.faint, -1.04, ZERO + i * 0.2 * UNITS, -0.1, plane);
  label("0", -1.19, ZERO + 0.02, -0.1, plane);
  label("1 m", -1.21, ZERO + UNITS, -0.1, plane);
  for (let i = -3; i <= 3; i++) box(0.01, 0.045, 0.004, i === 0 || Math.abs(i) === 3 ? m.ink : m.faint, i * 0.2 * UNITS, TOP - 0.035, 0.278, plane);
  const flying = group(plane), liveSmall = drone(flying);
  const ghostFlying = group(plane, 0, 0, -0.002), ghostSmall = phantom(ghostFlying);
  for (const g of [flying, ghostFlying]) g.scale.setScalar(SMALL);
  flying.position.y = ghostFlying.position.y = ZERO + 0.6 * UNITS;
  const goalX = group(plane, 0, 0, -0.11);
  for (let y = ZERO; y < ceiling - 0.05; y += 0.11) box(0.008, 0.05, 0.003, m.target, 0, y + 0.025, 0, goalX);
  triangle([[0, 0], [-0.05, -0.08], [0.05, -0.08]], m.target, 0, TOP - 0.002, 0.392, goalX);
  // the angle's target in flight: a dashed line through the vehicle's middle, in front of it
  const goalTilt = group(plane);
  for (let i = -6; i <= 6; i++) box(0.035, 0.01, 0.003, m.target, i * 0.063, 0, 0, goalTilt);

  const thrusts = ["il", "lg"].map(color => kit.arrow(kit.glyph(kit.plain(color))));
  const spinning = kit.curved(kit.glyph(kit.plain("margin")), 0.4);
  // the angle's reading, a0, drawn over the bar
  const goalRead = group(seesaw, 0, PIVOT, 0.2);
  triangle([[0.7, 0], [0.62, 0.042], [0.62, -0.042]], m.reading, 0, 0, 0, goalRead);
  plane.visible = false;

  const spin = (model, frame) => [frame.spin1, frame.spin2].forEach((angle, i) => {
    model.rotors[i].rotation.y = (i === 0 ? 1 : -1) * num(angle) + 0.35;
  });
  // where a frame puts the drone: the group, turned by −θ (θ > 0 lowers the right end)
  const place = (inPlane, hold, fly, frame) => {
    const g = inPlane ? fly : hold;
    g.rotation.z = -num(frame.theta);
    if (inPlane) g.position.set(num(frame.x) * UNITS, ZERO + num(frame.z) * UNITS, g.position.z);
    return g;
  };
  const free = frame => Number.isFinite(frame.x) && Number.isFinite(frame.z);

  return (frame, options, colors) => {
    const inPlane = free(frame), other = options.ghost;
    plane.visible = inPlane;
    seesaw.visible = !inPlane;
    const g = place(inPlane, held, flying, frame), model = inPlane ? liveSmall : live;
    spin(model, frame);
    [frame.thrust1, frame.thrust2].forEach((thrust, i) => {
      const disc = model.discs[i];
      disc.material.opacity = 0.22 * Math.sqrt(clamp(Math.abs(num(thrust)) / DRONE.Fmax, 0, 1));
      disc.visible = disc.material.opacity > 0.005;
    });

    const compared = !!other && Number.isFinite(other.theta) && free(other) === inPlane;
    ghostHeld.visible = ghostFlying.visible = compared;
    if (compared) {
      place(inPlane, ghostHeld, ghostFlying, other);
      spin(inPlane ? ghostSmall : ghostLive, other);
    }

    goalArm.visible = !inPlane && Number.isFinite(frame.ref_th);
    if (goalArm.visible) goalArm.rotation.z = -frame.ref_th;
    goalX.visible = inPlane && Number.isFinite(frame.ref_x);
    if (goalX.visible) goalX.position.x = clamp(frame.ref_x, -DRONE.xMax, DRONE.xMax) * UNITS;
    goalTilt.visible = inPlane && Number.isFinite(frame.ref_th);
    if (goalTilt.visible) {
      goalTilt.position.set(g.position.x, g.position.y, 0.1);
      goalTilt.rotation.z = -frame.ref_th;
    }

    const theta = num(frame.theta), c = Math.cos(theta), s = Math.sin(theta), scale = inPlane ? SMALL : 1;
    [frame.thrust1, frame.thrust2].forEach((thrust, i) => {
      const side = i === 0 ? -1 : 1, x = side * ARM * scale, y = (MOTOR + 0.035) * scale, way = Math.sign(num(thrust));
      const length = options.forces ? Math.abs(num(thrust)) / DRONE.Fmax * (inPlane ? 0.4 : 0.55) : 0;
      thrusts[i](g.position.x + x * c + y * s, g.position.y - x * s + y * c, way * s, way * c, length);
    });
    // half the radius in the plane, where the drone is small
    spinning(g.position.x, g.position.y, Math.PI / 2 - theta, options.forces ? clamp(-LOOKAHEAD * num(frame.omega), -1.2, 1.2) : 0, inPlane ? 0.5 : 1);
    goalRead.visible = !inPlane && Number.isFinite(frame.a0);
    if (goalRead.visible) goalRead.rotation.z = -frame.a0;
    seesaw.userData.bumpers.forEach((material, i) => material.color.set(!inPlane && (i === 1 ? theta : -theta) >= DRONE.stop - 1e-9 ? colors.bad : m.rubber.color));
    lamp(colors, Math.max(Math.abs(num(frame.u1)), Math.abs(num(frame.u2))) > 1);
  };
}
