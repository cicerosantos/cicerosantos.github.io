// The envelope of the course exercises, in V and Ω. Not a claim that every point
// has a QSPICE recording. Keep in step with POINT_RANGES in tools/build_notes.py.
const ranges = {
  buck: { vin: [18, 24], load: [4.5, 9] },
  boost: { vin: [10, 12], load: [24, 48] },
  buckboost: { vin: [9, 15], load: [4, 12] },
};

// Each figure gets its own point. Never modify the object cached by loadConverter.
export function atPoint(info, options) {
  const { name, converter, spec } = info, tune = options.tune ?? "fixed";
  if (!["fixed", "retuned"].includes(tune)) throw new Error("tune must be fixed or retuned");
  if (tune === "retuned" && name === "buck" && options.design === "pid") throw new Error("the buck's recorded PID has no tuning design");
  const changes = {};
  for (const key of ["vin", "load"]) {
    if (options[key] === undefined) continue;
    const v = Number(options[key]), [lo, hi] = ranges[name][key];
    if (!(v >= lo && v <= hi)) throw new Error(`${name}: ${key} must be in [${lo}, ${hi}]`);
    changes[key] = v;
  }
  const op = converter.operatingPoint({ ...spec.defaults, ...changes });
  const fixed = tune === "fixed", nominal = op.vin === info.op.vin && op.r === info.op.r;
  const forGain = fixed ? info.op : op;
  return { ...info, op, changes, nominal, fixed, tuneAt: f => converter.plant(f, forGain) };
}

export function pointLabel({ name, op, nominal, fixed }, lang) {
  if (nominal && fixed) return "";
  const mode = lang === "pt"
    ? fixed ? "Ganho ajustado no ponto nominal" : "Ganho reajustado neste ponto"
    : fixed ? "Gain set at the nominal point" : "Gain retuned at this point";
  return `${name === "buckboost" ? "buck-boost" : name} · ${op.vin} V · ${op.r} Ω · ${mode}`;
}

// Use the initial point of the recording, which may override the converter's
// defaults. A Bode plot at a different point must not offer that recording.
export function loadRecording({ spec, fixed, op }, chosen) {
  if (!fixed || !chosen) return null;
  const record = spec.scenarios.find(x => x.controller === chosen.id && x.event === "load");
  if (!record) return null;
  const start = { ...spec.defaults, ...record.initial };
  return start.vin === op.vin && start.load === op.r && start.vref === op.vref ? record.id : null;
}

export function stepLabel({ defaults, key, value }, label) {
  const unit = key === "load" ? "Ω" : "V";
  return `${label} · ${defaults[key]} → ${value} ${unit}`;
}

export function stepFor(info, options, chosen) {
  const { name, spec, fixed, changes } = info, event = options.event || "load";
  const up = event === "vref-up" || event === "vref-up-step";
  const match = chosen && spec.scenarios.find(x => x.controller === chosen.id && x.event === event);
  const source = match || spec.scenarios.find(x => x.event === event);
  if (!source && !up) throw new Error(`no ${event} event for ${name}`);
  // Reverse a downward reference step, preserving the converter's ramp unless an abrupt step was requested.
  const low = { buck: 5, boost: 40, buckboost: 8 }[name];
  const initial = source?.initial ?? (up ? { vref: low, ...(event === "vref-up-step" ? { slew: 0 } : {}) } : {});
  const defaults = { ...spec.defaults, ...initial, ...changes };
  const [key, value] = source?.step ?? ["vref", spec.defaults.vref];
  if (defaults[key] === value) throw new Error(`no change in ${key}`);
  const same = Object.keys(changes).every(k => changes[k] === (initial[k] ?? spec.defaults[k]));
  // For a line or load step, retune at the initial point. For a reference
  // change, keep the rated output in the design, even when starting lower.
  const op = info.converter.operatingPoint({ ...defaults, vref: spec.defaults.vref });
  const tuneAt = fixed ? info.tuneAt : f => info.converter.plant(f, op);
  return { event, key, value, defaults, op, tuneAt, recording: match && same && fixed ? match.id : null };
}

// Mean output voltage per unit duty. The boost expression is the DC limit
// of the averaged plant in boost/converter.js, with the switched ESR current.
export function dutyGain({ name, op, PLANT }) {
  if (name === "buck") return op.vin; // the ideal buck estimate used in the notes
  if (name !== "boost") throw new Error("quantization supports buck and boost");
  const { duty: d, r, vref, current } = op, dp = 1 - d;
  const esr = r * PLANT.ESR / (r + PLANT.ESR);
  return r * (dp * vref - current * (PLANT.RL + dp * dp * esr)) /
    (PLANT.RL + d * dp * esr + r * dp * dp);
}
