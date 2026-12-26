// The notes' search: the text analysis and BM25 over the passages of search.json, built by tools/build_notes.py.
// No DOM here, so tests/busca runs this same file through node. The analysis mirrors tools/busca.py step by
// step (the same regexes, lists and order); tests/busca/test_busca.py checks that both give the same tokens, and
// tests/busca/test_exato.py the same words for the exact-word filter.

export const MAX_QUERY_CHARS = 120;
export const MAX_QUERY_TOKENS = 8;
const K1 = 1.2, B = 0.75;
// a field counts as many times as its weight: the title and the heading weigh twice the text
const WEIGHTS = { title: 2, heading: 2, summary: 1, trails: 1, text: 1 };
// a passage whose heading holds the query's terms scores up to 1 + HEADING_BONUS times more: the sections of a
// note share its title and summary, and without this the note's opening tends to win over the section asked for
const HEADING_BONUS = 0.5;
// a note's result shows its best section and up to two more, those scoring at least half of the best
const MAX_SECTIONS = 3, SECTION_FLOOR = 0.5;

const STOPWORDS = {
  pt: new Set(`a o as os um uma uns umas de do da dos das em no na nos nas por para pelo pela pelos pelas
    com sem sob sobre entre ate ao aos e ou mas que se nao sim como mais menos muito muita muitos ja ha foi
    ser sao esta este esse essa esses essas isto isso aquele aquela pode podem deve devem cada seu sua seus
    suas ele ela eles elas quando onde qual quais`.split(/\s+/)),
  en: new Set(`a an the of to in on at by for from with and or nor but is are was were be been being it its this
    that these those as if so not no do does did can will would should we you they he she i which who when
    where what how than then there here into each also more most`.split(/\s+/)),
};
// groups of words that mean the same for the search: each token is expanded to the whole group
const SYNONYMS = [["retentor", "segurador", "zoh", "hold"]];
const GREEK = { omega: "ω", beta: "β", alpha: "α", alfa: "α", gamma: "γ", delta: "δ", zeta: "ζ",
  theta: "θ", lambda: "λ", tau: "τ", sigma: "σ", phi: "φ" };
// every Greek command for the exact-word filter (the ordinary search keeps GREEK); the text is lowercase here, so
// \Pi is \pi too
const EXACT_GREEK = { ...GREEK, epsilon: "ε", varepsilon: "ε", eta: "η", vartheta: "θ", iota: "ι", kappa: "κ",
  mu: "µ", nu: "ν", xi: "ξ", omicron: "ο", pi: "π", varpi: "π", rho: "ρ", varrho: "ρ",
  varsigma: "ς", upsilon: "υ", varphi: "φ", chi: "χ", psi: "ψ" };

const TOKEN = /[a-z0-9µα-ω]+(?:\.[0-9]+)*/g;
const LATEX_TEXT = /\\(?:text|textrm|textit|mathrm|mathit|mathbf|operatorname)\{([^{}]*)\}/g;
const LATEX_GREEK = /\\(omega|beta|alpha|gamma|delta|zeta|theta|lambda|tau|sigma|phi)(?![a-z])/g;
const EXACT_LATEX_GREEK = new RegExp(`\\\\(${Object.keys(EXACT_GREEK).join("|")})(?![a-z])`, "g");
const DELIMITERS = /\\[()[\]]|\$|\\[,;:!\s]/g;
const LATEX_COMMAND = /\\[a-z]+|\\./g;
const DECIMAL_COMMA = /(?<=[0-9]),(?=[0-9])/g;
const ALIASES = [
  [/(?<![a-z0-9])ganho de laco(?:s)?(?![a-z0-9])/g, "ganho de malha"],
  [/(?<![a-z0-9])laco(?:s)?(?![a-z0-9])/g, "malha"],
  [/(?<![a-z0-9])t_\{?l\}?(?![a-z0-9])/g, "t"],
  [/(?<![a-z0-9_])tl(?![a-z0-9])/g, "t"],
  [/(?<![a-z])ohms?(?![a-z])/g, "ω"],
  ...Object.entries(GREEK).map(([name, symbol]) => [new RegExp(`(?<![a-z])${name}(?![a-z])`, "g"), symbol]),
];

// lowercase, accents out, the LaTeX commands with a text read; the other commands are still there
function lido(texto, latexGreek = LATEX_GREEK, greek = GREEK) {
  let s = String(texto).replace(/μ/g, "µ").toLowerCase();
  s = s.normalize("NFD").replace(/[̀-ͯ]/g, "");
  s = s.replace(LATEX_TEXT, " $1 ");
  s = s.replace(latexGreek, (_, name) => ` ${greek[name]} `);
  return s.replace(DELIMITERS, " ");
}

