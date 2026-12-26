// The page's side of M5's live bench: one run of m5-live.js in a worker of its own (m5-live-worker.js), apart from the worker of the simulator and the deliveries.
//   liveEngine() → { start, advance, close }: one run each. For another run the page closes this one and makes another
//     start(config, lua) → Promise<{ u0 }>    loads the worker and opens the run. config: m5-live.js's; lua: null, or in the mode "lua" { src, knobs, expected }
//                                             (m5-live-worker.js). The run keeps a copy of both: an edit on the page does not reach it
//     advance(inputs) → Promise<Frame[]>      1 to 10 inputs of m5-live.js's step, one frame for each. Calls run one at a time, in order
//     close()                                 kills the worker, also while it loads; every promise still waiting is rejected. It may be called again
// Every rejection is an Error with a code, for the page to put in words:
//   "lua"      an error of the student's code: error.lua is the engine's own "<sample>|<message>"
//   "knobs"    the knobs shown are not the ones that the code declares or runs with
//   "timeout"  a call of the student's code took more than the Engine's limit;  "loading"  the worker or its files did not load
//   "closed"   the run was closed;  "input"  a call out of place or of the wrong shape;  "worker"  anything else
// error.frames, in a failed advance: the frames of the samples before the one that failed. A rejection ends the run and its worker, except "input" of advance.
import { Engine } from "/assets/lua/engine.js";

const PREPARE_MS = 20000;      // as kit-page.js: files from the network, not the student's code
const MAX_INPUTS = 10;

const failure = (code, message, more = {}) => Object.assign(new Error(message), { code, ...more });
const importMap = () => { try { return JSON.parse(document.querySelector('script[type="importmap"]').textContent).imports || {}; } catch (e) { return {}; } };

export function liveEngine() {
  let engine = null, started = false, open = false, closed = false, last = Promise.resolve();

  function close() {
    closed = true; open = false;
    if (!engine) return;
    engine.kill();
    engine.fail({ cancelled: true });    // terminate() alone would leave the calls waiting, and their timers
    engine = null;
  }
  const alive = () => { if (closed) throw failure("closed", "the run was closed"); };
  // The worker's reply, or the error of what went wrong. After close() the reply does not matter, even one that had already come
  async function answer(reply, loading = false) {
    const r = await reply;
    alive();
    if (r.ok) return r;
    if (typeof r.lua === "string") throw failure("lua", r.lua, { lua: r.lua });
    if (loading) throw failure("loading", r.timeout ? "the worker took too long to load" : r.fatal || "the worker did not load");
    if (r.timeout) throw failure("timeout", "the code took too long");
    throw failure("worker", r.fatal || "the worker failed");
  }

  async function start(config, lua = null) {
    alive();
    if (started) throw failure("input", "the run was started already");
    started = true;
    try {
      const run = structuredClone({ config, lua });
      engine = new Engine("/control-lab/m5-live-worker.js", { deps: { controller: "/control-lab/lua-controller.js", prelude: "/control-lab/prelude.lua", loader: "/control-lab/graph-loader.js" } });
      await answer(engine.ready, true);
      await answer(engine.send({ op: "prepare", map: importMap() }, PREPARE_MS), true);
      const { refused, u0 } = await answer(engine.send({ op: "start", ...run }));
      if (refused) throw failure("knobs", refused);
      open = true;
      return { u0 };
    } catch (e) {
      close();
      throw e;
    }
  }

  async function advance(inputs) {
    alive();
    if (!open) throw failure("input", "the run has not started");
    if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > MAX_INPUTS) throw failure("input", `advance takes 1 to ${MAX_INPUTS} inputs`);
    const copy = structuredClone(inputs);
    // sent when the one before has its answer: the time limit is of this call alone
    const job = last.then(async () => {
      alive();
      try {
        const { frames, failed } = await answer(engine.send({ op: "advance", inputs: copy }));
        if (failed) throw failure(failed.lua === null ? "worker" : "lua", failed.message, { frames, ...(failed.lua === null ? {} : { lua: failed.lua }) });
        return frames;
      } catch (e) {
        close();
        throw e;
      }
    });
    last = job.catch(() => {});
    return job;
  }

  return { start, advance, close };
}
