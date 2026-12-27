// Tracked changes and comments as LaTeX, with the `changes` package: \added[id=GK]{new},
// \deleted[id=GK]{old}, \replaced[id=GK]{new}{old}, \comment[id=GK]{note} and
// \highlight[id=GK, comment={note}]{text}. Kept in the source, so they travel with git, show in
// colour in the PDF, and work for co-authors on any editor (Overleaf too). Pure.
import { encodePlain } from "./word-objects.ts";

export type MarkKind = "added" | "deleted" | "replaced" | "comment" | "highlight";

export interface Mark {
  kind: MarkKind;
  /** The whole command, from its backslash to its last brace. */
  from: number;
  to: number;
  /** The author's id (`id=GK`), if given. */
  id: string | null;
  /** A note attached with `comment={…}`, or the text of a \comment. */
  note: string | null;
  /** The first {…} argument's inside: the new text, the deleted text, the comment, the highlighted text. */
  body: [number, number];
  /** \replaced's second argument: the old text. */
  old: [number, number] | null;
}

const KINDS = "added|deleted|replaced|comment|highlight";

/** The `{…}` group opening at `open`: where it closes, or -1. */
function closeBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") i++;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
  }
  return -1;
}

/** The end of `[…]` opening at `open`, braces respected, or -1. */
function closeBracket(text: string, open: number): number {
  let depth = 0;
  for (let i = open + 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === "]" && depth === 0) return i;
  }
  return -1;
}

/** One option's value from `[a=b, comment={c}]`. */
function option(options: string, key: string): string | null {
  const m = new RegExp(`(?:^|,)\\s*${key}\\s*=\\s*`).exec(options);
  if (!m) return null;
  const start = m.index + m[0].length;
  if (options[start] === "{") {
    const end = closeBrace(options, start);
    return end < 0 ? null : options.slice(start + 1, end);
  }
  return options.slice(start).split(",")[0].trim();
}

/** Every change and comment in the text, outside % comments, in order. Nested marks inside a
 *  mark's argument are found too. */
export function scanMarks(text: string): Mark[] {
  const out: Mark[] = [];
  const re = new RegExp(`\\\\(${KINDS})(?![a-zA-Z])`, "g");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const lineStart = text.lastIndexOf("\n", m.index - 1) + 1;
    if (/(^|[^\\])%/.test(text.slice(lineStart, m.index))) continue;
    let i = m.index + m[0].length;
    while (text[i] === " ") i++;
    let options = "";
    if (text[i] === "[") {
      const end = closeBracket(text, i);
      if (end < 0) continue;
      options = text.slice(i + 1, end);
      i = end + 1;
    }
    while (text[i] === " ") i++;
    if (text[i] !== "{") continue;
    const close = closeBrace(text, i);
    if (close < 0) continue;
    const kind = m[1] as MarkKind;
    let to = close + 1;
    let old: [number, number] | null = null;
    if (kind === "replaced") {
      let j = to;
      while (text[j] === " ") j++;
      const close2 = text[j] === "{" ? closeBrace(text, j) : -1;
      if (close2 < 0) continue;
      old = [j + 1, close2];
      to = close2 + 1;
    }
    const body: [number, number] = [i + 1, close];
    out.push({
      kind, from: m.index, to, id: option(options, "id"), old, body,
      note: kind === "comment" ? text.slice(body[0], body[1]) : option(options, "comment"),
    });
  }
  return out;
}

/** What a mark becomes when accepted (or rejected): the text that stays. */
export function resolve(text: string, mark: Mark, accept: boolean): string {
  const body = text.slice(mark.body[0], mark.body[1]);
  switch (mark.kind) {
    case "added": return accept ? body : "";
    case "deleted": return accept ? "" : body;
    case "replaced": return accept ? body : text.slice(mark.old![0], mark.old![1]);
    case "comment": return "";
    case "highlight": return body;
  }
}

