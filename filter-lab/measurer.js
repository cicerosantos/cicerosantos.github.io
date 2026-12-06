// The filter lab's measurements, one at a time, with no page in them (tests/filter_lab runs it in node with fake measurements):
// which one runs when, and which results may still be used. The page keeps two epochs, counters that go up when the state
// changes:
//   structure: the code, the example, the sampling rate, the amplitude, the reference, restore, undo, the list of knobs: whatever
//              makes every measurement in flight about something else;
//   values:    the position of a knob.
// A complete measurement is used only if both epochs are the ones it started in. A quick one (the preview while a knob turns)
// only needs the structure to be the same, and that it is newer than the last quick one used: a preview a little behind the knob is
// replaced at once by the next, which always measures the latest value; discarding it instead would leave a fast drag with no
// preview at all, every measurement being older than the next movement.
//   full(): the complete measurement; fast(): the quick one. Both read the page's state when they start.
//   onFull(result), onFast(result): the result of a measurement that may be used.
//   onError(error, kind): the same for a failure. onDiscard(kind): a result that was thrown away. onIdle(): nothing is left to do.
export function createMeasurer({ full, fast, onFull, onFast, onError, onDiscard = () => {}, onIdle = () => {}, onBusy = () => {} }) {
  let structure = 0, values = 0, busy = false, again = false, fastPending = false, started = 0, applied = 0;

  async function start(kind) {
    busy = true;
    again = false;
    const token = { structure, values }, order = ++started;
    onBusy(kind);
    try {
      const result = await (kind === "full" ? full() : fast());
      const usable = token.structure === structure && (kind === "fast" ? order > applied : token.values === values);
      if (!usable) onDiscard(kind);
      else if (kind === "full") onFull(result);
      else { applied = order; onFast(result); }
    } catch (error) {
      if (token.structure !== structure || (kind === "full" && token.values !== values)) onDiscard(kind);
      else onError(error, kind);
    } finally {
      busy = false;
      next();
    }
  }
  // what is waiting: a full measurement asked for while another was running, else a quick one
  function next() {
    if (again) start("full");
    else if (fastPending) { fastPending = false; start("fast"); }
    else onIdle();
  }

  return {
    get epoch() { return structure + values; },
    get busy() { return busy; },
    // the structure of the state changed: whatever is in flight is about something else (nothing is started)
    invalidate() { structure++; },
    // a knob moved: the complete measurement in flight is out of date, a quick one is only a little behind
    invalidateValues() { values++; },
    // the complete measurement, of the state as it is now
    full() {
      fastPending = false;   // a quick one asked for before is for a state that is gone
      if (busy) { again = true; return; }
      start("full");
    },
    // a quick measurement, of the state as it is now
    fast() {
      if (busy) { fastPending = true; return; }
      start("fast");
    },
  };
}
