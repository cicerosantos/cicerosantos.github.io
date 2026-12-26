// The notes' pages, built by tools/build_notes.py from the Obsidian vaults in notes/: the math of
// text drawn at runtime (the build renders the pages' own), code by highlight.js, previews of linked
// notes on hover, search (busca.js), and the interactive figures, each a module in widgets/ loaded when
// its figure comes near the screen.
import { buscarPorNota, indexar, leitorDeTrechos, termosDaConsulta, termosExatos, trecho, MAX_QUERY_CHARS } from "./busca.js";
const LANG = document.documentElement.lang.startsWith("pt") ? "pt" : "en";
const escapeHtml = text => String(text).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// titles and summaries keep the notes' *italics* (the English terms of the Portuguese notes), as the build does
const withItalics = html => html.replace(/(?<![*\w\\])\*(?![\s*])([^*\n]+?)(?<![\s*\\])\*(?![*\w])/g, "<em>$1</em>");

function whenLoaded(test) {
  return new Promise(resolve => {
    if (test()) return resolve();
    const tick = setInterval(() => { if (test()) { clearInterval(tick); resolve(); } }, 30);
    window.addEventListener("load", () => { clearInterval(tick); resolve(); }, { once: true });
  });
}

// ---- equations and code ----
// A touch screen can hide the scrollbar altogether. Add a keyboard stop
// only while the formula or the table actually extends beyond the column.
function watchEquations(article) {
  const targets = new Map();
  function add(node) {
    const table = node.matches("table");
    const name = LANG === "pt" ? (table ? "Tabela" : "Equação") : (table ? "Table" : "Equation");
    const hint = document.createElement("small");
    hint.hidden = true;
    hint.id = "note-scroll-" + targets.size;
    hint.className = "scroll-hint";
    hint.textContent = LANG === "pt" ? "↔ Deslize ou use as setas para ver o restante." : "↔ Swipe or use the arrow keys to see more.";
    (node.closest(".eq") || node).after(hint);
    targets.set(node, { hint, name });
  }
  for (const node of article.querySelectorAll(".eq > .math, .math.display, table")) {
    if (!node.closest(".widget") && !node.hasAttribute("tabindex")) add(node);
  }
  // Math in the text breaks between KaTeX's pieces (.base), but not inside one: only a formula with a piece
  // wider than its line becomes a scroll box (notes.css), its hint made then. Tables scroll on their own.
  const inline = [...article.querySelectorAll(".math:not(.display)")].filter(node => !node.closest(".eq, table, .widget"));
  if (!targets.size && !inline.length) return () => {};
  function update(node, wide = node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1) {
    const target = targets.get(node);
    const { hint, name } = target;
    if (wide === !hint.hidden) return;
    hint.hidden = !wide;
    if (wide) {
      node.tabIndex = 0;
      node.setAttribute("data-scrollable", "");
      node.setAttribute("aria-describedby", hint.id);
      if (!node.matches("table")) {
        node.setAttribute("role", "group");
        node.setAttribute("aria-label", name);
        // Orca in Chrome announces a blank on focus if the group starts with math alone.
        target.label ??= element("span", "sr-only", name);
        node.prepend(target.label);
      }
    } else {
      for (const attr of ["tabindex", "aria-describedby", "data-scrollable"]) node.removeAttribute(attr);
      if (!node.matches("table")) {
        target.label.remove();
        node.removeAttribute("role");
        node.removeAttribute("aria-label");
      }
    }
  }
  const scan = () => targets.forEach((_, node) => update(node));
  scan();
  document.fonts?.ready.then(scan);
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(changes => changes.forEach(change => update(change.target)));
    for (const node of targets.keys()) observer.observe(node);
  } else window.addEventListener("resize", scan);
  // after scan and observe, which only know the blocks; an inline span has no width of its own to observe
  function fit() {
    for (const node of inline) {
      let line = node.parentElement;
      while (getComputedStyle(line).display === "inline") line = line.parentElement;
      const style = getComputedStyle(line);
      const room = line.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const wide = room > 0 && [...node.querySelectorAll(".base")].some(base => base.getBoundingClientRect().width > room + 1);
      if (wide && !targets.has(node)) add(node);
      if (targets.has(node)) update(node, wide);
    }
  }
  fit();
  document.fonts?.ready.then(fit);
  document.fonts?.addEventListener("loadingdone", fit);  // an answer opened later may load another face
  article.addEventListener("toggle", fit, true);
  let frame = 0;
  window.addEventListener("resize", () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); });
  return () => { scan(); fit(); };
}

