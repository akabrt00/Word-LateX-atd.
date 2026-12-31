// WORD-WYSIWYG-001, part 3: the sheets of the Word page. The text stays one column of cards in #lab-blocks; what opens a new
// sheet only gets a larger distance (a margin of its card or block, or a gap before a line), and the paper with its margins,
// numbers, logos and rules of the notes is a layer under it. Nothing of it is in the document, its text or its source.
import "./page-sheets.css";
import * as pdfjs from "pdfjs-dist";
import { drawMath } from "./word-math";
import { invoke } from "@tauri-apps/api/core";
import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import type { Mapping } from "prosemirror-transform";
import { root } from "./core";
import { familyOfFont, fontOf, type Look } from "./pdf-look";
import { baselineIn } from "./pdf-look";
import { arrange, type Arranged, blockLines, glueOf, listLines, type FloatFound, type FloatItem, type FloatSlot, type FlowRole, type PdfLine } from "./page-flow";
import type { SizeName } from "./page-locked";
import { keptAbove, longPieces, partHeight, type LongTable, type TablePart, type TablePiece } from "./page-tables";
import { bareBox, CLEARS, crash, behindNotes, gapOf, giveAt, guarded, insetHigh, isShown, listPages, lookBlocks, lookSize, drawNote, lookPaper, lookParts, lookTitles, longTable, noteLines, noteMarks, noteOf, noteText, pageLookNow, sheets as hooks, shortFormula, SIZE_LINES, SIZES, spacePart, undrawNote, type Made, type PagePart, type Spaced } from "./page-look";
import { carryStarts, muteAbove, pagesOf, partners, PX, settleRows, untouched, type Entry, type EntryStart, type Known, type PageSize, type Row, type Settled } from "./page-sheets-plan";
import { comparePaper, dropShot, initMade, initShots, paperStale, paperText, redrawShots, showShot, wantPaper, type PaperText, type Shot } from "./page-made";
import { plainText } from "./word-syntax";
import { boxedFormula, formulaLow, HEADING_LOW, heldFloat, literaturePages, lookFront, lookHints, lookLiterature } from "./page-look";
import { pageZoom, uiZoom } from "./page-look";
import { allSources, citedKeys } from "./word-sources";

/** The gap between two sheets, px of the page. */
const SPACE = 18;

// ------------------------------------------------------------------------------------------------ distances in a text
/** What moves inside one editor: a block (its margin), or a line: behind a place of the text (`above`: where the line above begins) or
 *  behind a cut of an atom. */
type Turn = { at: "node"; pos: number; margin: number; under?: boolean } | { at: "line"; pos: number; above: number; gap: number } | { at: "cut"; pos: number; cut: number; gap: number };
/** `asked`: the turns it was drawn for ("?" = the text changed since), `hung`: what is drawn and where, moved along with the text. */
type TurnState = { set: DecorationSet; asked: string; hung: Hung[] };
type Hung = { from: number; to: number; node?: boolean; attrs: Record<string, string>; spec?: { turn: string } };
const key = new PluginKey<TurnState>("page-sheets");
const NONE: TurnState = { set: DecorationSet.empty, asked: "", hung: [] };
/** Lengths of the plan are whole parts of the grid (1/64 of a pixel and finer); fewer digits would let the browser cut them. */
const round = (n: number) => Math.round(n * 1e8) / 1e8;
function hungOf(doc: PMNode, turns: readonly Turn[]): Hung[] {
  const out: Hung[] = [];
  let divided = -1;
  for (const t of turns) {
    if (t.at === "node") { const node = doc.nodeAt(t.pos); if (node) out.push({ from: t.pos, to: t.pos + node.nodeSize, node: true, attrs: { style: `margin-${t.under ? "bottom" : "top"}:${round(t.margin)}px` } }); continue; }
    // A line goes under a float only where the paragraph may wrap; its texts still may not (page-sheets.css).
    const at = doc.resolve(t.pos), paragraph = at.before();
    if (paragraph !== divided) { divided = paragraph; out.push({ from: paragraph, to: at.after(), node: true, attrs: { class: "pdf-divided" } }, { from: at.start(), to: at.end(), attrs: { class: "pdf-whole" } }); }
    if (t.at === "cut") { out.push({ from: t.pos, to: t.pos + 1, attrs: {}, spec: { turn: `${t.cut}|${round(t.gap)}` } }); continue; }
    const { from, to, cls } = gapPlace(doc, t.above, t.pos);
    out.push({ from, to, attrs: { nodeName: "span", class: cls, style: `--pdf-gap:${round(t.gap)}px` } });
  }
  return out;
}
/** The same as DecorationSet.map does: a paragraph that became another one loses its decorations. */
function moved(h: Hung, mapping: Mapping): Hung {
  const from = mapping.mapResult(h.from, 1), to = mapping.mapResult(h.to, -1);
  return { ...h, from: h.node && (from.deleted || to.deleted) ? -1 : from.pos, to: to.pos };
}
const drawnHung = (doc: PMNode, hung: readonly Hung[]) => DecorationSet.create(doc, hung.map(h => h.node ? Decoration.node(h.from, h.to, h.attrs) : Decoration.inline(h.from, h.to, h.attrs, h.spec)));
/**
 * Where the gap above the line at `pos` hangs. It is an empty float as wide as the text: a float in the middle of a line goes under that
 * line and pushes the next one down, but it divides neither the text nor its lines, so words, Home, End and a selection are for the
 * browser as they were (a block there made the first letter of the sheet a word and a line of its own). It hangs before the last space of
 * the line above, where a word ends anyway; behind a line end of the author at the start of the new line. An empty line goes under no
 * float, and has no words to be divided: there it is a block.
 */
function gapPlace(doc: PMNode, above: number, pos: number): { from: number; to: number; cls: string } {
  const at = doc.resolve(pos), start = at.start(), last = at.nodeBefore;
  if (!last || last.type.name === "hard_break") return { from: pos - 1, to: pos, cls: !at.nodeAfter || at.nodeAfter.type.name === "hard_break" ? "pdf-turn-next pdf-turn-empty" : "pdf-turn-next" };
  for (let i = pos - 1; i > above; i--) if (/\s/u.test(at.parent.textBetween(i - start, i - start + 1))) return { from: i, to: i + 1, cls: "pdf-turn" };
  // A line without a space: before its last sign, or before the atom that ends it.
  const size = last.isText ? String.fromCodePoint(last.text!.codePointAt(last.text!.length - 2) ?? 0).length === 2 ? 2 : 1 : last.nodeSize;
  return { from: pos - size, to: pos, cls: "pdf-turn" };
}
/** For every editor of Word mode beside pageLookPlugin(); without sheets it does nothing. */
export function pageSheetsPlugin(): Plugin<TurnState> {
  return new Plugin<TurnState>({
    key,
    state: {
      init: () => NONE,
      apply(tr, old) {
        const next = tr.getMeta(key) as { hung: Hung[]; asked: string } | undefined;
        if (next) return next.hung.length ? { set: drawnHung(tr.doc, next.hung), ...next } : NONE;
        // Typing moves them; whether the pages end elsewhere now is decided right after, before the next frame is drawn.
        return tr.docChanged && old.asked ? { set: old.set.map(tr.mapping, tr.doc), asked: "?", hung: old.hung.map(h => moved(h, tr.mapping)) } : old;
      },
    },
    props: {
      decorations(state) { return this.getState(state)!.set; },
      // The place of the caret is known only when the sheets are laid out again.
      handleScrollToSelection(view) { if (on) followed = view; return false; },
      handleKeyDown: (view, e) => on && (passFloat(view, e) || turnPage(view, e)),
    },
    // While letters were being composed nothing was laid out; the end of it need not change the text any more.
    view: () => ({ update(view, before) { if (on && (view.state.doc !== before.doc || held && !view.composing)) { dirty.add(view); soon(); } } }),
  });
}

/** PageDown and PageUp: the page moves by what is seen of it under the ribbon and the caret stands at the same height of the window, as in Word. The browser
 *  knows only the text the caret is in, so it moved the page and left the caret behind, out of sight. */
function turnPage(view: EditorView, e: KeyboardEvent): boolean {
  const down = e.key === "PageDown";
  if (!down && e.key !== "PageUp" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || view.composing || !panel || !flow || !placed) return false;
  const { rows, part } = flow, { tops } = placed, parts = lookParts(), zoom = zoomOf(), size = uiZoom(), box = panel.getBoundingClientRect(), from = box.top + (parseFloat(panel.style.getPropertyValue("--ribbon")) || 0) * size, to = box.bottom;
  const at = view.coordsAtPos(view.state.selection.head), line = pageLookNow()!.body.line * PX * zoom, was = panel.scrollTop, seen = Math.min(Math.max((at.top + at.bottom) / 2, from + line), to - line);
  type Place = { i: number; y: number };
  const middle = (i: number) => lookPaper()!.getBoundingClientRect().top + (tops[i] + rows[i].tall / 2) * zoom, places = () => rows.flatMap((_, i) => parts[part[i]].view?.editable ? [{ i, y: middle(i) }] : []), further = (a: number, b: number) => down ? a > b : a < b;
  const pick = (list: Place[], better: (a: number, b: number) => boolean) => list.reduce<Place | undefined>((best, p) => best && !better(p.y, best.y) ? best : p, undefined), closer = (a: number, b: number) => Math.abs(a - seen) < Math.abs(b - seen);
  // The last line of the paper, or its first one: the caret there has nowhere to go, unless the literature or the title pages are still behind it.
  const end = pick(places(), further);
  if (!end) return true;
  const there = Math.abs((at.top + at.bottom) / 2 - end.y) < line / 2, behind = rows.some((r, i) => r.tall > 0 && !parts[part[i]].view?.editable && further(middle(i), end.y));
  if (there && !behind && at.top >= from && at.bottom <= to) return true;
  panel.scrollTop += (down ? 1 : -1) * Math.max(line, to - from - 2 * line) / size;
  const rests = Math.abs(panel.scrollTop - was) * size < 1, near = places().filter(p => p.y >= from - line && p.y <= to + line);
  if (rests && there && behind) return true;
  // At the end of the paper its last line; elsewhere the nearest one that is seen.
  const best = rests ? { i: end.i, y: middle(end.i) } : pick(near.filter(p => p.y - line / 2 >= from && p.y + line / 2 <= to), closer) ?? pick(near, closer);
  // Only pictures or a long table far and wide: the page has moved, the next press goes on.
  if (!best) return true;
  if (!rests || !behind) panel.scrollTop += (Math.max(0, best.y + line - to) - Math.max(0, from + line - best.y)) / size;
  const next = parts[part[best.i]].view!, text = next.dom.getBoundingClientRect(), pos = next.posAtCoords({ left: Math.max(text.left + 1, Math.min(text.right - 1, at.left)), top: middle(best.i) });
  if (pos) { next.dispatch(next.state.tr.setSelection(TextSelection.near(next.state.doc.resolve(pos.pos), 1)).setMeta("addToHistory", false)); next.focus(); }
  return true;
}
/** Where a figure was moved away, its texts follow each other line by line, so the arrows go from one to the other. */
function passFloat(view: EditorView, e: KeyboardEvent): boolean {
  const down = e.key === "ArrowDown" || e.key === "ArrowRight", side = e.key === "ArrowLeft" || e.key === "ArrowRight", { selection, doc } = view.state;
  if (!/^Arrow/u.test(e.key) || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || view.composing || !selection.empty || !(selection instanceof TextSelection)) return false;
  // Only from the last line of the text, or the first one.
  if ((down ? selection.$head.after(1) !== doc.content.size : selection.$head.before(1) !== 0) || !view.endOfTextblock(side ? down ? "forward" : "backward" : down ? "down" : "up")) return false;
  if (TextSelection.findFrom(down ? doc.resolve(selection.$head.after()) : doc.resolve(selection.$head.before()), down ? 1 : -1, true)) return false;
  const parts = lookParts(), step = down ? 1 : -1;
  let at = parts.findIndex(p => p.view === view) + step, passed = false;
  while (parts[at] && (parts[at].kind === "hidden" || parts[at].card && lifted.has(parts[at].card!))) { passed ||= parts[at].kind !== "hidden"; at += step; }
  const next = parts[at]?.view;
  if (!passed || !next?.editable) return false;
  const edge = down ? TextSelection.atStart(next.state.doc) : TextSelection.atEnd(next.state.doc), line = next.coordsAtPos(edge.head), x = view.coordsAtPos(selection.head).left;
  const pos = side ? null : next.posAtCoords({ left: x, top: (line.top + line.bottom) / 2 });
  next.dispatch(next.state.tr.setSelection(pos ? TextSelection.near(next.state.doc.resolve(pos.pos), step) : edge).setMeta("addToHistory", false).scrollIntoView());
  next.focus();
  return true;
}

// ------------------------------------------------------------------------------------------------ the rows of the page
type Where = { at: "card" } | { at: "shot"; n: number } | { at: "row"; n: number } | { at: "node"; pos: number; own: number; under?: boolean } | { at: "line"; pos: number; cut: number };
/** One entry for every paragraph, picture, table and formula; `ends`: the first place of every line, `places`: where the pieces of its text are. */
type PageEntry = Entry & { heading?: boolean; sure?: string; row: number; part: number; starts: number[]; places: [number, number][] };
type Flow = { rows: Row[]; part: number[]; where: Where[]; base: number[]; notes: (string[] | undefined)[]; entries: PageEntry[]; entryOf: number[];
  /** The figures and tables that may leave their place, by their rows. */
  /** `alone`: the distance of the float itself when the floats above it are somewhere else. */
  floats: Map<number, { entry: number; free?: FloatItem["free"]; alone?: FloatItem["free"] }> };
type Give = { above?: number[]; under?: number[]; item?: number[] };
type Chunk = { stamp: string; nested: boolean; rows: { row: Row; where: Where; notes?: string[]; role: FlowRole; entry: number; high: number; natural: number; low: number; deep?: number; turns?: boolean; ends?: boolean; clears?: boolean; bars?: boolean; shown?: { short: boolean; give?: Give }; apart?: boolean }[]; entries: { text: string; sure?: string; size: string; heading: boolean; row: number; starts: number[]; places: [number, number][] }[] };
const chunks = new WeakMap<object, Chunk>();
/** How much of the space above a row is of \medskip and the like, which TeX may stretch and shrink. */
const gives = new WeakMap<Row, number>();
/** Lines the browser made higher than the look has them (a fraction in the text): px above and below. */
const extras = new WeakMap<PMNode, { up: number[]; down: number[] }>();
/** Heights of the cards that are not a text, px. */
let heights = new WeakMap<HTMLElement, number>();
const cardText = new WeakMap<HTMLElement, { height: number; text: string }>();

const zoomOf = pageZoom;
/** The browser keeps lengths in 1/64 of a pixel of the screen, so zoom and the scale of the screen decide how fine they are. */
const gridOf = () => 64 * zoomOf() * (window.devicePixelRatio || 1);
/** What a line of the text and of every heading really takes: neither the line of the look cut to the grid nor rounded to it. */
let tallStamp = "", talls: number[] = [], nudges = { text: 0, note: 0 };
function lineTalls(stamp: string): number[] {
  if (stamp === tallStamp) return talls;
  const probe = document.createElement("div"), tags = ["p", "h1", "h2", "h3", "h4"];
  probe.className = "ProseMirror"; probe.setAttribute("aria-hidden", "true"); probe.style.cssText = "position:absolute;left:0;top:0;visibility:hidden";
  for (const tag of [...tags, ...Object.values(SIZE_LINES)]) { const el = document.createElement(typeof tag === "string" ? tag : "p"); if (typeof tag === "number") el.style.lineHeight = tag * PX + "px"; for (let i = 0; i < 8; i++) el.append(i ? document.createElement("br") : "", "x"); probe.append(el); }
  lookPaper()!.append(probe);
  talls = [...probe.children].map(el => boxOf(el) / 8);
  // Ascent and descent of a font are whole pixels in the browser, so a baseline stands a little higher than TeX would have it.
  const look = pageLookNow()!, note = document.createElement("li"), notes = document.createElement("ol");
  notes.className = "lab-footnotes"; notes.style.cssText = "position:absolute;visibility:hidden"; notes.append(note); lookPaper()!.append(notes);
  const nudge = (el: Element, size: number, line: number) => {
    const mark = document.createElement("span"), top = el.getBoundingClientRect().top;
    mark.style.cssText = "display:inline-block;width:0;height:0"; el.prepend("x", mark);
    return baselineIn(size, line) * PX - (mark.getBoundingClientRect().bottom - top) / zoomOf();
  };
  nudges = { text: nudge(probe.firstElementChild!, look.body.size, look.body.line), note: nudge(note, look.footnotes.size, look.footnotes.line) };
  probe.remove(); notes.remove(); tallStamp = stamp;
  return talls;
}
const boxOf = (el: Element) => el.getBoundingClientRect().height / zoomOf();

/** New words of a tracked change; the PDF has the sign of their author behind them, so they are a piece of their own. */
const trackedText = (source: string) => { const words = /^\\(?:added|replaced)\s*(?:\[[^\]]*\]\s*)?\{((?:[^{}]|\{[^{}]*\})*)\}/u.exec(source)?.[1]; return words ? "\n" + plainText(words) + "\n" : "\n"; };
/** The text of a paragraph as the PDF has it, for finding its place there; a formula or a number is only an end of line. */
function printedOf(node: PMNode): { text: string; sure?: string; places: [number, number][] } {
  let text = "", sure = "", raw = false;
  const places: [number, number][] = [];
  node.forEach((child, at) => {
    const from = text.length;
    places.push([from, at]);
    const mark = child.marks.find(m => m.type.name === "added"), goesOn = !mark || node.nodeAt(at + child.nodeSize)?.marks.some(m => m.eq(mark));
    if (child.isText) text += child.text + (goesOn ? "" : "\n");
    else if (child.type.name === "raw") { const source = child.attrs.source as string; if (/^\\(?:url|nolinkurl|href|textcolor|text[a-z]{2}|emph|uv|enquote|mbox)(?![A-Za-z@])/u.test(source)) text += plainText(source); else text += trackedText(source); }
    else text += child.type.name === "hard_break" ? " " : "\n";
    if (child.type.name === "raw") { raw = true; sure += "\n"; } else sure += text.slice(from);
  });
  return { text, ...raw ? { sure } : {}, places };
}
/** How high the letters of a line are, pt: TeX lets the text under a heading of the thesis (its headings
 *  have a \\strut), and a heading that opens a page of the other papers, stand by it. */
