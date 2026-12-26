// The Lua code editor of the labs (the digital filter lab's and the control lab's): CodeMirror 6, vendored as one module
// (assets/vendor/codemirror-6.44.2/, built by tools/vendor/codemirror/), in place of a textarea with numbers beside it.
// Line numbers, folding of blocks, Lua colours (the site's CSS variables, so the theme button changes them at once), Tab for
// two spaces (Esc, then Tab, leaves the editor; so does the first Tab after the focus came by keyboard), indentation after function/then/do/repeat/else and back at end/else/until,
// closing brackets, undo and redo. The page's language is not in here: the page gives the label.
//   const editor = createCodeEditor(parent, { doc, label, describedBy, names, readOnly, phrases, onChange, onRun, accept, onRefuse })
//     doc          the first text
//     label        the accessible name; describedBy: ids of the elements that describe it ("hint error")
//     names        the names the lab's prelude adds to the student's environment (["knob", "fs"]), coloured as the environment's
//     readOnly     can be selected and copied, not edited
//     phrases      CodeMirror's own words in the page's language: { "Fold line": "Dobrar a linha", ... } (EditorState.phrases)
//     onChange(text, { user })   the text changed; user is false for what setValue did
//     onRun()      Ctrl+Enter (Cmd+Enter) in the editor; the page can still listen to it elsewhere
//     accept(text, { paste }) -> a problem or null: a change whose new text has a problem is dropped whole (never cut) and
//                  onRefuse(problem, { paste }) is called; setValue is never refused
//     fullscreen   { enter, exit, run }: the page's texts for the button in the strip above the editor ("Full screen"), the one that leaves it and the bar's
//                  Run; with it the editor can fill the window, in a fixed layer (position: fixed; inset: 0, not the Fullscreen API, which
//                  iPhone does not give an ordinary element). The layer has a thin bar: Run (it calls onRun), the status line, the last
//                  error's text and the button that leaves. The page tells the bar what it shows:
//                    editor.setStatus(state, text)  the status line, state being what the page's own dot says ("ready", "running", "error"...)
//                    editor.setBusy(on, label)      the bar's Run is disabled while the page measures, with its label
//                    editor.markError(line, message) / editor.setMessage(text)   the error's text goes to the bar too (setMessage: an error
//                                                   that is no line's); clearError() clears both
//                  Keys: Esc leaves the full screen, the focus going back to its button (and still arms "Esc, then Tab leaves the editor"), Ctrl+Enter
//                  runs there as anywhere. The
//                  scroll and the cursor stay where they were: it is the same editor, in another place. Needs code-editor.css.
//   editor.getValue(), editor.setValue(text, { keepUndo = true })   a new text; with keepUndo false the history starts again
//   editor.replaceRange(from, to, text)   the page's own change of a part of the text (a knob turned): onChange is told as for setValue (user false), the
//                                         undo history keeps it, and a later undo is the student's (user true)
//   editor.markError(line, message), editor.clearError()            the line (1-based) with the band and the red number; shown, unfolded
//   editor.focus(), editor.setReadOnly(on), editor.setLabel(text), editor.scrollTop (get and set), editor.setFullscreen(on), editor.fullscreen (get)
//   editor.view   the CodeMirror view, for what this API does not say
import {
  EditorState, Compartment, StateEffect, StateField, RangeSet, Prec, EditorView, keymap, lineNumbers, drawSelection, highlightSpecialChars,
  Decoration, GutterMarker, gutterLineClass, HighlightStyle, syntaxHighlighting, indentUnit, indentOnInput, bracketMatching, foldGutter,
  foldKeymap, foldedRanges, unfoldEffect, history, historyKeymap, defaultKeymap, indentMore, indentLess, closeBrackets,
  closeBracketsKeymap, tags,
} from "../vendor/codemirror-6.44.2/codemirror.min.js";
import { luaSupport } from "./lua-language.js";

const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const LINE = 20;   // px, the line height

