// M7, "the self-balancing robot": its delivery file, "pcl-control-lab-m7". Everything is kit-delivery.js's (the format, the strict reading, one item made again at a
// time); here are only the module's own names: its simulation, its measurement and its worksheet.
//
// WORKSHEET: the numbers the student reads and works out in the sessions, each { id, min, max }. They are kept as they were typed, in the units below, and never
// checked: the range only keeps out what cannot be the reading. No id says what a run shows: a student who opens the file, or has a value refused, reads them.
//   kp_min_pred, kp_min_meas       1/rad, the least Kp that holds the body: by the equation, and by the runs
//   pd_kp, pd_kd, pd_t_band        1/rad, s/rad, s: the PD designed, and the time from which |θ| stays under 0.1° (S1-B)
//   end_s1c                        s, the end of S1-C, if it ends early
//   kw                             s/m, the Kw chosen for S1-D
//   tau_*, rest_*, push_*          s, °, °: the filter's constant, and its two errors on the bench as the page reads them (th − θ with its sign; the largest change, in size), of
//                                  the two trials (a, b) and of the one chosen (sel, S2-A)
//   v_mean_s2b                     mm/s, x's mean speed in the last 10 s of S2-B
//   stop_pred, stop_meas           mm, reference less position, the mean of the last 10 s (the sign of the page's reading), in S3-A
//   back_time                      s, a duration: from the step until x is back to its value at the step (S3-A)
//   range_s3b                      mm, x's largest less its smallest in the last 10 s of S3-B
//   tr_err_*, tr_past_*            mm, the transfer: the largest error from 12 s to the end (before: T-A; plus, minus: T-B and T-C), and the farthest past the reference
//   f2_gain_low, f2_phase_low      dB (rad per unit of command) and degrees, F2 at the lowest frequency
import { createDelivery } from "./kit-delivery.js";
import * as sim from "./m7-sim.js";
import * as measure from "./m7-measure.js";

export const FORMAT = "pcl-control-lab-m7";
export const WORKSHEET = Object.freeze([
  ["kp_min_pred", 0, 20], ["kp_min_meas", 0, 20], ["pd_kp", 0, 20], ["pd_kd", 0, 5], ["pd_t_band", 0, 60], ["end_s1c", 0, 60], ["kw", 0, 2],
  ...["a", "b", "sel"].flatMap(which => [[`tau_${which}`, 0, 10], [`rest_${which}`, -90, 90], [`push_${which}`, 0, 90]]), ["v_mean_s2b", -20000, 20000],
  ["stop_pred", -3000, 3000], ["stop_meas", -3000, 3000], ["back_time", 0, 20], ["range_s3b", 0, 5000],
  ["tr_err_before", 0, 5000], ["tr_err_plus", 0, 5000], ["tr_past_plus", 0, 5000], ["tr_err_minus", 0, 5000], ["tr_past_minus", 0, 5000],
  ["f2_gain_low", -80, 40], ["f2_phase_low", -360, 180],
].map(([id, min, max]) => Object.freeze({ id, min, max })));

export const { build, parse, verifyItem, fileNameOf, LIMITS, MESSAGES } =
  createDelivery({ format: FORMAT, module: sim.MODULE, plantVersion: sim.PLANT_VERSION, sim, measure, worksheet: WORKSHEET });
