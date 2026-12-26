// The 2D front view of the virtual kit's bench, with no page and no clock in it: drawFlat(ctx, module, frame, options, colors). The view (kit-3d-view.js)
// clears the canvas and sets the transform: the origin at the centre, one unit of the model per unit, y up. The volume is the 3D models' (about 2.4 wide ×
// 1.8 high, at least 2.8 × 2.25 seen); M5 has kit-3d-models.js's own measures, so the two views of it line up.
//
// frame: SI units, angles in rad, the names of each module's sim.unpack (M9: theta and omega of the shaft). options: { ghost, forces, interactive, mass, Fmax }.
// What is not finite is not drawn. The signs, seen from the front:
//   M3, M9  theta and omega of the output shaft, positive counterclockwise, the mark up at 0. Their ref is not drawn: it may be an angle or a velocity
//   M5      theta from the downward vertical, positive to the right, as the thrust with rotor > 0; the weight at the centre of mass of tip and rod
//   M6      alpha > 0 puts the right end down; x from the middle of the beam, relative to the base, whose tilt is not drawn (so no force is drawn either)
//   M7      x > 0 to the right, th > 0 leans to the right. The view follows the axle: the floor's marks, the target and the compared run move against it
//   M8      theta > 0 puts the right end down; rotor 1 on the left, 2 on the right. With x and z finite, the vertical plane; if not, the seesaw
// The propellers are illustrations (no RPM in the models). The only texts are symbols and numbers, the same in the two languages.
import { DEFAULTS as M5, G0 } from "./m5-plant.js";
import { DEFAULTS as M6 } from "./m6-plant.js";
import { DEFAULTS as M7 } from "./m7-plant.js";
import { DEFAULTS as M8 } from "./m8-plant.js";

const FRAME = Object.freeze({ x: 1.36, y: 1.11 });          // the arrows end inside this
const LOOKAHEAD = 0.15;                                     // s: a velocity's arc reaches where the part would be after this, at this speed
const GHOST = 0.32;                                         // the opacity of the compared run
const TAU = 2 * Math.PI, DEG = Math.PI / 180;

const num = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => {
  const p = parseInt(a.slice(1), 16), q = parseInt(b.slice(1), 16);
  return "#" + [16, 8, 0].map(s => Math.round(((p >> s) & 255) * (1 - t) + ((q >> s) & 255) * t).toString(16).padStart(2, "0")).join("");
};
// The materials, each one of the site's colours or a mix of two, as in the 3D models
const materials = c => ({
  metal: c.dark ? mix(c.muted, c.text, 0.25) : mix(c.muted, c.bg, 0.4),
  frame: c.dark ? mix(c.bg, c.muted, 0.5) : mix(c.text, c.muted, 0.35),
  rubber: c.dark ? mix(c.bg, c.muted, 0.24) : mix(c.text, c.bg, 0.08),
  deck: c.dark ? mix(c.bg, c.muted, 0.32) : mix(c.muted, c.bg, 0.64),
  face: c.dark ? mix(c.bg, c.muted, 0.14) : mix(c.bg, c.muted, 0.09),
  edge: c.dark ? mix(c.muted, c.text, 0.35) : mix(c.text, c.muted, 0.2),
});

export function drawFlat(ctx, module, frame, options = {}, colors) {
  const draw = { M3: motor, M9: motor, M5: aeropendulum, M6: ballBeam, M7: robot, M8: drone }[module];
  if (draw && frame) draw(pen(ctx), frame, options, colors, materials(colors));
}

