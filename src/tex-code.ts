// WORD-WYSIWYG-001: \verb|code| and \lstinline|code| inside a sentence, as the PDF prints them, in typewriter letters.
// Pure: it only reads. What a setting could change in a way this module does not know is not certain, and the caller keeps the box.
const COMMAND = /^\\(verb|lstinline)(?![A-Za-z@])/u;
/** Keys of listings that change nothing on code inside a sentence. */
const NEUTRAL = /^(?:numbers|numberstyle|numbersep|numberfirstline|numberblanklines|stepnumber|firstnumber|frame|framesep|framerule|framexleftmargin|framexrightmargin|framextopmargin|framexbottommargin|frameround|rulecolor|rulesep|rulesepcolor|backgroundcolor|captionpos|caption|abovecaptionskip|belowcaptionskip|label|name|title|float|floatplacement|xleftmargin|xrightmargin|aboveskip|belowskip|linewidth|resetmargins|breakindent|breakautoindent|postbreak|prebreak|tabsize|showstringspaces|showlines|extendedchars|inputencoding|columns|flexiblecolumns|fullflexible|keepspaces|gobble|commentstyle|stringstyle|lineskip|emptylines|nolol)$/u;
const SIZES = ["normalsize", "small", "footnotesize"] as const;
export type CodeSize = typeof SIZES[number];
/** `ends`: behind which characters listings lets a line end (breaklines); \verb is never divided. */
export type Code = { text: string; end: number; command: "verb" | "lstinline"; size: CodeSize; ends?: number[] };
/** What listings prints as one piece: a name, a space, signs with the digits among them; ) ends a piece. */
const PIECE = /[A-Za-z@$_][\w@$]*| |[^A-Za-z@$_ )]*\)|[^A-Za-z@$_ )]+/gu;

type Options = Map<string, string>;
let options: Options | null = new Map(), upright = false, seen = "";
/** Grows when the settings change: what was read with the old ones is no longer true. */
export let codeVersion = 0;
/** Does the PDF of pdfLaTeX print ' in code as it is written (the package upquote)? */
export const uprightQuotes = () => upright;
/** Reads \lstset of the paper from its files. A setting written twice in different ways is not certain. */
export function setCode(texts: readonly string[]) {
  const all = [...new Set(texts)].map(t => t.replace(/(^|[^\\])%[^\n]*/gu, "$1")).join("\n"), styles = new Map<string, Options | null>();
  for (const m of all.matchAll(/\\lstdefinestyle\s*\{([^{}]*)\}\s*(?=\{)/gu)) { const at = m.index + m[0].length, end = groupEnd(all, at); styles.set(m[1].trim(), end < 0 || styles.has(m[1].trim()) ? null : keysOf(all.slice(at + 1, end - 1), styles)); }
  let next: Options | null = /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^{}]*\blistings(?:utf8)?\b[^{}]*\}/u.test(all) && !/\\lstMakeShortInline|\\(?:re)?newcommand\*?\s*\{?\s*\\lstinline/u.test(all) ? new Map() : null;
  for (const m of all.matchAll(/\\lstset\s*(?=\{)/gu)) {
    const at = m.index + m[0].length, end = groupEnd(all, at), found = end < 0 ? null : keysOf(all.slice(at + 1, end - 1), styles);
    if (!found) { next = null; break; }
    for (const [key, value] of found) next?.set(key, next.has(key) && next.get(key) !== value ? "\\?" : value);
  }
  const quotes = /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^{}]*\bupquote\b[^{}]*\}/u.test(all), now = JSON.stringify([next && [...next], quotes]);
  if (now === seen) return;
  seen = now; options = next; upright = quotes; codeVersion++;
}
/** End of the group that starts at `at`, or -1. */
function groupEnd(text: string, at: number): number {
  if (text[at] !== "{") return -1;
  for (let i = at, depth = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") depth++;
    else if (text[i] === "}" && !--depth) return i + 1;
  }
  return -1;
}
/** key=value of listings; a style stands for its own keys. Null when it cannot be read. */
function keysOf(text: string, styles: ReadonlyMap<string, Options | null>): Options | null {
  const out: Options = new Map();
  let depth = 0, from = 0;
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === "\\") { i++; continue; }
    if (text[i] === "{") depth++; else if (text[i] === "}") depth--;
    if (i < text.length && (text[i] !== "," || depth)) continue;
    const one = text.slice(from, i).trim(), eq = one.indexOf("=");
    from = i + 1;
    if (!one) continue;
    const key = (eq < 0 ? one : one.slice(0, eq)).trim(), value = eq < 0 ? "true" : one.slice(eq + 1).trim().replace(/^\{([^{}]*)\}$/u, "$1").trim();
    if (key !== "style") { out.set(key, value); continue; }
    const style = styles.get(value);
    if (!style) return null;
    for (const [k, v] of style) out.set(k, v);
  }
  return depth ? null : out;
}