/** Whether the control word `a` ends with would take the start of `b` (\ldots + n is \ldotsn), or lose the space there. */
const swallows = (a: string, b: string) => /(?<!\\)(?:\\\\)*\\[A-Za-z@]+\*?$/.test(a) && (/^[A-Za-z@*[]/.test(b) || (/^[ \t]/.test(b) && !a.endsWith("*")));
/** Replacements of marks (in order, not overlapping) with "{}" where a command would swallow the letters that now follow it. */
export function joinEdits<T extends { from: number; to: number; insert: string }>(text: string, edits: T[]): T[] {
  const out: T[] = [];
  let at = 0, tail = "";
  const between = (to: number) => {
    const chunk = text.slice(at, to), last = out[out.length - 1];
    if (last && swallows(tail, chunk)) last.insert += "{}";
    tail = (tail + chunk).slice(-200);
  };
  for (const e of edits) {
    between(e.from);
    const insert = swallows(tail, e.insert) ? "{}" + e.insert : e.insert;
    out.push({ ...e, insert });
    tail = (tail + insert).slice(-200);
    at = e.to;
  }
  between(text.length);
  return out;
}

/** Every change accepted or rejected, and comments resolved; marks inside marks too. `only`
 *  limits it to some marks (one author's, say); the others stay as they are. */
export function resolveAll(text: string, accept: boolean, only?: (m: Mark) => boolean): string {
  const marks = scanMarks(text);
  const outer = marks.filter((m) => !marks.some((o) => o !== m && o.from <= m.from && o.to >= m.to));
  const edits = outer.map((m) => ({ from: m.from, to: m.to, insert: only && !only(m) ? text.slice(m.from, m.to) : resolveAll(resolve(text, m, accept), accept, only) }));
  let out = text;
  for (const e of joinEdits(text, edits).reverse()) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

const STRUCTURE = /\\(input|include|includeonly|begin|end|part|chapter|section|subsection|subsubsection|paragraph|subparagraph|item|par|printbibliography|bibliography|addbibresource|newpage|clearpage|cleardoublepage|appendix|maketitle|tableofcontents|listoffigures|listoftables)(?![a-zA-Z])/;

/** Why `text` can't go inside \added{…} or \deleted{…}, or null if it can. The `changes` marks
 *  are arguments, so a paragraph break, a file include, an environment or a heading inside one
 *  breaks the build (or reads a whole file into it), unbalanced braces cut the mark short and a
 *  % comment hides its closing brace. A single typed brace is fine (the mark is still open and
 *  the closing one follows), so callers check "braces" only for longer text. Pure. */
export function untrackableReason(text: string): "paragraph" | "structure" | "comment" | "braces" | null {
  if (/\n[ \t]*\r?\n/.test(text)) return "paragraph";
  if (STRUCTURE.test(text)) return "structure";
  if (/(^|[^\\])(\\\\)*%/.test(text)) return "comment";
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") i++;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth < 0) return "braces";
  }
  return depth === 0 ? null : "braces";
}

/** The innermost mark at `pos`, if any. */
export function markAt(marks: Mark[], pos: number): Mark | null {
  let best: Mark | null = null;
  for (const m of marks) if (pos >= m.from && pos <= m.to && (!best || m.to - m.from < best.to - best.from)) best = m;
  return best;
}

/** The \added body of `id` holding `pos` (typing there extends that insertion). */
export function addedBodyAt(marks: Mark[], pos: number, id: string): Mark | null {
  return marks.find((m) => m.kind === "added" && m.id === id && pos >= m.body[0] && pos <= m.body[1]) ?? null;
}

/** Initials for an author id: "Georgios Kiritsis" → "GK". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Me";
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase().replace(/[^A-Z0-9]/g, "") || "Me";
}

// Base xcolor names only (no dvipsnames option needed), dark enough to read on white paper:
// orange, cyan and yellow were too pale for underlined and struck-out text in the PDF.
const COLORS = ["blue", "red", "teal", "violet", "purple", "brown", "olive", "magenta"];
/** A colour for an author, the same every time. */
export function authorColor(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

/** Where a line's own text ends: before an unescaped %. */
function active(line: string): string {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") { i++; continue; }
    if (line[i] === "%") return line.slice(0, i);
  }
  return line;
}
type Line = { start: number; end: number };
/** The preamble's active text (without % comments and line ends, lines joined by \n), where each of its characters
 *  is in the file, and its lines; null without \begin{document}. Text before \begin{document} on its line counts. */
type Preamble = { text: string; at: number[]; lines: Line[]; begin: number; head: boolean };
function preambleOf(doc: string): Preamble | null {
  const lines: Line[] = [], at: number[] = [];
  let text = "";
  for (let start = 0; start <= doc.length;) {
    const nl = doc.indexOf("\n", start), end = nl < 0 ? doc.length : nl + 1;
    const own = active(doc.slice(start, nl < 0 ? doc.length : nl).replace(/\r$/, ""));
    const begin = /\\begin\s*\{document\}/.exec(own);
    const part = begin ? own.slice(0, begin.index) : own;
    for (let i = 0; i < part.length; i++) at.push(start + i);
    text += part;
    if (begin) return { text, at, lines, begin: start + begin.index, head: part.trim() !== "" };
    at.push(start + own.length);
    text += "\n";
    lines.push({ start, end });
    if (nl < 0) break;
    start = end;
  }
  return null;
}
/** The files a text reads before \begin{document} (in all of it, without one): "x.tex" of an \input, "x.sty" of a package, which may come with
 *  LaTeX itself. Commented lines do not count. */
export function preambleReads(doc: string): string[] {
  const out: string[] = [], tex = (name: string) => out.push((/\.\w+$/.test(name) ? name : name + ".tex").split("/").filter((p) => p && p !== ".").join("/"));
  const text = preambleOf(doc)?.text ?? doc.split(/\r?\n/).map(active).join("\n");
  for (const m of text.matchAll(/\\(?:input|include|subfile)\s*\{\s*([^{}]+?)\s*\}|\\input\s+([^\s{}\\]+)|\\(?:sub)?import\s*\{\s*([^{}]*?)\s*\}\s*\{\s*([^{}]+?)\s*\}|\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g)) {
    if (m[5] !== undefined) out.push(...m[5].split(",").map((n) => n.trim()).filter(Boolean).map((n) => n + ".sty"));
    else tex(m[4] !== undefined ? m[3] + "/" + m[4] : m[1] ?? m[2]);
  }
  return out;
}
/** Every text the preamble of `main` is made of besides it: what it reads, and what that reads. `read` gives a file of the project, or null. */
export function preambleParts(main: string, read: (name: string) => string | null): string[] {
  const out: string[] = [], seen = new Set<string>(), queue = preambleReads(main);
  for (let name = queue.shift(); name !== undefined && seen.size < 120; name = queue.shift()) {
    if (seen.has(name)) continue;
    seen.add(name);
    const text = read(name);
    if (text !== null) { out.push(text); queue.push(...preambleReads(text)); }
  }
  return out;
}
/** A command of the preamble that reads a file: what it needs from that file stands behind the last one. */
export const PREAMBLE_READ = /\\(?:input|include|subfile|usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}|\\(?:sub)?import\s*\{[^{}]*\}\s*\{[^{}]*\}|\\input\s+[^\s{}\\]+/g;
/** Whether a file the preamble reads loads `changes`, and whether it defines this author: LaTeX takes neither twice. */
export const loadsChanges = (text: string) => preambleReads(text).includes("changes.sty");
export const definesAuthor = (text: string, id: string) =>
  new RegExp(`\\\\definechangesauthor\\s*(\\[(?:[^\\]{}]|\\{[^{}]*\\})*\\])?\\s*\\{\\s*${id.replace(/\W/g, "\\$&")}\\s*\\}`).test(preambleOf(text)?.text ?? text.split(/\r?\n/).map(active).join("\n"));

/** Where `changes` is loaded: the whole \usepackage in the active text, its options, and whether it loads only it. */
function changesPackage(p: Preamble): { index: number; length: number; options: string | undefined; alone: boolean } | null {
  for (const m of p.text.matchAll(/\\usepackage\s*(\[[^\]]*\])?\s*\{([^}]*)\}/g)) {
    const names = m[2].split(",").map((n) => n.trim());
    if (names.includes("changes")) return { index: m.index!, length: m[0].length, options: m[1], alone: names.length === 1 };
  }
  return null;
}

