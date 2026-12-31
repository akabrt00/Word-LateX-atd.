// WORD-WYSIWYG-001, part 3: where the lines of the Word page stand on its sheets. Pure, no DOM; tested in Node.
// page-flow.ts says which line opens a page; here it is where every line stands then, which number a sheet has and what of
// the last PDF still holds after an edit. Lengths of FlowItem are TeX points, places on the page (tall, top…) CSS px.
import { FLOAT, startsStillValid, type Arranged, type FlowItem, type FloatSlot } from "./page-flow.ts";

/** CSS px in one TeX point. */
export const PX = 96 / 72.27;

/** One piece of the page with the height the browser really gives it. */
export type Row = FlowItem & {
  tall: number;
  /** A table in an item: the words of its cells, by which it is known on top of a page of the PDF. */
  table?: string;
  /** A formula on lines of its own, which has no text in the entries either. */
  formula?: boolean;
  /** A picture of a whole page of the PDF: it covers its sheet. */
  whole?: boolean;
  /** The sheet has no page number and no header: front pages. */
  bare?: boolean;
  /** It belongs to the same box as the row above and cannot be parted from it (the abstracts of the thesis). */
  boxed?: boolean;
  /** An empty page stands in the PDF before the one it opens: its box is higher than a page. */
  late?: boolean;
  /** A page of the title: the semester template begins to count behind it. */
  cover?: boolean;
  /** What its distance is without the sheets, where that is not `before`. */
  given?: number;
  /** How much farther what follows stands when this picture opens a page: TeX has \textfloatsep there, not \intextsep. */
  under?: number;
  /** How deep the letters of a line really reach, pt: the notes stand under them, not under the line. */
  low?: number;
  /** Lines of the footnotes whose marks are in it. */
  noteLines?: number;
  /** A figure or table: how much higher than its card the box of TeX begins and how much lower it ends, pt. */
  float?: { lead: number; trail: number };
  /** How far under the edge of the text it begins when it opens a page. */
  lead?: number;
  /** The first of a page of floats that a chapter or the end of the paper puts out: the page above it is closed as by \newpage. */
  out?: boolean;
  /** A float on top of a page a long table goes on to. */
  inside?: boolean;
  /** A float at the foot of the page: the notes stand above it. */
  foot?: boolean;
  /** A float that stands on another place than in the text. */
  away?: boolean;
};
export type PageSize = { height: number; top: number; textHeight: number };
/** Under a figure or a table the space above such a heading is that much more than under a line of text. */
const UNDER_BOX = 11;
export type NoteLook = { above: number; line: number; rise: number; rule: number; nudge?: number;
  /** Space of a heading that stays above the notes, if there is room for it, when the heading itself goes to the next page
   *  (the thesis: titlesec). */
  heading?: number };
export type Sheet = { top: number; height: number; from: number; to: number;
  /** How far, in px, its text reaches under the edge of the text (more than 0: it does not fit) or ends above it. */
  over: number;
  /** Places of the first footnote and of the rule above it, when the sheet has notes. */
  notes?: number; rule?: number };
export type Placed = { tops: number[]; sheets: Sheet[];
  /** Rows whose distance from the row above differs from their own: index, and the distance in px. */
  gaps: Map<number, number>; height: number };

/** The distance of the notes in the look was measured under letters as deep as LOW. TeX breaks the page with the whole notes,
 *  but then it lets the depth of the last one hang under the edge of the text. */
const TOPSKIP = 12, NOTE_SKIP = 10.8, NOTE_SHRINK = 2, NOTE_DEPTH = 3.6, MAX_DEPTH = 6, LOW = 2.33;
export const depthOf = (row: FlowItem) => row.depth ?? (row.kind === "box" ? 0 : .3 * row.height);
/** How far under the edge of the text the box of a row begins when it opens a page (a line stands a little above it). */
export function openingOf(row: Row, page: PageSize): number {
  if (row.whole) return -page.top;
  if (row.top) return row.top;
  if (row.lead !== undefined) return row.lead;
  if (row.head) return row.head;
  const rise = row.rise ?? row.height - depthOf(row);
  return Math.max(TOPSKIP, row.ascent ?? (row.kind === "box" ? rise : 0)) - rise;
}
/**
 * How far TeX pushed the text of one page together: 0 = not at all, 1 = as far as it can. Both templates have \raggedbottom,
 * so nothing is ever stretched: what is left stays empty under the text. A page that is too long by more than TeX can take
 * away and by more than a line (a figure that stands on another page of the PDF) keeps its distances.
 */
