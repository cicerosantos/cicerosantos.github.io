// A typed C(s): an expression in the Laplace variable s, parsed (recursive descent, no eval, no new Function) into a ZPK
// { z, p, k } in rad/s (zpk.js), the form the whole lab keeps.
//
// Grammar (s in rad/s; whitespace is free; the lowercase names s and pi and the names the caller gives in vars are the only names):
//   expr     = term { ("+" | "-") term }
//   term     = unary { ("*" | "/") unary }                 no implicit product: write 2*pi, not 2pi
//   unary    = ("+" | "-") unary | power
//   power    = atom [ "^" exponent ]
//   exponent = ("+" | "-") exponent | power                 right associative: 2^3^2 = 2^9; the exponent must be a whole number
//   atom     = number | "s" | "pi" | name | "(" expr ")"
//   number   = digits [ "." digits ] [ ("e" | "E") ["+" | "-"] digits ] [ suffix ]       .5 and 5. are numbers too
//   suffix   = T G M k m u n p f (or "µ" or "μ") : 1e12 1e9 1e6 1e3 1e-3 1e-6 1e-9 1e-12 1e-15 (case matters: M is mega, m is milli)
// Also read: "−" (U+2212) as "-", "×" and "·" as "*", "π" as "pi". A comma is an error (it is a decimal comma in one language and a separator in the other).
//
// The value is kept factored, K·∏(s − zi)/∏(s − pj), so a product, a quotient or a power multiplies the factors and never expands a polynomial:
// repeated roots stay exactly repeated, and a root that appears above and below cancels. Only a sum (or a difference) of two terms forces an expansion: with
// X = kx·Zx/Px and Y = ky·Zy/Py, the poles they share are kept, and the numerator kx·Zx·Py' ± ky·Zy·Px' (Pi' the poles that are not shared) is expanded in
// x = s/w0, w0 the geometric mean of the roots' sizes, and factored again by poly.js's roots. That factoring is checked: the roots are put back together and
// must give the coefficients to 1e-9 (relative to their largest), and every root's residual must be small; a cluster of roots that the root finder spread
// around a multiple root (ε^(1/m) apart) is replaced by its mean when that still passes. A failed check is an error ("precision"), never a silent number.
//
// Errors are ExprError { code, pos, length, message, detail }: pos is the index (0-based) of the first character at fault and length how many it covers;
// codes: empty length depth number char syntax unbalanced name exponent divzero order precision.
import { cx, cmul, csub, cadd } from "../../power-labs/complex.js";
import { roots } from "./poly.js";

export const MAX_LENGTH = 500;    // characters
export const MAX_DEPTH = 50;      // nested parentheses (and nested powers)
export const MAX_ORDER = 64;      // zeros or poles of the value
export const MAX_POWER = 64;      // the exponent of something that has s in it

export class ExprError extends Error {
  constructor(code, message, pos, length = 1, detail = {}) {
    super(`${message} (at character ${pos + 1})`);
    this.name = "ExprError"; this.code = code; this.pos = pos; this.length = length; this.detail = detail;
  }
}

const SUFFIX = { T: 1e12, G: 1e9, M: 1e6, k: 1e3, m: 1e-3, u: 1e-6, "µ": 1e-6, "μ": 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };   // µ is U+00B5 (micro sign), μ U+03BC (Greek mu)
const isDigit = ch => ch >= "0" && ch <= "9";
const isLetter = ch => /[A-Za-z_]/.test(ch);
const abs = c => Math.hypot(c.re, c.im);

// ---- the factored value ----

const constant = k => ({ k, z: [], p: [] });
const isZero = v => v.k === 0;
const isConstant = v => v.z.length === 0 && v.p.length === 0;
const SAME = 1e-12;   // two roots are the same root when they differ by less than this, relative

const close = (a, b) => abs(csub(a, b)) <= SAME * Math.max(abs(a), abs(b));

// Removes a root that is both a zero and a pole.
export function cancel(v) {
  const z = v.z.slice(), p = v.p.slice();
  for (let i = z.length - 1; i >= 0; i--) {
    const j = p.findIndex(r => close(z[i], r));
    if (j >= 0) { z.splice(i, 1); p.splice(j, 1); }
  }
  return { k: v.k, z, p };
}

