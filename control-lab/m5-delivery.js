// M5, "the aeropendulum": its delivery file, "pcl-control-lab-m5". Everything is kit-delivery.js's (the format, the strict reading, one item made again at a
// time); here are only the module's own names: its simulation, its measurement and its worksheet.
//
// WORKSHEET: the numbers the student reads and works out in the sessions (notes/lab-controle/plano-fase-6.md, "Percurso didático"), each { id, min, max }. They
// are kept as they were typed, in the units below, and never checked: the range only keeps out what cannot be the reading. Each one twice, at 15° and at 60°:
//   u0          the command that holds the arm at the angle (0 to 1)
//   k_local     (θ₊ − θ₋)/(2·DU), degrees per unit of command: θ₊ and θ₋ the angles at rest with U0 + DU and U0 − DU
//   asym        (θ₊ − θ0)/(θ0 − θ₋): what the angle rises over what it falls, for the same DU
//   half_ratio  (θ½ − θ0)/(θ₊ − θ0): what half of DU moves the arm over what DU does
//   period      s, of the arm's own oscillation after a change of the command
//   f90, g90    Hz and dB (rad per unit of command): where the measured phase is −90°, and the gain there
//   ki_lim      2π·f90/10^(g90/20), command per rad per second: the integral gain at the limit
import { createDelivery } from "./kit-delivery.js";
import * as sim from "./m5-sim.js";
import * as measure from "./m5-measure.js";

export const FORMAT = "pcl-control-lab-m5";
const FIELDS = [["u0", 0, 1], ["k_local", 0, 2000], ["asym", 0, 5], ["half_ratio", 0, 5], ["period", 0.2, 5], ["f90", 0.05, 5], ["g90", -40, 60], ["ki_lim", 0.001, 10]];
export const WORKSHEET = Object.freeze([15, 60].flatMap(angle => FIELDS.map(([id, min, max]) => Object.freeze({ id: `${id}_${angle}`, min, max }))));

export const { build, parse, verifyItem, fileNameOf, LIMITS, MESSAGES } =
  createDelivery({ format: FORMAT, module: sim.MODULE, plantVersion: sim.PLANT_VERSION, sim, measure, worksheet: WORKSHEET });
