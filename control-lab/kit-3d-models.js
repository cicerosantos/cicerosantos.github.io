// The 3D models of the virtual kit's bench, with no page and no renderer in them: buildModel(THREE, module) → { object, update(frame, options, colors), dispose() }.
// M5, the aeropendulum, is here; the other modules are in kit-3d-others.js. The view (kit-3d-view.js) owns the scene, the lights, the camera and the loop.
//
// The volume: centred on the origin, about 2.4 wide × 1.8 high, y up, z towards the viewer; the arm moves in the plane XY. The camera frames at least 2.8 × 2.25.
// M5: the pivot at PIVOT, the arm LENGTH long (the model's 0.25 m), the tip at PIVOT + LENGTH·(sin θ, −cos θ). The propeller's shaft is tangent to the tip's
// circle, on the side the thrust points; the disc holds the arm's line and the z axis, so from the front it is seen edge on.
//
// update reads frame { theta, omega, rotor, spin, ref, stop, saturated, held } (SI units; the angles in rad) and options { ghost, forces, interactive, mass,
// ghostMass, Fmax }. colors are the site's variables as hex: every material is one of them or a mix of two. The propeller's turning is an illustration (no RPM
// in the model): its phase is SPIN·spin, spin being the integral of rotor over time (zero when the frame has none), so it neither jumps nor turns back when
// the rotor slows down. ghostMass (kg) is the compared run's tip; without it, the mass of this one.
//
// With options.forces, as in kit-3d-flat.js: the thrust F = Fmax·w·|w| at the tip (--lg, along the tangent) and the whole weight at the centre of mass of tip
// and rod (--muted, down), FORCE units per newton, both cut at the frame's edge; around the pivot: the gravity's torque (--margin, short radius, towards
// hanging) and the velocity (--il, long radius, from the arm to where it would be in LOOKAHEAD seconds at this speed), a ring on the arm where one is zero.
// The arrows, the arcs, the target's line and the scale's numbers are drawn over the hardware with a halo of the background; arrows, arcs and target have
// their symbol beside them.
import { DEFAULTS, G0 } from "./m5-plant.js";
import { buildOther } from "./kit-3d-others.js";

const PIVOT = Object.freeze({ x: -0.48, y: 0.58 });
const LENGTH = 1.25;
const PROP = 0.27;                    // the propeller's radius
const SPIN = 23;                      // rad/s of drawn turning at rotor = 1: below what 50 frames per second would alias
const FORCE = 0.8;                    // units per newton
const LOOKAHEAD = 0.15;               // s
const FRAME = Object.freeze({ x: 1.36, y: 1.11 });          // the arrows end inside this
const BASE_TOP = -0.98;

const num = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// The point at radius r and angle a (from the downward vertical, as θ), from the pivot
const around = (r, a) => [r * Math.sin(a), -r * Math.cos(a)];

export function buildModel(THREE, module) {
  return module === "M5" ? buildAeropendulum(THREE) : buildOther(THREE, module);
}