// ---- the strokes ----
function pen(ctx) {
  const paint = (fill, stroke, width) => {
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  };
  const self = {
    ctx,
    // inside f, the origin at (x, y), turned by angle (counterclockwise), and see-through
    at(x, y, angle, f, alpha = 1) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.globalAlpha *= alpha;
      f();
      ctx.restore();
    },
    line(points, color, width = 0.012, dash = []) {
      ctx.beginPath();
      points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.lineCap = ctx.lineJoin = "round";
      ctx.setLineDash(dash);
      paint(null, color, width);
      ctx.setLineDash([]);
    },
    poly(points, fill, stroke, width = 0.008) {
      ctx.beginPath();
      points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      paint(fill, stroke, width);
    },
    // a rectangle by its centre
    box(x, y, w, h, fill, stroke, radius = 0.012, width = 0.008) {
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, Math.min(radius, w / 2, h / 2));
      paint(fill, stroke, width);
    },
    disc(x, y, r, fill, stroke, width = 0.008, dash = []) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.setLineDash(dash);
      paint(fill, stroke, width);
      ctx.setLineDash([]);
    },
    screw(x, y, m, r = 0.02) {
      self.disc(x, y, r, m.metal, m.edge, 0.005);
      self.disc(x, y, r * 0.45, m.rubber);
    },
    // a symbol or a number, upright, its size in units
    text(words, x, y, color, size = 0.085, align = "center") {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(size / 10, -size / 10);
      ctx.font = "600 10px system-ui, sans-serif";
      ctx.textAlign = align;
      ctx.textBaseline = "middle";
      ctx.fillStyle = color;
      ctx.fillText(words, 0, 0);
      ctx.restore();
    },
    // from (x, y) towards (dx, dy), a unit vector, cut at the frame's edge; a halo of the background keeps it readable over the hardware
    arrow(x, y, dx, dy, length, color, halo) {
      const room = (p, d, edge) => (d > 1e-9 ? (edge - p) / d : d < -1e-9 ? (-edge - p) / d : Infinity);
      const l = Math.min(length, room(x, dx, FRAME.x), room(y, dy, FRAME.y));
      if (!(l > 0.045)) return;
      const tip = [x + dx * l, y + dy * l], neck = [x + dx * (l - 0.065), y + dy * (l - 0.065)];
      const head = [tip, [neck[0] - dy * 0.034, neck[1] + dx * 0.034], [neck[0] + dy * 0.034, neck[1] - dx * 0.034]];
      self.line([[x, y], neck], halo, 0.04);
      self.poly(head, null, halo, 0.018);
      self.line([[x, y], neck], color, 0.022);
      self.poly(head, color);
    },
    // an arc around (x, y) from the math angle `from`, turning by `turn` (counterclockwise positive), with a head at its end
    curved(x, y, r, from, turn, color, halo) {
      const head = 0.055 / r;
      if (!(Math.abs(turn) > head * 1.15)) return;
      const end = from + turn - Math.sign(turn) * head, at = (a, radius = r) => [x + radius * Math.cos(a), y + radius * Math.sin(a)];
      const points = [at(from + turn), at(end, r - 0.032), at(end, r + 0.032)];
      for (const [c, width] of [[halo, 0.034], [color, 0.018]]) {
        ctx.beginPath();
        ctx.arc(x, y, r, from, end, turn < 0);
        paint(null, c, width);
      }
      self.poly(points, color);
    },
    // the sense of each quantity, by its symbol, in the top right corner: [symbol, value, colour]
    legend(rows) {
      rows.filter(([, value]) => Number.isFinite(value)).forEach(([symbol, value, color], i) => {
        const sign = Math.abs(value) < 1e-3 ? "= 0" : value > 0 ? "> 0" : "< 0";
        self.text(`${symbol} ${sign}`, 1.34, 1.01 - 0.11 * i, color, 0.085, "right");
      });
    },
  };
  return self;
}

// The deck the benches stand on, with the brand's two stripes
function deck(p, c, m, top) {
  p.box(0, top - 0.045, 2.4, 0.09, m.deck, m.edge);
  p.box(-0.93, top - 0.045, 0.34, 0.022, c.vout, null, 0);
  p.box(-0.68, top - 0.045, 0.12, 0.022, c.margin, null, 0);
  for (const x of [-1.08, 1.08]) p.box(x, top - 0.11, 0.16, 0.04, m.rubber);
}

// A rotor seen edge on: the motor's can along +y and the two blades along x, at the height `hub`
function rotorEdge(p, m, blade, hub, span) {
  p.box(0, hub / 2, 0.11, hub, m.frame, m.edge);
  p.box(0, hub * 0.55, 0.114, hub * 0.2, blade);
  p.line([[0, hub], [0, hub + 0.035]], m.metal, 0.022);
  for (const side of [-1, 1]) {
    p.poly([[0, hub + 0.02], [side * span * 0.35, hub + 0.048], [side * span, hub + 0.03], [side * span * 0.55, hub + 0.012]], blade, m.edge, 0.004);
  }
  p.disc(0, hub + 0.028, 0.022, m.metal, m.edge, 0.004);
}

// ---- M5: the aeropendulum ----
const PIVOT = Object.freeze({ x: -0.48, y: 0.58 }), LENGTH = 1.25, BASE_TOP = -0.98, FORCE = 0.8;      // FORCE: units per newton
const around = (r, a) => [r * Math.sin(a), -r * Math.cos(a)];          // from the pivot, at the angle a from the downward vertical

