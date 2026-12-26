// What a Lua error says, in words, shared by the labs: Lua's messages and the preludes' codes ("@knob:...") in English and Portuguese.
//   explain(raw, { lang, labels, special }) -> { line, text, where, when, original, explained }
//   raw: the worker's "<sample>|<message>" (sample 0: found loading the file; message: "code:<line>: <text>" or "@<code>[:<detail>]").
//   lang: "en" | "pt". labels: the page's own words, functions { line(n), code(), sample(n), lua() }, from its string table.
//   special(body): the lab's own codes, { en, pt } or null; it is asked after the knobs' and before Lua's messages.
// a Lua type, in the words of a message, in the language of the sentence it goes into ("en" or "pt")
export const KINDS = { nil: "nil", number: "number", string: "text", table: "table", boolean: "boolean", function: "function" };
export const KINDS_PT = { nil: "nil", number: "número", string: "texto", table: "tabela", boolean: "booleano", function: "função" };
export const kind = (word, lang = "en") => (lang === "pt" ? KINDS_PT : KINDS)[word] || word;
const EXPLAIN = [
  [/^unexpected symbol near (.+)$/, m => ({ en: `Unexpected symbol near ${m[1]}.`, pt: `Símbolo inesperado perto de ${m[1]}.` })],
  [/^'([^']+)' expected \(to close '([^']+)' at line (\d+)\) near <eof>$/, m => ({
    en: `A '${m[1]}' is missing to close the '${m[2]}' of line ${m[3]}.`, pt: `Falta um '${m[1]}' para fechar o '${m[2]}' da linha ${m[3]}.` })],
  [/^'([^']+)' expected \(to close '([^']+)' at line (\d+)\) near (.+)$/, m => ({
    en: `Expected '${m[1]}' to close the '${m[2]}' of line ${m[3]}, found ${m[4]}.`, pt: `Esperava '${m[1]}' para fechar o '${m[2]}' da linha ${m[3]}, mas achei ${m[4]}.` })],
  [/^'([^']+)' expected near <eof>$/, m => ({ en: `The file ends early: a '${m[1]}' is missing.`, pt: `O arquivo acabou cedo: falta um '${m[1]}'.` })],
  [/^'([^']+)' expected near (.+)$/, m => ({ en: `Expected '${m[1]}' near ${m[2]}.`, pt: `Esperava '${m[1]}' perto de ${m[2]}.` })],
  [/^<(\w+)> expected near (.+)$/, m => ({ en: `Expected a ${m[1] === "name" ? "name" : m[1]} near ${m[2]}.`, pt: `Esperava ${m[1] === "name" ? "um nome" : m[1]} perto de ${m[2]}.` })],
  [/^syntax error near (.+)$/, m => ({ en: `Syntax error near ${m[1]} (a misspelled word, or a missing operator or parenthesis, on this line or the one before).`,
    pt: `Erro de sintaxe perto de ${m[1]} (uma palavra digitada errada, ou falta um operador ou um parêntese, nesta linha ou na anterior).` })],
  [/^attempt to index a (\w+) value \((?:local|global|field|upvalue) '(.+)'\)$/, m => ({
    en: `'${m[2]}' is ${kind(m[1])}, so it has no fields (was it defined?).`, pt: `'${m[2]}' vale ${kind(m[1], "pt")} e não tem campos (foi definida?).` })],
  [/^attempt to perform arithmetic on a (\w+) value \((?:local|global|field|upvalue) '(.+)'\)$/, m => ({
    en: `'${m[2]}' is ${kind(m[1])} and cannot be used in a calculation (was it defined?).`, pt: `'${m[2]}' vale ${kind(m[1], "pt")} e não entra numa conta (foi definida?).` })],
  [/^attempt to perform arithmetic on a (\w+) value$/, m => ({ en: `A ${kind(m[1])} value was used in a calculation.`, pt: `Um valor ${kind(m[1], "pt")} entrou numa conta.` })],
  [/^attempt to call a (\w+) value \((?:global|local|method|field|upvalue) '(.+)'\)$/, m => ({
    en: `'${m[2]}' is ${kind(m[1])}, not a function.`, pt: `'${m[2]}' vale ${kind(m[1], "pt")}, não é uma função.` })],
  [/^attempt to call a (\w+) value$/, m => ({ en: `A ${kind(m[1])} value was called as a function.`, pt: `Um valor ${kind(m[1], "pt")} foi chamado como função.` })],
  [/^attempt to compare (\w+) with (\w+)$/, m => ({ en: `A ${kind(m[1])} was compared with a ${kind(m[2])}.`, pt: `Um valor ${kind(m[1], "pt")} foi comparado com um valor ${kind(m[2], "pt")}.` })],
  [/^attempt to concatenate a (\w+) value/, m => ({ en: `A ${kind(m[1])} value was joined to a text with ..`, pt: `Um valor ${kind(m[1], "pt")} foi junto a um texto com ..` })],
  [/^number(?: \(.*\))? has no integer representation$/, () => ({
    en: "A number with a fractional part was used where an integer is needed (a shift or a bit operator).",
    pt: "Um número com parte fracionária foi usado onde se pede um inteiro (um deslocamento ou operador de bits)." })],
  [/^attempt to (?:perform 'n(?:\/\/|%{1,2})0'|divide by zero)$/, () => ({ en: "Integer division by zero.", pt: "Divisão inteira por zero." })],
  [/^bad argument #(\d+) to '(\w+)' \((.+)\)$/, m => ({ en: `Argument ${m[1]} of '${m[2]}' is not valid (${m[3]}).`, pt: `O argumento ${m[1]} de '${m[2]}' não é válido (${m[3]}).` })],
  [/^(?:C )?stack overflow/, () => ({ en: "Too many nested calls (a function that calls itself forever?).", pt: "Chamadas aninhadas demais (uma função que chama a si mesma sem parar?)." })],
  [/^not enough memory$/, () => ({ en: "The code used more memory than it may.", pt: "O código usou mais memória do que pode." })],
];
// the errors of knob(), in words; the detail is the knob's name (from the student's code: shown as text)
const KNOB_ERRORS = {
  namebad: () => ({ en: "A knob's name must be valid text without control characters.", pt: "O nome de um botão deve ser um texto válido, sem caracteres de controle." }),
  big: n => ({ en: `The value, the minimum and the maximum of the knob '${n}' must be between −9007199254740992 and 9007199254740992 (2^53).`, pt: `O valor, o mínimo e o máximo do botão '${n}' devem estar entre −9007199254740992 e 9007199254740992 (2^53).` }),
  many: () => ({ en: "At most 8 knobs.", pt: "No máximo 8 botões." }),
  name: () => ({ en: "A knob needs a name (a non-empty text).", pt: "Um botão precisa de um nome (um texto não vazio)." }),
  namelen: n => ({ en: `The knob's name must have at most 24 characters and no control characters ('${n}').`, pt: `O nome do botão deve ter no máximo 24 caracteres e nenhum caractere de controle ('${n}').` }),
  dup: n => ({ en: `Two knobs are named '${n}': the names must be different.`, pt: `Dois botões se chamam '${n}': os nomes devem ser diferentes.` }),
  number: n => ({ en: `The value, the minimum and the maximum of the knob '${n}' must be finite numbers.`, pt: `O valor, o mínimo e o máximo do botão '${n}' devem ser números finitos.` }),
  unit: n => ({ en: `The unit of the knob '${n}' must be valid text of at most 8 characters, without control characters.`, pt: `A unidade do botão '${n}' deve ser um texto válido de no máximo 8 caracteres, sem caracteres de controle.` }),
  scale: n => ({ en: `The scale of the knob '${n}' must be "lin" or "log".`, pt: `A escala do botão '${n}' deve ser "lin" ou "log".` }),
  order: n => ({ en: `The minimum of the knob '${n}' must be less than its maximum.`, pt: `O mínimo do botão '${n}' deve ser menor que o máximo.` }),
  logmin: n => ({ en: `A logarithmic knob ('${n}') needs a minimum above zero.`, pt: `Um botão logarítmico ('${n}') precisa de um mínimo maior que zero.` }),
  range: n => ({ en: `The initial value of the knob '${n}' is outside its range.`, pt: `O valor inicial do botão '${n}' está fora da faixa.` }),
  infn: () => ({ en: "Declare the knobs outside the function (at the top of the file), not for every sample.", pt: "Declare os botões fora da função (no início do arquivo), não a cada amostra." }),
};
export function explain(raw, { lang, labels, special }) {
  const [, at, message] = /^(\d+)\|([\s\S]*)$/.exec(raw) || [, "0", raw];
  const sample = +at;
  const parsed = /^code:(\d+): ([\s\S]*)$/.exec(message);
  const lineNumber = parsed ? +parsed[1] : 0, body = parsed ? parsed[2] : message;
  let text = null;
  const knobError = /^@knob:(\w+)(?::(.*))?$/s.exec(body);
  if (knobError) text = KNOB_ERRORS[knobError[1]]?.(knobError[2] ?? "") ?? null;
  else if (body === "@toolong") text = { en: "The code is over the size limit.", pt: "O código passou do limite de tamanho." };
  else if (body === "@nogc") text = { en: "A metatable with __gc is not allowed (finalizers cannot be bounded).", pt: "Uma metatabela com __gc não é permitida (um finalizador não tem como ser limitado)." };
  else if (body === "@error") text = { en: "The code raised an error that cannot be shown.", pt: "O código levantou um erro que não pode ser mostrado." };
  else if ((text = special?.(body) ?? null)) { /* the lab's */ }
  else for (const [pattern, make] of EXPLAIN) { const m = pattern.exec(body); if (m) { text = make(m); break; } }
  const original = text ? null : body;
  const where = lineNumber ? labels.line(lineNumber) : labels.code();
  const when = sample ? labels.sample(sample) : "";
  return { line: lineNumber, text: text ? text[lang] ?? text.en : labels.lua(), where, when, original: knobError ? null : original || (parsed ? body : null), explained: !!text };
}
