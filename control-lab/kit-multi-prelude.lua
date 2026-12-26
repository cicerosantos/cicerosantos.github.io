-- The prelude of the kits with more than two channels or more than one output (M7 and M8): runs in a fresh Lua state after the shared core
-- (assets/lua/core.lua), in the place of prelude.lua, which stays as it is for M1 to M6. Loaded by kit-multi-controller.js.
-- It is the same firmware contract with more ports. What the module has, for the stage of the run (its io), comes with the file, at the load:
--  * inputs: analogRead(A0), analogRead(A1), ..., as many as the stage has. A name the stage lacks is an error that says the name, at the line that uses it and
--    at the sample when it runs: a call the run never gets to is no error;
--  * outputs: pwmWrite(PWM1, u), the output first, as Arduino's analogWrite(pin, value). With a single output, pwmWrite(u) is the same. The arguments are
--    counted: exactly one or two there, one in analogRead and two in probe, so an argument that Lua would drop or fill with nil is an error. Each output is a
--    register of its own: the last call of a sample wins, one with no call keeps its value, and all of them go to the plant together. An output that no
--    call of the run wrote is not an error: the host is told its name (__control_unwritten);
--  * reference(A0), at most once, at the top: the channel that the parameter of control(ref) is a reference for. Without it, A0. One reference in a run;
--  * probe(name, value): up to PROBES names in a run.
-- The ports A0, PWM1 are opaque names (a table each, made for the instance), and not numbers as prelude.lua's A0 and A1: ref - A0, pwmWrite(A1, u),
-- pwmWrite(u, PWM1), analogRead(PWM1) and analogRead(0) are errors at the student's line, where numbers would run on and give a wrong result. So are the
-- library's functions over one (table.insert(A0, 1), pairs(A0), rawset(A0, "value", 1)), whatever the other arguments are: table.unpack(A0, 1, 0) reads no
-- field, and is an error too. A port goes in a table as any value, and tostring(A0) is "A0". What Lua answers by itself goes by: == and rawequal (false for a
-- port and a number), a port as a condition (true), next (a port has no fields).
-- The line of an error is the nearest one of the student's in the stack. A last call (return pwmWrite(A1, u)) leaves none there: Lua drops the frame before the
-- call. If a function of the file's called that one, the line is the one of its call. If not:
--  * at the load, the line is told when the text has one call of the function and no sign of another way to it (only_call, an approximation from the text).
--    Otherwise the error has no line;
--  * in control, an error of this file's (@...) has the line where control is defined. One of Lua's own, of a guarded function (GUARDS), has the line of the
--    only call, as at the load, and control's if there is none.
-- Other limits: a guarded function is called by its own name, and its arguments are counted as in a plain call (with t = { get = rawget }, t:get() says #2 of
-- 'rawget', where Lua says #1 of 'get'). The helpers of core.lua have their levels fixed: when the library calls one (("x"):gsub("x", f32)), it gives no line.
-- What the guards cost (measured in node on 2026-12-23; the times change with the machine, the counts do not):
--  * a call of a guarded function takes some 0.35 to 0.5 us more (table.insert 0.1 to 0.5 us, table.unpack of two values the same): 100 of them in a sample, some 35 to 50 us;
--  * the count hook sees the guards' instructions too: a loop of only table.insert gets to "@timeout" after some 280 thousand calls in a sample (1.6 million
--    without the guards), and one of remove, unpack, concat, sort, ipairs or rawget after 280 to 380 thousand (1.2 to 2 million);
--  * table.unpack gives up to some 498 thousand values in a call, half of Lua's own limit, for they are in the stack twice. Beyond it, "stack overflow";
--  * table.sort inside the comparison of another goes 98 deep (197 without the guards). Beyond it, "C stack overflow".
-- The rest is prelude.lua's, copied, because that file is closed (it takes __core for itself): the count hook that raises "@timeout", the errors at the
-- student's line, no pcall, a fresh instance for each run. Its header says why each one is so. tests/control_lab/test_kit_multi.py runs the checks of
-- that file (run_lua.mjs) over this one, so the two copies stay together.
local _type, _pcall, _find, _select, _sub, _gsub, _concat = type, pcall, string.find, select, string.sub, string.gsub, table.concat
local _next, _tostring, _setmetatable, HUGE = next, tostring, setmetatable, math.huge
local core = __core
__core = nil
local message = core.message
local sethook, _error, student_running = core.sethook, error, core.student_running
local DROP = { "pcall", "xpcall", "rawget", "rawset", "rawlen", "ipairs" }   -- the last four come back as GUARDED, which knows the ports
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

