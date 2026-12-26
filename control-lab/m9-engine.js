// M9, the virtual lab's worker operations, also runnable in Node. Every reply is plain data.
// Send { op, state, ... } with the latest state of m9-session.js. Keep the page's state unchanged
// until the reply and discard replies to superseded requests. The worker keeps no session.
//
// run    { request: { role, test?, code?, knobs? }, csv? } → { ok, state, at } for one authorized run.
//        Save state before the next request. The ready record starts at newState({mode:"file"}):
//        choose a ladder, predict its steps, run it, fit and save the twin, predict and run reserved.
// example { request: { role } } → { ok, csv } after that prediction (file mode only). Download the
//        text and pass it back as run's csv. It must match the generated record, header and samples.
// refit  { which: "tau" | "K" | "vPos" } → { ok, fit } for both main runs, after the test of S2.
//        Save separately with session.refit(state, "s2", { parameter: which, value: fit.twin[which] }).
// forecast { gainId: "s2" | "s2-end" | "s3-end", code, gains?: { Kp, Ki } } → { ok, twin, profile,
//        peaks: { drive, brake }, supply, source }. No kit, no state change. source: "declared",
//        "measured" in that session or "nominal" (12 V before either). Omit gains to use the saved pair.
// forecast { gainId: "s1" } → { ok, model: "nominal", peaks, supply, source: "declared" | "example" }.
//        Only the peaks of the estimated motor on the chosen ladder, after the student's predictions.
// forecast { gainId: "t", code } → the same speed profile and peaks as t-peak, with the baseline's
//        final twin and gains and the supply declared for T. Only before the baseline, when authorized.
// resume { session: 2 | 3 | 4 } → { ok, state }. Supply the missing twin. Only S3 and T get missing
//        gains as well. If a new fit invalidates those supplied gains, resume that session again.
// part   { part: id } → { ok, part } from computePart. For fit pass part.motor and part.run to setTwin.
//        For part and parts, saved: true selects the ladder of the saved fit for both check and calculation.
// parts  { ids } → { ok, parts } in that order. Each part has rows or its own why/detail. In "c" use
//        the rows "first" (vector, sample, Lua and C) and "covered" beside "largest". Save with saveC first.
// trace  { at, which } → { ok, record, twin, profile }. record goes to formatLog. which null: no twin.
//        "s1" for the fitted ladder or reserved, "s1"/"s2" for speed, "s1"/"s3" for position, "final" for T.
// low    { request: { role, code?, knobs? } } → { ok, state, twin, profile }. Preview only the twin.
//        Roles open and unchanged use the baseline. For correction give its Lua and knobs.
//        Persist the new state (sawLow) before showing the preview. No kit run is consumed.
// export {} → { ok, file } from build. Call markDelivered only after saving that file.
// verify { text } (no state) → { ok, verdict } from verify. The page's session stays untouched.
// Refusals: { ok:false, why, needs, detail }, with lua for a student's Lua error, fatal for an unexpected
// failure. LuaHost reserves "error" for student errors, so a file refusal is returned without that key.
import * as session from "./m9-session.js";
import * as delivery from "./m9-delivery.js";
import * as sim from "./m9-sim.js";
import { predict, REFIT, refitOne } from "./m9-fit.js";
import { formatLog, parseLog } from "./m9-log.js";
import { DEFAULT_MOTOR } from "./m9-plant.js";
import { SPEED_RUN } from "./m9-criteria.js";
import { knobsForHost, wholeBeyond } from "./kit-delivery.js";

const no = (why, detail = null, needs = []) => ({ ok: false, why, needs, detail });
const locked = lock => no(lock.why, null, lock.needs);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fileReply = (key, result) => {
  if (result.ok) return { ok: true, [key]: result };
  const { error, ...refusal } = result;
  return { needs: [], ...refusal };
};

// Compare what was requested with what the Lua host actually installed, including clamping and
// rounding. A correction can declare its own gains. A declared gain cannot silently use a default.
function controllerFor(makeController, knobs) {
  return async (src, settings) => {
    if (typeof makeController !== "function") throw no("no-lua");
    const made = await makeController(src, settings);
    const entries = (made.knobs || "").split("\u001e").filter(Boolean).map(row => row.split("\u001f"));
    const declared = new Map(entries.map(fields => [fields[0], Number(fields[7])]));
    const off = wholeBeyond(made.knobs) ?? Object.keys(knobs).find(k => declared.get(k) !== knobs[k])
      ?? ["Kp", "Ki", "Kpos"].find(k => declared.has(k) && !Object.hasOwn(knobs, k));
    if (off !== undefined) throw no("knobs", off, [off]);
    return made;
  };
}