const pen = document.createElement("canvas").getContext("2d")!, highs = new Map<string, number>();
function highOf(text: string, font: string, size: number): number {
  const id = font + "|" + size + "|" + [...new Set(text.normalize("NFC"))].filter(c => /[^\s.,a-ce-gj-km-su-z]/u.test(c)).sort().join("");
  let high = highs.get(id);
  if (high === undefined) { pen.font = `100px "lab-${familyOfFont(font)}"`; highs.set(id, high = pen.measureText(id.split("|")[2] + "x").actualBoundingBoxAscent / 100 * size); }
  return high;
}
const lows = new Map<string, number>();
/** How deep the letters of a line reach, pt: TeX puts the space of a picture under them, not under the baseline. */
function lowOf(node: PMNode, from: number, to: number, look: Look): number {
  let text = "";
  node.forEach((child, at) => { if (at + child.nodeSize > from && at < to) text += child.isText ? child.text!.slice(Math.max(0, from - at), to - at) : child.type.name === "raw" ? plainText(child.attrs.source as string) : ""; });
  const id = [...new Set(text)].filter(c => /[^\s\p{Lu}a-fh-ik-or-xz0-9.]/u.test(c)).sort().join("");
  let low = lows.get(id);
  if (low === undefined) { pen.font = `100px "lab-${familyOfFont(look.body.font)}"`; lows.set(id, low = Math.max(0, pen.measureText(id + "x").actualBoundingBoxDescent) / 100 * look.body.size); }
  return low;
}
/** The depth the distances of pdf-look.ts and page-look.ts already have in them: above and below a picture, a table with its
 *  caption under it and one with its caption above, with \\hline or with the rules of booktabs (measured on the samples and on the papers of the tests). */
const LOW = { figure: [2.33, 2.33], under: [.1, 2.45], over: [0, 0], rules: [0, .3] } as const;
/** What is still missing above a float: the depth of the text over it, or, with LOW for a text already in it, of a heading, which pdf-look.ts has measured
 *  without letters that hang down; of the float over it what its caption reaches down. */
const overFloat = (above: FlowRole | null, low: number, over: number, look: Look) => !above ? 0 : (above.role === "heading" ? 2.33 + (look.id === "thesis" ? 0 : low) : above.role === "formula" ? Math.min(low, 4.35) : low) - over;
/** How deep the last line of a float reaches: a caption under it, with the strut of the caption package always as far. */
const sunkOf = (card: HTMLElement, look: Look, over: boolean) => over || !card.querySelector(".lab-cap:not(.lab-cap-part)") ? 0 : look.captions.strut || /[gjpqyýQ,;()]/u.test(captionOf(card)) ? 2.33 : 0;
/** Height of what the first line has besides letters: marks of notes, formulas. `to`: where the line ends. */
const math = new Map<string, number>();
function highLine(node: PMNode, to: number, look: Look, own: Pick<Look["body"], "font" | "size"> = look.body): number {
  let high = 0, text = "";
  node.forEach((child, at) => {
    if (at >= to) return;
    if (child.isText) {
      const own = child.text!.slice(0, to - at);
      if (child.marks.some(m => m.type.name === "smallcaps")) high = Math.max(high, highOf(own, fontOf({ caps: true }, look.body.size), look.body.size)); else text += own;
    } else if (noteOf(child) !== null && !/^\\footnotetext/u.test(child.attrs.source ?? "")) high = Math.max(high, NOTE_MARK);
    else if (child.type.name === "math") {
      const tex = child.attrs.tex as string;
      let known = math.get(tex);
      if (known === undefined) {
        const box = document.createElement("span");
        box.innerHTML = drawMath(tex);
        math.set(tex, known = Math.max(0, ...[...box.querySelectorAll<HTMLElement>(".katex-html>.katex-base>.katex-strut")].map(s => (parseFloat(s.style.height) || 0) + (parseFloat(s.style.verticalAlign) || 0))));
      }
      high = Math.max(high, known * look.body.size * .98);
    } else if (child.type.name === "raw") {
      text += plainText(child.attrs.source as string);
      if (/\\textsuperscript(?![A-Za-z@])/u.test(child.attrs.source as string)) high = Math.max(high, NOTE_MARK);
    }
  });
  return Math.max(high, highOf(text, own.font, own.size));
}
/** Letters with a stem (12 pt); the distances of pdf-look.ts were measured with them. */
const STEM = 8.33, NOTE_MARK = 9.64;
function noteRow(row: Row, notes: string[]) {
  if (!notes.length) return;
  row.noteLines = notes.reduce((n, t) => n + noteLines(t), 0);
  row.note = row.noteLines * pageLookNow()!.footnotes.line;
}
const isBarrier = (node: PMNode | null) => node?.type.name === "raw" && /^\\FloatBarrier(?![A-Za-z@])/u.test(node.attrs.source as string);
const isClear = (node: PMNode | null) => node?.type.name === "raw" && CLEARS.test(node.attrs.source as string);
const isTurn = (node: PMNode | null) => node?.type.name === "raw" && /^\\(?:newpage|clearpage|cleardoublepage)(?![A-Za-z@])/u.test(node.attrs.source as string);
function chunkOf(block: { node: PMNode; lines?: Map<number, Spaced> }, single: number, { size: letters, line: apartBy }: { size?: SizeName; line?: number }, look: Look, grid: number, talls: readonly number[], stamp: string): Chunk {
  const old = chunks.get(block.lines!);
  if (old?.stamp === stamp) return old;
  const cut = (pt: number) => Math.trunc(pt * PX * grid + 1e-3) / grid, out: Chunk = { stamp, nested: false, rows: [], entries: [] };
  for (const [pos, { laid, before, own, at, item, give }] of block.lines!) {
    const node = pos === 0 && block.node.isTextblock ? block.node : block.node.nodeAt(pos - 1)!, level = single || (node.type.name === "heading" ? node.attrs.level as number : 0);
    const more = extras.get(node), { text, sure, places } = printedOf(node), first = out.rows.length, starts: number[] = [], lines = laid?.lines ?? [], count = Math.max(1, lines.length), entry = out.entries.length;
    const notes: [number, string][] = [];
    node.forEach((child, offset) => { const note = noteOf(child); if (note !== null) notes.push([offset, note]); });
    const role: FlowRole = level ? { role: "heading", level: level - 1 } : item ? { role: "item" } : { role: "paragraph" };
    const where: Where = { at: "node", pos: at, own: cut(own) };
    if (level) {
      const h = look.headings[level - 1], rise = baselineIn(h.size, h.line), tall = count * talls[level] + (more ? sum(more.up) + sum(more.down) : 0), top = h.newPage ? h.top - rise : undefined;
      const row: Row = { kind: "heading", before, height: tall / PX + (top ?? 0), tall, rise: rise + (top ?? 0), depth: h.line - rise, ascent: look.id === "thesis" ? h.top : Math.max(12, highOf(text + "1", h.font, h.size)), ...top !== undefined ? { top, forced: true } : {} };
      noteRow(row, notes.map(n => n[1]));
      out.rows.push({ row, where, role, entry, high: 0, low: look.id === "thesis" ? HEADING_LOW[level - 1] ?? 0 : lowOf(node, 0, Infinity, look) * h.size / look.body.size, ...look.id === "thesis" ? { deep: .3 * h.line } : {}, natural: before, ...notes.length ? { notes: notes.map(n => n[1]) } : {} });
      starts.push(0);
    } else {
      const { size } = look.body, line = apartBy ?? look.body.line, rise = baselineIn(size, look.body.line) - look.body.line + line, face = letters ? { font: fontOf({}, SIZES[letters]), size: SIZES[letters] } : look.body, higher = face.size > size;
      let begin = 0;
      for (let i = 0; i < count; i++) {
        // `begin`: where the paragraph of the item with this line begins; `apart`: here, `apart` pt under the one above it.
        const apart = i ? lines[i].apart : undefined;
        if (apart !== undefined) begin = i;
        const up = more?.up[i] ?? 0, down = more?.down[i] ?? 0, from = lines[i]?.from ?? 0, tall = (apartBy ? talls[5 + Object.values(SIZE_LINES).indexOf(apartBy)] : talls[0]) + up + down, end = lines[i + 1]?.from ?? Infinity;
        const inset = insetHigh(node, from, end);
        const row: Row = { kind: "line", before: apart ?? (i ? 0 : before), height: tall / PX, tall, rise: rise + up / PX, depth: line - rise, low: lowOf(node, from, end, look) * face.size / size, ...higher ? { ascent: highOf(node.textBetween(from, Math.min(end, node.content.size)), face.font, face.size) } : {}, ...inset ? { ascent: inset } : {}, first: i === begin, last: i === count - 1 || lines[i + 1]?.apart !== undefined, ...lines[i]?.hyphen ? { hyphen: true } : {} };
        // A formula on lines of its own; no page ends above it. The empty line over one that begins a text is the first of a page then.
        const shown = lines[i]?.shown, over = lines[i - 1]?.shown;
        if (shown) Object.assign(row, { tall: cut(shown.up) + cut(shown.height), height: shown.up + shown.height, rise: shown.empty ?? shown.up + shown.rise, depth: shown.height - shown.rise, low: shown.height - shown.rise, ...shown.give ? { ascent: shown.rise, table: [...shown.give.cells.querySelectorAll("tr")].map(row => [...row.querySelectorAll("td,th")].map(shownIn).join(" ")).join("\n") } : { formula: true } });
        if (shown || over) Object.assign(row, { before: (over ? over.under : row.before) + (over && apart || 0), stretch: 3, shrink: (shown && !shown.short ? 7 : 0) + (over ? over.short ? 3 : 7 : 0), penalty: over ? 0 : 10000 });
        // Around a table it is the space of a paragraph or of center, where a page may end.
        const give = [shown?.give && (shown.give.above ?? [0, 0]), over?.give && (over.give.under ?? [0, 0])], centred = shown?.give?.above || over?.give?.under;
        if (give[0] || give[1]) {
          const formula = shown && !give[0] ? [3, shown.short ? 0 : 7] : over && !give[1] ? [3, over.short ? 3 : 7] : [0, 0];
          Object.assign(row, { stretch: sum([formula[0], ...give.map(g => g?.[0] ?? 0)]), shrink: sum([formula[1], ...give.map(g => g?.[1] ?? 0)]), ...centred ? { penalty: -51 } : {} });
        }
        if (apart !== undefined) Object.assign(row, { stretch: (row.stretch ?? 0) + (apart ? 2.5 : 0), shrink: (row.shrink ?? 0) + (apart ? 1 : 0), penalty: centred ? -51 : 0 });
        // \displaywidowpenalty; under a heading a page may not end behind the first line of a text at all.
        else if (i > begin && !shown && !over && lines[i + 1]?.shown && (i > begin + 1 || out.rows.length > 1)) row.penalty = (i > begin + 1 ? 0 : 150) + (lines[i + 1].shown!.give ? 150 : 50) + (lines[i - 1].hyphen ? 100 : 0);
        else if (i > begin + 1 && !shown && !over && lines[i - 2]?.shown) row.penalty = 150 + (i === count - 1 ? 150 : 0) + (lines[i - 1].hyphen ? 100 : 0);
        // A line that begins inside an atom: behind which of its cuts.
        let inside = -1;
        if (i && lines[i - 1].inside !== undefined) for (let j = i - 1; j >= 0 && lines[j].inside !== undefined && lines[j].to === lines[i - 1].to; j--) inside++;
        const own = notes.filter(([at]) => at >= (i ? from : 0) && at < end).map(n => n[1]);
        noteRow(row, own);
        out.rows.push({ row, ...apart !== undefined ? { apart: true } : {}, where: apart !== undefined ? { at: "node", pos: pos + from, own: 0 } : i && (shown || over) ? { at: "node", pos: pos + 1 + from - (shown ? 0 : 1), own: 0, under: !shown } : i ? { at: "line", pos: pos + 1 + (inside >= 0 ? lines[i - 1].to - 1 : from), cut: inside } : where, role, entry, high: !i && look.id === "thesis" ? Math.max(0, highLine(node, end, look, face) - STEM) : 0, low: i === count - 1 ? row.low! : 0, natural: row.before, ...own.length ? { notes: own } : {}, ...shown ? { shown } : {} });
        starts.push(from);
      }
    }
    if (give) gives.set(out.rows[first].row, give);
    // \\newpage before the first word or behind the last one.
    if (isTurn(node.firstChild)) { out.rows[first].turns = true; if (isClear(node.firstChild)) out.rows[first].row.clear = true; }
    if (node.childCount > 1 && isTurn(node.lastChild)) { out.rows[out.rows.length - 1].ends = true; if (isClear(node.lastChild)) out.rows[out.rows.length - 1].clears = true; }
    if (node.childCount > 1 && isBarrier(node.lastChild)) out.rows[out.rows.length - 1].bars = true;
    out.entries.push({ text, ...sure !== undefined ? { sure } : {}, size: count + "|" + notes.length, heading: level > 0 && level < 4, row: first, starts, places });
  }
  // The last text of a list in a list: two lists end there.
  const end = [...block.lines!.keys()].pop();
  out.nested = end !== undefined && end > 0 && block.node.resolve(end).depth > 3;
  chunks.set(block.lines!, out);
  return out;
}
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

