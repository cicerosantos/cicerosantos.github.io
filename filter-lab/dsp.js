// The filter lab's numbers, with no page in them (tests/filter_lab runs this file in node): the theoretical
// response of b and a, the FFT of the impulse response, the plan of the sweep, the comparisons the page
// reports and the vertical ranges of its plots. Frequencies in Hz, gains in dB, phases in degrees in (-180, 180].
export const IMPULSE_N = 8192;   // samples of the impulse response (a power of two, for the FFT)
export const LONG_N = 65536;     // the longer record, for a response that has not died out by IMPULSE_N
export const STEP_N = 4096;      // samples of the step response
export const TONE_M = 2048;      // samples of a tone's record; the filter settles for one or more records, then two are measured
export const TONES = 48;         // tones of the sweep, log spaced (fewer when the bins repeat)
export const FLOOR_DB = -100;    // below this the comparisons stop: it is rounding noise, not a response
export const AGREE_DB = 1, AGREE_DEG = 5;   // the two measures agree when they differ by less than this

export const toDb = (re, im) => 20 * Math.log10(Math.hypot(re, im));
export const toDeg = (re, im) => Math.atan2(im, re) * 180 / Math.PI;
// A phase difference, wrapped into (-180, 180]
export const wrapDeg = d => { const w = ((d + 180) % 360 + 360) % 360 - 180; return w === -180 ? 180 : w; };

// "1, -1.8 0.81" or "[1; 2]": the numbers of a coefficient list, separated by commas, semicolons or spaces, with a dot
// as the decimal mark. { values } or { error: "empty" | "number" | "count" }.
export function parseCoefficients(text) {
  const parts = String(text).replace(/[\[\](){}]/g, " ").replace(/−/g, "-").split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) return { error: "empty" };
  if (parts.length > 64) return { error: "count" };
  const values = parts.map(p => /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(p) ? Number(p) : NaN);
  const at = values.findIndex(v => !Number.isFinite(v));   // the first that is no number: the page says which
  return at >= 0 ? { error: "number", at, text: parts[at] } : { values };
}

// H(e^{jw}) = B(z)/A(z) at f Hz, with z^-1 = e^{-jw}: [re, im]. b and a are the coefficients of z^0, z^-1, z^-2, ...
export function responseAt(b, a, f, fs) {
  const w = 2 * Math.PI * f / fs;
  const poly = p => { let re = 0, im = 0; p.forEach((v, k) => { re += v * Math.cos(k * w); im -= v * Math.sin(k * w); }); return [re, im]; };
  const [nr, ni] = poly(b), [dr, di] = poly(a), d = dr * dr + di * di;
  return [(nr * dr + ni * di) / d, (ni * dr - nr * di) / d];
}

// Whether an impulse response has something (over `share` of its peak) later than three quarters of its record. Steps of 90° or more between
// bins (a delay over a quarter of the record) are caught by the unwrapping itself; but from three quarters on an echo's turns alias to a
// small or a backward step, which nothing in the curve shows, so the unwrapped phase of that FFT is not to be believed.
export function lateTail(h, share = 1e-3) {
  let peak = 0;
  for (const v of h) peak = Math.max(peak, Math.abs(v));
  for (let i = Math.floor(h.length * 3 / 4) + 1; i < h.length; i++) if (Math.abs(h[i]) > share * peak) return true;
  return false;
}

// The response of a reference { b, a, sections?, gain? }: a cascade is the product of its sections' responses (times its gain), not of the
// expanded polynomial, whose coefficients cancel (the 6th-order equalizer is up to 24 dB off at 1 MHz): [re, im]
export function responseOf(ref, f, fs) {
  if (!ref.sections) return responseAt(ref.b, ref.a, f, fs);
  let re = ref.gain ?? 1, im = 0;
  for (const s of ref.sections) { const [r, i] = responseAt(s.b, s.a, f, fs); [re, im] = [re * r - im * i, re * i + im * r]; }
  return [re, im];
}

// The radix-2 FFT, in place (re and im are the same power-of-two length).
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = -2 * Math.PI / size, wr = Math.cos(angle), wi = Math.sin(angle), half = size >> 1;
    for (let start = 0; start < n; start += size) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const u = start + k, v = u + half, tr = re[v] * cr - im[v] * ci, ti = re[v] * ci + im[v] * cr;
        re[v] = re[u] - tr; im[v] = im[u] - ti; re[u] += tr; im[u] += ti;
        const next = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = next;
      }
    }
  }
}

