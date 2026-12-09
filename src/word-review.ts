// WORD-REV-001: comments and tracked changes of the `changes` package in Word mode. Pure: no DOM, no editor.
// \added and \highlight are marks on the text (the text inside stays editable); \deleted, \replaced and \comment
// are atoms that can only be kept, accepted, rejected or resolved whole. The source is the authority: every mark
// is read back exactly as it was written, otherwise the paragraph stays protected as before.
import { authorColor, initials, resolve, scanMarks, type MarkKind } from "./trackmarkup.ts";
import { decodePlain, encodePlain } from "./word-objects.ts";

export type ReviewMarkName = "added" | "highlight";
export const REVIEW_MARKS: readonly ReviewMarkName[] = ["added", "highlight"];
export type ReviewAtom = { kind: "deleted" | "replaced" | "comment"; id: string | null; note: string | null; body: string; old: string | null };

/** The options of a review mark as written: nothing, or one `[…]` on one line with balanced braces and no comment. */
export function reviewOptionsOk(options: string): boolean {
  if (options === "") return true;
  if (!/^\[[^\n\r]*\]$/u.test(options) || options.length > 2000) return false;
  let depth = 0;
  for (let i = 1; i < options.length - 1; i++) {
    const c = options[i];
    if (c === "\\") { i++; continue; }
    if (c === "%") return false;
    if (c === "{") depth++;
    else if (c === "}" && --depth < 0) return false;
    else if (c === "]" && depth === 0) return false;
  }
  return depth === 0;
}
/** `id=…` and `comment={…}` of the options, as the `changes` package reads them. */
export function optionsInfo(options: string): { id: string | null; note: string | null } {
  const mark = scanMarks(`\\highlight${options}{x}`)[0];
  return { id: mark?.id ?? null, note: mark?.note ?? null };
}
/** One \deleted, \replaced or \comment that is exactly `source` (nothing before or after it). */
export function reviewAtom(source: string): ReviewAtom | null {
  if (!/^\\(?:deleted|replaced|comment)(?![A-Za-z@])/u.test(source)) return null;
  const mark = scanMarks(source)[0];
  if (!mark || mark.from !== 0 || mark.to !== source.length || !["deleted", "replaced", "comment"].includes(mark.kind)) return null;
  return { kind: mark.kind as ReviewAtom["kind"], id: mark.id, note: mark.note, body: source.slice(mark.body[0], mark.body[1]), old: mark.old ? source.slice(mark.old[0], mark.old[1]) : null };
}
/** A note as the reader sees it: plain text when it is plain, the LaTeX otherwise. */
export const shownNote = (note: string | null) => note === null ? "" : decodePlain(note) ?? note;

/** The authors the main file already defines (outside % comments): id → name as written. */
function authorsOf(source: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of source.split("\n")) {
    for (const m of active(line).matchAll(/\\definechangesauthor\s*(\[(?:[^\]{}]|\{[^{}]*\})*\])?\s*\{\s*([A-Za-z0-9]+)\s*\}/gu))
      out.set(m[2], /name\s*=\s*\{([^{}]*)\}/u.exec(m[1] ?? "")?.[1] ?? "");
  }
  return out;
}
/** The author's short id for `id=`: letters and digits only, as `\definechangesauthor` needs. Accents are dropped
 *  ("Čeněk Šťastný" → "CS"); when the main file has the id already for another name, a number follows ("CS2"). */
export function reviewId(name: string, source = ""): string {
  const base = initials(name.normalize("NFD").replace(/\p{M}/gu, ""));
  const authors = authorsOf(source);
  let written: string;
  try { written = encodePlain(name.trim() || base); } catch { written = name.trim(); }
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : base + n;
    const known = authors.get(id);
    if (known === undefined || known === written) return id;
  }
}
export const highlightOptions = (id: string, note: string) => `[id=${id}, comment={${encodePlain(note)}}]`;
export const commentSource = (id: string, note: string) => `\\comment[id=${id}]{${encodePlain(note)}}`;
export function checkNote(note: string): string | null {
  const text = note.replace(/\s+/gu, " ").trim();
  if (!text) return "Napište text komentáře.";
  try { encodePlain(text); } catch (e) { return e instanceof Error ? e.message : String(e); }
  return null;
}

/** Where a line's own text ends: before an unescaped %. */
function active(line: string): string {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") { i++; continue; }
    if (line[i] === "%") return line.slice(0, i);
  }
  return line;
}
export type SetupEdit = { from: number; to: number; expected: ""; insert: string };
/** What the main file needs before comments and changes compile: `\usepackage{changes}` and this author.
 *  Only lines are added, never changed: after `\input{nastaveni/udaje}` (the TUL template), after the package line,
 *  after the last `\usepackage`, or before `\begin{document}`. Line ends follow the file. Null: nothing is missing.
 *  Throws when the main file has no `\begin{document}` of its own. */