/** What stands for a part the template makes: its pages in the last PDF, or nothing yet. */
/** `under`, `over`: text stands above or below it on the same page, so the strip has the space towards it in it. */
/** `lift`: how much higher than the box of the line above it ends the strip begins, pt: a drawing may stand right under the letters. */
/** `blank`: the last of its pages is empty: TeX left it before an abstract higher than a page. */
type Picture = { pieces: (Shot & { lift?: number; whole: boolean; cover: boolean; under?: boolean; over?: boolean })[]; count: number; first: number; blank?: boolean };
let pictures = new Map<string, Picture>();
const madeKeys = new WeakMap<readonly PagePart[], Map<PagePart, string[]>>();
/** Which parts of the PDF a card stands for: one card may make several (commands under each other without a blank line). */
function keysOf(part: PagePart): string[] {
  const parts = lookParts();
  let keys = madeKeys.get(parts);
  if (!keys) {
    const seen = new Map<Made, number>();
    madeKeys.set(parts, keys = new Map());
    const blocks = new Map<string, number>();
    for (const p of parts) if (p.source !== undefined) { const n = blocks.get(p.source) ?? 0; blocks.set(p.source, n + 1); keys.set(p, ["block|" + n + "|" + p.source]); }
    for (const p of parts) if (p.made) keys.set(p, (p.mades ?? [p.made]).map(made => { const n = seen.get(made) ?? 0; seen.set(made, n + 1); return made + "|" + n; }));
  }
  return keys.get(part) ?? [];
}
let joinedPictures = new Map<string, Picture>();
/** What the last PDF has for a card, one part after another. */
function pictureOf(part: PagePart): Picture | undefined {
  const keys = keysOf(part), found = keys.flatMap(k => pictures.get(k) ?? []);
  if (found.length < 2) return found[0];
  const id = keys.join();
  let all = joinedPictures.get(id);
  if (!all) joinedPictures.set(id, all = { pieces: found.flatMap(p => p.pieces), count: found.reduce((n, p) => n + p.count, 0), first: found[0].first });
  return all;
}
const pdfPageCounts = new Map<string, number | null>();
/** The pages of a PDF of the paper (the assignment with the declaration from the school), read once; null until then. */
function pagesInPdf(file: string): number | null {
  const id = root + "|" + file;
  if (!pdfPageCounts.has(id)) {
    pdfPageCounts.set(id, null);
    void (async () => {
      try {
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await invoke<ArrayBuffer>("read_binary", { root, rel: file.replace(/^\.\//u, "") })) }).promise;
        pdfPageCounts.set(id, doc.numPages); void doc.destroy();
        if (on) layOut();
      } catch { /* no such file: as many pages as the template makes itself */ }
    })();
  }
  return pdfPageCounts.get(id) ?? null;
}
/** The class sets the first abstract as one box. When it is higher than a page, TeX leaves the page before it empty. */
function lateBox(flow: Flow, look: Look) {
  const { rows, part } = flow, parts = lookParts(), at = rows.findIndex((_, i) => i > 0 && parts[part[i - 1]].made === "title" && parts[part[i]].made !== "title");
  // Its title is a card of its own, so the first line of the text only follows it.
  if (at < 0 || !rows[at].forced || !parts[part[at]].front || !rows[at + 2]?.boxed) return;
  // The pages of the last PDF above it have that empty one already.
  if (pictureOf(parts[part[at - 1]])?.blank) return;
  let height = rows[at].height, end = at + 1;
  while (end === at + 1 || rows[end]?.boxed) { height += rows[end].before + rows[end].height; end++; }
  if (height > look.page.textHeight) rows[at].late = true;
}
const NAMES: Record<Made, string> = { title: "Titulní strana", contents: "Obsah", figures: "Seznam obrázků", tables: "Seznam tabulek", bibliography: "Seznam literatury" };
/** Pages a card of the template stands for while there is no PDF; the lists of a thesis have a page each. */
/** The pages the template will make here, by name, before a PDF shows them. `rest`: the text goes on under the last one, which has only so much, pt. */
function pagesFor(part: PagePart, look: Look): { names: string[]; rest?: number } {
  const mades = part.mades ?? [part.made!], title = mades[0] === "title" && look.id !== "article", thesis = look.id === "thesis";
  const out = title ? thesis ? [...lookFront(pagesInPdf).pages] : [NAMES.title] : [], lists = mades.slice(Number(title)), first = lists.length ? NAMES[lists[0]] : "";
  if (!lists.length || !thesis && (lists[0] === "bibliography" || lists[0] === "title")) return { names: out.length ? out : [first] };
  const counted = lists.filter(kind => kind !== "bibliography"), { pages, rest } = listPages(counted, look);
  // The lists of a semester paper follow each other on the page.
  if (!thesis) return { names: [...out, ...Array.from({ length: pages[0] ?? 1 }, (_, i) => i ? `${first}, ${i + 1}. strana` : first)], ...part.ends ? {} : { rest } };
  for (const kind of lists) { const count = kind === "bibliography" ? literaturePages(look) ?? 1 : pages[(counted as Made[]).indexOf(kind)] ?? 1; for (let i = 0; i < count; i++) out.push(i ? `${NAMES[kind]}, ${i + 1}. strana` : NAMES[kind]); }
  return { names: out };
}

/** A long table as TeX sees it (page-tables.ts). Of every row: where it stands in the card and what it takes there, px, and without its rules, pt. `above`: where the table begins. */
type Long = { key: string; table: LongTable; pieces: TablePiece[]; text: { text: string; starts: number[] }; tops: number[]; texts: number[]; above: number };
const longs = new WeakMap<HTMLElement, Long>();
function longOf(card: HTMLElement): Long | null {
  const grid = card.querySelector<HTMLTableElement>(".lab-foreign-table"), table = card.classList.contains("pdf-long-table") && grid ? longTable(card) : null, rows = table ? [...grid!.rows] : [];
  if (!table || rows.length !== Math.max(-1, ...[table.first, table.head, table.foot, table.last, table.body].flatMap(p => p?.rows ?? [])) + 1) return null;
  const zoom = zoomOf(), above = (grid!.getBoundingClientRect().top - card.getBoundingClientRect().top) / zoom, key = [heights.get(grid!), round(above), rows.length, gridOf()].join("|"), known = longs.get(grid!);
  if (known?.key === key) return known;
  // Its rows are measured with the borders they have when it is divided.
  const split = grid!.classList.contains("pdf-split"), tops: number[] = [], texts: number[] = [];
  grid!.classList.add("pdf-split");
  let top = above;
  for (const row of rows) { const tall = boxOf(row); tops.push(top); top += tall; texts.push(tall / PX); }
  if (!split) grid!.classList.remove("pdf-split");
  for (const part of [table.first, table.head, table.foot, table.last, table.body]) part?.rows.forEach((r, i) => { texts[r] -= (part.rules[i]?.width ?? 0) + (i === part.rows.length - 1 ? part.rules[i + 1]?.width ?? 0 : 0); });
  const pieces = longPieces(table, texts, above / PX), words = (list: number[]) => list.map(r => [...rows[r].cells].map(shownIn).join(" ")).join(" "), begin = table.first ?? table.head;
  let text = captionOf(card);
  const starts = pieces.map((p, n) => { const at = text.length + 1; text += "\n" + words(!n && begin ? begin.rows : p.closes ? (table.last ?? table.foot)!.rows : p.rows); return at; });
  starts[0] = 0;
  const long: Long = { key, table, pieces, text: { text, starts }, tops, texts, above };
  if (pieces.length < 2) return null;
  longs.set(grid!, long);
  return long;
}
function build(look: Look): Flow | null {
  const parts = lookParts(), flow: Flow = { rows: [], part: [], where: [], base: [], notes: [], entries: [], entryOf: [], floats: new Map() }, grid = gridOf(), stamp = [grid, look.id, look.engine].join("|");
  const talls = lineTalls(stamp), template = look.id === "thesis" ? "thesis" : "semester", put = (row: Row, part: number, where: Where, base: number, entry: number, notes?: string[]) => { flow.rows.push(row); flow.part.push(part); flow.where.push(where); flow.base.push(base); flow.entryOf.push(entry); flow.notes.push(notes); };
  let above: FlowRole | null = null, nested = false, turn = false, barred = false, covered = false, low = 0, deep = 0, shift = 0, joined = false, strut = false, tabled = false, sunk = 0, boxed: string | null = null;
  // What stands above the figures right above the next part: they may all be somewhere else, and then it follows that.
  let base: { index: number; above: FlowRole | null; low: number; nested: boolean; rows: number[] } | null = null;
  const freed = (free: FloatItem["free"]) => { for (const row of base?.rows ?? []) flow.floats.get(row)!.free = free; };
  // The rows \clearpage stands above.
  const cleared: number[] = [];
  for (const [index, part] of parts.entries()) {
    if (part.card && part.note) noteAbove(flow, noteText(part.card));
    if (!part.card || part.kind === "hidden") continue;
    // `forced` is what the source says; under a picture of a whole page a page begins as well, but only while the picture is there.
    const gap = gapOf(index) ?? 0, forced = turn || !!part.turn, covers = covered, front = isFront(part, look), bar = barred || !!part.barrier;
    turn = barred = covered = false;
    if (part.clear) cleared.push(flow.rows.length);
    if (!front) boxed = null;
    if (part.kind === "text" && !part.picture) {
      if (!part.view) return null;
      const { blocks, fresh } = lookBlocks(part.view);
      if (!fresh) return null;
      let offset = 0;
      // A quotation and a centred text are lists to TeX.
      const quoted = part.env === "Citát" || part.env === "Na střed";
      blocks.forEach((block, b) => {
        if (!block.lines) return;
        const chunk = chunkOf(block, part.single, lookSize(index), look, grid, talls, stamp), entry = flow.entries.length, start = flow.rows.length, opened: boolean[] = [];
        chunk.rows.forEach((r, i) => {
          const { row, role: own } = r, role: FlowRole = quoted && own.role === "paragraph" ? { role: "item" } : own;
          // What \\ divides are lines of one paragraph. Behind \\[…] a page may end freely.
          if (part.apart && !b && !i) { row.first = false; if (parseFloat(part.apart)) row.penalty = 0; const line = flow.rows[flow.rows.length - 1]; if (line?.kind === "line") line.last = false; }
          const opens = !r.apart && (r.row.kind === "heading" || row.first), under = above?.role === "heading", behind = b || i ? 0 : behindNotes(index);
          if (behind) row.behind = behind;
          if (!b && !i && base) {
            const over = base.above, { stretch, shrink, penalty } = glueOf(role, over, template), gap = gapOf(index, base.index) ?? 0, give = giveAt(index, base.index);
            freed({ before: gap + (opens && over?.role === "heading" ? r.high : 0), stretch: stretch + give, shrink: give + (shrink === 8 && gap < (template === "thesis" ? 11.5 : 17.5) ? 6 : shrink - (base.nested && over?.role === "item" && role.role !== "item" && shrink > 4 ? 4 : 0)), penalty });
            base = null;
          }
          if (opens) {
            // Between two paragraphs of one quotation or centred text is only the space of its paragraphs.
            const inner = quoted && own.role === "paragraph" && above?.role === "item" && (b ? blocks[b - 1].node.isTextblock : lookParts()[index - 1]?.env === part.env);
            const { stretch, shrink, penalty } = inner ? part.env === "Citát" && !part.indented ? { stretch: 2.5, shrink: 1, penalty: 0 } : { stretch: template === "thesis" ? 1 : 0, shrink: 0, penalty: 0 } : glueOf(role, above, template);
            // Without a blank line in the source a list has no \partopsep, so 2 pt less to give.
            if (part.run && !b && !front) { row.stretch = 5.2; row.shrink = 1; row.penalty = -300; }
            else if (i && chunk.rows[i - 1].shown?.give?.item && role.role === "item") { const [stretch, shrink] = chunk.rows[i - 1].shown!.give!.item!; Object.assign(row, { stretch, shrink, penalty }); }
            else if (i && chunk.rows[i - 1].shown && !chunk.rows[i - 1].shown!.give && role.role === "item") Object.assign(row, chunk.rows[i - 1].shown!.short ? { stretch: 6, shrink: 4 } : { stretch: 5.5, shrink: 8 }, { penalty });
            else { row.stretch = stretch; row.shrink = shrink === 8 && (b || i ? r.natural : gap) < (template === "thesis" ? 11.5 : 17.5) ? 6 : shrink; row.penalty = penalty; }
            // \medskip and the like in the text give more; \vspace{…} does not.
            const give = b || i ? gives.get(row) : giveAt(index);
            if (give) { row.stretch = (row.stretch ?? 0) + give; row.shrink = (row.shrink ?? 0) + give; }
            // Where two lists end at once, TeX puts the space of the inner one twice; it gives less.
            if (nested && above?.role === "item" && role.role !== "item" && row.shrink! > 4) row.shrink! -= 4;
            nested = false; above = role;
          }
          const top = !b && !i;
          if (top) row.given = gap;
          else row.given = r.natural;
          row.before = top && joined ? 0 : row.given! + (opens && (under || strut) ? r.high : 0) + (top ? tabled && role.role !== "heading" ? Math.max(shift, -5.2) : shift : 0);
          joined = strut = tabled = false;
          low = r.low; deep = r.deep ?? low; shift = 0;
          const source = top && forced || row.top !== undefined || !!r.turns || turn;
          row.forced = source || top && covers;
          row.barrier = top && bar || barred || undefined;
          barred = !!r.bars;
          if (opens) opened[r.entry] = source;
          turn = !!r.ends; if (r.clears) cleared.push(flow.rows.length + 1);
          // The class sets an abstract as one box: whatever does not fit on its page is not printed at all.
          if (front) { row.boxed = boxed === part.env || !top; if (row.boxed) row.penalty = 10000; boxed = part.env; }
          put(row, index, top ? { at: "card" } : r.where, offset, entry + r.entry, r.notes);
        });
        chunk.entries.forEach((e, n) => flow.entries.push({ ...e, row: start + e.row, part: index, forced: !!opened[n] }));
        if (chunk.rows.length) nested = chunk.nested;
        offset += block.node.nodeSize;
      });
      continue;
    }
    const entry = flow.entries.length, first = flow.rows.length, tall = heights.get(part.card) ?? (heights.set(part.card, boxOf(part.card)), heights.get(part.card)!);
    // The template printed nothing for it (a list of literature without a citation): it takes no place.
    const nothing = part.made === "bibliography" && !part.mades?.[1] && !pictureOf(part) && lookLiterature(look);
    // What the PDF shows no literature for cites the same now: it stays so while the text is newer.
    const empty = !!part.made && !!paperText() && compared && !pictureOf(part) && (!paperStale() || part.made === "bibliography" && !part.mades?.[1] && citedRead !== null && citedKeys() === citedRead) || !!nothing && !nothing.length;
    if (part.made) part.card.classList.toggle("pdf-hang", empty);
    if (empty) continue;
    if (part.made || pictureOf(part)) {
      base = null;
      const picture = pictureOf(part), page = look.page;
      // The front pages and the lists of a thesis have pages of their own, in the other papers only the title page has. As a chapter (`top`) they put out the floats that wait.
      const alone = part.made === "title" ? look.id !== "article" : !!part.made && look.id === "thesis";
      if (picture) picture.pieces.forEach((p, n) => {
        const row: Row = p.whole ? { kind: "box", before: n ? 0 : gap, height: page.textHeight, tall: page.height * PX, forced: alone, ...alone && !n ? { top: 0 } : {}, whole: true, bare: true, ...p.cover ? { cover: true } : {} }
          : { kind: "box", before: p.under ? -(p.lift ?? 0) : n ? 0 : gap, given: n ? 0 : gap, ...p.cover ? { cover: true } : {}, height: (p.to - p.from) * 72.27 / 72, tall: (p.to - p.from) * 96 / 72, rise: 12, ascent: 12, forced: part.source !== undefined ? !n && !p.under && (forced || covers) : n ? p.page !== picture.pieces[n - 1].page : forced || covers };
        put(row, index, n ? { at: "shot", n } : { at: "card" }, 0, entry);
        covered = p.whole; joined = !!p.over;
      });
      else {
        // Every page that will come has its own empty sheet, so the numbers behind them are the ones of the PDF.
        const { names, rest } = pagesFor(part, look), title = part.made === "title" ? look.id === "thesis" ? lookFront(pagesInPdf).pages.length : look.id !== "article" ? 1 : 0 : 0;
        // The list of a semester paper goes on under the text, one source after another.
        const lines = nothing && look.id !== "thesis" ? nothing : null;
        coming.set(part, { names, rest, ...lines ? { rows: lines.length } : {} });
        if (lines) lines.forEach((line, n) => put({ ...line, before: n ? line.before : Math.max(gap, line.before), given: n ? line.before : gap, tall: line.height * PX, ...n ? {} : { forced: forced || covers } }, index, n ? { at: "shot", n } : { at: "card" }, 0, entry));
        else names.forEach((_, n) => {
          const some = rest !== undefined && n === names.length - 1 ? Math.max(rest, 48) : 0, whole = names.length > 1 && !some, height = some || tall / PX;
          put({ kind: "box", before: n ? 0 : gap, given: n ? 0 : gap, height: whole ? page.textHeight : height, tall: (whole ? page.height : height) * PX, rise: 12, forced: n > 0 || alone || forced || covers, ...alone && !n ? { top: 0 } : {},
            ...whole ? { whole: true } : {}, ...n < title ? { bare: true, cover: true } : {} }, index, n ? { at: "shot", n } : { at: "card" }, 0, entry);
        });
      }
      flow.entries.push({ text: part.made ? "" : textOf(part.card, 0), size: part.made ?? part.source ?? "", row: first, part: index, starts: [0], places: [], forced: alone || forced });
      turn = part.ends || !!part.made && look.id === "thesis" || part.mades?.[part.mades.length - 1] === "title" && look.id !== "article";
      above = null;
      continue;
    }
    // A picture without a figure is a line of the text.
    const heading = typeof part.kind === "object", formula = part.kind === "equation" || part.kind === "formula", bare = part.bare ? bareBox(index) : null, line = part.picture ?? bare;
    const role: FlowRole = heading ? { role: "heading", level: 1 } : formula ? { role: "formula", short: shortFormula(index) } : line ? { role: part.env === "Citát" || part.env === "Na střed" ? "item" : "paragraph" } : { role: "float" }, { stretch, shrink, penalty } = glueOf(role, above, template), give = giveAt(index);
    const notes = heading ? [] : noteMarks(part.card).map(noteText), h = look.headings[1], rise = heading ? baselineIn(h.size, h.line) : bare ? bare.rise : part.picture ? part.picture.height : formula ? tall / PX - look.body.line + baselineIn(look.body.size, look.body.line) : 0;
    // A picture that opens a page is one TeX put to the top: what follows stands 32 pt under it.
    const float = role.role === "float", [over, below] = LOW[!part.card.querySelector("table") ? part.card.classList.contains("pdf-cap-over") ? "over" : "figure" : part.card.querySelector(".lab-cap~*:is(table,:has(table))") && !part.card.classList.contains("pdf-below") ? part.card.querySelector(".pdf-heavy-bottom") ? "rules" : "over" : "under"];
    // Two pictures in a row: the depth of the text above the first one is still what misses under the second one.
    const long = float && !front ? longOf(part.card) : null, lift = (above: FlowRole | null, low: number) => long && above?.role === "heading" ? look.id === "thesis" ? 0 : low : overFloat(above, low, over, look);
    const more = float ? lift(above, above?.role === "float" ? sunk : low) - (above?.role === "formula" && parts[visibleAbove(index)]?.kind === "equation" ? .67 : 0) : formula && !tabled ? shift + (above?.role === "float" && boxedFormula(index) ? low - 2.33 : 0) : 0, held = float && heldFloat(part);
    let alone: FloatItem["free"];
    if (base) { const own = glueOf(role, base.above, template), give = giveAt(index, base.index); alone = { before: (gapOf(index, base.index) ?? 0) + (float ? lift(base.above, base.low) : 0), stretch: own.stretch + give, shrink: own.shrink + give, penalty: own.penalty }; freed(alone); }
    const ask = float && above && !forced && !covers && !joined && part.ask && !/H/u.test(part.ask) ? part.ask : null;
    if (!ask) base = null; else if (!base) base = { index: visibleAbove(index), above, low: above?.role === "float" ? sunk : low, nested, rows: [] };
    // Under a float the depth of the line above it counts, under the box [H] makes nothing does.
    if (!float || held || !above) low = formula ? Math.min(formulaLow(index), HEADING_LOW[0]) : 0;
    // What stands under a long table is as far from it as the depth of its head lets it, or of what is above a table without one.
    if (long) low = long.table.first ?? long.table.head ? long.pieces[0].depth : above?.role === "heading" ? deep : low;
    tabled = !!long; strut = float && !held && !long && look.id === "thesis" && (above?.role === "heading" || above?.role === "float" && strut); sunk = float && !long ? sunkOf(part.card, look, !over) : 0;
    shift = long ? -low : float ? below - low - (over ? 2.33 - sunk : 0) : 0;
    const deeper = float && !held && !long ? 3.5 - shift + sunk - (part.tied && !parts[visibleBelow(index)]?.joined[0] ? look.body.skip : 0) : 0;
    const row: Row = { kind: heading ? "heading" : "box", before: joined ? 0 : gap + more, given: gap, ...deeper ? { under: deeper } : {}, height: tall / PX, tall, forced: forced || covers, ...bar ? { barrier: true } : {}, stretch: stretch + give, shrink: shrink + give, penalty, ...heading ? { rise, ascent: h.top, depth: h.line - rise } : formula || line ? { rise, depth: bare ? bare.fall : look.body.line - baselineIn(look.body.size, look.body.line), ...line ? { low: 0 } : {} } : {} }, behind = behindNotes(index);
    if (behind) row.behind = behind;
    if (formula) row.formula = true;
    // \LTpre comes on top of the space of a heading.
    if (long && above?.role === "heading") { row.stretch! += 4; row.shrink! += 4; }
    if (front) { if (boxed === part.env) { row.boxed = true; row.penalty = 10000; } boxed = part.env; }
    joined = false;
    if (!long) noteRow(row, notes);
    if (ask && !notes.length) { row.float = boxOfFloat(part.card, look); flow.floats.set(first, { entry, alone }); base!.rows.push(first); } else base = null;
    // A table with [H] and its caption above opens a page with \abovecaptionskip.
    if (held) { const { lead } = boxOfFloat(part.card, look); if (lead) row.lead = lead; }
    if (part.card.classList.contains("pdf-long-table")) row.stiff = true;
    if (long) {
      putLong(long, row, part.card, (row, n, notes) => put(row, index, n ? { at: "row", n } : { at: "card" }, 0, entry, notes));
      flow.entries.push({ text: long.text.text, size: String(long.pieces.length), row: first, part: index, starts: long.text.starts, places: [[0, 0]], forced });
      above = role;
      continue;
    }
    put(row, index, { at: "card" }, 0, entry, notes.length ? notes : undefined);
    flow.entries.push({ text: heading ? [part.front?.title, part.front?.name].join(" ") : formula || part.picture ? "" : textOf(part.card, part.source === undefined ? tall : 0), size: part.source ?? String(Math.round(tall)), row: first, part: index, starts: [0], places: [], forced });
    above = part.kind === "chip" ? null : role;
  }
  for (const i of cleared) if (flow.rows[i]?.forced) flow.rows[i].clear = true;
  // A paper without a text is one empty sheet; the row that makes it moves no card.
  if (!flow.rows.length && parts.length) {
    put({ kind: "box", before: 0, height: look.body.line, tall: look.body.line * PX }, 0, { at: "shot", n: 0 }, 0, 0);
    flow.entries.push({ text: "", size: "", row: 0, part: 0, starts: [0], places: [] });
  }
  lateBox(flow, look);
  return flow;
}
const visibleAbove = (index: number) => { const parts = lookParts(); do index--; while (index >= 0 && (!parts[index].card || parts[index].kind === "hidden")); return index; };
const visibleBelow = (index: number) => lookParts().findIndex((p, i) => i > index && p.card && p.kind !== "hidden");
/** What \newgeometry leaves above and under the text of the title of a semester paper: 25 and 23 mm. */
const TITLE_EDGES = 48 * 72.27 / 25.4;
/** The rows of the plan for a long table. The notes of its cells stand under the page of their row. */
function putLong({ table, pieces, texts }: Long, first: Row, card: HTMLElement, put: (row: Row, n: number, notes?: string[]) => void) {
  const last = table.foot?.rows.length ?? 0, foot = table.foot ? partHeight(table.foot, texts) - (last && !table.foot.rules[last] ? .3 * pageLookNow()!.body.line : 0) : 0, { rows } = card.querySelector<HTMLTableElement>(".lab-foreign-table")!;
  pieces.forEach((p, n) => {
    const row: Row = { ...n ? { kind: "box", before: 0, penalty: p.penalty, head: p.opens } : { ...first, under: undefined, ...p.opens ? { head: p.opens } : {}, need: table.first ?? table.head ? pieces[1].height + foot : foot }, height: p.height, tall: p.height * PX, rise: p.height, depth: p.depth, ...p.tail ? {} : { within: foot }, ...p.closes ? { closes: true } : {} };
    const notes = p.rows.flatMap(r => noteMarks(rows[r]).map(noteText));
    noteRow(row, notes);
    put(row, n, notes.length ? notes : undefined);
  });
}
/** The text of a note whose number is elsewhere takes no line of the text: it stands under the page of what is above it, but not of a float, which may go to another page. */
function noteAbove(flow: Flow, text: string) {
  let k = flow.rows.length - 1;
  while (k > 0 && flow.floats.has(k)) k--;
  if (k < 0) return;
  noteRow(flow.rows[k] = { ...flow.rows[k] }, flow.notes[k] = [...flow.notes[k] ?? [], text]);
}
/** Where the box of TeX begins and ends beside the card: \@makecaption puts its space above a caption that opens the box, and what the letters of
 *  the last line do not reach is not in the box. */
function boxOfFloat(card: HTMLElement, look: Look): { lead: number; trail: number } {
  const { size, line, strut, font } = look.captions, rise = baselineIn(size, line), text = captionOf(card), over = card.classList.contains("pdf-cap-over") || !card.classList.contains("pdf-below") && !!card.querySelector(".lab-cap:not(.lab-cap-part)~*:is(.lab-table,.lab-foreign-table,:has(table))"), under = !over && !!card.querySelector(".lab-cap:not(.lab-cap-part)");
  // The caption package leaves no space above a caption that stands above its table.
  const lead = over ? (strut ? .7 * line : 10 + highOf(text + "T1:", font, size)) - rise : 0;
  return { lead, trail: under ? (strut ? .3 * line : /[gjpqyýQ,;()]/u.test(text) ? 2.33 : 0) - (line - rise) : 0 };
}
/** "Obrázek 3.1" and the text of the caption, for finding the float in the PDF. */
function nameOf(card: HTMLElement): { number: string; caption: string } | undefined {
  const cap = [...card.querySelectorAll<HTMLElement>(".lab-cap:not(.lab-cap-part)")].pop(), look = pageLookNow(), num = cap?.querySelector<HTMLElement>(".lab-cap-num");
  if (!cap || !look) return undefined;
  const { figureName, tableName } = look.captions, number = num?.dataset.num, sure = number && number !== "?" ? number : num?.dataset.live ?? "?";
  return { number: `${cap.classList.contains("lab-cap-table") ? tableName : figureName} ${sure}`, caption: wordsOf([...card.querySelectorAll(CAPTIONS)].pop()) };
}
const isFront = (part: PagePart, look: Look) => look.id === "thesis" && !part.wide && /^(?:Abstrakt|Klíčová slova|Poděkování)/u.test(part.env ?? "");
/** That of another file of the paper, or with LaTeX nobody can edit here, is only text (.lab-cap-locked). */
/** The text of a cell or a caption as it is seen: a formula has its letters once more for readers of the screen. */
function shownIn(el: Element): string {
  if (!el.querySelector(".katex-mathml")) return el.textContent!;
  const copy = el.cloneNode(true) as Element;
  for (const twice of copy.querySelectorAll(".katex-mathml")) twice.remove();
  return copy.textContent!;
}
const CAPTIONS = ".lab-cap-text,.lab-cap-rich .ProseMirror,.lab-cap-locked", captionOf = (card: HTMLElement) => [...card.querySelectorAll(CAPTIONS)].pop()?.textContent ?? "";
/** The words of a caption as the PDF has them, with the end of a line for every formula, citation and command, and where the PDF has the initials of the author of a change. */
function wordsOf(cap: Element | undefined): string {
  if (!cap) return "";
  if (cap.matches(".lab-cap-locked")) return cap.textContent!.replace(/\$[^$]*\$|\[[^[\]]*\]/gu, "\n");
  const walk = document.createTreeWalker(cap, NodeFilter.SHOW_TEXT);
  let out = "", cut = false;
  while (walk.nextNode()) { const own = walk.currentNode.parentElement!.closest("[contenteditable=false],.katex"), inside = !!own && own !== cap && cap.contains(own); out += inside ? cut ? "" : "\n" : walk.currentNode.textContent + (walk.currentNode.parentElement!.closest("[data-by]") ? "\n" : ""); cut = inside; }
  return out;
}
/** Words of a table, of captions or of a locked paragraph. */
function textOf(card: HTMLElement, height: number): string {
  let known = cardText.get(card);
  if (known?.height !== height) {
    // The commands of a drawing are not printed, and the captions of pictures side by side need not follow each other in the PDF.
    const drawing = /\\begin\s*\{(?:tikzpicture|pgfpicture)/u.test(lookParts().find(p => p.card === card)?.source ?? "");
    cardText.set(card, known = { height, text: [...card.querySelectorAll(".lab-cap-text,.lab-cap-rich,.lab-cap-locked,td,th" + (drawing ? "" : ",.lab-paper-text"))].map(shownIn).join(card.querySelector(".lab-fig-part") ? "\n" : " ") });
  }
  return known!.text;
}
/** The words of an entry that say whether the PDF is older. What a protected part shows is no text of the paper, and those of a table
 *  are in columns in the PDF: of a card only the captions, cut where a formula or a command stands. */
function sureOf(entry: PageEntry): string | undefined {
  const { kind, card, made, source, picture } = lookParts()[entry.part];
  if (typeof kind === "object" || kind === "text" && !picture) return entry.sure;
  if (!card || made || source !== undefined || kind === "chip") return "";
  return [...card.querySelectorAll(".lab-cap-text,.lab-cap-rich .ProseMirror")].map(cap => wordsOf(cap) + "\n").join("");
}
/** What the sheets of a part without a picture will be; `rows`: it is laid line by line, not page by page. */
const coming = new WeakMap<PagePart, { names: string[]; rest?: number; rows?: number }>();

// ------------------------------------------------------------------------------------------------ the layer of sheets
let on = false, layer: HTMLElement | null = null, blocks: HTMLElement | null = null, list: HTMLOListElement | null = null, panel: HTMLElement | null = null, status: HTMLElement | null = null;
let flow: Flow | null = null, placed: Settled | null = null, shown: { number: string; page: number }[] = [], total = 0, pageTotal = 0, push = new Map<PagePart, number>();
/** Page starts of the last PDF and the paper they were found in. */
/** Where the last PDF has its figures and tables, by the entries of `knownIn`. */
let floated: { entry: number; page: number; slot: FloatSlot | "here"; later: number; name?: string }[] = [];
let compared = false, known: EntryStart[] = [], knownIn: Entry[] = [], pdfPages: number | null = null, differs = false;
const dirty = new Set<EditorView>();
let waiting = false;
/** `held`: letters are being composed, the pages wait for their end. `followed`: the editor that asked for its caret to be in view. */
let held = false, followed: EditorView | null = null;
/** In the same task as the change, so before anything is drawn. */
function soon() { if (waiting) return; waiting = true; queueMicrotask(() => { waiting = false; if (on) layOut(); }); }
/** A failure anywhere in the sheets takes the whole look off (page-look.ts), so no page stays half drawn. */
const layOut = (verify = true) => guarded(() => layAll(verify), undefined);

/** A card out of the column has its table on other parts of points: a point is no change there, or it would go there and back for ever. */
const observer = new ResizeObserver(entries => {
  if (!on) return;
  let changed = false;
  for (const { target } of entries) { const card = target as HTMLElement, height = boxOf(card), old = heights.get(card); if (old === undefined || Math.abs(old - height) > (lifted.has(card) ? 1.5 : .02)) { heights.set(card, height); changed = true; if (!card.classList.contains("lab-object")) heights.delete(card.closest<HTMLElement>(".lab-object")!); } }
  if (changed) layOut();
});
let observed = new Set<HTMLElement>();
/** Cards that are not a text can change their height by themselves (a picture was read, a table got a row). The height of a divided table is ours, so there
 *  its parts are watched. */
function observe() {
  const now = new Set<HTMLElement>();
  for (const part of lookParts()) if (part.card && part.kind !== "text" && part.kind !== "hidden" && !part.card.classList.contains("pdf-pictured")) for (const el of part.card.classList.contains("pdf-long-table") ? part.card.querySelectorAll<HTMLElement>(".lab-cap,.lab-foreign-table") : [part.card]) now.add(el);
  for (const card of observed) if (!now.has(card)) observer.unobserve(card);
  for (const card of now) if (!observed.has(card)) observer.observe(card);
  observed = now;
}

/** The pages of these rows: their starts that are known from the PDF, and everything in the order of the pages. */
function pagesFrom(look: Look, next: Flow) {
  const { rows } = next, starts0 = new Map<number, Known>();
  for (const s of carryStarts(known, knownIn, next.entries)) starts0.set(next.entries[s.entry].row + s.line, s);
  next.rows.forEach((row, i) => { const w = next.where[i], part = lookParts()[next.part[i]], piece = (part.made || part.source) && (w.at === "shot" || w.at === "card") ? pictureOf(part)?.pieces[w.at === "shot" ? w.n : 0] : undefined; if (!piece || !(!i || row.forced || row.whole || part.source && !piece.under)) return;
    // What only happens to begin a page goes on under a text that has changed; a picture of a whole page still has a sheet of its own.
    row.loose = !!i && !row.forced && !untouched(knownIn, next.entries, next.entryOf[i]);
    if (!row.loose || row.whole) starts0.set(i, { page: piece.page, order: orderOf(piece.page) }); });
  // A box is on one page, however long it is: the next page of the PDF begins with what stands under it.
  for (const [i, s] of [...starts0]) if (rows[i].boxed) { let next = i; while (rows[next]?.boxed) next++; starts0.delete(i); if (rows[next] && !starts0.has(next)) starts0.set(next, s); }
  // The text under the contents, on the same page, is where the text of that page begins, not the page.
  let opened = 0;
  for (const [i, s] of [...starts0].sort((a, b) => a[0] - b[0])) if (s.page === opened) starts0.delete(i); else opened = s.page;
  const floats = floatsOf(next, starts0), arranged = arrange(rows, look.page.textHeight, new Map([...starts0].map(([i, k]) => [i, k.page])), floats, look.id === "semester" && rows[0]?.cover ? { wide: { at: rows.findIndex(r => !r.cover), height: look.page.height - TITLE_EDGES } } : undefined);
  return { starts0, arranged };
}
function layAll(verify: boolean) {
  const look = pageLookNow(), paper = lookPaper();
  if (!look || !paper || !layer) return;
  const next = build(look);
  // Letters are being composed (a dead key, an IME): the pages wait until they are done.
  held = !next;
  if (!next || !next.rows.length) return;
  const { rows } = next, { arranged, starts0 } = pagesFrom(look, next), { starts } = arranged, note = look.footnotes, size: PageSize = { height: look.page.height, top: look.page.top, textHeight: look.page.textHeight };
  const plan = settleRows(rows, arranged, size, { above: note.above, line: note.line, rise: baselineIn(note.size, note.line), rule: note.rule.above, nudge: nudges.note, heading: look.id === "thesis" ? 18.5 : 0 }, gridOf(), SPACE, nudges.text);
  // A page is known by its first text, whatever stands above that.
  const knownAt = new Map<number, Known>();
  starts.forEach((from, k) => { const own = plan.order.slice(from, starts[k + 1]).find(i => !arranged.moved.has(i)), s = own === undefined ? undefined : starts0.get(own); if (s) knownAt.set(from, s); });
  const { pages, total: end } = pagesOf(plan.rows, starts, knownAt, pdfPages, orders.length);
  flow = next; placed = plan; pageTotal = end; fixed = knownAt;
  numberSheets(look, plan.rows, starts, pages, end);
  // Distances: of the cards, and inside the texts.
  const moved = new Map<PagePart, number>(), turns = new Map<EditorView, Turn[]>(), parts = lookParts(), cut = (pt: number) => { const g = gridOf(); return Math.trunc(pt * PX * g + (pt < 0 ? -1e-3 : 1e-3)) / g; };
  for (const [i, gap] of plan.gaps) {
    const part = parts[next.part[i]], where = next.where[i], more = gap - cut(rows[i].given ?? rows[i].before);
    if (where.at === "card") moved.set(part, more);
    else if (where.at !== "shot" && where.at !== "row" && part.view) {
      let own = turns.get(part.view);
      if (!own) turns.set(part.view, own = []);
      const pos = next.base[i] + where.pos, { starts: from, row } = next.entries[next.entryOf[i]], n = i - row;
      own.push(where.at === "node" ? { at: "node", pos, margin: where.own + more, under: where.under } : where.cut >= 0 ? { at: "cut", pos, cut: where.cut, gap: more } : { at: "line", pos, above: pos - from[n] + from[n - 1], gap: more });
    }
  }
  const old = push;
  let shifted = liftFloats(look);
  divideTables(look);
  push = moved;
  for (const part of new Set([...old.keys(), ...moved.keys()])) if (Math.abs((old.get(part) ?? 0) - (moved.get(part) ?? 0)) > .01) shifted = true;
  parts.forEach((part, i) => { if (part.card && (old.has(part) || moved.has(part))) spacePart(i); });
  for (const { view } of parts) {
    if (!view || view.isDestroyed) continue;
    const own = turns.get(view) ?? [], asked = own.length ? JSON.stringify(own) : "", state = key.getState(view.state);
    if ((state?.asked ?? "") === asked) continue;
    const hung = hungOf(view.state.doc, own);
    // Most letters only move the gaps along with the text: then all of them are drawn where they belong already.
    if (state?.asked === "?" && hung.length && JSON.stringify(state.hung) === JSON.stringify(hung)) { state.asked = asked; continue; }
    shifted = true;
    view.dispatch(view.state.tr.setMeta(key, { hung, asked }).setMeta("addToHistory", false));
    if (verify) dirty.add(view);
  }
  drawSheets(look);
  drawMarks(look);
  drawPictures(look);
  placeNames();
  drawNotes();
  const height = `${round(plan.height)}px`;
  if (paper.style.minHeight !== height) paper.style.minHeight = height;
  if (followed) {
    // The editor showed its caret before the text went to the next sheet.
    const view = followed;
    if (shifted && !view.isDestroyed && view.hasFocus()) view.dispatch(view.state.tr.scrollIntoView().setMeta("addToHistory", false));
    followed = verify && dirty.size ? view : null;
  }
  if (!checking) checking = requestAnimationFrame(check);
  document.dispatchEvent(new CustomEvent("page-sheets"));
}
const reachOf = (next: Flow, row: number) => lookParts()[next.part[row]].card!.querySelector("table") ? undefined : next.rows[row].float?.trail;
/** The rows of the figures and tables that are not where the text has them, as the last PDF has them. A page start known in front of one of them is that of the
 *  text behind it. */
function floatsOf(next: Flow, starts0: Map<number, Known>): FloatItem[] {
  if (!next.floats.size) return [];
  const to = partners(knownIn, next.entries), out: FloatItem[] = [], parts = lookParts();
  // Without a PDF: what LaTeX does with the options of the float, on the pages counted here.
  if (!known.length && !floated.length) for (const [at, { free }] of next.floats) {
    const { card, ask } = parts[next.part[at]], { float, height } = next.rows[at];
    if (at) out.push({ at, height: height + float!.lead + float!.trail, place: { ask: ask!, kind: card!.querySelector(".lab-cap-table") ? "table" : "figure" }, free, skip: pageLookNow()!.body.skip, reach: reachOf(next, at) });
  }
  // A float right behind a page break opens its page, so it stays in the text, and those on the same page of the PDF with it.
  const rowOf = (entry: number) => to[entry] < 0 ? -1 : next.entries[to[entry]].row, ahead = (f: typeof floated[number]) => f.slot === "page" || f.slot === "top" && f.later > 0, opened = new Set(floated.filter(f => ahead(f) && next.rows[rowOf(f.entry)]?.forced && !next.floats.has(rowOf(f.entry))).map(f => f.page));
  for (const found of floated) {
    const { entry, slot, later } = found;
    const row = rowOf(entry), own = next.floats.get(row);
    if (!own || slot === "here" || ahead(found) && opened.has(found.page)) continue;
    let behind = row + 1;
    while (next.floats.has(behind)) behind++;
    // Without a blank line around it the paragraph goes on in the line above it, so that text stands over the float.
    const goes = next.part[behind];
    if (parts[next.part[row]].tied && parts[goes]?.joined[0]) do behind++; while (behind < next.rows.length && next.part[behind] === goes && !next.rows[behind].first);
    // An empty paragraph under it (\mbox{}) leaves nothing on the paper.
    while (behind < next.rows.length && next.rows[behind].kind === "line" && !starts0.has(behind) && !next.rows[behind].forced && !/[\p{L}\d]/u.test(next.entries[next.entryOf[behind]]?.text ?? "x")) behind++;
    // The last thing on its page, right under the text above it: [h] put it there, not [b].
    if (slot === "bottom" && !later && /h/u.test(parts[next.part[row]].ask ?? "") && (behind === next.rows.length || starts0.has(behind) || next.rows[behind].forced)) continue;
    const { float, height } = next.rows[row];
    out.push({ at: row, height: height + float!.lead + float!.trail, place: { slot, later }, free: own.free });
  }
  const gone = new Set(out.map(f => f.at));
  // Of several floats under each other some stay: the first of those stands as the first of all did, the text under them as it was.
  for (const f of out) {
    let from = f.at, to = f.at + 1;
    while (next.floats.has(from - 1)) from--;
    while (gone.has(to)) to++;
    if (!known.length || !next.floats.has(to) && [...Array(to - from).keys()].every(k => gone.has(from + k))) continue;
    const { before, stretch, shrink, penalty } = next.rows[from];
    f.free = next.floats.has(to) && [...Array(to - from).keys()].every(k => gone.has(from + k)) ? next.floats.get(to)!.alone ?? { before, stretch, shrink, penalty } : undefined;
    let up = f.at;
    while (gone.has(up)) up--;
    const reach = next.floats.has(up) ? reachOf(next, up) : undefined, own = reachOf(next, f.at), text = next.rows[to];
    if (text && to === f.at + 1 && !next.floats.has(to) && reach !== undefined && own !== undefined) f.free = { before: text.before + reach - own, stretch: text.stretch, shrink: text.shrink, penalty: text.penalty };
  }
  for (const [i, s] of [...starts0]) if (gone.has(i)) { let behind = i; while (gone.has(behind)) behind++; starts0.delete(i); if (next.rows[behind] && !starts0.has(behind)) starts0.set(behind, s); }
  return out;
}
/** Draws them there: their cards leave the column (position: absolute), so the text closes up behind them. In the document, for the keyboard, a screen reader and
 *  the .tex they stay where they were, and they are edited where they are seen. */
let lifted = new Map<HTMLElement, number>();
function liftFloats(look: Look): boolean {
  const parts = lookParts(), now = new Map<HTMLElement, number>();
  let changed = false;
  for (const row of placed!.away.keys()) now.set(parts[flow!.part[row]].card!, placed!.tops[row]);
  for (const card of lifted.keys()) if (!now.has(card)) { landCard(card); changed = true; }
  for (const [card, top] of now) {
    if (Math.abs((lifted.get(card) ?? NaN) - top) < .01) continue;
    card.classList.add("pdf-lifted");
    for (const [name, value] of [["top", `${round(top)}px`], ["left", pt(look.page.left)], ["width", pt(look.page.textWidth)]]) card.style.setProperty(name, value);
    changed = true;
  }
  lifted = now;
  return changed;
}
const landCard = (card: HTMLElement) => { card.classList.remove("pdf-lifted"); for (const name of ["top", "left", "width"]) card.style.removeProperty(name); };
/** Draws a long table on its sheets: its rows are only moved (transform), so they are written in as before, and its head stands on every sheet. */
type Divided = { key: string; top: number; copies: HTMLElement[] };
let divided = new Map<HTMLElement, Divided>();
function divideTables(look: Look) {
  const { sheets, at, tops } = placed!, now = new Map<HTMLElement, Divided>(), sheetOf = (row: number) => sheets.findIndex(s => s.from <= at[row] && at[row] < s.to);
  flow!.where.forEach((w, i) => {
    if (w.at !== "row" || w.n > 1) return;
    const first = i - 1, card = lookParts()[flow!.part[i]].card!, grid = card.querySelector<HTMLTableElement>(".lab-foreign-table")!, long = longs.get(grid)!, { table, pieces, texts } = long, top = tops[first], move: number[] = [], begin = table.first ?? table.head, ends = new Map<number, number>(), bare = new Set<number>(), copied: [TablePart, number][] = [], seen = new Set<TablePart>();
    // Where a part is printed for the first time its own rows stand, elsewhere a copy of them; a rule alone is always drawn.
    const print = (part: TablePart, y: number) => {
      if (seen.has(part) || !part.rows.length) { if (part.rows.length || part.rules[0] || part === table.head && table.caption === "head") copied.push([part, y]); return; }
      seen.add(part);
      y += (part.rules[0]?.over ?? 0) * PX;
      part.rows.forEach((r, k) => { move[r] = y - long.tops[r]; y += (texts[r] + (part.rules[k]?.width ?? 0)) * PX; });
    };
    pieces.forEach((p, n) => {
      const y = tops[first + n] - top, on = sheetOf(first + n), sheet = n && on !== sheetOf(first + n - 1) ? on : -1, over = pieces[n - 1]?.rows[0];
      if (sheet >= 0) {
        const rule = over !== undefined ? table.body.rules[table.body.rows.indexOf(over) + 1] : null;
        if (rule && (rule.open || keptAbove(rule))) { ends.set(over!, rule.width); if (!rule.open) p.rows.forEach(r => bare.add(r)); }
        if (!p.tail && table.foot) print(table.foot, tops[first + n - 1] - top + pieces[n - 1].height * PX);
        // Under a float on top of the sheet the head stands right above its rows.
        if (p.headed) print(table.head!, sheets[sheet].from === at[first + n] ? sheets[sheet].top + look.page.top * PX - top : y - p.opens! * PX);
        if (p.tail) copied.push([{ rows: [], rules: table.body.rules.slice(-1) }, y - .4 * PX]);
      }
      if (!n && begin) print(begin.rows.length ? begin : { ...begin }, long.above);
      else if (p.closes) print((table.last ?? table.foot)!, y);
      else for (const r of p.rows) move[r] = y + (p.lead - (table.body.rules[table.body.rows.indexOf(r)]?.width ?? 0)) * PX - long.tops[r];
    });
    const last = first + pieces.length - 1, bottom = tops[last] + flow!.rows[last].tall - top, words = copied.length ? [card.querySelector(".lab-cap")?.outerHTML ?? "", ...copied.flatMap(([part]) => part.rows.map(r => grid.rows[r].innerHTML))] : [];
    const key = [long.key, round(bottom), ...long.tops.map((_, r) => round(move[r] ?? -1)), ...copied.map(([, y]) => round(y)), ...words, ...words.length > 1 ? [...grid.rows[copied.find(([part]) => part.rows.length)![0].rows[0]].cells].map(c => c.offsetWidth) : []].join(), old = divided.get(card);
    if (old?.key === key && grid.classList.contains("pdf-split") && [...grid.rows].some(r => r.style.transform)) {
      // The same table farther down: its copies only move along.
      if (Math.abs(old.top - top) > 1e-3) { old.copies.forEach((copy, i) => { copy.style.top = topOf(copied[i][0], top + copied[i][1]); }); old.top = top; }
      now.set(card, old); return;
    }
    for (const copy of old?.copies ?? []) copy.remove();
    grid.classList.add("pdf-split");
    card.style.height = `${round(bottom)}px`;
    [...grid.rows].forEach((row, r) => {
      // What TeX does not print on these pages is not drawn; it stays in the source and in the editor.
      row.classList.toggle("pdf-row-gone", move[r] === undefined); row.classList.toggle("pdf-row-end", ends.has(r)); row.classList.toggle("pdf-row-bare", bare.has(r));
      if (ends.has(r)) row.style.setProperty("--pdf-end", pt(ends.get(r)!)); else row.style.removeProperty("--pdf-end");
      if (move[r] === undefined) row.style.removeProperty("transform"); else row.style.transform = `translateY(${round(move[r])}px)`;
      if (!row.className) row.removeAttribute("class");
      if (!row.getAttribute("style")) row.removeAttribute("style");
    });
    now.set(card, { key, top, copies: copied.map(([part, y]) => copyPart(card, grid, long, part, top + y)) });
  });
  for (const [card, { copies }] of divided) if (!now.has(card)) wholeTable(card, copies);
  divided = now;
  toolsAt(document.activeElement);
}
/** The buttons for rows and columns stand under the table on the sheet of the caret, not at the end of the table some sheets on. */
function toolsAt(at: EventTarget | null) {
  const row = at instanceof Element ? at.closest<HTMLElement>(".pdf-split tr") : null, card = row?.closest<HTMLElement>(".pdf-long-table"), y = row?.getBoundingClientRect().top ?? 0;
  const end = drawn.map(d => d.el.getBoundingClientRect().bottom).find(bottom => bottom > y);
  if (card && end) card.style.setProperty("--pdf-tools", `${round((Math.max(...[...card.querySelectorAll("tr:not(.pdf-row-gone)")].map(r => r.getBoundingClientRect().bottom).filter(bottom => bottom < end)) - card.getBoundingClientRect().top) / zoomOf() + 2)}px`);
}
const focused = (e: Event) => toolsAt(e.target);
const topOf = (part: TablePart, top: number) => `${round(top + (part.rules[0]?.over ?? 0) * PX)}px`;
function copyPart(card: HTMLElement, table: HTMLTableElement, long: Long, part: TablePart, top: number): HTMLElement {
  const zoom = zoomOf(), paper = lookPaper()!.getBoundingClientRect(), box = table.getBoundingClientRect(), capped = part === long.table.head && long.table.caption === "head";
  const holder = div(part === long.table.head ? "pdf-head-copy" : "pdf-foot-copy", { top: topOf(part, top), left: `${round((box.left - paper.left) / zoom)}px`, width: `${round(box.width / zoom)}px` });
  layer!.append(holder);
  if (!part.rows.length && part.rules[0]) holder.append(div("pdf-lone-rule", { top: `${round(capped ? long.above : 0)}px`, borderTop: `${pt(part.rules[0].width)} solid` }));
  if (!part.rows.length && !capped) return holder;
  const copy = table.cloneNode(false) as HTMLElement, body = document.createElement("tbody");
  for (const r of part.rows) {
    const row = table.rows[r].cloneNode(true) as HTMLTableRowElement;
    row.style.removeProperty("transform"); row.classList.remove("pdf-row-gone", "pdf-row-end", "pdf-row-bare"); row.style.removeProperty("--pdf-end");
    [...row.cells].forEach((cell, c) => { for (const name of [...cell.getAttributeNames()]) if (!/^(?:class|colspan|style)$/u.test(name)) cell.removeAttribute(name); cell.style.width = cell.style.minWidth = `${table.rows[r].cells[c].getBoundingClientRect().width / zoom}px`; cell.style.boxSizing = "border-box"; });
    // Counters do not reach the copy, so it takes the number from the page.
    for (const note of row.querySelectorAll<HTMLElement>("sup.lab-fn")) note.dataset.no ??= note.dataset.n ?? "?";
    body.append(row);
  }
  copy.append(body);
  // Only what is seen: nothing of it can be found, selected or read.
  if (capped) {
    const from = card.querySelector(".lab-cap")!, cap = from.cloneNode(true) as HTMLElement, at = from.getBoundingClientRect();
    for (const el of [cap, ...cap.querySelectorAll("*")]) for (const name of ["contenteditable", "id", "role", "tabindex", "aria-label", "aria-multiline", "spellcheck", "title"]) el.removeAttribute(name);
    Object.assign(cap.style, { position: "absolute", margin: "0", top: "0", left: `${round((at.left - box.left) / zoom)}px`, width: `${round(at.width / zoom)}px` });
    copy.style.marginTop = `${round(long.above)}px`; holder.append(cap);
  }
  holder.append(copy);
  return holder;
}
function wholeTable(card: HTMLElement, copies: HTMLElement[]) {
  for (const copy of copies) copy.remove();
  card.style.removeProperty("height"); card.style.removeProperty("--pdf-tools");
  const table = card.querySelector<HTMLTableElement>(".pdf-split");
  table?.classList.remove("pdf-split");
  for (const row of table?.rows ?? []) { row.style.removeProperty("transform"); row.style.removeProperty("--pdf-end"); if (!row.getAttribute("style")) row.removeAttribute("style"); row.classList.remove("pdf-row-end", "pdf-row-gone", "pdf-row-bare"); if (!row.className) row.removeAttribute("class"); }
}
let checking = 0, fixed: ReadonlyMap<number, Known> = new Map();
let orders: number[] = [];
const orderOf = (page: number) => { const at = orders.indexOf(page); return at < 0 ? orders.length + page : at; };

/** The heights the browser really gave the changed texts, still before they are drawn: a fraction makes its line higher. */
const check = () => guarded(checkHeights, undefined);
function checkHeights() {
  checking = 0;
  if (!on || !flow || !placed) return;
  // Reading places makes the browser lay the page out, which it does for this frame anyway.
  tellPage();
  let changed = false;
  for (const view of dirty) if (!view.isDestroyed && !view.composing) changed = measureText(view) || changed;
  dirty.clear();
  if (changed) layOut(false);
  followed = null;
}
/** Remembers what the reader sees, the line with the caret or the one in the upper third of the view, and gives a function that puts it
 *  back to the same height after the sheets above it have changed. On top of the paper there is nothing to be kept. */
export function holdPlace(): () => void {
  if (!on || !flow || !placed || !panel) return () => {};
  const area = panel.getBoundingClientRect(), parts = lookParts(), topOf = (row: number) => lookPaper()!.getBoundingClientRect().top + placed!.tops[row] * zoomOf(), { tops } = placed, { rows } = flow;
  let row = -1;
  const mine = parts.findIndex(p => p.view?.hasFocus());
  if (mine >= 0) {
    const y = parts[mine].view!.coordsAtPos(parts[mine].view!.state.selection.head).top, inner = (y - lookPaper()!.getBoundingClientRect().top) / zoomOf();
    if (y > area.top && y < area.bottom) flow.part.forEach((p, i) => { if (p === mine && tops[i] <= inner + 4) row = i; });
  }
  if (row < 0) { if (panel.scrollTop < 1) return () => {}; row = rows.findIndex((r, i) => !placed!.away.has(i) && topOf(i) + r.tall * zoomOf() > area.top + area.height / 3); }
  if (row < 0) return () => {};
  const part = flow.part[row], first = flow.entries.findIndex(e => e.part === part), entry = flow.entryOf[row], line = row - flow.entries[entry].row, text = flow.entries[entry].text, was = topOf(row) - area.top;
  return () => {
    if (!on || !flow || !placed || !panel) return;
    const from = flow.entries.findIndex(e => e.part === part);
    let at = from < 0 ? -1 : from + entry - first;
    if (flow.entries[at]?.part !== part || flow.entries[at].text !== text) at = text ? flow.entries.findIndex(e => e.text === text) : -1;
    if (at < 0) return;
    const next = flow.entries[at], now = topOf(next.row + Math.min(line, next.starts.length - 1)) - panel.getBoundingClientRect().top;
    if (Math.abs(now - was) > 1) panel.scrollTop += (now - was) / uiZoom();
  };
}
function measureText(view: EditorView): boolean {
  const parts = lookParts(), at = parts.findIndex(p => p.view === view), card = parts[at]?.card;
  if (!card || !flow || !placed) return false;
  const first = flow.part.indexOf(at), last = flow.part.lastIndexOf(at);
  if (first < 0) return false;
  const expected = placed.tops[last] + flow.rows[last].tall - placed.tops[first];
  if (Math.abs(boxOf(card) - expected) < .3) return false;
  let changed = false;
  for (const entry of flow.entries) if (entry.part === at) {
    let to = entry.row + 1;
    while (to <= last && flow.entryOf[to] === flow.entryOf[entry.row]) to++;
    changed = measureParagraph(view, entry, to) || changed;
  }
  return changed;
}
/** Which lines of a paragraph are higher, and whether above or below their letters. */
function measureParagraph(view: EditorView, entry: PageEntry, to: number): boolean {
  const rows = flow!.rows, tops = placed!.tops, from = entry.row, pos = paragraphAt(from), node = view.state.doc.nodeAt(pos), dom = view.nodeDOM(pos);
  if (!node || !(dom instanceof HTMLElement)) return false;
  // A table that begins the paragraph may stand closer to the line above than a line would: that margin is in its row, not in the box,
  // unless the line of a caret stands before it.
  const lead = view.nodeDOM(pos + 1), closer = lead instanceof HTMLElement && lead.classList.contains("pdf-table-in") ? Math.min(0, (parseFloat(lead.style.getPropertyValue("--pdf-closer")) || 0) - (lead.getBoundingClientRect().top - dom.getBoundingClientRect().top) / zoomOf()) : 0;
  const height = boxOf(dom) + closer, expected = tops[to - 1] + rows[to - 1].tall - tops[from];
  if (Math.abs(height - expected) < .3) return false;
  const count = entry.starts.length, up = new Array<number>(count).fill(0), down = new Array<number>(count).fill(0), zoom = zoomOf(), was = extras.get(node), box = dom.getBoundingClientRect().top;
  if (rows[from].kind === "heading" || count === 1) (dom.querySelector(".pdf-inset") ? up : down)[0] = height - (expected - (was ? sum(was.up) + sum(was.down) : 0));
  else {
    // A formula on lines of its own has its place and its height from the plan: only the lines of letters are compared.
    const own = (i: number) => rows[from + i].tall - (was ? was.up[i] + was.down[i] : 0), text = entry.starts.flatMap((at, i) => { const n = node.nodeAt(at); return n && isShown(n) ? [] : [i]; }), first = text[0], last = text[text.length - 1];
    if (!text.length) return false;
    const y = entry.starts.map((at, i) => { if (!text.includes(i)) return 0; try { return (view.coordsAtPos(pos + 1 + lettersFrom(view, pos + 1, at, entry.starts[i + 1] ?? node.content.size), 1).top - box) / zoom; } catch { return NaN; } });
    if (y.some(Number.isNaN)) return false;
    // A line's own letters stand where they would, so what is more between two lines belongs to the one with a formula.
    const high = entry.starts.map((at, i) => { let math = false; node.nodesBetween(at, Math.min(node.content.size, entry.starts[i + 1] ?? node.content.size), n => { if (n.type.name === "math" || n.type.name === "raw") math = true; }); return math; });
    let left = height - (expected - (was ? sum(was.up) + sum(was.down) : 0));
    for (const [k, i] of text.entries()) if (k) {
      const over = text[k - 1];
      let more = y[i] - y[over];
      for (let j = over; j < i; j++) more -= tops[from + j + 1] - tops[from + j] - rows[from + j].tall + own(j);
      if (Math.abs(more) < .05) continue;
      const above = high[i] && !high[over], below = high[over] && !high[i];
      if (above || high[i] && high[over]) up[i] += more; else if (below) down[over] += more; else { up[i] += more / 2; down[over] += more / 2; }
      left -= more;
    }
    // Nothing makes a line lower than its letters: such an answer of the browser is about another place (an empty line, a gap).
    if (up.some((v, i) => v + down[i] < -own(first) / 4)) return false;
    if (Math.abs(left) > .05) { if (high[first] && !high[last]) up[first] += left; else if (high[last] && !high[first]) down[last] += left; else { up[first] += left / 2; down[last] += left / 2; } }
  }
  if (was && was.up.every((v, i) => Math.abs(v - up[i]) < .05) && was.down.every((v, i) => Math.abs(v - down[i]) < .05)) return false;
  extras.set(node, { up, down });
  for (const block of lookBlocks(view).blocks) { let has = block.node === node; if (!has) block.node.descendants(n => { if (n === node) has = true; return !has; }); if (has && block.lines) chunks.delete(block.lines); }
  return true;
}
/** Where the letters of a line begin: a space of the author (\vspace) in front of them has no letters and hangs under the line, so its
 *  place says nothing about the top of that line. `start`: of the paragraph's content. */
function lettersFrom(view: EditorView, start: number, from: number, to: number): number {
  let at = from;
  for (let el; at < to && (el = view.nodeDOM(start + at)) instanceof HTMLElement && el.classList.contains("pdf-zero");) at += view.state.doc.nodeAt(start + at)!.nodeSize;
  return at < to ? at : from;
}
/** The place of the paragraph whose first row this is. */
function paragraphAt(row: number): number {
  const view = lookParts()[flow!.part[row]].view!, { blocks } = lookBlocks(view), entry = flow!.entryOf[row];
  let start = 0, n = flow!.entries.findIndex(e => e.part === flow!.part[row]);
  for (const block of blocks) {
    for (const pos of block.lines?.keys() ?? []) { if (n === entry) return block.node.isTextblock ? start : start + pos; n++; }
    start += block.node.nodeSize;
  }
  return 0;
}

// ------------------------------------------------------------------------------------------------ paper, numbers, logos
function numberSheets(look: Look, rows: Row[], starts: number[], pages: number[], end: number) {
  // The semester template begins to count behind its title page.
  const title = look.id === "semester" ? starts.reduce((n, from, k) => rows[from].cover ? pages[k] : n, 0) : 0;
  total = end - title;
  shown = starts.map((from, k) => ({ page: pages[k], number: rows[from].cover ? "" : String(pages[k] - title) }));
}
type Drawn = { el: HTMLElement; key: string };
let drawn: Drawn[] = [];
const div = (cls: string, style: Partial<CSSStyleDeclaration> = {}) => { const el = document.createElement("div"); el.className = cls; Object.assign(el.style, style); return el; };
const pt = (n: number) => `${round(n * PX)}px`;
/** A text of the layer is only drawn (an attribute), so it cannot be selected, found or copied. */
function label(cls: string, text: string, x: number, baseline: number, font: string, size: number, color: string, right = false) {
  const el = div(cls, { top: pt(baseline - baselineIn(size, size * 1.2)), fontFamily: `"lab-${familyOfFont(font)}"`, fontSize: pt(size), lineHeight: pt(size * 1.2) });
  el.style.setProperty("--pdf-ink", color);
  el.style[right ? "right" : "left"] = pt(x);
  el.dataset.text = text;
  return el;
}
function drawSheets(look: Look) {
  const { sheets, rows } = placed!, { page, number, header, footer, footnotes } = look;
  while (drawn.length > sheets.length) drawn.pop()!.el.remove();
  sheets.forEach((sheet, k) => {
    const whole = !!rows[sheet.from].whole && !!rows[sheet.from].bare, text = shown[k].number && (number.total ? `${shown[k].number} / ${total}` : shown[k].number), bare = whole || !!rows[sheet.from].bare;
    const remark = remarkOf(look, k), state = JSON.stringify([round(sheet.top), round(sheet.height), text, bare, sheet.rule && round(sheet.rule), remark, look.id, root, logoVersion, lookPaper()!.dataset.look]);
    if (drawn[k]?.key === state) return;
    const el = drawn[k]?.el ?? div("pdf-sheet");
    if (!drawn[k]) { layer!.append(el); drawn[k] = { el, key: "" }; }
    drawn[k].key = state;
    el.style.top = `${round(sheet.top)}px`; el.style.height = `${round(sheet.height)}px`;
    el.dataset.page = String(shown[k].page);
    const long = sheet.height - page.height * PX;
    el.toggleAttribute("data-long", long > 1);
    el.replaceChildren();
    if (!bare) {
      if (text) {
        const at = label("pdf-sheet-text pdf-sheet-number", text, number.x === "right" ? page.width - page.left - page.textWidth : 0, number.baseline + long / PX, number.font, number.size, number.color, number.x === "right");
        if (number.x === "center") { at.style.left = pt(page.left); at.style.width = pt(page.textWidth); at.style.textAlign = "center"; }
        el.append(at);
      }
      header?.logos.forEach(logo => {
        const img = div("pdf-sheet-logo", { left: pt(logo.x), top: pt(logo.y), width: pt(logo.width), height: pt(logo.height) }), url = logos.get(root + "|" + logo.file)?.url;
        if (url) img.style.backgroundImage = `url(${url})`; else wantLogo(logo.file, logo.width);
        el.append(img);
      });
      footer?.lines.forEach((line, i) => el.append(label("pdf-sheet-text", line, footer.x, footer.baselines[i] + long / PX, footer.font, footer.size, footer.color)));
    }
    if (remark) {
      const at = div("pdf-sheet-remark" + (remark.end ? " pdf-sheet-end" : ""), remark.end ? { top: pt(page.height), width: pt(page.left - 16) } : { top: `${round(remark.top)}px`, left: pt(page.left), width: pt(page.textWidth) });
      at.dataset.text = remark.text;
      el.append(at);
    }
    if (sheet.rule !== undefined) el.append(div("pdf-sheet-rule", { left: pt(page.left), top: `${round(sheet.rule - sheet.top)}px`, width: pt(footnotes.rule.width), borderTopWidth: pt(footnotes.rule.thickness) }));
  });
}
/** Beside the text a figure was moved from: where it is. A click goes there. */
let marks: { el: HTMLElement; key: string; card: HTMLElement }[] = [];
function drawMarks(look: Look) {
  const { away, at, sheets, tops } = placed!, parts = lookParts(), rows = [...away.keys()], to = partners(knownIn, flow!.entries), sheetOf = (row: number) => sheets.findIndex(s => at[row] < s.to);
  while (marks.length > rows.length) marks.pop()!.el.remove();
  let last = -1, below = 0;
  rows.forEach((row, n) => {
    let above = row - 1;
    while (above > 0 && away.has(above)) above--;
    // Two of them from one place stand under each other.
    below = above === last ? below + 40 : 0; last = above;
    const card = parts[flow!.part[row]].card!, there = sheetOf(row), full = nameOf(card)?.number, name = full?.replace(/ \?$/u, "") ?? "Obrázek", same = there === sheetOf(above);
    // Its number and its page are those of the PDF only while they are the ones it had there: not after a figure above was added or deleted.
    const own = floated.find(f => to[f.entry] === flow!.entryOf[row]), old = !!known.length && (!own || own.name !== full || own.page !== shown[there].page);
    const text = `${old ? name.replace(/[\s\u00a0].*$/su, "") : name} ${known.length ? "je" : "bude"} v\u00a0PDF ${same ? away.get(row) === "bottom" ? "dole na této straně" : "nahoře na této straně" : old ? "na jiné straně" : `na straně\u00a0${shown[there].number || shown[there].page}`}.`, top = tops[above] + below, key = JSON.stringify([text, round(top), look.id]);
    const mark = marks[n] ?? { el: div("pdf-moved"), key: "", card };
    if (!marks[n]) { layer!.append(mark.el); marks[n] = mark; }
    mark.card = card;
    if (mark.key === key) return;
    mark.key = key; mark.el.dataset.text = text; mark.el.title = "Ukázat ho";
    Object.assign(mark.el.style, { top: `${round(top)}px`, width: pt(look.page.left - 14) });
  });
}
const counted = (n: number, one: string, few: string, many: string) => `${n} ${n === 1 ? one : n < 5 ? few : many}`;
/** Where a sheet cannot be what the page of the PDF is, it says why: longer than A4 (`end`: where the page of the PDF ends), or with
 *  a larger empty place at its end. */
function remarkOf(look: Look, k: number): { text: string; top: number; end: boolean } | null {
  const sheet = placed!.sheets[k], { rows, order } = placed!, parts = lookParts(), part = order.map(i => flow!.part[i]), { page, body } = look, line = body.line * PX, next = rows[sheet.to];
  if (rows[sheet.from].whole) return null;
  const isFloat = (i: number) => rows[i]?.kind === "box" && parts[part[i]].kind === "float";
  const some = (test: (i: number) => boolean) => { for (let i = sheet.from; i < sheet.to; i++) if (test(i)) return true; return false; };
  if (sheet.height > page.height * PX + line) {
    const box = parts[part[sheet.to - 1]];
    let text = "V\u00a0PDF tady strana končí. List je tu o\u00a0něco delší, aby na něm bylo totéž co v\u00a0PDF.";
    if (isFront(box, look)) {
      let lost = 0;
      for (let i = sheet.from; i < sheet.to; i++) if (placed!.tops[order[i]] + rows[i].tall / 2 > sheet.top + page.height * PX) lost++;
      text = lost ? `V\u00a0PDF tady strana končí a\u00a0${counted(lost, "řádek textu", "řádky textu", "řádků textu")} pod ní se nevytiskne. Zkraťte text aspoň o\u00a0${counted(Math.ceil(sheet.over / line), "řádek", "řádky", "řádků")}.`
        : `V\u00a0PDF je text delší než strana a\u00a0zasahuje do okraje. Zkraťte ho aspoň o\u00a0${counted(Math.ceil(sheet.over / line), "řádek", "řádky", "řádků")}.`;
    } else if (some(i => !!parts[part[i]].card?.classList.contains("pdf-long-table"))) text = "V\u00a0PDF tady strana končí a\u00a0dlouhá tabulka pokračuje na další.";
    else if (some(i => isFloat(i) && strays(order[i], shown[k].page))) text = "V\u00a0PDF tady strana končí. Obrázek nebo tabulka z\u00a0ní je tam na jiném místě, proto je list delší.";
    return { text, top: 0, end: true };
  }
  // A front part is one box: when it goes to the next page whole, the rest of this one is empty in the PDF too.
  if (!next || next.forced || placed!.away.has(order[sheet.to]) || parts[part[sheet.to]].front || isFront(parts[part[sheet.to]], look) || -sheet.over < 6 * line) return null;
  const top = (page.top + page.textHeight) * PX + sheet.over + 2 * line;
  if (isKnown(k + 1)) return printedUnder(look, shown[k].page, sheet.over) ? { text: "Zbytek strany je tu prázdný. V\u00a0PDF je na něm obrázek, tabulka nebo text z\u00a0jiného místa.", top, end: false } : null;
  return isFloat(sheet.to) && fills(sheet.to) ? { text: "Obrázek nebo tabulka se sem už nevejde. V\u00a0PDF bude toto místo zaplněné textem, který následuje.", top, end: false } : null;
}
/** Is a figure or table that stays in the text here somewhere else in the PDF, or was it not found there? */
function strays(row: number, page: number): boolean {
  const { ask } = lookParts()[flow!.part[row]], to = partners(knownIn, flow!.entries), found = floated.find(f => to[f.entry] === flow!.entryOf[row]);
  return ask !== undefined && !/H/u.test(ask) && !placed!.away.has(row) && found?.page !== page;
}
/** Has the page of the last PDF a line of text or a caption under the place where this sheet ends (`over`, px above the end of the text)? */
function printedUnder({ page: { top, textHeight }, body }: Look, page: number, over: number): boolean {
  const K = 72.27 / 72, foot = top + textHeight + 2, end = foot + over / PX + 1.5 * body.line;
  return !!paperText()?.find(p => p.page === page)?.lines.some(l => l.y * K > end && l.y * K < foot);
}
/** Will a text go up into the place this figure or table leaves empty? Not when it stays where it is ([H], a long table) or nothing but a new page follows. */
function fills(at: number): boolean {
  const { rows, order } = placed!, parts = lookParts(), part = (i: number) => parts[flow!.part[order[i]]];
  if (part(at).ask === undefined || /H/u.test(part(at).ask!)) return false;
  while (at < rows.length && part(at).kind === "float") at++;
  return at < rows.length && !rows[at].forced && !part(at).made;
}
/** Is this sheet begun where the page of the last PDF begins? */
const isKnown = (k: number) => fixed.has(placed!.sheets[k]?.from);
const logos = new Map<string, { url: string; bytes: Uint8Array }>(), asked = new Set<string>();
let logoVersion = 0, logosFor: unknown = null;
const forgetLogo = (id: string) => { const old = logos.get(id); if (old) URL.revokeObjectURL(old.url); logos.delete(id); };
/** The logos of the header are the PDF files of the template itself, drawn once and large enough for every zoom. */
function wantLogo(file: string, width: number) {
  const id = root + "|" + file;
  if (asked.has(id)) return;
  // Another project has files of its own under the same names.
  for (const other of [...asked, ...logos.keys()]) if (!other.startsWith(root + "|")) { asked.delete(other); forgetLogo(other); }
  asked.add(id);
  void (async () => {
    try {
      const bytes = new Uint8Array(await invoke<ArrayBuffer>("read_binary", { root, rel: file })), old = logos.get(id)?.bytes;
      if (old?.length === bytes.length && old.every((b, i) => b === bytes[i])) return;
      const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise, page = await doc.getPage(1), base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: width * PX * 3 / base.width }), canvas = document.createElement("canvas");
      canvas.width = viewport.width; canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext("2d")!, viewport, background: "rgba(0,0,0,0)" }).promise;
      const blob = await new Promise<Blob | null>(done => canvas.toBlob(done));
      void doc.destroy();
      if (!blob || id !== root + "|" + file) return;
      forgetLogo(id);
      logos.set(id, { url: URL.createObjectURL(blob), bytes }); logoVersion++;
      if (on && placed) guarded(() => drawSheets(pageLookNow()!), undefined);
    } catch { /* the paper has no such file: the header stays empty */ }
  })();
}

