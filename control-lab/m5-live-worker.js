// The engine of M5's live bench, in a classic Web Worker of its own: the shared Lua host (assets/lua/lua-host.js), core.lua, prelude.lua and lua-controller.js, all as
// they are, as in kit-worker.js. One worker holds one run, m5-live.js's, advanced a few sample periods per message; m5-live-engine.js, the page's side, kills it to end
// the run and starts another worker for the next one. Nothing here reads or writes a delivery.
//
// The modules are ES modules; a classic worker has no import map, so they come through graph-loader.js, every file at its versioned URL (?v=) from the page's import
// map, sent with "prepare". ?host=, ?controller=, ?loader=, ?core= and ?prelude= of the worker's URL: the scripts and the Lua texts as the page resolved them.
//
// Messages in: { id, op, ... } with op
//   "prepare"  { map }                loads the modules, apart from the time that a call of the student's code is given
//   "start"    { config, lua }        → { u0 } or { refused: "<message>" }. lua: null, or in the mode "lua" { src, knobs: { names, values }, expected: [{ name, value }] },
//                                     knobs as kit-delivery.js knobsForHost makes it and expected every knob that the page shows: if the code declares others, or runs
//                                     with any other value, the run is refused before control is called
//   "advance"  { inputs: [...] }      → { frames } and, if a sample failed, failed: { lua, message }, with the frames of the samples before it
// Messages out, as kit-worker.js's: { id, ok: true, ... } or { id, ok: false, lua: "<sample>|<message>" } for an error of the student's file, or { id, ok: false, fatal }.
const params = new URL(self.location).searchParams;
importScripts(params.get("host") || "/assets/lua/lua-host.js", params.get("controller") || "/control-lab/lua-controller.js", params.get("loader") || "/control-lab/graph-loader.js");

const ENTRIES = { model: "/control-lab/m5-live.js", sim: "/control-lab/m5-sim.js", rules: "/control-lab/kit-delivery.js", knobs: "/filter-lab/knobs.js" };
let modules = null;            // { model, sim, rules, knobs }: the namespaces, one instance of each file of their graphs
let live = null;               // the run

async function prepare(map) {
  const loader = GraphLoader.create({ map, base: self.location.origin, fetchText: async url => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.text();
  }, makeUrl: source => URL.createObjectURL(new Blob([source], { type: "text/javascript" })), load: url => import(url) });
  const loaded = {};
  for (const [name, path] of Object.entries(ENTRIES)) loaded[name] = await loader.load(path);
  modules = loaded;
}

// kit-worker.js's rule: anything but an Error with a lua of the form "<sample>|<message>" is a failure of the page, never shown as the student's
const studentError = e => (e instanceof Error && typeof e.lua === "string" && /^\d+\|./.test(e.lua) ? e.lua : null);

// Why the knobs that the page sent and shows are not the ones that the code declared, or null
function knobRefusal({ knobs, expected }, declaredText) {
  const { rules } = modules, declared = new Map(modules.knobs.parseDeclared(declaredText).map(k => [k.name, k.value]));
  // an empty name or value would be skipped by core.lua, and the next ones would go to other knobs
  const names = knobs.names === "" ? [] : knobs.names.split("\u001f"), values = knobs.values === "" ? [] : knobs.values.split("\u001f");
  if (names.length !== values.length || new Set(names).size !== names.length || names.includes("")) return "the names and the values of the knobs do not pair";
  const text = values.findIndex(v => v.trim() === "" || !Number.isFinite(Number(v)));
  if (text >= 0) return `the knob ${names[text]} has a value that is no number`;
  const reserved = [...declared.keys()].find(rules.reservedKnob), whole = rules.wholeBeyond(declaredText);
  if (reserved !== undefined) return `the knob name ${reserved} is reserved`;
  if (whole !== null) return `the whole knob ${whole} is beyond the limit`;
  const unknown = names.find(name => !declared.has(name));
  if (unknown !== undefined) return `the code does not declare the knob ${unknown}`;
  const shown = new Map(expected.map(k => [k?.name, k?.value]));
  if (shown.size !== expected.length) return "a knob is on the page twice";
  for (const [name, value] of shown) {
    if (!declared.has(name)) return `the code does not declare the knob ${name}`;
    if (declared.get(name) !== value) return `the knob ${name} is ${value} on the page and ${declared.get(name)} in the code`;
  }
  const missing = [...declared.keys()].find(name => !shown.has(name));
  return missing === undefined ? null : `the knob ${missing} of the code is not on the page`;
}

async function start({ config, lua }, host, texts) {
  if (!modules) throw new Error("m5-live-worker: start before prepare");
  if (live) throw new Error("m5-live-worker: this worker has its run already");
  const { model: { createLive }, sim: { FS, REFERENCE_A1 } } = modules;
  if ((config?.mode === "lua") !== (lua !== null)) throw new Error("m5-live-worker: the code goes with the mode lua, and only with it");
  if (lua === null) { live = createLive(config); return { u0: live.u0 }; }
  if (typeof lua?.src !== "string" || typeof lua.knobs?.names !== "string" || typeof lua.knobs.values !== "string" || !Array.isArray(lua.expected)) {
    throw new Error("m5-live-worker: lua is { src, knobs: { names, values }, expected }");
  }
  const made = await LuaController.maker({ host, texts })(lua.src, { Ts: 1 / FS, fs: FS, knobs: lua.knobs });
  if (made.mode === "current") return { error: `0|${REFERENCE_A1}` };
  const refused = knobRefusal(lua, made.knobs);
  if (refused !== null) return { refused };
  const run = createLive(config, made.controller);
  made.setDuty(run.u0);        // the register starts at the command that holds the arm, as in m5-sim.js run
  live = run;
  return { u0: run.u0 };
}

function advance({ inputs }) {
  if (!live) throw new Error("m5-live-worker: no run to advance");
  const frames = [];
  try {
    for (const input of inputs) frames.push(live.step(input));
  } catch (e) {
    live = null;               // the page has lost the count of the samples, or the code is halfway through one: the run does not go on
    return { frames, failed: { lua: studentError(e), message: String(e?.message || e) } };
  }
  return { frames };
}

LuaHost.serve({
  preludes: [params.get("core") || "/assets/lua/core.lua", params.get("prelude") || "/control-lab/prelude.lua"],
  async handle(m, host, texts) {
    try {
      if (m.op === "prepare") { await prepare(m.map); return {}; }
      if (m.op === "start") return await start(m, host, texts);
      if (m.op === "advance") return advance(m);
    } catch (e) {
      const lua = studentError(e);
      if (lua !== null) return { error: lua };
      throw e;
    }
    throw new Error(`m5-live-worker: no operation ${m.op}`);
  },
});
