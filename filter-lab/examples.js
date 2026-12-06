// The filter lab's ready-made examples: the code (in English, with a short comment: the lab's code is English whatever the language of the page) and, for each one, the
// theoretical b and a the page fills the reference with, as functions of the sampling rate. The code and the
// reference compute the same design, so the error the page shows is the measurement's (and the quantization's).
// An example is { id, title: { en, pt }, fs, code, knobs, ref(fs, v) → { b, a } | null }: the code is one text, in English (the page's texts are
// the only ones translated), and knobs lists the knobs of its code, [{ key, name }], v holding their current values by key: refmatch.js matches
// them by name, and the reference only applies to a code that declares exactly them. The course's PI and 2p2z
// use only numbers of the notes (the sources are in the comments of each); the others are textbook designs.

const TAU = 2 * Math.PI;

// ---- the designs, once in JS for the reference ----
// the 2nd-order low-pass by the bilinear transform with prewarping: Butterworth for Q = 1/sqrt(2)
const biquadLowpass = (fc, Q, fs) => {
  const K = Math.tan(Math.PI * fc / fs), n = 1 / (1 + K / Q + K * K);
  return { b: [K * K * n, 2 * K * K * n, K * K * n], a: [1, 2 * (K * K - 1) * n, (1 - K / Q + K * K) * n] };
};
const butterworth = (fc, fs) => biquadLowpass(fc, Math.SQRT1_2, fs);
const firTaps = (N, fc, fs) => {
  const M = (N - 1) / 2, h = [];
  for (let n = 0; n < N; n++) {
    const k = n - M;
    h.push((k === 0 ? 2 * fc / fs : Math.sin(TAU * fc / fs * k) / (Math.PI * k)) * (0.54 - 0.46 * Math.cos(TAU * n / (N - 1))));
  }
  const sum = h.reduce((s, v) => s + v, 0);
  return h.map(v => v / sum);
};

// The Audio EQ Cookbook's three biquads (R. Bristow-Johnson), shelves with S = 1, normalized by a0: { b, a }
export const eqPeaking = (f, dB, Q, fs) => {
  const A = 10 ** (dB / 40), w = TAU * f / fs, c = Math.cos(w), al = Math.sin(w) / (2 * Q), a0 = 1 + al / A;
  return { b: [(1 + al * A) / a0, -2 * c / a0, (1 - al * A) / a0], a: [1, -2 * c / a0, (1 - al / A) / a0] };
};
export const eqLowShelf = (f, dB, fs) => {
  const A = 10 ** (dB / 40), w = TAU * f / fs, c = Math.cos(w), k = Math.sqrt(2 * A) * Math.sin(w), a0 = (A + 1) + (A - 1) * c + k;
  return { b: [A * ((A + 1) - (A - 1) * c + k) / a0, 2 * A * ((A - 1) - (A + 1) * c) / a0, A * ((A + 1) - (A - 1) * c - k) / a0],
           a: [1, -2 * ((A - 1) + (A + 1) * c) / a0, ((A + 1) + (A - 1) * c - k) / a0] };
};
export const eqHighShelf = (f, dB, fs) => {
  const A = 10 ** (dB / 40), w = TAU * f / fs, c = Math.cos(w), k = Math.sqrt(2 * A) * Math.sin(w), a0 = (A + 1) - (A - 1) * c + k;
  return { b: [A * ((A + 1) + (A - 1) * c + k) / a0, -2 * A * ((A - 1) + (A + 1) * c) / a0, A * ((A + 1) + (A - 1) * c - k) / a0],
           a: [1, 2 * ((A - 1) - (A + 1) * c) / a0, ((A + 1) - (A - 1) * c - k) / a0] };
};
// the polynomials of z^-1 multiplied
const convolve = (p, q) => { const out = Array(p.length + q.length - 1).fill(0); p.forEach((x, i) => q.forEach((y, j) => { out[i + j] += x * y; })); return out; };
// the equalizer: the three sections in cascade and the output gain, as one transfer function (6th order)
export const equalizer = (fs, v = {}) => {
  const sections = [eqLowShelf(v.lf ?? 100, v.lg ?? 4, fs), eqPeaking(v.mf ?? 1000, v.mg ?? -6, v.mq ?? 2, fs), eqHighShelf(v.hf ?? 8000, v.hg ?? 3, fs)];
  const gain = 10 ** ((v.og ?? 0) / 20);
  // sections too: the phase is summed section by section (assets/pcl/phase.js), the roots of a cascade being too close for one polynomial
  return { b: sections.reduce((p, s) => convolve(p, s.b), [gain]), a: sections.reduce((p, s) => convolve(p, s.a), [1]), sections, gain };
};

