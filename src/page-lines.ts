// WORD-WYSIWYG-001: from a paragraph of the editor to the pieces tex-break.ts sets, and from its lines to what is drawn.
// Pure: no DOM, no view; tested in Node. Places are offsets in the paragraph (0 = before its first character), so
// what was computed for a paragraph stays true wherever the paragraph moves.
import type { Mark, Node } from "prosemirror-model";
import { unitsFormula } from "./tex-units.ts";
import { breakParagraph, printed, TIED, type AtomBreak, type BreakOptions, type Engine, type Line, type Metrics, type Run } from "./tex-break.ts";
import { signedBy } from "./word-review.ts";

/** How a text is set: a style of Metrics, and what the line breaking has to know about it. */
export type TextStyle = { style: string; mono?: boolean; solid?: boolean };
/** What an atom (formula, citation, number…) is on the line. `tie`: a space the line never ends at (`~`); `glue`: `\ `, where
 *  it may end; both stretch with the line, because the atom draws them as plain spaces. */
export type AtomPart = { tie: string } | { glue: string } | { newline: true } |
  { width: number; open?: boolean; skip?: boolean; kept?: boolean; text?: string; stretch?: number; shrink?: number; breaks?: AtomBreak[]; cuts?: Cut[]; space?: Stretch };
type Stretch = { stretch: number; shrink: number };
/** Where the line really ends when it ends at one of the `breaks` (one for each): the next line starts with character `at` of the
 *  drawn text (`base` of a formula), and how the browser is told so: behind a space, a drawn hyphen or any other sign. */
export type Cut = { at: number; cls: "pdf-s" | "pdf-h" | "pdf-b" | "base" };
/** An atom drawn in more lines: its cuts, and for each line of it the space added to every space, or how far its formula stretches. */
export type AtomCuts = { cuts: Cut[]; spacing: number[]; glue: number[] };
/** One place of the paragraph drawn in another way: classes and styles of an inline decoration (lengths in pt). */
export type Mend = { from: number; to: number; cls?: string; spacing?: number; shown?: string; tracking?: number; shift?: number; apart?: number; glue?: number; atom?: AtomCuts };

/** The author's initials behind a tracked change: `to` is where the change ends, they are drawn on what stands last in it (from `from`).
 *  `marks`: the formats around the change, the PDF sets them in these. Around a change that is text (a mark) there is never one. */
export type Sign = { from: number; to: number; id: string; marks: readonly Mark[] };
/** Where the last letter of a text starts. Never inside it: a caret would stop between a letter and its accent or in a half of 𝑥 or 😀. */
type Segments = { segment(text: string): Iterable<{ index: number }> };
const letters: Segments = new (Intl as unknown as { Segmenter: new (language: string) => Segments }).Segmenter("cs");
function lastLetter(text: string): number {
  const start = Math.max(0, text.length - 60);
  let at = 0;
  for (const { index } of letters.segment(text.slice(start))) at = index;
  return start + at;
}
/** Initials with the place they take on the line. */
export type Signed = Pick<Sign, "to"> & { width: number };
/** The changes the package `changes` signs: every \added, \highlight, \deleted and \replaced with an author (`id=`) and without a comment.
 *  A command goes over all formats inside it (word-syntax.ts, emitGroup). `seen`: is this piece on the page at all? */
export function signsOf(paragraph: Node, seen: (node: Node) => boolean = () => true): Sign[] {
  const out: Sign[] = [], review = (node: Node | null) => node?.marks.find(m => m.type.name === "added" || m.type.name === "highlight");
  let from = 0, last = 0;
  paragraph.forEach((node, at, i) => {
    const atom = node.type.name === "raw" ? signedBy(node.attrs.source) : null, mark = review(node), next = review(paragraph.maybeChild(i + 1));
    if (atom) out.push({ from: at, to: at + node.nodeSize, id: atom, marks: node.marks.filter(m => m !== mark) });
    if (!mark) return;
    if (seen(node)) { from = at + (node.isText ? lastLetter(node.text!) : 0); last = at + node.nodeSize; }
    if (next?.eq(mark)) return;
    const id = signedBy(`\\added${mark.attrs.options}{x}`);
    if (id && last) out.push({ from, to: last, id, marks: [] });
    last = 0;
  });
  return out;
}

