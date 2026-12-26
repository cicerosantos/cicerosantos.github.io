// M8, "the planar drone": its delivery file, "pcl-control-lab-m8". Everything is kit-delivery.js's (the format, the strict reading, one item made again at a time); here are
// only the module's own names: its simulation, its measurement and its worksheet.
//
// WORKSHEET: the numbers the student reads and works out in the sessions, each { id, min, max }. They are kept as they were typed, in the units below, and never checked: the
// range only keeps out what cannot be the reading. No id says what a run shows, nor which cause goes with a reading: a student who opens the file, or has a value refused, reads
// them. In the second session the student sets the defect, the moved weight (w) or the weak rotor (r), so its name is no answer.
//   k_hi, k_lo                     rad/s² per unit of v, the gain θ''/v at U0 = 0.724 and at 0.25, by hand
//   kpu, kdu;  kp_att, kd_att      1/rad, s/rad: the PD on the two commands;  1/s², 1/s: the PD that asks for an angular acceleration
//   peak_a, peak_b, peak_c         °, the peak of θ in S1-A, S1-B and S1-C
//   t_low, u_low                   N, the two rotors' thrust together at U0 = 0.25;  the command of a rotor that gives half of it
//   ang_w_lo, ang_w_hi             °, the mean of θ with the moved weight, at 0.50 N (6 to 8 s) and at 1.47 N (14 to 16 s);  ang_r_lo, ang_r_hi: with the weak rotor
//   trim_w, trim_r                 rad/s², the TRIM for each one at 1.47 N, from that angle;  trim3_w, trim3_r: the ones predicted at 1.00 N
//   ang_s2c                        °, the mean of θ in S2-C;  trim_case: rad/s², the TRIM at 1.00 N of the case on paper
//   pos_1s_pred, pos_1s_meas       mm, x one second after the start of S3-A;  end_s3a: s, the end of S3-A, if it ends early
//   only_trim, only_x              mm, x at the end of the two runs that are not recorded, with the TRIM alone and with the loop of x alone
//   kx, kvx                        1/s², 1/s;  err_s3b: mm, reference less x, the mean of the last 2 s of S3-B;  past_s3b: % of the step, how far past the target
//   tr_ang, tr_trim                °, rad/s²: the angle measured on the pivot for the loaded drone, if it was, and the TRIM of the controller delivered
//   tr_err, tr_past, tr_dz         mm, the run delivered: the largest error from 8 s on, how far past the target, and the largest height deviation
//   loss_00, loss_01, loss_10, loss_11     mm, the largest height deviation with HOLD (first digit) and COS (second) at 0 or 1
import { createDelivery } from "./kit-delivery.js";
import * as sim from "./m8-sim.js";
import * as measure from "./m8-measure.js";

export const FORMAT = "pcl-control-lab-m8";
export const WORKSHEET = Object.freeze([
  ["k_hi", 0, 1000], ["k_lo", 0, 1000], ["kpu", 0, 0.5], ["kdu", 0, 0.1], ["kp_att", 0, 100], ["kd_att", 0, 30], ["peak_a", 0, 40], ["peak_b", 0, 40], ["t_low", 0, 3], ["u_low", 0, 1], ["peak_c", 0, 40],
  ...["w", "r"].flatMap(which => [[`ang_${which}_lo`, -40, 40], [`ang_${which}_hi`, -40, 40], [`trim_${which}`, -5, 5], [`trim3_${which}`, -5, 5]]), ["ang_s2c", -40, 40], ["trim_case", -5, 5],
  ["pos_1s_pred", -600, 600], ["pos_1s_meas", -600, 600], ["end_s3a", 0, 30], ["only_trim", -600, 600], ["only_x", -600, 600], ["kx", 0, 30], ["kvx", 0, 8], ["err_s3b", -1200, 1200], ["past_s3b", 0, 300],
  ["tr_ang", -40, 40], ["tr_trim", -5, 5], ["tr_err", 0, 1200], ["tr_past", 0, 1200], ["tr_dz", 0, 600],
  ...["00", "01", "10", "11"].map(which => [`loss_${which}`, 0, 600]),
].map(([id, min, max]) => Object.freeze({ id, min, max })));

export const { build, parse, verifyItem, fileNameOf, LIMITS, MESSAGES } =
  createDelivery({ format: FORMAT, module: sim.MODULE, plantVersion: sim.PLANT_VERSION, sim, measure, worksheet: WORKSHEET });
