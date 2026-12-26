// M9, "from the digital twin to the kit": the C file that the student downloads, compiles and runs on a computer. One file, C99 and its standard library alone: the ready speed PI and
// position cascade (the ones of the Lua examples, m9-sim.js), the inputs of m9-vectors.js, and a main() that prints the commands as compareC reads them. No board, no pin, no clock.
//
// The page never compiles nor runs C, and nobody else does it for the student: this module only writes a text, and compareC (m9-vectors.js) only reads numbers. Nothing here ships a binary.
//
// For the page:
//   cExample({ Kp, Ki, Kpos }) → { name, type, text }     the file to download (new Blob([text], { type })). The three gains are needed, each a number above 0 that a 32-bit float can hold;
//                                                         anything else throws, "0.043" as a text too. Give the gains of the Lua that will be compared: others are refused by compareC ("gains")
//   COMMANDS → [{ system, build, run }]                   what the student types in a terminal; the run writes OUTPUT_NAME, to be pasted or opened in the page. In both languages
//   studentPartOf(text) → string | null                   the controller alone, between the file's two marks: what m9-session.js saveC keeps as the source (the whole file is longer than its MAX_CODE).
//                                                         null: not one pair of marks
//   then, for each kind that the student did ("speed", "position"), over a new state for each vector:
//     lua[v.id] = runVector(v, controller) for v of vectorsOf(kind);   compareC(lua, printed, { gains, kind })
//     right only if ok && same. If covered is false the vectors did not reach both limits: say that the anti-windup was not looked at
// For the professor: m9-delivery.js verify() makes the Lua's side again and compares it with the text that was delivered. That the text came from the delivered source is the student's word
// ("c-test" in its `word`): to look at it, read the source, paste it between the marks of a new cExample() of the same gains, and compile it on a computer kept for that. Never on a server
// of the site: a C program can do anything that its user can.
//
// A right result says that the C does the Lua's sums. It does not say that a motor may run with it.
import { PIECE, RAD_PER_COUNT, RATE, VECTORS, VECTOR_MAGIC, VECTOR_SET, WMAX } from "./m9-vectors.js";

export const EXAMPLE_VERSION = 1, EXAMPLE_NAME = "m9-c-example.c", OUTPUT_NAME = "m9-c-example.txt";
export const COMMANDS = Object.freeze([
  Object.freeze({ system: "Linux, macOS", build: "cc -std=c99 -O2 -o m9-c-example m9-c-example.c", run: `./m9-c-example > ${OUTPUT_NAME}` }),
  Object.freeze({ system: "Windows (cmd, MinGW)", build: "gcc -std=c99 -O2 -o m9-c-example.exe m9-c-example.c", run: `m9-c-example.exe > ${OUTPUT_NAME}` }),
]);
const NAMES = ["Kp", "Ki", "Kpos"], BEGIN = "/* ==== YOUR CONTROLLER: from here ==== */", END = "/* ==== YOUR CONTROLLER: to here ==== */";
const wrong = why => new Error(`m9-c-example: ${why}`);

// The shortest decimal that is the same 32-bit float, as a C literal
export function floatC(v) {
  const f = Math.fround(v);
  if (typeof v !== "number" || !Number.isFinite(f)) throw new Error(`${v} is not a float`);
  for (let p = 1; p <= 9; p++) { const d = Number(f.toPrecision(p)); if (Math.fround(d) === f) { const s = String(d); return `${/[.e]/.test(s) ? s : `${s}.0`}f`; } }
  throw new Error(`no decimal for ${v}`);
}

const name = id => id.replaceAll("-", "_");
const rows = (items, each) => Array.from({ length: Math.ceil(items.length / each) }, (_, i) => `    ${items.slice(each * i, each * (i + 1)).join(", ")},`).join("\n");
function tableOf(v) {
  const refs = Array.from({ length: v.n / PIECE }, (_, i) => v.ref[PIECE * i]), counts = Array.from(v.count);
  if (v.ref.some((r, k) => r !== refs[Math.floor(k / PIECE)] || Math.fround(r) !== r) || counts.some(c => !Number.isInteger(c) || Math.abs(c) > 32767)) throw wrong(`the inputs of ${v.id} do not fit in the C's types`);
  return `static const float ref_${name(v.id)}[] = {\n${rows(refs.map(floatC), 8)}\n};\nstatic const short count_${name(v.id)}[] = {\n${rows(counts.map(String), 20)}\n};`;
}

