// The control lab's own errors, in words, over the shared ones (assets/lua/explain.js): what lua-controller.js and prelude.lua
// report about control(ref, y). The codes: "@nofunction", "@timeout", "@returned:<type>", "@nan[:<field>]", "@inf[:<field>]",
// "@expecttable:<type>", "@missing:<field>", "@fieldtype:<type>:<field>". A field is the student's text: shown as text.
import { explain, kind } from "../assets/lua/explain.js";

const MESSAGES = {
  nofunction: () => ({ en: "The code must define the function control(ref, y), which returns the actuator's value.", pt: "O código deve definir a função control(ref, y), que devolve o valor do atuador." }),
  timeout: () => ({ en: "control took too long for one sample (a loop that never ends?).", pt: "control demorou demais para uma amostra (um laço que não termina?)." }),
  returned: type => ({ en: `control returned ${kind(type)} instead of a number (a missing return?).`, pt: `control devolveu ${kind(type, "pt")} em vez de um número (faltou o return?).` }),
  nan: field => ({ en: `control returned NaN${field ? ` in '${field}'` : ""} (a division of zero by zero, or a root of a negative number?).`, pt: `control devolveu NaN${field ? ` em '${field}'` : ""} (uma divisão de zero por zero, ou a raiz de um número negativo?).` }),
  inf: field => ({ en: `control returned an infinite value${field ? ` in '${field}'` : ""} (a division by zero?).`, pt: `control devolveu um valor infinito${field ? ` em '${field}'` : ""} (uma divisão por zero?).` }),
  expecttable: type => ({ en: `This plant has several actuators: control must return a table with their fields, not ${kind(type)}.`, pt: `Esta planta tem vários atuadores: control deve devolver uma tabela com os campos deles, não ${kind(type, "pt")}.` }),
  missing: field => ({ en: `The table control returned has no number in the field '${field}'.`, pt: `A tabela que control devolveu não tem número no campo '${field}'.` }),
  fieldtype: rest => {
    const [type, ...name] = rest.split(":");
    return { en: `The field '${name.join(":")}' of the table control returned is ${kind(type)}, not a number.`, pt: `O campo '${name.join(":")}' da tabela que control devolveu vale ${kind(type, "pt")}, não é um número.` };
  },
};

// { line, text, where, when, original } for the worker's "<sample>|<message>"; labels and lang as the shared explain's. A code of the lab ("@nan",
// "@returned:nil") is said in words and never shown raw: the shared explain shows the message of Lua's own errors under the words, and a code is not one.
export const explainController = (raw, { lang, labels }) => {
  const r = explain(raw, { lang, labels, special: body => {
    const m = /^@(\w+)(?::([\s\S]*))?$/.exec(body);
    return m && MESSAGES[m[1]] ? MESSAGES[m[1]](m[2] ?? "") : null;
  } });
  const body = /^\d+\|(?:code:\d+: )?([\s\S]*)$/.exec(raw)?.[1] ?? raw;
  const code = /^@(\w+)/.exec(body);
  return code && MESSAGES[code[1]] ? { ...r, original: null } : r;
};
