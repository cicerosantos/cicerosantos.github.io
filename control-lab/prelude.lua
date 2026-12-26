-- The control lab's prelude: runs in a fresh Lua state after the shared core (assets/lua/core.lua), before the student's code (lua-worker.js).
--  * the host's side of the controller, a firmware's: the student defines function control(ref) ... end, called by the host once per
--    sample (lua-controller.js), at the ADC sample. It takes only the reference and returns nothing: it reads the channels with analogRead(A0)
--    (V(out), in volts) and analogRead(A1) (the inductor's current, in amperes), and writes the duty with pwmWrite(d), which is applied from
--    the next reset (the CCR with preload; the plant clamps it). Ts and fs are defined for the file, knob() works as in the filter lab;
--  * the reference's unit is set by reference(A0) or reference(A1), at the load of the file and once (default A0): the voltage in V, or the mean current in A.
--    The host reads it as the mode ("voltage" or "current"); that the code reads A1 with reference(A0) (the cascade) it learns from __control_reads_a1;
--  * the samples are set in the Lua state by the call itself (__control(ref, a0, a1)): analogRead is a lookup, with no round trip to the host,
--    and reading a channel twice in a period gives the same value. pwmWrite is a register: the last call of a period wins, a period with none
--    keeps the last value, and it starts at the duty of the plant's initial steady state (__control_duty), so a controller that never writes runs at it;
--  * probe(name, value) records one internal signal for the plot (one name per run), as the cascade's current reference;
--  * a control with more than one parameter (the old form control(ref, y), control(ref, vo, iL)) is the error "@oldform" at the line where control is
--    defined; a value returned by control is "@returnvalue", at that line too (Lua does not say which return it was);
--  * each simulation builds a fresh instance of the file (__control_new), so no state is carried from one to the next;
--  * what the student writes through pwmWrite, reference and probe is checked here, at the call, so the error points at the student's own line.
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
-- Nothing of the student's runs outside _pcall here: pwmWrite, probe and reference take numbers and strings and check their type, never reading a table.
local _type, _pcall, _tostring, _find, _select, _gsub, _gmatch = type, pcall, tostring, string.find, select, string.gsub, string.gmatch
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
local SRC, TS, FS, CONTROL, DEFINED
local LOADING = false          -- the file is being run (top level), not control: reference is allowed, analogRead, pwmWrite and probe are not
local REFCH, REFSET            -- the channel the reference is of (0 or 1) and whether reference was called
local S0, S1, READ1            -- the samples of this period (set by __control) and whether A1 was read in the run
local REG, REG0 = 0, 0         -- the duty register, and its value at the start of a run (the plant's initial steady state)
local PNAME, PVAL, PSET        -- the probe's name (one per run), its value in this period and whether it was written in it
local A0, A1 = 0, 1            -- the channels' names, as the firmware's: A0 is V(out), in volts; A1 the inductor's current, in amperes
local PROBE_MAX = 12           -- characters of a probe's name

-- the text of a value in an error about a channel: the number, or the type of anything else
local function shown(x) return _type(x) == "number" and _tostring(x) or _type(x) end

-- The firmware's functions, in the student's file: each error is raised at level 2, so it points at the line that called it.
local function analogRead(ch)
  if LOADING then _error("@readload", 2) end
  if ch == A0 then return S0 elseif ch == A1 then READ1 = true; return S1 end
  _error("@channel:" .. shown(ch), 2)
end
local function pwmWrite(d)
  if LOADING then _error("@pwmload", 2) end
  if _type(d) ~= "number" then _error("@pwmtype:" .. _type(d), 2) end
  if d ~= d then _error("@pwmnan", 2) elseif d == HUGE or d == -HUGE then _error("@pwminf", 2) end
  REG = d
end
local function reference(ch)
  if not LOADING then _error("@refcontrol", 2) end
  if REFSET then _error("@reftwice", 2) end
  if ch ~= A0 and ch ~= A1 then _error("@channel:" .. shown(ch), 2) end
  REFSET, REFCH = true, ch
end
local function probe(name, value)
  if LOADING then _error("@probeload", 2) end
  if _type(name) ~= "string" or #name > PROBE_MAX or not _find(name, "^[%a_][%w_]*$") then _error("@probename", 2) end
  if PNAME ~= nil and PNAME ~= name then _error("@probetwo:" .. PNAME, 2) end
  if _type(value) ~= "number" then _error("@probetype:" .. _type(value), 2) end
  if value ~= value then _error("@probenan", 2) elseif value == HUGE or value == -HUGE then _error("@probeinf", 2) end
  PNAME, PVAL, PSET = name, value, true
end

local function at(code) return "code:" .. DEFINED .. ": " .. code end
-- A code of the lab raised by a tail call (return pwmWrite(0 / 0), return reference(A1)) has no student frame to take the line from, so it comes with none:
-- in control it gets control's line, at load the last line of the file (a tail call there is its last statement). @timeout and @error have no line by design.
local function lined(text, line)
  if _find(text, "^@%l+") and text ~= "@timeout" and text ~= "@error" then return "code:" .. line .. ": " .. text end
  return text
end
-- never a method call on a string here: the strings' metatable indexes the student's own copy of string, which may be replaced
local function last_line(src)
  local n = 1
  for _ in _gmatch(_gsub(src, "%s+$", ""), "\n") do n = n + 1 end
  return n
end
-- whether any of the values control returned is not nil (a second value counts)
local function returned(...)
  for i = 1, _select("#", ...) do if _select(i, ...) ~= nil then return true end end
  return false
end


-- A fresh instance of the file: the state starts from zero, and so does the register (at its initial duty). Returns "0|<message>" for an error, nothing otherwise.
function __control_new()
  REG, REFSET, REFCH, READ1, PNAME, PSET, LOADING = REG0, false, A0, false, nil, false, true
  arm()
  local env, err = core.instance(SRC, { Ts = TS, fs = FS, A0 = A0, A1 = A1, analogRead = analogRead, pwmWrite = pwmWrite, reference = reference, probe = probe }, DROP)
  sethook()
  LOADING = false
  if not env then return "0|" .. lined(err, last_line(SRC)) end
  local fn = env.control
  -- a function of the file's: control = math.log is a function too, with no line to point at
  local line = _type(fn) == "function" and core.line_defined(fn)
  if not line then return "0|@nofunction" end
  -- control(ref) only: a second parameter is the old form (the measurements as arguments); a vararg counts as one more
  local names, vararg = core.parameters(fn)
  if #names + (vararg and 1 or 0) > 1 then return "0|code:" .. line .. ": @oldform" end
  CONTROL, DEFINED = fn, line
end
-- what the reference is of: "current" for reference(A1) (ref in A, the metrics on iL), else "voltage" (default, reference(A0))
function __control_mode() return REFCH == A1 and "current" or "voltage" end
-- whether the code read A1 in this run: with reference(A0) it is the cascade (the host tags the mode so)
function __control_reads_a1() return READ1 == true end
-- the probe's name in this run, or "" for none
function __control_probe() return PNAME or "" end
-- the register's value at the start of a run, and now: the duty of the plant's initial steady state
function __control_duty(d) REG0, REG = d, d end

-- ts and fs: the sample time and the rate, as the host has them (not 1 / ts: 1 / (1 / 200e3) is 199999.99999999997);
-- names and values: the knobs' current values (core.set_knobs).
function __control_load(src, ts, fs, names, values)
  SRC, TS, FS = src, ts, fs
  core.set_knobs(names, values)
  return __control_new()
end
function __knobs() return core.knobs_text() end

-- One sample: control(ref), with a0 and a1 (V(out) and the inductor's current, as the ADC read them) set for analogRead. Returns the duty register, a number
-- (it holds the last value when control did not write), or { d = the register, p = the probe's value } when control called probe in this sample, or a string, the error:
-- "<message>" as the core says it, or "@returnvalue" (control returned something), "@pwmtype:<type>", "@pwmnan", "@pwminf", "@channel:<what>", "@probe...", at the student's line.
-- The errors of what control returned point at the line where control is defined (Lua does not say which return it was), "code:<line>: ...".
-- The host adds the sample's number.
local function result(ok, ...)
  if not ok then
    -- still armed: the __tostring of an error object is the student's code. The hook's own error (or a message that is too slow) is
    -- not the object's text.
    local done, text = _pcall(message, (...))
    sethook()
    return done and lined(text, DEFINED) or "@timeout"
  end
  sethook()
  if returned(...) then return at("@returnvalue") end
  if PSET then return { d = REG, p = PVAL } end
  return REG
end
function __control(ref, a0, a1)
  arm()
  S0, S1, PSET = a0, a1, false
  return result(_pcall(CONTROL, ref))
end
