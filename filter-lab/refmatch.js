// The theoretical reference of an example, matched to the knobs of the student's code by name, with no page in it (tests/filter_lab
// runs it in node). An example says which knobs its reference is about: knobs: [{ key, name }] (the names of the knobs in its code). The reference is only the example's while the code declares exactly those knobs: one missing, another
// added, a name changed, and the reference does not apply to the changed code: it is left empty (the student may type b and a).
// matchKnobs(example, declared) → { ok, values }: values by key, for ref(fs, values).
export function matchKnobs(example, declared) {
  const wanted = example.knobs || [];
  if (declared.length !== wanted.length) return { ok: false, values: {} };
  const values = {};
  const used = new Set();
  for (const { key, name } of wanted) {
    const knob = declared.find(k => k.name === name && !used.has(k.name));
    if (!knob) return { ok: false, values: {} };
    used.add(knob.name);
    values[key] = knob.value;
  }
  return { ok: true, values };
}

// The reference for a state: { b, a } or null for none; applies is false when the example's reference is not about this code.
// A reference that cannot be computed (a value out of what its formula takes) is none, not an error.
export function referenceFor(example, fs, declared) {
  if (!example.ref) return { ref: null, applies: true };
  const { ok, values } = matchKnobs(example, declared);
  if (!ok) return { ref: null, applies: false };
  try {
    const ref = example.ref(fs, values);
    const sound = ref && Array.isArray(ref.b) && Array.isArray(ref.a) && [...ref.b, ...ref.a].every(Number.isFinite);
    return { ref: sound ? ref : null, applies: true };
  } catch (error) {
    return { ref: null, applies: true };
  }
}