function buildAeropendulum(THREE) {
  const object = new THREE.Group(), owned = [], painted = [], labels = [];
  const own = thing => { owned.push(thing); return thing; };

  // Materials: each one keeps its recipe over the site's colours, applied when they change
  const paintedMaterial = (material, recipe) => { painted.push({ material, recipe }); return own(material); };
  const solid = (recipe, metalness, roughness) => paintedMaterial(new THREE.MeshStandardMaterial({ metalness, roughness }), recipe);
  const flat = (recipe, more = {}) => paintedMaterial(new THREE.MeshBasicMaterial({ toneMapped: false, side: THREE.DoubleSide, ...more }), recipe);
  const glyph = (recipe, more = {}) => flat(recipe, { depthTest: false, depthWrite: false, transparent: true, ...more });   // drawn over the hardware
  const pure = name => (c, mix) => mix(name, name, 0);          // a site's colour as it is
  const soft = (c, mix) => (c.dark ? mix("bg", "muted", 0.22) : mix("text", "bg", 0.06));      // the rubber's colour
  const aluminium = solid((c, mix) => (c.dark ? mix("muted", "text", 0.45) : mix("muted", "bg", 0.45)), 0.55, 0.34);
  const steel = solid((c, mix) => mix("muted", "text", 0.2), 0.6, 0.3);
  const anodized = solid((c, mix) => (c.dark ? mix("bg", "muted", 0.5) : mix("text", "muted", 0.3)), 0.45, 0.42);
  const rubber = solid(soft, 0, 0.92), bumperLow = solid(soft, 0, 0.92), bumperHigh = solid(soft, 0, 0.92);
  const deck = solid((c, mix) => (c.dark ? mix("bg", "muted", 0.34) : mix("muted", "bg", 0.62)), 0.3, 0.55);
  const dial = solid((c, mix) => (c.dark ? mix("bg", "muted", 0.16) : mix("bg", "muted", 0.08)), 0, 0.85);
  const blue = solid(pure("vout"), 0.35, 0.4);
  const orange = solid(pure("margin"), 0.15, 0.45);
  const green = solid(pure("lg"), 0, 0.5);
  const lamp = paintedMaterial(new THREE.MeshBasicMaterial({ toneMapped: false }), pure("lg"));
  const ink = flat(pure("text"));
  const halo = glyph(pure("bg"));
  const faint = flat((c, mix) => mix("muted", "bg", 0.15));

  const mesh = (geometry, material, x = 0, y = 0, z = 0, parent = object) => {
    const m = new THREE.Mesh(own(geometry), material);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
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
    return mesh(new THREE.TubeGeometry(curve, 72, radius, 8, false), material, 0, 0, 0, parent);
  };
  // A plate between the radii r0 and r1 and the angles a0 and a1, seen from the front, from z to z + depth
  const sector = (r0, r1, a0, a1, depth, material, z, parent) => {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, r1, a0 - Math.PI / 2, a1 - Math.PI / 2, false);
    shape.absarc(0, 0, r0, a1 - Math.PI / 2, a0 - Math.PI / 2, true);
    shape.closePath();
    return mesh(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 64 }), material, 0, 0, z, parent);
  };

  // A symbol or a number on a canvas with a halo: the parameters of a material drawn over the hardware (null with no page)
  function written(text, recipe, edge) {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = 192; canvas.height = 96;
    const texture = own(new THREE.CanvasTexture(canvas));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    labels.push({ canvas, texture, text, recipe, edge });
    return { map: texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
  }
  // A symbol facing the camera; the returned function puts it at (x, y), inside the frame, or hides it (no arguments)
  const symbol = (text, recipe) => {
    const material = written(text, recipe, pure("bg"));
    if (!material) return () => {};
    const sprite = new THREE.Sprite(own(new THREE.SpriteMaterial(material)));
    sprite.scale.set(0.24, 0.12, 1);
    sprite.renderOrder = 14;
    object.add(sprite);
    return (x, y) => {
      sprite.visible = x !== undefined;
      if (sprite.visible) sprite.position.set(clamp(x, 0.08 - FRAME.x, FRAME.x - 0.08), clamp(y, 0.05 - FRAME.y, FRAME.y - 0.05), 0);
    };
  };

  // ---- the base: a deck on four rubber feet, with the brand's two stripes on its front edge ----
  box(2.4, 0.075, 0.76, deck, 0, BASE_TOP - 0.0375, -0.11);
  box(2.4, 0.016, 0.012, anodized, 0, BASE_TOP - 0.068, 0.272);
  box(0.34, 0.022, 0.012, blue, -0.93, BASE_TOP - 0.033, 0.273);
  box(0.12, 0.022, 0.012, orange, -0.68, BASE_TOP - 0.033, 0.273);
  for (const x of [-1.08, 1.08]) for (const z of [-0.41, 0.18]) {
    rod(0.07, 0.04, "y", rubber, x, BASE_TOP - 0.094, z);
    screw(x, BASE_TOP + 0.005, z, "y");
  }

  // ---- the frame behind the plane of motion: an extruded post on a flange, and a brace ----
  const POST_Z = -0.39, top = 0.87;
  box(0.11, top - BASE_TOP, 0.09, aluminium, PIVOT.x, (top + BASE_TOP) / 2, POST_Z);
  for (const dx of [-0.026, 0.026]) box(0.012, top - BASE_TOP - 0.02, 0.004, anodized, PIVOT.x + dx, (top + BASE_TOP) / 2, POST_Z + 0.047);
  box(0.125, 0.018, 0.105, anodized, PIVOT.x, top + 0.008, POST_Z);
  box(0.34, 0.035, 0.25, anodized, PIVOT.x, BASE_TOP + 0.017, POST_Z);
  for (const x of [-0.13, 0.13]) for (const z of [-0.08, 0.08]) screw(PIVOT.x + x, BASE_TOP + 0.041, POST_Z + z, "y");
  const braceFrom = [PIVOT.x - 0.02, -0.22], braceTo = [PIVOT.x - 0.5, BASE_TOP + 0.025];
  const brace = box(Math.hypot(braceTo[0] - braceFrom[0], braceTo[1] - braceFrom[1]), 0.05, 0.035, aluminium,
    (braceFrom[0] + braceTo[0]) / 2, (braceFrom[1] + braceTo[1]) / 2, POST_Z - 0.02);
  brace.rotation.z = Math.atan2(braceFrom[1] - braceTo[1], braceFrom[0] - braceTo[0]);
  box(0.13, 0.03, 0.09, anodized, braceTo[0], BASE_TOP + 0.014, POST_Z - 0.02);
  screw(braceTo[0] - 0.035, BASE_TOP + 0.035, POST_Z - 0.02, "y");

  // ---- the pivot's side: bearing block and shaft, the angle scale, the stops, the encoder ----
  const pivot = new THREE.Group();
  pivot.position.set(PIVOT.x, PIVOT.y, 0);
  object.add(pivot);

  box(0.21, 0.21, 0.13, anodized, 0, 0, -0.28, pivot);
  for (const x of [-0.075, 0.075]) for (const y of [-0.075, 0.075]) screw(x, y, -0.21, "z", pivot, 0.015);
  rod(0.07, 0.03, "z", steel, 0, 0, -0.2, pivot);
  rod(0.028, 0.5, "z", steel, 0, 0, -0.14, pivot);

  // the scale: a plate from −21° to 106°, ticks every 5° from −15° to 100°, longer every 15° and 30°
  const DIAL_Z = -0.18, SURFACE = DIAL_Z + 0.027, degree = Math.PI / 180;
  sector(0.6, 0.945, -21 * degree, 106 * degree, 0.025, dial, DIAL_Z, pivot);
  sector(0.937, 0.95, -21 * degree, 106 * degree, 0.028, aluminium, DIAL_Z, pivot);
  sector(0.6, 0.61, -21 * degree, 106 * degree, 0.028, aluminium, DIAL_Z, pivot);
  for (let d = -15; d <= 100; d += 5) {
    const long = d % 30 === 0 ? 0.105 : d % 15 === 0 ? 0.08 : 0.042, mid = 0.92 - long / 2, [x, y] = around(mid, d * degree);
    const tick = box(d % 15 === 0 ? 0.01 : 0.006, long, 0.002, d % 15 === 0 ? ink : faint, x, y, SURFACE, pivot);
    tick.rotation.z = d * degree;
  }
  for (const d of [0, 30, 60, 90]) {                 // drawn over the arm, which would hide the number it points at
    const material = written(`${d}°`, pure("text"), () => dial.color);
    if (!material) break;
    const [x, y] = around(0.725, d * degree);
    mesh(new THREE.PlaneGeometry(0.26, 0.13), own(new THREE.MeshBasicMaterial(material)), x, y, SURFACE + 0.002, pivot).renderOrder = 7;
  }
  // the scale's holders: two standoffs to the post and a strut to its middle
  for (const r of [0.66, 0.88]) rod(0.02, DIAL_Z - POST_Z, "z", steel, 0, -r, (DIAL_Z + POST_Z) / 2, pivot);
  const [sx, sy] = around(0.78, 66 * degree);
  const strut = box(0.78, 0.04, 0.025, anodized, sx / 2, sy / 2, -0.29, pivot);
  strut.rotation.z = Math.atan2(sy, sx);
  rod(0.018, DIAL_Z + 0.29, "z", steel, sx, sy, (DIAL_Z - 0.29) / 2, pivot);
  for (const a of [-12, 46, 98]) { const [x, y] = around(0.635, a * degree); screw(x, y, SURFACE + 0.004, "z", pivot, 0.012); }
  // the hanging vertical, θ = 0
  for (let r = 0.14; r < 0.57; r += 0.065) box(0.007, 0.038, 0.003, faint, 0, -r, -0.1, pivot);

  // the stops: rubber posts the rod touches at thetaMin and at thetaMax
  const STOP_R = 0.34, ROD = 0.024, BUMPER = 0.033, touch = Math.asin((ROD + BUMPER) / STOP_R);
  for (const [a, material] of [[DEFAULTS.thetaMin - touch, bumperLow], [DEFAULTS.thetaMax + touch, bumperHigh]]) {
    const [x, y] = around(STOP_R, a);
    const holder = box(STOP_R, 0.052, 0.028, aluminium, x / 2, y / 2, -0.11, pivot);
    holder.rotation.z = Math.atan2(y, x);
    rod(BUMPER, 0.14, "z", material, x, y, -0.035, pivot);
    rod(BUMPER * 0.72, 0.014, "z", orange, x, y, 0.04, pivot);
    screw(x, y, 0.052, "z", pivot, 0.013);
  }

  // the encoder, held in front of the shaft's end by a bracket from the top of the post
  box(0.085, 0.055, 0.6, aluminium, 0, 0.247, -0.12, pivot);
  box(0.085, 0.24, 0.03, aluminium, 0, 0.155, 0.165, pivot);
  screw(0, 0.247, 0.186, "z", pivot, 0.016);
  rod(0.108, 0.055, "z", blue, 0, 0, 0.128, pivot, 40);
  rod(0.078, 0.008, "z", green, 0, 0, 0.159, pivot, 40);
  box(0.05, 0.05, 0.012, rubber, 0, 0, 0.168, pivot);
  for (const a of [45, 135, 225, 315]) { const [x, y] = around(0.087, a * degree); screw(x, y, 0.158, "z", pivot, 0.01); }

  // ---- the electronics box and the cables ----
  box(0.56, 0.17, 0.3, anodized, 0.79, BASE_TOP + 0.085, -0.02);
  box(0.52, 0.125, 0.012, deck, 0.79, BASE_TOP + 0.088, 0.136);
  box(0.56, 0.018, 0.31, blue, 0.79, BASE_TOP + 0.179, -0.02);
  box(0.035, 0.125, 0.006, orange, 0.56, BASE_TOP + 0.088, 0.144);
  rod(0.017, 0.012, "z", lamp, 0.66, BASE_TOP + 0.11, 0.147);
  for (let i = 0; i < 4; i++) {
    box(0.052, 0.052, 0.014, green, 0.79 + i * 0.062, BASE_TOP + 0.078, 0.147);
    screw(0.79 + i * 0.062, BASE_TOP + 0.078, 0.158, "z", object, 0.014);
  }
  tube([[PIVOT.x, PIVOT.y, 0.1], [PIVOT.x + 0.04, PIVOT.y + 0.23, 0.11], [PIVOT.x + 0.085, PIVOT.y + 0.2, -0.3], [PIVOT.x + 0.078, 0.2, -0.38],
    [PIVOT.x + 0.078, -0.82, -0.38], [PIVOT.x + 0.2, BASE_TOP + 0.025, -0.33], [0.2, BASE_TOP + 0.018, -0.2], [0.54, BASE_TOP + 0.07, -0.08]], 0.013, blue);
  tube([[PIVOT.x, PIVOT.y, -0.37], [PIVOT.x + 0.11, PIVOT.y - 0.08, -0.4], [PIVOT.x + 0.1, -0.2, -0.43], [PIVOT.x + 0.11, -0.84, -0.43],
    [PIVOT.x + 0.3, BASE_TOP + 0.02, -0.42], [0.3, BASE_TOP + 0.02, -0.3], [0.56, BASE_TOP + 0.09, -0.15]], 0.017, rubber);

  // ---- what swings: the clamp on the shaft, the rod and its wires, the motor and the propeller ----
  const arm = new THREE.Group();
  arm.position.set(PIVOT.x, PIVOT.y, 0);
  object.add(arm);
  rod(0.072, 0.09, "z", anodized, 0, 0, 0, arm);
  box(0.075, 0.1, 0.07, anodized, 0, -0.07, 0, arm);
  for (const y of [-0.048, -0.098]) screw(0, y, 0.04, "z", arm, 0.012);
  rod(ROD, LENGTH - 0.13, "y", aluminium, 0, -(LENGTH - 0.13) / 2 - 0.08, 0, arm);
  tube([[0, -0.03, 0.05], [-0.008, -0.2, 0.03], [-0.008, -0.65, 0.028], [-0.008, -1.1, 0.03], [-0.02, -LENGTH + 0.03, 0.06]], 0.007, orange, arm);
  tube([[0, -0.03, 0.05], [0.009, -0.2, 0.03], [0.009, -0.65, 0.028], [0.009, -1.1, 0.03], [0.005, -LENGTH + 0.03, 0.065]], 0.007, rubber, arm);
  for (const y of [-0.36, -0.66, -0.96]) rod(0.034, 0.016, "y", rubber, 0, y, 0.008, arm, 18);
  box(0.075, 0.05, 0.075, anodized, 0, -LENGTH + 0.08, 0, arm);
  screw(0, -LENGTH + 0.08, 0.043, "z", arm, 0.012);
  // the motor: its axis along the tangent (the arm's +x)
  rod(0.074, 0.022, "x", aluminium, -0.047, -LENGTH, 0, arm, 36);
  rod(0.064, 0.02, "x", rubber, -0.027, -LENGTH, 0, arm, 36);
  rod(0.076, 0.072, "x", anodized, 0.018, -LENGTH, 0, arm, 36);
  rod(0.078, 0.014, "x", blue, 0.012, -LENGTH, 0, arm, 36);
  rod(0.014, 0.06, "x", steel, 0.078, -LENGTH, 0, arm);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, slot = box(0.024, 0.018, 0.006, rubber, 0.037, -LENGTH + 0.075 * Math.cos(a), 0.075 * Math.sin(a), arm);
    slot.rotation.x = a - Math.PI / 2;
  }
  // the ballast under the motor, when the tip is heavier than the kit's
  const ballast = rod(0.048, 1, "y", solid((c, mix) => mix("margin", "text", 0.3), 0.6, 0.35), 0, -LENGTH - 0.09, 0, arm);
  ballast.name = "ballast";
  ballast.scale.y = 1e-4;                 // flat until update: the view measures the model to place its shadow
  ballast.visible = false;

  const rotor = new THREE.Group();
  rotor.name = "rotor";
  rotor.position.set(0.105, -LENGTH, 0);
  arm.add(rotor);
  const blade = own(bladeGeometry(THREE));
  for (const turn of [0, Math.PI]) {
    const m = new THREE.Mesh(blade, orange);
    m.rotation.x = turn;
    rotor.add(m);
  }
  rod(0.033, 0.036, "x", anodized, 0, 0, 0, rotor);
  const nose = mesh(new THREE.ConeGeometry(0.022, 0.045, 24), aluminium, 0.038, 0, 0, rotor);
  nose.rotation.z = -Math.PI / 2;
  // the disc the blades sweep, seen only while the rotor turns
  const sweep = glyph((c, mix) => mix("margin", "muted", 0.35), { depthTest: true, opacity: 0 });
  const disc = rod(PROP, 0.014, "x", sweep, 0.105, -LENGTH, 0, arm, 56);
  disc.name = "disc";

  // the compared run: the same swinging parts, see-through
  const phantom = flat((c, mix) => mix("muted", "text", 0.15), { transparent: true, opacity: 0.3, depthWrite: false });
  const ghost = arm.clone(true);
  ghost.position.z = -0.02;
  ghost.traverse(part => { if (part.isMesh) part.material = phantom; });
  ghost.getObjectByName("disc").removeFromParent();
  const ghostRotor = ghost.getObjectByName("rotor"), ghostBallast = ghost.getObjectByName("ballast");
  object.add(ghost);

  // ---- the indicators ----
  const arrow = (recipe, name) => {
    const group = new THREE.Group(), part = (material, radius, wide, high, order) => {
      const shaft = rod(radius, 1, "y", material, 0, 0, 0, group, 12), head = mesh(new THREE.ConeGeometry(wide, high, 20), material, 0, 0, 0, group);
      shaft.renderOrder = head.renderOrder = order;
      return { shaft, head };
    };
    const parts = [part(halo, 0.022, 0.052, 0.1, 10), part(glyph(recipe), 0.012, 0.035, 0.07, 11)];
    object.add(group);
    const mark = symbol(name, recipe);
    // from (x, y) towards (dx, dy), a unit vector, cut at the frame's edge
    return (x, y, dx, dy, length) => {
      const room = (p, d, edge) => (d > 1e-9 ? (edge - p) / d : d < -1e-9 ? (-edge - p) / d : Infinity);
      const l = Math.min(length, room(x, dx, FRAME.x), room(y, dy, FRAME.y));
      group.visible = l > 0.045;
      if (!group.visible) { mark(); return; }
      group.position.set(x, y, 0);
      group.rotation.z = Math.atan2(-dx, dy);
      for (const { shaft, head } of parts) {
        shaft.scale.y = Math.max(l - 0.06, 1e-3);
        shaft.position.y = shaft.scale.y / 2;
        head.position.y = l - 0.035;
      }
      mark(x + dx * (l + 0.085), y + dy * (l + 0.085));
    };
  };
  // An arc around the pivot from the angle `start`, with a head at its end
  const arc = (material, radius, width, order) => {
    const N = 40, geometry = own(new THREE.BufferGeometry()), position = new THREE.BufferAttribute(new Float32Array((N + 1) * 6 + 9), 3), index = [];
    for (let i = 0; i < N; i++) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3);
    index.push(2 * N + 2, 2 * N + 3, 2 * N + 4);
    geometry.setAttribute("position", position);
    geometry.setIndex(index);
    const line = new THREE.Mesh(geometry, material);
    line.frustumCulled = false;
    line.renderOrder = order;
    pivot.add(line);
    return (start, turn) => {
      const head = 0.055 / radius;
      line.visible = Math.abs(turn) > head * 1.15;
      if (!line.visible) return;
      const end = start + turn - Math.sign(turn) * head;
      for (let i = 0; i <= N; i++) {
        const a = start + (end - start) * i / N;
        for (const [k, r] of [[0, radius - width / 2], [1, radius + width / 2]]) position.setXYZ(2 * i + k, ...around(r, a), 0);
      }
      position.setXYZ(2 * N + 2, ...around(radius - 0.032, end), 0);
      position.setXYZ(2 * N + 3, ...around(radius + 0.032, end), 0);
      position.setXYZ(2 * N + 4, ...around(radius, start + turn), 0);
      position.needsUpdate = true;
    };
  };
  // The arc of a quantity, from the arm at theta: a ring on the arm where it is zero; a value that is not finite draws nothing
  const curved = (recipe, radius, name) => {
    const under = arc(halo, radius, 0.034, 8), over = arc(glyph(recipe), radius, 0.018, 9);
    const zero = mesh(new THREE.TorusGeometry(0.03, 0.007, 8, 32), glyph(recipe), 0, 0, 0, pivot);
    zero.renderOrder = 9;
    const mark = symbol(name, recipe);
    return (theta, value, turn) => {
      zero.visible = Math.abs(value) < 1e-3;
      if (zero.visible) zero.position.set(...around(radius, theta), 0);
      const drawn = Math.abs(value) >= 1e-3 ? turn : 0, seen = Math.abs(drawn) > 0.055 / radius * 1.15;
      under(theta, drawn);
      over(theta, drawn);
      if (!zero.visible && !seen) { mark(); return; }
      const [x, y] = around(radius + 0.085, theta + (seen ? drawn : -0.11 / (radius + 0.085)));    // with a ring, beside the arm
      mark(PIVOT.x + x, PIVOT.y + y);
    };
  };
  const thrustArrow = arrow(pure("lg"), "F");
  const weightArrow = arrow((c, mix) => mix("muted", "text", 0.25), "mg");
  // the centre of mass of tip and rod, where the weight acts
  const centre = new THREE.Group();
  object.add(centre);
  const dot = glyph(pure("text"));
  mesh(new THREE.CircleGeometry(0.028, 24), halo, 0, 0, 0, centre).renderOrder = 12;
  mesh(new THREE.TorusGeometry(0.028, 0.005, 8, 32), dot, 0, 0, 0, centre).renderOrder = 13;
  mesh(new THREE.CircleGeometry(0.009, 16), dot, 0, 0, 0, centre).renderOrder = 13;
  const gravityArc = curved(pure("margin"), 0.265, "τg");
  const speedArc = curved(pure("il"), 0.53, "ω");

  // the measured angle: a band from the vertical to the arm
  const band = curvedBand(THREE, own, flat(pure("vout")), 0.415, 0.445);
  band.mesh.position.z = -0.095;
  pivot.add(band.mesh);
  // the target: a line across the scale and a pointer outside it
  const goal = new THREE.Group();
  pivot.add(goal);
  const goalRecipe = (c, mix) => mix("vref", "text", 0.25);
  const goalMaterial = glyph(goalRecipe);
  box(0.016, 0.145, 0.004, goalMaterial, 0, -0.8725, SURFACE + 0.006, goal).renderOrder = 6;      // over the ticks, clear of the numerals
  const pointer = new THREE.Shape();
  pointer.moveTo(0, -0.935); pointer.lineTo(-0.048, -1.02); pointer.lineTo(0.048, -1.02); pointer.closePath();
  mesh(new THREE.ShapeGeometry(pointer), goalMaterial, 0, 0, SURFACE + 0.008, goal).renderOrder = 6;
  // dashed from the pivot to the tip, in the arm's plane: it stays in sight with the arm on the target
  for (let r = 0.16; r < LENGTH; r += 0.09) {
    box(0.03, 0.068, 0.002, halo, 0, -r, 0, goal).renderOrder = 4;
    box(0.014, 0.052, 0.002, goalMaterial, 0, -r, 0, goal).renderOrder = 5;
  }
  const goalSymbol = symbol("ref", goalRecipe);
  // the tip's handle: a ring while it can be dragged, solid while it is held
  const handle = glyph(pure("margin"));
  const grip = mesh(new THREE.TorusGeometry(0.13, 0.009, 8, 56), handle, 0, -LENGTH, 0, arm);
  grip.renderOrder = 8;

  let painting = "";
  function paint(colors) {
    const key = JSON.stringify(colors);
    if (key === painting) return;
    painting = key;
    const mix = (a, b, t) => new THREE.Color(colors[a]).lerp(new THREE.Color(colors[b]), t);
    for (const { material, recipe } of painted) material.color.copy(recipe(colors, mix));
    for (const { canvas, texture, text, recipe, edge } of labels) {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = "600 66px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 14;
      ctx.lineJoin = "round";
      ctx.strokeStyle = `#${edge(colors, mix).getHexString()}`;
      ctx.strokeText(text, canvas.width / 2, canvas.height / 2);
      ctx.fillStyle = `#${recipe(colors, mix).getHexString()}`;
      ctx.fillText(text, canvas.width / 2, canvas.height / 2);
      texture.needsUpdate = true;
    }
  }

  function update(frame, options = {}, colors) {
    paint(colors);
    const theta = num(frame.theta), omega = num(frame.omega, NaN), w = num(frame.rotor);
    const mass = num(options.mass, DEFAULTS.mMotor), Fmax = num(options.Fmax, DEFAULTS.Fmax);
    arm.rotation.z = theta;
    rotor.rotation.x = SPIN * num(frame.spin);
    sweep.opacity = 0.24 * Math.min(1, Math.abs(w));
    disc.visible = sweep.opacity > 0.005;

    for (const [part, kg] of [[ballast, mass], [ghostBallast, num(options.ghostMass, mass)]]) {
      const extra = clamp((kg - DEFAULTS.mMotor) * 2.5, 0, 0.09);
      part.visible = extra > 1e-4;
      part.scale.y = Math.max(extra, 1e-4);
      part.position.y = -LENGTH - 0.066 - extra / 2;
    }

    const other = options.ghost;
    ghost.visible = !!other && Number.isFinite(other.theta);
    if (ghost.visible) {
      ghost.rotation.z = other.theta;
      ghostRotor.rotation.x = SPIN * num(other.spin);
    }

    goal.visible = Number.isFinite(frame.ref);
    if (goal.visible) {
      goal.rotation.z = frame.ref;
      // beside the line, on the side the thrust does not point to
      const [x, y] = around(1.04, frame.ref);
      goalSymbol(PIVOT.x + x - 0.12 * Math.cos(frame.ref), PIVOT.y + y - 0.12 * Math.sin(frame.ref));
    } else goalSymbol();
    band.set(theta);

    lamp.color.set(frame.saturated ? colors.bad : colors.lg);
    for (const material of [bumperLow, bumperHigh]) material.color.copy(rubber.color);
    if (frame.stop) (theta > 0 ? bumperHigh : bumperLow).color.set(colors.bad);

    grip.visible = !!(options.interactive || frame.held);
    handle.opacity = frame.held ? 1 : 0.45;

    const [x, y] = around(LENGTH, theta), tipX = PIVOT.x + x, tipY = PIVOT.y + y;
    const thrust = options.forces ? Fmax * w * Math.abs(w) : 0, side = Math.sign(thrust);
    thrustArrow(tipX, tipY, side * Math.cos(theta), side * Math.sin(theta), FORCE * Math.abs(thrust));
    const total = mass + DEFAULTS.mRod;
    const [gx, gy] = around(LENGTH * (mass + DEFAULTS.mRod / 2) / total, theta), comX = PIVOT.x + gx, comY = PIVOT.y + gy;
    weightArrow(comX, comY, 0, -1, options.forces ? FORCE * total * G0 : 0);
    centre.visible = !!options.forces;
    centre.position.set(comX, comY, 0);
    // the gravity's torque over the one the kit's tip has at 90°
    const torque = -(mass + DEFAULTS.mRod / 2) / (DEFAULTS.mMotor + DEFAULTS.mRod / 2) * Math.sin(theta);
    gravityArc(theta, options.forces ? torque : NaN, clamp(1.1 * torque, -1.6, 1.6));
    speedArc(theta, options.forces ? omega : NaN, clamp(LOOKAHEAD * omega, -1.2, 1.2));
  }

  function dispose() {
    for (const thing of owned) thing.dispose();
    object.clear();
  }

  return { object, update, dispose };
}