/** The names in the margin take no place on the page: each stands where the text above it ends, that of a quotation or a centred text on
 *  the sheet where it begins, and those that would lie over one another stand under each other. */
function placeNames() {
  let row = 0, free = -Infinity;
  lookParts().forEach(({ card }, i) => {
    while (flow!.part[row] < i) row++;
    const chip = card?.querySelector<HTMLElement>(":scope>.lab-paper-chip");
    if (!chip) return;
    const title = card!.matches(".lab-paper-title:not(.pdf-front)");
    if (!title && !card!.matches(".pdf-hang")) { if (chip.style.top) chip.style.top = ""; return; }
    const { tops, sheets } = placed!, own = row ? tops[row - 1] + flow!.rows[row - 1].tall : 0, top = Math.max(title && sheets.some(s => s.from === row) ? tops[row] : own, free), value = `${round(top - own)}px`;
    free = top + NAME;
    if (chip.style.top !== value) chip.style.top = value;
  });
}
/** What one of them takes, px. */
const NAME = 16;
/** Notes stand under the text of their sheet; the list is the one Word mode always had. */
function drawNotes() {
  if (!list || !flow || !placed) return;
  const items = list.children as HTMLCollectionOf<HTMLElement>, look = pageLookNow()!, tops: number[] = [];
  let k = 0, line = 0;
  flow.notes.forEach((notes, i) => {
    if (!notes) return;
    while (placed!.sheets[k].to <= placed!.at[placed!.noted.get(i) ?? i]) { k++; line = 0; }
    for (const text of notes) { tops.push(placed!.sheets[k].notes! + line * look.footnotes.line * PX); line += noteLines(text); }
  });
  tops.forEach((top, i) => { const value = `${round(top)}px`; if (!items[i]) return; if (items[i].style.top !== value) items[i].style.top = value; drawNote(items[i]); });
}
/** The list of notes was written again. */
export function notesListed() { if (on) guarded(drawNotes, undefined); }