// lowercase, accents out, LaTeX as its text: the text before the aliases
function plano(texto, latexGreek, greek) {
  return lido(texto, latexGreek, greek).replace(LATEX_COMMAND, " ").replace(DECIMAL_COMMA, ".");
}

// the same text analysis as tools/busca.py: lowercase, accents out, LaTeX as its text, aliases, tokens
export function normalizar(texto) {
  let s = plano(texto);
  for (const [pattern, replacement] of ALIASES) s = s.replace(pattern, replacement);
  return s;
}

function stemPt(w) {
  if (w.length < 4 || !/^[a-z]+$/.test(w)) return w;
  if (w.endsWith("oes") && w.length > 5) w = w.slice(0, -3) + "ao";
  else if (w.endsWith("ais") && w.length > 4) w = w.slice(0, -3) + "al";
  else if (w.endsWith("es") && w.length > 5 && "rzlnd".includes(w[w.length - 3])) w = w.slice(0, -2);
  else if (w.endsWith("s") && !/(ss|us|is)$/.test(w) && w.length > 4) w = w.slice(0, -1);
  for (const suffix of ["mente", "ando", "endo", "indo", "ado", "ido", "ar", "er", "ir"]) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 4) { w = w.slice(0, -suffix.length); break; }
  }
  if ("aeo".includes(w[w.length - 1]) && w.length >= 5) w = w.slice(0, -1);
  return w;
}

function stemEn(w) {
  if (w.length < 4 || !/^[a-z]+$/.test(w)) return w;
  if (w.endsWith("ies") && w.length > 4) return w.slice(0, -3) + "y";
  if (w.endsWith("ing") && w.length - 3 >= 4) return w.slice(0, -3);
  if (w.endsWith("ed") && w.length - 2 >= 4) return w.slice(0, -2);
  if (w.endsWith("s") && !/(ss|us|is)$/.test(w) && w.length > 4) return w.slice(0, -1);
  return w;
}

const STEM = { pt: stemPt, en: stemEn };
const SYN = {};
for (const lang of Object.keys(STEM)) {
  const map = new Map();
  for (const group of SYNONYMS) {
    const stems = group.map(w => STEM[lang](w));
    for (const s of stems) map.set(s, stems.filter(x => x !== s));
  }
  SYN[lang] = map;
}

// the tokens of a text, in order, repeats kept (lang is "pt" or "en")
export function analisar(texto, lang) {
  const stop = STOPWORDS[lang], stem = STEM[lang], syn = SYN[lang];
  const out = [];
  for (const raw of normalizar(texto).match(TOKEN) ?? []) {
    if (stop.has(raw)) continue;
    const token = stem(raw);
    out.push(token);
    for (const x of syn.get(token) ?? []) out.push(x);
  }
  return out;
}

// a query's tokens: cut to 120 characters, analysed, unique, at most 8
export function termosDaConsulta(consulta, lang) {
  const seen = [];
  for (const token of analisar(String(consulta).slice(0, MAX_QUERY_CHARS), lang)) {
    if (!seen.includes(token)) seen.push(token);
    if (seen.length === MAX_QUERY_TOKENS) break;
  }
  return seen;
}

// the distinct words of a text as the exact-word filter compares them: no alias, stem or synonym, no stopword
export function palavras(texto, lang) {
  const s = plano(texto, EXACT_LATEX_GREEK, EXACT_GREEK).replace(/μ/g, "µ");  // Μ became μ when lowercased
  return new Set((s.match(TOKEN) ?? []).filter(word => !STOPWORDS[lang].has(word)));
}

// One word alone between a pair of double quotes, "…" or “…”, asks for that whole word: its words, all of which a
// passage must hold (buck-boost and V_out are two each), with the query's limits (120 characters, the first 8
// distinct words), or null for any other query. A command the filter cannot read (\nabla_0) gives no words, so
// no passage: what is left of it (the 0) is not what was asked.
const QUOTED = /^\s*(?:"([^\s"“”]+)"|“([^\s"“”]+)”)\s*$/;
export function termosExatos(consulta, lang) {
  const found = QUOTED.exec(String(consulta).slice(0, MAX_QUERY_CHARS));
  if (!found) return null;
  const term = found[1] ?? found[2];
  if (/\\[a-z]/.test(lido(term, EXACT_LATEX_GREEK, EXACT_GREEK))) return [];
  return [...palavras(term, lang)].slice(0, MAX_QUERY_TOKENS);
}

