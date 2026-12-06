// Loads a graph of ES modules inside a classic Web Worker with each file at its versioned URL (?v=<hash>).
// A page's import map does not reach a worker, and a module the worker imports by import() brings its own imports by their plain URLs, which
// the browser (GitHub Pages keeps each file 10 minutes) may serve from an older deploy, mixed with the new files. So the worker fetches the
// entry at its versioned URL (the page sends its import map, as it resolved it), reads the static imports in the source, loads each one the
// same way first, and gives the module a copy of its source whose imports are the blob URLs of those. One instance of each file, as in a page.
// A classic script, as lua-host.js: the worker loads it with importScripts and the tests with require.
//   GraphLoader.create({ map, base, fetchText, makeUrl, load }) -> { load(path), fetched }
//     map: { "/path.js": "/path.js?v=hash" }, as the page's import map; base: the origin the paths are on
//     fetchText(url), makeUrl(source) -> a URL that load can import, load(url) -> the module (the worker's: fetch, Blob, import())
//     load(path) -> the module namespace of the file at path ("/control-lab/sim.js"); fetched: the URLs it asked for, in order.
// The imports it follows are those written as  from "./x.js"  or  import "./x.js"  with a path that starts with ./, ../ or /; a bare name is left
// as it is, a file with import() or import.meta is refused (no file of the graph has one), comments are not read as imports, and a cycle is an error (the blob URL of a file in the middle of a cycle does not exist yet).
(function (root) {
  const SPECIFIER = /\b(from|import)(\s*)(["'])((?:\.{1,2}\/|\/)[^"'\n]+)\3/g;

  // The source with its comments (and, if strings is false, the insides of its strings) blanked, the same length, so what is searched in it is code:
  // a comment that says  from "./x.js"  is not an import. A template's ${} is read as part of the string; a regular expression is not told from a division.
  function mask(source, strings) {
    let out = "", i = 0;
    const blank = text => text.replace(/[^\n]/g, " ");
    while (i < source.length) {
      const c = source[i], two = source.substr(i, 2);
      let end;
      if (two === "//") { end = source.indexOf("\n", i); if (end < 0) end = source.length; out += blank(source.slice(i, end)); }
      else if (two === "/*") { end = source.indexOf("*/", i + 2); end = end < 0 ? source.length : end + 2; out += blank(source.slice(i, end)); }
      else if (c === '"' || c === "'" || c === "`") {
        end = i + 1;
        while (end < source.length && source[end] !== c) end += source[end] === "\\" ? 2 : 1;
        end = Math.min(end + 1, source.length);
        out += strings ? source.slice(i, end) : c + blank(source.slice(i + 1, end - 1)) + c;
      } else { end = i + 1; out += c; }
      i = end;
    }
    return out;
  }

  function create({ map = {}, base, fetchText, makeUrl, load }) {
    const urls = new Map(), modules = new Map(), fetched = [];
    async function urlOf(path, stack) {
      if (stack.includes(path)) throw new Error("module cycle: " + [...stack, path].join(" > "));   // before the cache: a file waiting for itself
      if (urls.has(path)) return urls.get(path);
      const job = (async () => {
        const url = new URL(map[path] || path, base).href;
        fetched.push(url);
        let source;
        try { source = await fetchText(url); } catch (error) { throw new Error(`${url}: ${error && error.message || error}`); }
        // a dynamic import() or import.meta would go out of the loader's reach (its URL is the blob's, not the file's): refused, not left to fail later
        if (/\bimport\s*\(|\bimport\s*\.\s*meta\b/.test(mask(source, false))) throw new Error(`${path}: import() and import.meta are not supported by the worker's loader`);
        const code = mask(source, true), found = [...code.matchAll(SPECIFIER)];
        const deps = new Map();
        for (const m of found) {
          const dep = new URL(m[4], new URL(path, base)).pathname;
          if (!deps.has(dep)) deps.set(dep, await urlOf(dep, [...stack, path]));
        }
        let rewritten = "", at = 0;   // the replacements are made at the positions found in the code, never in a comment
        for (const m of found) {
          rewritten += source.slice(at, m.index) + `${m[1]}${m[2]}${m[3]}${deps.get(new URL(m[4], new URL(path, base)).pathname)}${m[3]}`;
          at = m.index + m[0].length;
        }
        return makeUrl(rewritten + source.slice(at));
      })();
      urls.set(path, job);
      return job;
    }
    return {
      fetched,
      async load(path) {
        if (!modules.has(path)) modules.set(path, urlOf(path, []).then(load));
        return modules.get(path);
      },
    };
  }

  const api = { create };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GraphLoader = api;
})(typeof self !== "undefined" ? self : globalThis);
