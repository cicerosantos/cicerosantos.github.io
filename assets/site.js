// Shared navigation and theme. The benches with a dedicated toolbar keep their own controls.
(() => {
const here = location.pathname.replace(/index\.html$/, "");
const lesson = /\/converters\/buck-load-step\/$/.test(here);
const consultation = new URLSearchParams(location.search).get("from") === "buck-load-step";
// The labels are in the visitor's language: the page's own under /en/ and /pt/; on the lab's pages
// and the home page the one lang.js chose; elsewhere the one last chosen with lang.js's link, or else the browser's.
const PAGE_LANG = (location.pathname.match(/^\/(en|pt)\//) || [])[1] || null;
function preferredLang() {
  if (PAGE_LANG) return PAGE_LANG;
  const chosen = document.documentElement.dataset.lang || new URLSearchParams(location.search).get("lang");  // set by lang.js on the lab's pages and the home page
  if (chosen === "en" || chosen === "pt") return chosen;
  try { const stored = localStorage.getItem("pcl-lang"); if (stored === "en" || stored === "pt") return stored; }
  catch (error) { /* storage blocked */ }
  return /^pt/i.test(navigator.language || "") ? "pt" : "en";
}
const UI = preferredLang();
const say = text => typeof text === "object" ? text[UI] ?? text.en : text;
// The theme button shows the current mode: auto (half dark), light (a sun) or dark (a moon).
const THEME_ICONS = {
  auto: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  dark: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
};
const icon = inside => `<svg viewBox="0 0 24 24" aria-hidden="true">${inside}</svg>`;

// The theme is applied at once, before the page is drawn, so a dark page never flashes light.
const THEMES = UI === "pt" ? { auto: "Tema: automático", light: "Tema: claro", dark: "Tema: escuro" }
                            : { auto: "Theme: auto", light: "Theme: light", dark: "Theme: dark" };
let theme = "auto";
try { theme = localStorage.getItem("pcl-theme") || "auto"; } catch (error) { /* storage blocked */ }
function applyTheme() {
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  const button = document.getElementById("theme");
  if (button) {
    button.innerHTML = icon(THEME_ICONS[theme]);
    button.title = THEMES[theme];
  }
}
applyTheme();

document.addEventListener("DOMContentLoaded", () => {
  const aside = document.querySelector(".side");
  if (!aside) return;
  // "Skip to content", first in the tab order, to the page's <main>.
  const main = document.querySelector("main");
  if (main) {
    main.id ||= "content";
    if (!main.hasAttribute("tabindex")) main.tabIndex = -1;
    const skip = Object.assign(document.createElement("a"), { className: "skip-link", href: "#" + main.id,
      textContent: say({ en: "Skip to content", pt: "Pular para o conteúdo" }) });
    document.body.prepend(skip);
  }
  const section = here.match(/^\/(?:en|pt)\/([a-z-]+)\//)?.[1];
  // Equations are shared across collections. Only trusted slugs can form a return URL.
  const collections = new Map([
    ["control-basics", { en: "Classical control", pt: "Controle clássico" }],
    ["analog-electronics", { en: "Analog electronics", pt: "Eletrônica analógica" }],
    ["converters", { en: "Power converters", pt: "Conversores de potência" }],
    ["digital-control", { en: "Digital control of converters", pt: "Controle digital de conversores" }],
    ["digital-filters", { en: "Digital filters", pt: "Filtros digitais" }],
    ["lab-guides", { en: "Lab guides", pt: "Roteiros de laboratório" }],
  ]);
  if (collections.has(section) && !lesson && !consultation) {
    try { sessionStorage.setItem("pcl-section", section); } catch (error) { /* storage blocked */ }
  } else if (section === "equations") {
    let origin;
    try { origin = sessionStorage.getItem("pcl-section"); } catch (error) { /* storage blocked */ }
    const content = main?.querySelector(".note-body, .section-links");
    if (content && collections.has(origin)) {
      const bar = Object.assign(document.createElement("div"), { className: "note-tools" });
      bar.append(Object.assign(document.createElement("a"), {
        className: "collection-return", href: `/${UI}/${origin}/`, textContent: `← ${say(collections.get(origin))}`,
      }));
      content.before(bar);
    }
  }
  const inCourse = lesson || section === "lab-guides" || here === `/${UI}/` || !!main?.querySelector(".trail-start");
  const entries = [
    [`/?lang=${UI}`, { en: "Home", pt: "Início" }, here === "/"],
    [`/${UI}/`, { en: "Course", pt: "Curso" }, inCourse],
    [`/labs/?lang=${UI}`, { en: "Labs", pt: "Laboratórios" }, /^\/(labs|power-labs|control-lab|filter-lab)\//.test(here)],
    [`/reference/?lang=${UI}`, { en: "Notes and equations", pt: "Notas e equações" }, here === "/reference/" || (section && !inCourse)],
    [`/about/?lang=${UI}`, { en: "About", pt: "Sobre" }, here === "/about/"],
  ];
  const search = say({ en: "Search", pt: "Buscar" });
  aside.setAttribute("role", "banner");
  aside.innerHTML = `
    <div class="masthead">
      <a class="brand" href="/?lang=${UI}">Cicero A. dos Santos</a>
      <button class="menu top-button" aria-expanded="false" aria-controls="site-menu" aria-label="Menu">${icon('<path d="M3 6h18M3 12h18M3 18h18"/>')}</button>
      <nav id="site-menu" aria-label="${say({en:"Main navigation", pt:"Navegação principal"})}">${entries.map(([url, label, current]) =>
        `<a href="${url}"${current ? ' aria-current="page"' : ""}>${say(label)}</a>`).join("")}</nav>
    </div>
    ${consultation ? `<a class="resume" href="/${UI}/converters/buck-load-step/?resume=1">← ${say({en:"Back to lesson", pt:"Voltar à aula"})} · Buck</a>` : ""}`;
  const controls = topControls();
  aside.querySelector(".masthead").append(controls);
  const find = Object.assign(document.createElement("a"), {
    className: "top-button find", title: search, href: `/${UI}/?q=${consultation ? "&from=buck-load-step" : ""}`,
    innerHTML: icon('<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/>') + `<span>${search}</span>`,
  });
  find.setAttribute("aria-label", search);
  controls.prepend(find);
  const themeButton = Object.assign(document.createElement("button"), { id: "theme", type: "button", className: "top-button" });
  controls.append(themeButton);
  if (lesson && document.querySelector("#warning:not([hidden])")) {
    for (const link of aside.querySelectorAll("a")) link.target = "_blank";
  }
  const menu = aside.querySelector(".menu");
  const setMenu = open => {
    aside.classList.toggle("open", open);
    menu.setAttribute("aria-expanded", String(open));
  };
  menu.onclick = () => setMenu(!aside.classList.contains("open"));
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && aside.classList.contains("open")) { setMenu(false); menu.focus(); }
  });
  for (const type of ["click", "focusin"]) document.addEventListener(type, e => {
    if (!aside.contains(e.target)) setMenu(false);
  });
  // Keep the lesson available when following a reference into an equation, a widget or the scope.
  if (consultation && main) {
    const selector = 'a[href]:not([href^="#"])';
    const carry = root => {
      for (const link of root.matches(selector) ? [root] : root.querySelectorAll(selector)) {
        const url = new URL(link.href, location.href);
        if (url.origin !== location.origin || !/^\/((en|pt)\/|power-labs\/scope\.html)/.test(url.pathname)
            || url.pathname.endsWith("/buck-load-step/")) continue;
        url.searchParams.set("from", "buck-load-step");
        link.href = url.href;
      }
    };
    carry(main);
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) carry(node);
      }
    }).observe(main, {childList:true, subtree:true});
  }
  themeButton.onclick = () => {
    const order = Object.keys(THEMES);
    theme = order[(order.indexOf(theme) + 1) % order.length];
    try { localStorage.setItem("pcl-theme", theme); } catch (error) { /* storage blocked */ }
    applyTheme();
  };
  applyTheme();
});