export function squeeze(rows: readonly Row[], from: number, to: number, page: PageSize): number {
  // longtable closes such a page with \vss under its rows.
  if (rows[to] && (goesOn(rows[to]) || rows[to].inside)) return 0;
  let fill = openingOf(rows[from], page) + rows[from].height - (rows[from].top ?? 0) + (rows[from].under ?? 0), shrink = 0, notes = rows[from].note ?? 0;
  for (let i = from + 1; i < to; i++) { fill += rows[i].before + rows[i].height; shrink += rows[i].shrink ?? 0; notes += rows[i].note ?? 0; }
  fill -= Math.min(depthOf(rows[to - 1]), MAX_DEPTH);
  if (notes) { fill += notes + NOTE_SKIP + (rows[to - 1].low ?? LOW) - NOTE_DEPTH; shrink += NOTE_SHRINK; }
  const over = fill - page.textHeight;
  return over > 0.01 && shrink > 0 && over <= shrink + 14.5 ? Math.min(1, over / shrink) : 0;
}

/** From the last baseline of the notes to where a line of the text would end in their place: the float under them counts from there. */
/** A piece of a long table that began on a page before. */
const goesOn = (row: Row) => row.within !== undefined && !row.stiff;
const noteFoot = (last: Row) => (NOTE_DEPTH + (last.kind === "box" ? 0 : depthOf(last) - (last.low ?? LOW))) * PX;
/**
 * Places every row. `grid`: the browser keeps lengths in 1/grid px, so a margin is never exactly what was asked for;
 * `space`: the gap between two sheets in px; `nudge`: how much higher than in TeX the browser puts the letters in a line, px.
 */
export function placeRows(rows: readonly Row[], starts: readonly number[], page: PageSize, note: NoteLook, grid: number, space: number, nudge = 0): Placed {
  const tops: number[] = new Array(rows.length), sheets: Sheet[] = [], gaps = new Map<number, number>();
  const cut = (px: number) => Math.trunc(px * grid + (px < 0 ? -1e-3 : 1e-3)) / grid, near = (px: number) => Math.round(px * grid) / grid;
  let top = 0, bottom = page.top * PX;
  starts.forEach((from, k) => {
    const to = starts[k + 1] ?? rows.length, less = squeeze(rows, from, to, page), sheet: Sheet = { top, height: page.height * PX, from, to, over: 0 };
    let lines = 0, end = from + 1, low = 0;
    while (end < to && !rows[end].foot) end++;
    // A page that ends with \newpage, a chapter or the paper has its \vfil under the text, so the notes and then the floats at its foot stand right on it.
    // Inside a long table \vss stands under the rows, so the notes are always there, even over the depth of the last row.
    const inside = to < rows.length && (goesOn(rows[to]) || !!rows[to].inside), ended = to === rows.length || !!rows[to].forced || !!rows[to].barrier || !!rows[to].out || inside, floor = top + (page.top + page.textHeight) * PX;
    let footed = 0;
    for (let i = end; i < to; i++) footed += rows[i].before * PX + rows[i].tall + (i === to - 1 ? rows[i].float?.trail ?? 0 : 0) * PX;
    for (let i = from; i < to; i++) {
      if (i === end) { low = noted(); if (lines) bottom = low + noteFoot(rows[i - 1]); if (ended) bottom = Math.max(bottom, floor - footed); }
      const row = rows[i], own = cut((row.given ?? row.before) * PX), more = row.before - (row.given ?? row.before) + (i === from + 1 ? rows[from].under ?? 0 : 0) - (less && row.shrink ? less * row.shrink : 0);
      let gap = own;
      if (i === from) gap = near(top + (page.top + openingOf(row, page)) * PX + (row.kind === "box" ? 0 : nudge) - bottom);
      else if (more) gap = near(own + more * PX);
      if (Math.abs(gap - own) > .5 / grid) gaps.set(i, gap); else gap = own;
      tops[i] = bottom + gap; bottom = tops[i] + row.tall;
      lines += row.noteLines ?? 0;
    }
    const last = rows[to - 1];
    low = end < to ? bottom - (rows[from].kind === "box" ? 0 : nudge) : noted();
    /** Where TeX has the last baseline of the text or of its notes: without the nudge, which moved everything on a sheet that begins with a text. */
    function noted(): number {
      const last = rows[end - 1], low = bottom - Math.min(depthOf(last), MAX_DEPTH) * PX - (rows[from].kind === "box" ? 0 : nudge);
      if (!lines) return low;
      const foot = floor - (lines - 1) * note.line * PX - (end < to ? footed + noteFoot(last) : 0);
      const under = low + (note.above + (last.low ?? LOW) - LOW - less * NOTE_SHRINK) * PX, more = note.heading ? (note.heading + (last.float ? UNDER_BOX + (last.float.trail ?? 0) : 0)) * PX : 0;
      let next = to;
      // The floats on top of the next page are not what the page ended above.
      while (rows[next]?.away) next++;
      // More rows than the page holds, as the page starts are those of an older PDF: the notes go under them.
      const first = inside && under <= foot + 4 * PX ? foot : Math.max(under + (rows[next]?.kind === "heading" && under + more <= foot ? more : 0), ended ? foot : 0);
      sheet.notes = first - note.rise * PX + (note.nudge ?? 0); sheet.rule = first - note.rule * PX;
      return first + ((lines - 1) * note.line) * PX;
    }
    const over = last.whole ? bottom - top - sheet.height : low - top - (page.top + page.textHeight) * PX;
    if (over > 3 * PX) sheet.height += over;
    sheet.over = over;
    sheets.push(sheet);
    top += sheet.height + space;
  });
  return { tops, sheets, gaps, height: sheets.length ? top - space : page.height * PX };
}

