// WORD-WYSIWYG-001: what a protected paragraph is in the PDF. A paragraph with a formula in its middle, with \\ or with
// \paragraph can not be edited in Word mode, but its text and formulas are known, so the page can set them as the PDF has them.
// Pure: it only reads. Null = something in it is not known for certain, and the page keeps the grey box.
import type { Node } from "prosemirror-model";
import { balanced, conditions, mask, readField, type Rules } from "./word-paper.ts";
import { decodeForeign, type ForeignEquation } from "./word-foreign.ts";
import { plainText, wordSchema } from "./word-syntax.ts";
import { readPicture, type LockedPicture } from "./page-picture.ts";
import { unitsKnown } from "./tex-units.ts";
import { codeAt, type Code } from "./tex-code.ts";

/** A text (`run`: the title of \paragraph before its first line; `gap`: the space \\[…] has above it), a formula on lines of its own, or
 *  a picture that is all the paragraph has. */
export type LockedPiece = { kind: "text"; doc: Node; run?: string; gap?: string; size?: SizeName } | { kind: "formula"; formula: ForeignEquation } | { kind: "picture"; picture: LockedPicture };
export type SizeName = "tiny" | "scriptsize" | "footnotesize" | "small" | "large" | "Large" | "LARGE" | "huge" | "Huge";
/** `run` alone: nothing but \paragraph{…}, whose title begins the next paragraph. */
export type Locked = { pieces: LockedPiece[]; run?: string };