/** The code that stands at `at`, or null when there is none or when the PDF may print it in another way. */
export function codeAt(source: string, at: number): Code | null {
  const command = COMMAND.exec(source.slice(at, at + 12))?.[1] as Code["command"] | undefined;
  if (!command) return null;
  let from = at + command.length + 1, set = options;
  if (command === "verb") {
    const to = /[^A-Za-z\s*]/u.test(source[from] ?? " ") ? source.indexOf(source[from], from + 1) : -1, text = source.slice(from + 1, to);
    return to < 0 || !text || /[\n\t]/u.test(text) ? null : { text, end: to + 1, command, size: "normalsize" };
  }
  if (source[from] === "[") {
    const close = source.indexOf("]", from), own = close < 0 || !set ? null : keysOf(source.slice(from + 1, close), new Map());
    if (!own) return null;
    set = new Map([...set!, ...own]); from = close + 1;
  }
  const open = source[from] ?? " ", to = open === "{" ? groupEnd(source, from) - 1 : /[^A-Za-z\s*{}[\]\\%#]/u.test(open) ? source.indexOf(open, from + 1) : -1, text = source.slice(from + 1, to);
  // Signs that TeX reads before listings does, letters outside ASCII and quotes are printed in other ways.
  if (!set || to < from || !/^[\x20-\x7e]+$/u.test(text) || /['`]/u.test(text) || open === "{" && /[\\{}%#]/u.test(text)) return null;
  // Without a typewriter font the letters stand in columns of their own.
  const font = /^\\ttfamily\s*(?:\\([A-Za-z]+)\s*)?$|^\\([A-Za-z]+)\s*\\ttfamily\s*$/u.exec(set.get("basicstyle") ?? ""), size = (font?.[1] ?? font?.[2] ?? "normalsize") as CodeSize;
  if (!font || !SIZES.includes(size)) return null;
  for (const [key, value] of set) {
    if (key === "basicstyle" || NEUTRAL.test(key) || /^show(?:spaces|tabs)$/u.test(key) && value === "false") continue;
    if (key === "breaklines" || key === "breakatwhitespace") { if (value !== "true" && value !== "false") return null; continue; }
    // Words of a programming language have a look of their own; a name with _ or with a digit is not one of them.
    if (/^(?:language|keywordstyle|alsoletter|otherkeywords|(?:more|delete)?(?:keywords|emph)|emphstyle|identifierstyle)$/u.test(key)) { if (key === "identifierstyle" || !/^(?=\w*[_\d])[A-Za-z]\w*$/u.test(text)) return null; continue; }
    // literate prints other signs for those it names: a name of plain letters is safe when it names none of them.
    if (key === "literate") { if (!/^\w+$/u.test(text) || /\{\w+\}\s*\{/u.test(value)) return null; continue; }
    return null;
  }
  // With breaklines listings loses a space that stands behind ).
  if (set.get("breaklines") === "true" && text.includes(") ")) return null;
  const ends = set.get("breaklines") === "true" ? [...text.matchAll(PIECE)].map(m => m.index + m[0].length).filter(e => set.get("breakatwhitespace") !== "true" || text[e - 1] === " ") : [];
  return { text, end: to + 1, command, size, ...ends.length ? { ends } : {} };
}