const tooBig = (v, pos, len) => {
  if (v.z.length > MAX_ORDER || v.p.length > MAX_ORDER) throw new ExprError("order", `the expression has more than ${MAX_ORDER} zeros or poles`, pos, len, { max: MAX_ORDER });
  if (!Number.isFinite(v.k)) throw new ExprError("number", "the result is not a finite number", pos, len);
  return v;
};

function mul(a, b, pos, len) {
  if (isZero(a) || isZero(b)) return constant(0);
  return tooBig(cancel({ k: a.k * b.k, z: a.z.concat(b.z), p: a.p.concat(b.p) }), pos, len);
}

function inv(a, pos, len) {
  if (isZero(a)) throw new ExprError("divzero", "division by zero", pos, len);
  return { k: 1 / a.k, z: a.p.slice(), p: a.z.slice() };
}

function power(a, n, pos, len) {
  if (n === 0) return constant(1);
  if (isConstant(a)) {
    if (a.k === 0 && n < 0) throw new ExprError("divzero", "division by zero (0 to a negative power)", pos, len);
    return tooBig(constant(a.k ** n), pos, len);
  }
  if (Math.abs(n) > MAX_POWER) throw new ExprError("exponent", `the exponent is beyond ${MAX_POWER}, the most this accepts on something with s in it`, pos, len, { max: MAX_POWER });
  const base = n < 0 ? inv(a, pos, len) : a, m = Math.abs(n);
  if ((base.z.length + base.p.length) * m > 2 * MAX_ORDER) throw new ExprError("order", `the expression has more than ${MAX_ORDER} zeros or poles`, pos, len, { max: MAX_ORDER });
  let out = { k: base.k ** m, z: [], p: [] };
  for (let i = 0; i < m; i++) { out.z.push(...base.z); out.p.push(...base.p); }
  return tooBig(out, pos, len);
}

// ∏ (x − r) as real coefficients, highest power first, for roots that come in conjugate pairs: { c, ok }.
function monic(rs) {
  let c = [cx(1)];
  for (const r of rs) {
    const next = c.concat(cx(0));
    c.forEach((a, i) => { next[i + 1] = csub(next[i + 1], cmul(a, r)); });
    c = next;
  }
  const size = c.reduce((t, v) => t + Math.abs(v.re), 0);
  return { c: c.map(v => v.re), ok: c.every(v => Math.abs(v.im) <= 1e-9 * Math.max(size, 1e-300)) };
}

// Horner at a complex point.
const horner = (c, x) => c.reduce((v, a) => cadd(cmul(v, x), cx(a)), cx(0));

// The center of a cluster of m roots, from the simple root of the (m − 1)th derivative nearest to the cluster's mean (Newton, complex): a multiple
// root is as accurate that way as a simple one (it is ε^(1/m) by the iteration on the polynomial itself). Real when within rounding of the axis.
function newtonMultiple(c, start, m) {
  let d = c.slice();
  for (let j = 1; j < m; j++) d = d.slice(0, -1).map((v, i) => v * (d.length - 1 - i));
  const dd = d.slice(0, -1).map((v, i) => v * (d.length - 1 - i));
  let x = cx(start.re, start.im);
  for (let i = 0; i < 40 && dd.length; i++) {
    const g = horner(d, x), h = horner(dd, x), hm = h.re * h.re + h.im * h.im;
    if (!(hm > 0)) break;
    const step = cx((g.re * h.re + g.im * h.im) / hm, (g.im * h.re - g.re * h.im) / hm);
    x = cx(x.re - step.re, x.im - step.im);
    if (Math.hypot(step.re, step.im) <= 1e-15 * Math.max(abs(x), 1e-300)) break;
  }
  return { re: x.re, im: Math.abs(x.im) <= 1e-9 * Math.max(Math.abs(x.re), 1e-3) ? 0 : x.im };
}