const S = wordSchema.nodes;
const MATHS = "equation|align|gather|multline|displaymath";
/** The pieces of LaTeX inside a sentence whose look in the PDF is known. A \vspace or a colour is not among them. */
const KNOWN = [/^\\(?:label|index|glsadd)\{[^{}]*\}$/u, /^\\(?:noindent|phantomsection|relax|nobreak|leavevmode)(?:\{\})?$/u, /^(?:\{\}|\\[-/@!, :;>])$/u,
  /^\\(?:thinspace|quad|qquad|enspace)(?:\{\})?$/u, /^\\(?:page|eq|auto)?ref\{[^{}]+\}$/u, /^\\(?:url|nolinkurl)\s*\{/u, /^\\footnote\s*\{/u, /^\$[^$]+\$$/u];
/** Vertical spaces of a known height: before the first letter of a paragraph and behind its last one they move only what follows. */
const SKIPS = /^\\(?:vspace\*?\s*\{\s*-?\d+(?:[.,]\d+)?\s*(?:pt|mm|cm|in|em|ex)\s*\}|(?:small|med|big)skip\s*(?:\{\})?)$/u;
const known = (node: Node): boolean => {
  if (node.type !== S.raw) return true;
  const source = node.attrs.source as string;
  if (unitsKnown(source) || codeAt(source, 0)) return true;
  if (!KNOWN.some(k => k.test(source))) return false;
  // In a note only letters, their formats and references.
  return !source.startsWith("\\footnote") || !/\\(?!(?:textbf|textit|emph|texttt|textsc|underline|ref|eqref|pageref|url|cite)\s*\{|[%&#_{}$, ])/u.test(source.slice(9));
};
const redefined = (rules: Rules, names: string[]) => names.some(n => rules.redefined.has(n) || rules.denied.has(n) || rules.environments.has(n));

/** One paragraph of the source, as the page knows it. */
export function readLocked(source: string, rules: Rules): Locked | null {
  if (source.length > 20_000 || source.includes("^^")) return null;
  const picture = readPicture(source, rules);
  if (picture) return { pieces: [{ kind: "picture", picture }] };
  // A space alone (\ ) is how beginners make an empty line.
  if (source.trim() === "\\") return { pieces: [{ kind: "text", doc: S.doc.create(null, [S.paragraph.create()]) }] };
  const m = mask(source, rules.verbatim), { ifs, fis } = conditions(m), pieces: LockedPiece[] = [];
  if (ifs || fis || /\n[ \t]*\n/u.test(m)) return null;
  let at = blank(m, 0), run: string | undefined;
  const title = /^\\paragraph\*?\s*(?=\{)/u.exec(m.slice(at));
  if (title) {
    const open = at + title[0].length, close = balanced(m, open, m.length), text = close < 0 ? "" : source.slice(open + 1, close - 1);
    // The title is set in one style; a number before it, or a format in it, is not known here.
    if (redefined(rules, ["paragraph", "theparagraph"]) || !text.trim() || /[\\$%{}^_#&]/u.test(text.replace(/\\[%&#_]/gu, ""))) return null;
    run = plainText(text);
    at = blank(m, close);
    if (at >= m.length) return { pieces, run };
  }
  while (at < m.length) {
    const next = formulaAt(m, at), text = m.slice(at, next?.from ?? m.length).trim();
    if (text && text !== "%") {
      const texts = textOf(source, m, at, next?.from ?? m.length, rules, !pieces.length && run === undefined, !next);
      // The title of \paragraph is in the first line of a text of the usual size.
      if (!texts || run !== undefined && texts[0].size) return null;
      pieces.push(...texts.map((piece, i) => ({ kind: "text" as const, ...piece, ...run !== undefined && !i ? { run } : {} })));
    } else if (run !== undefined) return null;
    run = undefined;
    if (!next) break;
    const own = source.slice(next.from, next.to), formula = decodeForeign(own.startsWith("$$") ? `\\[${own.slice(2, -2)}\\]` : own, rules);
    if (formula?.type !== "equation") return null;
    pieces.push({ kind: "formula", formula });
    at = blank(m, next.to);
  }
  return pieces.length ? { pieces } : null;
}
const blank = (m: string, at: number) => { while (at < m.length && /[ \t\n]/u.test(m[at]) || m[at] === "%") at++; return at; };
/** The next formula that stands on lines of its own. */
function formulaAt(m: string, from: number): { from: number; to: number } | null {
  const re = new RegExp(`\\\\\\\\|\\\\\\[|\\\\\\$|\\$\\$|\\\\begin\\{((?:${MATHS})\\*?)\\}`, "gu");
  re.lastIndex = from;
  for (let found = re.exec(m); found; found = re.exec(m)) {
    if (found[0] === "\\\\" || found[0] === "\\$") continue;
    const close = found[1] ? `\\end{${found[1]}}` : found[0] === "$$" ? "$$" : "\\]", end = m.indexOf(close, found.index + found[0].length);
    // Without its end it is nothing this module knows; the text reader then refuses the rest.
    return end < 0 ? null : { from: found.index, to: end + close.length };
  }
  return null;
}
/** What may stand before such a group. */
const HEADS = /^(?:\\noindent(?![A-Za-z@])\s*|\\vspace\*?\s*\{[^{}]*\}\s*|\\(?:small|med|big)skip(?![A-Za-z@])\s*)*/u;
const SIZE = /^\\(?:(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)|(bfseries|bf)|(itshape|it)|(?:ttfamily|tt))(?![A-Za-z@])\s*/u;
/** What a line has around all its letters: a group with \small, \Large… and with bold, italic or typewriter letters, or \textbf{\Large …}. The line
 *  spacing of the paragraph stays, because the group ends before the paragraph does (a \par in it is not known here). */
function dressed(m: string, from: number, to: number, rules: Rules): { from: number; to: number; end: number; size?: SizeName; marks: Set<"bold" | "italic" | "mono"> } | null {
  const marks = new Set<"bold" | "italic" | "mono">();
  let size: string | undefined, a = from, b = to, end = 0;
  for (;;) {
    const open = /^(?:\\(textbf|textit|emph)\s*)?\{/u.exec(m.slice(a, b)), close = open ? balanced(m, a + open[0].length - 1, b) : -1;
    if (!open || close < 0 || end && m.slice(close, b).trim()) break;
    if (!end) end = close;
    if (open[1] && redefined(rules, [open[1]])) return null;
    if (open[1]) marks.add(open[1] === "textbf" ? "bold" : "italic");
    a = blank(m, a + open[0].length); b = close - 1;
    for (let s = SIZE.exec(m.slice(a, b)); s; s = SIZE.exec(m.slice(a, b))) {
      const name = s[0].slice(1).trim();
      if (redefined(rules, [name])) return null;
      // \bf, \it and \tt begin with the usual letters again.
      if (name === "bf" || name === "it" || name === "tt") marks.clear();
      if (s[1]) size = s[1]; else marks.add(s[2] ? "bold" : s[3] ? "italic" : "mono");
      a = blank(m, a + s[0].length);
    }
  }
  while (b > a && /[ \t\n]/u.test(m[b - 1]) && m[b - 2] !== "\\") b--;
  // Without a size it says something only when it is all the line has; the rest of the texts the usual reader knows.
  return b > a && (size || marks.size && !m.slice(end, to).trim()) ? { from: a, to: b, end, marks, ...size && size !== "normalsize" ? { size: size as SizeName } : {} } : null;
}
/** The nodes of S[from,to). Beside code it may start or end with a space, which the reader of whole texts does not take. */
function besideCode(source: string, m: string, from: number, to: number, rules: Rules): Node[] | null {
  const part = m.slice(from, to), before = /^[ \t\n]*/u.exec(part)![0].length, after = before === part.length ? 0 : /[ \t\n]*$/u.exec(part)![0].length, space = () => wordSchema.text(" ");
  if (before === part.length) return [space()];
  const read = readField(source, from + before, to - after, rules)?.nodes;
  // TeX takes the spaces behind the name of a command.
  return read ? [...before ? [space()] : [], ...read, ...after && !/\\[A-Za-z@]+$/u.test(part.trimEnd()) ? [space()] : []] : null;
}
/** The text between two formulas: one paragraph whose lines may end with \\; \\[2mm] moves the lines apart, so another piece follows. */
function textOf(source: string, m: string, from: number, to: number, rules: Rules, starts: boolean, ends: boolean): { doc: Node; gap?: string; size?: SizeName }[] | null {
  const out: { nodes: Node[]; gap?: string; size?: SizeName }[] = [{ nodes: [] }], breaks: { at: number; end: number; gap?: string }[] = [], codes: (Code & { at: number })[] = [];
  let depth = 0;
  for (let i = from; i < to; i++) {
    if (m[i] === "{") depth++; else if (m[i] === "}") depth--;
    if (m[i] !== "\\") continue;
    if (m[i + 1] === "\\") {
      let end = i + (m[i + 2] === "*" ? 3 : 2);
      // A break inside a group belongs to something else.
      if (depth || redefined(rules, ["\\"])) return null;
      const next = blank(m, end), gap = m[next] === "[" ? /^\[\s*(\d+(?:[.,]\d+)?\s*(?:pt|mm|cm|in|em|ex))\s*\]/u.exec(m.slice(next, to)) : null;
      if (gap) end = next + gap[0].length; else if (m[next] === "[") return null;
      breaks.push({ at: i, end, ...gap ? { gap: gap[1] } : {} }); i = end - 1;
    } else if (/^\\(?:verb|lstinline)(?![A-Za-z@])/u.test(m.slice(i, i + 11))) {
      // The reader of texts does not take code; the page knows it as one piece of LaTeX. In a group it may have other letters.
      const code = depth ? null : codeAt(source, i);
      if (!code || code.end > to || redefined(rules, ["verbatim@font", "ttdefault", "ttfamily", ...rules.redefined.has(code.command) ? [code.command] : []])) return null;
      codes.push({ ...code, at: i }); i = code.end - 1;
    } else i++;
  }
  let start = from;
  for (const line of [...breaks, { at: to, end: to } as typeof breaks[0]].map((line, i) => ({ ...line, under: breaks[i - 1] }))) {
    // TeX drops the spaces beside the end of a line and before a formula; what is left empty is an empty line of the page.
    let end = line.at;
    start = Math.min(blank(m, start), end);
    while (end > start && /[ \t\n%]/u.test(m[end - 1]) && m[end - 2] !== "\\") end--;
    // Behind \\ TeX begins a line even when nothing is on it; without a line above it \\ is an error.
    if (start === end && !line.under) return null;
    const heads = m.slice(start, end).match(HEADS)!, own = dressed(m, start + heads[0].length, end, rules), size = own?.size;
    // Lines of another size are a piece of their own, as those \\[…] moves apart.
    if (line.under && (line.under.gap || size !== out[out.length - 1].size)) out.push({ nodes: [], gap: line.under.gap ?? "0pt" });
    else if (line.under) out[out.length - 1].nodes.push(S.hard_break.create());
    if (size) out[out.length - 1].size = size;
    const { nodes } = out[out.length - 1];
    if (own) {
      const inner = readField(source, own.from, own.to, rules)?.nodes, marks = [...own.marks].map(name => wordSchema.marks[name].create()), head = [...heads[0].matchAll(/\\[a-z]+\*?(?:\s*\{[^{}]*\})?/gu)].map(([source]) => S.raw.create({ source })), tail = own.end < end ? besideCode(source, m, own.end, end, rules) : [];
      if (!inner || !tail || tail.some(n => n.isText ? n.text!.trim() : n.type !== S.raw)) return null;
      nodes.push(...head, ...inner.map(n => marks.reduce((node, mark) => node.mark(mark.addToSet(node.marks)), n)), ...tail);
      start = line.end;
      continue;
    }
    for (const code of [...codes.filter(c => c.at >= start && c.end <= end), null]) {
      const read = start < (code?.at ?? end) ? besideCode(source, m, start, code?.at ?? end, rules) : [];
      if (!read) return null;
      nodes.push(...read);
      if (code) { nodes.push(S.raw.create({ source: source.slice(code.at, code.end) })); start = code.end; }
    }
    start = line.end;
  }
  // A vertical space inside the paragraph would stand under the line it is in.
  const first = out[0].nodes, last = out[out.length - 1].nodes, skip = (n?: Node) => n?.type === S.raw && SKIPS.test(n.attrs.source as string), blankAt = (n?: Node) => skip(n) || n?.isText && !n.text!.trim() || n?.type === S.raw && /^\\(?:label|index|glsadd)\{/u.test(n.attrs.source as string);
  const head = starts ? first.findIndex(n => !blankAt(n)) : 0;
  let tail = last.length - 1;
  while (ends && blankAt(last[tail])) tail--;
  if (head < 0 || !out.every(({ nodes }) => nodes.every((n, i) => known(n) || skip(n) && (nodes === first && i < head || nodes === last && i > tail)))) return null;
  // Before the paragraph begins TeX reads no spaces.
  first.splice(0, head, ...first.slice(0, head).filter(n => !n.isText));
  try { return out.map(({ nodes, ...rest }) => { const doc = S.doc.create(null, S.paragraph.create(null, nodes)); doc.check(); return { doc, ...rest }; }); } catch { return null; }
}