// ------------------------------------------------------------------------------------------------ pictures of what the template makes
function drawPictures(look: Look) {
  const parts = lookParts(), stale = paperStale() ?? differs;
  parts.forEach((part, index) => {
    const card = part.card;
    if (!card || !part.made && part.source === undefined) return;
    const picture = pictureOf(part), mades = part.mades ?? (part.made ? [part.made] : []), first = flow!.part.indexOf(index), chip = card.querySelector<HTMLElement>(".lab-paper-chip");
    card.classList.toggle("pdf-pictured", !!picture); card.classList.toggle("pdf-block", !!picture && !part.made);
    const own = placed!.at[first], sheet = placed!.sheets.find(s => s.from <= own && own < s.to);
    card.classList.toggle("pdf-under-text", !!picture && !!sheet && own > sheet.from);
    const empty = card.classList.contains("pdf-hang");
    // While there is no PDF one sheet stands for all these pages, so it says which they are.
    const waits = !!part.made && !picture && !empty, blank = waits ? coming.get(part)?.names ?? [] : [], pages = Math.max(1, blank.length), from = shown[placed!.sheets.findIndex(s => s.from === placed!.at[first])]?.page, front = waits && mades[0] === "title" && look.id === "thesis";
    const names = mades.map((m, i) => front && !i ? lookFront(pagesInPdf).title : i ? NAMES[m].toLowerCase() : NAMES[m]), name = !names.length ? "Tato část" : names.length < 2 ? names[0] : names.slice(0, -1).join(", ") + " a\u00a0" + names[names.length - 1], many = names.length > 1 || front;
    // Only without a citation it is certain that nothing is printed; otherwise it was not found, which the PDF itself has to say.
    const word = empty ? part.made === "bibliography" && !part.mades?.[1] && lookLiterature(look)?.length === 0 ? `${name}: v PDF tu není nic vytištěno.` : `${name}: v posledním PDF jsme ${many ? "tyto části" : "tuto část"} nenašli. Podívejte se do PDF, jestli tam ${many ? "jsou" : "je"}.` : picture ? stale ? `${name} ${many ? "jsou" : "je"} z posledního PDF, text je novější. Obnoví se po ▶ Kompilovat.` : "" : !part.made ? "" : `${name}${pages > 1 && from ? ` (strany ${from}–${from + pages - 1})` : ""} se tu ${many ? "ukážou" : "ukáže"} po ▶ Kompilovat.`;
    if ((card.dataset.pdfNote ?? "") !== word) { if (word) card.dataset.pdfNote = word; else delete card.dataset.pdfNote; }
    // In the margin there is no room for the sentence, so it is said when the mouse comes.
    if (chip) { chip.dataset.click ??= chip.title; const title = empty && word ? word + " " + chip.dataset.click : chip.dataset.click; if (chip.title !== title) chip.title = title; }
    // A description takes the place of the title, which says what a click does, so it has both.
    const said = word && chip?.dataset.click ? word + " " + chip.dataset.click : word;
    if (chip && (chip.getAttribute("aria-description") ?? "") !== said) { if (said) chip.setAttribute("aria-description", said); else chip.removeAttribute("aria-description"); }
    card.classList.toggle("pdf-waiting", waits);
    let boxes = [...card.querySelectorAll<HTMLElement>(":scope>.pdf-shot")];
    const top = placed!.tops[first], sheets = [...card.querySelectorAll<HTMLElement>(":scope>.pdf-blank")];
    card.classList.toggle("pdf-many", blank.length > 1);
    while (sheets.length > Math.max(0, blank.length - 1)) sheets.pop()!.remove();
    if (!picture) {
      for (const box of boxes) { dropShot(box); box.remove(); }
      const own = coming.get(part)?.rows, last = first + (own ?? blank.length) - 1, sum = placed!.tops[last] + (flow!.rows[last]?.tall ?? 0) - top;
      if (blank.length < 2) { if (waits && (own || coming.get(part)?.rest !== undefined)) card.style.height = `${round(sum)}px`; else card.style.removeProperty("height"); return; }
      while (sheets.length < blank.length - 1) { const box = div("pdf-blank"); box.setAttribute("aria-hidden", "true"); card.append(box); sheets.push(box); }
      card.style.setProperty("--pdf-top", pt(look.page.top));
      sheets.forEach((box, n) => { box.dataset.text = `${blank[n + 1]}: ukáže se po ▶ Kompilovat.`; box.style.top = `${round(placed!.tops[first + n + 1] - top + (flow!.rows[first + n + 1].whole ? look.page.top * PX : 0))}px`; });
      card.style.height = `${round(sum)}px`;
      return;
    }
    while (boxes.length > picture.pieces.length) { const box = boxes.pop()!; dropShot(box); box.remove(); }
    while (boxes.length < picture.pieces.length) { const box = div("pdf-shot"); box.setAttribute("aria-hidden", "true"); card.append(box); boxes.push(box); }
    picture.pieces.forEach((p, n) => {
      const box = boxes[n];
      box.style.top = `${round(placed!.tops[first + n] - top)}px`; box.style.left = pt(-look.page.left); box.style.width = pt(look.page.width); box.style.height = `${round(flow!.rows[first + n].tall)}px`;
      showShot(box, p);
    });
    const last = first + picture.pieces.length - 1;
    card.style.height = `${round(placed!.tops[last] + flow!.rows[last].tall - top)}px`;
  });
}
function undressPictures() {
  for (const { card } of lookParts()) if (card) {
    for (const box of card.querySelectorAll<HTMLElement>(":scope>.pdf-shot")) { dropShot(box); box.remove(); }
    if (card.dataset.pdfNote) { delete card.dataset.pdfNote; card.querySelector(".lab-paper-chip")?.removeAttribute("aria-description"); }
    for (const box of card.querySelectorAll(":scope>.pdf-blank")) box.remove();
    card.querySelector<HTMLElement>(":scope>.lab-paper-chip")?.style.removeProperty("top");
    card.classList.remove("pdf-many", "pdf-pictured", "pdf-under-text", "pdf-block", "pdf-waiting", "pdf-hang"); card.style.removeProperty("height");
  }
}