// A response: { f, db, deg } arrays, one point per frequency.
const response = () => ({ f: [], db: [], deg: [] });

// The impulse response h (to an impulse of amplitude amp) as a frequency response, bins 1 to N/2: the transform of
// h/amp. The response is only the filter's up to the record's length: see diagnose() in measure.js.
export function impulseSpectrum(h, amp, fs) {
  const n = h.length, re = Float64Array.from(h, v => v / amp), im = new Float64Array(n);
  fft(re, im);
  const out = response();
  for (let k = 1; k <= n / 2; k++) { out.f.push(k * fs / n); out.db.push(toDb(re[k], im[k])); out.deg.push(toDeg(re[k], im[k])); }
  return out;
}

// The sweep's tones: c whole cycles in m samples, c log spaced from 1 to just under m/2, so each one is exactly a bin
// of the tone's record (and, with 2m the impulse's length, of the impulse's FFT). [{ c, m, f }]
export function sweepPlan(fs, m = TONE_M, count = TONES) {
  const top = m / 2 - 1, seen = new Set(), plan = [];
  for (let i = 0; i < count; i++) {
    const c = Math.round(Math.pow(top, i / (count - 1)));
    if (!seen.has(c)) { seen.add(c); plan.push({ c, m, f: c * fs / m }); }
  }
  return plan;
}

// Whether an impulse response grows without limit: split in eight windows, the largest sample of each of the last
// four is over 1.05 times the largest of the window before it. A stable filter's response does not (a late peak, a
// delayed pulse, a slow decay are not growth), an integrator's constant tail does not, an unstable pole's does, even
// one just outside the unit circle that takes thousands of samples to overflow.
export function grows(h) {
  const w = Math.floor(h.length / 8), peak = [];
  for (let k = 0; k < 8; k++) { let p = 0; for (let i = k * w; i < (k + 1) * w; i++) p = Math.max(p, Math.abs(h[i])); peak.push(p); }
  return [4, 5, 6, 7].every(k => peak[k] > 1.05 * peak[k - 1]);
}

// Whether a response has died out by the end of its record: the largest sample of the last eighth is under 1e-7 of
// the largest of all. An integrator's, a slow pole's or a ringing resonance's has not; the FFT of such a record is
// the response of the record's window, not the filter's (the sweep is not affected).
export function diedOut(h) {
  let peak = 0, tail = 0;
  for (let i = 0; i < h.length; i++) peak = Math.max(peak, Math.abs(h[i]));
  for (let i = Math.floor(h.length * 7 / 8); i < h.length; i++) tail = Math.max(tail, Math.abs(h[i]));
  return Number.isFinite(peak) && tail <= 1e-7 * peak;
}

// The number of samples a response takes to settle at its final value: one past the last sample that is more than
// 1e-6 of the response's peak away from the mean of the last eighth (an integrator's constant tail is its final value).
// A delay of n samples is n + 1; a response that never settles is the record's length.
export function responseLength(h, tol = 1e-6) {
  let peak = 0, sum = 0, count = 0;
  for (let i = 0; i < h.length; i++) peak = Math.max(peak, Math.abs(h[i]));
  for (let i = Math.floor(h.length * 7 / 8); i < h.length; i++) { sum += h[i]; count++; }
  const final = sum / count;
  for (let i = h.length - 1; i >= 0; i--) if (Math.abs(h[i] - final) > tol * peak) return i + 1;
  return 0;
}

// Whether a response keeps oscillating at a constant size: the largest sample of each of the last four of eight windows is within
// 1 % of the others (not dying out, not growing) and the tail changes sign (an integrator's constant tail does not). A pair of poles
// on the unit circle does this; no measurement of a longer record, a higher cutoff or a lower rate would settle it.
export function marginal(h) {
  const w = Math.floor(h.length / 8), peaks = [];
  for (let k = 4; k < 8; k++) { let p = 0; for (let i = k * w; i < (k + 1) * w; i++) p = Math.max(p, Math.abs(h[i])); peaks.push(p); }
  const low = Math.min(...peaks), high = Math.max(...peaks);
  let crossings = 0;
  for (let i = 4 * w + 1; i < h.length; i++) if ((h[i] > 0) !== (h[i - 1] > 0) && h[i] !== 0 && h[i - 1] !== 0) crossings++;
  return Number.isFinite(high) && low > 0 && high <= 1.01 * low && crossings >= 8;
}