async function runOne(s, { op, request, csv }, makeController) {
  if (!object(request)) return no("role");
  if ((op === "example" || csv !== undefined) && s.mode !== "file") return no("mode");
  const asked = session.ask(s, request);
  if (!asked.ok) return asked;
  const { run } = asked, job = session.kitJob(s, run);
  const result = run.code === null ? sim.runKit(job) : await sim.runKitLua({
    ...job, makeController: controllerFor(makeController, run.knobs), src: run.code, knobs: knobsForHost(run.knobs),
  });
  const series = sim.logOf(result);
  if (op === "example") return { ok: true, csv: formatLog(session.recordFor(run, series)) };
  if (csv !== undefined) {
    const read = parseLog(csv);
    if (!read.ok) return { ...no("record", read.detail, [read.why]), line: read.line };
    if (read.log.origin !== "simulated") return no("origin", read.log.origin);
    if (formatLog(read.log) !== formatLog(session.recordFor(run, series))) return no("record", "example");
  }
  const saved = session.addRun(s, run, series);
  return saved.ok ? { ...saved, at: saved.state.runs.at(-1).at } : saved;
}

async function parts(s, ids, options, one) {
  if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) return no("field");
  const available = new Map(delivery.partsOf(s, options).map(p => [p.id, p])), records = new Set();
  for (const id of ids) {
    const lock = id === "fit" || id === "c" ? session.lockOf(s, id) : null;
    if (lock) return locked(lock);
    if (!available.has(id)) return no("locked", id, [id]);
    const part = available.get(id);
    for (const i of part.runs ?? []) records.add(i);
    // Both the unchanged PI and the correction are compared with the same baseline.
    if (part.kind === "transfer") records.add(s.runs.findIndex(r => r.role === "base"));
  }
  // Validate all dependencies before returning any result. computePart reuses these records.
  for (const i of records) await recordOf(s, i, options);
  const results = [];
  for (const id of ids) results.push(await delivery.computePart(s, id, options));
  return one ? { ok: true, part: results[0] } : { ok: true, parts: results };
}

// Return only the columns of the log. logOf itself has views into a larger packed buffer.
function columns(result) {
  const { n, Ts, ...series } = sim.logOf(result);
  return { n, Ts, ...Object.fromEntries(Object.entries(series).map(([name, values]) => [name, values.slice()])) };
}
async function recordOf(s, i, options) {
  const record = await delivery.kitRecord(s, i, options), expected = s.runs[i].mark;
  if (record.origin !== (s.mode === "bench" ? "bench" : "simulated")) throw no("origin");
  const mark = session.markOf(record);
  if (mark.n !== expected.n || mark.end !== expected.end || mark.crc !== expected.crc) throw no("record", "mark");
  return record;
}

function resume(s, target) {
  if (s.mode !== "simulated") return no("mode");
  if (![2, 3, 4].includes(target)) return no("field");
  if (target > 2 && s.scope === "minimal") return no("scope");
  const twin = s.twins.s1 ? null : delivery.suppliedTwin(s.caseId);
  const gains = target === 2 || s.gains.s2 ? null : delivery.suppliedGains(twin ?? session.motorOf(s), sim.readSupply(s.caseId));
  return session.resume(s, target, { twin, gains });
}

// A local prototype could keep the supplied pair after replacing the S1
// model. Never reinterpret already recorded closed-loop experiments. This
// is separate from delivery verification, which must report differences.
export function obsoleteGains(s) {
  const pair = s.gains.s2, model = session.latest(s.twins.s1);
  if (s.mode !== "simulated" || pair?.by !== "given" || model?.by !== "fit" || pair.at >= model.at) return false;
  const current = delivery.suppliedGains(model, sim.readSupply(s.caseId));
  return pair.Kp !== current.Kp || pair.Ki !== current.Ki;
}

