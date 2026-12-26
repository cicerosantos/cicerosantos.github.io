// The control lab's own errors, in words, over the shared ones (assets/lua/explain.js): what lua-controller.js and prelude.lua
// report about the firmware's contract. The codes: "@nofunction", "@oldform", "@returnvalue", "@timeout", "@pwmtype:<type>", "@pwmnan", "@pwminf", "@pwmload", "@readload",
// "@channel:<what>", "@refcontrol", "@reftwice", "@probename", "@probetwo:<name>", "@probetype:<type>", "@probenan", "@probeinf", "@probeload". The ones of the calls point at the
// line of the call; "@oldform" and "@returnvalue" at the line where control is defined (Lua does not say which return it was).
import { explain, kind } from "../assets/lua/explain.js";

// a channel the code named: a number is said as it is, anything else by its type
const channel = (what, lang) => (what !== "" && Number.isFinite(Number(what)) ? what : kind(what, lang));
const CHANNELS = { en: "use A0 (V(out), in volts) or A1 (the inductor's current, in amperes)", pt: "use A0 (V(out), em volts) ou A1 (a corrente do indutor, em ampères)" };

const MESSAGES = {
  nofunction: () => ({ en: "The code must define the function control(ref), called once per sample: it reads the channels with analogRead(A0) and analogRead(A1) and writes the duty with pwmWrite(d).", pt: "O código deve definir a função control(ref), chamada a cada amostra: ela lê os canais com analogRead(A0) e analogRead(A1) e escreve a razão cíclica com pwmWrite(d)." }),
  // a second parameter is the old form, control(ref, y), control(ref, vo, iL)...: the measurements were arguments
  oldform: () => ({ en: "control(ref) takes only the reference now: read the channels with analogRead(A0) / analogRead(A1) and write the duty with pwmWrite(d).",
                    pt: "control(ref) agora recebe só a referência: leia os canais com analogRead(A0) / analogRead(A1) e escreva a razão cíclica com pwmWrite(d)." }),
  returnvalue: () => ({ en: "control returned a value, but it returns none now: write the duty with pwmWrite(d), and end control without a return.", pt: "control devolveu um valor, mas agora não devolve nenhum: escreva a razão cíclica com pwmWrite(d) e termine control sem return." }),
  timeout: () => ({ en: "control took too long for one sample (a loop that never ends?).", pt: "control demorou demais para uma amostra (um laço que não termina?)." }),
  // the hint follows the type: nil is a variable that was never set, or a function that ends without a value
  pwmtype: type => {
    const hint = { nil: ["a variable that was never set?", "uma variável que nunca recebeu valor?"], string: ["a number in quotes?", "um número entre aspas?"] }[type];
    return { en: `pwmWrite needs a number, not ${kind(type)}${hint ? ` (${hint[0]})` : ""}.`, pt: `pwmWrite precisa de um número, não ${kind(type, "pt")}${hint ? ` (${hint[1]})` : ""}.` };
  },
  pwmnan: () => ({ en: "pwmWrite got NaN (a division of zero by zero, or a root of a negative number?).", pt: "pwmWrite recebeu NaN (uma divisão de zero por zero, ou a raiz de um número negativo?)." }),
  pwminf: () => ({ en: "pwmWrite got an infinite value (a division by zero?).", pt: "pwmWrite recebeu um valor infinito (uma divisão por zero?)." }),
  pwmload: () => ({ en: "pwmWrite works inside control: at the top of the file no period has started yet. The duty starts at the initial steady state's.", pt: "pwmWrite vale dentro de control: no topo do arquivo nenhum período começou. A razão cíclica começa na do regime inicial." }),
  readload: () => ({ en: "analogRead reads the sample of a period, so it works inside control: at the top of the file there is no sample yet.", pt: "analogRead lê a amostra de um período, então vale dentro de control: no topo do arquivo ainda não há amostra." }),
  channel: what => ({ en: `Unknown channel (${channel(what)}): ${CHANNELS.en}.`, pt: `Canal desconhecido (${channel(what, "pt")}): ${CHANNELS.pt}.` }),
  refcontrol: () => ({ en: "reference(...) goes at the top of the file, not inside control: it is read once, when the file loads.", pt: "reference(...) vai no topo do arquivo, não dentro de control: é lida uma vez, quando o arquivo carrega." }),
  reftwice: () => ({ en: "reference(...) is called once: the reference is of one channel.", pt: "reference(...) é chamada uma vez: a referência é de um canal." }),
  probeload: () => ({ en: "probe(name, value) works inside control, once per sample.", pt: "probe(nome, valor) vale dentro de control, a cada amostra." }),
  probename: () => ({ en: "The name of a probe is a short text (up to 12 letters, digits or _, not starting with a digit), as in probe(\"iref\", iref).", pt: "O nome de uma sonda é um texto curto (até 12 letras, dígitos ou _, sem começar por dígito), como em probe(\"iref\", iref)." }),
  probetwo: name => ({ en: `A run has one probe, and its name is already '${name}': use that name in every call.`, pt: `Uma simulação tem uma sonda, e o nome dela já é '${name}': use esse nome em todas as chamadas.` }),
  probetype: type => ({ en: `A probe's value must be a number, not ${kind(type)}.`, pt: `O valor de uma sonda deve ser um número, não ${kind(type, "pt")}.` }),
  probenan: () => ({ en: "A probe's value is NaN.", pt: "O valor de uma sonda vale NaN." }),
  probeinf: () => ({ en: "A probe's value is infinite.", pt: "O valor de uma sonda é infinito." }),
};

// { line, text, where, when, original } for the worker's "<sample>|<message>"; labels and lang as the shared explain's. A code of the lab ("@pwmnan",
// "@returnvalue") is said in words and never shown raw: the shared explain shows the message of Lua's own errors under the words, and a code is not one.
export const explainController = (raw, { lang, labels }) => {
  const r = explain(raw, { lang, labels, special: body => {
    const m = /^@(\w+)(?::([\s\S]*))?$/.exec(body);
    return m && MESSAGES[m[1]] ? MESSAGES[m[1]](m[2] ?? "") : null;
  } });
  const body = /^\d+\|(?:code:\d+: )?([\s\S]*)$/.exec(raw)?.[1] ?? raw;
  const code = /^@(\w+)/.exec(body);
  return code && MESSAGES[code[1]] ? { ...r, original: null } : r;
};
