// The Lua engine's host side, shared by the labs' workers (filter-lab/lua-worker.js, control-lab/lua-worker.js) and by the tests'
// node harnesses: Wasmoon (Lua 5.4 in WebAssembly, assets/vendor/wasmoon-1.16.0/) with only the base, math, string and table
// libraries for the student (and debug, for core.lua), a new Lua state for each file, and the labs' preludes on top (core.lua first, then the lab's own).
// A classic script, not a module: a classic Web Worker loads it with importScripts and node with require.
//   LuaHost.create({ wasmoon, wasmUrl }) -> host: host.open(texts) makes a new state and runs each text in order;
//     host.engine is the state; host.result() the bytes of the global RESULT, as doubles.
//   host.bind(name) -> a function that calls the Lua global function `name` through the C API, for the labs that call Lua once per sample:
//     numbers go in as floats (Wasmoon pushes a whole number as a 64-bit integer: 1e20 wraps around, y = 0 makes r // y an error, y * y
//     overflows), a plain object of numbers, strings and booleans as a table (an array as a sequence, from 1), a string as a string; the result is nil (undefined), a number,
//     a string, a boolean or a table, read as an object of its numbers. An error is thrown as an Error with the message, only if it is
//     text: the error value is never converted by Lua (an __tostring of the student's, which fails there, aborts the wasm).
//     The function throws "the Lua state was closed" once host.open has made another state.
//   LuaHost.serve({ preludes, handle }) is the worker's whole message loop. Messages in: { id, op, ... }; "init" is its own (it
//     loads Wasmoon and the preludes, given as URLs; those with ?v= are fetched as the browser's cache has them, the page's versions), any other goes to handle(message, host, texts) -> { error } or { samples, ... }.
//     Messages out: { id, ok: true, samples: Float64Array | null, ... }, transferred, or { id, ok: false, lua: "<sample>|<message>" }
//     for an error of the student's code, or { id, ok: false, fatal } for any other.
(function (root) {
  const VENDOR = "/assets/vendor/wasmoon-1.16.0/";
  const MAX_SOURCE = 20000;          // characters of code, as MAX_CHARS in filter-lab/drafts.js
  const MEMORY_MAX = 96 * 2 ** 20;   // bytes of Lua memory, for the student's code
  const MAX_REPLY = 600;             // characters of an error that go to the page
  const REGISTRY = -1001000;         // LUA_REGISTRYINDEX
  const T_NIL = 0, T_BOOLEAN = 1, T_NUMBER = 3, T_STRING = 4, T_TABLE = 5, T_FUNCTION = 6;
  const clip = text => (text.length > MAX_REPLY ? text.slice(0, MAX_REPLY) + "..." : text);

  // a JS value onto the stack of L: a number is always a float; an object, one level, is a table
  function push(lua, L, value) {
    switch (typeof value) {
      case "number": lua.lua_pushnumber(L, value); return;
      case "string": lua.lua_pushstring(L, value); return;
      case "boolean": lua.lua_pushboolean(L, value ? 1 : 0); return;
      case "undefined": lua.lua_pushnil(L); return;
      case "object": {
        if (value === null) { lua.lua_pushnil(L); return; }
        if (Array.isArray(value)) {   // a sequence: the first element is [1], as Lua counts
          lua.lua_createtable(L, value.length, 0);
          for (let i = 0; i < value.length; i++) {
            if (typeof value[i] !== "number" && typeof value[i] !== "string" && typeof value[i] !== "boolean") throw new TypeError(`element ${i} is not a number, a string or a boolean`);
            push(lua, L, value[i]);
            lua.lua_rawseti(L, -2, BigInt(i + 1));   // lua_Integer is 64 bits: a BigInt
          }
          return;
        }
        const keys = Object.keys(value);
        lua.lua_createtable(L, 0, keys.length);
        for (const key of keys) {
          const field = value[key];
          if (typeof field !== "number" && typeof field !== "string" && typeof field !== "boolean") throw new TypeError(`field '${key}' is not a number, a string or a boolean`);
          push(lua, L, field);
          lua.lua_setfield(L, -2, key);
        }
        return;
      }
      default: throw new TypeError(`a ${typeof value} cannot go to Lua`);
    }
  }
  // the value at index of the stack of L: a table is read, without metamethods, as an object of its string keys with number values
  function read(lua, L, index) {
    switch (lua.lua_type(L, index)) {
      case T_NIL: return undefined;
      case T_BOOLEAN: return lua.lua_toboolean(L, index) !== 0;
      case T_NUMBER: return lua.lua_tonumberx(L, index, null);
      case T_STRING: return lua.lua_tolstring(L, index, null);
      case T_TABLE: {
        const table = lua.lua_absindex(L, index), out = {};
        lua.lua_pushnil(L);
        while (lua.lua_next(L, table) !== 0) {
          if (lua.lua_type(L, -2) === T_STRING && lua.lua_type(L, -1) === T_NUMBER) out[lua.lua_tolstring(L, -2, null)] = lua.lua_tonumberx(L, -1, null);
          lua.lua_settop(L, -2);
        }
        return out;
      }
      default: throw new Error("a Lua value of a kind that does not go to JS");
    }
  }

  function create({ wasmoon, wasmUrl }) {
    const factory = new wasmoon.LuaFactory(wasmUrl);
    const host = {
      engine: null,
      MAX_SOURCE,
      ready: () => factory.getLuaModule(),
      // A new Lua state for each file, so nothing of the last one (globals, memory) is left.
      async open(texts) {
        if (host.engine) host.engine.global.close();
        // no bridge to the page: no host functions in Lua, no proxies; JS objects cross only as plain data (numbers, tables)
        const options = { openStandardLibs: false, injectObjects: false, enableProxy: false, traceAllocations: true };
        host.engine = await factory.createEngine(options);
        const g = host.engine.global, { LuaLibraries } = wasmoon;
        g.setMemoryMax(MEMORY_MAX);   // past it, Lua's own "not enough memory" error, which the page explains
        // Debug too, only for core.lua, which takes debug.getinfo and clears the global
        for (const library of [LuaLibraries.Base, LuaLibraries.Table, LuaLibraries.String, LuaLibraries.Math, LuaLibraries.Debug]) g.loadLibrary(library);
        for (const text of texts) await host.engine.doString(text);
        return host.engine;
      },
      bind(name) {
        const engine = host.engine, g = engine.global, L = g.address, lua = g.lua;
        if (lua.lua_getglobal(L, name) !== T_FUNCTION) { lua.lua_settop(L, -2); throw new Error(`${name} is not a function of the Lua state`); }
        const ref = BigInt(lua.luaL_ref(L, REGISTRY));
        return (...args) => {
          if (host.engine !== engine) throw new Error("the Lua state was closed");
          const top = lua.lua_gettop(L);
          try {
            lua.lua_rawgeti(L, REGISTRY, ref);
            for (const arg of args) push(lua, L, arg);
            if (lua.lua_pcallk(L, args.length, 1, 0, 0, null) !== 0) {
              throw new Error(lua.lua_type(L, -1) === T_STRING ? clip(lua.lua_tolstring(L, -1, null)) : "@error");
            }
            return read(lua, L, -1);
          } finally { lua.lua_settop(L, top); }
        };
      },
      // The bytes of the global RESULT, a string of doubles, copied out of the wasm's heap (a JS string would mangle them).
      result() {
        const g = host.engine.global, lua = g.lua, mod = lua.module, L = g.address;
        lua.lua_getglobal(L, "RESULT");
        const lengthAt = mod._malloc(4), pointer = mod._lua_tolstring(L, -1, lengthAt), length = mod.HEAPU32[lengthAt >> 2];
        const bytes = mod.HEAPU8.slice(pointer, pointer + length);
        mod._free(lengthAt);
        lua.lua_pop(L, 1);
        return new Float64Array(bytes.buffer, 0, length / 8);
      },
    };
    return host;
  }

  // A text of the Lua engine. The page's versions (?v=) are kept by the browser as long as the worker's own: that is what makes the
  // worker and its Lua files one version; without a version, the file is asked again.
  async function load(url) {
    const href = new URL(url, root.location);
    const response = await fetch(href, href.searchParams.has("v") ? {} : { cache: "no-cache" });
    if (!response.ok) throw new Error(`${href.pathname}: ${response.status}`);
    return response.text();
  }

  // The worker's message loop. preludes: the URLs of the texts to run in each new state, in order.
  function serve({ preludes, handle }) {
    let host = null, texts = [];
    root.onmessage = async ({ data: m }) => {
      try {
        let reply;
        if (m.op === "init") {
          root.importScripts(VENDOR + "index.js");
          // the wasm's address is given, so nothing is fetched elsewhere
          host = create({ wasmoon: root.wasmoon, wasmUrl: new URL(VENDOR + "glue.wasm", root.location).href });
          const [loaded] = await Promise.all([Promise.all(preludes.map(url => load(url))),
                                              host.ready()]);
          texts = loaded;
          reply = {};
        } else reply = await handle(m, host, texts);
        if (reply.error) { root.postMessage({ id: m.id, ok: false, lua: clip(String(reply.error)) }); return; }
        const { samples, ...rest } = reply;
        root.postMessage({ id: m.id, ok: true, samples: samples ?? null, ...rest }, samples ? [samples.buffer] : []);
      } catch (e) {
        root.postMessage({ id: m.id, ok: false, fatal: clip(String(e && e.message || e)) });
      }
    };
  }

  const api = { VENDOR, MAX_SOURCE, MEMORY_MAX, create, serve };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LuaHost = api;
})(typeof self !== "undefined" ? self : globalThis);