// Only the note's own formulas, as rendered by the build. Insert in reverse
// so that several formulas sharing one link or heading keep their order.
function offerLatex(article, bar, refit) {
  const sources = [...article.querySelectorAll('.katex annotation[encoding="application/x-tex"]')]
    .filter(node => !node.closest(".widget")).reverse();
  if (!sources.length) return;
  const label = element("label", "note-tex-toggle");
  const input = element("input");
  input.type = "checkbox";
  input.autocomplete = "off";
  label.append(input, LANG === "pt" ? "Mostrar fórmulas também em LaTeX" : "Also show formulas as LaTeX");
  bar.append(label);

  const copies = new Map();
  function render() {
    for (const source of sources) {
      if (!input.checked || source.closest("details:not([open])")) {
        copies.get(source)?.remove();
        copies.delete(source);
        continue;
      }
      if (copies.has(source)) continue;
      const anchor = source.closest("h1,h2,h3,h4,h5,h6,summary,.callout-title") ||
                     source.closest("a,.eq") || source.closest(".math") || source.closest(".katex");
      const hint = anchor.nextElementSibling;
      const copy = element("span", "note-tex", " LaTeX ");
      copy.append(element("code", "note-tex-source", source.textContent));
      (hint?.matches(".scroll-hint") ? hint : anchor).after(copy);
      copies.set(source, copy);
    }
    refit();
  }
  // Remove copies before the next paint when an answer closes. The toggle
  // event can arrive later, leaving the hidden text in find-in-page.
  const observer = new MutationObserver(render);
  input.addEventListener("change", () => {
    observer.disconnect();
    if (input.checked) for (const details of article.querySelectorAll("details:not(.widget *)")) {
      observer.observe(details, { attributeFilter: ["open"] });
    }
    render();
  });
}

