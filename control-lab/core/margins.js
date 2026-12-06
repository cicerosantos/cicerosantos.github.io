// Loop gain, margins and closed-loop poles of a sampled loop. A loop is a function f → complex (a
// frequency in Hz); zResponse and delay build its factors from ZPKs, polynomial pairs in z or discrete
// plants (ss.js's zohTf), and product multiplies them. The sweep and the margins are loop.js's
// (response, margins): the phase margin at the highest 0 dB crossing, the gain margin where the phase
// crosses −180°. That convention is a verdict only for a loop that is stable open and has one
// crossing; loopMargins adds what a plant with a pole outside the circle needs (see there).
import { cx, cmul, cexpj } from "../../power-labs/complex.js";
import { frequencies, response, margins } from "../../assets/pcl/loop.js";
import { evalZpk } from "./zpk.js";
import { ringingWarnings } from "./discretize.js";
import { evalSs } from "./ss.js";
import { polyval, polymul, polyadd, roots, fromRoots, trim } from "./poly.js";

// f → H(e^{j2πfT}) of a ZPK, a { num, den } in z or a discrete plant. The plant is evaluated from its
// state space, exact at any T. A { num, den } is evaluated as the polynomials in w = z − 1 (tfInW), with
// w = −2sin²(θ/2) + j·sin θ as evalSs does, so that nothing is lost as θ → 0 and a pole at z = 1 gives
// an infinite L there (in z the rounding of its coefficients gives a finite one, and false crossings).
export function zResponse(h, T) {
  if (h.ss) {
    if (Math.abs(h.T - T) > 1e-9 * T) throw new Error("zResponse: the plant was discretized at another period");
    return f => evalSs(h, f);
  }
  if (!h.num) return f => evalZpk(h, cexpj(2 * Math.PI * f * T));
  const { num, den } = tfInW(h);
  return f => {
    const th = 2 * Math.PI * f * T, s2 = Math.sin(th / 2), w = cx(-2 * s2 * s2, Math.sin(th));
    const n = polyval(num, w), d = polyval(den, w), m = d.re * d.re + d.im * d.im;
    return cx((n.re * d.re + n.im * d.im) / m, (n.im * d.re - n.re * d.im) / m);
  };
}

// f → e^{−j2πf·delay}, a pure delay in seconds (e^{−sT/2} is the ZOH's, approximately).
export const delay = seconds => f => cexpj(-2 * Math.PI * f * seconds);

export const product = (...fs) => f => fs.reduce((v, g) => cmul(v, g(f)), cx(1));

// The two frequencies where a sampled loop's response is real, z = 1 (f = 0) and, with the sampling
// period T, z = −1 (f = 1/(2T)): the Nyquist plot meets the real axis there whatever the sweep does,
// and the sweep (which stops short of fs/2 and starts above 0) cannot see it. L real and negative,
// finite, is a crossing of −180° with dB = 20·log|L|. With an integrator L(1) is infinite (the sweep
// reads NaN or ∞: the plant's state space and a ZPK give it exactly, and a { num, den } does once its
// rounding residue is dropped, see tfInW): the plot comes from −180° or −90° at infinite gain, and
// the gain can fall without limit, so there is no crossing. A real positive L is not a crossing
// either, and an |L| under 1e-12 is a zero (two Tustin zeros at −1 give L(−1) = 0, which the
// evaluation at e^{jπ} reads as ~1e-32 with a sign: not a crossing of −180°, and no gain margin).
function endCrossings(loop, T) {
  const out = [];
  const at = (f, where) => {
    const v = loop(f), m = Math.hypot(v.re, v.im);
    if (Number.isFinite(m) && m > 1e-12 && v.re < 0 && Math.abs(v.im) <= 1e-9 * m) out.push({ f, db: 20 * Math.log10(m), at: where });
  };
  at(0, "dc");
  if (T !== undefined) at(1 / (2 * T), "nyquist");
  return out;
}

// Where the phase crosses −180° (mod 360°) over the sweep: [{ f, db }] by interpolation, in the
// order of the frequency.
function phaseCrossings({ db, phase }, freqs) {
  const out = [];
  for (let j = 0; j + 1 < freqs.length; j++) {
    const a = phase[j] + 180, b = phase[j + 1] + 180;
    for (let m = Math.ceil(Math.min(a, b) / 360); m * 360 <= Math.max(a, b); m++) {
      const L = 360 * m;
      if ((a < L) === (b < L)) continue;
      const x = (L - a) / (b - a);
      const f = freqs[j] * (freqs[j + 1] / freqs[j]) ** x;
      out.push({ f, db: db[j] + x * (db[j + 1] - db[j]) });
    }
  }
  return out;
}