function aeropendulum(p, frame, options, c, m) {
  const theta = frame.theta, mass = num(options.mass, M5.mMotor), Fmax = num(options.Fmax, M5.Fmax), w = num(frame.rotor);
  const sector = (r0, r1, a0, a1, fill, stroke) => {
    p.ctx.beginPath();
    p.ctx.arc(0, 0, r1, a0 - Math.PI / 2, a1 - Math.PI / 2, false);
    p.ctx.arc(0, 0, r0, a1 - Math.PI / 2, a0 - Math.PI / 2, true);
    p.ctx.closePath();
    if (fill) { p.ctx.fillStyle = fill; p.ctx.fill(); }
    if (stroke) { p.ctx.strokeStyle = stroke; p.ctx.lineWidth = 0.008; p.ctx.stroke(); }
  };
  // the arm with its motor, from the pivot; spin: the rotor's speed, for the disc the blades sweep
  const arm = (spin, flat) => {
    const part = color => flat ?? color;
    p.box(0, -0.07, 0.075, 0.11, part(m.frame), part(m.edge));
    p.line([[0, -0.08], [0, -LENGTH + 0.06]], part(m.metal), 0.048);
    if (!flat) {
      p.line([[-0.008, -0.12], [-0.008, -LENGTH + 0.1]], c.margin, 0.008);
      for (const y of [-0.36, -0.66, -0.96]) p.box(0, y, 0.068, 0.018, m.rubber, null, 0);
      if (Math.abs(spin) > 0.02) p.box(0.105, -LENGTH, 0.035, 0.54, mix(c.margin, c.bg, 1 - 0.3 * Math.min(1, Math.abs(spin))), null, 0.017);
    }
    p.box(-0.042, -LENGTH, 0.032, 0.148, part(m.metal), part(m.edge));
    p.box(0.018, -LENGTH, 0.085, 0.152, part(m.frame), part(m.edge));
    p.box(0.012, -LENGTH, 0.016, 0.156, part(c.vout), null, 0);
    p.line([[0.06, -LENGTH], [0.1, -LENGTH]], part(m.metal), 0.024);
    for (const side of [-1, 1]) {
      p.poly([[0.09, -LENGTH], [0.078, -LENGTH + side * 0.11], [0.098, -LENGTH + side * 0.27], [0.122, -LENGTH + side * 0.14]], part(c.margin), part(m.edge), 0.004);
    }
    p.disc(0.105, -LENGTH, 0.028, part(m.frame), part(m.edge), 0.005);
  };

  deck(p, c, m, BASE_TOP);
  // the post behind the plane of motion, its brace and the electronics box
  p.line([[PIVOT.x - 0.02, -0.22], [PIVOT.x - 0.5, BASE_TOP + 0.02]], m.metal, 0.045);
  p.box(PIVOT.x, (0.87 + BASE_TOP) / 2, 0.11, 0.87 - BASE_TOP, m.metal, m.edge);
  for (const dx of [-0.026, 0.026]) p.line([[PIVOT.x + dx, BASE_TOP + 0.04], [PIVOT.x + dx, 0.84]], m.frame, 0.012);
  p.box(PIVOT.x, BASE_TOP + 0.02, 0.34, 0.04, m.frame, m.edge);
  p.box(0.79, BASE_TOP + 0.09, 0.56, 0.18, m.frame, m.edge, 0.025);
  p.box(0.79, BASE_TOP + 0.171, 0.56, 0.018, c.vout, null, 0);
  p.disc(0.6, BASE_TOP + 0.09, 0.019, frame.saturated ? c.bad : c.lg, m.edge, 0.005);
  for (let i = 0; i < 4; i++) { p.box(0.74 + i * 0.075, BASE_TOP + 0.075, 0.055, 0.055, c.lg, m.edge); p.screw(0.74 + i * 0.075, BASE_TOP + 0.075, m, 0.015); }

  p.at(PIVOT.x, PIVOT.y, 0, () => {
    // the scale, from −21° to 106°, and the hanging vertical
    sector(0.6, 0.945, -21 * DEG, 106 * DEG, m.face, m.metal);
    for (let d = -15; d <= 100; d += 5) {
      const long = d % 30 === 0 ? 0.105 : d % 15 === 0 ? 0.08 : 0.042;
      p.line([around(0.92, d * DEG), around(0.92 - long, d * DEG)], d % 15 === 0 ? c.text : c.muted, d % 15 === 0 ? 0.01 : 0.006);
    }
    for (const d of [0, 30, 60, 90]) p.text(`${d}°`, ...around(0.725, d * DEG), c.text);
    p.line([[0, -0.13], [0, -0.58]], c.muted, 0.007, [0.038, 0.028]);
    // the stops: the arm touches them at thetaMin and at thetaMax
    const touch = Math.asin((0.024 + 0.033) / 0.34);
    for (const [a, side] of [[M5.thetaMin - touch, -1], [M5.thetaMax + touch, 1]]) {
      const [x, y] = around(0.34, a), hit = frame.stop && side * theta > 0;
      p.line([[0, 0], [x, y]], m.metal, 0.052);
      p.disc(x, y, 0.033, hit ? c.bad : m.rubber, hit ? c.bad : m.edge);
      p.disc(x, y, 0.012, c.margin);
    }
    // the angle: a band from the vertical to the arm, the encoder's reading and the target
    if (Number.isFinite(theta)) sector(0.415, 0.445, Math.min(0, theta), Math.max(0, theta), c.vout);
    if (Number.isFinite(frame.a0)) p.poly([around(0.6, frame.a0), around(0.54, frame.a0 - 0.055), around(0.54, frame.a0 + 0.055)], c.vout, c.bg, 0.006);
    if (Number.isFinite(frame.ref)) {
      p.line([around(0.605, frame.ref), around(0.945, frame.ref)], c.vref, 0.016);
      p.line([[0, 0], around(LENGTH, frame.ref)], c.vref, 0.012, [0.045, 0.035]);
      p.poly([around(0.945, frame.ref), around(1.02, frame.ref - 0.048), around(1.02, frame.ref + 0.048)], c.vref);
    }
  });

  if (Number.isFinite(options.ghost?.theta)) p.at(PIVOT.x, PIVOT.y, options.ghost.theta, () => arm(0, c.muted), GHOST);
  if (Number.isFinite(theta)) {
    p.at(PIVOT.x, PIVOT.y, theta, () => {
      arm(w, null);
      const extra = clamp((mass - M5.mMotor) * 2.5, 0, 0.09);        // the ballast of a tip heavier than the kit's
      if (extra > 1e-4) p.box(0, -LENGTH - 0.076 - extra / 2, 0.096, extra, mix(c.margin, c.text, 0.3), m.edge);
      if (options.interactive || frame.held) p.disc(0, -LENGTH, 0.13, null, mix(c.margin, c.bg, frame.held ? 0 : 0.45), frame.held ? 0.024 : 0.012);
    });
  }
  // the encoder on the shaft, held from the top of the post
  p.box(PIVOT.x, PIVOT.y + 0.17, 0.085, 0.2, m.metal, m.edge);
  p.disc(PIVOT.x, PIVOT.y, 0.108, c.vout, m.edge);
  p.disc(PIVOT.x, PIVOT.y, 0.078, c.lg);
  p.box(PIVOT.x, PIVOT.y, 0.05, 0.05, m.rubber);
  for (const a of [45, 135, 225, 315]) p.screw(PIVOT.x + 0.087 * Math.cos(a * DEG), PIVOT.y + 0.087 * Math.sin(a * DEG), m, 0.011);

  if (!options.forces || !Number.isFinite(theta)) return;
  const [x, y] = around(LENGTH, theta), tip = [PIVOT.x + x, PIVOT.y + y];
  const thrust = Fmax * w * Math.abs(w), side = Math.sign(thrust), total = mass + M5.mRod;
  const [gx, gy] = around(LENGTH * (mass + M5.mRod / 2) / total, theta), com = [PIVOT.x + gx, PIVOT.y + gy];
  p.arrow(...com, 0, -1, FORCE * total * G0, mix(c.muted, c.text, 0.25), c.bg);
  p.disc(...com, 0.028, c.bg, c.text, 0.01);
  p.disc(...com, 0.009, c.text);
  p.arrow(...tip, side * Math.cos(theta), side * Math.sin(theta), FORCE * Math.abs(thrust), c.lg, c.bg);
  // gravity's torque over the one the kit's tip has at 90°, towards hanging (inner arc), and the velocity (outer arc); a ring on the arm where it is zero
  const load = (mass + M5.mRod / 2) / (M5.mMotor + M5.mRod / 2), torque = -load * Math.sin(theta), omega = num(frame.omega, NaN);
  for (const [r, value, turn, color] of [[0.265, torque, clamp(1.1 * torque, -1.6, 1.6), c.margin], [0.53, omega, clamp(LOOKAHEAD * omega, -1.2, 1.2), c.il]]) {
    if (Math.abs(value) < 1e-3) { const [zx, zy] = around(r, theta); p.disc(PIVOT.x + zx, PIVOT.y + zy, 0.03, c.bg, color, 0.014); }
    else p.curved(PIVOT.x, PIVOT.y, r, theta - Math.PI / 2, turn, color, c.bg);
  }
  p.legend([["ω", omega, c.il], ["τg", torque, c.margin]]);
}

