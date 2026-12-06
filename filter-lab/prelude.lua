-- The filter lab's prelude: runs in a fresh Lua state after the shared core (assets/lua/core.lua), before the student's code (lua-worker.js).
--  * the host's side of the measurements: each one builds a fresh instance of the student's file, so no
--    state is carried from one measurement to the next, and returns its samples as raw bytes in RESULT.
-- The isolation, the helpers and the knobs are the core's: the student's file runs in its own globals table, never in this one.
local _type, _error, _pcall, _ipairs = type, error, pcall, ipairs
local _rep, _concat, _pack, _tunpack = string.rep, table.concat, string.pack, table.unpack
local _sin, _cos, _pi = math.sin, math.cos, math.pi
local core = __core
__core = nil
local message = core.message

-- ---- running the student's file ----
local SRC, FS
local NOFUNCTION = "@nofunction"

-- A fresh instance of the file. Returns the sample function, or nil and the error message.
local function instance()
  local env, err = core.instance(SRC, { fs = FS })
  if not env then return nil, err end
  local fn = env.filter
  if _type(fn) ~= "function" then
    if _type(env.filtro) == "function" then return nil, NOFUNCTION .. ":filtro" end   -- the name of the first version, defined as a global
    return nil, NOFUNCTION
  end
  return fn
end

function __knobs() return core.knobs_text() end

-- Every error goes back to the host as "<sample>|<message>", sample 0 for the one found loading the file.
-- names and values: the knobs' current values, texts apart by \31 (a name has no control characters)
function __load(src, fs, names, values)
  SRC, FS = src, fs
  core.set_knobs(names, values)
  local fn, err = instance()
  if not fn then return "0|" .. err end
end

-- The samples of a list as doubles, little endian, 256 at a time (table.unpack has a limit).
local CH = 256
local FULL = "<" .. _rep("d", CH)
local function pack(t, n)
  local parts, i = {}, 1
  while i <= n do
    local m = n - i + 1
    if m > CH then m = CH end
    parts[#parts + 1] = _pack(m == CH and FULL or ("<" .. _rep("d", m)), _tunpack(t, i, i + m - 1))
    i = i + m
  end
  return _concat(parts)
end

-- one sample: the filter's output, which must be a number
local function sample(fn, x)
  local v = fn(x)
  if _type(v) ~= "number" then _error("@returned:" .. _type(v), 0) end
  return v
end

-- n output samples for the input x(i) = first (i = 1) and rest (i > 1): the impulse and the step. The input is
-- always a float, even for an amplitude of 1.
local function respond(n, first, rest)
  local fn, err = instance()
  if not fn then return "0|" .. err end
  local y, at = {}, 0
  local ok, e = _pcall(function()
    local x = first + 0.0
    rest = rest + 0.0
    for i = 1, n do
      at = i
      y[i] = sample(fn, x)
      x = rest
    end
  end)
  if not ok then return at .. "|" .. message(e) end
  RESULT = pack(y, n)
end
function __impulse(n, amp) return respond(n, amp, 0.0) end
function __step(n, amp) return respond(n, amp, amp) end

-- The response to a sine of c cycles in m samples and amplitude amp, as Re and Im of the gain: `settle` records of m
-- samples to settle, then two records to measure, A and B (the host compares them: equal means settled). c whole
-- cycles make every record of the sine equal to the first, and the sums below, over a whole number of cycles, leave
-- out the output's mean and every other frequency. RESULT is ReA, ImA, ReB, ImB.
function __tone(c, m, amp, settle)
  local fn, err = instance()
  if not fn then return "0|" .. err end
  amp = amp + 0.0
  local th, s, co = 2 * _pi * c / m, {}, {}
  for i = 1, m do s[i] = _sin(th * (i - 1)); co[i] = _cos(th * (i - 1)) end
  local at = 0
  local sums = {}
  local ok, e = _pcall(function()
    for _ = 1, settle do
      for i = 1, m do at = at + 1; sample(fn, amp * s[i]) end
    end
    for record = 0, 1 do
      local sr, si = 0.0, 0.0
      for i = 1, m do
        at = at + 1
        local v = sample(fn, amp * s[i])
        sr = sr + v * co[i]
        si = si + v * s[i]
      end
      local k = 2 / (m * amp)
      sums[2 * record + 1], sums[2 * record + 2] = k * si, k * sr
    end
  end)
  if not ok then return at .. "|" .. message(e) end
  RESULT = _pack("<dddd", sums[1], sums[2], sums[3], sums[4])
end