// The roots of the real polynomial c (highest power first) in x (exported for the closed-loop poles of design-core.js), checked: every root's residual relative to Σ|cᵢ||r|ⁱ at most 1e-9, and the roots put
// back together reproduce c to 1e-9 of its largest coefficient. Clusters (within 1e-5 of each other, relative) are replaced by their mean when that passes.
export function rootsChecked(c, pos = 0, len = 1) {
  const n = c.length - 1;
  if (n < 1) return [];
  const monicC = c.map(v => v / c[0]), top = Math.max(...monicC.map(Math.abs));
  const fit = rs => {
    const m = monic(rs);
    return m.ok ? Math.max(...m.c.map((v, i) => Math.abs(v - monicC[i]))) / top : Infinity;
  };
  const residual = r => abs(horner(c, r)) / (Math.max(...c.map((v, i) => Math.abs(v) * abs(r) ** (n - i))) || 1);
  const found = roots(c.slice()).map(r => ({ re: r.re, im: r.im }));
  // the root finder spreads a multiple root over a cluster ε^(1/m) wide: try each cluster's mean (real when it is within rounding of the axis)
  const used = new Array(found.length).fill(false), merged = [];
  found.forEach((r, i) => {
    if (used[i]) return;
    const group = [r];
    used[i] = true;
    for (let j = i + 1; j < found.length; j++)
      if (!used[j] && abs(csub(r, found[j])) <= 1e-3 * Math.max(abs(r), 1e-3)) { group.push(found[j]); used[j] = true; }
    let mean = { re: group.reduce((t, q) => t + q.re, 0) / group.length, im: group.reduce((t, q) => t + q.im, 0) / group.length };
    if (group.length > 1) mean = newtonMultiple(c, mean, group.length);
    merged.push(...Array(group.length).fill(mean));
  });
  const rs = fit(merged) <= fit(found) || fit(merged) <= 1e-12 ? merged : found;
  if (!(fit(rs) <= 1e-9) || rs.some(r => !(residual(r) <= 1e-9)))
    throw new ExprError("precision", "the sum cannot be factored reliably (the roots are too close together or too far apart); write the numerator as a product of factors", pos, len, { error: fit(rs) });
  return rs;
}

const MAX_WORK = 12000;      // Σ degree² over the sums of one expression (a sum of degree 32 is 1024; 125 of them took 1.6 s)
let work = 0;                // spent in the current parse

// X ± Y in factored form (see the header).
function add(a, b, sign, pos, len) {
  if (isZero(b)) return a;
  if (isZero(a)) return { k: sign * b.k, z: b.z, p: b.p };
  const pa = a.p.slice(), pb = b.p.slice(), common = [];
  for (let i = pa.length - 1; i >= 0; i--) {
    const j = pb.findIndex(r => close(pa[i], r));
    if (j >= 0) { common.push(pa[i]); pa.splice(i, 1); pb.splice(j, 1); }
  }
  const all = [...a.z, ...b.z, ...pa, ...pb].map(abs).filter(m => m > 0);
  const w0 = all.length ? Math.exp(all.reduce((t, m) => t + Math.log(m), 0) / all.length) : 1;
  const scale = rs => rs.map(r => cx(r.re / w0, r.im / w0));
  // numerator: kx·Zx·Py' + sign·ky·Zy·Px', each as a monic polynomial in x times w0 to the number of its roots
  const ma = monic(scale(a.z.concat(pb))), mb = monic(scale(b.z.concat(pa)));
  if (!ma.ok || !mb.ok) throw new ExprError("precision", "the roots of a factor are not in conjugate pairs", pos, len);
  const ea = a.z.length + pb.length, eb = b.z.length + pa.length;
  const ratio = sign * (b.k / a.k) * Math.exp((eb - ea) * Math.log(w0));
  if (!Number.isFinite(ratio)) throw new ExprError("precision", "the terms of the sum are too far apart in size", pos, len);
  const n = Math.max(ma.c.length, mb.c.length);
  const pad = (c) => Array(n - c.length).fill(0).concat(c);
  const A = pad(ma.c), B = pad(mb.c);
  const c = A.map((v, i) => v + ratio * B[i]);
  // a coefficient that is the difference of two of about its own size has lost its digits: below 1e-13 of them it is an exact cancellation (zero); between
  // that and 1e-7 it is rounding of the operands' own roots (checked to 1e-9), not a value, and no root of the sum can be trusted
  c.forEach((v, i) => {
    if (A[i] === 0 || B[i] === 0) return;
    const q = Math.abs(v) / (Math.abs(A[i]) + Math.abs(ratio * B[i]));
    if (q <= 1e-13) c[i] = 0;
    else if (q < 1e-7) throw new ExprError("precision", "a coefficient of the sum is the difference of two almost equal ones, and its digits are lost; write the sum as a product of factors", pos, len);
  });
  let lo = 0, hi = c.length - 1;
  while (lo <= hi && c[lo] === 0) lo++;
  if (lo > hi) return constant(0);                     // the terms cancel
  while (c[hi] === 0) hi--;                            // only an exact 0 is a root at the origin: a small coefficient is a small root
  const origin = c.length - 1 - hi;                    // roots at 0
  const core = c.slice(lo, hi + 1);
  work += (core.length - 1) ** 2;                      // finding roots costs about degree² per sum: a budget per parse keeps a hostile text from freezing the page
  if (work > MAX_WORK) throw new ExprError("complex", "the expression has too many sums of high degree to factor in reasonable time; write it as a product of factors", pos, len, { max: MAX_WORK });
  const rs = rootsChecked(core, pos, len).map(r => ({ re: r.re * w0, im: r.im * w0 }));
  const zeros = rs.concat(Array.from({ length: origin }, () => cx(0)));
  const gain = a.k * Math.pow(w0, ea - (core.length - 1 + origin)) * core[0];
  return tooBig(cancel({ k: gain, z: zeros, p: common.concat(pa, pb) }), pos, len);
}

