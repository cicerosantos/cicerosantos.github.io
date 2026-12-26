// The student's controller for the kits with more channels and outputs (M7 and M8): lua-controller.js's place, with kit-multi-prelude.lua in prelude.lua's.
// A classic script that defines the same global, LuaController, so kit-worker.js takes it by its ?controller= as it is.
//   const makeController = LuaController.maker({ host, texts });          // host and texts: lua-host.js, core.lua, kit-multi-prelude.lua
//   const { controller, ref, knobs, start, reset, probeNames, unwritten } = await makeController(src, { Ts, fs, knobs: { names, values }, io });
//     io: { inputs: 6, outputs: ["PWM1", "PWM2"], refs: ["A0", "A4"] }     the ports of the run's stage, as the module's io(settings) gives them: how many channels
//                        (A0 on, up to 8), the outputs' names (PWM1 on, up to 4) and the channels a reference may be of (A0, the one of a file with no reference(...), first)
//     ref                "A0": the channel of the file's reference(...)
//     knobs              the engine's text of the declared knobs, as lua-controller.js's
//     start([u1, u2])    the outputs' registers at the start of a run, one number each (0 until then); reset() goes back to them
//     controller(ref, samples) → { u: [u1, u2], p: [p1, p2, p3, p4] }       one sample: ref a number, samples one for each channel, in order. u: every register, with the
//                        ones not written in this sample at their last value. p: the probes, in PROBES places, NaN for one not written in this sample
//     probeNames()       the names of the run's probes so far, in the order of p
//     unwritten()        the names of the outputs that no call of the run has written so far: a warning of the page's, not an error
//     reset()            a fresh instance of the same code, for another run: no state, probe name or written output is left
// Errors as lua-controller.js's: a ControllerError with lua "<sample>|<message>" and sample for the student's; a TypeError or an Error for a mistake of the module's.
//
// A channel or an output that the stage lacks is refused by the prelude, at the line that uses it and at the sample when it runs ("1|code:<line>: @channel:A4",
// "...: @output:PWM3"): a call the run never gets to is no error. Only reference(A4) is refused at the load. The text of the file is not searched for names:
// what a name is there depends on the scopes and the assignments, which only running it settles.
(function (root) {
  const PROBES = 4, MAX_INPUTS = 8, MAX_OUTPUTS = 4;      // kit-multi-prelude.lua's
  class ControllerError extends Error {
    constructor(lua, sample) { super(lua); this.name = "ControllerError"; this.lua = lua; this.sample = sample; }
  }
  const firstLine = e => String(e && e.message || e).split("\n")[0].slice(0, 300);
  const listOf = text => (text === "" ? [] : text.split(","));
  const distinct = a => new Set(a).size === a.length;

  // The text of an error, "<sample>|<message>" or "<sample>|code:<line>: <message>", always with a message: error(""), or one of blanks alone, has nothing to
  // show, and kit-worker.js takes a text with nothing after the bar (or with an end of line there) for a failure of the page
  function told(lua) {
    const [, place, words] = /^(\d+\|(?:code:\d+: )?)([^]*)$/.exec(lua);
    return place + (words.trimStart() || "@error");
  }

  // The module's own mistake, never shown as the student's. Returns a copy, frozen: what the caller does to its own io afterwards changes nothing here
  function checkIo(io) {
    const bad = why => { throw new Error(`kit-multi-controller: ${why}`); };
    if (io === null || typeof io !== "object") bad("the module gives no io");
    const list = a => Object.freeze(Array.isArray(a) ? [...a] : []);      // a hole becomes undefined, which every() would skip
    const inputs = io.inputs, outputs = list(io.outputs), refs = list(io.refs);
    if (!(Number.isInteger(inputs) && inputs >= 1 && inputs <= MAX_INPUTS)) bad(`inputs is from 1 to ${MAX_INPUTS}`);
    if (!(outputs.length >= 1 && outputs.length <= MAX_OUTPUTS && outputs.every((name, i) => name === "PWM" + (i + 1)))) bad(`outputs is PWM1 to PWM${MAX_OUTPUTS}, in order`);
    if (!(refs[0] === "A0" && distinct(refs) && refs.every(name => typeof name === "string" && /^A\d$/.test(name) && Number(name[1]) < inputs))) bad("refs is a list of the channels, A0 first");
    return Object.freeze({ inputs, outputs, refs });
  }

  function maker({ host, texts }) {
    return async function makeController(src, { Ts, fs = 1 / Ts, knobs, io } = {}) {
      const { inputs, outputs, refs } = checkIo(io), names = knobs?.names ?? "", values = knobs?.values ?? "";      // all of the caller's, before the first await
      if (typeof src !== "string" || src.length > host.MAX_SOURCE) throw new ControllerError("0|code:0: @toolong", 0);
      // Lua gets the file as a text that ends at the first NUL (lua-host.js): the rest would be left out with no word of it
      const nul = src.indexOf("\0");
      if (nul >= 0) throw new ControllerError(`0|code:${src.slice(0, nul).split(/\r\n|\n\r|\n|\r/).length}: @nul`, 0);
      if (!(Number.isFinite(Ts) && Ts > 0)) throw new TypeError("Ts must be a positive number");
      if (!(Number.isFinite(fs) && fs > 0)) throw new TypeError("fs must be a positive number");
      const engine = await host.open(texts);
      const lua = Object.fromEntries(["load", "new", "start", "ref", "probes", "unwritten"].map(name => [name, host.bind("__control_" + name)])), control = host.bind("__control");
      let samples = 0;
      // every way out of the call is an error of the code: a Lua error that is not text, a hook that fires out of place, a wasm trap
      const call = (fn, sample, ...args) => { try { return fn(...args); } catch (e) { throw new ControllerError(told(sample + "|" + firstLine(e)), sample); } };
      const check = error => { if (error) throw new ControllerError(told(error), 0); };
      const open = () => { if (host.engine !== engine) throw new Error("the controller's Lua state was closed"); };
      const numbers = (a, n, what) => {
        if (!Array.isArray(a) || a.length !== n) throw new TypeError(`${what} is a list of ${n}`);
        for (const v of a) if (typeof v !== "number") throw new TypeError(`${what} has a ${typeof v}: each one must be a number`);
      };
      check(call(lua.load, 0, src, Ts, fs, names, values, inputs, outputs, refs));
      const declared = call(host.bind("__knobs"), 0), ref = call(lua.ref, 0);
      const uKeys = outputs.map((_, i) => "u" + (i + 1)), pKeys = Array.from({ length: PROBES }, (_, i) => "p" + (i + 1));
      // NaN and the infinities pass on purpose, as in lua-controller.js: an unstable loop produces them
      function controller(r, a) {
        open();
        if (typeof r !== "number") throw new TypeError(`ref is a ${typeof r}: it must be a number`);
        numbers(a, inputs, "samples");
        samples++;
        const out = call(control, samples, r, ...a);
        if (typeof out === "string") throw new ControllerError(told(samples + "|" + out), samples);
        return { u: uKeys.map(k => out[k]), p: pKeys.map(k => out[k] ?? NaN) };
      }
      function reset() { open(); samples = 0; check(call(lua.new, 0)); }
      function start(u) {
        open();
        numbers(u, outputs.length, "start");
        if (!u.every(Number.isFinite)) throw new TypeError("start has a value that is not finite");
        call(lua.start, 0, ...u);
      }
      const namesOf = fn => () => { open(); return listOf(call(fn, samples)); };
      return { controller, ref, knobs: declared, start, reset, probeNames: namesOf(lua.probes), unwritten: namesOf(lua.unwritten) };
    };
  }

  const api = { ControllerError, maker, PROBES, MAX_INPUTS, MAX_OUTPUTS };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LuaController = api;
})(typeof self !== "undefined" ? self : globalThis);
