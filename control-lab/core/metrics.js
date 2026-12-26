// Step-response metrics from the sampled records of simulate (y, yc and u, period Ts), the same
// criteria stated here for every plant. They are computed on yc, the plant's output without the
// noise, when the records have it (source "clean", the default): the noise would put its own peak in
// the overshoot and keep the response out of the band; source "measured" uses y, what the ADC read.
//   final        mean of the last 10 % of the samples (at least 2; steady value, 0 if none)
//   overshoot    (extreme − final)/|final − first|, in %: the extreme is searched before that last 10 %, so a
//                response still rising has none (0 when it never passes final and comes back). null when
//                the record did not settle: final is not the steady value, and the overshoot against
//                it is too high or too low (78 % for 44 %, or 0 for 44 %, by where the record is cut)
//   settling     time of the first sample after which the signal stays within ±band·|final − first| of
//                the final value (band 2 % by default); 0 if it never leaves the band, so a deadbeat
//                that is at the value one sample after the step settles in one sample. The record
//                settled only if it stays in the band through the whole last 10 % and the settling
//                takes at most half of the record: the other half is what shows it stays there (a
//                first order recorded for 4 τ has 3.9 τ of settling, more than half of its record, and a
//                final 2.3 % short of the value; at 8 τ it has 3.9 τ of settling and 4.1 τ of proof). Otherwise settling and settlingSamples are null, settled is false and
//                settlingNote says why, as a code the page words in both languages ("half": the settling takes more than half of the
//                record, so the rest does not show that the response stays; "band": still outside the band in the last 10 %); final and error
//                are then those of the end of the record
//   error        ref − final, the steady-state error
//   peakU        max |u| (the controller's, or the plant's input when ua is passed)
// floor is the least half-width of the band, in the signal's unit (0: only band·|span|); a page that measures with noise on widens the band by it.
export function stepMetrics({ y, yc, u, ref = 1, Ts, band = 0.02, source = "clean", floor = 0 }) {
  if (source !== "clean" && source !== "measured") throw new Error('stepMetrics: source is "clean" or "measured"');
  const s = source === "clean" && yc ? yc : y;
  const tail = Math.min(s.length, Math.max(2, Math.floor(s.length / 10))), start = s.length - tail;
  const mean = (a, b) => s.slice(a, b).reduce((t, v) => t + v, 0) / (b - a);
  const final = mean(start, s.length);
  const span = final - s[0], tol = Math.max(band * Math.abs(span), floor);
  let last = -1;
  s.forEach((v, k) => { if (Math.abs(v - final) > tol) last = k; });
  const inBand = last < start, quick = last + 1 <= s.length / 2, settled = inBand && quick;
  const before = s.slice(0, start), extreme = span > 0 ? Math.max(...before) : Math.min(...before);
  return {
    final, error: ref - final,
    overshoot: !settled ? null : span !== 0 && before.length ? Math.max(0, 100 * (span > 0 ? extreme - final : final - extreme) / Math.abs(span)) : 0,
    settled, settling: settled ? (last + 1) * Ts : null, settlingSamples: settled ? last + 1 : null,
    settlingNote: settled ? null : inBand ? "half" : "band",
    peakU: Math.max(...u.map(Math.abs)),
  };
}
