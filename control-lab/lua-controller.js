// The student's controller, for the control lab: Lua in the shared engine (assets/lua/lua-host.js), called from JS once per sample.
// A classic script, as lua-host.js: the worker loads it with importScripts and the tests with require.
//
// The student writes, in Lua (English only, as in the filter lab), a firmware's controller:
//     reference(A0)                                       -- optional, once, at the top: what ref is of, A0 (V(out), in V; the default) or A1 (the mean current, in A)
//     function control(ref)                               -- called once per sample, at the ADC's: only the reference, and no return value
//       local vo = analogRead(A0)                         -- V(out), in volts, as the 12-bit ADC read it (quantization and noise when they are on)
//       local iL = analogRead(A1)                         -- the inductor's current, in amperes, from its own ADC
//       pwmWrite(d)                                       -- the duty, applied from the next reset (the plant clamps it); the last call wins, none keeps the last value
//       probe("iref", iref)                               -- optional: one internal signal, one name per run, for the plot
//     end
// with Ts (the sample time, s) and fs (the sample rate, Hz) defined for the file, as the host gives them (fs defaults to 1 / Ts, which is
// not always exact: pass the rate when it is the plant's primary value, as 200e3), knob() as in the filter lab, state in the file's locals. No pcall, no print.
// A control with a second parameter (the old control(ref, y)) or one that returns a value is an error (prelude.lua), as is a pwmWrite of nil, NaN or an infinity.
//
// The host's side, in JS:
//     const makeController = LuaController.maker({ host, texts });          // host and texts: lua-host.js, core.lua, prelude.lua
//     const { controller, knobs, reset, mode, setDuty, readsA1, probeName } = await makeController(src, { Ts, fs, knobs: { names, values } });
//     setDuty(d0);                                                           // the register's value at the start of a run (the plant's initial duty; 0 until then)
//     const d = controller(ref, a0, a1);                                     // the register after the call: a number (the duty), or { d, p } when control called probe
//   - Each makeController opens a new Lua state, so each simulation starts from zero state; a host has one state, so one live
//     controller: the one before is closed (calling it throws). For two at once, two hosts. reset() makes a fresh instance in the same
//     state (the file run again, the same knobs, the register back at its initial value), for the next simulation of the same code: the state is zero again, the sample counter too.
//   - controller(ref, a0, a1) is what the plant's loop calls once per sample (about 4 us, in node): the samples go in as the arguments of the one call that runs control, which
//     reads them with analogRead, with no call back to the host. They are numbers, which enter Lua as floats, even when they are whole (Lua's integers wrap around at 2^63, and divide
//     by zero as an error). It is synchronous.
//   - mode is "current" for reference(A1), else "voltage" (the reference in V); readsA1() tells, after the run, whether the code read A1, which with reference(A0) is the cascade;
//     probeName() is the name the code gave to probe ("" for none).
//   - Any problem throws a ControllerError, which ends the simulation: e.lua is "<sample>|<message>", as the filter lab's worker sends
//     it, and e.sample the sample's number (from 1; 0 for the file's own errors: syntax, missing control, an old form, knob(), reference()). It is a
//     pwmWrite of nil, NaN or an infinity (pointing at that line), a value returned by control, an error of the code, or a
//     call that ran more than 10 million VM instructions (some 50 ms in node; prelude.lua's count hook, the message is "@timeout"; it
//     stops the loops of the student's code, also when they spend their instructions in the library's functions), or
//     anything else that goes wrong in the call: nothing comes out of controller() but a ControllerError for a problem of the code. The
//     page kills the worker (the Engine's limit, 2 s a call) for what the hook cannot stop: it counts VM instructions, so a single call
//     of the C library (a string.rep of tens of MB, a pattern with a catastrophic backtrack) runs to its end, up to seconds; only the
//     page's terminate stops a C function (the memory limit does not: 100 string.rep of 30 MB in a loop return a value after seconds).
//   - ref, a0 and a1 must be numbers (a TypeError otherwise, a bug of the plant's JS, not a ControllerError); NaN and the infinities pass on purpose: an unstable
//     loop produces them, and the student must see them in what analogRead gives.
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

  // What the host pushes to Lua is numbers: NaN and the infinities pass on purpose (an unstable loop produces them). Anything else is the plant's JS, not the student's code, so a TypeError.
  const number = (v, name) => { if (typeof v !== "number") throw new TypeError(`${name} is a ${typeof v}: it must be a number`); return v; };

  function maker({ host, texts }) {
    return async function makeController(src, { Ts, fs = 1 / Ts, knobs } = {}) {
      if (typeof src !== "string" || src.length > host.MAX_SOURCE) throw new ControllerError("0|code:0: @toolong", 0);
      if (!(Number.isFinite(Ts) && Ts > 0)) throw new TypeError("Ts must be a positive number");
      if (!(Number.isFinite(fs) && fs > 0)) throw new TypeError("fs must be a positive number");
      const engine = await host.open(texts);
      const control = host.bind("__control"), renew = host.bind("__control_new"), duty = host.bind("__control_duty");
      let samples = 0;
      // every way out of the call is an error of the code: a Lua error that is not text, a hook that fires out of place, a wasm trap
      const call = (fn, sample, ...args) => {
        try { return fn(...args); } catch (e) { throw new ControllerError(sample + "|" + firstLine(e), sample); }
      };
      const check = (error, sample) => { if (error) throw new ControllerError(error, sample); };
      const open = () => { if (host.engine !== engine) throw new Error("the controller's Lua state was closed"); };
      check(call(host.bind("__control_load"), 0, src, Ts, fs, knobs?.names ?? "", knobs?.values ?? ""), 0);
      const declared = call(host.bind("__knobs"), 0), mode = call(host.bind("__control_mode"), 0);
      function controller(ref, a0, a1) {
        open();
        const r = number(ref, "ref"), x = number(a0, "A0"), y = number(a1, "A1");
        samples++;
        const u = call(control, samples, r, x, y);
        if (typeof u === "string") throw new ControllerError(samples + "|" + u, samples);
        return u;
      }
      function reset() {
        open();
        samples = 0;
        check(call(renew, 0), 0);
      }
      function setDuty(d) { open(); call(duty, 0, number(d, "d0")); }
      const readsA1 = () => { open(); return call(host.bind("__control_reads_a1"), samples); };
      const probeName = () => { open(); return call(host.bind("__control_probe"), samples); };
      return { controller, knobs: declared, reset, mode, setDuty, readsA1, probeName };
    };
  }

  const api = { ControllerError, maker };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LuaController = api;
})(typeof self !== "undefined" ? self : globalThis);