// A flat band around (0, 0) between two radii, from the downward vertical to the angle given to set
function curvedBand(THREE, own, material, r0, r1) {
  const N = 48, geometry = own(new THREE.BufferGeometry()), position = new THREE.BufferAttribute(new Float32Array((N + 1) * 6), 3), index = [];
  for (let i = 0; i < N; i++) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3);
  geometry.setAttribute("position", position);
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return { mesh, set(angle) {
    for (let i = 0; i <= N; i++) {
      position.setXYZ(2 * i, ...around(r0, angle * i / N), 0);
      position.setXYZ(2 * i + 1, ...around(r1, angle * i / N), 0);
    }
    position.needsUpdate = true;
  } };
}

// One blade: it spans +y from the hub, turns about x, and its twist keeps the same advance per turn along the span. Sections lofted root to tip.
function bladeGeometry(THREE) {
  const SPAN = 14, AROUND = 8, points = [], index = [];
  for (let i = 0; i <= SPAN; i++) {
    const s = i / SPAN, r = 0.028 + (PROP - 0.028) * s;
    const chord = (0.034 + 0.052 * Math.sin(Math.PI * Math.min(1, 0.12 + 0.82 * s))) * Math.sqrt(Math.max(0.06, 1 - s ** 6));
    const beta = Math.atan(0.3 / (2 * Math.PI * r)), c = Math.cos(beta), n = Math.sin(beta);
    // around the section: the upper face from the leading to the trailing edge, then back along the lower one
    for (let k = 0; k < 2 * AROUND; k++) {
      const upper = k <= AROUND, u = upper ? k / AROUND : (2 * AROUND - k) / AROUND;
      const bulge = 4 * u * (1 - u), thickness = chord * bulge * (upper ? 0.14 : 0.04), along = chord * (u - 0.5);
      points.push(n * along + c * thickness, r, c * along - n * thickness);
    }
  }
  const ring = 2 * AROUND;
  for (let i = 0; i < SPAN; i++) for (let k = 0; k < ring; k++) {
    const a = i * ring + k, b = i * ring + (k + 1) % ring;
    index.push(a, a + ring, b, b, a + ring, b + ring);                // the faces' outsides outwards
  }
  for (let k = 1; k + 1 < ring; k++) index.push(0, k, k + 1, SPAN * ring, SPAN * ring + k + 1, SPAN * ring + k);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