/** `tops` are those of the rows as the text has them; `from` and `to` of the sheets count in `order`, the rows as the pages have them, `at` is where
 *  a row is in it, `rows` what they take there. `away`: the floats that stand somewhere else than in the text, out of the column; `noted`: the rows whose
 *  footnotes are on the sheet of another row. */
export type Settled = Placed & { rows: Row[]; order: number[]; at: number[]; away: Map<number, FloatSlot>; noted: Map<number, number> };
/** Places the rows of pages with moved floats (page-flow.ts, arrange) with the distances TeX has around them. */
export function settleRows(rows: readonly Row[], { order, starts, moved, freed, noted }: Arranged, page: PageSize, note: NoteLook, grid: number, space: number, nudge = 0): Settled {
  const at: number[] = new Array(rows.length);
  order.forEach((row, i) => { at[row] = i; });
  const laid = order.map(i => { const free = freed.get(i); return free ? { ...rows[i], given: rows[i].given ?? rows[i].before, before: free.before, shrink: free.shrink, behind: undefined } : rows[i]; });
  for (const [i, on] of noted) {
    const own = laid[at[i]], to = laid[at[on]];
    laid[at[i]] = { ...own, note: undefined, noteLines: undefined }; laid[at[on]] = { ...to, note: (to.note ?? 0) + (rows[i].note ?? 0), noteLines: (to.noteLines ?? 0) + (rows[i].noteLines ?? 0) };
  }
  starts.forEach((from, k) => {
    for (let i = from, lines = 0; i < (starts[k + 1] ?? order.length); i++) {
      const row = laid[i];
      if (lines && row.behind) laid[i] = { ...row, given: row.given ?? row.before, before: row.before + row.behind };
      lines += row.noteLines ?? 0;
    }
  });
  if (moved.size) starts.forEach((from, k) => {
    const to = starts[k + 1] ?? order.length, slot = (i: number) => i < to ? moved.get(order[i]) : undefined, trail = (i: number) => laid[i].float?.trail ?? 0;
    if (!slot(from) && !slot(to - 1)) return;
    const alone = slot(from) === "page", height = (i: number) => laid[i].height + laid[i].float!.lead + trail(i);
    // A page of floats only: the free place goes above them, twice as much between them, and under them.
    let room = page.textHeight + FLOAT.page;
    if (alone) for (let i = from; i < to; i++) room -= height(i) + FLOAT.page;
    const free = alone ? Math.max(0, room / (2 * (to - from))) : 0;
    let foot = false;
    for (let i = from; i < to; i++) {
      const row = laid[i], lead = row.float?.lead ?? 0, above = slot(i - 1);
      if (i === from) { if (slot(i)) laid[i] = { ...row, before: 0, under: undefined, lead: free + lead }; continue; }
      if (slot(i) && slot(i) !== "bottom") laid[i] = { ...row, under: undefined, before: (alone ? FLOAT.page + 2 * free : FLOAT.between) + trail(i - 1) + lead, shrink: FLOAT.shrink };
      else if (slot(i)) { laid[i] = { ...row, under: undefined, foot: true, before: foot ? FLOAT.between + trail(i - 1) + lead : FLOAT.text + (laid[i - 1].kind === "box" ? 0 : (laid[i - 1].low ?? LOW) - depthOf(laid[i - 1])) + lead, shrink: FLOAT.shrink }; foot = true; }
      else if (i > from && above && above !== "bottom") laid[i] = { ...row, before: FLOAT.text + trail(i - 1) + openingOf(row, page), shrink: FLOAT.shrink, given: row.given ?? row.before };
    }
  });
  // Pages of floats between a text and a chapter are put out by that chapter, so the text before them ends with its \vfil as well.
  let ended = true;
  if (moved.size) for (let k = starts.length - 1; k >= 0; k--) {
    const from = starts[k];
    if (moved.get(order[from]) !== "page") ended = !!laid[from].forced; else if (ended) laid[from] = { ...laid[from], out: true };
    // A float LaTeX put on top of the page is not what the page was begun for.
    if (moved.get(order[from]) === "top") { const own = order.slice(from, starts[k + 1]).findIndex(i => !moved.has(i)); if (own > 0 && laid[from + own].forced) { laid[from] = { ...laid[from], out: true }; ended = true; } if (own > 0 && goesOn(laid[from + own])) laid[from] = { ...laid[from], inside: true }; }
  }
  if (moved.size) order.forEach((row, i) => { if (moved.has(row) && laid[i].float) laid[i] = { ...laid[i], away: true }; });
  const plan = placeRows(laid, starts, page, note, grid, space, nudge), away = new Map<number, FloatSlot>();
  if (!moved.size) return { ...plan, rows: laid, order, at, away, noted };
  const tops = order.map(() => 0), gaps = new Map<number, number>(), cut = (px: number) => Math.trunc(px * grid + (px < 0 ? -1e-3 : 1e-3)) / grid;
  order.forEach((row, i) => { tops[row] = plan.tops[i]; });
  // A float between the same texts as in the source stays in the column.
  const after: number[] = new Array(rows.length + 1).fill(Infinity);
  for (let i = rows.length - 1; i >= 0; i--) after[i] = Math.min(after[i + 1], at[i]);
  let before = -1, bottom = page.top * PX;
  rows.forEach((row, i) => {
    if (moved.has(i) && (before > at[i] || after[i + 1] < at[i])) { away.set(i, moved.get(i)!); return; }
    before = Math.max(before, at[i]);
    const own = cut((row.given ?? row.before) * PX), gap = tops[i] - bottom;
    if (Math.abs(gap - own) > .5 / grid) gaps.set(i, gap);
    bottom = tops[i] + row.tall;
  });
  return { ...plan, tops, gaps, rows: laid, order, at, away, noted };
}