// the colours, all from the site's variables (site.css, pcl/traces.css), in both themes
const highlight = HighlightStyle.define([
  { tag: tags.comment, color: "var(--muted)", fontStyle: "italic" },
  { tag: [tags.keyword, tags.atom], color: "var(--vds)" },
  { tag: tags.number, color: "var(--margin)" },
  { tag: tags.string, color: "var(--lg)" },
  { tag: tags.function(tags.variableName), color: "var(--vout)" },
  { tag: tags.standard(tags.variableName), color: "var(--il)" },
  { tag: [tags.operator, tags.punctuation], color: "var(--muted)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "13.2px", color: "var(--text)", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "2px solid var(--accent)", outlineOffset: "-2px" },
  ".cm-scroller": { fontFamily: MONO, lineHeight: `${LINE}px`, overflow: "auto" },
  ".cm-content": { padding: "12px 0", caretColor: "var(--text)" },
  ".cm-line": { padding: "0 6px 0 8px" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { background: "var(--selected-bg)" },
  ".cm-gutters": { backgroundColor: "var(--bg)", color: "var(--muted)", border: "0", borderRight: "1px solid var(--line)", userSelect: "none" },
  ".cm-lineNumbers .cm-gutterElement": { minWidth: "28px", padding: "0 6px 0 4px" },
  ".cm-foldGutter .cm-gutterElement": { padding: "0 4px", minWidth: "24px", cursor: "pointer", textAlign: "center" },
  ".cm-foldGutter .cm-gutterElement:hover": { color: "var(--text)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--selected-bg)", color: "var(--selected-text)", border: "0", padding: "0 5px", borderRadius: "4px" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "color-mix(in srgb, var(--accent) 15%, transparent)", color: "inherit" },
  "&.cm-focused .cm-nonmatchingBracket": { backgroundColor: "color-mix(in srgb, var(--bad) 15%, transparent)" },
  ".cm-specialChar": { color: "var(--bad)" },
  ".cm-error-line": { backgroundColor: "color-mix(in srgb, var(--bad) 6%, transparent)", boxShadow: "inset 3px 0 0 var(--bad)" },
  ".cm-gutterElement.cm-error-number": { color: "var(--bad)", fontWeight: "700" },
});

// ---- the line of an error: its band, its red number
const setError = StateEffect.define();   // { pos, message } or null
const errorField = StateField.define({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setError)) return effect.value;
    return value && tr.docChanged ? { ...value, pos: tr.changes.mapPos(value.pos) } : value;
  },
  provide: field => [
    EditorView.decorations.compute([field], state => {
      const e = state.field(field);
      return e ? Decoration.set([Decoration.line({ class: "cm-error-line", attributes: e.message ? { title: e.message } : {} }).range(e.pos)]) : Decoration.none;
    }),
    gutterLineClass.compute([field], state => {
      const e = state.field(field);
      return e ? RangeSet.of([errorMarker.range(e.pos)]) : RangeSet.empty;
    }),
  ],
});
class ErrorMarker extends GutterMarker { elementClass = "cm-error-number"; }
const errorMarker = new ErrorMarker();

// a DOM element: el("button", { class, text, onclick }, ...children)
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

const programmatic = StateEffect.define();   // marks a transaction as the API's own (setValue)
const textOf = state => state.doc.toString();