export function changesSetup(source: string, id: string, name: string): SetupEdit | null {
  if (!/^[A-Za-z0-9]{1,8}$/u.test(id)) throw Error("Zkratka autora může mít jen písmena a číslice.");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines: { start: number; end: number; text: string }[] = [];
  for (let at = 0; at <= source.length;) {
    const nl = source.indexOf("\n", at), end = nl < 0 ? source.length : nl + 1;
    lines.push({ start: at, end, text: active(source.slice(at, nl < 0 ? source.length : nl).replace(/\r$/u, "")) });
    if (nl < 0) break;
    at = end;
  }
  const begin = lines.findIndex(l => /\\begin\s*\{document\}/u.test(l.text));
  if (begin < 0) throw Error("Hlavní soubor práce nemá \\begin{document}. Komentáře nejde připravit.");
  const preamble = lines.slice(0, begin);
  const pkg = preamble.findIndex(l => [...l.text.matchAll(/\\usepackage\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/gu)].some(m => m[1].split(",").some(p => p.trim() === "changes")));
  const author = authorsOf(preamble.map(l => l.text).join("\n")).has(id);
  const add: string[] = [];
  if (pkg < 0) add.push("\\usepackage{changes}");
  if (!author) add.push(`\\definechangesauthor[name={${encodePlain(name.trim() || id)}}, color=${authorColor(id)}]{${id}}`);
  if (!add.length) return null;
  const last = (test: (t: string) => boolean) => { for (let i = preamble.length - 1; i >= 0; i--) if (test(preamble[i].text)) return i; return -1; };
  const after = pkg >= 0 ? pkg : [last(t => /\\input\s*\{\s*nastaveni\/udaje(?:\.tex)?\s*\}/u.test(t)), last(t => /\\usepackage/u.test(t))].find(i => i >= 0) ?? -1;
  const at = after >= 0 ? lines[after].end : lines[begin].start;
  // A line without its end (only at the end of a file) is never the place: \begin{document} follows it.
  const text = add.join(eol) + eol;
  return { from: at, to: at, expected: "", insert: text };
}

const CHANGES: MarkKind[] = ["added", "deleted", "replaced"];
export type AcceptEdit = { from: number; to: number; expected: string; insert: string };
/** Every tracked change of the text after `\begin{document}` (or of a whole chapter file) accepted; comments and
 *  highlights stay. One edit per outermost mark, so the rest of the file is untouched. */
export function acceptAllEdits(source: string): AcceptEdit[] {
  const begin = /\\begin\s*\{document\}/u.exec(source);
  const from = begin ? begin.index + begin[0].length : 0;
  const unsafe = untouchable(source);
  const marks = scanMarks(source).filter(m => m.from >= from && !unsafe.some(([a, b]) => a < m.to && b > m.from));
  const outer = marks.filter(m => !marks.some(o => o !== m && o.from <= m.from && o.to >= m.to));
  const edits: AcceptEdit[] = [];
  for (const m of outer) {
    const expected = source.slice(m.from, m.to);
    const insert = acceptChanges(expected);
    if (insert !== expected) edits.push({ from: m.from, to: m.to, expected, insert });
  }
  return edits;
}
/** What "accept all" never touches: % comments (also inside an argument, where TeX ends the argument elsewhere than
 *  a plain count of braces), verbatim environments and \verb. A change overlapping one of them stays for LaTeX mode. */
function untouchable(source: string): [number, number][] {
  const out: [number, number][] = [];
  const env = /\\begin\s*\{(verbatim\*?|Verbatim\*?|lstlisting|minted|comment|filecontents\*?)\}/gu;
  for (let m = env.exec(source); m; m = env.exec(source)) {
    const close = `\\end{${m[1]}}`, end = source.indexOf(close, m.index + m[0].length);
    const to = end < 0 ? source.length : end + close.length;
    out.push([m.index, to]); env.lastIndex = to;
  }
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "\\") {
      const verb = /^\\(?:verb\*?|lstinline|mintinline\{[^}]*\})([^A-Za-z\s{])/u.exec(source.slice(i, i + 60));
      if (verb) {
        const end = source.indexOf(verb[1], i + verb[0].length), to = end < 0 ? source.length : end + 1;
        out.push([i, to]); i = to - 1;
      } else i++;
      continue;
    }
    if (c === "%") { const nl = source.indexOf("\n", i), to = nl < 0 ? source.length : nl; out.push([i, to]); i = to; }
  }
  return out;
}
/** The text with its changes accepted, also inside a highlighted text; a \comment stays as it is. */
function acceptChanges(text: string): string {
  const marks = scanMarks(text);
  const outer = marks.filter(m => !marks.some(o => o !== m && o.from <= m.from && o.to >= m.to));
  let out = text;
  for (const m of [...outer].sort((a, b) => b.from - a.from)) {
    const replacement = CHANGES.includes(m.kind) ? acceptChanges(resolve(text, m, true)) :
      m.kind === "highlight" ? text.slice(m.from, m.body[0]) + acceptChanges(text.slice(m.body[0], m.body[1])) + text.slice(m.body[1], m.to) :
      text.slice(m.from, m.to);
    out = out.slice(0, m.from) + replacement + out.slice(m.to);
  }
  return out;
}