// Margins of a loop over [from, to] Hz, log-spaced. Fields:
//   fc, pm, cross, gain, gm   loop.js's: the highest 0 dB crossing and the phase margin there; the
//                  phase crossing of −180° nearest to it and its gain margin gm = −dB. They are null
//                  without a 0 dB crossing (which, for a plant with an unstable pole, may mean an
//                  unstable loop as well as a stable one). Read gm only for a loop stable open. When
//                  loop.js finds no gm, gm and gain are those of the crossing below 0 dB nearest to
//                  0 dB among all of `crossings` (the ones at z = ±1, a first-order plant with a
//                  proportional gain crossing at fs/2, and the sweep's that loop.js does not
//                  take); this gain has no phase, loop.js's has.
//   crossings      every phase crossing of −180° (mod 360°), [{ f, db }], and, apart from the sweep,
//                  the ones at f = 0 and f = 1/(2T) where L is real and negative (at: "dc" or
//                  "nyquist"; the sweep does not reach them, and the Nyquist one needs T). None at
//                  f = 0 if L is infinite there (an integrator), none at either if L is 0 there.
//   gainUp         dB the gain can rise before the closed loop reaches the critical point (the
//                  smallest −db among the crossings below 0 dB), null if no crossing is below
//   gainDown       dB the gain can fall before it does (the smallest db among the crossings above
//                  0 dB), null if no crossing is above 0 dB (an integrator in the loop makes none at f = 0,
//                  but it can still have one: see the buck's "unstable" scenario). Both are the distance in dB to the critical
//                  point, a margin only when the loop is stable: for an unstable loop, or one
//                  stable open but not closed (a buck with its gain too high), they read as how much
//                  the gain must change to get to the point, not as room to move. A plant with an
//                  unstable pole needs gain, so gainDown is the margin that matters there.
// Given closed = { c, p } (the controller, ZPK or { num, den } in z, and the discrete plant of
// zohTf: what stability() takes) the verdict is added: rho, stable, poles, openLoopUnstable. The
// Bode margins alone are not a verdict for a plant with an unstable pole, and only the closed-loop
// poles are. With T the sweep is checked against the Nyquist frequency, 1/(2T), beyond which the
// response mirrors.
export function loopMargins(loop, { from, to, perDecade = 200, T, closed }) {
  if (T !== undefined && !(to < 1 / (2 * T))) throw new Error("loopMargins: the sweep reaches the Nyquist frequency");
  const freqs = frequencies({ from, to }, perDecade), resp = response(freqs, loop);
  const ends = endCrossings(loop, T);
  const crossings = ends.filter(c => c.at === "dc").concat(phaseCrossings(resp, freqs), ends.filter(c => c.at === "nyquist"));
  const up = crossings.filter(c => c.db < 0).map(c => -c.db), down = crossings.filter(c => c.db > 0).map(c => c.db);
  const m = margins(resp, freqs) || { fc: null, cross: null, pm: null, gain: null, gm: null };
  if (m.fc !== null && m.gm === null && up.length) {
    const c = crossings.filter(x => x.db < 0).reduce((a, x) => (x.db > a.db ? x : a));
    m.gain = c; m.gm = -c.db;
  }
  return { ...m, crossings, gainUp: up.length ? Math.min(...up) : null, gainDown: down.length ? Math.min(...down) : null, ...(closed ? stability(closed.c, closed.p) : {}) };
}

// A polynomial of the discrete plant's δ form as one in w = z − 1 = Tδ, scaled by T^m (m the degree
// of the denominator, the same for numerator and denominator): the coefficients stay of the size of
// the poles' offsets from 1 instead of the powers of 1/T.
const inW = (p, T, m) => p.map((c, i) => c * T ** (m - (p.length - 1 - i)));
const shifted = r => cx(r.re - 1, r.im);

// p(z) as a polynomial in w = z − 1 (Taylor shift by repeated synthetic division). The coefficients
// given are taken as exact: a controller written as a polynomial in z has had its poles near z = 1
// rounded into the coefficients, and what the shift recovers is that rounded controller. The
// rounding leaves a residue of the order of ε·2^n·Σ|c| where the true w coefficient is zero (a
// pole at z = 1), which would spread that pole as (residue)^(1/m), up to 1e-3 for a triple pole at
// 1 µs; tfInW drops it.
function shiftToW(p) {
  const c = p.slice(), n = c.length;
  for (let k = 0; k < n - 1; k++) for (let j = 1; j < n - k; j++) c[j] += c[j - 1];
  return c;
}