/** The `final` option among a package's [options]. */
const FINAL = /(?<=[[,]\s*)final(?=\s*[,\]])/;

/** Whether the paper loads `changes` with `final` (the marks hidden in the PDF); null when it doesn't load it. */
export function changesFinal(doc: string): boolean | null {
  const p = preambleOf(doc), pkg = p && changesPackage(p);
  return pkg ? FINAL.test(pkg.options ?? "") : null;
}

/** The preamble lines the marks need: the package (with `final` to hide them in the PDF; undefined keeps it as it
 *  is) and this author. Lines are only added, whole and in the file's own line ends, and commented text doesn't
 *  count; `final` changes only the package's options. `others`: the texts the preamble reads (preambleParts). Returns the edits as [position, text, length to replace]. Pure. */
export function preambleEdits(doc: string, id: string, name: string, final?: boolean, others: readonly string[] = []): [number, string, number][] {
  const p = preambleOf(doc);
  if (!p) return [];
  const eol = doc.includes("\r\n") ? "\r\n" : "\n";
  const edits: [number, string, number][] = [];
  const pkg = changesPackage(p), elsewhere = !pkg && others.some(loadsChanges);
  const lines: string[] = [];
  if (elsewhere) { /* loaded by a file of the preamble: another line of it would be a clash of options */ } else if (!pkg) {
    // `changes` loads todonotes, which warns about a margin note column narrower than 2cm; the
    // length has to be set before the package is loaded. A paper that sets it keeps its own.
    if (!/\\marginparwidth/.test(p.text)) lines.push("\\setlength{\\marginparwidth}{2cm}");
    lines.push(`\\usepackage${final ? "[final]" : ""}{changes}`);
  } else if (final !== undefined && pkg.alone && FINAL.test(pkg.options ?? "") !== final) {
    // (with other packages in the same \usepackage, `final` would go to them too: left as it is)
    const options = pkg.index + p.text.slice(pkg.index, pkg.index + pkg.length).indexOf("[");
    if (final && !pkg.options) edits.push([p.at[pkg.index + "\\usepackage".length], "[final]", 0]);
    else if (final) edits.push([p.at[options + 1], pkg.options!.trim() === "[]" ? "final" : "final,", 0]);
    else {
      // the word and one comma next to it on its line
      const opts = pkg.options!, word = FINAL.exec(opts)!;
      let from = word.index, to = from + 5;
      const next = /^[ \t]*,/.exec(opts.slice(to)), before = /,[ \t]*$/.exec(opts.slice(0, from));
      if (next) to += next[0].length; else if (before) from -= before[0].length;
      edits.push([p.at[options + from], "", to - from]);
    }
  }
  if (![doc, ...others].some((text) => definesAuthor(text, id))) {
    let shown: string;
    try { shown = encodePlain(name.trim() || id); } catch { shown = id; }
    lines.push(`\\definechangesauthor[name={${shown}}, color=${authorColor(id)}]{${id}}`);
  }
  if (lines.length) {
    const lastEnd = (re: RegExp) => { let end = -1; for (const m of p.text.matchAll(re)) end = m.index! + m[0].length; return end; };
    // as Word mode does it (word-review.ts changesSetup): after the package, after the TUL template's settings, else
    // after the last package, else before \begin{document}; always after the whole command, also over several lines
    const after = pkg ? pkg.index + pkg.length : elsewhere ? lastEnd(PREAMBLE_READ) : [lastEnd(/\\input\s*\{\s*nastaveni\/udaje(?:\.tex)?\s*\}/g),
      lastEnd(/\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/g)].find((i) => i >= 0) ?? -1;
    const block = lines.join(eol) + eol;
    const line = after >= 0 ? p.lines.find((l) => p.at[after - 1] >= l.start && p.at[after - 1] < l.end) : undefined;
    if (line) edits.push([line.end, block, 0]);
    // on the line of \begin{document} (\documentclass{article}\begin{document}): just before it, on lines of their own
    else if (p.head) edits.push([p.begin, eol + block, 0]);
    else edits.push([p.lines.length ? p.lines[p.lines.length - 1].end : 0, block, 0]);
  }
  return edits;
}