export function cExample(gains) {
  for (const k of NAMES) if (typeof gains?.[k] !== "number" || !(Math.fround(gains[k]) > 0) || !Number.isFinite(Math.fround(gains[k]))) throw wrong(`${k} is a number above 0 that a 32-bit float can hold`);
  const samples = VECTORS[0].n, linux = COMMANDS[0];
  if (VECTORS.some(v => v.n !== samples)) throw wrong("the vectors have different lengths");
  const text = `/* M9, from the digital twin to the kit: your controller in C against your controller in Lua, on your computer.

   1. In a terminal, in the folder of this file, compile it and run it:
          ${linux.build}
          ${linux.run}
      Do not add -ffast-math: with it, the compiler supposes that nan and inf do not happen, and they would not be printed.
   2. Paste the whole of ${OUTPUT_NAME} in the page. It runs your Lua over the same inputs and compares the two, sample by sample.

   This program only does sums and prints numbers. It is C99, with the standard library alone, and needs no board.
   A good result says that your C does the sums of your Lua. It does not say that a motor may run with it.

   The names in your Lua code, and here:
     ref              ref      the reference: rad/s in the speed loop, rad in the position loop
     analogRead(A0)   angle    the output shaft's angle, rad
     analogRead(A1)   speed    the output shaft's speed, rad/s
     Ts               TS       the time between two samples, s
     pwmWrite(u)      return u the command, from -1 to 1 */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

${BEGIN}
/* Change the gains, or write your own code in the functions: keep their names. In C, 0.5f is a number of the type float. */
#define TS (1.0f / ${floatC(RATE)})
#define WMAX ${floatC(WMAX)}                   /* rad/s: the largest speed the position loop asks for */

struct gains { float Kp, Ki, Kpos; };
static struct gains gains = {        /* the same numbers as in your Lua */
    .Kp = ${floatC(gains.Kp)},
    .Ki = ${floatC(gains.Ki)},
    .Kpos = ${floatC(gains.Kpos)},                    /* only the position cascade uses it */
};

static float integ;                  /* the integrator's state. It keeps its value from one sample to the next */

static void controller_reset(void)   /* before each vector: the state goes to 0 */
{
    integ = 0.0f;
}

static float speed_pi(float ref, float speed)
{
    float e = ref - speed;                             /* the error */
    float u = gains.Kp * e + integ;

    if (u > 1.0f) {                                    /* the limit, on one side... */
        u = 1.0f;
        if (e < 0.0f) integ = integ + gains.Ki * TS * e;   /* anti-windup: only errors that bring u back */
    } else if (u < -1.0f) {                            /* ...and on the other */
        u = -1.0f;
        if (e > 0.0f) integ = integ + gains.Ki * TS * e;
    } else {
        integ = integ + gains.Ki * TS * e;             /* the integrator adds up the error */
    }
    return u;
}

static float speed_control(float ref, float angle, float speed)
{
    (void)angle;                                       /* a speed loop does not use the angle */
    return speed_pi(ref, speed);
}

static float position_control(float ref, float angle, float speed)
{
    float wref = gains.Kpos * (ref - angle);           /* the angle's error asks for a speed */

    if (wref > WMAX) wref = WMAX;
    if (wref < -WMAX) wref = -WMAX;
    return speed_pi(wref, speed);
}
${END}

/* ---- From here on, do not change: the inputs, the same as the page's, and the printing ---- */
#define RATE ${floatC(RATE)}
#define RAD_PER_COUNT ${floatC(RAD_PER_COUNT)}
#define SAMPLES ${samples}
#define PIECE ${PIECE}                     /* one reference for each this many samples */

#if defined(__FINITE_MATH_ONLY__) && __FINITE_MATH_ONLY__
#error "Compile without -ffast-math, -Ofast or -ffinite-math-only: they hide nan and inf"
#endif
typedef char a_float_has_32_bits[sizeof(float) == 4 ? 1 : -1];

struct vector { const char *id; int position; const float *ref; const short *count; };
${VECTORS.map(tableOf).join("\n")}
static const struct vector vectors[] = {
${VECTORS.map(v => `    { "${v.id}", ${v.kind === "position" ? 1 : 0}, ref_${name(v.id)}, count_${name(v.id)} },`).join("\n")}
};

/* nan and inf by name, and not by printf's own words: every computer writes them the same way */
static void print_command(float u)
{
    if (isnan(u)) { fputs("nan", stdout); return; }
    if (isinf(u)) { fputs(signbit(u) ? "-inf" : "inf", stdout); return; }
    if (u > 1.0f) u = 1.0f;                            /* the PWM's own limit, as pwmWrite's */
    if (u < -1.0f) u = -1.0f;
    printf("%.9g", (double)u);                         /* nine digits: the same float when read back */
}

static void print_gain(const char *label, float value)
{
    char text[32];
    int digits;

    for (digits = 1; digits <= 9; digits++) {
        snprintf(text, sizeof text, "%.*g", digits, (double)value);
        if (strtof(text, NULL) == value) break;
    }
    printf(" %s=%s", label, text);
}

int main(void)
{
    const size_t count = sizeof vectors / sizeof vectors[0];
    size_t i;
    int k;

    printf("${VECTOR_MAGIC}\\n# source: m9-c-example ${EXAMPLE_VERSION} (a computer)\\n# gains:");
    print_gain("Kp", gains.Kp);
    print_gain("Ki", gains.Ki);
    print_gain("Kpos", gains.Kpos);
    printf("\\n# set: ${VECTOR_SET}\\n");
    for (i = 0; i < count; i++) {
        const struct vector *v = &vectors[i];

        controller_reset();
        printf("# vector: %s %d\\n", v->id, SAMPLES);
        for (k = 0; k < SAMPLES; k++) {
            const int now = v->count[k], before = k > 0 ? v->count[k - 1] : 0;
            const float ref = v->ref[k / PIECE], angle = (float)now * RAD_PER_COUNT, speed = (float)(now - before) * (RAD_PER_COUNT * RATE);
            const float u = v->position ? position_control(ref, angle, speed) : speed_control(ref, angle, speed);

            print_command(u);
            putchar(k % 8 == 7 || k + 1 == SAMPLES ? '\\n' : ' ');
        }
    }
    printf("# end n=%lu\\n", (unsigned long)count * SAMPLES);
    return fflush(stdout) != 0 || ferror(stdout) ? EXIT_FAILURE : EXIT_SUCCESS;
}
`;
  return { name: EXAMPLE_NAME, type: "text/x-csrc;charset=utf-8", text };
}

export function studentPartOf(text) {
  if (typeof text !== "string") return null;
  const lines = text.replaceAll("\r\n", "\n").split("\n"), only = mark => { const at = lines.findIndex(l => l.trim() === mark); return lines.findIndex((l, i) => i > at && l.trim() === mark) < 0 ? at : -1; };
  const from = only(BEGIN), to = only(END);
  return from < 0 || to < from ? null : `${lines.slice(from + 1, to).join("\n").trim()}\n`;
}
