// The names of the first version of the lab, which had a Portuguese set beside the English one. The code of the lab is in English
// only now: these names do not work. A code that still uses one is told the name it has now, by the message of the error it gets.
// No page in this file (tests/filter_lab runs it in node).
export const OLD_NAMES = { botao: "knob", q15: "to_q15", de_q15: "from_q15", desloca: "asr", filtro: "filter" };

// The message of a call of a function that is not there ("attempt to call a nil value (global 'botao')"), when it is an old name: only the call
// of a global with exactly that name (the old functions were globals; a field, a method or a local of the student's is the student's own):
// { en, pt }, else null
export function renamedMessage(body) {
  const m = /^attempt to call a nil value \(global '(\w+)'\)$/.exec(body), now = m && Object.hasOwn(OLD_NAMES, m[1]) ? OLD_NAMES[m[1]] : null;
  return now ? { en: `${m[1]} is now called ${now}.`, pt: `${m[1]} agora se chama ${now}.` } : null;
}

// The message of a code without a global function filter(x): { en, pt }. oldDefined: the code, once run, has a global function filtro (the
// prelude looks at the student's globals, not at the text, where a comment or a variable would say the same); the code is only read, without
// its comments, for a filter that is local (a function the page cannot see)
export function missingFilterMessage(oldDefined, code = "") {
  if (oldDefined) return { en: "The function is now called filter(x), not filtro(x).", pt: "A função agora se chama filter(x), não filtro(x)." };
  const bare = String(code).replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, "").replace(/--[^\n]*/g, "");
  if (/\blocal\s+(function\s+)?filter\b/.test(bare)) {
    return { en: "Define filter(x) without local: the page calls the global function filter.", pt: "Defina filter(x) sem local: a página chama a função global filter." };
  }
  return { en: "Define a function named filter(x).", pt: "Defina uma função chamada filter(x)." };
}