// Only called with the student's consent. A supplied pair is renewed for
// the same session, without adopting a new twin or changing a saved run.
export function renewGains(s) {
  if (!obsoleteGains(s)) return { ok: true, state: s };
  const target = Math.max(2, ...Object.keys(s.resumed).map(Number));
  return session.resume(s, target, { gains: delivery.suppliedGains(session.motorOf(s), sim.readSupply(s.caseId)) });
}

async function forecast(s, { gainId, code, gains }, makeController) {
  if (gainId === "s1") {
    const asked = session.ask(s, { role: "ladder" });
    if (!asked.ok) return asked;
    if (!s.answers["s1-peak"]) return no("answer", null, ["s1-peak"]);
    const { supply } = asked.run, source = s.mode === "file" ? "example" : "declared";
    const result = sim.runWith({
      profile: session.profileOf(asked.run), motor: { ...DEFAULT_MOTOR, supply }, settings: { measured: supply },
    });
    return { ok: true, model: "nominal", peaks: sim.currentPeaks(result), supply, source };
  }
  if (s.mode !== "simulated") return no("mode");
  if (gainId === "t") {
    const knobs = session.gainsOf(s, "base");
    const asked = session.ask(s, { role: "base", code, knobs });
    if (!asked.ok) return asked;
    if (gains !== undefined && (gains?.Kp !== knobs.Kp || gains?.Ki !== knobs.Ki)) return no("gains", null, ["base"]);
    return speedForecast(session.motorOf(s, "final"), code, knobs, asked.run.supply, "declared", makeController);
  }
  if (!session.GAINS.includes(gainId)) return no("field");
  const id = gainId.slice(0, 2), which = gainId === "s2" ? "s1" : id;
  const lock = session.lockOf(s, gainId === "s2" ? "s2-1" : id === "s2" ? "s2-5" : "s3-4");
  if (lock) return locked(lock);
  if (which !== "s1" && session.valueOf(s, `${id}-decision`) !== "refit") return no("asked", null, [`${id}-decision`]);
  const motor = session.motorOf(s, which);
  if (!motor) return no("twin", null, [which]);
  const saved = s.gains[gainId];
  if (gains !== undefined) {
    const proposed = session.setGains(s, gainId, gains);
    if (!proposed.ok) return proposed;
  } else if (!saved || (which !== "s1" && saved.at < session.latest(s.twins[which]).at)) {
    return no(which === "s1" ? "gains" : "new-gains", null, [gainId]);
  }
  if (typeof code !== "string" || !code.trim() || code.length > session.MAX_CODE) return no("value");
  const { Kp, Ki } = gains ?? saved;
  const declared = session.latest(s.supplies[id])?.value, measured = s.measured[id];
  if (measured !== undefined && measured !== sim.readSupply(s.caseId)) return no("supply", null, [id]);
  const source = declared !== undefined ? "declared" : measured !== undefined ? "measured" : "nominal";
  const supply = declared ?? measured ?? DEFAULT_MOTOR.supply;
  return speedForecast(motor, code, { Kp, Ki }, supply, source, makeController);
}

async function speedForecast(motor, code, knobs, supply, source, makeController) {
  const profile = SPEED_RUN.profile;
  const result = await sim.runLua({
    motor: { ...motor, supply }, profile, settings: { measured: supply },
    src: code, knobs: knobsForHost(knobs), makeController: controllerFor(makeController, knobs),
  });
  return { ok: true, twin: columns(result), peaks: sim.currentPeaks(result), profile, supply, source };
}

async function refit(s, which, options) {
  if (s.mode !== "simulated") return no("mode");
  const lock = session.lockOf(s, "s2-5");
  if (lock) return locked(lock);
  if (s.runs.some(r => r.role === "base")) return no("used");
  if (typeof which !== "string" || !Object.hasOwn(REFIT, which)) return no("value");
  const logs = [], main = [];
  for (const [i, r] of s.runs.entries()) if (r.role === "main") {
    main.push(r);
    logs.push(await recordOf(s, i, options));
  }
  if (logs.length !== 2) return no("run", null, ["main"]);
  // The main pair has the same Lua and knobs, but each run has its own declared supply.
  const first = main[0], profile = session.profileOf(first);
  const makeController = controllerFor(options.makeController, first.knobs);
  const fit = await refitOne({
    twin: session.motorOf(s), which, logs, measured: main.map(r => r.supply),
    run: async motor => sim.logOf(await sim.runLua({
      motor, profile, settings: { measured: motor.supply }, makeController,
      src: s.codes[first.code], knobs: knobsForHost(first.knobs),
    })),
  });
  return fit.ok ? { ok: true, fit } : { needs: [], ...fit };
}

