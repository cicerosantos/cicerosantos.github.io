// The Lua engine as the pages see it: a Web Worker the page can kill, shared by the labs (the filter lab's, the control lab's).
//   new Engine(workerPath, { deps })  workerPath: the lab's worker, "/filter-lab/lua-worker.js"; deps: { name: "/path" } more files
//     the worker loads, besides the host (lua-host.js) and core.lua, which are always given: the lab's prelude ({ prelude: "/filter-lab/prelude.lua" })
//     and, for the control lab, its controller. Each is resolved through the page's import map (version_assets.py puts the .lua there too),
//     so it is the deploy's version, and goes to the worker as a ?name= of its URL (a worker has no import map of its own).
//   engine.ready  a promise of the worker's "init" reply
//   engine.send(message, ms)  the worker's reply, or { ok: false, timeout: true } after ms milliseconds, with the worker killed
//   engine.kill(), engine.dead
export const LIMIT_MS = 2000;   // one call into Lua, then the worker is killed

const resolve = path => (import.meta.resolve ? import.meta.resolve(path) : new URL(path, import.meta.url).href);

export class Engine {
  constructor(workerPath, { deps = {}, limitMs = LIMIT_MS } = {}) {
    this.pending = new Map();
    this.serial = 0;
    this.dead = false;
    this.limitMs = limitMs;
    const url = new URL(resolve(workerPath), location.href);
    for (const [name, path] of Object.entries({ host: "/assets/lua/lua-host.js", core: "/assets/lua/core.lua", ...deps })) url.searchParams.set(name, resolve(path));
    this.worker = new Worker(url);
    this.worker.onmessage = ({ data }) => this.settle(data.id, data);
    this.worker.onerror = event => { event.preventDefault?.(); this.fail({ fatal: event.message || "worker" }); };
    this.ready = this.send({ op: "init" }, 20000);
  }
  settle(id, data) {
    const call = this.pending.get(id);
    if (!call) return;
    this.pending.delete(id);
    clearTimeout(call.timer);
    call.resolve(data);
  }
  // an error that ends the worker: every call waiting gets it
  fail(reply) {
    this.dead = true;
    for (const id of [...this.pending.keys()]) this.settle(id, { ok: false, ...reply });
  }
  // The worker's reply, or { ok: false, timeout: true } after ms milliseconds, with the worker killed.
  send(message, ms = this.limitMs) {
    if (this.dead) return Promise.resolve({ ok: false, fatal: "worker" });
    return new Promise(resolve => {
      const id = ++this.serial;
      const timer = setTimeout(() => { this.kill(); this.fail({ timeout: true }); }, ms);
      this.pending.set(id, { resolve, timer });
      this.worker.postMessage({ ...message, id });
    });
  }
  kill() { this.worker.terminate(); this.dead = true; }
}