// a passage's excerpt for a result: about `limite` characters from the first word that matches a query term, or,
// with `exatos`, from the first that holds the word asked for.
// Words are cut at spaces, but a \(…\) or \[…\] is one unit (its spaces stay), so KaTeX never gets half of a
// formula. The excerpt is the passage's own text (LaTeX as written), a slice of it, with "…" where it is cut.
export function trecho(texto, termos, lang, limite = 240, exatos = null) {
  const unidades = [];
  const s = String(texto ?? "");
  for (let i = 0; i < s.length;) {
    if (/\s/.test(s[i])) { i++; continue; }
    const start = i;
    while (i < s.length && !/\s/.test(s[i])) {
      const close = s.startsWith("\\(", i) ? "\\)" : s.startsWith("\\[", i) ? "\\]" : null;
      if (close) { const at = s.indexOf(close, i + 2); i = at < 0 ? s.length : at + 2; }
      else i++;
    }
    unidades.push([start, i]);
  }
  if (!unidades.length) return "";
  const wanted = new Set(termos);
  let first;
  if (exatos) {  // the unit with every word, or with one of them
    const found = unidades.map(([a, b]) => palavras(s.slice(a, b), lang));
    first = found.findIndex(words => exatos.every(word => words.has(word)));
    if (first < 0) first = found.findIndex(words => exatos.some(word => words.has(word)));
  } else first = unidades.findIndex(([a, b]) => analisar(s.slice(a, b), lang).some(t => wanted.has(t)));
  if (first < 0) first = 0;
  let from = Math.max(0, first - 2);
  while (exatos && from < first && unidades[first][1] - unidades[from][0] > limite) from++;  // the word stays in
  let to = from + 1;
  while (to < unidades.length && unidades[to][1] - unidades[from][0] <= limite) to++;
  const [a, b] = [unidades[from][0], unidades[to - 1][1]];
  return (from > 0 ? "… " : "") + s.slice(a, b) + (to < unidades.length ? " …" : "");
}

// A long passage's text is not in search.json (tools/build_notes.py, search_payload): "text" holds the note's
// summary, "tf" the text's token counts ("buck duty:3"), "forms" the text's words written against those tokens
// (search_forms) and "part" [version, position] where the text is, in search/<slug>.json.
const PART_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/, PART_VERSION = /^[0-9a-f]{16}$/;

// reads the text of a passage, for its excerpt: texto(passagem) -> Promise. A part is read once and kept; a failed
// read is forgotten, so the next query tries again. A part of another build than the index fails with
// error.stale, and the caller should read search.json again. The URL comes only from a checked slug.
export function leitorDeTrechos(lang, ler = url => fetch(url, { cache: "no-cache" })) {
  const cache = new Map();
  return async function texto(passagem) {
    if (passagem.part === undefined) return passagem.text;
    const [version, i] = Array.isArray(passagem.part) ? passagem.part : [];
    const slug = passagem.slug;
    if ((lang !== "pt" && lang !== "en") || typeof slug !== "string" || !PART_SLUG.test(slug)
        || typeof version !== "string" || !PART_VERSION.test(version) || !Number.isInteger(i) || i < 0) {
      throw new Error("search: invalid reference to a passage's text");
    }
    const key = `${slug} ${version}`;
    if (!cache.has(key)) {
      const url = `/${lang}/search/${slug}.json`;
      const read = (async () => {
        const response = await ler(url);
        if (!response.ok) {
          // A shorter note in a new build can lose its part altogether.
          const stale = response.status === 404 || response.status === 410;
          throw Object.assign(new Error(`${url}: HTTP ${response.status}`), { stale });
        }
        const part = await response.json();
        if (part?.version !== version) throw Object.assign(new Error(`${url}: another build`), { stale: true });
        if (!Array.isArray(part.texts)) throw new Error(`${url}: not a search part`);
        return part.texts;
      })();
      cache.set(key, read);
      read.catch(() => cache.delete(key));
    }
    const request = cache.get(key);
    const found = (await request)[i];
    if (typeof found !== "string") {
      if (cache.get(key) === request) cache.delete(key);
      throw new Error(`search: ${slug} has no text ${i}`);
    }
    return found;
  };
}

// the words of a passage, all its fields, for the exact-word filter. A long passage's text is read from "tf" and
// "forms"; an index without "forms" says nothing about it, and only the other fields count.
export function palavrasDoTrecho(p, lang) {
  const split = typeof p.tf === "string";
  const out = new Set();
  const fields = [p.title, p.heading, p.summary, ...(p.trails ?? []).map(([name]) => name), split ? "" : p.text];
  for (const texto of fields) for (const word of palavras(texto ?? "", lang)) out.add(word);
  if (split && typeof p.forms === "string") {
    const stems = p.tf ? p.tf.split(" ").map(entry => entry.split(":")[0]) : [];
    const forms = p.forms.split(",");
    for (let i = 0; i < Math.max(stems.length, forms.length); i++) {
      const stem = stems[i], field = forms[i] ?? "";
      if (stem === undefined) { if (field) out.add(field); }  // a word no token accounts for
      else if (!field) out.add(stem);
      else if (field !== "-") for (const form of field.split(".")) {
        const [, cut, ending] = /^(\d*)(.*)$/.exec(form);
        out.add(stem.slice(0, stem.length - Number(cut)) + ending);
      }
    }
  }
  return out;
}