export function createCodeEditor(parent, options = {}) {
  const { doc = "", names = [], onChange, onRun, accept, onRefuse, fullscreen: texts } = options;
  let label = options.label || "", describedBy = options.describedBy || "", readOnly = !!options.readOnly;
  let released = false, updating = false;   // Esc was pressed (Tab moves on, once); a view update is running
  let pointed = false;   // the pointer (or the page) put the focus in the editor: only a focus that came by Tab is released at once, so that Tab through the page does not indent
  const attrs = () => EditorView.contentAttributes.of({
    "aria-label": label, ...(describedBy ? { "aria-describedby": describedBy } : {}),
    spellcheck: "false", autocapitalize: "off", autocorrect: "off", autocomplete: "off",
  });
  const labelPart = new Compartment(), readPart = new Compartment();

  // Tab is two spaces, or indents the lines of a selection over several; after Esc it is the browser's (a keyboard user is not trapped)
  const tab = view => {
    if (released) { released = false; return false; }
    const { state } = view;
    if (state.readOnly) return false;
    if (state.selection.ranges.some(r => !r.empty && state.doc.lineAt(r.from).number !== state.doc.lineAt(r.to).number)) return indentMore(view);
    view.dispatch(state.update(state.replaceSelection("  "), { scrollIntoView: true, userEvent: "input" }));
    return true;
  };
  const shiftTab = view => {
    if (released) { released = false; return false; }
    return view.state.readOnly ? false : indentLess(view);
  };

  const extensions = () => [
    lineNumbers(),
    foldGutter({ openText: "▾", closedText: "▸" }),
    highlightSpecialChars(),
    drawSelection(),
    history(),
    EditorState.tabSize.of(2),
    indentUnit.of("  "),
    luaSupport(names),
    syntaxHighlighting(highlight),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    errorField,
    theme,
    labelPart.of(attrs()),
    readPart.of(EditorState.readOnly.of(readOnly)),
    Prec.highest(keymap.of([
      { key: "Mod-Enter", run: () => { onRun?.(); return true; }, preventDefault: true, stopPropagation: !!onRun },
      { key: "Tab", run: tab },
      { key: "Shift-Tab", run: shiftTab },
    ])),
    keymap.of([...closeBracketsKeymap, ...foldKeymap, ...historyKeymap, ...defaultKeymap]),
    EditorState.phrases.of(options.phrases || {}),
    EditorView.domEventHandlers({
      pointerdown() { pointed = true; return false; },
      focus() { if (!pointed) released = true; return false; },
      keydown(event) {
        if (event.key === "Escape") { released = true; if (full) { setFullscreen(false); expand?.focus(); } }
        else if (event.key !== "Tab" && !["Shift", "Control", "Alt", "Meta"].includes(event.key)) released = false;
        return false;
      },
      blur() { released = pointed = false; return false; },
    }),
    // a change over the page's limits is dropped whole, not cut (the API's own changes are not judged)
    EditorState.transactionFilter.of(tr => {
      if (!accept || !tr.docChanged || tr.effects.some(e => e.is(programmatic))) return tr;
      const paste = tr.isUserEvent("input.paste");
      const problem = accept(tr.newDoc.toString(), { paste });
      if (!problem) return tr;
      onRefuse?.(problem, { paste });
      return {};
    }),
    EditorView.updateListener.of(update => {
      if (!update.docChanged || !onChange) return;
      updating = true;
      try { onChange(textOf(update.state), { user: !update.transactions.some(tr => tr.effects.some(e => e.is(programmatic))) }); }
      finally { updating = false; }
    }),
  ];

  // the box: the bar of the full screen, the button's strip, the editor
  const shell = el("div", { class: "code-shell" }), host = el("div", { class: "code-host" });
  parent.append(shell);
  const view = new EditorView({ state: EditorState.create({ doc, extensions: extensions() }), parent: host });
  let full = false, saved = null, status = null, runButton = null, expand = null, message = null, errorText = "", messageText = "";
  const focusEditor = () => { pointed = true; view.focus(); };
  if (texts) {
    runButton = el("button", { type: "button", class: "code-run", text: texts.run, onclick: () => onRun?.() });
    status = el("span", { class: "code-status", "data-state": "idle" }, el("i", { class: "dot", "aria-hidden": "true" }), el("span", { class: "code-status-text" }));
    message = el("span", { class: "code-message" });
    const exit = el("button", { type: "button", class: "code-exit", text: texts.exit, onclick: () => leave() });
    expand = el("button", { type: "button", class: "code-expand", title: texts.enter, "aria-label": texts.enter, onclick: event => { setFullscreen(true); if (event.detail === 0 || matchMedia("(pointer: fine)").matches) focusEditor(); else exit.focus(); } });
    expand.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>';
    shell.append(el("div", { class: "code-bar" }, runButton, status, message, exit), el("div", { class: "code-tools" }, expand), host);   // the button has a strip of its own: it never sits over the code
    shell.addEventListener("keydown", event => { if (event.key === "Escape" && full) { event.preventDefault(); leave(); } });
  } else shell.append(host);
  const leave = () => { setFullscreen(false); expand?.focus(); };   // the button that opened it is back: the focus goes there

  // The page's visual viewport, for the keyboard of a phone: the layer is as high as what the keyboard leaves
  const fit = () => {
    const vv = window.visualViewport;
    if (!full || !vv) return;
    shell.style.top = vv.offsetTop + "px"; shell.style.height = vv.height + "px"; shell.style.bottom = "auto";
    view.requestMeasure();
  };
  // The layer is modal: the rest of the page is inert while it is open (no Tab or Shift+Tab into what it covers, nothing of it read out)
  let hidden = [];
  const hideRest = on => {
    for (const node of hidden) node.inert = false;
    hidden = [];
    if (!on) return;
    for (let node = shell; node !== document.body && node.parentNode; node = node.parentNode)
      for (const other of node.parentNode.children) if (other !== node && !other.inert) { other.inert = true; hidden.push(other); }
  };
  function setFullscreen(on) {
    if (!texts || on === full) return;
    const scroll = { x: scrollX, y: scrollY, top: view.scrollDOM.scrollTop, left: view.scrollDOM.scrollLeft };
    full = on;
    on ? status.setAttribute("role", "status") : status.removeAttribute("role");   // the bar is announced only while it is shown
    shell.classList.toggle("code-full", on);
    document.documentElement.classList.toggle("code-full-open", on);
    hideRest(on);
    if (on) { saved = scroll; window.visualViewport?.addEventListener("resize", fit); window.visualViewport?.addEventListener("scroll", fit); fit(); }
    else {
      window.visualViewport?.removeEventListener("resize", fit); window.visualViewport?.removeEventListener("scroll", fit);
      shell.style.top = shell.style.height = shell.style.bottom = "";
      scrollTo(saved.x, saved.y);
    }
    // the same editor in another place: its own scroll and its cursor stay, the view only measures again
    view.requestMeasure();
    requestAnimationFrame(() => { view.scrollDOM.scrollTop = scroll.top; view.scrollDOM.scrollLeft = scroll.left; });
  }
  const shown = () => { if (message) message.textContent = messageText || errorText; };
  // a change the page makes from inside onChange (the error mark cleared) waits for the update to end: CodeMirror allows no dispatch in one
  const later = fn => (updating ? queueMicrotask(fn) : fn());

  return {
    view,
    getValue: () => textOf(view.state),
    setValue(text, { keepUndo = true } = {}) {
      if (keepUndo) {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 }, effects: [programmatic.of(null), setError.of(null)], scrollIntoView: true });
      } else {
        view.setState(EditorState.create({ doc: text, extensions: extensions() }));
      }
      view.scrollDOM.scrollTop = 0;
      view.scrollDOM.scrollLeft = 0;
    },
    replaceRange(from, to, text) {
      view.dispatch({ changes: { from, to, insert: text }, effects: [programmatic.of(null)] });
    },
    markError(line, text = "") {
      errorText = text; messageText = ""; shown();
      later(() => {
        const { state } = view;
        if (!(line >= 1)) { view.dispatch({ effects: setError.of(null) }); return; }
        const pos = state.doc.line(Math.min(line, state.doc.lines)).from;
        const effects = [setError.of({ pos, message: text })];
        foldedRanges(state).between(pos, pos, (from, to) => { effects.push(unfoldEffect.of({ from, to })); });   // a folded block hides the line
        effects.push(EditorView.scrollIntoView(pos, { y: "nearest", yMargin: 3 * LINE }));
        view.dispatch({ effects });
      });
    },
    setMessage(text) { messageText = text; shown(); },
    setStatus(state, text) { if (status) { status.dataset.state = state; status.querySelector(".code-status-text").textContent = text; } },
    setBusy(on, label) { if (runButton) { runButton.disabled = !!on; if (label) runButton.textContent = label; } },
    setFullscreen,
    get fullscreen() { return full; },
    clearError() { errorText = messageText = ""; shown(); later(() => { if (view.state.field(errorField)) view.dispatch({ effects: setError.of(null) }); }); },
    focus: focusEditor,
    setReadOnly(on) { readOnly = !!on; view.dispatch({ effects: readPart.reconfigure(EditorState.readOnly.of(readOnly)) }); },
    setLabel(text) { label = text; view.dispatch({ effects: labelPart.reconfigure(attrs()) }); },
    get scrollTop() { return view.scrollDOM.scrollTop; },
    set scrollTop(y) { view.scrollDOM.scrollTop = y; },
  };
}