// ---------------------------------------------------------------------------------------------------------------------
// Numbers of the sheets.

/** A page start of the last PDF. `order`: which one of the places found in the PDF it was, so that one an edit has dropped is seen; a
 *  page nobody could find on the Word page is no such place. */
export type Known = { page: number; order: number };
/** The page of the PDF every sheet is. Between two places found one after the other the distance is the one of the PDF (a page with
 *  nothing but moved figures has no sheet); after an edit the sheets are counted. `places`: how many places were found. */
export function pagesOf(rows: readonly Row[], starts: readonly number[], known: ReadonlyMap<number, Known>, count: number | null, places = 0): { pages: number[]; total: number } {
  const pages: number[] = [];
  let last: { known: Known; page: number } | null = null, sinceKnown = 0;
  starts.forEach((from, k) => {
    const now = known.get(from), counted = k ? pages[k - 1] + (rows[from].late ? 2 : 1) : 1;
    let page = counted;
    if (now && !last) page = !k ? now.page : now.order ? counted : Math.max(counted, now.page);
    else if (now && last && now.order === last.known.order + 1) page = Math.max(counted, last.page + now.page - last.known.page);
    pages.push(page);
    if (now) { last = { known: now, page }; sinceKnown = 0; } else sinceKnown++;
  });
  const end = starts.length ? pages[pages.length - 1] : 0, at = last as { known: Known; page: number } | null;
  return { pages, total: count !== null && at && (!sinceKnown || at.known.order === places - 1) ? Math.max(end, at.page + count - at.known.page) : end };
}

// ---------------------------------------------------------------------------------------------------------------------
// What still holds of the last PDF.