local PROBES, PROBE_MAX = 4, 12        -- names in a run; characters of a name
local NAMED_IN, NAMED_OUT = 8, 4       -- A0 to A7 and PWM1 to PWM4 are names in every file, so an error can say the one that the stage lacks
local SRC, TS, FS, CONTROL, DEFINED
local LOADING = false                  -- the file is being run (top level), not control
local NIN, NAMES, COMMANDABLE, SINGLE = 0, {}, {}, nil   -- the stage's: how many channels, the outputs' names in order, the channels a reference may be of, and the
                                                         -- register of the output when it is the only one
local PORT, INPUT, OUTPUT = {}, {}, {} -- by the ports of this instance: the name of each one, the slot of each channel and the register ("u1") of each output
local REF, REFSET                      -- the reference's channel, and whether reference was called
local S = {}                           -- the samples of this period, by slot
local OUT, START, WROTE = {}, {}, {}   -- what goes back to the host (u1, u2, ..., p1, p2, ...), the registers at the start of a run, and those written in the run
local PROBE, PNAMES = {}, {}           -- the slot ("p1") of each probe's name, and the names in order
local LOST                             -- the function (its name) whose error found no line of the student's

-- a value in an error: the port's name, the number, or the type of anything else (reading a table with a nil or a NaN gives nil)
local function shown(x) return PORT[x] or (_type(x) == "number" and _tostring(x)) or _type(x) end
-- An error at the nearest line of the student's, over any function of the library in between (table.sort(t, pwmWrite)). error() writes the place of a level of
-- the stack, and it is "code:<line>: " only for a function of the file. With none (a last call), the text goes with no place, and lined() looks for one.
-- 400 levels are more than there can be with no line of the student's: Lua allows 200 calls out of C, one inside the other
local function blame(text, name)
  for level = 3, 400 do   -- 1 is _pcall, 2 this function
    local _, place = _pcall(_error, "", level)
    if _find(place, "^code:%d+: ") then _error(place .. text, 0) end
  end
  LOST = name
  _error(text, 0)
end
-- a port where its value was meant: in a calculation, a comparison, a text, or as if it had fields
local function as_value(a, b) blame("@portvalue:" .. (PORT[a] or PORT[b])) end
local PORT_META = { __metatable = false, __name = "port", __tostring = function(p) return PORT[p] end }
for _, event in _next, { "add", "sub", "mul", "div", "idiv", "mod", "pow", "unm", "band", "bor", "bxor", "shl", "shr", "bnot", "concat", "len", "lt", "le", "index", "newindex", "pairs" } do
  PORT_META["__" .. event] = as_value