// ---- M3 and M9: the DC gearmotor, seen from the shaft's end ----
const SHAFT = Object.freeze({ x: 0, y: 0.06 }), DISC = 0.5;

function motor(p, frame, options, c, m) {
  const { x, y } = SHAFT, theta = frame.theta;
  // the disc on the shaft: its mark, up at theta = 0, and three faint spokes to follow the turning
  const wheel = flat => {
    p.disc(0, 0, DISC, flat ? null : m.face, flat ?? m.metal, 0.02);
    for (const a of [210, 270, 330]) p.line([[0.14 * Math.cos(a * DEG), 0.14 * Math.sin(a * DEG)], [0.4 * Math.cos(a * DEG), 0.4 * Math.sin(a * DEG)]], flat ?? m.metal, 0.04);
    p.line([[0, 0.1], [0, DISC - 0.07]], flat ?? c.vout, 0.052);
    p.poly([[0, DISC + 0.015], [-0.062, DISC - 0.1], [0.062, DISC - 0.1]], flat ?? c.vout);
  };

  deck(p, c, m, -0.9);
  p.box(0, -0.66, 0.98, 0.48, m.metal, m.edge, 0.03);                // the mounting bracket
  p.box(0, -0.88, 1.3, 0.05, m.frame, m.edge);
  for (const side of [-1, 1]) p.screw(side * 0.55, -0.88, m);
  p.disc(x, y, 0.64, m.frame, m.edge, 0.012);                       // the gearbox's face
  for (const a of [45, 135, 225, 315]) p.screw(x + 0.57 * Math.cos(a * DEG), y + 0.57 * Math.sin(a * DEG), m, 0.028);
  // the fixed scale, every 15°, longer at the quarters
  for (let d = 0; d < 360; d += 15) {
    const from = d % 90 ? 0.695 : 0.675, cos = Math.cos(d * DEG), sin = Math.sin(d * DEG);
    p.line([[x + from * cos, y + from * sin], [x + 0.74 * cos, y + 0.74 * sin]], d % 90 ? c.muted : c.text, d % 90 ? 0.008 : 0.014);
  }
  if (Number.isFinite(theta)) p.at(x, y, theta, () => wheel(null));
  if (Number.isFinite(options.ghost?.theta)) p.at(x, y, options.ghost.theta, () => wheel(c.muted), 2 * GHOST);
  p.disc(x, y, 0.11, m.metal, m.edge);
  p.disc(x, y, 0.05, m.rubber);
  if (Number.isFinite(theta)) p.at(x, y, theta, () => p.line([[-0.036, 0], [0.036, 0]], m.metal, 0.018));
  // the encoder's reading (M3: A0 is the output's angle, rad; M9's frame has none in this unit)
  if (Number.isFinite(frame.a0)) p.at(x, y, frame.a0, () => p.poly([[0, 0.755], [-0.045, 0.84], [0.045, 0.84]], c.vout));

  if (!options.forces || !Number.isFinite(frame.omega)) return;
  const from = Math.PI / 2 + num(theta);
  if (Math.abs(frame.omega) < 1e-3) p.disc(x + 0.57 * Math.cos(from), y + 0.57 * Math.sin(from), 0.03, c.bg, c.il, 0.014);
  else p.curved(x, y, 0.57, from, clamp(LOOKAHEAD * frame.omega, -2.4, 2.4), c.il, c.bg);
  p.legend([["ω", frame.omega, c.il]]);
}