/** A paragraph (or picture, table, formula) of the page: its text, and what it takes: how many lines, how many notes. */
export type Entry = { text: string; size: string;
  /** A page of its own begins here because the source says so (not because a picture of a whole page stands above). */
  forced?: boolean };
export type EntryStart = Known & { entry: number; line: number };

/** Which entry of the page now is which one of the page then. -1 = it is gone. Asked more than once for every letter typed, so the last answer is kept. */
let asked: { was: readonly Entry[]; now: readonly Entry[]; out: Int32Array } | null = null;
export function partners(was: readonly Entry[], now: readonly Entry[]): Int32Array {
  if (asked?.was !== was || asked.now !== now) asked = { was, now, out: pairUp(was, now) };
  return asked.out;
}
/** Is everything above this entry, up to a chapter or a page break of the author, what it was? */
export function untouched(was: readonly Entry[], now: readonly Entry[], at: number): boolean {
  const to = partners(was, now), same = (i: number, j: number) => to[i] === j && was[i].size === now[j].size && !was[i].forced === !now[j].forced;
  let i = to.indexOf(at), j = at;
  while (i > 0 && !was[i].forced && same(i, j)) { i--; j--; }
  return i >= 0 && same(i, j) && (i > 0 || !j);
}
function pairUp(was: readonly Entry[], now: readonly Entry[]): Int32Array {
  const out = new Int32Array(was.length).fill(-1);
  let a = 0, b = 0;
  while (a < was.length && a < now.length && was[a].text === now[a].text) { out[a] = a; a++; }
  while (b < was.length - a && b < now.length - a && was[was.length - 1 - b].text === now[now.length - 1 - b].text) { b++; out[was.length - b] = now.length - b; }
  const endA = was.length - b, endB = now.length - b, places = new Map<string, number[]>();
  for (let j = a; j < endB; j++) { const list = places.get(now[j].text); if (list) list.push(j); else places.set(now[j].text, [j]); }
  let from = a, at = a;
  // Texts between two that stayed belong to each other in order when there are as many of them.
  const pair = (i: number, j: number) => { if (i - at === j - from) for (let n = 0; at + n < i; n++) out[at + n] = from + n; };
  for (let i = a; i < endA; i++) {
    const j = places.get(was[i].text)?.find(p => p >= from) ?? -1;
    if (j < 0 || !was[i].text) continue;
    // A text found far away only because it is there again (a pasted copy) would skip everything between.
    if (j - from > endA - i + 20) continue;
    pair(i, j);
    out[i] = j; at = i + 1; from = j + 1;
  }
  pair(endA, endB);
  return out;
}

/** How many of the pictures without words that stand above a text are on the page the text is the first one of: its first line stands
 *  under them then. `first`: its baseline from the top of the page, `heights`: of the pictures, the nearest one first. */
export function muteAbove(first: number, heights: readonly number[]): number {
  let n = 0, tall = 0;
  while (n < heights.length && first > (tall += heights[n])) n++;
  return n;
}
/** The starts that still hold, in the numbers of the page now: a change of the number of lines moves everything below it, up to the
 *  next chapter or page break of the author. */
