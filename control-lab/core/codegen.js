// Code generation (F5): a discrete controller as text, in three forms the student can paste:
//   differenceText   the difference equation  u[k] = Σ b[i]·e[k−i] − Σ a[i]·u[k−i]  (e = ref − y)
//   luaControl       a Lua control(ref) for the lab's editor (reference(A0), analogRead(A0), pwmWrite): coefficients in locals, state in locals
//   cControl         C for firmware: control() with static state, CONTROL_REAL (float by default) and control_reset(); the
//                    names of coefficients and state carry the function's name. cCode gives { code, warnings } (floatWarnings)
// The controller is a ZPK in z (zpk.js), a { num, den } in z (highest power first) or the difference equation
// itself { b, a }; all three reduce to { b, a } with a[0] = 1, the form plant.js's differenceController runs
// and discretize.js returns. Coefficients are written with the shortest decimal that reads back as the same
// double (JavaScript's own, 17 digits at most), so the generated code computes with the exact numbers, and in
// the same order as differenceController: b0·e + b1·e1 + … − a1·u1 − …, left to right. A coefficient that is 0
// is left out of the sum and of the state. In Lua each literal carries a ".0" or an exponent so it is a float.
// options (all optional): { name, Ts, fs, method, zpkS, zpkZ, title, d0, dmin, dmax }
//   name   the function's name in C (default "control"; the Lua one is always control, the name the lab calls)
//   Ts     the sample period in s (fs = 1/Ts unless given), for the comment
//   method the discretization's name, zpkS the controller's ZPK in s and zpkZ the one in z (default: c when it is
//          a ZPK), as comments
//   d0, dmin, dmax  (Lua only, and only when one of them is given) the firmware's way of keeping the duty: the past outputs start at d0 (the
//          operating point's duty, default 0) instead of 0, which puts a controller with an integrator at rest there, and the output u is clamped
//          to [dmin, dmax] (defaults 0 and 0.9, the lab's range) before it enters the past outputs and goes to pwmWrite (anti-windup, as the lab's examples)
import { differenceEquation } from "./discretize.js";
import { roots } from "./poly.js";

const MAX_ORDER = 40;       // Lua keeps 200 locals per function and 255 upvalues; C has no such limit, the same bound keeps them alike

// Any form of the controller as { b, a } with a[0] = 1 (b padded with zeros to the length of a).
export function baOf(c) {
  let b, a;
  if (Array.isArray(c.b) && Array.isArray(c.a)) { b = c.b; a = c.a; }
  else if (Array.isArray(c.num) && Array.isArray(c.den)) {
    const pad = c.den.length - c.num.length;
    if (pad < 0) throw new Error("codegen: not causal (the numerator has more terms than the denominator)");
    b = Array(pad).fill(0).concat(c.num); a = c.den;
  } else if (Array.isArray(c.z) && Array.isArray(c.p)) ({ b, a } = differenceEquation(c));
  else throw new Error("codegen: the controller is a ZPK in z, { num, den } or { b, a }");
  if (!(a.length >= 1 && a[0] !== 0)) throw new Error("codegen: the leading denominator coefficient is 0");
  const n = Math.max(a.length, b.length), pad = v => v.concat(Array(n - v.length).fill(0));
  const out = { b: pad(b).map(v => v / a[0]), a: pad(a).map(v => v / a[0]) };
  if (![...out.b, ...out.a].every(Number.isFinite)) throw new Error("codegen: a coefficient is not a finite number");
  if (n - 1 > MAX_ORDER) throw new Error(`codegen: order ${n - 1} is beyond ${MAX_ORDER}`);
  out.a[0] = 1;
  return out;
}

// A literal for the double v, read back exactly, always with a decimal point or an exponent (a float in Lua and C).
export function literal(v) {
  if (!Number.isFinite(v)) throw new Error("codegen: not a finite number");
  const s = String(v === 0 ? 0 : v);
  return /^-?\d+$/.test(s) ? s + ".0" : s;
}

// How many past samples of e and of u the equation reads: the index of the last nonzero b and a.
const reach = v => { let n = 0; v.forEach((c, i) => { if (c !== 0) n = i; }); return n; };

// A number for a comment: 6 significant digits.
const short = v => String(Number(v.toPrecision(6)));