// ------------------------------------------------------------------------------------------------ the last PDF
let compareTicket = 0, sourcesRead = 0, citedRead: string | null = null;
/** The entry that opens the page whose first words are those of `entry`: a picture without a figure has none. */
function openedBy({ entries, rows }: Flow, entry: number, page: PaperText[number], look: Look): number {
  // A chapter whose heading has no letters (yet) opens the page as any other; the PDF only cannot tell where it is.
  if (entry && !rows[entries[entry].row].forced) for (let up = entry - 1; up >= 0 && !/[\p{L}\d]/u.test(entries[up].text); up--) { const row = rows[entries[up].row]; if (row.forced) { if (row.kind === "heading") return up; break; } }
  const above: number[] = [], parts = lookParts();
  while (above.length < entry && parts[entries[entry - above.length - 1].part]?.picture) above.push(rows[entries[entry - above.length - 1].row].height);
  return entry - muteAbove(page.lines.map(l => l.y * 72.27 / 72 - look.page.top).find(y => y > 0) ?? 0, above);
}
/** The line of the entry above, a long table, that is only its last rule and stands on top of this page: the first line of the page is lower by the space under the table. 0 = there is none. */
function tailAbove({ entries, rows }: Flow, entry: number, page: PaperText[number], look: Look): number {
  const over = entries[entry - 1], n = (over?.starts.length ?? 1) - 1, row = over && rows[over.row + n], y = page.lines.map(l => l.y * 72.27 / 72 - look.page.top).find(y => y > 0) ?? 0;
  return n && row.penalty === -51 && !row.tall && !rows[entries[entry].row].forced && y > 30 && y < 60 ? n : 0;
}
/** Words by their letters and digits: a letter of a formula is any letter, and an accent the PDF has beside its letter is none. What stands in brackets is left out: a citation has its key here and its number in the PDF. */
const signsOf = (text: string) => text.replace(/\[[^[\]]*\]/gu, " ").normalize("NFKD").replace(/[\p{M}\p{Lm}\u00ad]/gu, "").toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean);
const lettersOf = (text: string) => signsOf(text).join("").replace(/\d/g, "");
/** How many letters and digits two texts do not have in common, in whatever order they stand. */
function unlike(a: string, b: string): number {
  const count = new Map<string, number>();
  for (const c of a) count.set(c, (count.get(c) ?? 0) + 1);
  for (const c of b) count.set(c, (count.get(c) ?? 0) - 1);
  return sum([...count.values()].map(Math.abs));
}
/** The first of the lines right above line `to` that are the rows of this table, or -1. A cell of more lines, a divided word and a formula mix the order of its words, so only their number is compared. */
function tableIn(lines: readonly string[], to: number, table: string): number {
  const words = signsOf(table), want = words.join(""), seen = new Set<string>();
  let have = "", best = -1, least = .3 * want.length;
  for (let from = to - 1; from >= 0 && have.length <= 1.5 * want.length; from--) {
    const own = signsOf(lines[from]);
    have += own.join(""); own.forEach(w => seen.add(w));
    const off = unlike(have, want), there = words.filter(w => seen.has(w) || [...w].some((_, i) => i && seen.has(w.slice(0, i)) && seen.has(w.slice(i))));
    if (off <= least && (best < 0 || off < least) && there.join("").length >= .5 * want.length) { least = off; best = from; }
  }
  return best;
}
/** The first of the tables in items right above this row, itself one of them, that stand on a page of the PDF above line `at`, or -1. `floats`: the figures and tables found in the PDF;
 *  TeX may have put them away from their place, on another page too, so those between the table and the row are left out and lines may stand under the table (`loose`), and those on top have their words above it.
 *  So may the lines of a formula between two tables; one above them all is on the page when lines are left there that no figure has. */
