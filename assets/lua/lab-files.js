// What the labs share to save and open files (the digital filter lab's now; the control lab's next): the browser's download, the reading of a
// file the user chose, the refusal of one that is no text of ours, and the kind of an opened file. Opening is the user's act (the button, the
// file chosen); a file only says what to measure or simulate, it is never kept between visits and nothing from the address is ever run.
//   download(name, type, text)      saves a text as a file (a link with a Blob, the way that works on every browser)
//   withNewline(text)               the code as saved: ending in a line break
//   readText(file)                  the file's text, or { why: "big" | "binary" } for a file over MAX_BYTES or with control characters
//   kindOf(name, text)              "lua" or "json": by the name's ending, else by the first character
export const MAX_BYTES = 200000;   // bytes of a file the page reads (the labs' own limits on its text come after)

export function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const withNewline = text => (text.endsWith("\n") ? text : text + "\n");

// a text with a NUL or another control character (the escape of a terminal's colours too) but tab and the line breaks is not Lua nor JSON
export const looksBinary = text => /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text);

export async function readText(file) {
  if (file.size > MAX_BYTES) return { why: "big" };
  const text = await file.text();
  return looksBinary(text) ? { why: "binary" } : { text };
}

export function kindOf(name, text) {
  if (/\.lua$/i.test(name)) return "lua";
  if (/\.json$/i.test(name)) return "json";
  return text.trimStart().startsWith("{") ? "json" : "lua";
}
