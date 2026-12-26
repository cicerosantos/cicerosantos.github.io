-- The Lua engine's core, shared by the labs: runs first in a fresh Lua state (assets/lua/lua-host.js), then the lab's own prelude.
--  * the isolation. The student's file runs in a globals table of its own (env) whose metatable is protected,
--    over a fresh copy of the libraries it may use, so it reaches neither the host's functions nor the real
--    tables: what it writes stays in that instance. The host's functions live in locals of this file;
--  * the helpers the student may call (f32, to_q15, from_q15, sat16, asr, knob): one name for each.
-- The lab's prelude takes what it needs from the global __core (and clears it): the constants and the entry function are its own.
local _load, _pcall, _type, _tostring, _error = load, pcall, type, tostring, error
local _setmetatable, _getmetatable, _next, _ipairs = setmetatable, getmetatable, next, ipairs
local _unpack, _pack = string.unpack, string.pack
local _floor, _mtype, _tointeger = math.floor, math.type, math.tointeger
local _randomseed, _gsub, _gmatch, _format, _tonumber = math.randomseed, string.gsub, string.gmatch, string.format, tonumber
local _concat = table.concat
local _getinfo, _sethook, _getlocal = debug.getinfo, debug.sethook, debug.getlocal
local _rawget, _byte, _sub, _select = rawget, string.byte, string.sub, select

-- ---- what the student may use ----
local REAL = {}
for _, name in _ipairs({ "assert", "error", "ipairs", "next", "pairs", "pcall", "select", "tonumber", "tostring", "type",
                         "xpcall", "rawequal", "rawlen", "rawget", "rawset", "_VERSION" }) do REAL[name] = _G[name] end
local LIBS = { math = math, string = string, table = table }
local function copy(t) local c = {}; for k, v in _next, t do c[k] = v end; return c end
-- the strings' methods ("x"):rep(3) come from a table of the instance; the strings' metatable is closed to the student
local STRINGS = _getmetatable("")
STRINGS.__metatable = false

-- ---- the helpers of the course's firmware ----
-- a number is checked at the helper, so the error points at the student's line, not at this file
local function number(x, name, position)
  if _type(x) ~= "number" then
    _error("bad argument #" .. position .. " to '" .. name .. "' (number expected, got " .. _type(x) .. ")", 3)
  end
end
-- A 32-bit float, as the microcontroller's FPU keeps it: written in Lua because a call into the host costs six times more.
local function f32(x) number(x, "f32", 1); return (_unpack("<f", _pack("<f", x))) end
-- Q15: 16-bit integers with 15 fractional bits, -1 to 1 - 2^-15. to_q15 rounds to the nearest and saturates.
local function to_q15(x)
  number(x, "to_q15", 1)
  local n = _floor(x * 32768 + 0.5)
  if n > 32767 then return 32767 elseif n < -32768 then return -32768 end
  return n
end
local function from_q15(n) number(n, "from_q15", 1); return n / 32768 end
local function sat16(n)
  number(n, "sat16", 1)
  if n > 32767 then return 32767 elseif n < -32768 then return -32768 end
  return n
end
-- Arithmetic shift to the right: keeps the sign. Lua's >> is logical, so (-5) >> 1 is a huge positive number;
-- the floor division by 2^bits is the arithmetic shift (it rounds toward minus infinity).
local function asr(n, bits)
  number(n, "asr", 1); number(bits, "asr", 2)
  if _mtype(n) ~= "integer" then n = _floor(n) end
  if _mtype(bits) ~= "integer" then
    bits = _tointeger(bits)
    if not bits then _error("number has no integer representation", 2) end
  end
  if bits >= 63 then return n < 0 and -1 or 0 end
  if bits < 0 then return n * (1 << -bits) end
  return n // (1 << bits)
