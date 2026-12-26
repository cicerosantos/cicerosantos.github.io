// The Lua engine of the control lab, in a classic Web Worker: the shared host (assets/lua/lua-host.js), core.lua, prelude.lua and the
// student's controller (lua-controller.js, whose header says how it is called). The page kills the worker when a call takes too
// long and starts another; the engine's own timeout (lua-controller.js) stops a loop of the student's before that, with a message.
// Messages in: { id, op, ... } with op "init", "load" (src, Ts, fs, knobs: { names, values }), "feed" (refs, a0s, a1s: the reference and the two channels' samples), "prepare" (sim, map), "simulate" (sim: the path of
// control-lab/sim.js, map: the page's import map { path: versioned path }, src, spec, settings, knobs: runBuck's; the reply has samples, the packed result,
// and its other fields). ?loader= of the worker's URL is graph-loader.js, which loads sim.js and its imports at their versioned URLs.
// Messages out, as the filter lab's: { id, ok: true, samples?, knobs? } or { id, ok: false, lua: "<sample>|<message>" } for an error of
// the student's code or { id, ok: false, fatal } for any other. The samples are a Float64Array, transferred.
// "load" makes the controller of the code and keeps it (an error of the file, or of its knob()s, comes back at once); "feed" is
// its first use: the controller on the given samples of the reference and the channels A0 and A1, numbers, from zero state: the duty register
// after each call comes back (no plant here, so the register starts at 0: setDuty is not called). The simulation (simulate in the plant's module, phase 2) calls controller(ref, a0, a1) in the worker, in a loop,
// so the plant is JS in the worker: it is loaded by dynamic import(), the only form of import a classic worker has, from a URL the
// page resolves through its import map and sends in the message (the worker has no import map). A module worker would take static
// imports, but its own imports are not versioned either, and the filter lab's worker, which shares the host, is classic.
// ?host=, ?controller=, ?core= and ?prelude= of the worker's URL: the scripts and the Lua texts, as the page resolved them (assets/lua/engine.js),
// so the worker and the Lua it runs are one deploy's version.
const params = new URL(self.location).searchParams;
importScripts(params.get("host") || "/assets/lua/lua-host.js", params.get("controller") || "/control-lab/lua-controller.js", params.get("loader") || "/control-lab/graph-loader.js");

let current = null;   // { controller, reset } of the last "load"

// sim.js and what it imports, every file at its versioned URL (graph-loader.js): m.map is the page's import map, m.sim the entry's path
let sim = null;
function simModule(m) {
  sim ??= GraphLoader.create({ map: m.map, base: self.location.origin, fetchText: async url => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.text();
  }, makeUrl: source => URL.createObjectURL(new Blob([source], { type: "text/javascript" })), load: url => import(url) }).load(m.sim);
  return sim;
}

LuaHost.serve({
  preludes: [params.get("core") || "/assets/lua/core.lua", params.get("prelude") || "/control-lab/prelude.lua"],
  async handle(m, host, texts) {
    try {
      if (m.op === "load") {
        const make = LuaController.maker({ host, texts });
        current = null;
        const { controller, knobs, reset } = await make(m.src, { Ts: m.Ts, fs: m.fs, knobs: m.knobs });
        current = { controller, reset };
        return { knobs };
      }
      if (m.op === "prepare") { await simModule(m); return {}; }   // loads the files, apart from the time a simulation is given
      if (m.op === "simulate") {
        // the simulation of the page (sim.js and its imports, at their versioned URLs: graph-loader.js): the plant in JS calls the controller at every sample
        const { runBuck } = await simModule(m);
        current = null;
        const { packed, ...rest } = await runBuck({ makeController: LuaController.maker({ host, texts }), src: m.src, spec: m.spec, caseId: m.caseId, settings: m.settings, events: m.events, knobs: m.knobs });
        return { samples: packed, ...rest };
      }
      if (m.op === "feed") {
        if (!current) throw new Error("no controller loaded");
        current.reset();
        const out = new Float64Array(m.refs.length);
        for (let i = 0; i < out.length; i++) { const u = current.controller(m.refs[i], m.a0s[i], m.a1s[i]); out[i] = typeof u === "number" ? u : u.d; }
        return { samples: out };
      }
    } catch (e) {
      if (e instanceof LuaController.ControllerError) return { error: e.lua };
      throw e;
    }
    return {};
  },
});
