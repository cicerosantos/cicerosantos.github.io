// The buck's averaged power stage as a function of its parameters, with no page in it: converter.js (the
// oscilloscope's Bode window) and the control lab's design page both call it.
//   P    { L, R, C, ESR }: R is the switch's Ron plus the inductor's resistance
//   vin  the input voltage, r the load in ohms
// The stage is v/d with the load, the capacitor's ESR and the inductor's resistance, with no delay.
import { cx, cadd, cdiv, cmul, cscale } from "../../complex.js";

// v/d at f Hz, no delay.
export function stageAt(P, vin, r, f) {
  const s = cx(0, 2 * Math.PI * f);
  const zc = cadd(cx(P.ESR), cdiv(cx(1), cscale(s, P.C)));
  const zo = cdiv(cscale(zc, r), cadd(cx(r), zc));
  return cdiv(cscale(zo, vin), cadd(cadd(zo, cx(P.R)), cscale(s, P.L)));
}

// The delay of the trailing-edge modulator: the duty computed from a sample takes effect one period later and the falling edge
// comes D·T into it, (1 + delay·D)·T with delay = 1 (converter.js's PLANT.DELAY).
export const trailingDelay = (duty, T, delay = 1) => (1 + delay * duty) * T;
