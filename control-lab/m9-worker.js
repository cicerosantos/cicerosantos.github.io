// M9 uses the control lab's classic worker and Lua host. The page resolves this script and its
// dependencies with Engine, then sends its import map with prepare and each subsequent operation.
// Only the versioned graph lives across messages. Each execute call owns its session and cache.
const params = new URL(self.location).searchParams;
importScripts(params.get("host") || "/assets/lua/lua-host.js", params.get("controller") || "/control-lab/lua-controller.js", params.get("loader") || "/control-lab/graph-loader.js");

let engine;
function loadEngine(map) {
  const loader = GraphLoader.create({
    map, base: self.location.origin,
    fetchText: async url => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      return response.text();
    },
    makeUrl: source => URL.createObjectURL(new Blob([source], { type: "text/javascript" })),
    load: url => import(url),
  });
  return loader.load("/control-lab/m9-engine.js");
}

async function work(message, host, texts) {
  const { execute } = await (engine ??= loadEngine(message.map));
  if (message.op === "prepare") return {};
  return execute(message, LuaController.maker({ host, texts }));
}

// An overlapping makeController would close the first controller. Do not retain the last reply.
let last = Promise.resolve();
LuaHost.serve({
  preludes: [params.get("core") || "/assets/lua/core.lua", params.get("prelude") || "/control-lab/prelude.lua"],
  handle(message, host, texts) {
    const reply = last.then(() => work(message, host, texts));
    last = reply.then(() => {}, () => {});
    return reply;
  },
});