// ---- M6: the ball and beam ----
const BEAM = Object.freeze({ scale: 4.4, ball: 0.095, depth: 0.075 });        // scale: units per metre

function ballBeam(p, frame, options, c, m) {
  const half = M6.xMax * BEAM.scale, end = half + BEAM.ball, alpha = num(frame.alpha);
  // the ball at x (m), with a mark that turns as it rolls
  const ball = (x, flat) => p.at(x * BEAM.scale, BEAM.ball, -x * BEAM.scale / BEAM.ball, () => {
    p.disc(0, 0, BEAM.ball, flat ?? c.margin, flat ?? m.edge);
    if (!flat) { p.line([[0, -0.06], [0, 0.06]], c.bg, 0.014); p.disc(0.045, 0.03, 0.016, c.bg); }
  });
  deck(p, c, m, -0.9);
  p.line([[-1.32, 0], [1.32, 0]], m.metal, 0.006, [0.03, 0.04]);              // alpha = 0
  p.poly([[-0.22, -0.9], [-0.06, -0.03], [0.06, -0.03], [0.22, -0.9]], m.metal, m.edge);
  // the servo and its linkage, an illustration: the rod follows the beam, the crank its height
  const hold = [0.62 * Math.cos(alpha) - BEAM.depth * Math.sin(alpha), -0.62 * Math.sin(alpha) - BEAM.depth * Math.cos(alpha)];
  const crank = Math.asin(clamp((hold[1] + BEAM.depth) / 0.2, -0.95, 0.95)), pin = [0.44 + 0.2 * Math.cos(crank), -0.64 + 0.2 * Math.sin(crank)];
  p.box(0.44, -0.74, 0.3, 0.32, m.frame, m.edge, 0.03);
  p.box(0.44, -0.83, 0.3, 0.03, c.vout, null, 0);
  p.line([[0.44, -0.64], pin], c.margin, 0.045);
  p.line([pin, hold], m.metal, 0.028);
  p.disc(0.44, -0.64, 0.04, m.metal, m.edge);
  for (const at of [pin, hold]) p.disc(...at, 0.022, m.rubber, m.metal);

  const track = () => {
    p.box(0, -BEAM.depth / 2, 2 * end + 0.07, BEAM.depth, m.deck, m.edge);
    for (let i = -5; i <= 5; i++) {
      const x = i * 0.05 * BEAM.scale;
      p.line([[x, -0.012], [x, i % 5 ? -0.034 : -0.058]], i % 5 ? c.muted : c.text, 0.007);
    }
    for (const side of [-1, 1]) p.box(side * (end + 0.0175), 0.065, 0.035, 0.13, m.frame, m.edge);
    p.box(-end - 0.085, BEAM.ball, 0.1, 0.12, m.frame, m.edge);              // the distance sensor, looking along the beam
    p.disc(-end - 0.045, BEAM.ball, 0.022, c.vout);
  };
  const other = options.ghost;
  if (Number.isFinite(other?.x) && Number.isFinite(other.alpha)) p.at(0, 0, -other.alpha, () => { p.line([[-end, 0], [end, 0]], c.muted, 0.025); ball(other.x, c.muted); }, GHOST);
  p.at(0, 0, -alpha, () => {
    track();
    if (Number.isFinite(frame.ref)) {
      const x = frame.ref * BEAM.scale;
      p.disc(x, BEAM.ball, BEAM.ball, null, c.vref, 0.014, [0.038, 0.028]);
      p.poly([[x, -BEAM.depth], [x - 0.045, -BEAM.depth - 0.07], [x + 0.045, -BEAM.depth - 0.07]], c.vref);
    }
    if (Number.isFinite(frame.x)) ball(frame.x, null);
    if (Number.isFinite(frame.a0)) {
      const x = frame.a0 * BEAM.scale;
      p.line([[-end - 0.04, BEAM.ball], [x - BEAM.ball, BEAM.ball]], c.vout, 0.006, [0.025, 0.025]);
      p.line([[x, 2 * BEAM.ball + 0.02], [x, 2 * BEAM.ball + 0.09]], c.vout, 0.022);
    }
    if (options.forces && Number.isFinite(frame.x) && Number.isFinite(frame.v)) {
      p.arrow(frame.x * BEAM.scale, 2 * BEAM.ball + 0.14, Math.sign(frame.v), 0, Math.min(0.5, 2.5 * Math.abs(frame.v)), c.il, c.bg);
    }
  });
  p.disc(0, -BEAM.depth / 2, 0.055, m.metal, m.edge);
  p.disc(0, -BEAM.depth / 2, 0.02, m.rubber);
  if (options.forces) p.legend([["v", frame.v, c.il]]);
}

