// The student's controller, for the control lab: Lua in the shared engine (assets/lua/lua-host.js), called from JS once per sample.
// A classic script, as lua-host.js: the worker loads it with importScripts and the tests with require.
//
// The student writes, in Lua (English only, as in the filter lab):
//     function control(ref, y) ... return u end
// with Ts (the sample time, s) and fs (the sample rate, Hz) defined for the file, as the host gives them (fs defaults to 1 / Ts, which is
// not always exact: pass the rate when it is the plant's primary value, as 200e3), knob() as in the filter lab, state in the file's locals. ref and y
// are the reference and the measurement: numbers, or tables with named fields (ref.theta, y.gyro) for a plant with several sensors. u is
// a number, or, when the plant has several actuators, a table with their named fields ({ left = u1, right = u2 }). No pcall, no print.
//
// The host's side, in JS:
//     const makeController = LuaController.maker({ host, texts });          // host and texts: lua-host.js, core.lua, prelude.lua
//     const { controller, knobs, reset } = await makeController(src, { Ts, fs, knobs: { names, values }, outputs: ["left", "right"] });
//     const u = controller(ref, y);                                          // a number, or an object with the fields of outputs
//   - Each makeController opens a new Lua state, so each simulation starts from zero state; a host has one state, so one live
//     controller: the one before is closed (calling it throws). For two at once, two hosts. reset() makes a fresh instance in the same
//     state (the file run again, the same knobs), for the next simulation of the same code: the state is zero again, the sample counter too.
//   - controller(ref, y) is what the plant's simulate({ plant, controller, ref, Ts, n, delay }) calls once per sample (about 4 us with
//     numbers and 30 us with tables, in node). ref and y are numbers or plain objects of numbers (an array is a sequence: r[1] is its first element), which enter Lua as floats, even when
//     they are whole (Lua's integers wrap around at 2^63, and divide by zero as an error). It is synchronous and keeps no reference to
//     what it is given.
//   - Any problem throws a ControllerError, which ends the simulation: e.lua is "<sample>|<message>", as the filter lab's worker sends
//     it, and e.sample the sample's number (from 1; 0 for the file's own errors: syntax, missing control, knob()). It is a nil, a
//     value that is not a number, a NaN or an infinity from control (never passed on to the plant), an error of the code, or a
//     call that ran more than 10 million VM instructions (some 50 ms in node; prelude.lua's count hook, the message is "@timeout"; it
//     stops the loops of the student's code, also when they spend their instructions in the library's functions), or
//     anything else that goes wrong in the call: nothing comes out of controller() but a ControllerError for a problem of the code. The
//     page kills the worker (the Engine's limit, 2 s a call) for what the hook cannot stop: it counts VM instructions, so a single call
//     of the C library (a string.rep of tens of MB, a pattern with a catastrophic backtrack) runs to its end, up to seconds; only the
//     page's terminate stops a C function (the memory limit does not: 100 string.rep of 30 MB in a loop return a value after seconds).
//   - ref and y that the host cannot push (a function, a field that is not a number, a string or a boolean) throw a TypeError, a bug of the
//     plant's JS, not a ControllerError.
//   - outputs: the fields control must return (a missing one, or one that is not a finite number, is an error); unset: a number.
(function (root) {
  class ControllerError extends Error {
    constructor(lua, sample) {
      super(lua);
      this.name = "ControllerError";
      this.lua = lua;
      this.sample = sample;
    }
  }

  // the first line of what was thrown, short: it goes to the page as the message of an error of the student's
  const firstLine = e => String(e && e.message || e).split("\n")[0].slice(0, 300);

  // What the host can push to Lua (lua-host.js): a number, a string, a boolean, or a plain object or array of those. checkInput returns a
  // plain copy, read once, and that copy is what is pushed: a getter that changes between the check and the push cannot make the push fail.
  // A failure here is the plant's JS, not the student's code, so it is a TypeError, not a ControllerError.
  // NaN and the infinities pass on purpose: an unstable loop produces them, and the student must see them in ref and y, not an error of the host.
  const scalar = v => typeof v === "number" || typeof v === "string" || typeof v === "boolean";
  function checkInput(v, name) {
    if (v === undefined || v === null || scalar(v)) return v;
    if (typeof v !== "object") throw new TypeError(`${name} is a ${typeof v}: it cannot go to Lua`);
    // an array or a typed array (not a DataView) is a sequence; the extra properties of an array are ignored
    if (Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView))) {
      const out = [];
      for (let i = 0; i < v.length; i++) {
        const x = v[i];
        if (!scalar(x)) throw new TypeError(`${name}[${i}] is not a number, a string or a boolean`);
        out.push(x);
      }
      return out;
    }
    const out = {};
    for (const key of Object.keys(v)) {
      const x = v[key];
      if (!scalar(x)) throw new TypeError(`${name}.${key} is not a number, a string or a boolean`);
      out[key] = x;
    }
    return out;
  }

  function maker({ host, texts }) {
    return async function makeController(src, { Ts, fs = 1 / Ts, knobs, outputs } = {}) {
      if (typeof src !== "string" || src.length > host.MAX_SOURCE) throw new ControllerError("0|code:0: @toolong", 0);
      if (!(Number.isFinite(Ts) && Ts > 0)) throw new TypeError("Ts must be a positive number");
      if (!(Number.isFinite(fs) && fs > 0)) throw new TypeError("fs must be a positive number");
      const engine = await host.open(texts);
      const control = host.bind("__control"), renew = host.bind("__control_new");
      let samples = 0;
      // every way out of the call is an error of the code: a Lua error that is not text, a hook that fires out of place, a wasm trap
      const call = (fn, sample, ...args) => {
        try { return fn(...args); } catch (e) { throw new ControllerError(sample + "|" + firstLine(e), sample); }
      };
      const check = (error, sample) => { if (error) throw new ControllerError(error, sample); };
      const open = () => { if (host.engine !== engine) throw new Error("the controller's Lua state was closed"); };
      check(call(host.bind("__control_load"), 0, src, Ts, fs, knobs?.names ?? "", knobs?.values ?? "", (outputs ?? []).join("\u001f")), 0);
      const declared = call(host.bind("__knobs"), 0);
      function controller(ref, y) {
        open();
        const r = checkInput(ref, "ref"), m = checkInput(y, "y");
        samples++;
        const u = call(control, samples, r, m);
        if (typeof u === "string") throw new ControllerError(samples + "|" + u, samples);
        return u;
      }
      function reset() {
        open();
        samples = 0;
        check(call(renew, 0), 0);
      }
      return { controller, knobs: declared, reset };
    };
  }

  const api = { ControllerError, maker };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LuaController = api;
})(typeof self !== "undefined" ? self : globalThis);