export function carryStarts(starts: readonly EntryStart[], was: readonly Entry[], now: readonly Entry[]): EntryStart[] {
  const to = partners(was, now), changed = new Set<number>(), forced: number[] = [], back = new Int32Array(now.length).fill(-1), opens = new Set(starts.filter(s => !s.line).map(s => s.entry));
  was.forEach((e, i) => {
    if (e.forced) forced.push(i);
    // A page break of the author in front of what opened a page anyway moves nothing.
    if (to[i] < 0 || now[to[i]].size !== e.size || !now[to[i]].forced !== !e.forced && (e.forced || !opens.has(i))) changed.add(i);
    if (to[i] >= 0) back[to[i]] = i;
  });
  let before = -1;
  for (let j = 0; j < now.length; j++) if (back[j] >= 0) before = back[j]; else changed.add(before);
  const valid = new Set(startsStillValid(starts.map((s, i) => ({ page: i, block: s.entry, offset: s.line })), changed, forced).map(s => s.page));
  return starts.flatMap((s, i) => {
    if (!valid.has(i) || to[s.entry] < 0 || changed.has(s.entry) && s.line) return [];
    // What opened a page only because it was a chapter, and is not one any more.
    if (!s.line && was[s.entry].forced && !now[to[s.entry]].forced) return [];
    return [{ ...s, entry: to[s.entry] }];
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Numbers TeX counts.

export type FloatKind = "figure" | "table";
const FLOAT_ENV = /^(?:wrap|sideways|floating|SC|)(figure|table)\*?$/u;
/**
 * What of a block takes a number of figures or tables, in order. `text`: its LaTeX with comments and code samples masked.
 * \caption* and the parts of a figure take none; a longtable takes one even without a caption. Null: nobody can say it here
 * (a counter set by hand, a float that goes on, a caption outside a float).
 */
export function numberedFloats(text: string): FloatKind[] | null {
  const out: FloatKind[] = [], open: string[] = [];
  for (const [, name, star, arg] of text.matchAll(/\\([A-Za-z@]+)(\*?)(?:\s*\{([^{}]*)\})?/gu)) {
    if (name === "begin" && arg) { open.push(arg); if (arg === "longtable") out.push("table"); else if (/^long(?:tblr|table\*|tabu)$|^(?:tall|x)tblr$|^supertabular/u.test(arg)) return null; }
    else if (name === "end" && arg) { const at = open.lastIndexOf(arg); if (at >= 0) open.length = at; }
    else if (/^(?:set|addto|step|refstep)counter$/u.test(name) && /^(?:figure|table|chapter)$/u.test(arg ?? "") || name === "ContinuedFloat") return null;
    else if (name === "captionof" && !star) { if (arg !== "figure" && arg !== "table") return null; out.push(arg); }
    else if (name === "caption" && !star) {
      const env = [...open].reverse().find(e => FLOAT_ENV.test(e) || /^sub(?:figure|table)$|^longtable$|^(?:algorithm|listing)\*?$/u.test(e));
      if (!env) return null;
      const kind = FLOAT_ENV.exec(env)?.[1] as FloatKind | undefined;
      if (kind) out.push(kind);
    }
  }
  return out;
}
const fold = (t: string) => t.normalize("NFKD").toLowerCase().replace(/ł/gu, "l").replace(/[^a-z]/gu, "");
/** What the pictures of the PDF show has to be exactly what the text says now: every heading is a line (or a few) of the PDF, in the
 *  contents or above its text, and the title and the author are somewhere in it. */
export function sameNames(pdf: readonly string[], headings: readonly string[], titles: readonly string[]): boolean {
  // With its number and without: "A Dotazník", "Příloha A Dotazník", "1.2 Metodika".
  const plain = pdf.map(fold), bare = pdf.map(l => fold(l.replace(/^\s*(?:(?:Příloha|Appendix)\s+)?(?:[A-Z]|\d+)(?:\.\d+)*\.?\s+/u, ""))), single = new Set([...plain, ...bare]);
  const lines = (name: string) => pdf.some((_, i) => [plain[i], bare[i]].some(first => {
    if (!first || !name.startsWith(first)) return false;
    let text = first;
    for (let j = i + 1; j < pdf.length && j < i + 5 && text.length < name.length; j++) text += plain[j];
    return text === name;
  }));
  for (const heading of headings) {
    // What a formula or a number in it looks like, nobody knows here.
    if (heading.includes("\n")) continue;
    const name = fold(heading);
    if (name.length > 2 && !single.has(name) && !lines(name)) return false;
  }
  const all = titles.length ? plain.join("") : "";
  return titles.every(t => all.includes(fold(t)));
}
/** Whether this PDF is of this text: the start and the end of every longer piece between two formulas have to be in it. */
export function sameText(pdf: readonly string[], flow: readonly string[]): boolean {
  const all = fold(pdf.join("\n"));
  // The parts of a tall fraction are lines of their own in the PDF, between the two lines of the text a piece goes over.
  let lines: string[] | null = null;
  const over = (letters: string) => (lines ??= pdf.map(fold)).some((line, i) => {
    let cut = Math.min(line.length, letters.length - 1);
    while (cut && !line.endsWith(letters.slice(0, cut))) cut--;
    for (let j = i + 1; cut && j < i + 6; j++) { if (j > i + 1 && lines![j]?.startsWith(letters.slice(cut))) return true; if (!(lines![j]?.length < 12)) return false; }
    return false;
  });
  let gone = 0;
  let pieces = 0;
  for (const text of flow) for (const piece of text.split("\n")) {
    const letters = fold(piece);
    if (letters.length < 12) continue;
    pieces++;
    if ([letters.slice(0, 16), letters.slice(-12)].some(probe => !all.includes(probe) && !over(probe))) gone++;
  }
  // A page or a note can end inside a probe, and a command can print something else than its source says.
  return gone <= Math.max(1, .02 * pieces);
}