end
-- The library's functions that take a table: refused over a port at the entry, and Lua's own for anything else. Each guard gives the name of a port that is
-- where none can be. A value or a key that goes in a table may be one (table.insert(t, A0), rawget(t, A0)), so table.pack has no guard. Each looks only at the
-- arguments that its function has: Lua drops the others, and one may be a port (table.remove(p, next(p)), where next gives a key and its value)
local function first(a) return PORT[a] end
local function two(a, b) return PORT[a] or PORT[b] end
local function three(a, b, c) return PORT[a] or PORT[b] or PORT[c] end
local function four(a, b, c, d) return PORT[a] or PORT[b] or PORT[c] or PORT[d] end
local function five(a, b, c, d, e) return PORT[a] or PORT[b] or PORT[c] or PORT[d] or PORT[e] end
local function insert(...) local t, at = ...; return PORT[t] or _select("#", ...) > 2 and PORT[at] end
local GUARDS = { concat = four, insert = insert, move = five, remove = two, sort = two, unpack = three }
-- Lua's own error, raised by the function itself, has the place of through, in this file, and its name there (f): it gets the student's line and the function's
-- name. Any other (of a function or a metamethod of the student's, "@timeout", an object) goes on as it is
local BAD_KEY = { ["table index is nil"] = true, ["table index is NaN"] = true }   -- rawset({}, nil, 1): Lua gives these no place, and rawset calls nothing of the student's
local function through(f, ...) return f(...) end
local function back(name, ok, ...)
  if ok then return ... end
  local e = ...
  if _type(e) ~= "string" then _error(e, 0) end
  local _, place = _find(e, '^%[string "%-%- [^"]*"%]:%d+: ')
  if not place and not (name == "rawset" and BAD_KEY[e]) then _error(e, 0) end
  blame((_gsub(_sub(e, (place or 0) + 1), "^(bad argument #%d+ to )'f'", "%1'" .. name .. "'")), name)
end
local function guarded(name, f, guard)
  return function(...)
    local port = guard(...)
    if port then blame("@portvalue:" .. port, name) end
    return back(name, _pcall(through, f, ...))
  end
end
local GUARDED = {}
for name, f in _next, { rawget = rawget, rawset = rawset, rawlen = rawlen, ipairs = ipairs } do GUARDED[name] = guarded(name, f, first) end
-- in the real table, which core.lua copies for each instance: a file that clears its own (table = nil) finds that copy
for name, guard in _next, GUARDS do table[name] = guarded(name, table[name], guard) end
-- what pwmWrite and probe take: a finite number. kind: "pwm" or "probe"
local function number(x, kind)
  if _type(x) ~= "number" then blame(PORT[x] and "@portvalue:" .. PORT[x] or "@" .. kind .. "type:" .. _type(x)) end
  if x ~= x then blame("@" .. kind .. "nan") elseif x == HUGE or x == -HUGE then blame("@" .. kind .. "inf") end
end

-- The firmware's functions, in the student's file: each error points at the line that called it. The function's name goes with the errors of the load, where it
-- finds the line of a last call.
local function analogRead(...)
  if LOADING then blame("@readload", "analogRead") end
  local n, ch = _select("#", ...), ...
  if n ~= 1 then blame("@args:analogRead:" .. n) end
  local i = INPUT[ch]
  if not i then blame("@channel:" .. shown(ch)) end
  return S[i]
end
local function pwmWrite(...)
  if LOADING then blame("@pwmload", "pwmWrite") end
  local n, out, u = _select("#", ...), ...
  local r = OUTPUT[out]
  if n == 2 then
    if not r then blame(_type(out) == "number" and "@outfirst" or "@output:" .. shown(out)) end
  elseif n ~= 1 then blame("@args:pwmWrite:" .. n)
  elseif r then blame("@valueneeded:" .. PORT[out])
  else                                 -- pwmWrite(u), with a single output; a channel there was meant as its value
    local port = PORT[out]
    if port and not (SINGLE and _find(port, "^A")) then blame("@output:" .. port) end
    if not SINGLE then blame("@outneeded") end
    r, u = SINGLE, out
  end
  number(u, "pwm")
  OUT[r], WROTE[r] = u, true
end
local function reference(...)
  if not LOADING then blame("@refcontrol", "reference") end
  if REFSET then blame("@reftwice", "reference") end
  if _select("#", ...) > 1 then blame("@refmany", "reference") end
  local ch = ...
  if not INPUT[ch] then blame("@channel:" .. shown(ch), "reference") end
  if not COMMANDABLE[PORT[ch]] then blame("@refchannel:" .. PORT[ch], "reference") end
  REFSET, REF = true, PORT[ch]
end
local function probe(...)
  if LOADING then blame("@probeload", "probe") end
  local n, name, value = _select("#", ...), ...
  if n ~= 2 then blame("@args:probe:" .. n) end
  local p = PROBE[name]
  if not p then
    if _type(name) ~= "string" or #name > PROBE_MAX or not _find(name, "^[%a_][%w_]*$") then blame("@probename") end
    if #PNAMES >= PROBES then blame("@probemany:" .. _concat(PNAMES, ", ")) end
  end
  number(value, "probe")
  if not p then PNAMES[#PNAMES + 1] = name; p = "p" .. #PNAMES; PROBE[name] = p end
  OUT[p] = value
end

local function at(code) return "code:" .. DEFINED .. ": " .. code end
-- The line of the file's only call of a function, by its name. It is an approximation, from the text alone: the file is not parsed or run again. So it gives a line
-- only when the text has one call, name(...), name{...} or name"...", and no other way to the function: the name nowhere else (local r = reference; a field of
-- that name), nor inside a text ("reference"), no _G, _ENV or load, and, for one of the table library, table only as table.name. Comments do not count.
-- Lines as Lua counts them: \r\n and \n\r are one end, \n and \r alone too; the call's is its name's. The file has compiled, so each text has an end
local INDIRECT = { _G = true, _ENV = true, load = true }
local function only_call(src, name)
  if not name then return nil end
  local i, call, named, last = 1, nil, nil, nil   -- named: the place of the name, until the token after it tells whether it is a call; last: the last token
  while i <= #src do
    local comment = _find(src, "^%-%-", i)
    local from = comment and i + 2 or i
    local _, open, eq = _find(src, "^%[(=*)%[", from)
    local mark, _, e = _sub(src, i, i), _find(src, "^[%a_][%w_]*", i)
    local text = open or mark == "'" or mark == '"'
    if open then _, e = _find(src, "]" .. eq .. "]", open + 1, true)
    elseif comment then _, e = _find(src, "^[^\r\n]*", from)
    elseif text then
      e = i + 1
      while e <= #src and _sub(src, e, e) ~= mark do e = e + (_sub(src, e, e) == "\\" and 2 or 1) end
    end
    e = e or i
    if not comment and not _find(mark, "%s") then
      local token = _sub(src, i, e)
      if INDIRECT[token] or text and _find(token, name, 1, true) then return nil end
      if GUARDS[name] and last == "table" and (token ~= "." or _sub(src, i + 1, i + 1) == ".") then return nil end   -- table .. x is no field
      if named then
        if call or not (text or token == "(" or token == "{") then return nil end
        call, named = named, nil
      end
      if token == name then named = i end
      last = token
    end
    i = e + 1
  end
  if not call then return nil end
  local line, stop = 1, _find(src, "[\r\n]")
  while stop and stop < call do
    local pair = _sub(src, stop, stop + 1)
    line = line + 1
    stop = _find(src, "[\r\n]", stop + ((pair == "\r\n" or pair == "\n\r") and 2 or 1))
  end
  return line
end
-- An error with no line gets the one that is known. line: control's, or nothing at the load. The codes of core.lua's (@knob, @nogc) come with no name
local function lined(text, line)
  local name, code = LOST, _find(text, "^@%l+")
  LOST = nil
  if text == "@timeout" or text == "@error" or not (code or name) then return text end
  if not (code and line) then line = only_call(SRC, name or _find(text, "^@knob:") and "knob" or text == "@nogc" and "setmetatable") or line end
  return line and "code:" .. line .. ": " .. text or text
end
local function returned(...)
  for i = 1, _select("#", ...) do if _select(i, ...) ~= nil then return true end end
  return false
end

-- A fresh instance of the file, with its own ports and the registers at their initial values. Returns "0|<message>" for an error, nothing otherwise.
function __control_new()
  OUT, WROTE, PROBE, PNAMES, REF, REFSET, LOADING, LOST = {}, {}, {}, {}, "A0", false, true, nil
  PORT, INPUT, OUTPUT = {}, {}, {}
  for r, u in _next, START do OUT[r] = u end
  local consts = { Ts = TS, fs = FS, analogRead = analogRead, pwmWrite = pwmWrite, reference = reference, probe = probe }
  for name, f in _next, GUARDED do consts[name] = f end
  local function port(name) local p = _setmetatable({}, PORT_META); PORT[p], consts[name] = name, p; return p end
  for i = 0, NAMED_IN - 1 do
    local p = port("A" .. i)
    if i < NIN then INPUT[p] = i + 1 end
  end
  for i = 1, NAMED_OUT do
    local p = port("PWM" .. i)
    if NAMES[i] then OUTPUT[p] = "u" .. i end
  end
  arm()
  local env, err = core.instance(SRC, consts, DROP)
  sethook()
  LOADING = false
  if not env then return "0|" .. lined(err) end
  local fn = env.control
  local line = _type(fn) == "function" and core.line_defined(fn)
  if not line then return "0|@nofunction" end
  local names, vararg = core.parameters(fn)
  if #names + (vararg and 1 or 0) > 1 then return "0|code:" .. line .. ": @oldform" end
  CONTROL, DEFINED = fn, line
end
-- the reference's channel ("A0"), and the probes' names and the outputs that the run has not written, names apart by commas
function __control_ref() return REF end
function __control_probes() return _concat(PNAMES, ",") end
function __control_unwritten()
  local never = {}
  for i = 1, #NAMES do if not WROTE["u" .. i] then never[#never + 1] = NAMES[i] end end
  return _concat(never, ",")
end
-- the registers at the start of a run, and now: one number for each output
function __control_start(...)
  for i = 1, #NAMES do local u = _select(i, ...); START["u" .. i], OUT["u" .. i] = u, u end
end

-- ts and fs, names and values: as prelude.lua's. inputs: how many channels; outputs and refs: lists of names (kit-multi-controller.js checks the three)
function __control_load(src, ts, fs, names, values, inputs, outputs, refs)
  SRC, TS, FS, NIN, NAMES = src, ts, fs, inputs, outputs
  for i = 1, #outputs do START["u" .. i] = 0.0 end
  SINGLE = #outputs == 1 and "u1" or nil
  for i = 1, #refs do COMMANDABLE[refs[i]] = true end
  core.set_knobs(names, values)
  return __control_new()
end
function __knobs() return core.knobs_text() end

-- One sample: control(ref), with the channels set for analogRead. Returns every register and the probes written in this sample, { u1 =, u2 =, p1 =, ... },
-- or the text of an error, as prelude.lua's __control.
local function result(ok, ...)
  if not ok then
    local done, text = _pcall(message, (...))   -- still armed: the __tostring of an error object is the student's code
    sethook()
    return done and lined(text, DEFINED) or "@timeout"
  end
  sethook()
  if returned(...) then return at("@returnvalue") end
  return OUT
end
function __control(ref, a, b, c, d, e, f, g, h)
  for i = 1, #PNAMES do OUT["p" .. i] = nil end
  S[1], S[2], S[3], S[4], S[5], S[6], S[7], S[8] = a, b, c, d, e, f, g, h
  arm()
  return result(_pcall(CONTROL, ref))
end