// The group of the top-right controls, shared with lang.js, which may run first and create it.
function topControls() {
  let group = document.querySelector(".top-controls");
  if (!group) group = Object.assign(document.createElement("div"), { className: "top-controls" });
  return group;
}

// ---- the notes' trails ----
// A note in several trails has a bar for each. Reached from a trail (its links carry ?trail=<slug>, kept for the
// tab in sessionStorage "pcl-trail"), the page shows only that trail's bars, with a short "also in the trail X"
// link in the one it keeps; rules added here, in the <head>, before the page is drawn, so nothing moves. A
// ?trail= the note has no bar for is ignored, and a stored trail it has no bar for is forgotten, so a trail left
// behind never filters the pages read later. Without JavaScript or :has(), or from elsewhere, every bar shows.
// The trail in force is left in <html data-trail>, for notes.js's progress.
(() => {
  if (consultation || lesson) return;
  if (!/^\/(en|pt)\/[a-z-]+\/[a-z0-9-]+\/$/.test(location.pathname.replace(/index\.html$/, ""))) return;
  const valid = slug => typeof slug === "string" && /^[a-z0-9-]{1,80}$/.test(slug);
  const asked = new URLSearchParams(location.search).get("trail");
  let stored = null;
  try { stored = sessionStorage.getItem("pcl-trail"); } catch (error) { /* storage blocked */ }
  // An equation's page has no trail bar, so the stored trail is forgotten there, as below. Its links back to the
  // note it was opened from (same origin and language) take that note's trail, its ?trail= or else the stored one.
  const equation = location.pathname.match(/^\/(en|pt)\/equations\//);
  if (equation) {
    let from = null;
    try { from = new URL(document.referrer); } catch (error) { /* no referrer */ }
    const note = from?.origin === location.origin ? from.pathname.replace(/index\.html$/, "") : "";
    const trail = from && [from.searchParams.get("trail"), stored].find(valid);
    if (trail && note.startsWith(`/${equation[1]}/`) && /^\/(en|pt)\/(?!equations\/)[a-z-]+\/[a-z0-9-]+\/$/.test(note)) {
      document.addEventListener("DOMContentLoaded", () => {
        for (const link of document.querySelectorAll("main a[href]")) {
          const url = new URL(link.href, location.href);
          if (url.origin !== location.origin || url.pathname !== note || url.searchParams.has("trail")) continue;
          url.searchParams.set("trail", trail);
          link.setAttribute("href", url.pathname + url.search + url.hash);
        }
      });
    }
  }
  const candidates = [...new Set([asked, stored].filter(valid))];
  if (!candidates.length) return;
  // the first candidate whose bar the page has wins: ?trail= first, then the stored one
  const rules = candidates.map((trail, k) => {
    const before = candidates.slice(0, k).map(other => `:not(:has(.trail-bar[data-trail="${other}"]))`).join("");
    const main = `main${before}:has(.trail-bar[data-trail="${trail}"])`;
    return `${main} .trail-bar:not([data-trail="${trail}"]) { display: none; }\n`
         + `${main} .trail-bar[data-trail="${trail}"] .trail-also { display: block; }`;
  });
  const style = document.createElement("style");
  style.textContent = rules.join("\n");
  document.head.append(style);
  document.addEventListener("DOMContentLoaded", () => {
    const trail = candidates.find(slug => document.querySelector(`.trail-bar[data-trail="${slug}"]`));
    try {
      if (trail) sessionStorage.setItem("pcl-trail", trail);
      else if (stored) sessionStorage.removeItem("pcl-trail");
    } catch (error) { /* storage blocked */ }
    if (trail) document.documentElement.dataset.trail = trail;
    else style.remove();
  });
})();

// The course's home page: "Continue where I left off", from the last step of a trail read in this language
// (notes.js keeps it in localStorage "pcl-progress"). The page calls this right after the empty, hidden slot.
window.pclContinue = slot => {
  const lang = (location.pathname.match(/^\/(en|pt)\//) || [])[1];
  let last = null;
  try { last = JSON.parse(localStorage.getItem("pcl-progress") || "{}")[lang]; } catch (error) { return; }
  if (!slot || !last || typeof last !== "object") return;
  const { url, title, trailTitle, step } = last;
  if (typeof url !== "string" || !new RegExp(`^/${lang}/[a-z-]+/[a-z0-9-]+/(\\?trail=[a-z0-9-]+)?$`).test(url)) return;
  if (typeof title !== "string" || !title) return;
  const link = Object.assign(document.createElement("a"), { href: url, textContent: title });
  const where = [trailTitle, step].filter(text => typeof text === "string" && text).join(" · ");
  slot.append(document.createTextNode(`${say({ en: "Continue where you left off", pt: "Continue de onde parou" })}: `), link);
  if (where) slot.append(" ", Object.assign(document.createElement("span"), { textContent: `(${where})` }));
  slot.hidden = false;
};
})();