// The build renders the pages' math; KaTeX's script is loaded only when something drawn here holds
// \(…\): a figure's labels, a link's preview, search results.
const KATEX = "/assets/vendor/katex-0.16.11/";
let katexReady = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement("script"), { src, onload: resolve, onerror: () => reject(new Error(`could not load ${src}`)) });
    document.head.append(script);
  });
}
export function typeset(root = document.body) {
  if (!/\\[([]/.test(root.textContent)) return Promise.resolve();
  katexReady ??= loadScript(KATEX + "katex.min.js").then(() => loadScript(KATEX + "contrib/auto-render.min.js"));
  return katexReady.then(() => window.renderMathInElement(root, {
    delimiters: [{ left: "\\[", right: "\\]", display: true }, { left: "\\(", right: "\\)", display: false }],
    throwOnError: false, output: "htmlAndMathml",
    // units in \text{µs}: µ is outside KaTeX's fonts but renders well; other warnings stay
    strict: code => (code === "unknownSymbol" || code === "unicodeTextInMathMode") ? "ignore" : "warn",
  })).catch(error => { katexReady = null; console.error(error); });
}
whenLoaded(() => window.hljs).then(() => {
  if (!window.hljs) return;
  for (const block of document.querySelectorAll("pre code")) {
    if (!/language-/.test(block.className)) block.classList.add("language-plaintext");
    window.hljs.highlightElement(block);
  }
});

// ---- previews of linked notes ----
// A link's data-title and data-summary hold text (the build escapes them into the attributes), so
// they are escaped again here. The preview stays open while the pointer is on it, and Escape closes it.
const tip = document.createElement("div");
tip.className = "note-tip"; tip.id = "note-tip"; tip.setAttribute("role", "tooltip"); tip.hidden = true;
document.addEventListener("DOMContentLoaded", () => document.body.append(tip));
let tipFor = null, hideTimer = 0;
function showTip(link) {
  clearTimeout(hideTimer);
  const text = link.dataset.summary;
  if (!text || matchMedia("(hover: none)").matches) return;
  if (tipFor && tipFor !== link) tipFor.removeAttribute("aria-describedby");
  tipFor = link;
  const name = link.dataset.title ? withItalics(escapeHtml(link.dataset.title)) : link.innerHTML;
  tip.innerHTML = `<b>${name}</b><span>${withItalics(escapeHtml(text))}</span>`;
  tip.hidden = false;
  link.setAttribute("aria-describedby", tip.id);
  placeTip(link);
  typeset(tip).then(() => { if (tipFor === link) placeTip(link); });  // the math changes its height
}
function placeTip(link) {
  const r = link.getBoundingClientRect(), w = Math.min(360, innerWidth - 24);
  tip.style.width = w + "px";
  tip.style.left = Math.max(12, Math.min(r.left, innerWidth - w - 12)) + "px";
  const below = r.bottom + 8 + tip.offsetHeight < innerHeight;
  tip.style.top = (below ? r.bottom + 8 : r.top - tip.offsetHeight - 8) + scrollY + "px";
}
function hideTip() {
  clearTimeout(hideTimer);
  if (tipFor) tipFor.removeAttribute("aria-describedby");
  tip.hidden = true; tipFor = null;
}
document.addEventListener("mouseover", e => {
  if (tip.contains(e.target)) { clearTimeout(hideTimer); return; }
  const link = e.target.closest?.("a[data-summary]");
  if (link && link !== tipFor) showTip(link);
  else if (link) clearTimeout(hideTimer);
  else if (tipFor) { clearTimeout(hideTimer); hideTimer = setTimeout(hideTip, 250); }  // time to reach the preview
});
document.addEventListener("focusin", e => { const link = e.target.closest?.("a[data-summary]"); if (link) showTip(link); });
document.addEventListener("focusout", hideTip);
document.addEventListener("keydown", e => { if (e.key === "Escape" && tipFor) hideTip(); });

// ---- search ----
// The index (search.json) is read once; a failed read is forgotten, so the next query tries again.
// The analysis and BM25 are in busca.js. A result is a note: its best section, with an excerpt, and the other
// sections that match. Results are built with text nodes, never with the query as HTML. A long section's text is
// read only for the excerpt shown: until it arrives, or if it fails, the result shows the note's summary.
const SEARCH_LABELS = LANG === "pt"
  ? { first: "Antes, veja:", trail: "Trilha:", also: "Também em:", intro: "Introdução", none: "Nenhum resultado.", count: n => `${n} ${n === 1 ? "resultado" : "resultados"}`,
      error: "Não foi possível carregar a busca. Tente de novo.",
      partial: "(índice antigo: em trechos longos, a palavra exata só foi conferida no título, na seção, no resumo e na trilha; busque de novo)",
      loading: "Resumo da nota; carregando o trecho…", summaryOnly: "Resumo da nota; o trecho não carregou. Busque de novo para tentar." }
  : { first: "First, see:", trail: "Trail:", also: "Also in:", intro: "Introduction", none: "No results.", count: n => `${n} ${n === 1 ? "result" : "results"}`,
      error: "Search could not be loaded. Try again.",
      partial: "(older index: in long passages, the exact word was only checked in the title, section, summary and trail; search again)",
      loading: "Note summary; loading the excerpt…", summaryOnly: "Note summary; the excerpt did not load. Search again to retry." };
const passageText = leitorDeTrechos(LANG);
let searchIndex = null;
function loadSearch() {
  searchIndex ??= fetch(`/${LANG}/search.json`, { cache: "no-cache" })
    .then(r => { if (!r.ok) throw new Error(`search.json: HTTP ${r.status}`); return r.json(); })
    .then(passages => indexar(passages, LANG))
    .catch(error => { searchIndex = null; throw error; });
  return searchIndex;
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function safeHref(url) { return typeof url === "string" && url.startsWith("/") ? url : null; }
function renderHit({ nota, secoes }, termos, exatos, current) {
  const item = element("li", "result");
  const [{ passagem: p }, ...others] = secoes;
  const opening = q => q.anchor === q.slug;  // the note's first passage, before any section
  const note = element("a", "result-note", nota.title);
  if (safeHref(nota.url)) note.href = nota.url.split("#")[0];
  item.append(note);
  if (!opening(p)) {
    const heading = element("a", "result-heading", p.heading);
    if (safeHref(p.url)) heading.href = p.url;
    item.append(heading);
  }
  // LaTeX as written; KaTeX renders it after the list is built. A long section starts with p.text, the summary.
  const excerpt = element("p", "result-text", trecho(p.text, termos, LANG, undefined, exatos));
  if (excerpt.textContent || p.part !== undefined) item.append(excerpt);
  if (p.part !== undefined) {
    const state = element("span", "result-meta", SEARCH_LABELS.loading);
    item.append(state);
    passageText(p).then(text => {
      if (!current()) return;
      excerpt.textContent = trecho(text, termos, LANG, undefined, exatos);
      state.remove();
      return typeset(excerpt);
    }).catch(error => {
      console.error(error);
      if (error.stale) searchIndex = null;  // the site changed under this page: the next query reads it again
      if (current()) state.textContent = SEARCH_LABELS.summaryOnly;
    });
  }
  const meta = [];
  const sections = others.map(({ passagem: q }) => [opening(q) ? SEARCH_LABELS.intro : q.heading, q.url]);
  for (const [label, links] of [[SEARCH_LABELS.also, sections], [SEARCH_LABELS.first, nota.prereqs ?? []], [SEARCH_LABELS.trail, nota.trails ?? []]]) {
    if (!links.length) continue;
    const span = element("span", "result-meta", `${label} `);
    links.forEach(([name, url], i) => {
      if (i) span.append(", ");
      const a = element("a", null, name);
      if (safeHref(url)) a.href = url;
      span.append(a);
    });
    meta.push(span);
  }
  item.append(...meta);
  return item;
}
function search(box) {
  const input = box.querySelector("input"), list = box.querySelector(".results");
  const status = element("p", "search-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  list.before(status);
  let timer = 0, turn = 0;
  const clear = () => { clearTimeout(timer); turn++; list.replaceChildren(); status.textContent = ""; };
  const run = async () => {
    const mine = ++turn;
    const query = input.value.slice(0, MAX_QUERY_CHARS);
    let index;
    try { index = await loadSearch(); } catch (error) {
      console.error(error);
      if (mine === turn) { list.replaceChildren(); status.textContent = SEARCH_LABELS.error; }
      return;
    }
    if (mine !== turn) return;  // a newer query has been typed meanwhile
    const hits = buscarPorNota(index, query, 10);
    const termos = termosDaConsulta(query, LANG), exatos = termosExatos(query, LANG);
    list.replaceChildren(...hits.map(hit => renderHit(hit, termos, exatos, () => mine === turn)));
    status.textContent = hits.length ? SEARCH_LABELS.count(hits.length) : SEARCH_LABELS.none;
    if (exatos && index.semFormas) {
      status.textContent += ` ${SEARCH_LABELS.partial}`;
      searchIndex = null;  // the next query reads it again
    }
    typeset(list);  // the excerpts' math; the status above does not wait for it
  };
  function keepQuery() {
    const url = new URL(location.href);
    url.searchParams.set("q", input.value);
    history.replaceState(history.state, "", url);
  }
  input.addEventListener("input", () => {
    if (input.value.length > MAX_QUERY_CHARS) input.value = input.value.slice(0, MAX_QUERY_CHARS);  // a paste, before any processing
    keepQuery();
    turn++;  // whatever is still being read for the previous query is dropped
    if (!input.value.trim()) return clear();
    clearTimeout(timer);
    timer = setTimeout(run, 250);
  });
  input.addEventListener("keydown", e => {
    if (e.key === "Escape" && (input.value || list.childNodes.length)) { e.preventDefault(); input.value = ""; keepQuery(); clear(); }
  });
  const query = new URLSearchParams(location.search).get("q");
  if (query !== null) {
    input.value = query.slice(0, MAX_QUERY_CHARS);
    requestAnimationFrame(() => {
      input.focus({ preventScroll: true });
      box.scrollIntoView({ block: "start" });
    });
    if (input.value.trim()) run();
  }
}
document.addEventListener("DOMContentLoaded", () => document.querySelectorAll(".note-search").forEach(search));

// ---- interactive figures ----
// A figure <figure class="widget" data-widget="bode" data-converter="buck" …> is drawn by
// widgets/bode.js, whose default export is mount(body, options, { lang, typeset }).
const observer = "IntersectionObserver" in window ? new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting) { observer.unobserve(e.target); mount(e.target); }
}, { rootMargin: "400px" }) : null;
async function mount(figure) {
  const body = figure.querySelector(".widget-body");
  try {
    const module = await import(`/assets/notes/widgets/${figure.dataset.widget}.js`);
    body.innerHTML = "";
    await module.default(body, { ...figure.dataset }, { lang: LANG, typeset });
  } catch (error) {
    console.error(error);
    body.innerHTML = `<p class="widget-error">${LANG === "pt" ? "Não foi possível carregar esta figura." : "This figure could not be loaded."}</p>`;
  }
}
document.addEventListener("DOMContentLoaded", () => {
  for (const figure of document.querySelectorAll("figure.widget")) observer ? observer.observe(figure) : mount(figure);
});


// ---- progress in the trails ----
// The last step read, per language, in localStorage "pcl-progress": the course's home page (site.js) offers it
// as "Continue where you left off". Only the step of the trail in force counts: the ?trail= or the stored trail
// site.js confirmed this page has a bar for (<html data-trail>, set in its own earlier DOMContentLoaded handler).
document.addEventListener("DOMContentLoaded", () => {
  if (new URLSearchParams(location.search).get("from") === "buck-load-step") return;
  const trail = document.documentElement.dataset.trail;
  const bar = trail && [...document.querySelectorAll(".trail-bar[data-step]")].find(b => b.dataset.trail === trail);
  if (!bar) return;
  // the page's <title> is "<note's title as text> · <section>"
  const title = document.title.slice(0, document.title.lastIndexOf(" · ")).trim();
  if (!title) return;
  try {
    const progress = JSON.parse(localStorage.getItem("pcl-progress") || "{}");
    progress[LANG] = { url: `${location.pathname.replace(/index\.html$/, "")}?trail=${trail}`, title,
                       trailTitle: bar.dataset.trailTitle, step: bar.dataset.step, time: Date.now() };
    localStorage.setItem("pcl-progress", JSON.stringify(progress));
  } catch (error) { /* storage blocked, or a value that is not JSON */ }
});

// Build the local outline from the rendered headings so that existing fragment links still work.
document.addEventListener("DOMContentLoaded", () => {
  const article = document.querySelector("article.note-body");
  if (!article) return;
  const refit = watchEquations(article);
  const headings = article.querySelectorAll("h2[id]");
  const bar = document.querySelector(".note-tools") || element("div", "note-tools");
  if (headings.length) {
    const details = element("details");
    const links = element("ol");
    for (const heading of headings) {
      const copy = heading.cloneNode(true);
      copy.querySelectorAll(".katex-html, annotation").forEach(node => node.remove());
      const item = element("li"), link = element("a", null, copy.textContent);
      link.href = "#" + heading.id;
      item.append(link);
      links.append(item);
    }
    details.append(element("summary", null, LANG === "pt" ? "Nesta página" : "On this page"), links);
    bar.append(details);
  }
  const buck = ["closed-loop-response", "2p2z-compensator", "eq-2p2z-difference", "eq-buck-duty", "buck-ccm-steady-state"].includes(article.closest("main").dataset.slug);
  const lab = element("a", null, LANG === "pt" ? (buck ? "Ver o buck na bancada →" : "Laboratórios →")
                                               : (buck ? "Open buck on the bench →" : "Labs →"));
  lab.href = buck ? `/power-labs/scope.html?c=buck&s=2p2z-load&lang=${LANG}` : `/labs/?lang=${LANG}`;
  bar.append(lab);
  offerLatex(article, bar, refit);
  article.before(bar);
});
