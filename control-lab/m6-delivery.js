// M6, "the ball and beam": its delivery file, "pcl-control-lab-m6". Everything is kit-delivery.js's (the format, the strict reading, one item made again at a
// time); here are only the module's own names: its simulation, its measurement and its worksheet.
//
// WORKSHEET: the numbers the student reads and works out in the sessions (notes/lab-controle/plano-fase-6.md, "Percurso didático"), each { id, min, max }. They
// are kept as they were typed, in the units below, and never checked: the range only keeps out what cannot be the reading.
//   t_stop_open                    s, the ball at the stop with no control and the base tilted
//   period_hi, period_lo           s, of the oscillation with the higher and the lower Kp
//   peak_ratio_hi, peak_ratio_lo   one peak over the one before it on the same side, both from the reference
//   fc_a, fc_b                     Hz, the crossovers of the two designs; and for each one the phase budget, in degrees:
//   pm_lead, pm_servo, pm_zoh, pm_delay   the parts, all positive;  pm_total = lead − servo − zoh − delay
//   plant_gain_db, plant_phase     dB (m per unit of command) and degrees (−180 and below), F2 at fc_a
//   u_std_raw, u_std_filt          the command's deviation without the filter and with the chosen one
//   pm_filter, pm_int              degrees: the phase the filter costs, and the integral
//   step_sat                       mm, the smallest step, from rest to rest, that reaches |u| = 1
//   e_pd, e_int                    mm, reference less final position (the sign of the page's reading), on the tilted base, with the PD and with the integral
import { createDelivery } from "./kit-delivery.js";
import * as sim from "./m6-sim.js";
import * as measure from "./m6-measure.js";

export const FORMAT = "pcl-control-lab-m6";
const budget = d => [[`fc_${d}`, 0.05, 5], ...["lead", "servo", "zoh", "delay"].map(part => [`pm_${part}_${d}`, 0, 90]), [`pm_total_${d}`, -180, 90]];
export const WORKSHEET = Object.freeze([
  ["t_stop_open", 0, 60], ["period_hi", 0.5, 20], ["peak_ratio_hi", 0, 10], ["period_lo", 0.5, 20], ["peak_ratio_lo", 0, 10],
  ...budget("a"), ["plant_gain_db", -80, 40], ["plant_phase", -360, 0], ...budget("b"),
  ["u_std_raw", 0, 1], ["u_std_filt", 0, 1], ["pm_filter", 0, 90], ["step_sat", 0, 400],
  ["e_pd", -200, 200], ["pm_int", 0, 90], ["e_int", -200, 200],
].map(([id, min, max]) => Object.freeze({ id, min, max })));

export const { build, parse, verifyItem, fileNameOf, LIMITS, MESSAGES } =
  createDelivery({ format: FORMAT, module: sim.MODULE, plantVersion: sim.PLANT_VERSION, sim, measure, worksheet: WORKSHEET });
