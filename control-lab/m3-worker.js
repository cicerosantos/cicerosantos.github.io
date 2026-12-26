// M3's engine, in a classic Web Worker of its own: the shared Lua host (assets/lua/lua-host.js), core.lua, the control lab's prelude.lua and
// lua-controller.js, all as they are (the same files lua-worker.js loads, unchanged), with the motor's modules instead of the buck's. The page kills the
// worker when a call takes too long and starts another, as with lua-worker.js; the engine's own count hook stops a loop of the student's first.
//
// The motor's modules (m3-sim.js, m3-measure.js, m3-delivery.js and what they import: m3-plant.js, core/...) are ES modules; a classic worker has no import
// map, so they come through graph-loader.js, every file at its versioned URL (?v=) from the page's import map, sent in each message (m.map). ?host=,
// ?controller=, ?loader=, ?core= and ?prelude= of the worker's URL: the scripts and the Lua texts as the page resolved them, so the worker and the Lua it
// runs are one deploy's version (README, "Publishing").
//
// Messages in: { id, op, map, ... } with op
//   "prepare"   { paths: [entry, ...] }  loads the given entries (and their graphs) ahead of a run, apart from the time a simulation is given
//   "simulate"  { sim: "/control-lab/m3-sim.js", src, settings, knobs }   → { samples: packed (transferred), n, T, mode, probeName, knobs, kStep, metrics, ... }
//   "measure"   { measure: "/control-lab/m3-measure.js", freqs, settings } → { points }   (F2 in closed loop: JS only, no Lua)
//   "verify"    { delivery: "/control-lab/m3-delivery.js", text }        → { verdict }   (parse and verify of an M3 file: the Lua run again from zero here)
// Messages out, as lua-worker.js's: { id, ok: true, ... } or { id, ok: false, lua: "<sample>|<message>" } for an error of the student's code, or
// { id, ok: false, fatal } for any other.
const params = new URL(self.location).searchParams;
importScripts(params.get("host") || "/assets/lua/lua-host.js", params.get("controller") || "/control-lab/lua-controller.js", params.get("loader") || "/control-lab/graph-loader.js");

// One loader for the worker's life: each file of the graphs is fetched once, at its versioned URL, and one instance of each module is shared by the entries
let loader = null;
function moduleOf(map, path) {
  loader ??= GraphLoader.create({ map, base: self.location.origin, fetchText: async url => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.text();
  }, makeUrl: source => URL.createObjectURL(new Blob([source], { type: "text/javascript" })), load: url => import(url) });
  return loader.load(path);
}

const ENTRY = { sim: "/control-lab/m3-sim.js", measure: "/control-lab/m3-measure.js", delivery: "/control-lab/m3-delivery.js" };

LuaHost.serve({
  preludes: [params.get("core") || "/assets/lua/core.lua", params.get("prelude") || "/control-lab/prelude.lua"],
  async handle(m, host, texts) {
    try {
      if (m.op === "prepare") {
        for (const path of m.paths || [ENTRY.sim]) await moduleOf(m.map, path);
        return {};
      }
      if (m.op === "simulate") {
        const { runMotor } = await moduleOf(m.map, m.sim || ENTRY.sim);
        const { packed, ...rest } = await runMotor({ makeController: LuaController.maker({ host, texts }), src: m.src, settings: m.settings, knobs: m.knobs });
        return { samples: packed, ...rest };
      }
      if (m.op === "measure") {
        const { measureMotor } = await moduleOf(m.map, m.measure || ENTRY.measure);
        return measureMotor({ freqs: m.freqs, settings: m.settings, half: typeof m.half === "boolean" ? m.half : true });
      }
      if (m.op === "verify") {
        const { parse, verify } = await moduleOf(m.map, m.delivery || ENTRY.delivery);
        const parsed = parse(m.text);
        if (!parsed.ok) return { verdict: { ok: false, matches: false, diffs: ["file"], why: parsed.why, module: parsed.module ?? null, error: parsed.error } };
        return { verdict: await verify(parsed, { makeController: LuaController.maker({ host, texts }) }) };
      }
    } catch (e) {
      if (e instanceof LuaController.ControllerError) return { error: e.lua };
      throw e;
    }
    return {};
  },
});