export const EXAMPLES = [
  {
    id: "moving-average",
    note: "digital-filters/moving-average-first-order",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "Moving average (8 samples)", pt: "Média móvel (8 amostras)" },
    fs: 48000,
    code: `-- Moving average of the last N samples:
-- an FIR with N taps of 1/N; zeros at k*fs/N.
local N = knob("N", 8, 2, 64)    -- samples
local buf, pos, sum = {}, 1, 0
for i = 1, N do buf[i] = 0 end  -- circular buffer

function filter(x)
  sum = sum - buf[pos] + x  -- drop oldest, add new
  buf[pos] = x
  pos = pos % N + 1
  return sum / N
end
`,
    knobs: [{ key: "N", name: "N" }],
    ref: (fs, v = {}) => { const N = Math.round(v.N ?? 8); if (!(N >= 1 && N <= 4096)) return null; return { b: Array(N).fill(1 / N), a: [1] }; },
  },
  {
    id: "lowpass-1",
    note: "digital-filters/moving-average-first-order",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "1st-order low-pass", pt: "Passa-baixas de 1ª ordem" },
    fs: 48000,
    code: `-- 1st-order low-pass, one pole:
-- y[n] = y[n-1] + alpha * (x[n] - y[n-1]).
-- fs is the rate set on the page.
local fc = knob("Cutoff", 1000, 20, 20000,
                "Hz", "log")
local alpha = 1 - math.exp(-2 * math.pi * fc / fs)
local y = 0                          -- state

function filter(x)
  y = y + alpha * (x - y)
  return y
end
`,
    knobs: [{ key: "fc", name: "Cutoff" }],
    ref: (fs, v = {}) => { const alpha = 1 - Math.exp(-TAU * (v.fc ?? 1000) / fs); return { b: [alpha], a: [1, -(1 - alpha)] }; },
  },
  {
    id: "biquad-butterworth",
    note: "digital-filters/biquad",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "Butterworth low-pass biquad (2nd order)", pt: "Biquad passa-baixas Butterworth (2ª ordem)" },
    fs: 48000,
    code: `-- 2nd-order low-pass as a biquad (direct form I),
-- bilinear transform with prewarping. With
-- Q = 0.707 it is a Butterworth.
local fc = knob("Cutoff", 1000, 20, 20000,
                "Hz", "log")
local Q = knob("Q", 0.707, 0.3, 10)
local K = math.tan(math.pi * fc / fs)
local K2 = K * K
local n = 1 / (1 + K / Q + K2)
local b0, b1, b2 = K2 * n, 2 * K2 * n, K2 * n
local a1 = 2 * (K2 - 1) * n
local a2 = (1 - K / Q + K2) * n

local x1, x2, y1, y2 = 0, 0, 0, 0    -- state

function filter(x)
  local y = b0 * x + b1 * x1 + b2 * x2
  y = y - a1 * y1 - a2 * y2
  x2, x1 = x1, x
  y2, y1 = y1, y
  return y
end
`,
    knobs: [{ key: "fc", name: "Cutoff" }, { key: "Q", name: "Q" }],
    ref: (fs, v = {}) => biquadLowpass(v.fc ?? 1000, v.Q ?? 0.707, fs),
  },
  {
    id: "notch",
    note: "digital-filters/biquad",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "Notch", pt: "Notch" },
    fs: 48000,
    code: `-- 2nd-order notch: zeros on the unit circle at
-- f0, poles just inside; Q sets the width.
local f0 = knob("Frequency", 1000, 20, 20000,
                 "Hz", "log")
local Q = knob("Q", 10, 0.5, 50, "", "log")
local w0 = 2 * math.pi * f0 / fs
local alpha = math.sin(w0) / (2 * Q)
local c = math.cos(w0)
local a0 = 1 + alpha
local b0, b1, b2 = 1 / a0, -2 * c / a0, 1 / a0
local a1, a2 = -2 * c / a0, (1 - alpha) / a0

local x1, x2, y1, y2 = 0, 0, 0, 0

function filter(x)
  local y = b0 * x + b1 * x1 + b2 * x2
  y = y - a1 * y1 - a2 * y2
  x2, x1 = x1, x
  y2, y1 = y1, y
  return y
end
`,
    knobs: [{ key: "f0", name: "Frequency" }, { key: "Q", name: "Q" }],
    ref: (fs, v = {}) => {
      const w0 = TAU * (v.f0 ?? 1000) / fs, alpha = Math.sin(w0) / (2 * (v.Q ?? 10)), a0 = 1 + alpha, c = Math.cos(w0);
      return { b: [1 / a0, -2 * c / a0, 1 / a0], a: [1, -2 * c / a0, (1 - alpha) / a0] };
    },
  },
  {
    id: "fir-window",
    note: "digital-filters/fir-window-design",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "FIR with a window (31 taps)", pt: "FIR com janela (31 coeficientes)" },
    fs: 48000,
    code: `-- Low-pass FIR by the window method: an ideal
-- sinc cut to N taps by a Hamming window and
-- scaled to unity gain at DC.
local N, fc = 31, 2000   -- taps (odd), cutoff Hz
local h, M, sum = {}, (N - 1) / 2, 0
for n = 0, N - 1 do
  local k = n - M
  local w = 2 * math.pi * fc / fs
  local sinc = w / math.pi
  if k ~= 0 then
    sinc = math.sin(w * k) / (math.pi * k)
  end
  local hamming = 0.54 -
    0.46 * math.cos(2 * math.pi * n / (N - 1))
  h[n] = sinc * hamming
  sum = sum + h[n]
end
for n = 0, N - 1 do h[n] = h[n] / sum end

local d, pos = {}, 0  -- delay line: last N inputs
for i = 0, N - 1 do d[i] = 0 end

function filter(x)
  d[pos] = x
  local acc = 0
  for k = 0, N - 1 do
    acc = acc + h[k] * d[(pos - k) % N]
  end
  pos = (pos + 1) % N
  return acc
end
`,
    ref: fs => ({ b: firTaps(31, 2000, fs), a: [1] }),
  },
  {
    id: "biquad-q15",
    note: "digital-filters/biquad-q15",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "The same biquad in Q15 (quantization)", pt: "O mesmo biquad em Q15 (quantização)" },
    fs: 48000,
    code: `-- The Butterworth biquad in fixed point: Q15
-- signals, Q14 coefficients. The reference is
-- the ideal float biquad, so the difference is
-- the quantization (rounded coefficients, output
-- truncated by the shift).
local fc = knob("Cutoff", 1000, 100, 10000,
                "Hz", "log")
local Q = math.sqrt(2) / 2
local K = math.tan(math.pi * fc / fs)
local K2 = K * K
local n = 1 / (1 + K / Q + K2)
local b0, b1, b2 = K2 * n, 2 * K2 * n, K2 * n
local a1 = 2 * (K2 - 1) * n
local a2 = (1 - K / Q + K2) * n

local function q14(v)  -- Q14 coefficient
  return math.floor(v * 16384 + 0.5)
end
local B0, B1, B2 = q14(b0), q14(b1), q14(b2)
local A1, A2 = q14(a1), q14(a2)

local x1, x2, y1, y2 = 0, 0, 0, 0  -- Q15 integers

function filter(xin)
  local x = to_q15(xin)
  local acc = B0 * x + B1 * x1 + B2 * x2
  acc = acc - A1 * y1 - A2 * y2  -- Q29, 64 bits
  local y = sat16(asr(acc, 14))  -- back to Q15
  x2, x1 = x1, x
  y2, y1 = y1, y
  return from_q15(y)
end
`,
    knobs: [{ key: "fc", name: "Cutoff" }],
    ref: (fs, v = {}) => butterworth(v.fc ?? 1000, fs),
  },
  {
    id: "parametric-eq",
    minFs: 40000,   // its High knob reaches 18 kHz: the shelf must stay under fs/2 (and its poles inside the circle), so the page says so below this rate
    note: "digital-filters/parametric-eq",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "Parametric equalizer (3 bands)", pt: "Equalizador paramétrico (3 bandas)" },
    fs: 48000,
    code: `-- Parametric EQ: a bass shelf, a mid band and a
-- treble shelf in cascade, then an output gain.
-- Formulas: Audio EQ Cookbook (R. Bristow-Johnson),
-- shelves with S = 1. The gains add up: the output
-- may pass +-1, and nothing clips it here.
local lf = knob("Low", 100, 20, 500, "Hz", "log")
local lg = knob("Low gain", 4.0, -18, 18, "dB")
local mf = knob("Mid", 1000, 100, 10000,
                "Hz", "log")
local mg = knob("Mid gain", -6.0, -18, 18, "dB")
local mq = knob("Q", 2.0, 0.3, 10, "", "log")
local hf = knob("High", 8000, 2000, 18000,
                "Hz", "log")
local hg = knob("High gain", 3.0, -18, 18, "dB")
local og = knob("Output", 0.0, -18, 18, "dB")

-- a biquad, direct form I, with its own state
local function biquad(b0, b1, b2, a1, a2)
  local x1, x2, y1, y2 = 0, 0, 0, 0
  return function(x)
    local y = b0 * x + b1 * x1 + b2 * x2
    y = y - a1 * y1 - a2 * y2
    x2, x1 = x1, x
    y2, y1 = y1, y
    return y
  end
end

-- the coefficients, divided by a0
local function peaking(f, dB, Q)
  local A = 10 ^ (dB / 40)
  local w = 2 * math.pi * f / fs
  local c, al = math.cos(w), math.sin(w) / (2 * Q)
  local a0 = 1 + al / A
  return biquad((1 + al * A) / a0, -2 * c / a0,
                (1 - al * A) / a0, -2 * c / a0,
                (1 - al / A) / a0)
end

local function lowshelf(f, dB)
  local A = 10 ^ (dB / 40)
  local w = 2 * math.pi * f / fs
  local c = math.cos(w)
  local k = math.sqrt(2 * A) * math.sin(w)
  local p, m = A + 1, A - 1
  local a0 = p + m * c + k
  return biquad(A * (p - m * c + k) / a0,
                2 * A * (m - p * c) / a0,
                A * (p - m * c - k) / a0,
                -2 * (m + p * c) / a0,
                (p + m * c - k) / a0)
end

local function highshelf(f, dB)
  local A = 10 ^ (dB / 40)
  local w = 2 * math.pi * f / fs
  local c = math.cos(w)
  local k = math.sqrt(2 * A) * math.sin(w)
  local p, m = A + 1, A - 1
  local a0 = p - m * c + k
  return biquad(A * (p + m * c + k) / a0,
                -2 * A * (m + p * c) / a0,
                A * (p + m * c - k) / a0,
                2 * (m - p * c) / a0,
                (p - m * c - k) / a0)
end

local low = lowshelf(lf, lg)
local mid = peaking(mf, mg, mq)
local high = highshelf(hf, hg)
local out = 10 ^ (og / 20)

function filter(x)
  return out * high(mid(low(x)))
end
`,
    knobs: [{ key: "lf", name: "Low" }, { key: "lg", name: "Low gain" }, { key: "mf", name: "Mid" },
            { key: "mg", name: "Mid gain" }, { key: "mq", name: "Q" }, { key: "hf", name: "High" },
            { key: "hg", name: "High gain" }, { key: "og", name: "Output" }],
    ref: (fs, v = {}) => equalizer(fs, v),
  },
  {
    id: "pi-course",
    note: "digital-control/controller-in-lua",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "PI of the course (Tustin, 200 kHz)", pt: "PI do curso (Tustin, 200 kHz)" },
    fs: 200000,
    code: `-- PI of exercise 1 of the note pid-digital (the PI
-- part of the buck's 2p2z), velocity form, Tustin:
-- C(s) = KP + KI/s, zero at 2 kHz.
-- u[k] = u[k-1] + b0 e[k] + b1 e[k-1]
-- KP = 0.016075, KI = 202 1/s, Ts = 5 us (200 kHz).
-- The input is the error e; the output, u.
local KP, KI = 0.016075, 202
local Ts = 1 / fs
local b0 = KP + KI * Ts / 2
local b1 = -KP + KI * Ts / 2
local e1, u1 = 0, 0  -- last error, last output

function filter(e)
  local u = u1 + b0 * e + b1 * e1
  e1, u1 = e, u
  return u
end
`,
    ref: fs => { const Ts = 1 / fs, b0 = 0.016075 + 202 * Ts / 2, b1 = -0.016075 + 202 * Ts / 2; return { b: [b0, b1], a: [1, -1] }; },
  },
  {
    id: "2p2z-course",
    note: "digital-control/controller-in-lua",   // the note that explains it (notes/<lang>/<note>.md)
    title: { en: "2p2z of the course (200 kHz)", pt: "2p2z do curso (200 kHz)" },
    fs: 200000,
    code: `-- 2p2z of the course's buck (2p2z-compensator):
-- integrator, double zero at 2 kHz, pole at
-- 60 kHz, K = 0.2311, fs = 200 kHz. Roots to z
-- by matching: z = exp(-2 pi f / fs); then
-- b0 = K, b1 = -K(z1+z2), b2 = K z1 z2,
-- a1 = -(1 + p), a2 = p.
local K = knob("K", 0.2311, 0.01, 2, "", "log")
local fz = knob("fz", 2000, 100, 20000,
                "Hz", "log")
local fp = knob("fp", 60000, 5000, 90000,
                "Hz", "log")
local z1 = math.exp(-2 * math.pi * fz / fs)
local p = math.exp(-2 * math.pi * fp / fs)
local b0, b1, b2 = K, -2 * K * z1, K * z1 * z1
local a1, a2 = -(1 + p), p

local e1, e2, u1, u2 = 0, 0, 0, 0

function filter(e)
  local u = b0 * e + b1 * e1 + b2 * e2
  u = u - a1 * u1 - a2 * u2
  e2, e1 = e1, e
  u2, u1 = u1, u
  return u
end
`,
    knobs: [{ key: "K", name: "K" }, { key: "fz", name: "fz" }, { key: "fp", name: "fp" }],
    ref: (fs, v = {}) => {
      const K = v.K ?? 0.2311, z1 = Math.exp(-TAU * (v.fz ?? 2000) / fs), p = Math.exp(-TAU * (v.fp ?? 60000) / fs);
      return { b: [K, -2 * K * z1, K * z1 * z1], a: [1, -(1 + p), p] };
    },
  },
];

export const DEFAULT_EXAMPLE = "biquad-butterworth";
export const byId = id => EXAMPLES.find(e => e.id === id);

// A coefficient list as the reference box shows it: 10 significant digits; with more than four coefficients (the equalizer's 6th
// order, whose expanded polynomial is ill-conditioned) every digit of the double, which is the shortest text that reads back the same.
export const formatList = list => list.map(v => String(list.length > 4 ? v : Number(v.toPrecision(10)))).join(", ");
