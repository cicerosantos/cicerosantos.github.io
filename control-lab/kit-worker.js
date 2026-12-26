// The engine of the kits' pages (M5 and M6), in a classic Web Worker of its own: the shared Lua host (assets/lua/lua-host.js), core.lua, the control lab's
// prelude.lua and lua-controller.js, all as they are, as in m3-worker.js. It knows no module: every message brings the paths of the module's files, so one
// worker file serves them all. The page kills the worker when a call takes too long and starts another (assets/lua/engine.js); the engine's own count hook
// (prelude.lua) stops a loop of the student's first, with a message.
//
// The modules (<m>-sim.js, <m>-measure.js, <m>-delivery.js and what they import) are ES modules; a classic worker has no import map, so they come through
// graph-loader.js, every file at its versioned URL (?v=) from the page's import map, sent in each message (m.map). ?host=, ?controller=, ?loader=, ?core=
// and ?prelude= of the worker's URL: the scripts and the Lua texts as the page resolved them, so the worker and the Lua it runs are one deploy's version
// (README, "Publishing").
//
// Messages in: { id, op, map, ... } with op
//   "prepare"   { paths: [entry, ...] }                 loads the entries (and their graphs) ahead of a run, apart from the time a run is given
//   "declare"   { sim, src, knobs [, settings] }        → { knobs }           the code's declarations: it is loaded, and control never called. settings: for a module with io(settings)
//   "simulate"  { sim, rules, src, settings, knobs }    → { samples: packed (transferred), ...the rest of the result }   knobs: { names, values }, two texts
//                                                       or { whole: name } for a whole knob declared beyond the limit (kit-delivery.js wholeBeyond), and control never called
//   "measure"   { measure, freqs, settings, half }      → { points }          (F2: JS only, no Lua; half true unless it says false)
//   "verify"    { delivery, text, kind, index }         → { verdict }         (ONE item of the file, kind "run" or "f2": kit-delivery.js verifyItem)
// sim, measure and delivery are paths as the import map has them ("/control-lab/<m>-sim.js"), and rules is kit-delivery.js's. No message carries plant parameters: the plant is the table's.
// Messages out, as lua-worker.js's: { id, ok: true, ... } or { id, ok: false, lua: "<sample>|<message>" } for an error of the student's (a ControllerError,
// or an Error of a module with that text in its property lua), or { id, ok: false, fatal } for any other. After a fatal the page starts another worker: a
// graph that failed to load stays failed in this one.
//
// A module whose <m>-sim.js exports io(settings) → { inputs, outputs, refs }, the ports of the stage that the settings choose, has the contract with more channels and outputs:
// the page gives this worker kit-multi-controller.js and kit-multi-prelude.lua by ?controller= and ?prelude=. A declaration takes the ports from its settings, so the
// reference of a channel that the stage lacks is refused there; the run and the check take them in the module's own run(), from the settings of each one.
//
// The messages are handled one at a time, in order: the host has one Lua state, and a second run opened while the first waits for its own would close it.
const params = new URL(self.location).searchParams;
importScripts(params.get("host") || "/assets/lua/lua-host.js", params.get("controller") || "/control-lab/lua-controller.js", params.get("loader") || "/control-lab/graph-loader.js");

// One loader for the worker's life: each file of the graphs is fetched once, at its versioned URL, and one instance of each module is shared by the entries
let loader = null;
function moduleOf(map, path, field) {
  if (typeof path !== "string" || !path.startsWith("/")) throw new Error(`kit-worker: the message has no path in ${field}`);
  loader ??= GraphLoader.create({ map, base: self.location.origin, fetchText: async url => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.text();
  }, makeUrl: source => URL.createObjectURL(new Blob([source], { type: "text/javascript" })), load: url => import(url) });
  return loader.load(path);
}

// The text of an error of the student's code, or null: anything but an Error with a lua of the form "<sample>|<message>" is a failure of the page, never shown as
// the student's (kit-delivery.js has the same rule)
const studentError = e => (e instanceof Error && typeof e.lua === "string" && /^\d+\|./.test(e.lua) ? e.lua : null);

async function work(m, host, texts) {
  try {
    if (m.op === "prepare") {
      for (const path of m.paths) await moduleOf(m.map, path, "paths");
      return {};
    }
    if (m.op === "declare") {
      const { FS, io } = await moduleOf(m.map, m.sim, "sim");
      if (io) return { knobs: (await LuaController.maker({ host, texts })(m.src, { Ts: 1 / FS, fs: FS, knobs: m.knobs, io: io(m.settings) })).knobs };
      return { knobs: (await LuaController.maker({ host, texts })(m.src, { Ts: 1 / FS, fs: FS, knobs: m.knobs })).knobs };
    }
    if (m.op === "simulate") {
      const { run } = await moduleOf(m.map, m.sim, "sim");
      const { wholeBeyond } = await moduleOf(m.map, m.rules, "rules"), make = LuaController.maker({ host, texts });
      let whole = null;
      const makeController = async (...args) => {
        const made = await make(...args);
        whole = wholeBeyond(made.knobs);
        if (whole !== null) throw new Error("a whole knob beyond the limit");
        return made;
      };
      try {
        const { packed, ...rest } = await run({ makeController, src: m.src, settings: m.settings, knobs: m.knobs });
        return { ...rest, samples: packed };
      } catch (e) { if (whole !== null) return { whole }; throw e; }
    }
    if (m.op === "measure") {
      const { measure } = await moduleOf(m.map, m.measure, "measure");
      return measure({ freqs: m.freqs, settings: m.settings, half: m.half !== false });
    }
    if (m.op === "verify") {
      const { verifyItem } = await moduleOf(m.map, m.delivery, "delivery");
      return { verdict: await verifyItem(m.text, { kind: m.kind, index: m.index }, { makeController: LuaController.maker({ host, texts }) }) };
    }
  } catch (e) {
    const lua = studentError(e);
    if (lua !== null) return { error: lua };
    throw e;
  }
  throw new Error(`kit-worker: no operation ${m.op}`);
}

let last = Promise.resolve();
LuaHost.serve({
  preludes: [params.get("core") || "/assets/lua/core.lua", params.get("prelude") || "/control-lab/prelude.lua"],
  handle(m, host, texts) {
    const reply = last.then(() => work(m, host, texts));
    last = reply.catch(() => {});   // a failure is that message's own, not the next one's
    return reply;
  },
});
