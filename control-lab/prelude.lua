-- The control lab's prelude: runs in a fresh Lua state after the shared core (assets/lua/core.lua), before the student's code (lua-worker.js).
--  * the host's side of the controller: the student defines function control(ref, y) ... return u end, called by the host once per
--    sample (lua-controller.js); Ts and fs are defined for the file, knob() works as in the filter lab;
--  * each simulation builds a fresh instance of the file (__control_new), so no state is carried from one to the next;
--  * what control returns is checked here, so the host gets a number (or a table of numbers) or the text of an error.
--  * the bound on a call: a count hook raises "@timeout" in the student's code after LIMIT x STEP VM instructions (10 million: some
--    50 ms in node; a loop that never ends). It is the Lua's own, set on each call: Wasmoon's functionTimeout, by wall clock, costs five
--    times more per call (33 us against 7), which is the price of every sample. It is armed while the student's code runs, also in the
--    __tostring of an error object (message), and raises only when the student's code is on the stack (the running function or any caller of it: a loop that spends its
--    instructions in a gsub calling print is the student's too). Once it has fired, it fires at every instruction,
--    so what runs while the error unwinds (a __close, even one that makes another) does nothing. It counts instructions of the VM, not
--    time: what runs inside one call of the C library (a string.rep of 30 MB, a pattern with a catastrophic backtrack) it does not
--    stop, and the memory limit does not either (a call of 30 MB fits, and 100 of them in a loop take seconds and return a value), and the finalizers (__gc) run with the hooks off by design, so the student's setmetatable refuses them (core.lua).
--    The page's kill of the worker (the Engine's limit) is what remains for the C library.
-- Unlike the filter lab's, the student has no pcall and xpcall: the bound is an error raised in the running code, and a pcall
-- would swallow it and run on.
-- Nothing of the student's runs outside _pcall here: the table control returns is read with rawget, its __index is never called.
local _type, _next, _ipairs, _pcall, _rawget = type, next, ipairs, pcall, rawget
local _gmatch = string.gmatch
local HUGE = math.huge
local core = __core
__core = nil
local message = core.message
local sethook, _error, student_running = core.sethook, error, core.student_running
local DROP = { "pcall", "xpcall" }
local STEP, LIMIT = 1000, 10000   -- instructions between two hooks; hooks allowed in one call
local left
local function hook()
  left = left - 1
  if left < 0 and student_running() then
    sethook(hook, "", 1)
    _error("@timeout", 0)
  end
end
local function arm() left = LIMIT; sethook(hook, "", STEP) end
local SRC, TS, FS, OUTPUTS, CONTROL, DEFINED

-- A fresh instance of the file: the state starts from zero. Returns "0|<message>" for an error, nothing otherwise.
function __control_new()
  arm()
  local env, err = core.instance(SRC, { Ts = TS, fs = FS }, DROP)
  sethook()
  if not env then return "0|" .. err end
  local fn = env.control
  -- a function of the file's: control = math.log is a function too, with no line to point at
  local line = _type(fn) == "function" and core.line_defined(fn)
  if not line then return "0|@nofunction" end
  CONTROL, DEFINED = fn, line
end

-- ts and fs: the sample time and the rate, as the host has them (not 1 / ts: 1 / (1 / 200e3) is 199999.99999999997);
-- names and values: the knobs' current values (core.set_knobs); outputs: the names of the fields control returns, apart by \31,
-- or "" for a plant with one actuator, where control returns a number.
function __control_load(src, ts, fs, names, values, outputs)
  SRC, TS, FS, OUTPUTS = src, ts, fs, nil
  if _type(outputs) == "string" and outputs ~= "" then
    OUTPUTS = {}
    for name in _gmatch(outputs, "[^\31]+") do OUTPUTS[#OUTPUTS + 1] = name end
  end
  core.set_knobs(names, values)
  return __control_new()
end
function __knobs() return core.knobs_text() end

local function at(code) return "code:" .. DEFINED .. ": " .. code end

-- One sample: control(ref, y), where ref and y are numbers or tables of numbers (the plant's named sensors). Returns the actuator's
-- value, a number (outputs unset) or a table with the fields of outputs, or a string, the error: "<message>" as the core says it,
-- or "@returned:<type>", "@nan[:<field>]", "@inf[:<field>]", "@expecttable:<type>", "@missing:<field>", "@fieldtype:<type>:<field>".
-- The errors of what control returned point at the line where control is defined (Lua does not say which return it was), "code:<line>: ...".
-- The host adds the sample's number. The table returned is a copy of the fields asked for, not the student's.
function __control(ref, y)
  arm()
  local ok, v = _pcall(CONTROL, ref, y)
  if not ok then
    -- still armed: the __tostring of an error object is the student's code. The hook's own error (or a message that is too slow) is
    -- not the object's text.
    local done, text = _pcall(message, v)
    sethook()
    return done and text or "@timeout"
  end
  sethook()
  if not OUTPUTS then
    if _type(v) == "number" then
      if v == v and v ~= HUGE and v ~= -HUGE then return v end
      return at(v ~= v and "@nan" or "@inf")
    end
    return at("@returned:" .. _type(v))
  end
  if _type(v) ~= "table" then return at("@expecttable:" .. _type(v)) end
  local out = {}
  for _, name in _ipairs(OUTPUTS) do
    local x = _rawget(v, name)
    if _type(x) ~= "number" then return at(x == nil and "@missing:" .. name or "@fieldtype:" .. _type(x) .. ":" .. name) end
    if x ~= x then return at("@nan:" .. name) elseif x == HUGE or x == -HUGE then return at("@inf:" .. name) end
    out[name] = x
  end
  return out
end