// Whether two readings of a tone, [re, im] each, taken one record apart, are the same: the filter has settled. A
// nonlinear filter's readings differ a little by rounding (loose).
export function steady(a, b, loose = false) {
  const [relative, absolute] = loose ? [2e-2, 1e-5] : [1e-5, 1e-10];
  return Math.hypot(a[0] - b[0], a[1] - b[1]) <= relative * Math.max(Math.hypot(a[0], a[1]), Math.hypot(b[0], b[1])) + absolute;
}

// The reference's response at the frequencies of a measured response; the error where the reference is above FLOOR_DB:
// the largest gap in dB and in degrees, and the frequency of the dB one. null with no such point.
export function referenceError(measured, b, a, fs, ref = null) {
  let db = 0, deg = 0, at = null, points = 0;
  measured.f.forEach((f, i) => {
    const [re, im] = ref ? responseOf(ref, f, fs) : responseAt(b, a, f, fs), refDb = toDb(re, im);
    if (!(refDb > FLOOR_DB) || !Number.isFinite(measured.db[i])) return;
    points++;
    const gap = Math.abs(measured.db[i] - refDb), turn = Math.abs(wrapDeg(measured.deg[i] - toDeg(re, im)));
    if (gap > db || at === null) { db = Math.max(db, gap); at = f; }
    deg = Math.max(deg, turn);
  });
  return points ? { db, deg, f: at } : null;
}

// How far the sweep and the impulse's FFT are from each other, over the sweep's tones, where both are above FLOOR_DB.
// { db, deg, f } of the largest gap in dB, or null with no common point. The impulse's bins are the tones' own.
export function compare(sweep, impulse) {
  let db = 0, deg = 0, at = null, points = 0;
  sweep.f.forEach((f, i) => {
    const k = nearest(impulse.f, f);
    if (k < 0 || Math.abs(Math.log(impulse.f[k] / f)) > 1e-6) return;
    if (!(sweep.db[i] > FLOOR_DB && impulse.db[k] > FLOOR_DB)) return;
    points++;
    const gap = Math.abs(sweep.db[i] - impulse.db[k]), turn = Math.abs(wrapDeg(sweep.deg[i] - impulse.deg[k]));
    if (gap > db || at === null) { db = gap; at = f; }
    deg = Math.max(deg, turn);
  });
  return points ? { db, deg, f: at } : null;
}

// The index of the value of a sorted list nearest to x on a log scale, -1 for an empty list.
export function nearest(list, x) {
  if (!list.length) return -1;
  let lo = 0, hi = list.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] < x) lo = mid + 1; else hi = mid; }
  if (lo > 0 && Math.abs(Math.log(x / list[lo - 1])) < Math.abs(Math.log(list[lo] / x))) lo--;
  return lo;
}

// The vertical range of the gain plot, in dB, for every curve given: from the highest value, rounded up to 10 dB,
// down to the lowest, but never more than 100 dB below the highest (a zero of transmission would stretch the
// axis to -300 dB) and never less than 40 dB. { low, high, ticks, cut } with cut when a curve goes below low.
export function gainRange(curves) {
  let max = -Infinity, min = Infinity;
  for (const c of curves) for (const v of c) if (Number.isFinite(v)) { max = Math.max(max, v); min = Math.min(min, v); }
  if (!Number.isFinite(max)) return { low: -60, high: 10, ticks: [-60, -40, -20, 0], cut: false };
  const high = Math.ceil((max + 0.5) / 10) * 10;
  let low = Math.floor(Math.max(min, high - 100) / 10) * 10;
  if (high - low < 40) low = high - 40;
  const step = high - low > 100 ? 40 : high - low > 50 ? 20 : 10;
  const ticks = [];
  for (let v = Math.ceil(low / step) * step; v <= high; v += step) ticks.push(v);
  return { low, high, ticks, cut: min < low };
}

// The length of a time response worth showing: past the last sample that is more than 1 % of the response's span
// from its final value (the impulse's span is its peak; the step's, its distance from the start to the end), a
// little more, rounded up to 16, 32, 64, ..., at most max. A response that never settles shows max.
export function showLength(y, max = 2048) {
  const end = y[y.length - 1];
  let span = 0;
  for (const v of y) span = Math.max(span, Math.abs(v - end));
  let last = 0;
  if (span > 0 && Number.isFinite(span)) for (let i = y.length - 1; i >= 0; i--) if (Math.abs(y[i] - end) > 0.01 * span) { last = i; break; }
  if (!(last < y.length * 0.9)) return max;   // still moving at the end of the record
  let n = 16;
  while (n < last * 1.25 + 4 && n < max) n *= 2;
  return Math.min(n, max);
}