// Roots as the factors of a polynomial in x: real ones (x − r), conjugate pairs as (x² + c1·x + c0), a root at 0 as x.
function factors(roots, x) {
  const big = Math.max(1e-300, ...roots.map(r => Math.hypot(r.re, r.im))), out = [];
  const real = r => Math.abs(r.im) < 1e-9 * big;
  for (const r of roots.filter(r => !real(r) && r.im > 0)) out.push(`(${x}^2 ${r.re > 0 ? "-" : "+"} ${short(Math.abs(2 * r.re))}${x} + ${short(r.re * r.re + r.im * r.im)})`);
  for (const r of roots.filter(real)) out.push(Math.abs(r.re) < 1e-9 * big ? x : `(${x} ${r.re > 0 ? "-" : "+"} ${short(Math.abs(r.re))})`);
  return out;
}

// A ZPK as text: "2.2 (s + 3142) / (s + 31416)", x the variable ("s" or "z").
export function formatZpk(h, x = "s") {
  const n = factors(h.z, x), d = factors(h.p, x);
  const top = [short(h.k)].concat(n).join(" ");
  return d.length ? `${top} / ${d.length === 1 ? d[0] : "[" + d.join(" ") + "]"}` : top;
}

// The sum of the difference equation, from the names of the coefficients and of the samples, for Lua and C alike: the
// b terms in order, then the a ones subtracted, as differenceController adds them.
function sumOf({ b, a }, nb, na) {
  const t = [];
  for (let i = 0; i <= nb; i++) if (b[i] !== 0) t.push(`${t.length ? "+ " : ""}b${i} * ${i ? "e" + i : "e"}`);
  for (let i = 1; i <= na; i++) if (a[i] !== 0) t.push(`${t.length ? "- " : "-"}a${i} * u${i}`);
  return t.length ? t.join(" ") : "0.0";
}

// The equation as one line in ASCII, numerically (the a terms enter as -a[i]) or, symbolic, with b0, a1…
export function differenceText(c, { symbolic = false } = {}) {
  const { b, a } = baOf(c), nb = reach(b), na = reach(a);
  const t = [];
  for (let i = 0; i <= nb; i++) if (b[i] !== 0) t.push({ v: b[i], coef: `b${i}`, sig: i ? `e[k-${i}]` : "e[k]" });
  for (let i = 1; i <= na; i++) if (a[i] !== 0) t.push({ v: -a[i], coef: `a${i}`, neg: true, sig: `u[k-${i}]` });
  const text = t.map((q, i) => {
    const neg = symbolic ? q.neg === true : q.v < 0;
    return (i ? (neg ? " - " : " + ") : (neg ? "-" : "")) + `${symbolic ? q.coef : short(Math.abs(q.v))}*${q.sig}`;
  });
  return "u[k] = " + (text.length ? text.join("") : "0");
}