// A { num, den } in z as polynomials in w = z − 1: both shifted, and in the denominator the
// coefficients no larger than the rounding level of the shift, n·ε·Σ|den_z| (n its length, ε =
// 2.2e-16; the residues seen are 3e-15 at most up to n = 7), set to zero. A true coefficient that
// small cannot be told from the residue of a pole at z = 1, which is what the rounding of den_z makes
// of it. With this a pole at 1 is exact (L(1) is infinite, the open-loop count has no false pole
// outside) and a PII holds up to 1 µs (the review's 60-digit references: ρ within 1e-5 of 1 − ρ at
// 3 µs and 1 µs).
//
// The coefficients are not the controller's, though, only its rounded image, and the shift cannot
// give back what the rounding took: a PIII at 1 µs has num_w(0) = 2k′(aT)³ ≈ 1e-17, under the
// rounding of the numerator, which comes out 0 or with the wrong sign, and a stable loop reads
// unstable (and, with the cut taking a true coefficient, the other way too). `ill` is true when a
// coefficient of the numerator, 0 included, or one the cut leaves in the denominator, is under
// ILL = 30 times its polynomial's rounding level: the controller has a root so near z = 1 that the
// pair does not determine it (the PII's numerator, at 50 times, is not flagged down to 1 µs; the
// PIII's, at 8 times or less, is, wherever the verdict is wrong in the review's scan of 1600
// controllers). stability() then warns: only the ZPK of discretize is exact there. A zero of the
// controller at z = 1 written as a pair is flagged too, a false alarm that costs only the ZPK.
const ILL = 30;
function tfInW(h) {
  const num = trim(h.num), den = trim(h.den);      // leading zeros (a difference equation with b0 = 0) are not part of the polynomial
  const level = p => 2.2e-16 * p.length * p.reduce((t, v) => t + Math.abs(v), 0);
  const nw = shiftToW(num), dw = shiftToW(den), ln = level(num), ld = level(den);
  const cut = dw.map(v => (Math.abs(v) <= ld ? 0 : v));
  return { num: nw, den: cut, ill: nw.some(v => Math.abs(v) < ILL * ln) || cut.some(v => v !== 0 && Math.abs(v) < ILL * ld) };
}

const ILL_WARNING = "controller given as polynomial coefficients is ill-conditioned at this sampling rate: give it as poles and zeros (ZPK); its rho, stable and margins may be wrong";

// The unity-feedback loop c·p as polynomials in w = z − 1: { num, den }, the controller's and the
// plant's own dens and the controller's and plant's poles in z (for the count of unstable ones). A
// ZPK controller goes root by root, which keeps clustered roots apart; a { num, den } in z goes by
// the shift of its coefficients, with no roots found in z.
function loopInW(c, p) {
  if (!p.delta) throw new Error("margins: pass the discrete plant of zohTf (the polynomials in z lose the poles clustered near z = 1)");
  const T = p.T, m = p.delta.den.length - 1;
  let numC, denC, poles, ill = false;
  if (c.num) {
    ({ num: numC, den: denC, ill } = tfInW(c));
    poles = denC.length > 1 ? roots(denC).map(r => cx(1 + r.re, r.im)) : [];
  } else {
    numC = fromRoots(c.z.map(shifted)).map(v => v * c.k); denC = fromRoots(c.p.map(shifted));
    poles = c.p;
  }
  const numP = inW(p.delta.num, T, m), denP = inW(p.delta.den, T, m);
  return { num: polymul(numC, numP), den: polymul(denC, denP), denP, poles, ill };
}

// Poles of the unity-feedback loop c·p, as { re, im } in z. c is a ZPK or { num, den } in z, p is a
// discrete plant from zohTf: the roots are found in w = z − 1, where poles near z = 1 stay apart
// (the polynomial in z loses ε^(1/m) of them). A controller given as ZPK is exact; as { num, den }
// in z it is only as good as its coefficients (see tfInW). A p without delta (a bare { num, den }
// in z) throws.
export function closedLoopPoles(c, p) {
  const { num, den } = loopInW(c, p);
  return roots(polyadd(den, num)).map(r => cx(1 + r.re, r.im));
}

export const spectralRadius = poles => Math.max(...poles.map(r => Math.hypot(r.re, r.im)));

// The verdict on the closed loop of c and p (as closedLoopPoles takes them): { poles, rho, stable,
// openLoopUnstable, warnings }, rho the spectral radius, stable = rho < 1, openLoopUnstable the number
// of poles of c·p outside the unit circle (a pole at z = 1, an integrator, is not counted; those of a
// controller given as { num, den } are the roots in w of tfInW's polynomial, shifted back) and
// warnings the closed-loop poles that ring slowly (discretize.js's ringingWarnings: Re z < 0 and
// |z| > 0.99), the ones that "stable" does not show (an ideal PD by Tustin gives −0.99997), and a
// text when the controller is a { num, den } whose coefficients are too near the rounding level to determine it (tfInW).
export function stability(c, p) {
  const poles = closedLoopPoles(c, p), rho = spectralRadius(poles);
  const { denP, poles: cp, ill } = loopInW(c, p);
  const outside = r => Math.hypot(r.re, r.im) > 1 + 1e-9;
  const open = cp.concat(roots(denP).map(r => cx(1 + r.re, r.im))).filter(outside).length;
  return { poles, rho, stable: rho < 1, openLoopUnstable: open, warnings: ringingWarnings(poles, "closed-loop").concat(ill ? [ILL_WARNING] : []) };
}