// ---- M7: the self-balancing robot ----
const ROBOT = Object.freeze({ scale: 6.5, floor: -0.75 });        // scale: units per metre

// Where something at `offset` units from the axle is drawn: beyond the frame, a chevron at its edge points there
function beyond(p, offset, y, color) {
  if (Math.abs(offset) <= 1.3) return false;
  const side = Math.sign(offset);
  for (const x of [1.24, 1.3]) p.line([[side * x, y + 0.06], [side * (x + 0.05), y], [side * x, y - 0.06]], color, 0.018);
  return true;
}

function robot(p, frame, options, c, m) {
  const { scale: S, floor } = ROBOT, R = M7.r * S, axle = floor + R, x = num(frame.x), th = frame.th;
  // the body and the wheel, from the axle; the wheel rolls by position/r
  const body = (tilt, position, flat) => {
    const part = color => flat ?? color;
    p.at(0, 0, -tilt, () => {
      for (const side of [-1, 1]) p.line([[side * 0.13, 0.05], [side * 0.13, 1.2]], part(m.metal), 0.032);
      for (const [y, h, fill] of [[0.3, 0.07, c.lg], [0.66, 0.26, m.frame], [0.98, 0.05, c.vout], [1.2, 0.07, m.deck]]) p.box(0, y, 0.38, h, part(fill), part(m.edge), 0.02);
      if (flat) return;
      p.box(M7.hImu, M7.hImu * S + 0.08, 0.1, 0.075, c.margin, m.edge);                 // the IMU, at its height over the axle
      p.disc(0, M7.l * S, 0.036, c.bg, c.text, 0.01);                                    // the body's centre of mass
      p.disc(0, M7.l * S, 0.011, c.text);
    });
    p.disc(0, 0, R, part(m.rubber), part(m.edge));
    p.disc(0, 0, R * 0.72, part(m.face), part(m.metal));
    p.at(0, 0, -position / M7.r, () => {
      for (let i = 0; i < 3; i++) p.at(0, 0, i * TAU / 3, () => p.line([[0, 0], [0, R * 0.68]], part(m.metal), 0.03));
      p.disc(0, R * 0.86, 0.022, part(c.margin));
    });
    p.disc(0, 0, 0.065, part(m.frame), part(m.edge));
    p.disc(0, 0, 0.022, part(m.metal));
  };
  p.box(0, floor - 0.045, 2.7, 0.09, m.deck, null, 0);
  p.line([[-1.35, floor], [1.35, floor]], m.edge, 0.012);
  const step = 0.26, shift = -((x * S) % step);                   // the floor's marks, against the axle's motion
  for (let i = -6; i <= 6; i++) {
    const at = i * step + shift;
    if (Math.abs(at) < 1.33) p.line([[at, floor - 0.015], [at - 0.045, floor - 0.075]], c.muted, 0.01);
  }
  if (Number.isFinite(frame.ref_x)) {
    const at = (frame.ref_x - x) * S;
    if (!beyond(p, at, floor - 0.18, c.vref)) {
      p.line([[at, floor], [at, 0.85]], c.vref, 0.012, [0.045, 0.035]);
      p.poly([[at, floor], [at - 0.055, floor - 0.1], [at + 0.055, floor - 0.1]], c.vref);
    }
  }
  const other = options.ghost;
  if (Number.isFinite(other?.th) && Number.isFinite(other.x)) {
    const at = (other.x - x) * S;
    if (!beyond(p, at, axle, c.muted)) p.at(at, axle, 0, () => body(other.th, other.x, c.muted), GHOST);
  }
  if (!Number.isFinite(th)) return;
  p.at(0, axle, 0, () => {
    p.line([[0, 0], [0, 1.38]], c.muted, 0.007, [0.038, 0.028]);                        // the vertical, th = 0
    body(th, x, null);
    // the accelerometer's tilt, A2: a mark over the body
    if (Number.isFinite(frame.a2)) p.at(0, 0, -frame.a2, () => p.poly([[0, 1.3], [-0.045, 1.39], [0.045, 1.39]], c.vout));
  });
  if (!options.forces) return;
  const om = num(frame.om, NaN), v = num(frame.v, NaN), torque = Math.sin(th);          // gravity's torque pushes the way the body already leans
  p.curved(0, axle, 0.45, Math.PI / 2 - th, clamp(-1.6 * torque, -1.2, 1.2), c.margin, c.bg);
  p.curved(0, axle, 0.95, Math.PI / 2 - th, clamp(-LOOKAHEAD * om, -1.2, 1.2), c.il, c.bg);
  p.arrow(0, floor - 0.14, Math.sign(v), 0, Math.min(0.7, 1.5 * Math.abs(v)), c.lg, c.bg);
  p.legend([["ω", om, c.il], ["τg", torque, c.margin], ["v", v, c.lg]]);
}

