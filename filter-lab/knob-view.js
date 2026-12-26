// The filter lab's panel of knobs: one dial (SVG) per knob the student's code declares, its name under it and its value in a
// field that can be typed in. The numbers are knobs.js's; this is the drawing and the pointer, wheel and keyboard.
//   createPanel(root, { onInput(name, value, live), onCommit() }) → { set(list), get(name), freeze(on) }
// freeze(on): the dials of a code that has an error show their last values, faded, and do not turn.
// The names and the units come from the student's code: they go into the page only as text. A dial turns by a drag up (up
// raises the value) or around (from the rim), by the wheel while it has focus, by the arrow, Page and Home/End keys, and goes
// back to its initial value on a double click or Delete/Backspace; Shift makes every move fine. onInput is told every change (live while the
// pointer is down) and onCommit when the pointer is let go or a value is typed in.
import { el, parseTyped } from "/assets/notes/widgets/common.js";
import { t } from "/assets/pcl/i18n.js";
import { fractionOf, valueAt, step, formatValue, parseText, sameShape } from "./knobs.js";

const NS = "http://www.w3.org/2000/svg";
const START = 135, SWEEP = 270;   // degrees: the travel starts at the lower left and turns clockwise, over the top
const TRAVEL = 150;               // px of vertical drag for the whole travel
const RING = 29, DISC = 17, FOCUS = 22.4;   // radii in the 64 x 64 drawing: the arc, the disc, the focus ring (3 px off the disc)
const svg = (tag, attrs = {}) => { const node = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v); return node; };
const polar = (r, degrees) => [32 + r * Math.cos(degrees * Math.PI / 180), 32 + r * Math.sin(degrees * Math.PI / 180)];
const arc = (r, from, to) => {
  const [x0, y0] = polar(r, START + SWEEP * from), [x1, y1] = polar(r, START + SWEEP * to);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${SWEEP * (to - from) > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};

export function createPanel(root, { onInput, onCommit, hint = "" }) {
  let list = [], items = [], frozen = false;

  function build(spec, index) {
    const knob = { ...spec };   // kept up to date by set() when only the initial value changes
    let value = knob.value, drag = null;
    // the track, the fill up to the value (from zero when the travel crosses it), the disc, its pointer and the focus ring
    const track = svg("path", { class: "k-track", d: arc(RING, 0, 1) });
    const fill = svg("path", { class: "k-fill" });
    const pointer = svg("line", { class: "k-pointer" });
    const drawing = svg("svg", { viewBox: "0 0 64 64", "aria-hidden": "true" });
    drawing.append(track, fill, svg("circle", { class: "k-disc", cx: 32, cy: 32, r: DISC }), pointer, svg("circle", { class: "k-focus", cx: 32, cy: 32, r: FOCUS }));
    const dial = el("div", { class: "dial", role: "slider", tabindex: "0", "aria-label": knob.name, title: hint, "aria-valuemin": knob.min, "aria-valuemax": knob.max });
    if (frozen) dial.setAttribute("aria-disabled", "true");
    dial.append(drawing);
    const field = el("input", { type: "text", class: "k-value", name: "knob-" + index, inputmode: "decimal", autocomplete: "off", spellcheck: "false", "aria-label": `${knob.name}: ${t("value")}`, disabled: frozen });
    const label = el("span", { class: "k-name", title: knob.name, lang: "en" });   // the name is the student's, in the code's English
    label.textContent = knob.name;
    const item = el("div", { class: "knob" }, label, dial, field);

    // the dial and the field show a value (nothing is told to the page)
    function show(v) {
      value = v;
      const f = fractionOf(knob, v), [x0, y0] = polar(9, START + SWEEP * f), [x1, y1] = polar(14, START + SWEEP * f);
      const zero = knob.scale === "lin" && knob.min < 0 && knob.max > 0 ? fractionOf(knob, 0) : 0;
      const [from, to] = f < zero ? [f, zero] : [zero, f];
      fill.setAttribute("d", to - from > 0.002 ? arc(RING, from, to) : "");
      pointer.setAttribute("x1", x0); pointer.setAttribute("y1", y0); pointer.setAttribute("x2", x1); pointer.setAttribute("y2", y1);
      const text = formatValue(v, knob);
      dial.setAttribute("aria-valuenow", v);
      dial.setAttribute("aria-valuetext", text);
      field.value = text;
      field.removeAttribute("aria-invalid");
    }
    // the dial and the field show a value and the page is told
    function apply(v, live) {
      if (v === value || frozen) return;
      show(v);
      onInput(knob.name, v, live);
    }
    const commit = () => onCommit();

    dial.addEventListener("pointerdown", event => {
      if (event.button || frozen) return;
      dial.focus();
      try { dial.setPointerCapture(event.pointerId); } catch (error) { /* a pointer that is gone: the drag goes on without capture */ }
      const box = dial.getBoundingClientRect(), cx = box.left + box.width / 2, cy = box.top + box.height / 2;
      drag = { fraction: fractionOf(knob, value), y: event.clientY, angle: Math.atan2(event.clientY - cy, event.clientX - cx),
               cx, cy, rim: Math.hypot(event.clientX - cx, event.clientY - cy) > box.width * 0.3 };
      item.classList.add("turning");
      event.preventDefault();
    });
    dial.addEventListener("pointermove", event => {
      if (!drag) return;
      const fine = event.shiftKey ? 0.2 : 1;
      if (drag.rim) {   // around: the angle the pointer went
        const angle = Math.atan2(event.clientY - drag.cy, event.clientX - drag.cx);
        let d = angle - drag.angle;
        if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
        drag.fraction += d * 180 / Math.PI / SWEEP * fine;
        drag.angle = angle;
      } else {          // up raises the value
        drag.fraction += (drag.y - event.clientY) / TRAVEL * fine;
        drag.y = event.clientY;
      }
      drag.fraction = Math.min(Math.max(drag.fraction, 0), 1);
      apply(valueAt(knob, drag.fraction), true);
    });
    const release = () => { if (!drag) return; drag = null; item.classList.remove("turning"); commit(); };
    dial.addEventListener("pointerup", release);
    dial.addEventListener("pointercancel", release);
    dial.addEventListener("wheel", event => {
      if (document.activeElement !== dial || frozen) return;   // the page scrolls unless the dial has focus (and a frozen one does not turn)
      event.preventDefault();
      apply(step(knob, value, event.deltaY < 0 ? 1 : -1, event.shiftKey ? "fine" : "small"), false);
    }, { passive: false });
    dial.addEventListener("dblclick", () => { if (frozen) return; apply(knob.initial, false); commit(); });
    dial.addEventListener("keydown", event => {
      if (frozen) return;
      if (event.key === "Delete" || event.key === "Backspace") { apply(knob.initial, false); commit(); event.preventDefault(); return; }
      const move = { ArrowUp: [1, "small"], ArrowRight: [1, "small"], ArrowDown: [-1, "small"], ArrowLeft: [-1, "small"], PageUp: [1, "large"], PageDown: [-1, "large"] }[event.key];
      if (move) apply(step(knob, value, move[0], event.shiftKey && move[1] === "small" ? "fine" : move[1]), false);
      else if (event.key === "Home") apply(knob.min, false);
      else if (event.key === "End") apply(knob.max, false);
      else return;
      event.preventDefault();
    });
    field.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); field.dispatchEvent(new Event("change")); } else if (event.key === "Escape") show(value); });
    field.addEventListener("focus", () => field.select());
    field.addEventListener("blur", () => { if (field.hasAttribute("aria-invalid")) show(value); });   // a text that is no number does not stay
    field.addEventListener("change", () => {
      const v = parseText(field.value, knob, parseTyped);
      if (v === null) { field.setAttribute("aria-invalid", "true"); return; }
      if (v === value) show(v); else { apply(v, false); }   // a value out of range shows the one applied
      commit();
    });
    show(value);
    const freeze = on => { on ? dial.setAttribute("aria-disabled", "true") : dial.removeAttribute("aria-disabled"); field.disabled = on; };
    return { item, knob, show, freeze, get value() { return value; }, get turning() { return !!drag; } };
  }

  return {
    // the panel for a list of knobs: rebuilt if the knobs are others, else only their values move (unless one is being turned)
    set(next) {
      root.hidden = next.length === 0;
      root.classList.toggle("dense", next.length > 7);   // eight dials get smaller, so their arcs keep clear of each other
      if (items.length && sameShape(list, next)) {
        next.forEach((k, i) => { Object.assign(items[i].knob, k); if (!items[i].turning) items[i].show(k.value); });
        list = next;
        return;
      }
      list = next;
      items = next.map(build);
      root.querySelector(".knob-row")?.replaceChildren(...items.map(i => i.item));
    },
    get(name) { return items.find(i => i.knob.name === name)?.value; },
    freeze(on) {
      frozen = on;
      root.classList.toggle("frozen", on);
      on ? root.setAttribute("aria-disabled", "true") : root.removeAttribute("aria-disabled");
      for (const i of items) i.freeze(on);
    },
  };
}
