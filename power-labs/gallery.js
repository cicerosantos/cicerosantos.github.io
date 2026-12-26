// The converter gallery, index.html: one card per converter of converters/index.json, each opening
// scope.html next to the page. The texts follow the page's language (i18n.js).
import { t, tr, labHref } from "/assets/pcl/i18n.js";

const $ = id => document.getElementById(id);
const escape = text => String(text).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// The card's picture: the converter's topology, an SVG drawn with the page's colour tokens, put
// inline so it follows the theme.
async function topology(base) {
  try {
    const response = await fetch(base + "topology.svg", { cache: "no-cache" });
    return response.ok ? await response.text() : "";
  } catch (error) { return ""; }
}

const list = await (await fetch("converters/index.json", { cache: "no-cache" })).json();
for (const c of list.converters) {
  const base = `converters/${c.id}/`;
  const [spec, picture] = await Promise.all([fetch(base + "scenarios.json", { cache: "no-cache" }).then(r => r.json()), topology(base)]);
  const card = document.createElement("a");
  card.className = "card";
  card.href = labHref(`scope.html?c=${encodeURIComponent(c.id)}` + (c.open ? `&s=${encodeURIComponent(c.open)}` : ""));
  // The link is named by the converter's title and described by its summary and its circuit; the drawing
  // itself is hidden from readers, and the index has the description in both languages.
  card.setAttribute("aria-labelledby", `card-${c.id}-title`);
  card.setAttribute("aria-describedby", `card-${c.id}-summary card-${c.id}-diagram`);
  card.innerHTML = `<div class="topology" aria-hidden="true">${picture}</div>` +
    `<div class="body"><h2 id="card-${c.id}-title">${escape(tr(c.title))}</h2><p id="card-${c.id}-summary">${escape(tr(c.summary))}</p>` +
    `<span class="sr-only" id="card-${c.id}-diagram">${escape(tr(c.diagram) || "")}</span>` +
    `<div class="chips">${c.specs.map(s => `<span>${escape(tr(s))}</span>`).join("")}</div>` +
    `<div class="foot"><span>${escape(t("gallery.scenarios", spec.scenarios.length))} · ${escape(tr(c.controls))}</span>` +
    `<span class="open">${escape(t("gallery.open"))}</span></div></div>`;
  $("cards").append(card);
}