// ---- M8: the planar drone, free in the vertical plane or held at its middle ----
const PLANE = Object.freeze({ scale: 1.6, floor: -0.96, force: 0.2 });       // scale: units per metre; force: units per newton
const SEESAW = Object.freeze({ half: 0.95, y: 0.05, force: 0.4 });

// The vehicle about its middle: the bar of half-length `half`, a rotor at each end (1 on the left), sized by `k`
function vehicle(p, c, m, half, k, flat) {
  const part = color => flat ?? color;
  p.box(0, 0, 2 * half + 0.1 * k, 0.07 * k, part(m.metal), part(m.edge));
  p.box(0, 0, 0.3 * k, 0.16 * k, part(m.frame), part(m.edge), 0.03 * k);
  p.box(0, 0.03 * k, 0.3 * k, 0.025 * k, part(c.vout), null, 0);
  for (const [side, color] of [[-1, c.il], [1, c.lg]]) p.at(side * half, 0.035 * k, 0, () => {
    p.ctx.scale(k, k);
    rotorEdge(p, flat ? { frame: flat, edge: flat, metal: flat } : m, part(color), 0.11, Math.min(0.25, 0.8 * half / k));
  });
}

function drone(p, frame, options, c, m) {
  const plane = Number.isFinite(frame.x) && Number.isFinite(frame.z), theta = frame.theta, other = options.ghost;
  const half = plane ? M8.L * PLANE.scale : SEESAW.half, k = plane ? 0.6 : 1, force = plane ? PLANE.force : SEESAW.force;
  const place = f => (plane ? [f.x * PLANE.scale, PLANE.floor + f.z * PLANE.scale] : [0, SEESAW.y]);
  if (plane) {
    // the room: the floor, the ceiling and the sides where a run ends, and a grid every 0.2 m
    const side = M8.xMax * PLANE.scale, top = PLANE.floor + 1.2 * PLANE.scale;
    for (let i = -2; i <= 2; i++) p.line([[i * 0.2 * PLANE.scale, PLANE.floor], [i * 0.2 * PLANE.scale, top]], c.grid, 0.008);
    for (let i = 1; i <= 5; i++) p.line([[-side, PLANE.floor + i * 0.2 * PLANE.scale], [side, PLANE.floor + i * 0.2 * PLANE.scale]], c.grid, 0.008);
    p.line([[-side, PLANE.floor], [-side, top], [side, top], [side, PLANE.floor]], c.muted, 0.01, [0.05, 0.04]);
    p.line([[-side, PLANE.floor], [side, PLANE.floor]], m.edge, 0.022);
    if (Number.isFinite(frame.ref_x)) {
      const x = frame.ref_x * PLANE.scale;
      p.line([[x, PLANE.floor], [x, top]], c.vref, 0.012, [0.045, 0.035]);
      p.poly([[x, PLANE.floor + 0.075], [x - 0.045, PLANE.floor], [x + 0.045, PLANE.floor]], c.vref);
    }
    // the distance sensors' readings, on the floor (A4) and on the left side (A2)
    if (Number.isFinite(frame.a4)) p.line([[frame.a4 * PLANE.scale, PLANE.floor - 0.015], [frame.a4 * PLANE.scale, PLANE.floor - 0.065]], c.vout, 0.022);
    if (Number.isFinite(frame.a2)) p.line([[-side - 0.015, PLANE.floor + frame.a2 * PLANE.scale], [-side - 0.065, PLANE.floor + frame.a2 * PLANE.scale]], c.vout, 0.022);
  } else {
    deck(p, c, m, -0.9);
    p.poly([[-0.24, -0.9], [-0.055, SEESAW.y], [0.055, SEESAW.y], [0.24, -0.9]], m.metal, m.edge);
    // the stops: the bar rests on one at ±stop
    for (const side of [-1, 1]) {
      const x = side * 0.7 * Math.cos(M8.stop), y = SEESAW.y - 0.7 * Math.sin(M8.stop) - 0.073 / Math.cos(M8.stop);
      const hit = Number.isFinite(theta) && side * theta >= M8.stop - 1e-6;
      p.line([[x, -0.9], [x, y]], m.frame, 0.04);
      p.disc(x, y, 0.038, hit ? c.bad : m.rubber, hit ? c.bad : m.edge);
    }
    p.line([[-1.3, SEESAW.y], [1.3, SEESAW.y]], m.metal, 0.006, [0.03, 0.04]);        // theta = 0
    if (Number.isFinite(frame.ref_th)) p.at(0, SEESAW.y, -frame.ref_th, () => p.line([[-half - 0.2, 0], [half + 0.2, 0]], c.vref, 0.012, [0.045, 0.035]));
    if (Number.isFinite(frame.a0)) p.at(0, SEESAW.y, -frame.a0, () => p.poly([[half + 0.2, 0], [half + 0.29, 0.045], [half + 0.29, -0.045]], c.vout));
  }
  if (Number.isFinite(other?.theta) && (!plane || (Number.isFinite(other.x) && Number.isFinite(other.z)))) p.at(...place(other), -other.theta, () => vehicle(p, c, m, half, k, c.muted), GHOST);
  if (!Number.isFinite(theta)) return;
  const [x, y] = place(frame);
  p.at(x, y, -theta, () => {
    vehicle(p, c, m, half, k, null);
    for (const [side, name] of [[-1, "1"], [1, "2"]]) p.text(name, side * half, -0.11 * k - 0.01, c.text, plane ? 0.07 : 0.09);
    // in the plane the target of the angle turns with the vehicle's centre
    if (plane && Number.isFinite(frame.ref_th)) p.at(0, 0, theta - frame.ref_th, () => p.line([[-half - 0.12, 0], [half + 0.12, 0]], c.vref, 0.01, [0.035, 0.028]));
  });
  p.disc(x, y, plane ? 0.022 : 0.05, m.metal, m.edge);
  if (!options.forces) return;
  const up = [Math.sin(theta), Math.cos(theta)], right = [Math.cos(theta), -Math.sin(theta)];
  for (const [side, thrust] of [[-1, frame.thrust1], [1, frame.thrust2]]) {
    if (!Number.isFinite(thrust)) continue;
    const at = [x + side * half * right[0] + 0.2 * k * up[0], y + side * half * right[1] + 0.2 * k * up[1]], way = Math.sign(thrust);
    p.arrow(...at, way * up[0], way * up[1], force * Math.abs(thrust), side < 0 ? c.il : c.lg, c.bg);
  }
  const omega = num(frame.omega, NaN);
  p.curved(x, y, plane ? 0.2 : 0.4, Math.PI / 2 - theta, clamp(-LOOKAHEAD * omega, -1.2, 1.2), c.margin, c.bg);
  p.legend([["ω", omega, c.margin]]);
}
