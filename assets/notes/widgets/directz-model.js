// Fixed controllers for the buck of "Deadbeat control". All polynomials
// below are in ascending powers of q = z^-1, after separating the 2 delays.
import { controllerZ, sampledPlant } from "./discrete.js";

export function directResponse(info, { D = .375, lPercent = 0, step = .1, mode = "b" } = {}) {
  const { name, PLANT, converter, spec, op } = info;
  if (name !== "buck" || ![D, lPercent, step].every(Number.isFinite) ||
      D < .375 || D > .5 || lPercent < 0 || lPercent > 20 || step <= 0 || step > 1 ||
      !["a", "b", "2p2z"].includes(mode)) throw new RangeError("directz: invalid experiment");
  const { T } = converter;
  const design = sampledPlant(name, PLANT, op, T);
  const [n0, n1] = design.num;
  const controller = mode === "2p2z"
    ? controllerZ(spec.controllers.find(c => c.id === mode).controller, T)
    : { num: design.den.slice(0, 3), den: mode === "a"
      ? [n0, n1, -n0, -n1] : [n0 + n1, 0, -n0, -n1] };
  // Only the plant moves. Use the same ideal duty approximation as the note.
  const vin = op.vref / D, inductance = PLANT.L * (1 + lPercent / 100);
  const { Phi, Gamma, Cy, zeros } = sampledPlant(name, { ...PLANT, L: inductance }, { ...op, duty: D, vin }, T);
  const { dmin, dmax } = spec.simulation;
  const k = [], u = [], y = [], vc = [], error = [];
  let i = 0, v = 0, clipped = null;
  for (let j = 0; j <= 300; j++) {
    k.push(j);
    vc.push(v);
    y.push(Cy[0] * i + Cy[1] * v);
    error.push(step - y[j]);
    let drive = 0;
    for (let p = 0; p < controller.num.length && p <= j; p++) drive += controller.num[p] * error[j - p];
    for (let p = 1; p < controller.den.length && p <= j; p++) drive -= controller.den[p] * u[j - p];
    u.push(drive / controller.den[0]);
    if (clipped === null && (D + u[j] < dmin || D + u[j] > dmax)) clipped = j;
    // Keep the *requested* duty change even past the limit. Applying the clamp
    // would invalidate comparison with the linear sequences in the note.
    const last = j ? u[j - 1] : 0;
    [i, v] = [Phi[0][0] * i + Phi[0][1] * v + Gamma[0] * last,
              Phi[1][0] * i + Phi[1][1] * v + Gamma[1] * last];
  }
  return { k, u, y, vc, zero: zeros[0].re, vin, inductance, clipped, dmin, dmax };
}