async function trace(s, at, which, options) {
  const i = s.runs.findIndex(r => r.at === at);
  if (i < 0) return no("run", null, [String(at)]);
  const r = s.runs[i], ladder = r.role === "ladder";
  if (which !== null) {
    if (ladder) {
      const lock = session.lockOf(s, "fit");
      if (lock) return locked(lock);
      if (!s.answers["s1-expected"]) return no("answer", null, ["s1-expected"]);
      if (which !== "s1" || session.latest(s.twins.s1)?.run !== at) return no("twin", null, ["s1"]);
    } else {
      const has = delivery.partsOf(s).some(p => p.runs?.includes(i) && (p.kind === "reserved" ? which === "s1" : p.motor === which));
      if (!has) return no("twin", which);
    }
  }
  const record = await recordOf(s, i, options), profile = session.profileOf(r);
  let twin = null;
  if (which !== null && ladder) {
    const { n, Ts, t_us, ref, u, flags } = record;
    twin = { n, Ts, t_us, ref, u, flags, count: predict(session.motorOf(s), record, { measured: r.supply }) };
  } else if (which !== null) twin = columns(await delivery.twinResult(s, i, which, options));
  return { ok: true, record, twin, profile };
}

async function low(s, request, makeController) {
  if (s.mode !== "simulated") return no("mode");
  const lock = session.lockOf(s, "low");
  if (lock) return locked(lock);
  const role = request?.role, base = s.runs.find(r => r.role === "base");
  if (!["open", "unchanged", "correction"].includes(role)) return no("role");
  const test = role === "open" ? "open" : base.test;
  const profile = session.profileOf({ test, role, u: role === "open" ? session.openDuty(s) : null });
  const opts = { profile, motor: { ...session.motorOf(s, "final"), supply: session.lowSupply(s) }, settings: { measured: base.scale } };
  const code = role === "correction" ? request.code : s.codes[base.code], knobs = role === "correction" ? request.knobs : base.knobs;
  if (typeof code !== "string" || !code.trim() || code.length > session.MAX_CODE || !object(knobs)
    || Object.values(knobs).some(v => !Number.isFinite(v))) return no("value");
  const seen = session.sawLow(s, { role, code, knobs });
  if (!seen.ok) return seen;
  const result = role === "open" ? sim.runWith(opts) : await sim.runLua({
    ...opts, src: code, makeController: controllerFor(makeController, knobs), knobs: knobsForHost(knobs),
  });
  return { ...seen, twin: columns(result), profile };
}

export async function execute(m, makeController) {
  try {
    if (m?.op === "verify") {
      if (typeof m.text !== "string") return no("json");
      return fileReply("verdict", await delivery.verify(m.text, { makeController }));
    }
    const read = session.readState(m?.state);
    if (!read.ok) return no("session", read.detail, [read.at]);
    const s = read.state, options = { makeController, cache: new Map(), saved: m.saved === true };
    if (["resume", "run", "forecast", "low", "refit"].includes(m.op) && obsoleteGains(s)) return no("new-gains", null, ["s2"]);
    switch (m.op) {
      case "example":
      case "run": return await runOne(s, m, makeController);
      case "resume": return resume(s, m.session);
      case "forecast": return await forecast(s, m, makeController);
      case "refit": return await refit(s, m.which, options);
      case "part": return await parts(s, [m.part], options, true);
      case "parts": return await parts(s, m.ids, options, false);
      case "trace": return await trace(s, m.at, m.which ?? null, options);
      case "low": return await low(s, m.request, makeController);
      case "export": return fileReply("file", await delivery.build(s, { makeController }));
      default: return no("op");
    }
  } catch (e) {
    if (e?.ok === false && typeof e.why === "string") return e;
    if (typeof e?.lua === "string") return { ...no("lua", e.lua), lua: e.lua };
    if (e?.why === "mode") return no("mode", e.message);
    if (e instanceof Error && /^m9-sim: the controller gave /.test(e.message)) return no("lua", e.message);
    if (typeof e?.why === "string") return no(e.why, e.detail);
    const fatal = String(e?.message ?? e);
    return { ...no("fatal", fatal), fatal };
  }
}