// the index: each passage's weighted token counts, and the postings (token -> [passage, count])
export function indexar(passagens, lang) {
  const docs = [], postings = new Map();
  let total = 0;
  passagens.forEach((p, i) => {
    const tf = new Map();
    const add = (texto, peso) => { for (const t of analisar(texto ?? "", lang)) tf.set(t, (tf.get(t) ?? 0) + peso); };
    add(p.title, WEIGHTS.title);
    add(p.heading, WEIGHTS.heading);
    add(p.summary, WEIGHTS.summary);
    for (const [name] of p.trails ?? []) add(name, WEIGHTS.trails);
    if (typeof p.tf === "string") {  // the counts of the text, which "text" no longer holds
      for (const entry of p.tf.split(" ")) {
        const [t, count = 1] = entry.split(":");
        if (t) tf.set(t, (tf.get(t) ?? 0) + Number(count) * WEIGHTS.text);
      }
    } else add(p.text, WEIGHTS.text);
    let len = 0;
    for (const f of tf.values()) len += f;
    // the heading's tokens (for a note's opening passage, the heading is the title), for HEADING_BONUS
    docs.push({ p, len, head: new Set(analisar(p.heading ?? p.title ?? "", lang)) });
    total += len;
    for (const [t, f] of tf) {
      if (!postings.has(t)) postings.set(t, []);
      postings.get(t).push([i, f]);
    }
  });
  const semFormas = passagens.some(p => typeof p.tf === "string" && typeof p.forms !== "string");  // an older index
  return { lang, docs, postings, n: docs.length, avg: total / (docs.length || 1), semFormas };
}

// BM25 (k1 = 1.2, b = 0.75) times the heading bonus: the best passages for a query, at most `limite`, ties in
// the index's order. The bonus is 1 + HEADING_BONUS × the share of the query in the heading, each term of the
// query that the index knows counted by its idf. A quoted word keeps only the passages that hold it, scored the same.
export function buscar(indice, consulta, limite = 10) {
  const scores = new Map(), inHeading = new Map();
  const exatos = termosExatos(consulta, indice.lang);
  // a quoted Μ would be lowercased to μ, which the index does not hold: score it as the µ the filter asks for
  const pontuada = exatos ? String(consulta).replace(/Μ/g, "µ") : consulta;
  let known = 0;
  for (const t of termosDaConsulta(pontuada, indice.lang)) {
    const list = indice.postings.get(t);
    if (!list) continue;
    const df = list.length;
    const idf = Math.log(1 + (indice.n - df + 0.5) / (df + 0.5));
    known += idf;
    for (const [i, f] of list) {
      const doc = indice.docs[i];
      const score = idf * f * (K1 + 1) / (f + K1 * (1 - B + B * doc.len / indice.avg));
      scores.set(i, (scores.get(i) ?? 0) + score);
      if (doc.head.has(t)) inHeading.set(i, (inHeading.get(i) ?? 0) + idf);
    }
  }
  for (const [i, score] of scores) scores.set(i, score * (1 + HEADING_BONUS * (inHeading.get(i) ?? 0) / known));
  let found = [...scores];
  if (exatos) {  // every passage is looked at: an alias (T_L) can leave a word without a posting
    found = indice.docs.flatMap((doc, i) => {
      doc.words ??= palavrasDoTrecho(doc.p, indice.lang);  // read once, at the first quoted word
      return exatos.length && exatos.every(word => doc.words.has(word)) ? [[i, scores.get(i) ?? 0]] : [];
    });
  }
  return found
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, limite)
    .map(([i, score]) => ({ passagem: indice.docs[i].p, score }));
}

// the same ranking, one result per note: the notes in the order of their best passage, at most `limite`, each
// with its best passages (MAX_SECTIONS, SECTION_FLOOR), the best one first
export function buscarPorNota(indice, consulta, limite = 10) {
  const notas = new Map();
  for (const hit of buscar(indice, consulta, Infinity)) {
    const slug = hit.passagem.slug;
    if (!notas.has(slug)) notas.set(slug, []);
    const secoes = notas.get(slug);
    if (secoes.length < MAX_SECTIONS && (!secoes.length || hit.score >= SECTION_FLOOR * secoes[0].score)) secoes.push(hit);
  }
  return [...notas.values()].slice(0, limite).map(secoes => ({ nota: secoes[0].passagem, secoes }));
}
