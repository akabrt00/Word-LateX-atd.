// WORD-WYSIWYG-001: a picture placed by \includegraphics alone in a paragraph, without a figure. Pure: what the source and the head
// of the file say about its size. Null = the size in the PDF is not known for certain, and the page keeps the grey box.
import { mask, type Rules } from "./word-paper.ts";
import { pathOk } from "./word-foreign.ts";

/** `place`: a line of a paragraph (`text`), one without an indent, one in the middle, or \centerline, which begins no paragraph. */
export type LockedPicture = { path: string; options: string; place: "text" | "flush" | "center" | "line" };
/** Pixels and, when the engines read it from the file as well, how many of them are in an inch. */
export type PictureFile = { width: number; height: number; dpi: number | null };

const PICTURE = /^((?:\\(?:noindent|centering|leavevmode)(?![A-Za-z@])(?:\{\})?\s*)*)\\includegraphics\s*(?:\[([^[\]]*)\]\s*)?\{([^{}]+)\}\s*(\\par(?![A-Za-z@]))?\s*$/u;
/** The picture that is all a paragraph has; a \label behind it prints nothing. */
export function readPicture(source: string, rules: Rules): LockedPicture | null {
  if (source.length > 2000 || !source.includes("\\includegraphics") || ["includegraphics", "centering", "centerline", "noindent", "leavevmode", "par"].some(n => rules.redefined.has(n) || rules.denied.has(n))) return null;
  // The mask has % and spaces for a comment; what it hides elsewhere can not be a part of a picture.
  const m = mask(source, rules.verbatim), text = m.replace(/%[ \t]*(?=\n|$)/gu, " ").replace(/\\label\{[^{}]*\}\s*$/u, "").trim();
  if (/\n[ \t]*\n/u.test(m)) return null;
  const line = /^\\centerline\s*\{([\s\S]*)\}$/u.exec(text), group = line ? null : /^\{([\s\S]*)\}$/u.exec(text), found = PICTURE.exec((line ?? group)?.[1].trim() ?? text);
  if (!found || line && (found[1] || found[4])) return null;
  const [, before, options = "", path, ends] = found;
  if (!pathOk(path) || !source.includes(`{${path}}`)) return null;
  const centered = before.includes("\\centering");
  // \centering holds for the paragraph that ends while it does: a group closed too early leaves only its missing indent.
  return { path, options, place: line ? "line" : centered ? group && !ends ? "flush" : "center" : before.includes("\\noindent") ? "flush" : "text" };
}

const int = (b: ArrayLike<number>, at: number, n: number) => { let out = 0; for (let i = 0; i < n; i++) out = out * 256 + (b[at + i] ?? 0); return out; };
const word = (b: ArrayLike<number>, at: number, text: string) => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
/** The head of a PNG or JPEG. Both engines take 72 pixels for an inch when the file does not say. */
export function pictureFile(b: ArrayLike<number>, engine: "xetex" | "pdftex"): PictureFile | null {
  const own = (x: number, y: number, inch: number): number | null => { const dpi = x * inch; return x !== y ? null : engine === "xetex" ? dpi : inch === 1 ? x : inch < 1 ? Math.round(dpi) : Math.floor(dpi); };
  if (word(b, 1, "PNG\r\n") && word(b, 12, "IHDR")) {
    let dpi: number | null = 72;
    for (let at = 8; at + 12 <= b.length && !word(b, at + 4, "IDAT"); at += 12 + int(b, at, 4)) if (word(b, at + 4, "pHYs")) dpi = b[at + 16] === 1 ? own(int(b, at + 8, 4), int(b, at + 12, 4), .0254) : 72;
    return sized(int(b, 16, 4), int(b, 20, 4), dpi);
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let dpi: number | null = 72, said = false;
  for (let at = 2; at + 4 <= b.length;) {
    if (b[at] !== 0xff) return null;
    const mark = b[at + 1];
    if (mark === 0xff) { at++; continue; }
    // SOF0–SOF15 without DHT, JPG and DAC: how many lines and columns the picture has.
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return sized(int(b, at + 7, 2), int(b, at + 5, 2), dpi);
    if (mark === 0xe0 && word(b, at + 4, "JFIF\0")) { said = true; const unit = b[at + 11], x = int(b, at + 12, 2); dpi = unit ? own(x, int(b, at + 14, 2), unit === 2 ? 2.54 : 1) : 72; }
    // What a camera wrote is read otherwise by every engine.
    else if (mark === 0xe1 && !said && word(b, at + 4, "Exif")) dpi = null;
    at += 2 + int(b, at + 2, 2);
  }
  return null;
}
const sized = (width: number, height: number, dpi: number | null): PictureFile | null => width > 0 && height > 0 ? { width, height, dpi: dpi !== null && dpi >= 20 ? dpi : null } : null;

/** Lengths in \includegraphics, pt. `line`: \linewidth, narrower than the text in a quotation. */
export type PictureRoom = { textWidth: number; textHeight: number; line: number };
/** The size graphicx gives the picture, pt. */
export function pictureSize(options: string, file: PictureFile, room: PictureRoom, lengthOf: (text: string, width: number) => number | null): { width: number; height: number } | null {
  const set = new Map<string, string>();
  for (const part of options.split(",")) {
    const m = /^\s*(width|height|totalheight|scale|keepaspectratio)\s*(?:=\s*(.*?)\s*)?$/su.exec(part);
    if (!m) { if (part.trim()) return null; continue; }
    if (set.has(m[1])) return null;
    set.set(m[1], m[2] ?? "true");
  }
  const high = set.get("height") ?? set.get("totalheight"), wide = set.get("width"), scale = set.get("scale"), keep = set.get("keepaspectratio") ?? "false";
  if (set.has("height") && set.has("totalheight") || scale !== undefined && (wide ?? high) !== undefined || !/^(?:true|false)$/u.test(keep)) return null;
  const length = (text: string) => { const tall = /^(\d*[.,]?\d*)\s*\\textheight$/u.exec(text); return tall ? (tall[1] ? Number(tall[1].replace(",", ".")) : 1) * room.textHeight : lengthOf(text, /\\linewidth/u.test(text) ? room.line : room.textWidth); };
  const w = wide === undefined ? null : length(wide), h = high === undefined ? null : length(high), ratio = file.width / file.height;
  if (wide !== undefined && !w || high !== undefined && !h) return null;
  if (w && h) return keep === "false" ? { width: w, height: h } : ratio * h < w ? { width: ratio * h, height: h } : { width: w, height: w / ratio };
  if (w) return { width: w, height: w / ratio };
  if (h) return { width: h * ratio, height: h };
  if (!file.dpi || scale !== undefined && !/^(?:\d+[.]?\d*|[.]\d+)$/u.test(scale)) return null;
  const by = 72.27 / file.dpi * Number(scale ?? 1);
  return by > 0 ? { width: file.width * by, height: file.height * by } : null;
}