function tablesOver({ entries, rows, entryOf }: Flow, row: number, lines: readonly string[], at: number, page: number, floats: readonly FloatFound[], loose = false): number {
  const over = signsOf(lines.slice(0, at).join(" ")).join("");
  const put = floats.filter(f => f.page === page && (f.slot === "top" || f.slot === "page")).map(f => signsOf(entries[f.block].text).join("")), isFloat = (row: number) => floats.some(f => f.block === entryOf[row]);
  let to = at, said = put.join(""), first = -1;
  for (; row >= 0; row--) {
    const { table } = rows[row];
    if (table === undefined) { if (!isFloat(row) && !(rows[row].formula && first >= 0)) break; loose = true; continue; }
    // Every table is one more explanation of what stands above the line; one that explains nothing stands on the page before.
    const words = signsOf(table).join(""), more = said + words;
    // Anywhere on a page a letter or two are found by chance.
    if (loose && words.length < 4) break;
    let from = tableIn(lines, to, table);
    for (let end = to; loose && from < 0 && end > 1;) from = tableIn(lines, --end, table);
    if (from < 0 || more !== said && unlike(over, more) >= unlike(over, said)) break;
    to = from; said = more; first = row;
  }
  const left = first < 0 ? "" : signsOf(lines[to - 1] ?? "").join("");
  // A line of a letter or two is a piece of a fraction rather than the end of a caption. What stands above a caption may be the letters of its picture as well as a formula, so nothing is looked for there.
  if (left && !put.some(words => words && (left.length > 2 && words.includes(left) || left.includes(words)))) for (let up = first - 1; up >= 0 && (rows[up].formula || isFloat(up)); up--) if (rows[up].formula) first = up;
  return first;
}
const textLines = (page: PaperText[number], look: Look) => page.lines.filter(l => l.y * 72.27 / 72 > look.page.top && l.y * 72.27 / 72 < look.page.top + look.page.textHeight + 12).map(l => l.text);
/** A table in an item has no text of its own in the entries, so the page begins with the first text the entries have, that of `block` from `offset` on.
 *  The tables right above that text stand on the page when their words are right above the text there as well. */
function tableAbove<T extends { page: number; entry: number; line: number }>(then: Flow, start: T, block: number, offset: number, page: PaperText[number], look: Look, floats: readonly FloatFound[], over = false): T {
  const found = tableByText(then, start, block, offset, page, look, floats);
  if (found !== start) return found;
  const head = tableByHead(then, start, block, offset, page, look, floats);
  if (head !== start || !over) return head;
  // No table has the lines above the text: they are those of the formula under the table.
  const { entries, rows, entryOf } = then, from = entries[start.entry].row + start.line;
  let up = from;
  while (rows[up - 1]?.formula) up--;
  return up < from ? { ...start, entry: entryOf[up], line: up - entries[entryOf[up]].row } : start;
}
function tableByHead<T extends { page: number; entry: number; line: number }>(then: Flow, start: T, block: number, offset: number, page: PaperText[number], look: Look, floats: readonly FloatFound[]): T {
  // A formula in the text or a citation in a cell has other letters in the PDF. The first line of the page, mostly the head of the table, still tells.
  const { entries, rows, entryOf } = then, lines = textLines(page, look), first = signsOf(lines[0] ?? "").join("");
  if (!first || signsOf(entries[block]?.text.slice(offset) ?? "").join("").startsWith(first)) return start;
  let up = entries[start.entry].row + start.line - 1;
  const under = up;
  while (up >= 0 && rows[up].formula) up--;
  // The first line may be that of a figure on top or the numerator of a formula, a word many a table has. So it must be the whole head of the table, or the rows of the table must be there.
  const strict = up < under || !!rows[under + 1]?.formula || floats.some(f => f.page === start.page && f.slot === "top"), isHead = (table: string) => signsOf(table.split("\n")[0]).join("") === first;
  for (; up >= 0 && rows[up].table !== undefined; up--) if (signsOf(rows[up].table!).join("").includes(first) && (!strict && isHead(rows[up].table!) || lines.some((_, i) => tableIn(lines, i + 1, rows[up].table!) === 0))) return { ...start, entry: entryOf[up], line: up - entries[entryOf[up]].row };
  return start;
}
function tableByText<T extends { page: number; entry: number; line: number }>(then: Flow, start: T, block: number, offset: number, page: PaperText[number], look: Look, floats: readonly FloatFound[]): T {
  const { entries, rows, entryOf } = then, under = entries[start.entry].row + start.line - 1;
  // A formula between the table and the text has other letters in the PDF; the lines it takes there are passed over.
  let up = under;
  while (up >= 0 && rows[up].formula) up--;
  let near = up;
  while (near >= 0 && floats.some(f => f.block === entryOf[near])) near--;
  if (rows[near]?.table === undefined) return start;
  // A figure found first may stand on top of the page and the table under it, so the text under both tells.
  const from = block;
  while (floats.some(f => f.block === block)) { block++; offset = 0; }
  const lines = textLines(page, look), own = lettersOf(entries[block]?.text.slice(offset) ?? "");
  // Where the text goes on for the longest while as it does here. Its first line may have a number of the item or a formula before its first words.
  let text = own;
  for (let i = block + 1; i < entries.length && text.length < 60; i++) if (!floats.some(f => f.block === i && f.slot !== "here")) text += lettersOf(entries[i].text);
  const follows = lines.map((line, i) => {
    const there = lettersOf(lines.slice(i, i + 12).join(" ")), skip = there.slice(0, lettersOf(line).length).indexOf(text.slice(0, Math.min(6, own.length || 6)));
    let n = 0;
    while (skip >= 0 && n < 60 && n < text.length && there[skip + n] === text[n]) n++;
    return n;
  }), most = Math.max(0, ...follows);
  if (most < Math.min(3, own.length || 3)) return start;
  for (let at = 1; at < lines.length; at++) if (follows[at] === most) {
    const first = tablesOver(then, up, lines, at, start.page, floats, block > from || up < under || !!rows[under + 1]?.formula);
    if (first >= 0) return { ...start, entry: entryOf[first], line: first - entries[entryOf[first]].row };
  }
  return start;
}
/** Finds the pages of the PDF in the text; the text may change meanwhile, what still holds is decided when the answer comes. */
async function compare() {
  const ticket = ++compareTicket, text = paperText(), look = pageLookNow();
  if (!text) { if (known.length || pictures.size) { known = []; floated = []; pictures = new Map(); joinedPictures = new Map(); orders = []; pdfPages = null; compared = false; const keep = holdPlace(); for (const { card } of lookParts()) if (card) heights.delete(card); if (on) { undressPictures(); layOut(); observe(); keep(); } } return; }
  if (!on || !look || !flow) return;
  // After a compile the files of the logos are looked at again: one may be new, or there for the first time.
  if (logosFor && logosFor !== text) { asked.clear(); look.header?.logos.forEach(logo => wantLogo(logo.file, logo.width)); }
  logosFor = text;
  const hints = lookHints(), then = flow;
  sourcesRead = allSources()?.length ?? 0;
  // Only a PDF of this very text tells what its citations print.
  if (!paperStale()) citedRead = citedKeys();
  const names = new Map<number, string>();
  const answer = await comparePaper(then.entries.map((e, block) => { const part = lookParts()[e.part], float = part?.ask !== undefined && part.card ? nameOf(part.card) : undefined; if (float) names.set(block, float.number); return { block, text: e.text, sure: sureOf(e), ...float ? { float } : {}, ...then.rows[e.row].kind === "heading" ? { heading: true } : {}, ...then.rows.slice(e.row, then.entries[block + 1]?.row).some(r => r.table !== undefined) ? { table: true } : {} }; }), { headings: then.entries.filter(e => e.heading).map(e => e.text), titles: lookTitles(), hints }, look.footer?.baselines ?? []);
  if (ticket !== compareTicket || !answer || !on) return;
  const { match, same } = answer, parts = lookParts();
  differs = !same; compared = true;
  pdfPages = text.length;
  const keep = holdPlace(), begun = match.starts.map(s => {
    const e = then.entries[s.block], places = e.places, at = [...places].reverse().find(([from]) => from <= s.offset), offset = at ? at[1] + s.offset - at[0] : 0;
    let line = 0;
    e.starts.forEach((from, i) => { if (Math.abs(from - offset) < Math.abs(e.starts[line] - offset)) line = i; });
    // A page that begins deep in a card that cannot be divided (a locked paragraph) begins under it here.
    const under = e.starts.length < 2 && !places.length && e.text && s.offset > e.text.length / 2 && s.block + 1 < then.entries.length;
    const first = under ? s.block + 1 : s.block, tail = line && !under ? 0 : tailAbove(then, first, text[s.page - 1], look);
    return tail ? { page: s.page, entry: first - 1, line: tail } : tableAbove(then, { page: s.page, entry: under ? s.block + 1 : line ? s.block : openedBy(then, s.block, text[s.page - 1], look), line }, s.block, s.offset, text[s.page - 1], look, match.floats ?? [], s.over);
  });
  // A page with nothing but such tables has no text to begin with: they are the last ones above the next page that has.
  const rowAt = (s?: typeof begun[number]) => s ? then.entries[s.entry].row + s.line : then.rows.length;
  for (const page of [...match.unmatched].reverse()) {
    const next = begun.findIndex(s => s.page > page), at = next < 0 ? begun.length : next, lines = textLines(text[page - 1], look);
    const first = begun.length ? tablesOver(then, rowAt(begun[at]) - 1, lines, lines.length, page, match.floats ?? [], true) : -1;
    if (first >= 0 && (!at || first > rowAt(begun[at - 1]))) begun.splice(at, 0, { page, entry: then.entryOf[first], line: first - then.entries[then.entryOf[first]].row });
  }
  knownIn = then.entries;
  // Counted from the text above the float; a table in an item or a formula under that text is nearer.
  const laterOf = (f: FloatFound) => {
    let row = then.entries[f.block].row - 1;
    while (row >= 0 && match.floats!.some(g => g.block === then.entryOf[row])) row--;
    const over = then.rows[row]?.table === undefined && !then.rows[row]?.formula ? undefined : [...begun].reverse().find(s => rowAt(s) <= row);
    return over ? Math.min(f.later, Math.max(0, f.page - over.page)) : f.later;
  };
  floated = (match.floats ?? []).map(f => ({ entry: f.block, page: f.page, slot: f.slot, later: laterOf(f), name: names.get(f.block) }));
  // A page begins with the figure that stands on top of it and in the text right above its first line.
  for (const f of [...floated].reverse()) if (f.slot === "top") { const s = begun.find(s => s.page === f.page); if (s && !s.line && s.entry === f.entry + 1) s.entry = f.entry; }
  pictures = new Map(); joinedPictures = new Map();
  const K = 72.27 / 72, seen = new Map<Made, number>(), body = look.body, below = body.line - baselineIn(body.size, body.line);
  for (const made of match.made) {
    if (made.kind === "other") continue;
    const kind = made.kind, n = seen.get(kind) ?? 0;
    seen.set(kind, n + 1);
    const pieces: Picture["pieces"] = [];
    for (let p = made.from; p <= made.to; p++) {
      const page = text[p - 1], inText = (y: number) => y * K > look.page.top && y * K < look.page.top + look.page.textHeight + 12;
      const floats = made.floats?.filter(f => f.page === p) ?? [], end = p === made.to ? made.toLine : page.lines.length, begin = p === made.from ? made.fromLine : Math.max(0, page.lines.findIndex(l => inText(l.y)));
      // Figures, tables and notes on its page are on the Word page themselves.
      const { from, to } = kind === "title" ? { from: begin, to: end } : listLines(page.lines, begin, end, floats, p === made.from, body.size / K), top = floats.some(f => f.to === from);
      const above = page.lines.slice(0, from).filter(l => inText(l.y)), under = page.lines.slice(to).filter(l => inText(l.y));
      if (!above.length && !under.length) { pieces.push({ page: p, from: 0, to: page.height, whole: true, cover: kind === "title" }); continue; }
      // A strip begins under the line above it and ends where the line below it begins.
      const last = page.lines.slice(from, to).filter(l => inText(l.y)).pop();
      const next = to < end || floats.some(f => f.from === to) ? undefined : under[0], rise = next ? baselineIn(Math.min(next.size * K, 20.74), next.size * K > 13 ? 22 : body.line) : 0;
      // Under a figure on top of the page the list begins as the page would: its first line has \topskip above it, the space towards the figure is that of the float.
      const first = page.lines[from], fresh = top && first && page.lines.slice(0, from).every((l, i) => !inText(l.y) || floats.some(f => f.from <= i && i < f.to));
      pieces.push({ page: p, whole: false, cover: false, under: !!above.length && !fresh, over: !!next, from: fresh ? first.y - Math.max(12 / K, .8 * first.size) : above.length ? above[above.length - 1].y + below / K : look.page.top / K, to: next ? next.y - rise / K : (last?.y ?? 0) + below / K });
    }
    const end = kind === "title" ? text[made.to - 1] : undefined;
    pictures.set(kind + "|" + n, { pieces, count: made.to - made.from + 1, first: made.from, ...end && !end.lines.some(l => l.y * K > look.page.top && l.y * K < look.page.top + look.page.textHeight) ? { blank: true } : {} });
  }
  placeBlocks(then, text, look, same);
  // A picture needs its part on the page.
  for (const id of [...pictures.keys()]) if (!parts.some(p => keysOf(p).includes(id))) pictures.delete(id);
  // Only pages with a place here count: behind one that has none the next is still the next one.
  orders = [...new Set([...begun.map(s => s.page), ...[...pictures.values()].flatMap(p => p.pieces.map(q => q.page))])].sort((a, b) => a - b);
  known = begun.map(s => ({ ...s, order: orderOf(s.page) }));
  for (const { card, made, source } of parts) if (card && (made || source)) heights.delete(card);
  layOut();
  observe();
  keep();
}