/** The pieces of a paragraph, or null when an atom in it cannot be measured (the browser then wraps it itself). */
export function runsOf(paragraph: Node, styleOf: (marks: readonly Mark[]) => TextStyle, atomOf: (node: Node) => AtomPart[] | null, signs: readonly Signed[] = []): Run[] | null {
  const runs: Run[] = [];
  let known = true;
  // A raised text behind a colour: as with the mark of a footnote, the word before it may still be divided.
  const sign = (at: number) => { for (const s of signs) if (s.to === at) runs.push({ kind: "atom", from: at, to: at, width: s.width, open: true }); };
  paragraph.forEach((node, at) => {
    if (!known) return;
    if (at) sign(at);
    if (node.isText) {
      const { style, mono, solid } = styleOf(node.marks), last = runs[runs.length - 1];
      // A comment or an addition changes the colour, not the font: the text goes on as one run.
      if (last?.kind === "text" && last.style === style && !last.solid && !solid && last.from + last.text.length === at) last.text += node.text!;
      else runs.push({ kind: "text", from: at, text: node.text!, style, ...(mono ? { mono } : {}), ...(solid ? { solid } : {}) });
      return;
    }
    if (node.type.name === "hard_break") { runs.push({ kind: "break", from: at, to: at + 1 }); return; }
    const parts = atomOf(node);
    if (!parts) { known = false; return; }
    for (const [i, part] of parts.entries()) {
      if ("tie" in part) runs.push({ kind: "text", from: at, text: "\u00a0", style: part.tie });
      else if ("newline" in part) runs.push(i ? { kind: "break", from: at + 1, to: at + 1, shown: true } : { kind: "break", from: at, to: at });
      else if ("glue" in part) runs.push({ kind: "text", from: at, text: " ", style: part.glue });
      else runs.push({ kind: "atom", from: at, to: at + 1, ...part });
    }
  });
  sign(paragraph.content.size);
  return known ? runs : null;
}

/** A text drawn inside an atom: words that keep together and the spaces between them. */
export function textParts(text: string, style: string, width: (text: string, style: string) => number, open = false): AtomPart[] {
  const out: AtomPart[] = [];
  for (const part of text.split(/([ \u00a0])/u)) {
    if (part === " " || part === "\u00a0") out.push({ tie: style });
    else if (part) out.push({ width: width(part, style), open });
  }
  return out;
}
const HYPHENATED = /(?<![\p{L}\p{N}@./-])\p{L}{2,}(?![\p{L}\p{N}@/-])/gu;
/** The same as one atom whose lines may end at its spaces (and in its words, when `hyphenate` is given). One atom and not many
 *  parts: only so the line says at which of its places it ended. `skip`: characters drawn before this text in the same atom;
 *  `vlna`: no line ends behind a word of one letter (k, s, v…), as XeTeX does it; `penalty`: for a line that ends at the space number `at`. */
