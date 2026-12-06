// The Lua engine of the filter lab, in a classic Web Worker: the shared host (assets/lua/lua-host.js: Wasmoon with only the base,
// math, string and table libraries, one new state for each file), core.lua and prelude.lua on top. The page kills the worker when
// a call takes too long (a filter that never returns) and starts another.
// Messages in: { id, op, ... } with op "init", "load" (src, fs, knobs: { names, values }), "impulse" (n, amp), "step" (n, amp), "tone" (c, m, amp, settle).
// Messages out: { id, ok: true, samples? } or { id, ok: false, lua: "<sample>|<message>" } for an error of the
// student's code or { id, ok: false, fatal } for any other. The samples are a Float64Array, transferred.
// The host's URL and those of the Lua texts come in the worker's own, ?host=, ?core= and ?prelude=, resolved by the page through the import
// map (engine.js), so they are the deploy's version: the worker and the Lua it runs are one.
const params = new URL(self.location).searchParams;
importScripts(params.get("host") || "/assets/lua/lua-host.js");

async function load(host, texts, src, fs, knobs) {
  await host.open(texts);
  const g = host.engine.global;
  // the knobs' current values go in as two texts, names and numbers, each apart by \u001f: data, no functions of the host
  const error = g.get("__load")(src, fs, knobs?.names ?? "", knobs?.values ?? "");
  return error ? { error } : { knobs: g.get("__knobs")() };
}

LuaHost.serve({
  preludes: [params.get("core") || "/assets/lua/core.lua", params.get("prelude") || "/filter-lab/prelude.lua"],
  async handle(m, host, texts) {
    const g = () => host.engine.global;
    let error;
    if (m.op === "load") {
      if (typeof m.src !== "string" || m.src.length > LuaHost.MAX_SOURCE) return { error: "0|code:0: @toolong" };
      const r = await load(host, texts, m.src, m.fs, m.knobs);
      return r.error ? r : { knobs: r.knobs };
    }
    else if (m.op === "impulse") error = g().get("__impulse")(m.n, m.amp);
    else if (m.op === "step") error = g().get("__step")(m.n, m.amp);
    else if (m.op === "tone") error = g().get("__tone")(m.c, m.m, m.amp, m.settle);
    return error ? { error } : { samples: host.result() };
  },
});
