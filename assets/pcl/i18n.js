// The lab's two languages, English and Brazilian Portuguese. The page's <html lang> picks one: on the
// lab's pages, /power-labs/ and /filter-lab/, /assets/lang.js sets it before the page is drawn, from ?lang=, the
// visitor's last choice or the browser; the notes' pages are written in one language each.
//   tr(value): a data text, either a plain string or { en, pt } (en when pt is missing).
//   t(key, ...args): a text of the page's scripts, from STRINGS below; a function entry takes args.
//   num(text): a number as text, with U+2212 for minus; the decimal point is the course's, in both languages.
// The lab's pages are written in English; on import, this module translates the elements marked
// data-t="key" (text), data-t-title, data-t-aria (aria-label), data-t-content (a <meta>'s content) and
// data-t-href (a link's address in the other language).
export const LANG = /^pt/i.test(document.documentElement.lang) ? "pt" : "en";
export const LOCALE = LANG === "pt" ? "pt-BR" : "en";

export const tr = value =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value[LANG] ?? value.en) : value;

export const num = text => {
  const s = String(text).replace(/-(?=[0-9.])/g, "−");
  return s;
};

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const STRINGS = {
  // ---- the pages' own texts (data-t…) ----
  "gallery.page": { en: "Power labs", pt: "Power labs" },
  "gallery.description": {
    en: "Simulated power converters: open one to see its waveforms in a browser oscilloscope, with prepared steps and controller designs.",
    pt: "Conversores de potência simulados: abra um para ver suas formas de onda num osciloscópio no navegador, com degraus preparados e projetos de controlador.",
  },
  "gallery.intro": {
    en: "Simulated power converters with digital control. Open one to see its waveforms in a browser oscilloscope: " +
        "reference, input and load steps under several controller designs, with zoom, cursors, measurements and the loop gain.",
    pt: "Conversores de potência simulados, com controle digital. Abra um para ver suas formas de onda num osciloscópio no navegador: " +
        "degraus de referência, de entrada e de carga com vários projetos de controlador, com zoom, cursores, medições e o ganho de malha.",
  },
  "gallery.cards": { en: "Converters", pt: "Conversores" },
  "gallery.course": { en: "The course: the notes behind these converters →", pt: "O curso: as notas por trás destes conversores →" },
  "gallery.course.href": { en: "/en/", pt: "/pt/" },
  "gallery.footer": {
    en: "Simulated with QSPICE, Qorvo's freeware circuit simulator, under Wine. This site is not affiliated with or endorsed by Qorvo.",
    pt: "Simulado com o QSPICE, simulador de circuitos gratuito da Qorvo, sob o Wine. Este site não tem vínculo com a Qorvo nem é endossado por ela.",
  },
  "scope.page": { en: "Converter", pt: "Conversor" },
  "scope.back": { en: "← All converters", pt: "← Todos os conversores" },
  "scope.scenario": { en: "Scenario", pt: "Cenário" },
  "scope.controller": { en: "Controller", pt: "Controlador" },
  "scope.event": { en: "Event", pt: "Evento" },
  "scope.view": { en: "View", pt: "Visualização" },
  "scope.zoomIn": { en: "Zoom in", pt: "Ampliar" },
  "scope.zoomIn.title": {
    en: "Zoom in (or drag across a chart to zoom into that span, or the mouse wheel; Shift+drag pans, Shift+wheel zooms the Y axis)",
    pt: "Ampliar (ou arraste sobre um gráfico para ampliar aquele trecho, ou use a roda do mouse; Shift+arrastar desloca, Shift+roda amplia o eixo Y)",
  },
  "scope.zoomOut": { en: "Zoom out", pt: "Reduzir" },
  "scope.fit": { en: "Fit", pt: "Tudo" },
  "scope.fit.title": { en: "Whole frame (or double-click)", pt: "Quadro inteiro (ou clique duplo)" },
  "scope.bode": { en: "Bode plot", pt: "Diagrama de Bode" },
  "scope.bode.title": { en: "Show or hide the loop gain", pt: "Mostrar ou ocultar o ganho de malha" },
  "scope.bode.canvas": { en: "Bode plot of the loop gain", pt: "Diagrama de Bode do ganho de malha" },
  "scope.qspice": {
    en: "Simulated with QSPICE (Qorvo freeware) under Wine; this site is not affiliated with Qorvo.",
    pt: "Simulado com o QSPICE (gratuito, da Qorvo) sob o Wine; este site não tem vínculo com a Qorvo.",
  },
  "scope.scope": { en: "Oscilloscope", pt: "Osciloscópio" },
  "scope.measure": { en: "Measure", pt: "Medir" },
  "scope.measure.title": {
    en: "Min, max, peak-to-peak, mean and RMS of each trace, over the view or between cursors A and B",
    pt: "Mínimo, máximo, pico a pico, média e RMS de cada traço, na janela visível ou entre os cursores A e B",
  },
  "scope.cursors": { en: "Cursors A/B", pt: "Cursores A/B" },
  "scope.cursors.title": {
    en: "Two time cursors, A and B: drag them; the table shows each trace at A and B",
    pt: "Dois cursores de tempo, A e B: arraste-os; a tabela mostra cada traço em A e em B",
  },
  "scope.periods": { en: "whole periods", pt: "períodos inteiros" },
  "scope.periods.title": {
    en: "Round the measured span to whole PWM periods, so means are not biased by the ripple",
    pt: "Arredonda o trecho medido para um número inteiro de períodos do PWM, para que a ondulação não distorça as médias",
  },
  "scope.loop": { en: "Loop gain", pt: "Ganho de malha" },
  "scope.close": { en: "Close", pt: "Fechar" },
  "scope.close.title": { en: "Hide (the Bode plot button brings it back)", pt: "Ocultar (o botão Diagrama de Bode a traz de volta)" },
  "scope.form": { en: "Firmware form", pt: "Forma no firmware" },
  "scope.details": { en: "Formula, PID gains and 2p2z coefficients", pt: "Fórmula, ganhos do PID e coeficientes 2p2z" },
  "scope.simulated": { en: "Simulated", pt: "Simulados" },

  // ---- gallery ----
  "gallery.scenarios": { en: n => plural(n, "scenario", "scenarios"), pt: n => plural(n, "cenário", "cenários") },
  "gallery.open": { en: "Open →", pt: "Abrir →" },

  // ---- oscilloscope: charts ----
  "y.auto": { en: "Y auto", pt: "Y auto" },
  "y.detail": { en: "Y detail", pt: "Y detalhe" },
  "y.manual": { en: "Y manual", pt: "Y manual" },
  "y.title": {
    en: "Click to switch between auto (span of at least 20% of the signal, stable between frames) and " +
        "detail (fits the data tightly, to inspect ripple). Shift+wheel zooms this axis by hand.",
    pt: "Clique para alternar entre auto (faixa de pelo menos 20% do sinal, estável entre quadros) e " +
        "detalhe (ajustada aos dados, para examinar a ondulação). Shift+roda amplia este eixo à mão.",
  },
  "zoom.to": { en: span => `zoom to ${span}`, pt: span => `ampliar para ${span}` },
  "gate.on": { en: "on", pt: "lig" },
  "gate.off": { en: "off", pt: "desl" },
  "view.div": { en: step => `${step}/div`, pt: step => `${step}/div` },
  "view.span": { en: (a, b) => `view ${a} to ${b}`, pt: (a, b) => `janela de ${a} a ${b}` },

  // ---- measurements ----
  "measure.cursors": { en: (a, b) => `between cursors: ${a} to ${b}`, pt: (a, b) => `entre os cursores: de ${a} a ${b}` },
  "measure.window": { en: (a, b) => `visible window: ${a} to ${b}`, pt: (a, b) => `janela visível: de ${a} a ${b}` },
  "measure.periods": { en: n => plural(n, "period", "periods"), pt: n => plural(n, "período", "períodos") },
  "measure.switching": { en: f => `switching ${f}`, pt: f => `chaveamento ${f}` },
  "measure.duty": { en: d => `duty ${d}`, pt: d => `razão cíclica ${d}` },
  "measure.min": { en: "min", pt: "mín" },
  "measure.max": { en: "max", pt: "máx" },
  "measure.pp": { en: "peak-peak", pt: "pico a pico" },
  "measure.mean": { en: "mean", pt: "média" },
  "measure.rms": { en: "RMS", pt: "RMS" },

  // ---- frame info ----
  "frame.points": { en: n => `${n} points`, pt: n => `${n} pontos` },
  "frame.trigger.gate": { en: "trigger: gate rising edge", pt: "disparo: borda de subida do gate" },
  "frame.trigger.event": { en: "trigger: the event", pt: "disparo: o evento" },
  "event.controller": { en: "new controller", pt: "novo controlador" },
  "event.off": { en: "off", pt: "desligada" },
  "event.slew": { en: v => `reference slew → ${v}`, pt: v => `rampa da referência → ${v}` },
  "event.vinSlew": { en: v => `input slew → ${v}`, pt: v => `rampa da entrada → ${v}` },
  "event.load": { en: v => `load → ${v}`, pt: v => `carga → ${v}` },
  "event.vref": { en: v => `reference → ${v}`, pt: v => `referência → ${v}` },
  "event.vin": { en: v => `input → ${v}`, pt: v => `entrada → ${v}` },
  "loading": { en: "loading…", pt: "carregando…" },
  "load.failed": { en: "could not load this scenario", pt: "não foi possível carregar este cenário" },
  "not.simulated": { en: "Not simulated with this controller", pt: "Não simulado com este controlador" },

  // ---- Bode window ----
  "form.2p2z": { en: "2p2z, velocity form", pt: "2p2z, forma de velocidade" },
  "form.pid": { en: "PID, integrator clamp", pt: "PID, integrador limitado" },
  "slider.fc": { en: "Target crossover", pt: "Cruzamento desejado" },
  "slider.fz1": { en: "Zero 1", pt: "Zero 1" },
  "slider.fz2": { en: "Zero 2", pt: "Zero 2" },
  "slider.fp": { en: "Pole", pt: "Polo" },
  "pid.gains": { en: "PID gains", pt: "Ganhos do PID" },
  "pid.equivalent": { en: "PID equivalent (continuous time)", pt: "PID equivalente (tempo contínuo)" },
  "pid.as2p2z": { en: "the same as 2p2z coefficients, (b0 + b1·z⁻¹ + b2·z⁻²) / (1 + a1·z⁻¹ + a2·z⁻²)", pt: "os mesmos, como coeficientes 2p2z, (b0 + b1·z⁻¹ + b2·z⁻²) / (1 + a1·z⁻¹ + a2·z⁻²)" },
  "coefficients": { en: "2p2z coefficients, (b0 + b1·z⁻¹ + b2·z⁻²) / (1 + a1·z⁻¹ + a2·z⁻²)", pt: "Coeficientes 2p2z, (b0 + b1·z⁻¹ + b2·z⁻²) / (1 + a1·z⁻¹ + a2·z⁻²)" },
  "margin.crossover": { en: "crossover", pt: "cruzamento" },
  "margin.phase": { en: "phase margin", pt: "margem de fase" },
  "margin.gain": { en: "gain margin", pt: "margem de ganho" },
  "margin.none": { en: "no crossover", pt: "sem cruzamento" },
  "margin.at": { en: (db, f) => `${db} dB at ${f}`, pt: (db, f) => `${db} dB em ${f}` },
  "row.design": { en: "Design", pt: "Projeto" },
  "row.designSimulated": { en: "Design (simulated)", pt: "Projeto (simulado)" },
  "row.simulated": { en: "Simulated", pt: "Simulado" },
  "note.unstable": {
    en: f => "This design is unstable here: the output would oscillate" + (f ? ` at about ${f}` : "") + ". ",
    pt: f => "Este projeto é instável neste ponto: a saída oscilaria" + (f ? ` em torno de ${f}` : "") + ". ",
  },
  "note.response": {
    en: "The time response on the charts is the simulated controller's. The designs under Simulated have one; " +
        "moving the sliders shows only the frequency response.",
    pt: "A resposta no tempo nos gráficos é a do controlador simulado. Os projetos em Simulados têm uma; " +
        "mover os controles deslizantes mostra só a resposta em frequência.",
  },
  "bode.pm": { en: "PM", pt: "MF" },
  "bode.gm": { en: "GM", pt: "MG" },
  "bode.plant": { en: "plant (duty → Vout)", pt: "planta (razão cíclica → Vout)" },
  "bode.loopApplied": { en: "loop, design = simulated", pt: "malha, projeto = simulado" },
  "bode.loop": { en: "loop, design", pt: "malha, projeto" },
  "bode.loopSimulated": { en: "loop, simulated", pt: "malha, simulado" },

  // ---- the filter lab (/filter-lab/) ----
  "filter.page": { en: "Digital filters", pt: "Filtros digitais" },
  "filter.description": {
    en: "Write a digital filter in Lua and see its frequency response, measured on your own code.",
    pt: "Escreva um filtro digital em Lua e veja a resposta em frequência, medida no seu próprio código.",
  },
  "filter.cheat.contract": {
    en: "Your code defines one function, called once for every sample, and keeps its state in local variables of the file.",
    pt: "Seu código define uma função, chamada uma vez a cada amostra, e guarda o estado em variáveis locais do arquivo. O código, as funções auxiliares e os nomes dos botões são em inglês; só a página é traduzida.",
  },
  "filter.cheat.filter": {
    en: "x and the returned value are numbers, nominally from −1 to 1.",
    pt: "x e o valor devolvido são números, nominalmente de −1 a 1.",
  },
  "filter.cheat.fs": { en: "The sampling rate set on the page, in Hz.", pt: "A taxa de amostragem definida na página, em Hz." },
  "filter.cheat.f32": {
    en: "Rounds x to a 32-bit float, as a microcontroller's FPU does.",
    pt: "Arredonda x para um float de 32 bits, como faz a FPU de um microcontrolador.",
  },
  "filter.cheat.q15": {
    en: "Q15: x from −1 to 1 becomes a 16-bit integer (rounded, saturated); and back.",
    pt: "Q15: x de −1 a 1 vira um inteiro de 16 bits (arredondado, saturado); e a volta.",
  },
  "filter.cheat.sat16": { en: "Saturates an integer to −32768 … 32767.", pt: "Satura um inteiro em −32768 … 32767." },
  "filter.cheat.asr": {
    en: "Arithmetic shift to the right, which keeps the sign. Lua's >> is logical.",
    pt: "Deslocamento aritmético à direita, que mantém o sinal. O >> do Lua é lógico.",
  },
  "lab.note.example": { en: "Understand this example →", pt: "Entenda este exemplo →" },
  "lab.note.index": { en: "Digital filter notes →", pt: "Notas de filtros digitais →" },
  "filter.chip.minfs": { en: min => `Rate under ${min}: this example is not designed for it`, pt: min => `Taxa abaixo de ${min}: este exemplo não foi feito para ela` },
  "filter.chip.minfs.detail": {
    en: min => `The knobs of this example reach 18 kHz: below ${min} a shelf can sit on or past fs/2 (0/0 at fs/2, poles outside the circle), and the charts are not the equalizer's.`,
    pt: min => `Os botões deste exemplo chegam a 18 kHz: abaixo de ${min} uma prateleira pode cair em fs/2 ou além (0/0 em fs/2, polos fora do círculo), e os gráficos não são os de um equalizador.`,
  },
  "filter.example": { en: "Example", pt: "Exemplo" },
  "filter.restore": { en: "Restore example", pt: "Restaurar exemplo" },
  "filter.restore.title": {
    en: "Replace the code, the sampling rate and the reference by the example's",
    pt: "Volta o código, a taxa de amostragem e a referência para os do exemplo",
  },
  "filter.editor": { en: "Lua code of the filter", pt: "Código Lua do filtro" },
  "filter.hint": {
    en: "Tab inserts two spaces; Esc, then Tab, leaves the editor. Ctrl+Enter runs.",
    pt: "Tab insere dois espaços; Esc e depois Tab sai do editor. Ctrl+Enter roda.",
  },
  // the hint of an editor that can fill the window (the filter lab's; the control lab's takes it in its turn)
  "filter.hint.full": {
    en: "Tab inserts two spaces; Esc, then Tab, leaves the editor (Esc also leaves the full screen). Ctrl+Enter runs.",
    pt: "Tab insere dois espaços; Esc e depois Tab sai do editor (Esc também sai da tela cheia). Ctrl+Enter roda.",
  },
  "filter.fullscreen": { en: "Full screen", pt: "Tela cheia" },
  "filter.fullscreen.exit": { en: "Exit full screen", pt: "Sair da tela cheia" },
  "filter.run": { en: "Run", pt: "Rodar" },
  "filter.running": { en: "Measuring…", pt: "Medindo…" },
  "filter.loading.short": { en: "Loading…", pt: "Carregando…" },
  "filter.plots": { en: "Frequency response", pt: "Resposta em frequência" },
  "filter.fs": { en: "Sampling fs", pt: "Amostragem fs" },
  "filter.amp": { en: "Test amplitude", pt: "Amplitude do teste" },
  "filter.refB": { en: "Reference b (numerator)", pt: "Referência b (numerador)" },
  "filter.refA": { en: "Reference a (denominator)", pt: "Referência a (denominador)" },
  "filter.refHint": {
    en: "Coefficients of z⁻⁰, z⁻¹, z⁻², … separated by commas or spaces, with a dot as the decimal mark. Leave b empty for no reference; a empty means 1.",
    pt: "Coeficientes de z⁻⁰, z⁻¹, z⁻², … separados por vírgulas ou espaços, com ponto como separador decimal. Deixe b vazio para não ter referência; a vazio vale 1.",
  },
  "filter.intro": {
    en: "Write a filter in Lua, a function called for every sample. The page measures its magnitude and phase up to fs/2 on your code, in two ways.",
    pt: "Escreva um filtro em Lua, uma função chamada a cada amostra. A página mede o módulo e a fase até fs/2 no seu código, de duas maneiras.",
  },
  "filter.cheat": { en: "The contract, the helper functions and the measurements", pt: "O contrato, as funções auxiliares e as medições" },
  "filter.bar": { en: "Example and sampling rate", pt: "Exemplo e taxa de amostragem" },
  "filter.ref": { en: "Theoretical reference (optional)", pt: "Referência teórica (opcional)" },
  "filter.axis.gain": { en: "Magnitude (dB)", pt: "Módulo (dB)" },
  "filter.axis.freq": { en: "Frequency (Hz)", pt: "Frequência (Hz)" },
  "filter.readout.idle": {
    en: "Point at the magnitude or phase chart to read the values.",
    pt: "Aponte para o gráfico de módulo ou de fase para ler os valores.",
  },
  // the result strip: a short line each, the long one in the title
  "filter.chip.agree": { en: db => `Impulse and sweep agree (${db} dB)`, pt: db => `Impulso e varredura concordam (${db} dB)` },
  "filter.chip.agree.detail": {
    en: (db, deg) => `The impulse + FFT and the sweep agree within ${db} dB and ${deg}°: the filter is linear at this amplitude.`,
    pt: (db, deg) => `O impulso + FFT e a varredura concordam em ${db} dB e ${deg}°: o filtro é linear nesta amplitude.`,
  },
  "filter.chip.unstable": { en: "Output unbounded or not a number: unstable?", pt: "Saída sem limite ou não numérica: instável?" },
  "filter.chip.ref": { en: (db, deg) => `Sweep × reference: ${db} dB, ${deg}°`, pt: (db, deg) => `Varredura × referência: ${db} dB, ${deg}°` },
  "filter.chip.ref.detail": {
    en: (db, deg) => `Against the reference, the sweep is off by up to ${db} dB and ${deg}°`,
    pt: (db, deg) => `Contra a referência, a varredura erra até ${db} dB e ${deg}°`,
  },
  "filter.chip.ref.impulse": { en: (db, deg) => `; the impulse, ${db} dB and ${deg}°.`, pt: (db, deg) => `; o impulso, ${db} dB e ${deg}°.` },
  "filter.aria.gain": {
    en: (a, fa, b, fb, m, fm) => `Magnitude of the filter, measured by the sweep: ${a} dB at ${fa}, ${b} dB at ${fb}, at most ${m} dB at ${fm}.`,
    pt: (a, fa, b, fb, m, fm) => `Módulo do filtro, medido pela varredura: ${a} dB em ${fa}, ${b} dB em ${fb}, no máximo ${m} dB em ${fm}.`,
  },
  "filter.chip.stale": { en: "No new measurement: see the error", pt: "Sem nova medição: veja o erro" },
  "filter.chip.stale.detail": {
    en: "The last run did not produce a measurement, so the charts (faded) are the previous result.",
    pt: "A última rodada não produziu medição, então os gráficos (esmaecidos) são o resultado anterior.",
  },
  "filter.chip.unstable.detail": {
    en: "The output is not a number, or the impulse response grows without limit (a pole on or outside the unit circle): the charts would not mean anything, so they are not drawn.",
    pt: "A saída não é um número, ou a resposta ao impulso cresce sem limite (um polo sobre o círculo unitário ou fora dele): os gráficos não teriam sentido, então não são desenhados.",
  },
  "filter.err.timeout": {
    en: "The code took more than 2 seconds in one step, so it was stopped (an endless loop?). The engine was restarted; the last good result is still on the charts.",
    pt: "O código levou mais de 2 segundos em uma etapa e foi interrompido (um laço infinito?). O motor foi reiniciado; o último resultado bom continua nos gráficos.",
  },
  "filter.err.total": {
    en: "No single step was too slow, but the whole measurement took more than 8 seconds, so it was stopped: the filter is heavy (fewer taps, or a lower sampling rate?). The engine was restarted; the last good result is still on the charts.",
    pt: "Nenhuma etapa foi lenta demais, mas a medição inteira levou mais de 8 segundos e foi interrompida: o filtro é pesado (menos coeficientes, ou uma taxa de amostragem menor?). O motor foi reiniciado; o último resultado bom continua nos gráficos.",
  },
  "filter.err.internal": {
    en: reason => `The measurement stopped on an unexpected failure (${reason}). The engine was restarted.`,
    pt: reason => `A medição parou por uma falha inesperada (${reason}). O motor foi reiniciado.`,
  },
  "filter.chip.short": { en: "Impulse does not die out: use the sweep", pt: "Impulso não se extingue: use a varredura" },
  "filter.chip.short.detail": {
    en: "The filter passed both linearity tests, but the impulse response does not die out within the record (an integrator, a slow pole, a long delay), so its FFT is only an approximation and is not drawn: the sweep is the measurement.",
    pt: "O filtro passou nos dois testes de linearidade, mas a resposta ao impulso não se extingue dentro do registro (um integrador, um polo lento, um atraso longo), então sua FFT é só uma aproximação e não é desenhada: a varredura é a medida.",
  },
  "filter.chip.dead": { en: "Impulse below the resolution: raise the amplitude", pt: "Impulso abaixo da resolução: aumente a amplitude" },
  "filter.chip.dead.detail": {
    en: "The impulse is lost in quantization (a dead zone) while the sine sweep is not: this is a nonlinearity of the quantization. Raise the test amplitude.",
    pt: "O impulso se perde na quantização (uma zona morta) e a varredura de senoides não: é uma não linearidade da quantização. Aumente a amplitude do teste.",
  },
  "filter.chip.nonlinear": { en: "Not linear at this amplitude", pt: "Não linear nesta amplitude" },
  "filter.chip.nonlinear.detail": {
    en: "The same impulse at an eighth of the height, or at the opposite sign, does not give the same response, scaled (rounding, quantization, saturation, an absolute value): both curves are drawn. Try another amplitude.",
    pt: "O mesmo impulso com um oitavo da altura, ou com o sinal oposto, não dá a mesma resposta, em escala (arredondamento, quantização, saturação, um valor absoluto): as duas curvas são desenhadas. Experimente outra amplitude.",
  },
  "filter.chip.differ": { en: db => `Impulse ≠ sweep (up to ${db} dB): nonlinear`, pt: db => `Impulso ≠ varredura (até ${db} dB): não linear` },
  "filter.chip.differ.detail": {
    en: (db, f) => `The impulse + FFT and the sweep differ by up to ${db} dB near ${f}, although the impulse died out: the filter is not linear at this amplitude (rounding, quantization, saturation). Both curves are drawn. Try another amplitude.`,
    pt: (db, f) => `O impulso + FFT e a varredura diferem em até ${db} dB perto de ${f}, embora o impulso tenha se extinguido: o filtro não é linear nesta amplitude (arredondamento, quantização, saturação). As duas curvas são desenhadas. Experimente outra amplitude.`,
  },
  "filter.chip.dropped": {
    en: (n, lo, hi) => `${n} tone${n === 1 ? "" : "s"} did not settle (${lo} to ${hi}): left out`,
    pt: (n, lo, hi) => `${n} ${n === 1 ? "tom não assentou" : "tons não assentaram"} (${lo} a ${hi}): omitido${n === 1 ? "" : "s"}`,
  },
  "filter.cheat.limits": {
    en: "Only the base, math, string and table libraries exist (no io, os, load or require); print does nothing and warn does not exist. A call that takes more than 2 s " +
        "(or a whole measurement, more than 8 s) is stopped. Memory is limited. math.random starts over in every measurement. " +
        "Lua 5.4: integers have 64 bits, / always gives a float, // divides and rounds down, and so does asr.",
    pt: "Só existem as bibliotecas base, math, string e table (sem io, os, load nem require); print não faz nada e warn não existe. Uma chamada que passa de 2 s " +
        "(ou uma medição inteira, de 8 s) é interrompida. A memória é limitada. O math.random recomeça a cada medição. " +
        "Lua 5.4: os inteiros têm 64 bits, / sempre dá um float, // divide e arredonda para baixo, e o asr também.",
  },
  "filter.chip.zero": { en: "No output in the record: zero, or a long delay", pt: "Sem saída no registro: saída nula ou atraso longo" },
  "filter.chip.zero.detail": {
    en: "The impulse, the step and every sine give zero within the records: the output is zero (coefficients rounded to zero, say) or the delay is longer than 65536 samples.",
    pt: "O impulso, o degrau e todas as senoides dão zero dentro dos registros: a saída é nula (coeficientes arredondados para zero, por exemplo) ou o atraso é maior que 65536 amostras.",
  },
  "filter.chip.offset": { en: "Zero-input output ≠ 0: subtracted from the measurement", pt: "Saída com entrada nula ≠ 0: descontada da medida" },
  "filter.chip.offset.detail": {
    en: "With zero input the filter's output is not zero (an initial state or a DC level), so it is not strictly linear. That output is subtracted before the linearity tests and the curves; the time charts show the real output.",
    pt: "Com entrada nula a saída do filtro não é zero (um estado inicial ou um nível CC), então ele não é estritamente linear. Essa saída é descontada antes dos testes de linearidade e das curvas; os gráficos no tempo mostram a saída real.",
  },
  "filter.chip.differ.linearity": {
    en: (db, f) => `The same impulse at an eighth of the height, or at the opposite sign, does not give the same response, scaled, and the two measurements differ by up to ${db} dB near ${f}: the filter is not linear at this amplitude (rounding, quantization, saturation, an absolute value). Both curves are drawn. Try another amplitude.`,
    pt: (db, f) => `O mesmo impulso com um oitavo da altura, ou com o sinal oposto, não dá a mesma resposta, em escala, e as duas medições diferem em até ${db} dB perto de ${f}: o filtro não é linear nesta amplitude (arredondamento, quantização, saturação, um valor absoluto). As duas curvas são desenhadas. Experimente outra amplitude.`,
  },
  "filter.cheat.measures": {
    en: "The impulse + FFT measurement gives every frequency at once; the sweep measures about forty sines one by one, each after the filter has settled. " +
        "A filter is linear when the same impulse at an eighth of the height, and at the opposite sign, gives the same response, scaled; an initial state or a DC level is measured with zero input and subtracted first. " +
        "A linear filter whose impulse response dies out has the same curve in both measurements. If its response does not die out (an integrator, a slow pole, a long delay), " +
        "the impulse's FFT is not drawn and the sweep is the measurement. An instability slower than the record (a growth under about one part in 10⁵ per sample) shows up the same way, as a response that does not die out. " +
        "For a filter that is not linear (rounding, quantization, saturation) both curves are drawn and they differ; " +
        "the difference depends on the amplitude, so try another one. " +
        "The reference is the b and a you expected: its curve is drawn dashed and the largest error is shown above the charts.",
    pt: "A medição por impulso + FFT dá todas as frequências de uma vez; a varredura mede umas quarenta senoides, uma a uma, cada uma depois de o filtro assentar. " +
        "Um filtro é linear quando o mesmo impulso com um oitavo da altura, e com o sinal oposto, dá a mesma resposta, em escala; um estado inicial ou um nível CC é medido com entrada nula e descontado antes. " +
        "Num filtro linear cuja resposta ao impulso se extingue, as duas medições dão a mesma curva. Se ela não se extingue (um integrador, um polo lento, um atraso longo), " +
        "a FFT do impulso não é desenhada e a varredura é a medida. Uma instabilidade mais lenta que o registro (crescimento menor que cerca de uma parte em 10⁵ por amostra) aparece do mesmo modo, como uma resposta que não se extingue. " +
        "Num filtro que não é linear (arredondamento, quantização, saturação) as duas curvas são desenhadas e diferem; " +
        "a diferença depende da amplitude, então experimente outra. " +
        "A referência são os b e a que você esperava: sua curva é tracejada e o maior erro aparece acima dos gráficos.",
  },
  "filter.limit.chars": {
    en: (n, pasted) => `The code went over ${n} characters: ${pasted ? "it was not pasted" : "the change was undone"}.`,
    pt: (n, pasted) => `O código passou de ${n} caracteres: ${pasted ? "não foi colado" : "a alteração foi desfeita"}.`,
  },
  "filter.limit.lines": {
    en: (n, pasted) => `The code went over ${n} lines: ${pasted ? "it was not pasted" : "the change was undone"}.`,
    pt: (n, pasted) => `O código passou de ${n} linhas: ${pasted ? "não foi colado" : "a alteração foi desfeita"}.`,
  },
  "filter.limit.line": {
    en: (n, pasted) => `A line went over ${n} characters: ${pasted ? "it was not pasted" : "the change was undone"}.`,
    pt: (n, pasted) => `Uma linha passou de ${n} caracteres: ${pasted ? "não foi colado" : "a alteração foi desfeita"}.`,
  },
  "filter.store.off": { en: "Your code is not being saved in this browser (storage is blocked or full).", pt: "Seu código não está sendo guardado neste navegador (o armazenamento está bloqueado ou cheio)." },
  "filter.store.big": { en: "Your code is not being saved: the drafts are too big together.", pt: "Seu código não está sendo guardado: os rascunhos juntos são grandes demais." },
  "filter.restored": { en: "Restored ·", pt: "Restaurado ·" },
  "filter.undo": { en: "Undo", pt: "Desfazer" },
  "filter.changed": { en: "changed", pt: "alterado" },
  "filter.knobs": { en: "Controls", pt: "Controles" },
  "filter.knob.hint": { en: "Drag, wheel or arrows; double-click: initial value.", pt: "Arraste, roda ou setas; duplo clique: inicial." },
  "filter.cheat.knob": {
    en: "Makes a knob on the page and gives its current value (the initial one the first time). Call it at the top of the file, before the filter function, never inside it. At most 8 knobs; a unique name of up to 24 characters; unit up to 8 characters; scale \"lin\" (the default) or \"log\" (the minimum must be above zero). If the value, the minimum and the maximum are integers and the scale is linear, the knob moves by whole numbers and gives an integer.",
    pt: "Cria um botão na página e devolve o seu valor atual (o inicial na primeira vez). Chame no início do arquivo, antes da função do filtro, nunca dentro dela. No máximo 8 botões; um nome único de até 24 caracteres; unidade de até 8 caracteres; escala \"lin\" (a padrão) ou \"log\" (o mínimo deve ser maior que zero). Se o valor, o mínimo e o máximo são inteiros e a escala é linear, o botão anda de 1 em 1 e devolve um inteiro.",
  },
  "filter.cheat.knob.example": {
    en: 'local fc = knob("Cutoff", 1000, 20, 20000, "Hz", "log")\nlocal Q  = knob("Q", 0.707, 0.3, 10)',
    pt: 'local fc = knob("Cutoff", 1000, 20, 20000, "Hz", "log")\nlocal Q  = knob("Q", 0.707, 0.3, 10)',
  },
  "filter.chip.adjusting": { en: "Adjusting… (full measurement when you let go)", pt: "Ajustando… (medição completa ao soltar)" },
  "filter.chip.adjusting.detail": {
    en: "While a knob turns, only the impulse's FFT is measured, quickly; the sweep (faded) and the verdict come back when you let go.",
    pt: "Enquanto um botão gira, só a FFT do impulso é medida, depressa; a varredura (esmaecida) e o veredito voltam quando você solta.",
  },
  "filter.chip.dropped.detail": {
    en: (n, lo, hi) => `${n} tone${n === 1 ? "" : "s"} of the sweep, from ${lo} to ${hi}, did not settle even after sixteen records: the response is longer than the records, so ${n === 1 ? "it is" : "they are"} left out of the sweep's curve.`,
    pt: (n, lo, hi) => `${n} ${n === 1 ? "tom da varredura, de" : "tons da varredura, de"} ${lo} a ${hi}, não ${n === 1 ? "assentou" : "assentaram"} nem depois de dezesseis registros: a resposta é mais longa que os registros, então ${n === 1 ? "foi omitido" : "foram omitidos"} da curva da varredura.`,
  },
  "filter.chip.long": { en: (m, n) => `Response too long for the sweep: ${m} of ${n} tones`, pt: (m, n) => `Resposta longa demais para a varredura: ${m} de ${n} tons` },
  "filter.chip.long.detail": {
    en: (m, n) => `Only ${m} of ${n} tones of the sweep settled, so the sweep cannot follow this response; the impulse response died out within its record, and its FFT is the measurement.`,
    pt: (m, n) => `Só ${m} de ${n} tons da varredura assentaram, então a varredura não acompanha esta resposta; a resposta ao impulso se extinguiu no registro, e sua FFT é a medida.`,
  },
  "filter.chip.nomeasure": { en: (m, n) => `No reliable measurement (${m} of ${n} tones): raise the cutoff or lower fs`, pt: (m, n) => `Sem medida confiável (${m} de ${n} tons): suba o corte ou baixe fs` },
  "filter.chip.nomeasure.detail": {
    en: (m, n) => `Only ${m} of ${n} tones of the sweep settled and the impulse response does not die out within its record: the response is too long to be measured here. Raise the cutoff or the lowest frequency of the filter, or lower the sampling rate.`,
    pt: (m, n) => `Só ${m} de ${n} tons da varredura assentaram e a resposta ao impulso não se extingue no registro: a resposta é longa demais para ser medida aqui. Suba o corte ou a menor frequência do filtro, ou baixe a taxa de amostragem.`,
  },
  "filter.chip.refna": { en: "Example's reference does not apply to the changed code", pt: "A referência do exemplo não se aplica ao código alterado" },
  "filter.chip.refna.detail": {
    en: "The code does not declare exactly the knobs the example's reference is about (one is missing, another was added or a name changed), so the automatic reference is off. You can type b and a under the editor.",
    pt: "O código não declara exatamente os botões de que a referência do exemplo trata (falta um, sobrou outro ou um nome mudou), então a referência automática está desligada. Você pode digitar b e a sob o editor.",
  },
  "filter.readout.old": { en: "old", pt: "antiga" },
  "filter.chip.adjusting.hidden": {
    en: "While a knob turns, only the impulse's FFT is measured, quickly; here the impulse response does not die out (or grows), so its FFT is not drawn: the impulse's and the sweep's curves stay as they were, faded, and the dashed reference follows the knob, until you let go.",
    pt: "Enquanto um botão gira, só a FFT do impulso é medida, depressa; aqui a resposta ao impulso não se extingue (ou cresce), então sua FFT não é desenhada: as curvas do impulso e da varredura ficam como estavam, esmaecidas, e a referência tracejada acompanha o botão, até você soltar.",
  },
  "filter.state.edited": { en: "Code changed: run to measure", pt: "Código alterado: rode para medir" },
  "filter.chip.edited": { en: "Code changed: run to measure", pt: "Código alterado: rode para medir" },
  "filter.chip.edited.detail": {
    en: "The code changed while it was being measured, so that result was thrown away. Press Run (or Ctrl+Enter) to measure the code as it is; the charts (faded) are the previous result.",
    pt: "O código mudou enquanto era medido, então aquele resultado foi descartado. Aperte Rodar (ou Ctrl+Enter) para medir o código como está; os gráficos (esmaecidos) são o resultado anterior.",
  },
  "filter.chip.marginal": { en: "The output oscillates without dying out (a pole on the unit circle?)", pt: "A saída oscila sem se extinguir (polo sobre o círculo unitário?)" },
  "filter.chip.marginal.detail": {
    en: "The impulse response neither dies out nor grows: it keeps oscillating at the same size, as a pair of poles on the unit circle does. A longer record, a higher cutoff or a lower sampling rate would not change that; the sweep's tones do not settle either. Check the poles of the filter.",
    pt: "A resposta ao impulso não se extingue nem cresce: continua oscilando com o mesmo tamanho, como faz um par de polos sobre o círculo unitário. Um registro maior, um corte mais alto ou uma taxa de amostragem menor não mudam isso; os tons da varredura também não assentam. Confira os polos do filtro.",
  },
  // states
  "filter.state.loading": { en: "Loading the Lua engine…", pt: "Carregando o motor Lua…" },
  "filter.state.running": { en: "Measuring…", pt: "Medindo…" },
  "filter.state.ready": { en: time => `Ready · ${time}`, pt: time => `Pronto · ${time}` },
  "filter.state.error": { en: "Error in the code", pt: "Erro no código" },
  "filter.state.timeout": { en: "Stopped: too slow", pt: "Interrompido: lento demais" },
  "filter.state.failed": { en: "The engine did not start", pt: "O motor não iniciou" },
  // errors
  "filter.err.line": { en: n => `Error on line ${n}`, pt: n => `Erro na linha ${n}` },
  "filter.err.code": { en: "Error in the code", pt: "Erro no código" },
  "filter.err.sample": { en: n => `(while measuring, at sample ${n})`, pt: n => `(ao medir, na amostra ${n})` },
  "filter.err.lua": { en: "Lua says:", pt: "O Lua diz:" },
  "filter.err.engine": {
    en: reason => `The Lua engine could not start in this browser${reason ? ` (${reason})` : ""}. It needs WebAssembly and Web Workers.`,
    pt: reason => `O motor Lua não pôde iniciar neste navegador${reason ? ` (${reason})` : ""}. Ele precisa de WebAssembly e de Web Workers.`,
  },
  // the charts
  "filter.key.impulse": { en: "Impulse + FFT", pt: "Impulso + FFT" },
  "filter.key.sweep": { en: "Sine sweep", pt: "Varredura de senoides" },
  "filter.key.ref": { en: "Reference", pt: "Referência" },
  "filter.key.impulse.short": { en: "Impulse", pt: "Impulso" },
  "filter.key.sweep.short": { en: "Sweep", pt: "Varredura" },
  "filter.axis.phase": { en: "Phase (°)", pt: "Fase (°)" },
  "filter.axis.impulse": { en: "Impulse response", pt: "Resposta ao impulso" },
  "filter.axis.step": { en: "Step response", pt: "Resposta ao degrau" },
  "filter.axis.samples": { en: "Sample n", pt: "Amostra n" },
  "filter.cut": { en: low => `curves cut below ${low} dB`, pt: low => `curvas cortadas abaixo de ${low} dB` },
  "filter.stale": { en: "outdated: the code has an error", pt: "desatualizado: o código tem erro" },
  "filter.aria.empty": { en: "No result yet", pt: "Ainda sem resultado" },
  "filter.aria.phase": {
    en: (a, fa, b, fb) => `Phase of the filter, measured by the sweep: ${a}° at ${fa} and ${b}° at ${fb}.`,
    pt: (a, fa, b, fb) => `Fase do filtro, medida pela varredura: ${a}° em ${fa} e ${b}° em ${fb}.`,
  },
  "filter.aria.phase.cont": {
    en: (a, fa, b, fb) => `Phase of the filter, continuous (turns of 360° not folded), measured by the sweep: ${a}° at ${fa} and ${b}° at ${fb}.`,
    pt: (a, fa, b, fb) => `Fase do filtro, contínua (sem dobrar as voltas de 360°), medida pela varredura: ${a}° em ${fa} e ${b}° em ${fb}.`,
  },
  // the files
  "filter.files": { en: "Files", pt: "Arquivos" },
  "filter.saveLua": { en: "Save the code (.lua)", pt: "Salvar o código (.lua)" },
  "filter.saveDelivery": { en: "Save the delivery file", pt: "Salvar o arquivo de entrega" },
  "filter.openFile": { en: "Open a file", pt: "Abrir um arquivo" },
  "filter.file.refused.big": { en: "That file is too big for this page.", pt: "Esse arquivo é grande demais para esta página." },
  "filter.file.refused.binary": { en: "That file is not text, so it is neither Lua nor a delivery file.", pt: "Esse arquivo não é texto, então não é Lua nem um arquivo de entrega." },
  "filter.file.refused.json": { en: "That file is not JSON, so it is not a delivery file.", pt: "Esse arquivo não é JSON, então não é um arquivo de entrega." },
  "filter.file.refused.format": { en: "That file is not a delivery file of this lab.", pt: "Esse arquivo não é um arquivo de entrega deste laboratório." },
  "filter.file.refused.version": { en: "That delivery file is of a version this page does not read.", pt: "Esse arquivo de entrega é de uma versão que esta página não lê." },
  "filter.file.refused.code": { en: "The code in that file is missing or over the limits (size, lines, a line's length).", pt: "O código desse arquivo falta ou passa dos limites (tamanho, linhas, comprimento de uma linha)." },
  "filter.file.refused.settings": { en: "The sampling rate or the test amplitude in that file is not one this lab offers.", pt: "A taxa de amostragem ou a amplitude de teste desse arquivo não é das que este laboratório oferece." },
  "filter.file.refused.reference": { en: "The reference in that file is malformed.", pt: "A referência desse arquivo está malformada." },
  "filter.file.refused.result": { en: "The measured result in that file is missing or malformed.", pt: "O resultado medido desse arquivo falta ou está malformado." },
  "filter.file.opened.lua": { en: name => `Code of ${name} put in the editor and measured.`, pt: name => `Código de ${name} colocado no editor e medido.` },
  "filter.file.match": {
    en: name => `Measured again from the code in ${name}: the result is the one recorded in the file.`,
    pt: name => `Medido de novo a partir do código de ${name}: o resultado é o gravado no arquivo.`,
  },
  "filter.file.differ": {
    en: (name, list) => `Measured again from the code in ${name}: the result is not the file's (${list}).`,
    pt: (name, list) => `Medido de novo a partir do código de ${name}: o resultado não é o do arquivo (${list}).`,
  },
  "filter.file.differ.verdict": { en: "verdict", pt: "veredito" },
  "filter.file.differ.sweep": { en: "the sweep's points", pt: "os pontos da varredura" },
  "filter.file.differ.agree": { en: "the gap between the two measures", pt: "a diferença entre as duas medidas" },
  "filter.file.differ.reference": { en: "the error against the reference", pt: "o erro contra a referência" },
  "filter.file.notcomparable": {
    en: (name, list) => `Measured again from the code in ${name}, but not comparable: the page could not set what the file has (${list}).`,
    pt: (name, list) => `Medido de novo a partir do código de ${name}, mas não comparável: a página não pôde ajustar o que o arquivo tem (${list}).`,
  },
  "filter.file.knob.none": { en: name => `knob ${name} is not in the code`, pt: name => `o botão ${name} não está no código` },
  "filter.file.knob.absent": { en: (name, got) => `knob ${name}: the file has no value, the code's ${got} was used`, pt: (name, got) => `botão ${name}: o arquivo não tem valor, usou-se o ${got} do código` },
  "filter.file.knob.range": { en: (name, want, got) => `knob ${name}: the file has ${want}, the code allows ${got}`, pt: (name, want, got) => `botão ${name}: o arquivo tem ${want}, o código permite ${got}` },
  "filter.file.error": {
    en: name => `Measured again from the code in ${name}, but the measurement failed: nothing to compare.`,
    pt: name => `Medido de novo a partir do código de ${name}, mas a medição falhou: nada a comparar.`,
  },
  "filter.file.lab": { en: (was, now) => `The file was made in ${was}; this is ${now}.`, pt: (was, now) => `O arquivo foi feito em ${was}; este é ${now}.` },
  "filter.phase.label": { en: "Phase chart", pt: "Gráfico de fase" },
  "filter.phase.cont": { en: "Continuous phase", pt: "Fase contínua" },
  "filter.phase.wrap": { en: "±180°", pt: "±180°" },
  "filter.phase.fallback": { en: "phase not resolved: ±180°", pt: "fase não resolvida: em ±180°" },
  "filter.phase.fallback.long": { en: "The phase cannot be unwrapped with certainty (a delay too long for the record, or a reference whose roots are too close): shown in ±180°", pt: "A fase não pode ser desdobrada com certeza (um atraso longo demais para o registro, ou uma referência de raízes muito próximas): mostrada em ±180°" },
  "filter.aria.impulse": {
    en: (n, first) => `Impulse response, the first ${n} samples; the first one is ${first}.`,
    pt: (n, first) => `Resposta ao impulso, as primeiras ${n} amostras; a primeira vale ${first}.`,
  },
  "filter.aria.step": {
    en: (n, last) => `Step response, the first ${n} samples; the last one is ${last}.`,
    pt: (n, last) => `Resposta ao degrau, as primeiras ${n} amostras; a última vale ${last}.`,
  },

  // ---- the control lab (/control-lab/) ----
  "ctl.page": { en: "Control lab", pt: "Laboratório de controle" },
  "ctl.description": {
    en: "Write a digital controller in Lua for a switched buck converter and see its step response.",
    pt: "Escreva em Lua um controlador digital para um conversor buck chaveado e veja a resposta ao degrau.",
  },
  "ctl.intro": {
    en: "Write the controller of a synchronous buck converter in Lua, a function called at every sample of the ADC, and see the converter answer: the circuit is simulated period by period, at 200 kHz, as in the power labs.",
    pt: "Escreva em Lua o controlador de um conversor buck síncrono, uma função chamada a cada amostra do ADC, e veja o conversor responder: o circuito é simulado período a período, a 200 kHz, como nos power labs.",
  },
  "ctl.cheat": { en: "The contract, the plant and the switches", pt: "O contrato, a planta e as chaves" },
  "ctl.cheat.contract": {
    en: "Your code defines one function, called once per switching period, and keeps its state in local variables of the file. The state starts from zero in every simulation.",
    pt: "Seu código define uma função, chamada uma vez por período de chaveamento, e guarda o estado em variáveis locais do arquivo. O estado volta a zero a cada simulação.",
  },
  "ctl.cheat.control": {
    en: "ref is the reference and y what the 12-bit ADC read from V(out), both in volts. Return the duty, a number: it is saturated to 0 … 0.9 and applied in the next period, as the firmware's.",
    pt: "ref é a referência e y o que o ADC de 12 bits leu de V(out), ambos em volts. Devolva a razão cíclica, um número: ela é saturada em 0 … 0.9 e aplicada no período seguinte, como a do firmware.",
  },
  "ctl.cheat.ts": { en: "The sample time, 5 µs, and the rate, 200 kHz.", pt: "O tempo de amostragem, 5 µs, e a taxa, 200 kHz." },
  "ctl.cheat.knob": {
    en: "A knob, declared at the top of the file as in the filter lab. Turning one simulates again with the same changes of the plant.",
    pt: "Um botão, declarado no início do arquivo como no laboratório de filtros. Girar um simula de novo com as mesmas mudanças da planta.",
  },
  "ctl.cheat.plant": {
    en: "The plant is the validated buck: 24 V to 9 V, 22 µH, 47 µF, 9 Ω, with the dead times and the diodes of the netlist. At t = 0 it is in the steady state at 9 V, which holds a duty of 0.3876, and the page is stopped there. Press Play and flip the switches while the record plays: the change takes place at the start of the next sampling period after the cursor and the record is simulated again from t = 0 with it.",
    pt: "A planta é o buck validado: 24 V para 9 V, 22 µH, 47 µF, 9 Ω, com os tempos mortos e os diodos do netlist. Em t = 0 ela está em regime a 9 V, que pede razão cíclica de 0.3876, e a página fica parada ali. Toque e vire as chaves enquanto o registro toca: a mudança vale a partir do início do período de amostragem seguinte ao cursor e o registro é simulado de novo desde t = 0 com ela.",
  },
  "ctl.cheat.limits": {
    en: "Only the base, math, string and table libraries exist (no io, os, load or require), print does nothing, and a loop that never ends is stopped with an error. Lua 5.4: integers have 64 bits, / always gives a float and // divides and rounds down.",
    pt: "Existem só as bibliotecas base, math, string e table (sem io, os, load nem require), print não faz nada, e um laço que não termina é interrompido com um erro. Lua 5.4: inteiros têm 64 bits, / sempre dá um float e // divide e arredonda para baixo.",
  },
  "ctl.bar": { en: "Example and duration", pt: "Exemplo e duração" },
  "ctl.example": { en: "Example", pt: "Exemplo" },
  "ctl.duration": { en: "Duration", pt: "Duração" },
  "ctl.switches": { en: "Plant switches", pt: "Chaves da planta" },
  "ctl.sw.name.vref": { en: "Reference step", pt: "Degrau de referência" },
  "ctl.sw.name.load": { en: "Load step", pt: "Degrau de carga" },
  "ctl.sw.name.vin": { en: "Input step", pt: "Degrau de entrada" },
  "ctl.sw.name.quantize": { en: "ADC quantization", pt: "Quantização do ADC" },
  "ctl.sw.name.noise": { en: "Measurement noise", pt: "Ruído de medida" },
  "ctl.val.vref.off": { en: "9\u00a0V", pt: "9\u00a0V" },
  "ctl.val.vref.on": { en: "5\u00a0V", pt: "5\u00a0V" },
  "ctl.val.load.off": { en: "9\u00a0Ω", pt: "9\u00a0Ω" },
  "ctl.val.load.on": { en: "4.5\u00a0Ω", pt: "4.5\u00a0Ω" },
  "ctl.val.vin.off": { en: "24\u00a0V", pt: "24\u00a0V" },
  "ctl.val.vin.on": { en: "18\u00a0V", pt: "18\u00a0V" },
  "ctl.val.off": { en: "off", pt: "desl." },
  "ctl.val.on": { en: "on", pt: "lig." },
  "ctl.tip.what": { en: "What this switch does", pt: "O que esta chave faz" },
  "ctl.tip.when": { en: "It takes effect at the start of the sampling period after the cursor, and drops the changes that came later.", pt: "Vale a partir do início do período de amostragem seguinte ao cursor e descarta as mudanças que vinham depois." },
  "ctl.tip.vref": {
    en: (a, b, slew, ms) => `Moves the command of the output from ${a} V to ${b} V (and back, flipped again). The firmware does not jump: it moves the reference at ${slew} V/ms, ${ms} µs for the whole step, and the loop has to follow it.`,
    pt: (a, b, slew, ms) => `Move o comando da saída de ${a} V para ${b} V (e de volta, ao virar de novo). O firmware não dá um salto: ele move a referência a ${slew} V/ms, ${ms} µs para o degrau inteiro, e a malha tem de acompanhá-la.`,
  },
  "ctl.tip.load": {
    en: (a, b, ia, ib) => `Changes the load resistor from ${a} Ω to ${b} Ω, at once: at 9 V the output current goes from ${ia} A to ${ib} A, and V(out) dips until the loop raises the duty.`,
    pt: (a, b, ia, ib) => `Troca o resistor de carga de ${a} Ω para ${b} Ω, de uma vez: a 9 V a corrente de saída vai de ${ia} A a ${ib} A, e V(out) afunda até a malha subir a razão cíclica.`,
  },
  "ctl.tip.vin": {
    en: (a, b, slew, ms, da, db) => `Drops the input voltage from ${a} V to ${b} V, at ${slew} V/ms (${ms} ms for the whole drop). To keep 9 V the duty has to go from about ${da} to ${db}, and until it does V(out) falls.`,
    pt: (a, b, slew, ms, da, db) => `Derruba a tensão de entrada de ${a} V para ${b} V, a ${slew} V/ms (${ms} ms para a queda inteira). Para manter 9 V a razão cíclica tem de ir de cerca de ${da} a ${db}, e até ela chegar V(out) cai.`,
  },
  "ctl.tip.quantize": {
    en: (bits, levels, vfs, lsb) => `The ADC has ${bits} bits: it divides 0 … ${vfs} V of V(out) into ${levels} levels of ${lsb} mV (a reading outside that range is clamped to 0 or ${vfs} V), and the controller gets V(out) rounded to the nearest level. Off, the reading is exact.`,
    pt: (bits, levels, vfs, lsb) => `O ADC tem ${bits} bits: ele divide 0 … ${vfs} V de V(out) em ${levels} níveis de ${lsb} mV (uma leitura fora dessa faixa é limitada a 0 ou ${vfs} V), e o controlador recebe V(out) arredondado ao nível mais próximo. Desligada, a leitura é exata.`,
  },
  "ctl.tip.noise": {
    en: (mv, lsb) => `Adds to every reading a random error of ${mv} mV rms (${lsb} LSB). The seed picks the sequence: the same seed gives the same noise, so two controllers can be compared on the same noise; another seed, another sequence.`,
    pt: (mv, lsb) => `Soma a cada leitura um erro aleatório de ${mv} mV rms (${lsb} LSB). A semente escolhe a sequência: a mesma semente dá o mesmo ruído, então dois controladores podem ser comparados com o mesmo ruído; outra semente, outra sequência.`,
  },
  "ctl.flip.noroom": { en: "No record left after the cursor: move it back, or pick a longer duration.", pt: "Não resta registro depois do cursor: volte o cursor ou escolha uma duração maior." },
  "ctl.restart": { en: "Restart", pt: "Reiniciar" },
  "ctl.restart.title": { en: "Back to t = 0, with the switches in their initial state", pt: "Volta a t = 0 e devolve as chaves ao estado inicial" },
  "ctl.speed": { en: "Speed", pt: "Velocidade" },
  "ctl.seed": { en: "Noise seed", pt: "Semente do ruído" },
  "ctl.restore": { en: "Restore example", pt: "Restaurar exemplo" },
  "ctl.restore.title": { en: "Replace the code and the knobs by the example's", pt: "Volta o código e os botões para os do exemplo" },
  "ctl.editor": { en: "Lua code of the controller", pt: "Código Lua do controlador" },
  "ctl.files": { en: "Files", pt: "Arquivos" },
  "ctl.saveLua": { en: "Save the code (.lua)", pt: "Salvar o código (.lua)" },
  "ctl.saveDelivery": { en: "Save the delivery file", pt: "Salvar o arquivo de entrega" },
  "ctl.openFile": { en: "Open a file", pt: "Abrir um arquivo" },
  "ctl.file.refused.binary": { en: "That file is not text, so it is neither Lua nor a delivery file.", pt: "Esse arquivo não é texto, então não é Lua nem um arquivo de entrega." },
  "ctl.file.opened.lua": { en: name => `Code of ${name} put in the editor and simulated.`, pt: name => `Código de ${name} colocado no editor e simulado.` },
  "ctl.openDelivery": { en: "Open a delivery file", pt: "Abrir um arquivo de entrega" },
  "ctl.plots": { en: "Results", pt: "Resultados" },
  "ctl.play": { en: "Play", pt: "Tocar" },
  "ctl.pause": { en: "Pause", pt: "Pausar" },
  "ctl.scrub": { en: "Time cursor", pt: "Cursor de tempo" },
  "ctl.circuit": { en: "Circuit", pt: "Circuito" },
  "ctl.circuit.label": { en: "The buck converter at the time cursor", pt: "O conversor buck no instante do cursor" },
  "ctl.circuit.state": {
    en: (v, i, d) => `The buck converter at the time cursor: V(out) ${v}, inductor current ${i}, duty ${d}.`,
    pt: (v, i, d) => `O conversor buck no instante do cursor: V(out) ${v}, corrente no indutor ${i}, razão cíclica ${d}.`,
  },
  "ctl.running": { en: "Simulating…", pt: "Simulando…" },
  "ctl.state.loading": { en: "Loading the Lua engine…", pt: "Carregando o motor Lua…" },
  "ctl.state.running": { en: "Simulating…", pt: "Simulando…" },
  "ctl.state.ready": { en: time => `Ready · ${time}`, pt: time => `Pronto · ${time}` },
  "ctl.state.error": { en: "Error in the code", pt: "Erro no código" },
  "ctl.state.failed": { en: "The simulation failed", pt: "A simulação falhou" },
  "ctl.err.sample": { en: n => `(while simulating, at sample ${n})`, pt: n => `(ao simular, na amostra ${n})` },
  "ctl.err.internal": {
    en: reason => `The simulator stopped on a failure that is not in your code (${reason}). The engine was restarted.`,
    pt: reason => `O simulador parou por uma falha que não está no seu código (${reason}). O motor foi reiniciado.`,
  },
  "ctl.err.timeout": {
    en: (s, n) => `The simulation of ${n} periods took more than ${s} seconds, so it was stopped (a controller too slow for one sample, or a loop that never ends?). The engine was restarted; the last good result is still on the charts.`,
    pt: (s, n) => `A simulação de ${n} períodos levou mais de ${s} segundos e foi interrompida (um controlador lento demais para uma amostra, ou um laço que não termina?). O motor foi reiniciado; o último resultado bom continua nos gráficos.`,
  },
  "ctl.file.error": {
    en: name => `The code in ${name} has an error, so there are no metrics to compare with the file's.`,
    pt: name => `O código de ${name} tem um erro, então não há métricas para comparar com as do arquivo.`,
  },
  "ctl.stale": { en: "outdated: run again", pt: "desatualizado: rode de novo" },
  "ctl.saturated": { en: (lo, hi) => `saturated to ${lo} … ${hi}`, pt: (lo, hi) => `saturada em ${lo} … ${hi}` },
  "ctl.metrics.none": { en: "Play the record or move the cursor: the metrics follow it.", pt: "Toque o registro ou mova o cursor: as métricas o acompanham." },
  "ctl.change.vref": { en: v => `reference step to ${v} V`, pt: v => `degrau de referência para ${v} V` },
  "ctl.change.vin": { en: v => `input step to ${v} V`, pt: v => `degrau de entrada para ${v} V` },
  "ctl.change.load": { en: v => `load step to ${v} Ω`, pt: v => `degrau de carga para ${v} Ω` },
  "ctl.metrics.note.step": {
    en: (what, at) => `From the last step, the ${what} at ${at}, up to the cursor. Measured on V(out) at the instants the ADC samples it, without its noise; the band is ±2 % of the step.`,
    pt: (what, at) => `Do último degrau, o ${what} em ${at}, até o cursor. Medido em V(out) nos instantes em que o ADC a amostra, sem o ruído dele; a faixa é ±2 % do degrau.`,
  },
  "ctl.metrics.note.disturbance": {
    en: (what, at) => `From the last step, the ${what} at ${at}, up to the cursor. Measured on V(out) at the instants the ADC samples it, without its noise; the band is ±2 % of the reference.`,
    pt: (what, at) => `Do último degrau, o ${what} em ${at}, até o cursor. Medido em V(out) nos instantes em que o ADC a amostra, sem o ruído dele; a faixa é ±2 % da referência.`,
  },
  "ctl.metrics.note.none": { en: () => "No step yet: the error and the duty range are those of the record up to the cursor.", pt: () => "Ainda sem degrau: o erro e a faixa da razão cíclica são os do registro até o cursor." },
  "ctl.metric.overshoot": { en: "Overshoot", pt: "Sobressinal" },
  "ctl.metric.overshoot.detail": { en: "How far V(out) goes past its final value, as a percentage of the step.", pt: "Quanto V(out) passa do valor final, em porcentagem do degrau." },
  "ctl.metric.overshoot.none": { en: "Not given: the response did not settle, so there is no final value to pass.", pt: "Não informado: a resposta não acomodou, então não há valor final a ultrapassar." },
  "ctl.metric.settling": { en: "Settling time (2 %)", pt: "Tempo de acomodação (2 %)" },
  "ctl.metric.settling.detail": { en: "From the step until V(out) stays within ±2 % of the step around its final value.", pt: "Do degrau até V(out) ficar a ±2 % do degrau em torno do valor final." },
  "ctl.metric.notSettled": { en: "did not settle", pt: "não acomodou" },
  "ctl.metric.deviation": { en: "Peak deviation", pt: "Desvio máximo" },
  "ctl.metric.deviation.detail": { en: "The largest distance of V(out) from the reference after the step.", pt: "A maior distância de V(out) à referência depois do degrau." },
  "ctl.metric.recovery": { en: "Recovery time (2 %)", pt: "Tempo de recuperação (2 %)" },
  "ctl.metric.recovery.detail": { en: "From the step until V(out) stays within ±2 % of the reference.", pt: "Do degrau até V(out) ficar a ±2 % da referência." },
  "ctl.metric.error": { en: "Steady-state error", pt: "Erro em regime" },
  "ctl.metric.error.detail": { en: "Reference minus the mean of V(out) over the last 10 % of the record.", pt: "Referência menos a média de V(out) nos últimos 10 % do registro." },
  "ctl.metric.duty": { en: "Duty range (0 to 1)", pt: "Faixa da razão cíclica (0 a 1)" },
  "ctl.metric.duty.detail": { en: "The smallest and the largest duty applied after the step; the controller's request is saturated to 0 … 0.9.", pt: "A menor e a maior razão cíclica aplicadas depois do degrau; o pedido do controlador é saturado em 0 … 0.9." },
  "ctl.metric.name.kind": { en: "kind", pt: "tipo" },
  "ctl.metric.name.settled": { en: "settled", pt: "acomodou" },
  "ctl.metric.name.final": { en: "final value", pt: "valor final" },
  "ctl.metric.name.error": { en: "steady-state error", pt: "erro em regime" },
  "ctl.metric.name.overshoot": { en: "overshoot", pt: "sobressinal" },
  "ctl.metric.name.settling": { en: "settling time", pt: "tempo de acomodação" },
  "ctl.metric.name.deviation": { en: "peak deviation", pt: "desvio máximo" },
  "ctl.metric.name.dutyMin": { en: "smallest duty", pt: "menor razão cíclica" },
  "ctl.metric.name.dutyMax": { en: "largest duty", pt: "maior razão cíclica" },
  "ctl.metric.name.peakU": { en: "largest duty", pt: "maior razão cíclica" },
  "ctl.key.vout": { en: "V(out)", pt: "V(out)" },
  "ctl.key.ref": { en: "Reference", pt: "Referência" },
  "ctl.key.adc": { en: "ADC reading", pt: "Leitura do ADC" },
  "ctl.key.il": { en: "Inductor current", pt: "Corrente no indutor" },
  "ctl.key.duty": { en: "Duty applied", pt: "Razão cíclica aplicada" },
  "ctl.key.request": { en: "Duty requested", pt: "Razão cíclica pedida" },
  "ctl.axis.duty": { en: "duty (0 to 1)", pt: "razão cíclica (0 a 1)" },
  "ctl.aria.vout": {
    en: (a, b, lo, hi, total) => `Output voltage over ${total}: from ${a} V to ${b} V, between ${lo} V and ${hi} V.`,
    pt: (a, b, lo, hi, total) => `Tensão de saída em ${total}: de ${a} V a ${b} V, entre ${lo} V e ${hi} V.`,
  },
  "ctl.aria.il": { en: (lo, hi) => `Inductor current, from ${lo} A to ${hi} A.`, pt: (lo, hi) => `Corrente no indutor, de ${lo} A a ${hi} A.` },
  "ctl.aria.duty": { en: (lo, hi) => `Duty applied after the first step, from ${lo} to ${hi}.`, pt: (lo, hi) => `Razão cíclica aplicada depois do primeiro degrau, de ${lo} a ${hi}.` },
  "ctl.file.refused.big": { en: "That file is too big to be a delivery file.", pt: "Esse arquivo é grande demais para ser um arquivo de entrega." },
  "ctl.file.refused.json": { en: "That file is not JSON, so it is not a delivery file.", pt: "Esse arquivo não é JSON, então não é um arquivo de entrega." },
  "ctl.file.refused.format": { en: "That file is not a delivery file of this lab.", pt: "Esse arquivo não é um arquivo de entrega deste laboratório." },
  "ctl.file.refused.version": { en: "That delivery file is of a version this page does not read.", pt: "Esse arquivo de entrega é de uma versão que esta página não lê." },
  "ctl.file.refused.code": { en: "The code in that file is missing or too long.", pt: "O código desse arquivo falta ou é longo demais." },
  "ctl.file.refused.settings": { en: "The settings in that file are not ones this lab offers.", pt: "As configurações desse arquivo não são das que este laboratório oferece." },
  "ctl.file.refused.events": { en: "The list of changes in that file is missing or malformed.", pt: "A lista de mudanças desse arquivo falta ou está malformada." },
  "ctl.file.refused.metrics": { en: "The metrics in that file are missing or malformed.", pt: "As métricas desse arquivo faltam ou estão malformadas." },
  "ctl.file.refused.plant": { en: "That delivery file is for another plant.", pt: "Esse arquivo de entrega é de outra planta." },
  "ctl.file.match": {
    en: name => `Simulated again from the code in ${name}: the metrics are the ones recorded in the file.`,
    pt: name => `Simulado de novo a partir do código de ${name}: as métricas são as gravadas no arquivo.`,
  },
  "ctl.file.differ": {
    en: (name, list) => `Simulated again from the code in ${name}: the metrics are not the file's (${list}).`,
    pt: (name, list) => `Simulado de novo a partir do código de ${name}: as métricas não são as do arquivo (${list}).`,
  },
  "ctl.file.lab": { en: (was, now) => `The file was made in ${was}; this is ${now}.`, pt: (was, now) => `O arquivo foi feito em ${was}; este é ${now}.` },

  // ---- theme button ----
  "theme.auto": { en: "Theme: auto", pt: "Tema: automático" },
  "theme.light": { en: "Theme: light", pt: "Tema: claro" },
  "theme.dark": { en: "Theme: dark", pt: "Tema: escuro" },
};

export function t(key, ...args) {
  const entry = STRINGS[key];
  if (!entry) return key;
  const text = entry[LANG] ?? entry.en;
  return typeof text === "function" ? text(...args) : text;
}

// The page's own texts, written in English in its HTML.
if (LANG !== "en") {
  const ATTRIBUTES = { t: null, tTitle: "title", tAria: "aria-label", tContent: "content", tHref: "href" };
  for (const [key, attribute] of Object.entries(ATTRIBUTES)) {
    const name = "data-" + key.replace(/[A-Z]/g, c => "-" + c.toLowerCase());
    for (const element of document.querySelectorAll(`[${name}]`)) {
      const text = t(element.dataset[key]);
      if (attribute) element.setAttribute(attribute, text);
      else element.textContent = text;
    }
  }
  document.documentElement.classList.remove("i18n-pending");
}