// ---- the parser ----

export function parseExpression(text, { vars = {} } = {}) {
  work = 0;
  if (typeof text !== "string") throw new ExprError("empty", "no expression", 0);
  if (text.length > MAX_LENGTH) throw new ExprError("length", `the expression is longer than ${MAX_LENGTH} characters`, MAX_LENGTH, 1, { max: MAX_LENGTH });
  // a token list: { t: "num" | "name" | "op", v, pos, end }
  const toks = [];
  for (let i = 0; i < text.length;) {
    const ch = text[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (isDigit(ch) || (ch === "." && isDigit(text[i + 1] ?? ""))) {
      let j = i;
      while (isDigit(text[j] ?? "")) j++;
      if (text[j] === ".") { j++; while (isDigit(text[j] ?? "")) j++; }
      if (text[j] === "e" || text[j] === "E") {
        let q = j + 1;
        if (text[q] === "+" || text[q] === "-") q++;
        if (isDigit(text[q] ?? "")) { while (isDigit(text[q] ?? "")) q++; j = q; }
      }
      let v = Number(text.slice(i, j));
      if (text[j] !== undefined && text[j] in SUFFIX) { v *= SUFFIX[text[j]]; j++; }
      if ((text[j] === "e" || text[j] === "E") && !(text[j + 1] !== undefined && (isDigit(text[j + 1]) || text[j + 1] in SUFFIX)))
        throw new ExprError("syntax", `the exponent of "${text.slice(i, j + 1)}" is incomplete: digits are expected after the e`, j, 1);
      if (text[j] !== undefined && (isLetter(text[j]) || isDigit(text[j]) || text[j] === "π"))
        throw new ExprError("syntax", `unexpected "${text[j]}" after a number: write the product with * (2*pi, not 2pi) and use one suffix (k, M, u, n...)`, j, 1);
      if (!Number.isFinite(v)) throw new ExprError("number", "the number is too large", i, j - i);
      toks.push({ t: "num", v, pos: i, end: j });
      i = j;
    } else if (isLetter(ch) || ch === "π") {
      let j = i + 1;
      while (j < text.length && (isLetter(text[j]) || isDigit(text[j]))) j++;
      toks.push({ t: "name", v: ch === "π" ? "pi" : text.slice(i, j), pos: i, end: j });
      i = j;
    } else if ("+-*/^()".includes(ch) || "−×·".includes(ch)) {
      toks.push({ t: "op", v: ch === "−" ? "-" : ch === "×" || ch === "·" ? "*" : ch, pos: i, end: i + 1 });
      i++;
    } else if (ch === ",") {
      throw new ExprError("char", 'a comma is not allowed: use a point for the decimal ("2.5k")', i);
    } else throw new ExprError("char", `unexpected character "${ch}"`, i);
  }
  if (!toks.length) throw new ExprError("empty", "the expression is empty", 0);

  let at = 0, depth = 0;
  const peek = () => toks[at], isOp = v => toks[at] && toks[at].t === "op" && toks[at].v === v;
  const here = () => (toks[at] ? toks[at].pos : text.length);
  const describe = t => (t ? `"${text.slice(t.pos, t.end)}"` : "the end of the expression");
  const enter = pos => { if (++depth > MAX_DEPTH) throw new ExprError("depth", `more than ${MAX_DEPTH} levels of parentheses or powers`, pos, 1, { max: MAX_DEPTH }); };

  function expr() {
    let v = term();
    while (isOp("+") || isOp("-")) {
      const op = toks[at++];
      const start = op.pos, r = term();
      v = add(v, r, op.v === "+" ? 1 : -1, start, 1);
    }
    return v;
  }
  function term() {
    let v = unary();
    while (isOp("*") || isOp("/")) {
      const op = toks[at++];
      const start = toks[at] ? toks[at].pos : text.length, r = unary(), end = at > 0 ? toks[at - 1].end : start;
      if (op.v === "/") v = mul(v, inv(r, start, Math.max(1, end - start)), op.pos, 1);
      else v = mul(v, r, op.pos, 1);
    }
    return v;
  }
  function unary() {
    if (isOp("+")) { at++; enter(toks[at - 1].pos); const v = unary(); depth--; return v; }
    if (isOp("-")) { const t = toks[at++]; enter(t.pos); const v = unary(); depth--; return { k: -v.k, z: v.z, p: v.p }; }
    return pow();
  }
  function pow() {
    const start = here();
    const base = atom();
    if (!isOp("^")) return base;
    const caret = toks[at++];
    enter(caret.pos);
    const exp = exponent(), n = exp.v;
    depth--;
    return power(base, n, start, caret.end - start + 1);
  }
  // the exponent: a whole number, signed, written as a number, a name that is one, a parenthesized constant, or a power of them
  function exponent() {
    if (isOp("+") || isOp("-")) {
      const sign = toks[at++].v === "-" ? -1 : 1;
      enter(toks[at - 1].pos);
      const e = exponent();
      depth--;
      return { v: sign * e.v, pos: e.pos };
    }
    const pos = here(), v = pow();
    if (!isConstant(v)) throw new ExprError("exponent", "the exponent must be a number, not something with s in it", pos, Math.max(1, (toks[at - 1]?.end ?? pos) - pos));
    if (!Number.isInteger(v.k)) throw new ExprError("exponent", "the exponent must be a whole number (a power of s needs an integer exponent)", pos, Math.max(1, (toks[at - 1]?.end ?? pos) - pos), { value: v.k });
    if (Math.abs(v.k) > 1e6) throw new ExprError("exponent", "the exponent is too large", pos, Math.max(1, (toks[at - 1]?.end ?? pos) - pos));
    return { v: v.k, pos };
  }
  function atom() {
    const t = peek();
    if (!t) throw new ExprError("syntax", "the expression ends where a number, s or ( was expected", text.length, 0);
    if (t.t === "num") { at++; return constant(t.v); }
    if (t.t === "name") {
      at++;
      if (t.v === "s") return { k: 1, z: [cx(0)], p: [] };
      if (t.v === "pi") return constant(Math.PI);
      if (Object.hasOwn(vars, t.v)) {
        const v = vars[t.v];
        if (typeof v !== "number" || !Number.isFinite(v)) throw new ExprError("name", `"${t.v}" is not a finite number`, t.pos, t.end - t.pos);
        return constant(v);
      }
      throw new ExprError("name", `unknown name "${t.v}" (the names are s, pi and the ones you define)`, t.pos, t.end - t.pos, { name: t.v });
    }
    if (t.v === "(") {
      enter(t.pos);
      at++;
      if (isOp(")")) throw new ExprError("syntax", "empty parentheses", t.pos, 2);
      const v = expr();
      if (!isOp(")")) throw new ExprError("unbalanced", `missing ")" to close the "(" at character ${t.pos + 1}`, here(), 1, { open: t.pos });
      at++; depth--;
      return v;
    }
    throw new ExprError("syntax", `unexpected ${describe(t)}: a number, s or ( was expected`, t.pos, t.end - t.pos);
  }

  const value = expr();
  if (at < toks.length) {
    const t = toks[at];
    if (t.t === "op" && t.v === ")") throw new ExprError("unbalanced", 'unexpected ")" with no "(" to close', t.pos, 1);
    throw new ExprError("syntax", `unexpected ${describe(t)}: an operator (+ - * / ^) was expected`, t.pos, t.end - t.pos);
  }
  const zpk = { z: value.z, p: value.p, k: value.k };
  return { zpk, constant: isConstant(value), zero: isZero(value), order: Math.max(zpk.z.length, zpk.p.length) };
}