/** Where a strip under this line may begin, pt under its baseline: under the lower ends of its letters, which would be seen at the top of the strip. */
const tailsOf = (line: PdfLine) => 1 + (/[()[\]{}|/\\Q]/u.test(line.text) ? .25 : /[gjpqyçşţųȩ,;]/iu.test(line.text) ? .2 : 0) * line.size;
/** Protected blocks the page cannot set, as pictures of the place the PDF has them in. What is not certain stays a grey box. */
function placeBlocks(then: Flow, text: PaperText, look: Look, same: boolean) {
  const K = 72.27 / 72, body = look.body, below = body.line - baselineIn(body.size, body.line), top = look.page.top, foot = top + look.page.textHeight + 2;
  let pages: PdfLine[][] | null = null;
  const lines = (e: PageEntry) => e.starts.map((from, i) => e.text.slice(offset(e, from), i + 1 < e.starts.length ? offset(e, e.starts[i + 1]) : undefined));
  // Three lines next to the block, as far as there is only text.
  const beside = (at: number, step: 1 | -1) => { let out: string[] = []; for (let i = at + step; out.length < 3 && then.entries[i]?.text; i += step) out = step > 0 ? [...out, ...lines(then.entries[i])] : [...lines(then.entries[i]), ...out]; return out; };
  lookParts().forEach((part, index) => {
    if (part.source === undefined) return;
    const at = then.entries.findIndex(e => e.part === index), under = at < 0 ? [] : beside(at, 1);
    if (!under.length) return;
    if (!pages) { pages = text.map(p => p.lines.filter(l => l.y * K > top && l.y * K < foot)); }
    // Under the contents the block begins where their picture ends.
    const last = then.entries[at - 1]?.text ? null : pictureOf(lookParts()[then.entries[at - 1]?.part])?.pieces.slice(-1)[0], on = last && !last.whole ? text.findIndex(p => p.page === last.page) : -1;
    const above = last ? on < 0 ? null : { page: on, line: pages[on].filter(l => l.y < last.to).length } : beside(at, -1);
    const found = above && blockLines(pages, above, under, part.source + (part.source.includes("{abbrList}") ? " Seznam zkratek List of abbreviations" : "") + (/\\caption(?![A-Za-z@])/u.test(part.source) ? " " + look.captions.figureName + " " + look.captions.tableName : ""), body.size / K);
    if (!found) return;
    const pieces = found.map((f, n): Picture["pieces"][number] => {
      const own = pages![f.page], over = own[f.from - 1], next = own.slice(f.to).find(l => l.size * K > body.size - 1) ?? own[f.to], goes = next && next.size * K > body.size - 1, rise = next ? baselineIn(Math.min(next.size * K, 20.74), next.size * K > 13 ? 22 : body.line) : 0;
      // A drawing or a frame may reach to the end of the text of the page, or to the rule above the notes.
      return { page: text[f.page].page, whole: false, cover: false, under: !!over, over: !!goes, ...over && !last ? { lift: below - tailsOf(over) } : {}, from: over ? last && !n ? last.to : over.y + tailsOf(over) / K : top / K, to: goes ? Math.min(next.y - rise / K, own[f.to].y - .75 * own[f.to].size) : next ? next.y - 12.5 / K : (foot - 2) / K };
    });
    // A drawing without a word: the place says nothing about it, so the text around has to be that of the PDF, and there has to be room.
    if (found.every(f => f.to === f.from) && (!same || (pieces[0].to - pieces[0].from) * K < body.line + 12)) return;
    if (pieces.every(p => p.to - p.from > 2)) pictures.set(keysOf(part)[0], { pieces, count: pieces.length, first: pieces[0].page });
  });
}
/** The place of a letter of a paragraph in its text for the comparison. */
const offset = (e: PageEntry, from: number) => { const at = [...e.places].reverse().find(([, own]) => own <= from); return at ? at[0] + from - at[1] : from; };

// ------------------------------------------------------------------------------------------------ the place in view
let ribbon: HTMLElement | null = null;
/** „Strana 3 z 12“ of the status bar: the sheet in the upper third of what is seen under the ribbon. */
function tellPage() {
  if (!on || !placed || !panel) return;
  const line = panel.getBoundingClientRect(), paper = lookPaper()!.getBoundingClientRect(), top = Math.max(line.top, ribbon?.getBoundingClientRect().bottom ?? 0), y = (top + (line.bottom - top) / 3 - paper.top) / zoomOf();
  let k = placed.sheets.findIndex(s => y < s.top + s.height + SPACE);
  if (k < 0) k = placed.sheets.length - 1;
  if (!status) { const words = document.getElementById("ws-words"); if (!words) return; status = document.createElement("span"); status.id = "ws-page"; words.before(status); }
  const text = shown[k].number ? `Strana ${shown[k].number} z ${total}` : pageLookNow()!.id === "thesis" ? `Strana ${shown[k].page} z ${pageTotal}` : "Titulní strana";
  if (status.textContent !== text) status.textContent = text;
  if (line.height) seat = { top: paper.top - line.top, zoom: zoomOf() };
}

/** Where the paper stood in the view when it was last looked at, and its zoom. */
let seat = { top: 0, zoom: 0 };
/** Without the sheets: what was in the upper third of the view. */
let loose: { el: Element; top: number; zoom: number } | null = null;
function seatLoose() {
  const box = panel!.getBoundingClientRect(), el = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 3)?.closest("#lab-blocks .ProseMirror>*,#lab-blocks>*");
  loose = el ? { el, top: el.getBoundingClientRect().top - box.top, zoom: zoomOf() } : null;
}
/** After another zoom (the list, a narrower window, the size of the interface) the line with the caret, or the one in the upper third
 *  of the view, stays at its height: all lengths of the paper only grew with the zoom, so its old place is known without the old page. */
function keepSeat() {
  const was = seat, now = zoomOf(), box = panel!.getBoundingClientRect(), top = lookPaper()!.getBoundingClientRect().top, view = lookParts().find(p => p.view?.hasFocus())?.view;
  if (!was.zoom || was.zoom === now || !box.height) return;
  let inner = (box.height / 3 - was.top) / was.zoom;
  if (view) { const caret = (view.coordsAtPos(view.state.selection.head).top - top) / now, y = was.top + caret * was.zoom; if (y > 0 && y < box.height) inner = caret; }
  // The top of the paper itself stays where it is.
  if (inner > 0 && was.top + inner * was.zoom < box.height && was.top < box.height / 3 && panel!.scrollTop > 0) panel!.scrollTop += (top - box.top - was.top + inner * (now - was.zoom)) / uiZoom();
  tellPage();
}

// ------------------------------------------------------------------------------------------------ the mouse beside the text
/** A click into the gap, a margin or the empty rest of a sheet puts the caret to the nearest line. */
function clicked(e: MouseEvent) {
  if (!on || !flow || !placed || e.button || e.defaultPrevented || e.shiftKey || !(e.target instanceof Element)) return;
  // The scrollbar, the ribbon and the desk beside the paper are not the paper.
  if (!lookPaper()!.contains(e.target)) return;
  const moved = marks.find(m => m.el === e.target);
  if (moved) { e.preventDefault(); moved.card.scrollIntoView({ block: "center" }); return; }
  const paper = lookPaper()!, zoom = zoomOf(), box = paper.getBoundingClientRect(), y = (e.clientY - box.top) / zoom;
  if (e.target.closest("button,a,input,select,img,.lab-table,.lab-eq,.lab-cap,.lab-obj-tools,#lab-footnotes li,[contenteditable=false]")) return;
  const inside = e.target.closest(".ProseMirror"), { tops, sheets, order } = placed, { rows, part } = flow, parts = lookParts();
  // The nearest line of this sheet; of another one only when the sheet has nothing that can be written in.
  const nearest = (from: number, to: number) => {
    let best = -1, far = Infinity;
    for (const i of order.slice(from, to)) {
      if (!parts[part[i]].view?.editable) continue;
      const d = Math.max(0, tops[i] - y, y - tops[i] - rows[i].tall);
      if (d < far) { far = d; best = i; }
    }
    return { best, far };
  };
  const sheet = sheets.find(s => y < s.top + s.height + SPACE / 2) ?? sheets[sheets.length - 1], { best, far } = [nearest(sheet.from, sheet.to)].map(n => n.best < 0 ? nearest(0, rows.length) : n)[0];
  // Between two blocks of one sheet the editor knows itself; in the gap inside a paragraph it does not.
  if (best < 0 || inside && (far <= 1 || y > tops[order[sheet.from]] && y < tops[order[sheet.to - 1]])) return;
  const view = parts[part[best]].view!, text = view.dom.getBoundingClientRect(), place = (x: number, top: number) => view.posAtCoords({ left: Math.max(text.left + 1, Math.min(text.right - 1, x)), top })?.pos;
  const found = place(e.clientX, box.top + (tops[best] + rows[best].tall / 2) * zoom);
  if (found === undefined) return;
  // ProseMirror leaves alone what was prevented before it heard of it.
  e.preventDefault();
  const select = (anchor: number, head: number) => view.dispatch(view.state.tr.setSelection(TextSelection.between(view.state.doc.resolve(anchor), view.state.doc.resolve(head), 1)).setMeta("addToHistory", false));
  select(found, found);
  view.focus();
  // The same press can go on as a selection.
  const doc = view.state.doc, move = (m: MouseEvent) => { const to = place(m.clientX, m.clientY); if (view.isDestroyed || view.state.doc !== doc || !(m.buttons & 1)) end(); else if (to !== undefined) select(found, to); };
  const end = () => { document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", end); };
  document.addEventListener("mousemove", move); document.addEventListener("mouseup", end);
}

// ------------------------------------------------------------------------------------------------ on and off
function start() {
  const paper = lookPaper(), look = pageLookNow();
  if (!paper || !look || !blocks) return;
  on = true;
  layer = div("pdf-sheets");
  layer.setAttribute("aria-hidden", "true");
  blocks.before(layer);
  paper.classList.add("pdf-paged");
}
function stop() {
  if (!on) return;
  on = false;
  layer?.remove(); layer = null; drawn = []; marks = [];
  status?.remove(); status = null;
  undressPictures();
  for (const card of lifted.keys()) landCard(card);
  for (const [card, { copies }] of divided) wholeTable(card, copies);
  lifted = new Map(); divided = new Map();
  push = new Map(); flow = null; placed = null;
  observer.disconnect(); observed = new Set(); dirty.clear(); held = false; followed = null;
  const paper = lookPaper();
  paper?.classList.remove("pdf-paged"); paper?.style.removeProperty("min-height");
  for (const li of list?.children ?? []) { undrawNote(li as HTMLElement); (li as HTMLElement).removeAttribute("style"); }
  for (const { view } of lookParts()) if (view && !view.isDestroyed && key.getState(view.state)?.asked) view.dispatch(view.state.tr.setMeta(key, { hung: [], asked: "" }).setMeta("addToHistory", false));
}
let lastGrid = 0;
/** `page`: .lab-page with #lab-blocks and #lab-footnotes, `scroller`: what it scrolls in. */
export function initPageSheets(page: HTMLElement, scroller: HTMLElement) {
  panel = scroller; blocks = page.querySelector<HTMLElement>("#lab-blocks"); list = page.querySelector<HTMLOListElement>("#lab-footnotes");
  initShots(scroller, zoomOf);
  const read = () => { compare().catch(crash); };
  initMade(read);
  hooks.push = part => on ? push.get(part) ?? 0 : 0;
  hooks.off = stop;
  hooks.drawn = () => {
    if (!pageLookNow()) return;
    if (!blocks!.childElementCount) return;
    if (!on) start();
    for (const { view } of lookParts()) if (view) dirty.add(view);
    layOut();
    observe();
    wantPaper();
    // The sources may have been read after the PDF, and they tell its list of literature.
    if (paperText() && (!known.length || !sourcesRead && !pictures.has("bibliography|0") && allSources()?.length)) read();
  };
  const scaled = () => {
    const grid = gridOf();
    if (!on && loose?.el.isConnected && loose.zoom !== zoomOf()) { panel!.scrollTop += (loose.el.getBoundingClientRect().top - panel!.getBoundingClientRect().top - loose.top) / uiZoom(); seatLoose(); }
    if (!on || grid === lastGrid) return;
    // The browser rounds lengths at the size they are drawn, so every zoom has its own heights.
    lastGrid = grid; heights = new WeakMap(); layOut(); keepSeat(); redrawShots();
  };
  window.addEventListener("resize", scaled);
  new MutationObserver(scaled).observe(page, { attributes: true, attributeFilter: ["style"] });
  // The zoom of the whole window is there after the next frame.
  new MutationObserver(() => requestAnimationFrame(() => requestAnimationFrame(scaled))).observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  // A window moved to a screen of another scale need not change its size.
  const screens = () => matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener("change", () => { scaled(); redrawShots(); screens(); }, { once: true });
  screens();
  let frame = 0;
  scroller.addEventListener("scroll", () => { frame ||= requestAnimationFrame(() => { frame = 0; if (on) tellPage(); else seatLoose(); }); }, { passive: true });
  scroller.addEventListener("mousedown", clicked, true);
  scroller.addEventListener("focusin", focused);
  // A copied head follows the typing in the real one; only the text of the row changes, not its height.
  scroller.addEventListener("input", e => { const card = (e.target as Element).closest?.(".pdf-long-table"); if (card && divided.get(card as HTMLElement)?.copies.length) soon(); });
  // Another card of the ribbon may be higher.
  ribbon = document.getElementById("word-toolbar");
  if (ribbon) new ResizeObserver(tellPage).observe(ribbon);
  new MutationObserver(() => { if (on && placed && flow) guarded(() => drawPictures(pageLookNow()!), undefined); }).observe(document.getElementById("pdf-freshness")!, { attributes: true, attributeFilter: ["data-state"] });
}
/** For the tests and measurements: rows with their places, sheets and numbers. */
export const sheetsNow = () => on && flow && placed ? { flow, placed, shown, total, known, pictures, floated } : null;
