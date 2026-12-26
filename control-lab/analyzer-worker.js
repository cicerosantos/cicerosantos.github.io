// The analyzer's measurement, in a classic Web Worker so the page never freezes (analyzer-core.js, loaded at its versioned URL by graph-loader.js,
// as the control lab's worker does it: the page sends its import map). The page stops a run by killing the worker.
// Messages in: { op: "prepare", map } loads the files; { op: "run", map, caseId, spec, settings } measures (caseId, when given, wins over spec) settings.points one after the other.
// Messages out: { ready: true }; { point: { ...measurePoint's, index }, index, count } after each point; { done: true }; { error } for anything else. Each answer to
// a "run" carries the run's job as the page sent it, so the page drops the answers of a run that is no longer its own.
importScripts(new URL(self.location).searchParams.get("loader") || "/control-lab/graph-loader.js");

let core = null;
const load = m => (core ??= GraphLoader.create({ map: m.map, base: self.location.origin, fetchText: async url => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.text();
}, makeUrl: source => URL.createObjectURL(new Blob([source], { type: "text/javascript" })), load: url => import(url) }).load("/control-lab/analyzer-core.js"));

self.onmessage = async ({ data: m }) => {
  try {
    const A = await load(m);
    if (m.op === "prepare") { self.postMessage({ ready: true }); return; }
    // the per-case flow (caseId given) measures the case's own plant, whatever spec came with it; the legacy flow (spec only) the spec given
    const spec = m.caseId != null ? A.caseSpec(m.caseId) : m.spec ?? A.caseSpec(0);
    const count = m.settings.points.length;
    for (let i = 0; i < count; i++) self.postMessage({ job: m.job, point: { ...A.measurePoint(spec, m.settings.points[i], m.settings), index: i }, index: i, count });
    self.postMessage({ job: m.job, done: true });
  } catch (e) { self.postMessage({ job: m.job, error: String(e && e.message || e) }); }
};