export function flowPart(text: string, style: string, metrics: Metrics, { open = false, skip = 0, hyphenate = null, vlna = false, penalty = () => 0 }:
  { open?: boolean; skip?: number; hyphenate?: ((word: string) => number[]) | null; vlna?: boolean; penalty?: (at: number) => number } = {}): AtomPart {
  const breaks: AtomBreak[] = [], cuts: Cut[] = [], space = metrics.space(style), none = { width: 0, stretch: 0, shrink: 0 };
  let width = 0, stretch = 0, shrink = 0, at = 0, last = "";
  for (const part of text.split(/([ \u00a0])/u)) {
    if (part === " " || part === "\u00a0") {
      if (part === " " && at && !(vlna && last.length < 3 && TIED.has(last.slice(-1)) && /^[([\u201e\u00bb]?.$/u.test(last))) { breaks.push({ width, stretch, shrink, skip: space, penalty: penalty(at) }); cuts.push({ at: skip + at + 1, cls: "pdf-s" }); }
      width += space.width; stretch += space.stretch; shrink += space.shrink;
    } else if (part) {
      const inside: [number, boolean][] = [];
      if (hyphenate) {
        for (const word of part.matchAll(HYPHENATED)) for (const cut of hyphenate(word[0])) inside.push([word.index + cut, true]);
        for (const dash of part.matchAll(/(?<=\p{L})-(?=\p{L})/gu)) inside.push([dash.index + 1, false]);
      }
      for (const [end, hyphen] of inside.sort((a, b) => a[0] - b[0])) {
        breaks.push({ width: width + metrics.width(part.slice(0, end), style), stretch, shrink, skip: none, penalty: 50, ...hyphen ? { hyphen: metrics.hyphen(style) } : {} });
        cuts.push({ at: skip + at + end, cls: hyphen ? "pdf-h" : "pdf-b" });
      }
      width += metrics.width(part, style);
      last = part;
    }
    at += part.length;
  }
  return { width, stretch, shrink, open, breaks, cuts, space };
}

/** Where a line may end inside \url: url.sty sets the address as a formula, `:` as a relation (penalty 100) and its other signs as
 *  binary operators (200). As in every formula, an operator behind another sign is an ordinary letter. */
export function addressBreaks(address: string): { at: number; penalty: number }[] {
  const out: { at: number; penalty: number }[] = [];
  let before = true;
  for (let i = 0; i < address.length; i++) {
    const next = address[i + 1], relation = address[i] === ":", operator: boolean = !relation && !before && !!next && next !== ":" && ".@\\/!_|;>]),?&'+=#".includes(address[i]);
    if (next && (relation && next !== ":" || operator)) out.push({ at: i + 1, penalty: relation ? 100 : 200 });
    before = relation || operator;
  }
  return out;
}

const near = (c: string | undefined) => c && !/\s/u.test(c) ? c : "";
/** The typed characters the PDF prints as another one (`--`, `,,`, `"`): the document keeps them, `shown` is drawn over them.
 *  Their own width is changed to the width of what is printed, so the caret still goes between them. pdfLaTeX prints … as three full stops,
 *  each with the stretch of a space behind it (`apart`). */
export function printedMends(runs: readonly Run[], engine: Engine, width: (text: string, style: string) => number, drawn: (text: string, style: string) => number, stretch: (style: string) => number = () => 0): Mend[] {
  const out: Mend[] = [];
  for (const run of runs) if (run.kind === "text") for (let i = 0; i < run.text.length;) {
    const [shown, length] = printed(run.text, i, engine, !!run.mono), typed = run.text.slice(i, i + length);
    if (typed === "\u2026" && engine === "pdftex" && !run.mono) {
      const apart = stretch(run.style);
      out.push({ from: run.from + i, to: run.from + i + 1, cls: "pdf-c", shown: "...", tracking: 3 * (width(".", run.style) + apart) - drawn(typed, run.style), apart });
    } else if (shown !== typed) {
      // The browser sets the typed characters apart from the text around them, so the kerning goes here too.
      const before = near(run.text[i - 1]), next = i + length < run.text.length ? near(printed(run.text, i + length, engine, !!run.mono)[0][0]) : "";
      const alone = width(shown, run.style), behind = before && width(before + shown, run.style) - width(before, run.style) - alone, ahead = next && width(shown + next, run.style) - alone - width(next, run.style);
      out.push({ from: run.from + i, to: run.from + i + length, cls: "pdf-c", shown, tracking: (alone + (behind || 0) + (ahead || 0) - drawn(typed, run.style)) / length, ...behind ? { shift: behind } : {} });
    }
    i += length;
  }
  return out;
}

type Drawn = Run & { kind: "atom"; cuts?: Cut[]; space?: Stretch };
const isSpace = (c: string) => c === " " || c === "\n" || c === "\t" || c === "\r";
/** What makes the browser draw exactly these lines. The paragraph itself never wraps (white-space: pre); a line ends only at
 *  its trailing space (pdf-s), behind a hyphen drawn after its last letter (pdf-h), behind a typed hyphen or dash (pdf-b), or
 *  inside an atom (`atom`, which its view draws). They are soft line ends of the browser, not elements, so the caret, selection
 *  and copying work as in a text that wrapped by itself, and nothing gets into the document. */
export function lineMends(paragraph: Node, lines: readonly Line[], runs: readonly Run[] = []): Mend[] {
  const out: Mend[] = [], size = paragraph.content.size;
  const text = paragraph.textBetween(0, size, "", "\ufffc");
  lines.forEach((line, i) => {
    if (line.spacing && line.to > line.from) out.push({ from: line.from, to: line.to, spacing: line.spacing });
    if (line.glue) paragraph.forEach((node, at) => { if ((node.type.name === "math" || node.type.name === "raw" && (node.attrs.source[0] === "$" || unitsFormula(node.attrs.source) !== null)) && at >= line.from && at < line.to) out.push({ from: at, to: at + 1, glue: line.glue }); });
    if (line.repeat && line.to > line.from) out.push({ from: line.from, to: line.from + 1, cls: "pdf-r" });
    if (line.inside !== undefined) {
      const run = runs.find(r => r.kind === "atom" && r.to === line.to && !!r.breaks?.[line.inside!]) as Drawn | undefined, cut = run?.cuts?.[line.inside];
      if (!run || !cut) return;
      // Spaces inside the atom stretch as the others of the line; a line without any other space knows only by how far.
      const of = (l: Line) => !run.space || !l.glue ? l.spacing : l.glue * (l.glue > 0 ? run.space.stretch : run.space.shrink), next = lines[i + 1];
      let atom = out.find(m => m.atom && m.to === line.to)?.atom;
      if (!atom) out.push({ from: line.to - 1, to: line.to, atom: atom = { cuts: [], spacing: [of(line)], glue: [line.glue ?? 0] } });
      atom.cuts.push(cut); atom.spacing.push(next ? of(next) : 0); atom.glue.push(next?.glue ?? 0);
      return;
    }
    if (i === lines.length - 1 || !line.to || line.to >= size) return;
    if (paragraph.childBefore(line.to).node?.type.name === "hard_break" || runs.some(r => r.kind === "break" && r.to === line.to)) return;
    if (line.hyphen) { out.push({ from: line.to - 1, to: line.to, cls: "pdf-h" }); return; }
    // \hspace where the line ends is gone with the spaces around it; the line then ends at the last of them, or at the place of \hspace.
    let from = 0, to = 0;
    for (let at = line.to; at > line.from; at--) {
      if (isSpace(text[at - 1])) { if (!to) to = at; if (!from || from === at) from = at - 1; }
      else if (text[at - 1] === "\ufffc" && runs.some(r => r.kind === "atom" && r.skip && !r.kept && r.from === at - 1)) out.push({ from: at - 1, to: at, cls: "pdf-lost" });
      else break;
    }
    out.push(to ? { from, to, cls: "pdf-s" } : { from: line.to - 1, to: line.to, cls: "pdf-b" });
  });
  return out;
}

/** `end`: how far the last line reaches, in pt from the left edge (TeX sets a formula closer to a short line). */
/** The title of \paragraph as the page draws it before the text: `shown` with its line ends and hyphens, wider spaces of its first line and
 *  of the others, and whether the first line of the text goes on behind it. */
export type LaidTitle = { shown: string; first: number; rest: number; goesOn: boolean };
/** `reaches`: the same for every line, when an atom of the paragraph (a formula on lines of its own) stands under one of them. */
export type Laid = { lines: Line[]; mends: Mend[]; end: number; reaches?: number[]; lead?: number; title?: LaidTitle };
function reach(runs: readonly Run[], last: Line | undefined, metrics: Metrics, to = Infinity): number {
  let width = 0;
  if (last) for (const run of runs) {
    if (run.kind === "atom") { if (run.from >= last.from && run.from < to) width += run.width; }
    else if (run.kind === "text") for (const part of run.text.slice(Math.max(0, last.from - run.from), Math.max(0, to - run.from)).split(/([ \n\u00a0]+)/u))
      width += !part ? 0 : /^[ \n\u00a0]/u.test(part) ? metrics.space(run.style).width : metrics.width(part, run.style);
  }
  return width;
}
/** Letters of the text above and below the line, in 1/1000 of the size (Latin Modern in XeTeX and pdfTeX): the first class with a letter of it counts. */
const HIGH: [RegExp, number][] = [[/[ÁÉÍÓÚÝ]/u, 910], [/[ČĎŇŘŠŤŽ]/u, 870], [/[()[\]/*%{}]/u, 750], [/[\p{Lu}bdfhklěščřžáíéóúůýďňť!?“]/u, 694], [/[\dijt]/u, 660], [/./u, 435]];
const DEEP: [RegExp, number][] = [[/[()[\]/{}]/u, 250], [/[gjpqyýQ,;„]/u, 200], [/./u, 0]];
const reachOf = (text: string, table: [RegExp, number][], size: number) => (table.find(([sign]) => sign.test(text))?.[1] ?? 0) * size / 1000;
/** Two lines that would run into each other stand 1 pt apart in TeX (\lineskip): how much farther than usual, in pt, the lines of a paragraph
 *  stand for its formulas. By the place of a formula: for every line it is drawn on what is to be added above and below it. The room is put
 *  above the lower of the lines, or below the upper one when only that one has a formula; without any formula nothing is done. `heights`:
 *  the height and depth of the pieces of a formula (null: no formula), `cuts`: where it may end a line. The lines around the paragraph
 *  are taken for ordinary ones. */
export function lineRoom(paragraph: Node, lines: readonly Line[], pitch: number, size: number, formula: (node: Node) => { heights: readonly [number, number][]; cuts: readonly Cut[] } | null): Map<number, [number, number][]> {
  const out = new Map<number, [number, number][]>(), rows = lines.map(() => ({ up: 0, down: 0, own: [] as [number, number][] }));
  let open: { at: number; base: number } | null = null;
  lines.forEach((line, i) => {
    const row = rows[i], before = open;
    open = null;
    paragraph.nodesBetween(Math.max(0, before?.at ?? line.from), Math.min(paragraph.content.size, line.to), (node, at) => {
      const own = node.isText ? null : formula(node);
      if (!own) {
        const text = node.isText ? node.text!.slice(Math.max(0, line.from - at), line.to - at) : node.type.name === "cite" ? "[1]" : "1";
        row.up = Math.max(row.up, reachOf(text, HIGH, size)); row.down = Math.max(row.down, reachOf(text, DEEP, size));
        return false;
      }
      const cut = line.inside !== undefined && line.to === at + 1 ? own.cuts[line.inside]?.at : undefined, place: [number, number] = [0, 0];
      for (const [h, d] of own.heights.slice(before?.at === at ? before.base : 0, cut)) { row.up = Math.max(row.up, h); row.down = Math.max(row.down, d); }
      row.own.push(place); (out.get(at) ?? out.set(at, []).get(at)!).push(place);
      if (cut !== undefined) open = { at, base: cut };
      return false;
    });
  });
  const more = (down: number, up: number) => down + up > pitch ? down + up + 1 - pitch : 0, low = 0.2 * size, high = 0.694 * size, last = rows[rows.length - 1];
  rows.forEach((row, i) => {
    const above = rows[i - 1], by = more(above?.down ?? low, row.up);
    if (row.own.length) for (const p of row.own) p[0] = by; else for (const p of above?.own ?? []) p[1] = by;
  });
  for (const p of last?.own ?? []) p[1] = more(last.down, high);
  return out;
}
/** Commands TeX reads before it begins a paragraph: they print nothing there, and it drops the spaces behind them. */
export const BEFORE_TEXT = /^\\(?:(?:label|index|glsadd|vspace\*?|footnotetext)\s*(?:\[[^\]]*\]\s*)?\{|(?:small|med|big)skip(?![A-Za-z@]))/u;
/** Commands that drop the spaces behind them when there is one before them (\@bsphack, \@esphack), and those that are such a space. */
const TAKES_SPACE = /^\\(?:(?:label|index|vspace\*?|enlargethispage\*?)\s*\{|(?:(?:small|med|big)skip|(?:no)?pagebreak)(?![A-Za-z@]))/u, IS_SPACE = /^\\(?: |hspace\*?\s*\{|q?quad(?![A-Za-z@]))/u;
/** The spaces of the text that are none in the PDF, with their marks. `begun`: the paragraph goes on, so its first commands are in a line. */
function dropped(paragraph: Node, begun: boolean): { from: number; to: number; marks: readonly Mark[] }[] {
  const out: { from: number; to: number; marks: readonly Mark[] }[] = [];
  // TeX begins a paragraph with its first letter: the spaces above it, as the \space{} Enter keeps in front of a word, print nothing.
  let start = !begun, drops = start, space = false;
  paragraph.forEach((node, from) => {
    const source = node.type.name === "raw" ? node.attrs.source as string : "";
    if (source && start && BEFORE_TEXT.test(source)) { drops = true; return; }
    if (!node.isText) { start = false; drops = space && TAKES_SPACE.test(source); space = IS_SPACE.test(source); return; }
    const spaces = drops ? /^[ \t\r\n]*/u.exec(node.text!)![0].length : 0;
    if (spaces) out.push({ from, to: from + spaces, marks: node.marks });
    if (spaces < node.nodeSize) { start = drops = false; space = /[\s\u00a0]$/u.test(node.text!); }
  });
  return out;
}
/** The whole way: pieces, lines, what is drawn. Null: this paragraph is left to the browser. `begun`: it goes on behind a formula. `lead`: a text the page draws before
 *  the paragraph ("Tabulka 3.1: "); its spaces are then `lead` pt wider, as the others of the first line. With `gap` (pt) it is the title
 *  of \paragraph: that space, where a line may also end, stands behind it, and it breaks into lines as the text does. */
export function layParagraph(paragraph: Node, options: BreakOptions, metrics: Metrics, drawn: (text: string, style: string) => number,
  styleOf: (marks: readonly Mark[]) => TextStyle, atomOf: (node: Node) => AtomPart[] | null, lead?: { text: string; style: string; gap?: number }, initials?: readonly Signed[], begun = false): Laid | null {
  const runs = runsOf(paragraph, styleOf, atomOf, initials);
  if (!runs) return null;
  const gone = dropped(paragraph, begun || !!lead && lead.gap === undefined || paragraph.type.name === "heading");
  for (const { from, to } of gone) for (const run of runs) if (run.kind === "text" && run.from >= from && run.from < to) { const cut = Math.min(to - run.from, run.text.length); run.text = run.text.slice(cut); run.from += cut; }
  if (lead) {
    const first = runs[0], none = { width: 0, stretch: 0, shrink: 0 }, { gap } = lead;
    if (gap !== undefined) runs.unshift({ kind: "text", from: -lead.text.length - 1, text: lead.text, style: lead.style }, { kind: "atom", from: -1, to: 0, width: gap, open: true, breaks: [{ ...none, skip: { ...none, width: gap }, penalty: 0 }] });
    else if (first?.kind === "text" && first.style === lead.style && !first.solid) runs[0] = { ...first, from: -lead.text.length, text: lead.text + first.text };
    else runs.unshift({ kind: "text", from: -lead.text.length, text: lead.text, style: lead.style });
  }
  if (!runs.length) return { lines: [], mends: [], end: 0 };
  // An atom wider than the line would push everything behind it out of the page.
  if (runs.some(r => r.kind === "atom" && r.width > options.width && !r.breaks?.length)) return null;
  const lines = breakParagraph(runs, metrics, options), end = reach(runs, lines[lines.length - 1], metrics) + (lines.length > 1 ? 0 : options.indent ?? 0);
  const title = lead?.gap !== undefined ? titleOf(lead.text, lines) : undefined, reaches = runs.some(r => r.kind === "break" && r.from === r.to) ? lines.map(l => reach(runs, l, metrics, l.to)) : undefined;
  for (const line of lines) { if (line.to <= 0) delete line.inside; line.from = Math.max(0, line.from); line.to = Math.max(0, line.to); }
  let ends = lineMends(paragraph, lines, runs);
  const prints = (from: number, to: number) => runs.some(r => r.from < to && (r.kind === "text" ? r.from + r.text.length > from : r.kind === "atom" && r.from >= from && !!r.width));
  for (const { from, to, marks } of gone) {
    // One place has one width of its spaces, so those of the line go around it.
    ends = ends.flatMap(end => end.spacing === undefined || end.from >= to || end.to <= from ? [end] : [{ ...end, to: from }, { ...end, from: to }].filter(e => prints(e.from, e.to)));
    ends.push({ from, to, spacing: -drawn(" ", styleOf(marks).style) });
  }
  const signs = printedMends(runs, options.engine ?? "xetex", (t, s) => metrics.width(t, s), drawn, s => metrics.space(s).stretch);
  // A line that ends behind `--`: both hyphens are one drawn dash, so they stay one place.
  for (const end of ends) if (end.cls === "pdf-b") end.from = signs.find(s => s.to === end.to)?.from ?? end.from;
  // The spaces of a title of more lines are those of the paragraph, so its other lines say even that theirs are not wider.
  if (title?.rest) for (const line of lines) if (!line.spacing && line.to > line.from) ends.push({ from: line.from, to: line.to, spacing: 0 });
  return { lines, mends: [...ends, ...signs], end, ...reaches ? { reaches } : {}, ...title ? { title } : lead ? { lead: lines[0]?.spacing ?? 0 } : {} };
}
function titleOf(text: string, lines: readonly Line[]): LaidTitle {
  const start = -text.length - 1, own = lines.filter(l => l.from < -1), last = own[own.length - 1], goesOn = !last || last.to > 0 || lines.length === 1;
  const shown = own.map(l => { const piece = text.slice(l.from - start, Math.max(0, l.to - start)); return l.to < -1 ? piece.replace(/ +$/u, "") + (l.hyphen ? "-" : "") : piece; });
  return { shown: shown.join("\n") + (goesOn ? "" : "\n"), first: own[0]?.spacing ?? 0, rest: own.length > 1 ? last.spacing : 0, goesOn };
}

/** TeX's `~` is as wide as a space, but the no-break space of the Latin Modern files is a half wider. In the font given to
 *  the browser it is drawn by the glyph of the space, so every `~` on the page, also inside a citation, is right by itself. */
export function evenTies(font: ArrayBuffer): ArrayBuffer {
  const out = font.slice(0), v = new DataView(out);
  let cmap = 0;
  for (let i = 0; i < v.getUint16(4); i++) if (v.getUint32(12 + i * 16) === 0x636d6170) cmap = v.getUint32(12 + i * 16 + 8);
  if (!cmap) return font;
  for (let i = 0; i < v.getUint16(cmap + 2); i++) {
    const t = cmap + v.getUint32(cmap + 8 + i * 8);
    if (v.getUint16(t) !== 4) continue;
    const n = v.getUint16(t + 6) / 2;
    /** Where the table keeps the glyph of a character, for a segment with a list of glyphs; else null. */
    const place = (code: number): number | null => {
      let s = 0;
      while (s < n && v.getUint16(t + 14 + 2 * s) < code) s++;
      const start = v.getUint16(t + 16 + 2 * (n + s)), at = t + 16 + 2 * (3 * n + s), offset = s < n && start <= code && !v.getUint16(t + 16 + 2 * (2 * n + s)) ? v.getUint16(at) : 0;
      return offset ? at + offset + 2 * (code - start) : null;
    };
    const space = place(0x20), tie = place(0xa0);
    if (space !== null && tie !== null) v.setUint16(tie, v.getUint16(space));
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ labels of lists
const alpha = (n: number) => n > 0 && n < 27 ? String.fromCharCode(96 + n) : String(n);
function roman(n: number): string {
  let out = "";
  for (const [value, sign] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const)
    while (n >= value) { out += sign; n -= value; }
  return out;
}
const COUNTERS: Record<string, (n: number) => string> = { arabic: String, alph: alpha, Alph: n => alpha(n).toUpperCase(), roman, Roman: n => roman(n).toUpperCase() };
/** The label of item `n` (1…) of enumerate at a level (0 = outermost); `open` are the options of the list as written
 *  (enumitem: `[label=\alph*)]`). */
export function itemLabel(n: number, level: number, open = ""): string {
  const own = /(?:^\[|,)\s*label\s*=\s*(\{[^{}]*\}|[^,\]]*)/u.exec(open)?.[1].replace(/^\{|\}$/gu, "").trim();
  if (own) {
    const text = own.replace(/\\(arabic|alph|Alph|roman|Roman)\s*\*/gu, (_, name: string) => COUNTERS[name](n));
    if (!/[\\{}]/u.test(text)) return text;
  }
  return [`${n}.`, `(${alpha(n)})`, `${roman(n)}.`, `${alpha(n).toUpperCase()}.`][Math.min(3, level)];
}
/** Does the list ask for no extra space between items (enumitem)? */
export const tightList = (open: string) => /(?:^\[|,)\s*(?:noitemsep|nosep)\s*[,\]=]/u.test(open);