// The lines of the header comment, shared by Lua and C (each a plain sentence).
function notes(c, o) {
  const lines = [];
  if (o.title) lines.push(o.title);
  const Ts = o.Ts ?? (o.fs ? 1 / o.fs : undefined);
  if (Ts) lines.push(`Sample rate ${short(1 / Ts)} Hz (Ts = ${short(Ts)} s); called once per sample, e = ref - y.`);
  if (o.method) lines.push(`Discretization: ${o.method}.`);
  const zs = o.zpkS, zz = o.zpkZ ?? (c.z && c.p ? c : undefined);
  if (zs) lines.push(`C(s) = ${formatZpk(zs, "s")}`);
  if (zz) lines.push(`C(z) = ${formatZpk(zz, "z")}`);
  lines.push(differenceText(c));
  // one line each, and no "*/": a title or a method name cannot end the comment or start code
  return lines.map(t => t.replace(/[\r\n\u2028\u2029]+/g, " ").replace(/\*\//g, "* /"));
}

// A Lua control(ref) for the editor, in the firmware's form (the lab's contract): reference(A0), the measurement is analogRead(A0) and the duty goes out with pwmWrite;
// coefficients and the past samples as locals.
export function luaControl(c, options = {}) {
  const { b, a } = baOf(c), nb = reach(b), na = reach(a);
  const lines = notes(c, options).map(t => "-- " + t);
  const firmware = options.d0 !== undefined || options.dmin !== undefined || options.dmax !== undefined;
  const d0 = options.d0 ?? 0, dmin = options.dmin ?? 0, dmax = options.dmax ?? 0.9;
  if (firmware && !([d0, dmin, dmax].every(Number.isFinite) && dmin <= dmax)) throw new Error("codegen: d0, dmin and dmax are finite numbers with dmin <= dmax");
  // Without an integrator (1 + Σa ≠ 0, a pure gain included) the past outputs at D0 are not a fixed point: u = −Σa·D0 ≠ D0 at e = 0, and the duty would
  // jump at the first sample. The deviation form u = D0 + v keeps the state v in deviation from D0 (it starts at rest) and clamps v so u stays in range.
  const deviation = firmware && !(na >= 1 && Math.abs(1 + a.slice(1, na + 1).reduce((x, y) => x + y, 0)) <= 1e-9 * Math.max(1, ...a.slice(0, na + 1).map(Math.abs)));
  if (deviation) lines.push(`-- No integrator: the output is D0 = ${short(d0)}, the duty at rest, plus v, the controller's response, whose past values start at 0; v is clamped so that u stays in [${short(dmin)}, ${short(dmax)}] (anti-windup).`);
  else if (firmware) lines.push(`-- The past outputs start at D0 = ${short(d0)}, the duty at rest, and u is clamped to [${short(dmin)}, ${short(dmax)}] (anti-windup).`);
  lines.push("reference(A0)");
  const coeffs = (v, name, from, upto) => {
    const idx = [];
    for (let i = from; i <= upto; i++) if (v[i] !== 0) idx.push(i);
    if (idx.length) lines.push(`local ${idx.map(i => name + i).join(", ")} = ${idx.map(i => literal(v[i])).join(", ")}`);
  };
  coeffs(b, "b", 0, nb); coeffs(a, "a", 1, na);
  if (firmware) lines.push(`local D0, DMIN, DMAX = ${literal(d0)}, ${literal(dmin)}, ${literal(dmax)}`);
  const past = (name, n, init) => {
    if (n < 1) return;
    const ids = Array.from({ length: n }, (_, i) => name + (i + 1));
    lines.push(`local ${ids.join(", ")} = ${ids.map(() => init).join(", ")}`);
  };
  past("e", nb, "0.0"); past(deviation ? "v" : "u", na, firmware && !deviation ? "D0" : "0.0");
  lines.push("function control(ref)", "  local e = ref - analogRead(A0)");
  if (deviation) {
    lines.push(`  local v = ${sumOf({ b, a }, nb, na).replace(/\bu(\d+)\b/g, "v$1")}`);
    lines.push("  v = math.min(DMAX - D0, math.max(DMIN - D0, v))   -- keeps the state in range");
  } else {
    lines.push(`  local u = ${sumOf({ b, a }, nb, na)}`);
    if (firmware) lines.push("  u = math.min(DMAX, math.max(DMIN, u))   -- keeps the state in range");
  }
  const shift = (name, n) => {
    if (n < 1) return;
    const dst = Array.from({ length: n }, (_, i) => name + (n - i)), src = Array.from({ length: n }, (_, i) => (n - i - 1 ? name + (n - i - 1) : name));
    lines.push(`  ${dst.join(", ")} = ${src.join(", ")}`);
  };
  shift("e", nb); shift(deviation ? "v" : "u", na);
  lines.push(deviation ? "  pwmWrite(D0 + v)" : "  pwmWrite(u)", "end", "");
  return lines.join("\n");
}

// What the single-precision version of the coefficients does to the controller: warnings (strings) when a coefficient is beyond
// FLT_MAX, when rounding the coefficients to float moves a pole by more than 1e-3 of |1 − p| (of 1e-3 where p is within 1e-3 of
// 1: an integrator's pole has no |1 − p| to be relative to), or when it changes the DC gain (the sum of b over the sum of a;
// the sum of b alone when the controller has an integrator) by more than 1 %.
export function floatWarnings(c) {
  const { b, a } = baOf(c), FLT_MAX = 3.4028234663852886e38, out = [];
  if ([...b, ...a].some(v => Math.abs(v) > FLT_MAX)) return ["a coefficient is beyond FLT_MAX: in float it becomes infinity; use CONTROL_REAL double"];
  const fb = b.map(Math.fround), fa = a.map(Math.fround);
  const sum = v => v.reduce((s, x) => s + x, 0), integ = Math.abs(sum(a)) < 1e-9 * Math.max(...a.map(Math.abs));
  const was = roots(a.slice(0, reach(a) + 1)), now = roots(fa.slice(0, reach(a) + 1));
  let worst = 0;
  for (const p of was) {
    const q = now.reduce((m, r) => (Math.hypot(r.re - p.re, r.im - p.im) < Math.hypot(m.re - p.re, m.im - p.im) ? r : m), now[0]);
    worst = Math.max(worst, Math.hypot(q.re - p.re, q.im - p.im) / Math.max(Math.hypot(1 - p.re, p.im), 1e-3));
  }
  if (worst > 1e-3) out.push(`rounding the coefficients to float moves a pole by ${(worst * 100).toPrecision(2)} % of |1 - p|: use CONTROL_REAL double`);
  const gain = integ ? [sum(b), sum(fb)] : [sum(b) / sum(a), sum(fb) / sum(fa)];
  const change = Math.abs(gain[1] - gain[0]) / Math.abs(gain[0]);
  if (change > 0.01) out.push(`rounding the coefficients to float changes the DC gain ${integ ? "(the sum of b)" : ""} by ${(change * 100).toPrecision(2)} %: use CONTROL_REAL double`);
  return out;
}

// C for firmware: { code, warnings }. Names of the coefficients and of the state carry the function's name (name_b0, name_e1: two
// controllers fit in one file), control() and name_reset(); CONTROL_REAL (define it as double for the host tests) throughout.
export function cCode(c, options = {}) {
  const { b, a } = baOf(c), nb = reach(b), na = reach(a);
  const name = options.name ?? "control", P = name + "_";
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error("codegen: the name is not a C identifier");
  const lines = ["/*"].concat(notes(c, options).map(t => " * " + t), [" */", "#ifndef CONTROL_REAL", "#define CONTROL_REAL float", "#endif", ""]);
  const bn = i => `${P}b${i}`, an = i => `${P}a${i}`, en = i => `${P}e${i}`, un = i => `${P}u${i}`;
  for (let i = 0; i <= nb; i++) if (b[i] !== 0) lines.push(`static const CONTROL_REAL ${bn(i)} = ${literal(b[i])};`);
  for (let i = 1; i <= na; i++) if (a[i] !== 0) lines.push(`static const CONTROL_REAL ${an(i)} = ${literal(a[i])};`);
  const states = [];
  for (let i = 1; i <= nb; i++) states.push(en(i));
  for (let i = 1; i <= na; i++) states.push(un(i));
  if (states.length) lines.push(`static CONTROL_REAL ${states.map(s => s + " = 0").join(", ")};`);
  lines.push("", `void ${name}_reset(void)`, "{");
  for (const s of states) lines.push(`    ${s} = 0;`);
  lines.push("}", "", `CONTROL_REAL ${name}(CONTROL_REAL ref, CONTROL_REAL y)`, "{");
  if (b[0] !== 0 || nb >= 1) lines.push("    CONTROL_REAL e = ref - y;");
  else lines.push("    (void)ref;", "    (void)y;");          // a controller that never reads the error
  const sum = [];
  for (let i = 0; i <= nb; i++) if (b[i] !== 0) sum.push(`${sum.length ? "+ " : ""}${bn(i)} * ${i ? en(i) : "e"}`);
  for (let i = 1; i <= na; i++) if (a[i] !== 0) sum.push(`${sum.length ? "- " : "-"}${an(i)} * ${un(i)}`);
  lines.push(`    CONTROL_REAL u = ${sum.length ? sum.join(" ") : "0.0"};`);
  for (let i = nb; i >= 1; i--) lines.push(`    ${en(i)} = ${i > 1 ? en(i - 1) : "e"};`);
  for (let i = na; i >= 1; i--) lines.push(`    ${un(i)} = ${i > 1 ? un(i - 1) : "u"};`);
  lines.push("    return u;", "}", "");
  return { code: lines.join("\n"), warnings: floatWarnings(c) };
}

export const cControl = (c, options) => cCode(c, options).code;