end
-- There is no console: print does nothing, instead of filling the browser's.
local function print() end
-- A metatable with a __gc is refused: the collector runs a finalizer with the hooks off, so a loop in it cannot be stopped by the
-- host's count hook, and it would run when the state is closed, in the loading of the next file. Lua marks an object for finalization
-- only when the metatable is set, so this closes every way to a finalizer.
local function student_setmetatable(...)
  local t, mt = ...
  -- (the standard messages, except that the function is always called 'setmetatable': Lua names it as the student called it, 'sm' in
  -- local sm = setmetatable)
  if _type(t) ~= "table" then
    _error("bad argument #1 to 'setmetatable' (table expected, got " .. (_select("#", ...) < 1 and "no value" or _type(t)) .. ")", 2)
  end
  -- (the standard message: a missing argument is "no value", a nil is allowed)
  if mt ~= nil and _type(mt) ~= "table" or _select("#", ...) < 2 then
    _error("bad argument #2 to 'setmetatable' (nil or table expected, got " .. (_select("#", ...) < 2 and "no value" or _type(mt)) .. ")", 2)
  end
  if _type(mt) == "table" and _rawget(mt, "__gc") ~= nil then _error("@nogc", 2) end
  -- (an error of setmetatable itself is raised again from here, so it points at the student's line)
  local ok, result = _pcall(_setmetatable, t, mt)
  if not ok then _error(result, 2) end
  return result
end

-- ---- errors and knobs ----
-- the text of an error value, whatever it is (an error object may have a __tostring that fails), at most MAX_MESSAGE bytes: it goes
-- to the page, and error(("x"):rep(2^25)) is the student's to write.
local MAX_MESSAGE = 500
local function clip(text)
  if #text <= MAX_MESSAGE then return text end
  local n = MAX_MESSAGE
  while n > 0 and _byte(text, n + 1) >= 128 and _byte(text, n + 1) <= 191 do n = n - 1 end   -- not in the middle of a character
  return _sub(text, 1, n) .. "..."
end
local function message(e)
  local ok, text = _pcall(_tostring, e)
  if not ok or _type(text) ~= "string" then return "@error" end
  -- an error raised in a prelude (a helper called as the student's last call, which leaves no frame of the student's
  -- to point at) has no line to show: the position of the prelude is dropped
  return clip((_gsub(text, '^%[string "%-%- [^"]*"%]:%d+: ', "")))
end

-- ---- the knobs: knob(name, value, min, max [, unit [, scale]]) ----
-- Declared at the top of the file; each call returns the knob's current value, which the host sends by name before the
-- measurement (KNOBS), or the initial value the first time. The declarations go back to the host as text (knobs_text).
-- The values arrive as data: nothing of the host is called per sample. An error is "@knob:<what>[:<detail>]", which the
-- page puts in words.
local KNOBS, DECLARED = {}, nil
local MAX_KNOBS, MAX_NAME, MAX_UNIT = 8, 24, 8
local function fail(what, detail) _error("@knob:" .. what .. (detail and (":" .. detail) or ""), 3) end
local BIG = 9007199254740992   -- 2^53: what a double keeps exactly, and what the page's numbers can say
local function finite(x) return _type(x) == "number" and x == x and x ~= 1 / 0 and x ~= -1 / 0 end
local function characters(text) return #_gsub(text, "[\128-\191]", "") end   -- bytes that do not continue a character
-- Whether a text is valid UTF-8 without control characters (C0, DEL, C1): a knob's name and unit are shown on the page.
local _byte = string.byte
local function clean_text(text)
  local i, n = 1, #text
  while i <= n do
    local c = _byte(text, i)
    if c < 32 or c == 127 then return false end
    if c < 128 then i = i + 1
    else
      local length, low = 0, 128
      if c >= 194 and c <= 223 then length = 1
      elseif c >= 224 and c <= 239 then length = 2; if c == 224 then low = 160 end
      elseif c >= 240 and c <= 244 then length = 3; if c == 240 then low = 144 end
      else return false end
      if i + length > n then return false end
      for k = 1, length do
        local d = _byte(text, i + k)
        if d < 128 or d > 191 then return false end
        if k == 1 and (d < low or (c == 237 and d > 159) or (c == 244 and d > 143)) then return false end
      end
      if c == 194 and _byte(text, i + 1) < 160 then return false end   -- C1 controls
      i = i + length + 1
    end
  end
  return true
end
local function knobs_new()
  local declared, names, open = {}, {}, true
  local function knob(name, value, min, max, unit, scale)
    if not open then _error("@knob:infn", 2) end
    if _type(name) ~= "string" or name == "" then fail("name") end
    if #name > 4 * MAX_NAME then fail("namelen", name) end   -- (a character has at most 4 bytes; clean_text is a loop in Lua)
    if not clean_text(name) then fail("namebad") end
    if characters(name) > MAX_NAME then fail("namelen", name) end
    if names[name] then fail("dup", name) end
    if #declared >= MAX_KNOBS then fail("many") end
    for _, v in _ipairs({ value, min, max }) do
      if not finite(v) then fail("number", name) end
      if v > BIG or v < -BIG then fail("big", name) end
    end
    if unit == nil then unit = "" end
    if _type(unit) ~= "string" or #unit > 4 * MAX_UNIT or characters(unit) > MAX_UNIT or not clean_text(unit) then fail("unit", name) end
    if scale == nil then scale = "lin" end
    if scale ~= "lin" and scale ~= "log" then fail("scale", name) end
    if not (min < max) then fail("order", name) end
    if scale == "log" and not (min > 0) then fail("logmin", name) end
    if value < min or value > max then fail("range", name) end
    -- integers: the value, the minimum and the maximum are integers and the scale is linear
    local integer = scale == "lin" and _mtype(value) == "integer" and _mtype(min) == "integer" and _mtype(max) == "integer"
    local current = KNOBS[name]
    if current == nil then current = value end
    if current < min then current = min elseif current > max then current = max end
    if integer then current = _tointeger(_floor(current + 0.5)) or value
    else current = current + 0.0 end   -- a knob that is not an integer gives a float, whatever its value looks like
    names[name] = true
    declared[#declared + 1] = { name, value, min, max, unit, scale, integer and 1 or 0, current }
    return current
  end
  return knob, declared, function() open = false end
end
-- The declarations as text: fields apart by \31, knobs by \30 (control characters are not allowed in a name or a unit).
local function knobs_text()
  local rows = {}
  for i, d in _ipairs(DECLARED or {}) do
    rows[i] = _concat({ d[1], _format("%.17g", d[2]), _format("%.17g", d[3]), _format("%.17g", d[4]), d[5], d[6], d[7], _format("%.17g", d[8]) }, "\31")
  end
  return _concat(rows, "\30")
end

-- The knobs' current values, as two texts, names and numbers, each apart by \31 (a name has no control characters).
local function set_knobs(names, values)
  KNOBS = {}
  if _type(names) == "string" and _type(values) == "string" then
    local v = _gmatch(values, "[^\31]+")
    for name in _gmatch(names, "[^\31]+") do local text = v(); KNOBS[name] = text and _tonumber(text) or nil end
  end
end

-- ---- running the student's file ----
-- A fresh instance: the file is run again in a new globals table over new copies of the libraries, so its state
-- starts from zero. consts: the numbers the file finds defined (fs, Ts); drop: names of REAL that this lab does not give
-- (a list). Returns the file's globals table, or nil and the error message.
local function instance(src, consts, drop)
  local base = {}
  for name, value in _next, REAL do base[name] = value end
  for _, name in _ipairs(drop or {}) do base[name] = nil end
  for name, library in _next, LIBS do base[name] = copy(library) end
  base.string.dump = nil
  base.getmetatable = function(x) if _type(x) == "table" then return _getmetatable(x) end end
  base.setmetatable = student_setmetatable
  base.f32, base.to_q15, base.from_q15, base.sat16, base.asr, base.print = f32, to_q15, from_q15, sat16, asr, print
  local knob, declared, close = knobs_new()
  base.knob = knob
  STRINGS.__index = base.string
  _randomseed(0)   -- the same random numbers in every run
  local env = copy(consts)
  _setmetatable(env, { __index = base, __metatable = false })
  env._G = env
  local chunk, err = _load(src, "=code", "t", env)
  if not chunk then return nil, clip(err) end
  local ok, e = _pcall(chunk)
  close()   -- from here on a call of knob is an error
  DECLARED = declared
  if not ok then return nil, message(e) end
  return env
end

-- the line where a function is defined, for the errors of what it returns, which have no line of their own; nil for a function that
-- is not the file's (a C function, or a helper of this file: control = math.log)
local function line_defined(fn)
  local info = _getinfo(fn, "S")
  if info.source == "=code" then return info.linedefined end
end
-- The names of a function's parameters, in order, and whether it takes a vararg (debug.getlocal with a function gives the parameters' names without running it)
local function parameters(fn)
  local info = _getinfo(fn, "u")
  local names = {}
  for i = 1, info.nparams do names[i] = _getlocal(fn, i) end
  return names, info.isvararg
end
-- Whether the student's code is running: any frame of the stack, from the one a count hook interrupted up, is the student's. Called from the
-- hook itself: level 1 is this function, 2 the hook, 3 the code that was running. Looking only at level 3 lets a loop that spends its
-- instructions in the helpers (print, f32, a gsub calling print) hide from the hook: the count fires always out of the student's frame.
local function student_running()
  local level = 3
  while true do
    local info = _getinfo(level, "S")
    if not info then return false end
    if info.source == "=code" then return true end
    level = level + 1
  end
end
-- (debug.sethook is also given to the lab's prelude, which uses it to bound the running code)

__core = { instance = instance, line_defined = line_defined, parameters = parameters, student_running = student_running, sethook = _sethook, message = message,
           set_knobs = set_knobs, knobs_text = knobs_text, finite = finite }

-- What the student must not reach, even by accident, in the real globals: the loaders, the collector, warn, the debug library.
load, dofile, loadfile, collectgarbage, require, warn, debug = nil, nil, nil, nil, nil, nil, nil
