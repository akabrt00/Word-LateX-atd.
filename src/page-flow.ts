// WORD-WYSIWYG-001, part 3: where the pages of the Word page end. Pure, no DOM.
// paginate imitates TeX's page builder (The TeXbook, chapter 15; tex.web §§ 980-1028) for the one-sided
// report and article classes, which both use \raggedbottom. All lengths are TeX points.

/**
 * One piece of the text column, in reading order: a line of text, a whole heading, or a box that cannot be split
 * (figure, table, formula, picture). `before + height` of all items is the height of the column.
 */
export type FlowItem = {
  /** Everything the item takes, from the end of the item above (after its `before`) to its own end. For a line the line height. */
  height: number;
  /** Space above. It disappears when the item opens a page. */
  before: number;
  kind: "line" | "heading" | "box";
  /** First and last line of its paragraph (or list item). Both on a paragraph of one line. */
  first?: boolean; last?: boolean;
  /** A new page begins here: chapter, \newpage, \clearpage. */
  forced?: boolean;
  /** … by \clearpage: the figures and tables that wait go out before it, on pages of their own. */
  clear?: boolean;
  /** Its page is known, but not where the text above it ends: that has changed since. */
  loose?: boolean;
  /** The part of `height` below the last baseline; may hang under the text area. Default .3 × height (LaTeX's strut), 0 for a box. */
  depth?: number;
  /** From the top of the item to its first baseline. Default height - depth; a heading or box of more lines has to say it. */
  rise?: number;
  /** How far the letters of the first line reach above its baseline. Matters on top of a page only, and only above \topskip. */
  ascent?: number;
  /** Space above that stays on top of a page as well (\vspace*, above a chapter title). Part of `height`, not of `before`. */
  top?: number;
  /** What stands above it when it opens a page: the head of a long table that goes on. */
  head?: number;
  /** How much `before` may grow and shrink. TeX fills a page by it, so the page ends depend on it. See glueOf. */
  stretch?: number; shrink?: number;
  /** \FloatBarrier (placeins) stands above it: the figures and tables from above may not go past it. */
  barrier?: boolean;
  /** A long table begins here: nothing above it on the page shrinks any more (longtable sets \pageshrink to 0). `need`: what has to fit under this piece, otherwise the
   *  whole table goes to the next page. */
  stiff?: boolean; need?: number;
  /** A piece of a long table: how high the rows at the foot of its pages are, without the depth of the last one, as LaTeX takes it from the page. `closes`: the part under all of its rows. */
  within?: number; closes?: boolean;
  /** The line ends with a divided word (\brokenpenalty). */
  hyphen?: boolean;
  /** TeX's penalty for a break above the item, instead of the usual one. 10000 = never, negative = welcome. */
  penalty?: number;
  /** Height of the footnotes whose marks are on this line. */
  note?: number;
  /** Under a long table: how much more `before` is when the page has a footnote above it (behindNotes in page-look.ts). */
  behind?: number;
};

export type FlowOptions = {
  topSkip?: number; maxDepth?: number;
  club?: number; widow?: number; broken?: number; heading?: number;
  /** \skip\footins and the line height of a footnote. */
  noteSkip?: number; noteStretch?: number; noteShrink?: number; noteLine?: number;
  /** The page that begins with item `at` comes after one with a text of this height: what floats may take of it LaTeX still counts from that (\newgeometry). */
  wide?: { at: number; height: number };
};

/** \documentclass[12pt]{report|article}; both TUL templates leave these alone. */
const TEX: Required<Omit<FlowOptions, "wide">> = { topSkip: 12, maxDepth: 6, club: 150, widow: 150, broken: 100, heading: -300,
  noteSkip: 10.8, noteStretch: 4, noteShrink: 2, noteLine: 12 };
const NEVER = 10000, AWFUL = 1073741823, DEPLORABLE = 100000;

const depthOf = (item: FlowItem) => item.depth ?? (item.kind === "box" ? 0 : .3 * item.height);

/** tex.web § 108: how bad it is to stretch or shrink by `t` when `s` is meant. */
function badness(t: number, s: number): number {
  if (t <= 0) return 0;
  if (s <= 0) return 10000;
  // TeX counts in whole scaled points (1/65536 pt).
  t = Math.round(t * 65536); s = Math.round(s * 65536);
  const r = t <= 7230584 ? Math.floor(t * 297 / s) : s >= 1663497 ? Math.floor(t / Math.floor(s / 297)) : t;
  return r > 1290 ? 10000 : Math.floor((r * r * r + 131072) / 262144);
}

/** The penalty of a break above item `i`, as the classes and LaTeX's paragraph and heading commands set it. */
function penaltyAt(items: FlowItem[], i: number, o: typeof TEX): number {
  const item = items[i], above = items[i - 1];
  if (item.penalty !== undefined) return item.penalty;
  if (above.kind === "heading") return NEVER;
  if (item.kind === "heading") return o.heading;
  if (item.kind !== "line" || above.kind !== "line" || item.first || above.last) return 0;
  return (!above.first ? 0 : items[i - 2]?.kind === "heading" ? NEVER : o.club) + (item.last ? o.widow : 0) + (above.hyphen ? o.broken : 0);
}

/** What an item takes when it opens a page: \topskip puts its first baseline to a fixed place. */
function opening(item: FlowItem, o: typeof TEX): number {
  if (item.top) return item.height;
  if (item.head) return item.head + item.height;
  const rise = item.rise ?? item.height - depthOf(item);
  return item.height - rise + Math.max(o.topSkip, item.ascent ?? (item.kind === "box" ? rise : 0));
}

/**
 * Index of the first item of every page.
 *
 * `known`: page starts read from the PDF (item index → PDF page number), for the text that has not changed since.
 * They win over the calculation: two neighbouring PDF pages get no other break between them, even when the page is then
 * too full (a figure TeX moved to the next page stays where it is in the text; see fillOf). Only the end of a chapter is
 * always calculated. Leave out the starts a later change has made invalid: startsStillValid.
 *
 * A figure or table stays in its place in the text. One that does not fit goes to the next page and leaves the rest of
 * the page empty; TeX would fill it with the following text. The next known start or chapter puts the pages right again.
 */
export function paginate(items: FlowItem[], pageHeight: number, known?: Map<number, number>, options?: FlowOptions): number[] {
  return arrange(items, pageHeight, known, [], options).starts;
}

/** A figure or table that may leave its place among the items. `height`: what it takes in TeX; `place`: where the last PDF has it, or what
 *  its options say ("htbp", with "!"), for a paper without a PDF. `free`: what the item under it has when nothing stands between it and the text
 *  above; `skip`: the \parskip in that, which is not on the page yet when LaTeX meets the float. `reach`: how deep a picture ends, for the
 *  text that comes under the one above it when this one goes. */
export type FloatItem = { at: number; height: number; place: { slot: FloatSlot; later: number } | { ask: string; kind: string }; free?: Free; skip?: number; reach?: number };
export type Free = { before: number; stretch?: number; shrink?: number; penalty?: number };
/** The items as the pages have them. `starts` count in `order`; `moved`: the floats that are not between the lines, and where they are;
 *  `freed`: the items from above which all of them went away; `noted`: the items whose footnotes stand on the page of another item. */
export type Arranged = { order: number[]; starts: number[]; moved: Map<number, FloatSlot>; freed: Map<number, Free>; noted: Map<number, number> };
/** size12.clo and article.cls: \textfloatsep, \floatsep, \intextsep, \@fpsep; how many floats a page takes and how much of it. */
export const FLOAT = { text: 20, between: 12, inside: 14, page: 10, shrink: 4, topNumber: 2, bottomNumber: 1, number: 3, top: .7, bottom: .3, least: .2, full: .5,
  /** What LaTeX compares has to differ by this much here, otherwise nobody can say where it puts the float: the lines of a page are measured to .3 pt. */
  sure: .5 };

/** Pages with their floats: paginate (see there) where a float can go to the top or to the foot of a page or have one of its own. */
export function arrange(source: readonly FlowItem[], pageHeight: number, known?: Map<number, number>, floats: readonly FloatItem[] = [], options?: FlowOptions): Arranged {
  const n = source.length, o = { ...TEX, ...options }, order: number[] = [], starts: number[] = [], moved = new Map<number, FloatSlot>(), freed = new Map<number, Free>(), noted = new Map<number, number>();
  if (!n) return { order, starts, moved, freed, noted };
  const items = source.slice(), box = new Map(floats.map(f => [f.at, f])), gone = new Set<number>(), asks = (i: number) => { const p = box.get(i)?.place; return p && "ask" in p ? p : null; };
  // What moved away leaves nothing: the text goes on as if it had never been there.
  const lift = (i: number) => {
    const above = items[i - 1];
    items[i] = { kind: above?.kind === "heading" ? "heading" : "box", height: 0, before: 0, depth: above ? depthOf(above) : 0, penalty: NEVER }; gone.add(i);
    let first = i, next = i + 1;
    while (gone.has(first - 1)) first--;
    while (box.has(next)) next++;
    if (next < n && [...Array(next - first).keys()].some(k => !gone.has(first + k))) return;
    const up = box.get(first - 1)?.reach, own = box.get(next - 1)?.reach;
    if (box.has(first - 1) && (up === undefined || own === undefined || next >= n)) return;
    const free = !box.has(first - 1) ? box.get(next - 1)?.free : { ...source[next], before: source[next].before + up! - own! };
    if (next < n && free) { items[next] = { ...items[next], stretch: undefined, shrink: undefined, penalty: undefined, behind: undefined, ...free }; freed.set(next, free); }
  };
  for (const f of floats) if ("slot" in f.place && f.at > 0) lift(f.at);
  // A heading goes to the next page with the text that does not fit under it, but a float between them has its place by then: on the page before (`done`).
  const done = new Set<number>(), passed = new Set<number>(), headOf = (i: number) => { let h = i; while (h > 0 && (gone.has(h - 1) || items[h - 1].kind === "heading")) h--; while (h < i && gone.has(h)) h++; return h < i ? h : -1; };
  const early = (i: number) => { const p = box.get(i)!.place; return "slot" in p && p.later < 0 && !done.has(i); };
  const fixed = [...known ?? []].filter(([i]) => i >= 0 && i < n).map(([i, page]) => { while (gone.has(i) && i + 1 < n) i++; return [i, page] as const; }).filter(([i], k, all) => all.findIndex(x => x[0] === i) === k).sort((a, b) => a[0] - b[0]);
  /** Has heading `h` room under the items from `first`, on a page where floats take `floats`? */
  const fitsUnder = (first: number, h: number, floats: number) => {
    let used = floats, notes = 0;
    for (let i = first; i <= h; i++) if (!gone.has(i)) { used += (i > first ? items[i].before - (items[i].shrink ?? 0) : 0) + items[i].height; if (i < h) notes += items[i].note ?? 0; }
    return used + (notes ? notes + o.noteSkip - o.noteShrink : 0) <= pageHeight;
  };
  type Waiting = { at: number; due: number; slot: FloatSlot };
  let before: Column | null = null, wait: Waiting[] = [], late: number[] = [], from = 0, barred = -1, at = 0, number: number | null = null, held = 0, k = 0;
  while (gone.has(from)) from++;
  // What LaTeX still takes on the page (\@addtocurcol, \@addtonextcol); `used`: the text above the float, null = one that waited for this page.
  // Where it could as well go elsewhere it stays, as every float did without this.
  type Column = { room: number; number: number; topNumber: number; bottomNumber: number; top: number; bottom: number; inside: number; tops: number[]; feet: number[]; here: number[]; later: number[] };
  const column = (): Column => ({ room: pageHeight, number: FLOAT.number, topNumber: FLOAT.topNumber, bottomNumber: FLOAT.bottomNumber, top: FLOAT.top * pageHeight, bottom: FLOAT.bottom * pageHeight, inside: 0, tops: [], feet: [], here: [], later: [] });
  const put = (i: number, c: Column, used: number | null): FloatSlot | "here" | "later" => {
    const { ask, kind } = asks(i)!, height = box.get(i)!.height, force = ask.includes("!"), same = (list: number[]) => list.some(j => asks(j)!.kind === kind);
    const least = (force ? 0 : FLOAT.least * pageHeight) + (used === null ? 0 : c.inside), need = Math.max(used ?? 0, least) + height, left = (n: number) => n > 0 || force;
    // [h] that did not fit is [ht] for LaTeX.
    const at = used === null && /^[!h]*$/u.test(ask) ? ask + "t" : ask;
    if (!/[htb]/u.test(at) || c.room <= need || !left(c.number) || same(late) || same(c.later)) return "later";
    const close = (more: number) => used !== null && Math.abs(c.room - need - more) < FLOAT.sure;
    if (used !== null && at.includes("h") && !same(c.feet) && (close(FLOAT.inside) || c.room > need + FLOAT.inside)) { c.number--; c.inside += height + 2 * FLOAT.inside; c.here.push(i); return "here"; }
    for (const slot of ["top", "bottom"] as const) {
      const list = slot === "top" ? c.tops : c.feet, takes = height + (list.length ? FLOAT.between : FLOAT.text), count = slot === "top" ? "topNumber" : "bottomNumber";
      if (!at.includes(slot[0]) || !left(c[count]) || !force && c[slot] <= height || slot === "top" && (same(c.here) || same(c.feet))) continue;
      if (close(takes - height)) return "here";
      if (c.room <= need + takes - height) continue;
      c[count]--; c.number--; c[slot] -= takes; c.room -= takes; list.push(i);
      return slot;
    }
    return "later";
  };
  // Floats that wait and fill a page of their own (\@tryfcolumn); `all`: \clearpage puts them out whatever they ask for.
  const own = (all: boolean): number[] => {
    const may = (i: number) => all || asks(i)!.ask.includes("p"), fails: number[] = [], same = (i: number) => fails.some(j => asks(j)!.kind === asks(i)!.kind);
    for (const [n, i] of late.entries()) {
      if (same(i) || !may(i)) { fails.push(i); continue; }
      const page = [i], before = fails.length;
      let sum = tall(i);
      for (const j of late.slice(n + 1)) if (!same(j) && may(j) && sum + tall(j) + FLOAT.page <= pageHeight) { page.push(j); sum += tall(j) + FLOAT.page; } else fails.push(j);
      if (all || sum > FLOAT.full * pageHeight) return page;
      fails.length = before; fails.push(i);
    }
    return [];
  };
  for (let i = 0; i < from; i++) { const p = box.get(i)!.place; if ("slot" in p) wait.push({ at: i, due: p.later, slot: p.slot }); }
  function tall(i: number) { return box.get(i)!.height; }
  const turn = () => { k++; if (number !== null) number++; };
  while (from < n || wait.length || late.length) {
    // A chapter, \clearpage and the end of the paper put out everything that still waits, on pages of its own.
    const flush = from >= n || items[from].top !== undefined || !!source[from].clear, due = Math.min(...wait.map(w => w.due));
    let alone = wait.filter(w => flush ? w.due <= Math.max(k, due) : w.due <= k && w.slot === "page");
    if (alone.length) {
      let sum = -FLOAT.page;
      alone = alone.filter((w, i) => (sum += tall(w.at) + FLOAT.page) <= pageHeight || !i);
      starts.push(order.length);
      for (const w of alone) { order.push(w.at); moved.set(w.at, "page"); }
      wait = wait.filter(w => !alone.includes(w)); turn(); continue;
    }
    const fill = (all: boolean) => {
      const page = own(all);
      if (!page.length) return false;
      starts.push(order.length);
      for (const i of page) { order.push(i); moved.set(i, "page"); }
      late = late.filter(i => !page.includes(i)); turn();
      return true;
    };
    // \LT@output puts out the pages inside a long table and gives no waiting float a place there: they wait until the table is done.
    const inside = from < n && items[from].within !== undefined && !items[from].stiff;
    if (late.length && !inside && fill(false)) continue;
    if (late.length && flush) {
      // What LaTeX has already given a place on the next page goes first.
      const c = column(), list = late;
      late = [];
      for (const i of list) if (put(i, c, null) === "later") late.push(i);
      late = [...c.tops, ...c.feet, ...late];
      while (late.length) fill(true);
      continue;
    }
    const c = column(), waited = late, begun = from;
    // Nor does it count anew how many floats the page may have (\@floatplacement): behind a chapter none goes to the top there either.
    if (inside && before) { const { number, topNumber, bottomNumber, top, bottom } = before; Object.assign(c, { number, topNumber, bottomNumber, top, bottom }); }
    before = c;
    if (options?.wide?.at === from) { c.top = FLOAT.top * options.wide.height; c.bottom = FLOAT.bottom * options.wide.height; }
    // \chapter: no float above it (\@topnum is 0 there).
    if (items[from]?.top) c.topNumber = 0;
    late = [];
    for (const i of waited) if (inside || put(i, c, null) === "later") late.push(i);
    // \FloatBarrier ended the page above: \clearpage when this one did not take all that waits on its top.
    if (source[from]?.barrier && barred === from) {
      if (late.length || c.feet.length) { late = [...c.tops, ...c.feet, ...late]; while (late.length) fill(true); continue; }
      c.topNumber = 0;
    }
    // A float the page would begin with stands there only when [h] may.
    while (from < n && asks(from)) { const slot = put(from, c, 0); if (slot === "here") break; if (slot === "later") late.push(from); lift(from); from++; }
    if (from > begun && source[from]?.barrier && (late.length || c.feet.length)) barred = from;
    if (from > begun && (from >= n || items[from].forced || barred === from)) {
      if (!c.tops.length && !c.feet.length) continue;
      starts.push(order.length);
      for (const [list, slot] of [[c.tops, "top"], [c.feet, "bottom"]] as const) for (const i of list) { order.push(i); moved.set(i, slot); }
      turn(); continue;
    }
    starts.push(order.length);
    while (at < fixed.length && fixed[at][0] <= from) { if (fixed[at][0] === from) number = fixed[at][1]; at++; }
    const wall = at < fixed.length ? fixed[at][0] : n, here = wait.filter(w => w.due <= k), tops = [...c.tops, ...here.filter(w => w.slot === "top").map(w => w.at)], feet = [...c.feet, ...here.filter(w => w.slot === "bottom").map(w => w.at)];
    wait = wait.filter(w => !here.includes(w));
    let next = 0, met: Waiting[] = [];
    const taking = (list: number[], i: number) => tall(i) + (list.length ? FLOAT.between : FLOAT.text), room = (list: number[]) => list.reduce((sum, i, j) => sum + tall(i) + (j ? FLOAT.between : FLOAT.text), 0);
    // A float met on the page: it takes its place from the lines under it, or waits for the next page when that is not there.
    const meet = (i: number, left: number, natural = Infinity): number => {
      if (done.has(i)) return 0;
      if (asks(i)) {
        // The space under a heading stands on the page already; without room for it the page ends above the heading, and the float is met on the next one.
        const { free, skip = 0 } = box.get(i)!, after = items[i - 1]?.kind === "heading" ? Math.max(0, (free?.before ?? 0) - skip) : 0;
        if (after > left) return 0;
        const before = c.room, used = c.room - natural + after, slot = put(i, c, used);
        if (slot === "here") return 0;
        if (slot === "later") c.later.push(i);
        lift(i); met.push({ at: i, slot: slot === "later" ? "top" : slot, due: slot === "later" ? Infinity : k });
        return before - c.room;
      }
      const { slot, later } = box.get(i)!.place as { slot: FloatSlot; later: number }, list = [...slot === "top" ? tops : feet, ...met.filter(w => w.due === k && w.slot === slot).map(w => w.at)], takes = later > 0 || slot === "page" ? 0 : taking(list, i);
      met.push({ at: i, slot, due: takes > left ? k + 1 : k + (later < 0 ? Number(slot === "page") : later) });
      return takes > left ? 0 : takes;
    };
    // Pages of the PDF with floats only are no pages of the text.
    const between = new Set([...wait.filter(w => w.slot === "page").map(w => w.due), ...[...gone].filter(i => i >= from && (i < wall || early(i) && headOf(i) === wall)).map(i => box.get(i)!.place).flatMap(p => "slot" in p && p.slot === "page" ? [k + Math.abs(p.later)] : [])].filter(d => d > k)).size;
    // The very next PDF page is known: this page ends there. Not so before a chapter: when the text above it has grown, it
    // may need one more page, and the chapter is still a known start.
    if (at < fixed.length && number !== null && fixed[at][1] - number - between <= 1 && !items[wall].forced && !items[wall].loose) {
      for (next = from + 1; next < wall && !items[next].forced; next++);
      for (let i = from; i < next; i++) if (gone.has(i)) meet(i, Infinity);
      held = 0;
    } else {
      // A page ends at \FloatBarrier when a float waits or stands at its foot; behind it none goes to the top of this page any more.
      const ends = (i: number) => { if (!source[i]?.barrier || passed.has(i)) return barred === i; passed.add(i); if (c.feet.length || late.length || wait.length || met.some(w => w.due > k || w.slot === "bottom" && asks(w.at))) { barred = i; return true; } c.topNumber = 0; return false; };
      const end = onePage(items, from, wall, pageHeight - room(tops) - room(feet), held, o, (i, left, natural) => gone.has(i) || asks(i) ? meet(i, left, natural) : 0, ends);
      next = end.next; held = end.held;
      // The page may end above it after all, but LaTeX has decided by then.
      for (const { at: i } of met) if (i >= next && (asks(i) || early(i) && headOf(i) === next)) done.add(i);
      while (gone.has(next)) { if (!met.some(w => w.at === next)) meet(next, Infinity); next++; }
      met = met.filter(w => w.at < next || done.has(w.at));
    }
    // The PDF knows that the next page begins with this heading, so the float under it is here.
    if (next === wall && wall < n) for (let i = wall + 1; i < n && (gone.has(i) || items[i].kind === "heading"); i++) if (gone.has(i) && !done.has(i)) {
      const place = box.get(i)!.place;
      if (early(i)) { meet(i, Infinity); done.add(i); }
      // The PDF has it on top of the page with its heading. LaTeX met it on this one when the heading still had room here; a break under the heading was not allowed.
      else if ("slot" in place && place.slot === "top" && !place.later && !items[wall].forced && !source[wall]?.barrier && fitsUnder(from, wall, room(tops) + room(feet))) { met.push({ at: i, slot: "top", due: k + 1 }); done.add(i); }
    }
    // LaTeX puts the notes of the page back behind such a heading when it takes the float, so they go to the next page with it.
    if (met.some(w => w.at > next)) {
      for (const [i, on] of noted) if (on >= from && on < next) noted.set(i, next);
      for (let i = from; i < next; i++) if (items[i].note && !noted.has(i)) noted.set(i, next);
      held = [...noted].reduce((sum, [i, on]) => on === next ? sum + items[i].note! : sum, 0);
    }
    for (const w of met) if (w.due === Infinity) late.push(w.at); else if (w.due > k) wait.push(w); else (w.slot === "bottom" ? feet : tops).push(w.at);
    for (const i of tops) { order.push(i); moved.set(i, "top"); }
    for (let i = from; i < next; i++) if (!gone.has(i)) order.push(i);
    for (const i of feet) { order.push(i); moved.set(i, "bottom"); }
    turn();
    from = next;
  }
  return { order, starts, moved, freed, noted };
}

/** After a heading LaTeX forbids a break under the first line, and in the footnotes of that paragraph as well. */
function clubOf(items: FlowItem[], i: number, o: typeof TEX): number {
  while (i > 0 && items[i].kind === "line" && !items[i].first) i--;
  return items[i - 1]?.kind === "heading" ? NEVER : o.club;
}

/** One run of the page builder. `held` = the rest of a footnote from the page above, `ends`: does the page end above this item whatever stands there? */
/** `meet`: what an item takes away from the page beside its own height (a float that stands somewhere else on it), given what is left. */
function onePage(items: FlowItem[], from: number, wall: number, pageHeight: number, held: number, o: typeof TEX, meet?: (i: number, left: number, natural: number) => number, ends?: (i: number) => boolean): { next: number; held: number } {
  let goal = pageHeight, stretch = 0, shrink = 0, fines = 0, split = 0, notes = false;
  const addNote = (height: number, total: number, depth: number, club: number) => {
    if (!notes) { goal -= o.noteSkip; stretch += o.noteStretch; shrink += o.noteShrink; notes = true; }
    if (split) { fines += NEVER * 2; return; }
    if (height <= goal - total - depth + shrink) { goal -= height; return; }
    // The footnote is divided: as many of its lines as fit stay here, the rest opens the notes of the next page.
    const lines = Math.round(height / o.noteLine), least = club >= NEVER ? 2 : 1;
    if (lines <= least) { goal -= height; fines += NEVER; return; }
    const fit = Math.max(least, Math.min(lines - 1, Math.floor((goal - total - depth - .7 * o.noteLine) / o.noteLine) + 1));
    split = (lines - fit) * o.noteLine; goal -= (fit - .14) * o.noteLine;
    fines += 100 + (fit === 1 ? club : 0) + (fit === lines - 1 ? o.widow : 0);
  };
  const spaceOver = (item: FlowItem) => item.before + (notes ? item.behind ?? 0 : 0);
  if (held) addNote(held, 0, 0, o.club);
  let sum = opening(items[from], o), best = wall, bestHeld = 0, least = AWFUL;
  // The pages of a long table are its own: nothing on them shrinks and its foot keeps its place. Where it ends, TeX breaks the page once more, as any other.
  // A table with a foot sets \maxdepth to 0, but \@makecol puts it back for all pages: only one that the table itself opens has it (`deep`). Of what shrinks
  // only the space above the notes is there (`base`: what was before the table).
  let own: { best: number; least: number; foot: number; deep: boolean; base: number } | null = items[from].within === undefined ? null : { best: wall, least: AWFUL, foot: items[from].within!, deep: !!items[from].stiff, base: 0 };
  for (let i = from + 1; ; i++) {
    const above = items[i - 1], depth = depthOf(above), total = sum - Math.min(depth, o.maxDepth);
    if (above.note) addNote(above.note, total, Math.min(depth, .16 * above.height), clubOf(items, i - 1, o));
    const eject = i >= wall || !!items[i].forced || !!ends?.(i), penalty = eject ? -NEVER : penaltyAt(items, i, o), { height, stiff, need = 0, within, closes } = items[i] ?? {}, before = items[i] && spaceOver(items[i]);
    if (i >= wall || within === undefined || stiff) own = null;
    // The text above a long table no longer fits itself: TeX ends the page above its last lines, not above the table.
    if (!eject && !own && stiff && need && best < wall && total - goal - shrink > 1e-4) return { next: best, held: bestHeld };
    if (!eject && (stiff && need && sum + before + height + need - goal > 1e-4 || own && closes && sum + height - depthOf(items[i]) - goal > 1e-4)) return { next: i, held: split };
    if (penalty < NEVER) {
      const rate = (total: number, goal: number, shrink: number) => {
        const over = total - goal > 1e-4, b = !over ? eject ? 0 : badness(goal - total, stretch) : total - goal - shrink > 1e-4 ? AWFUL : badness(total - goal, shrink);
        return b === AWFUL || fines >= NEVER ? AWFUL : penalty <= -NEVER ? penalty : b < 10000 ? b + penalty + fines : DEPLORABLE;
      };
      const cost = rate(total, goal, shrink), inside = own ? rate(own.foot && own.deep ? sum : total, goal - own.foot, shrink - own.base) : 0;
      if (cost <= least) { best = i; least = cost; bestHeld = split; }
      if (own && inside <= own.least) { own.best = i; own.least = inside; }
      if (own && inside === AWFUL) return { next: own.best, held: 0 };
      if (!own && (cost === AWFUL || eject)) return { next: best, held: bestHeld };
    }
    // What LaTeX has on the page when it meets a float (\@pageht) ends \intextsep above it: with the depth of the text there and the space under a float.
    if (meet) goal -= meet(i, goal - total + shrink, goal - sum - Math.max(items[i].before, 0) + FLOAT.inside);
    const item = items[i];
    sum += spaceOver(item) + item.height; stretch += item.stretch ?? 0; shrink += item.shrink ?? 0;
    if (item.stiff && item.within !== undefined) own = { best, least, foot: item.within, deep: false, base: notes ? shrink - o.noteShrink : shrink };
  }
}

/** How much of the page the text takes, for every page of `starts`; more than pageHeight = the sheet has to be longer than in the PDF. */
export function fillOf(items: FlowItem[], starts: number[], options?: FlowOptions): number[] {
  const o = { ...TEX, ...options };
  return starts.map((from, k) => {
    let sum = opening(items[from], o), notes = items[from].note ?? 0;
    const end = starts[k + 1] ?? items.length;
    for (let i = from + 1; i < end; i++) { sum += items[i].before + items[i].height; notes += items[i].note ?? 0; }
    return sum - Math.min(depthOf(items[end - 1]), o.maxDepth) + (notes ? notes + o.noteSkip : 0);
  });
}

/**
 * What the item is in LaTeX. `level`: heading level in the app, 0 = Nadpis 1 (a chapter in the thesis, a section in the
 * semester paper). A formula is a displayed one; `short`: the line above it ends to the left of it.
 */
export type FlowRole = { role: "paragraph" | "heading" | "item" | "formula" | "float"; level?: number; short?: boolean };

/**
 * How much the space above an item may stretch and shrink, and the penalty that belongs there; for FlowItem.
 * Only the first line of a paragraph or list item needs it, the lines inside have nothing of it. The values are those of
 * the 12pt classes, checked on both templates; \parskip can stretch in the thesis (0pt plus 1pt), not in the semester
 * paper (6pt). The natural space comes from the page itself.
 */
export function glueOf(item: FlowRole, above: FlowRole | null, template: "thesis" | "semester"): { stretch: number; shrink: number; penalty?: number } {
  const par = template === "thesis" ? 1 : 0, ex = 5.17;
  const chapter = (role: FlowRole) => template === "thesis" && !role.level;
  const under = (role: FlowRole) => (chapter(role) ? 1 : .2 * ex) + par;
  // A heading right under a heading brings no space of its own, only the space under the first one.
  if (above?.role === "heading" && item.role !== "formula") return { stretch: under(above), shrink: 0 };
  if (item.role === "heading") return chapter(item) ? { stretch: par, shrink: 0 } : { stretch: ex + par, shrink: .2 * ex };
  if (item.role === "item") return above?.role === "item" ? { stretch: 5, shrink: 2, penalty: -51 } : { stretch: 6 + par, shrink: 8, penalty: -51 };
  if (item.role === "formula") return { stretch: 3, shrink: item.short ? 0 : 7, penalty: NEVER };
  // Of the glue around a float LaTeX takes \parskip away.
  if (item.role === "float") return { stretch: 4, shrink: 4 };
  if (above?.role === "item") return { stretch: 6 + par, shrink: 8, penalty: -51 };
  if (above?.role === "formula") return above.short ? { stretch: 3.5, shrink: 3 } : { stretch: 3, shrink: 7 };
  if (above?.role === "float") return { stretch: 4, shrink: 4 };
  return { stretch: par, shrink: 0 };
}

// ---------------------------------------------------------------------------------------------------------------------
// Pages of the finished PDF on the Word page.

/** `foot`: how many of its last lines are the footer of the template; a page alone does not tell them from its text. */
export type PdfPage = { page: number; lines: string[]; foot?: number };
/** What else is known of the paper. `front`: the most pages the template makes before the text, `lists`: the names the paper itself gives its list of
 *  literature, `sources`: the titles of its sources. */
export type PaperHints = { front?: number; lists?: readonly string[]; sources?: readonly string[] };
/** `float`: a figure or table with a caption, as the page has it ("Obrázek 3.1", "Jak se tiskne díl"): TeX may have moved it away. */
export type FlowText = { block: number; text: string; float?: { number: string; caption: string };
  /** What of it the PDF surely prints as the page does, when that is not all: a protected part shows words of its own. */
  sure?: string;
  /** A heading: it goes to the next page with the text under it, but not with a figure between them. */
  heading?: boolean;
  /** A table in an item stands in it, whose words are not in `text`: whoever asks looks for them himself. */
  table?: boolean };
/** Where a float is in the PDF: on top or at the foot of a page, on a page without a text, or between the lines of the text
 *  ("here"); `later`: how many pages behind the text above its place in the source, -1 = before the heading right above it. */
export type FloatSlot = "top" | "bottom" | "page";
export type FloatFound = { block: number; page: number; slot: FloatSlot | "here"; later: number };
/** A line of a PDF page. x, y in PDF points, y = baseline from the top edge of the sheet. */
export type PdfLine = { text: string; x: number; y: number; size: number };
export type PageStart = { page: number; block: number; offset: number;
  /** Blocks without text (a picture without a caption) stand right above; the page may begin with the first of them already. */
  early?: number;
  /** The page has lines above this text that are not its own, and a table in an item stands above it: whoever knows its words tells whose they are. */
  over?: boolean };
/** What the template made. `after`/`before`: the blocks of the Word page around it (-1 and Infinity at the ends). */
export type MadePart = { kind: "title" | "contents" | "figures" | "tables" | "bibliography" | "other";
  /** First and last page, and the lines of `PdfPage.lines` it takes there; `toLine` is the first line that is not its own. */
  from: number; to: number; fromLine: number; toLine: number;
  /** The author's own text is on its first or last page as well. */
  shared: boolean; after: number; before: number;
  /** Figures and tables on its pages: they are on the Word page themselves. */
  floats?: { page: number; from: number; to: number }[] };
export type PageMatch = { starts: PageStart[]; unmatched: number[]; made: MadePart[]; floats?: FloatFound[] };

/** pdf.js text items of one page (getTextContent) as lines from top to bottom. `height` = height of the page in points. */
export function pageLines(items: readonly unknown[], height: number): PdfLine[] {
  type Piece = { s: string; x: number; end: number; y: number; size: number };
  type Row = { y: number; size: number; pieces: Piece[] };
  const rows: Row[] = [];
  let row: Row | null = null;
  for (const raw of items) {
    const item = raw as { str?: string; transform?: number[]; width?: number; height?: number };
    if (!item.str?.trim() || !item.transform) continue;
    const [, , skew, scale, x, base] = item.transform, size = Math.hypot(skew, scale) || item.height || 10;
    const piece = { s: item.str, x, end: x + (item.width ?? 0), y: height - base, size };
    // An index or a note mark is smaller and a little off the line it belongs to.
    const near = (r: Row) => Math.abs(r.y - piece.y) < (Math.abs(r.size - size) > .1 * r.size ? .5 : .25) * Math.max(r.size, size);
    if (!row || !near(row)) {
      row = null;
      for (let i = rows.length - 1; i >= 0 && !row; i--) if (near(rows[i])) row = rows[i];
      if (!row) rows.push(row = { y: piece.y, size, pieces: [] });
    }
    if (size > row.size) { row.size = size; row.y = piece.y; }
    row.pieces.push(piece);
  }
  return rows.sort((a, b) => a.y - b.y).map(({ y, size, pieces }) => {
    pieces.sort((a, b) => a.x - b.x);
    let text = "", end = pieces[0].x;
    for (const p of pieces) { text += (text && p.x - end > .12 * size && !/\s$/.test(text) && !/^\s/.test(p.s) ? " " : "") + p.s; end = Math.max(end, p.end); }
    return { text: text.trim(), x: pieces[0].x, y, size };
  });
}

// Texts are compared by their base letters a-z only: what TeX changes (hyphens, quotes, dashes, ligatures, accents put
// together from two characters) and what differs anyway (numbers, citations) is left out.
const folded = new Map<string, string>([["ı", "i"], ["ȷ", "j"], ["ł", "l"], ["Ł", "l"], ["ø", "o"], ["Ø", "o"], ["đ", "d"], ["Đ", "d"], ["ß", "ss"], ["æ", "ae"], ["Æ", "ae"], ["œ", "oe"], ["Œ", "oe"]]);
function foldChar(ch: string): string {
  let out = folded.get(ch);
  if (out === undefined) folded.set(ch, out = ch.normalize("NFKD").toLowerCase().replace(/[^a-z]/gu, ""));
  return out;
}
class Letters {
  codes = new Uint8Array(1 << 16); at = new Int32Array(1 << 16); part = new Int32Array(1 << 16); length = 0;
  /** Adds the letters of `text`; `part` says where they are from. */
  add(text: string, part: number) {
    if (this.length + text.length * 3 > this.codes.length) {
      const size = 2 * (this.length + text.length * 3), grow = <T extends Uint8Array | Int32Array>(old: T, next: T) => { next.set(old); return next; };
      this.codes = grow(this.codes, new Uint8Array(size)); this.at = grow(this.at, new Int32Array(size)); this.part = grow(this.part, new Int32Array(size));
    }
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c >= 97 && c <= 122) this.put(c, i, part);
      else if (c >= 65 && c <= 90) this.put(c + 32, i, part);
      else if (c > 127) { const s = foldChar(text[i]); for (let k = 0; k < s.length; k++) this.put(s.charCodeAt(k), i, part); }
    }
  }
  /** Letter `i` is the first of a line of the PDF. */
  opens(i: number) { return i === 0 || i >= this.length || this.at[i] !== this.at[i - 1] || this.part[i] !== this.part[i - 1]; }
  private put(code: number, at: number, part: number) { const n = this.length++; this.codes[n] = code; this.at[n] = at; this.part[n] = part; }
}
const lettersOf = (text: string) => { let out = ""; for (const ch of text) out += foldChar(ch); return out; };

type Same = { p: number; f: number; n: number };

/** Places where `k` letters are the same and occur once in each of the two stretches of text. */
function anchors(P: Uint8Array, p0: number, p1: number, F: Uint8Array, f0: number, f1: number, k: number): Same[] {
  if (p1 - p0 < k || f1 - f0 < k) return [];
  let bits = 8;
  while (1 << bits < 2 * (f1 - f0)) bits++;
  const mask = (1 << bits) - 1, place = new Int32Array(mask + 1).fill(-1), more = new Uint8Array(f1 - f0), seen = new Int32Array(f1 - f0).fill(-1);
  const power = (() => { let x = 1; for (let i = 1; i < k; i++) x = Math.imul(x, 31); return x; })();
  const roll = (T: Uint8Array, from: number, to: number, use: (at: number, hash: number) => void) => {
    let hash = 0;
    for (let i = from; i < to; i++) {
      if (i - from >= k) hash = hash - Math.imul(T[i - k], power) | 0;
      hash = Math.imul(hash, 31) + T[i] | 0;
      if (i - from >= k - 1) use(i - k + 1, (hash ^ hash >>> 15) & mask);
    }
  };
  const equal = (A: Uint8Array, a: number, B: Uint8Array, b: number) => { for (let i = 0; i < k; i++) if (A[a + i] !== B[b + i]) return false; return true; };
  roll(F, f0, f1, (at, slot) => {
    for (; place[slot] >= 0; slot = slot + 1 & mask) if (equal(F, place[slot], F, at)) { more[place[slot] - f0] = 1; return; }
    place[slot] = at;
  });
  roll(P, p0, p1, (at, slot) => {
    for (; place[slot] >= 0; slot = slot + 1 & mask) if (equal(F, place[slot], P, at)) { const f = place[slot] - f0; if (seen[f] >= 0) more[f] = 1; else seen[f] = at; return; }
  });
  const out: Same[] = [];
  for (let f = 0; f < seen.length; f++) {
    if (seen[f] < 0 || more[f]) continue;
    const last = out[out.length - 1];
    if (last && last.f + last.n - k + 1 === f + f0 && last.p + last.n - k + 1 === seen[f]) last.n++;
    else out.push({ p: seen[f], f: f + f0, n: k });
  }
  return out;
}

/** The heaviest set of places that go one after another in both texts. */
function inOrder(list: Same[]): Same[] {
  if (list.length < 2) return list;
  list.sort((a, b) => a.p - b.p || a.f - b.f);
  const byF = list.map((_, i) => i).sort((a, b) => list[a].f - list[b].f || a - b), rank = new Int32Array(list.length);
  byF.forEach((i, r) => { rank[i] = r + 1; });
  const tree = new Int32Array(list.length + 1).fill(-1), best = new Float64Array(list.length), back = new Int32Array(list.length).fill(-1);
  let top = 0;
  list.forEach((s, i) => {
    let from = -1;
    for (let r = rank[i] - 1; r > 0; r -= r & -r) if (tree[r] >= 0 && (from < 0 || best[tree[r]] > best[from])) from = tree[r];
    best[i] = s.n + (from < 0 ? 0 : best[from]); back[i] = from;
    for (let r = rank[i]; r < tree.length; r += r & -r) if (tree[r] < 0 || best[tree[r]] < best[i]) tree[r] = i;
    if (best[i] > best[top]) top = i;
  });
  const out: Same[] = [];
  for (let i = top; i >= 0; i = back[i]) out.push(list[i]);
  out.reverse();
  // Neighbours may share a few letters.
  return out.filter((s, i) => {
    const prev = out[i - 1], cut = prev ? Math.max(0, prev.p + prev.n - s.p, prev.f + prev.n - s.f) : 0;
    s.p += cut; s.f += cut; s.n -= cut;
    return s.n > 0 || (s.n = 0, false);
  });
}

/** Everything that is the same in both stretches, in order. What could be placed in two ways is left out. */
function align(PDF: Letters, p0: number, p1: number, page: Letters, f0: number, f1: number, depth: number, out: Same[]): void {
  const P = PDF.codes, F = page.codes, wide = p1 - p0, high = f1 - f0;
  if (!wide || !high || depth > 12) return;
  let found: Same[] = [];
  for (const k of [24, 15, 10, 6]) {
    if (k === 10 && (wide > 2000 || high > 2000) || k === 6 && (wide > 300 || high > 300)) break;
    if ((found = inOrder(anchors(P, p0, p1, F, f0, f1, k))).length) break;
  }
  if (!found.length) return;
  // A short match the neighbours can do without is there by chance (the same few words in a footnote).
  for (let i = 1; i + 1 < found.length; i++) {
    const s = found[i], prev = found[i - 1], next = found[i + 1], pe = prev.p + prev.n, fe = prev.f + prev.n, room = Math.min(next.p - pe, next.f - fe);
    if (s.n >= 60 || next.p - pe === next.f - fe) continue;
    let a = 0, b = 0;
    while (a < room && P[pe + a] === F[fe + a]) a++;
    while (b < room && P[next.p - 1 - b] === F[next.f - 1 - b]) b++;
    if (a + b >= room) found.splice(i--, 1);
  }
  // The ends of a match may be the same by chance (the first letters of a footnote): they are decided on again below.
  for (const s of found) { const less = Math.min(40, s.n - 1 >> 1); s.p += less; s.f += less; s.n -= 2 * less; }
  let p = p0, f = f0;
  for (let i = 0; i <= found.length; i++) {
    const next = found[i], pe = next?.p ?? p1, fe = next?.f ?? f1, room = Math.min(pe - p, fe - f);
    // From both ends letter by letter; where the two meet each other, nobody knows which one is right.
    let a = 0, b = 0;
    if (i) while (a < room && P[p + a] === F[f + a]) a++;
    if (next) while (b < room && P[pe - 1 - b] === F[fe - 1 - b]) b++;
    if (a === room && pe - p === fe - f) b = 0;
    else if (a + b > room) {
      // ... unless one way is the best at putting what is only in the PDF (a footnote, a moved figure) between whole lines.
      const extra = a + b - room;
      let fits: number[] = [], most = 1;
      if (extra < 40) for (let t = 0; t <= extra; t++) {
        const lines = Number(PDF.opens(p + a - t)) + Number(PDF.opens(pe - b + extra - t));
        if (lines > most) { most = lines; fits = [t]; } else if (lines === most) fits.push(t);
      }
      [a, b] = fits.length === 1 ? [a - fits[0], b - extra + fits[0]] : [Math.max(0, room - b), Math.max(0, room - a)];
    }
    if (a) out.push({ p, f, n: a });
    align(PDF, p + a, pe - b, page, f + a, fe - b, depth + 1, out);
    if (b) out.push({ p: pe - b, f: fe - b, n: b });
    if (next) { out.push(next); p = next.p + next.n; f = next.f + next.n; }
  }
}

const HEADINGS: [MadePart["kind"], RegExp][] = [
  ["contents", /^(?:obsah|contents|tableofcontents)$/],
  ["figures", /^(?:seznam(?:obrazku|ilustraci|grafu)|listoffigures)$/],
  ["tables", /^(?:seznamtabulek|listoftables)$/],
  ["bibliography", /^(?:(?:pouzita|citovana)?literatura|literaturaazdroje|seznam(?:pouzite|citovane)?literatury|seznam(?:pouzitych|citovanych)?zdroju|(?:pouzite|citovane)?zdroje|(?:citovane|pouzite)?reference|references|bibliography|bibliografie|literature|workscited)$/],
];

/** How a source begins: with its mark, a surname, or with who or what it is and the year. A title alone is known only from the .bib. */
const SOURCE = /^\s*(?:\[|\d+[.)]?\s)|^\p{Lu}[\p{L}'’ -]+,\s+\p{Lu}|^[\p{L}\p{N}][^.]{2,90}[,(]\s?(?:1[5-9]|20)\d\d[a-z]?(?:[).]|\s\[)/u;

type Found = { kind: MadePart["kind"]; from: number; fromLine: number; to: number; toLine: number };

/** Contents, lists and bibliography by their headings. Indexes into `pages`; contents and lists with their last line. */
function byHeading(pages: PdfPage[], edge: { top: number; bottom: number }[], flow: readonly FlowText[], names: readonly string[], titled: (letters: string) => boolean): Found[] {
  const out: Found[] = [], end = (p: number) => pages[p].lines.length - edge[p].bottom, own = new Set(names.map(lettersOf).filter(Boolean)), used = new Set<number>();
  for (let p = 0; p < pages.length; p++) for (let l = edge[p].top; l < end(p); l++) {
    const line = pages[p].lines[l];
    if (line.length > 60) continue;
    const letters = lettersOf(line), two = letters && own.size ? letters + lettersOf(pages[p].lines[l + 1] ?? "") : "", long = two !== letters && own.has(two), kind = HEADINGS.find(([, test]) => test.test(letters))?.[0] ?? (long || own.has(letters) ? "bibliography" : undefined);
    if (!kind || !long && /[.,:;]\s*$|(?:\.\s*){3}|\s\d+$/.test(line)) continue;
    // The lines under the heading say whether it is the list itself.
    const rest = (page: number, from: number) => pages[page].lines.slice(from, end(page)).map((text, i) => ({ page, line: from + i, text }));
    let q = p, below = rest(p, l + (long ? 2 : 1)).filter((x) => lettersOf(x.text));
    if (!below.length && p + 1 < pages.length) below = rest(q = p + 1, edge[p + 1].top);
    if (kind === "bibliography") {
      // The author may have a chapter of that name, with a text or with nothing but the list under it.
      const under = lettersOf(below.map((x) => x.text).join("")), at = flow.findIndex((t, i) => !used.has(i) && t.text.length < 100 && lettersOf(t.text) === letters);
      if (at >= 0) {
        used.add(at);
        let next = "";
        for (let i = at + 1; i < flow.length && !next; i++) next = lettersOf(flow[i].text.slice(0, 60)).slice(0, 16);
        if (next && under.startsWith(next)) continue;
      }
      // While nothing is cited BibTeX leaves an empty list: its heading alone ends the paper.
      if (!below.length && at < 0 && p === pages.length - 1) out.push({ kind, from: p, fromLine: l, to: p, toLine: l + 1 });
      else if (titled(under) || below.slice(0, 3).some((x) => SOURCE.test(x.text))) out.push({ kind, from: p, fromLine: at < 0 ? l : l + 1, to: p, toLine: l + 2 });
      continue;
    }
    let stop: { page: number; line: number } | null = null, last = 0, miss = 0;
    walk: for (let page = q; page < pages.length; page++) {
      let any = false;
      for (const x of page === q ? below : rest(page, edge[page].top)) {
        const words = lettersOf(x.text);
        if (!words) continue;
        const m = /(?:^|[\s.])(\d{1,4}|[ivxlc]+)\s*$/u.exec(x.text), number = m ? Number(m[1]) : NaN;
        // The heading of the next list; with a number it is an entry, or a running header on top of the next page.
        if ((!m || page > q && !any) && HEADINGS.some(([, test]) => test.test(words))) break walk;
        if (m && (isNaN(number) ? /(?:\.\s*){3}/.test(x.text) : number >= last && number <= 4 * pages.length + 20)) { stop = { page: x.page, line: x.line }; last = number || last; miss = 0; any = true; }
        else if (++miss > 1) break walk;
      }
      if (!any) break;
    }
    if (stop) { out.push({ kind, from: p, fromLine: l, to: stop.page, toLine: stop.line + 1 }); p = stop.page; l = stop.line; }
  }
  return out;
}

/** Lines the template repeats on every page (header, address in the footer): how many of them are on top and at the bottom. */
function repeated(pages: PdfPage[]): { top: number; bottom: number }[] {
  const text = pages.map((p) => p.lines.map(lettersOf));
  const number = (line: string | undefined) => line !== undefined && /^\D{0,3}(\d{1,4})(?:\s*\/\s*\d+)?\D{0,3}$/.exec(line)?.[1];
  const same = (a: string | undefined, b: string | undefined, rawA: string, rawB: string, step: number) => {
    if (a === undefined || b === undefined) return false;
    return a ? a === b : !b && !!number(rawA) && Number(number(rawB)) - Number(number(rawA)) === step;
  };
  return pages.map((_, p) => {
    const edge = { top: 0, bottom: Math.min(pages[p].foot ?? 0, pages[p].lines.length) }, t = text[p], raw = pages[p].lines;
    // Always the same neighbour: the first line may agree with the page behind, the next one with the contents in front.
    for (const step of [-1, 1]) {
      const u = text[p + step], other = pages[p + step]?.lines;
      if (!u) continue;
      let top = 0, bottom = 0;
      while (top < 3 && same(t[top], u[top], raw[top], other[top], step)) top++;
      while (bottom < 4 && bottom + top < t.length && same(t[t.length - 1 - bottom], u[u.length - 1 - bottom], raw[t.length - 1 - bottom], other[u.length - 1 - bottom], step)) bottom++;
      edge.top = Math.max(edge.top, top); edge.bottom = Math.max(edge.bottom, bottom);
    }
    return edge;
  });
}

const CAPTION = /^(\p{L}[^\d:]{1,14}?)\s*((?:[A-Z]\.)?\d+(?:\.\d+)*)\s*[:.]\s*(.*)$/u, NAMED = /^(?:obr|fig|tab)/;
/** A caption in the letters of the PDF: how many of its letters are there and where they end. What the PDF prints of a formula or a citation nobody knows
 *  here, so `parts` are the pieces between them: in their order and near each other. */
function captionIn(parts: readonly string[], letters: string): { known: number; end: number } | null {
  let end = 0, known = 0;
  for (const [i, part] of parts.entries()) {
    if (!part) continue;
    const head = part.slice(0, 16), at = i ? letters.indexOf(head, end) : letters.startsWith(head) ? 0 : -1;
    if (at < 0 || at - end > 60) { if (known < 6) return null; break; }
    let n = head.length;
    while (n < part.length && part[n] === letters[at + n]) n++;
    end = at + n; known += n;
    if (n < part.length) break;
  }
  return known ? { known, end } : null;
}
/** The lines every float takes in the PDF: its caption by its text and number, and the cells right beside it. Null: it is not there or cannot be told
 *  from another one. In the text of a caption "\n" stands for a formula or a citation. */
export function floatLines(pages: readonly PdfPage[], flow: readonly FlowText[]): ({ page: number; from: number; to: number } | null)[] {
  const all: { page: number; line: number; kind: string; number: string; letters: string }[] = [];
  pages.forEach((p, page) => p.lines.forEach((text, line) => {
    const m = CAPTION.exec(text.normalize("NFC")), kind = m ? lettersOf(m[1]).slice(0, 3) : "", under = p.lines.slice(line + 1, line + 12), next = under.findIndex(l => NAMED.test(lettersOf(CAPTION.exec(l.normalize("NFC"))?.[1] ?? "")));
    if (NAMED.test(kind)) all.push({ page, line, kind, number: m![2], letters: lettersOf([m![3], ...next < 0 ? under : under.slice(0, next)].join("")) });
  }));
  const wanted = flow.map(t => { const m = t.float && CAPTION.exec(t.float.number.trim() + ": "); return t.float ? { kind: lettersOf(t.float.number).slice(0, 3), number: m?.[2] ?? "", parts: t.float.caption.split("\n").map(lettersOf) } : null; });
  type Want = NonNullable<typeof wanted[number]>;
  // How sure it is that this is the caption: a few letters beside a formula need the number as well, a caption of nothing but formulas has only that.
  const fits = (w: Want, c: typeof all[number]) => { const n = w.kind === c.kind ? captionIn(w.parts, c.letters)?.known ?? 0 : 0; return n >= 6 || n && w.parts.length < 2 || w.kind === c.kind && w.number === c.number && (n || w.parts.length > 1 && !w.parts.some(Boolean)) ? n || .5 : 0; };
  const titles = new Set(flow.filter(t => t.heading).map(t => lettersOf(t.text)));
  return flow.map((t, i) => {
    const want = wanted[i];
    if (!want) return null;
    const sure = all.map(c => fits(want, c)), best = Math.max(0, ...sure), same = all.filter((c, k) => best && sure[k] === best && (best >= 1 || !wanted.some(w => w && w !== want && fits(w, c) >= 1))), twins = wanted.filter(w => w && w.kind === want.kind && w.parts.join("\n") === want.parts.join("\n"));
    const at = same.length === 1 && twins.length === 1 ? same[0] : same.filter(c => c.number === want.number).length === 1 ? same.find(c => c.number === want.number)! : same.length === twins.length ? same[twins.indexOf(want)] : null;
    if (!at) return null;
    const { lines } = pages[at.page];
    // A word of the caption is no cell, and a numbered heading beside the float is not a row of it.
    const cells = want.parts.reduce((all, part) => part ? all.replace(part, " ") : all, lettersOf(t.text)), titled = (line: string) => /^\s*\d+(?:\.\d+)*\s+\p{L}/u.test(line) && titles.has(lettersOf(line));
    let from = at.line, to = at.line + 1, left = (captionIn(want.parts, at.letters)?.end ?? 0) - lettersOf(CAPTION.exec(lines[at.line].normalize("NFC"))![3]).length;
    while (left > 0 && lines[to]) { left -= lettersOf(lines[to]).length; to++; }
    const own = (line: string | undefined) => { const words = (line ?? "").split(/[^\p{L}\p{N}]+/u).map(lettersOf).filter(Boolean); return words.length > 0 && !titled(line!) && words.every(word => cells.includes(word)); };
    while (own(lines[from - 1])) from--;
    while (own(lines[to])) to++;
    return { page: at.page, from, to };
  });
}

/**
 * Where on the Word page every page of the PDF begins. `flow` in reading order, blocks may be left out (locked parts).
 * What cannot be told for certain is in `unmatched`; so are the pages the template made, which are described in `made`.
 */
export function matchPages(pages: PdfPage[], flow: FlowText[], hints: PaperHints = {}): PageMatch {
  const P = new Letters(), F = new Letters(), n = pages.length;
  // A float may be somewhere else in the PDF, so its words neither open a page nor keep the text in its order.
  const moved = floatLines(pages, flow), taken = pages.map(() => new Set<number>());
  for (const m of moved) if (m) for (let l = m.from; l < m.to; l++) taken[m.page].add(l);
  flow.forEach((t, i) => { if (!moved[i]) F.add(t.text, i); });
  const titles = (hints.sources ?? []).map((t) => lettersOf(t).slice(0, 30)).filter((t) => t.length > 7), titled = (letters: string) => titles.some((t) => letters.includes(t));
  const edge = repeated(pages);
  // The head of a long table stands on top of its next page once more; it is not where the page begins.
  const rows = new Set(flow.flatMap((t) => { const all = t.heading ? [] : t.text.split("\n"); return all.length > 3 ? all.map(lettersOf) : []; }));
  pages.forEach((page, p) => {
    if (!p) return;
    const above = new Set(pages[p - 1].lines.map((l) => l.trim()));
    const named = (line: string) => { const m = CAPTION.exec(line.normalize("NFC")); return m && NAMED.test(lettersOf(m[1])) ? lettersOf(m[3]) : ""; }, known = (line: string) => rows.has(lettersOf(line)) || !!named(line) && rows.has(named(line));
    while (edge[p].top + edge[p].bottom < page.lines.length && lettersOf(page.lines[edge[p].top]) && known(page.lines[edge[p].top]) && above.has(page.lines[edge[p].top].trim())) edge[p].top++;
  });
  const parts = byHeading(pages, edge, flow, hints.lists ?? [], titled), begins = new Int32Array(n + 1);
  const listed = (p: number, l: number) => parts.some((x) => x.kind !== "bibliography" && (p > x.from || p === x.from && l >= x.fromLine) && (p < x.to || p === x.to && l < x.toLine));
  // P.part = page index, P.at = line index
  const head: string[] = [], cut: string[] = [];
  pages.forEach((page, p) => {
    begins[p] = P.length;
    const from = edge[p].top, to = page.lines.length - edge[p].bottom;
    cut.push(lettersOf(page.lines.slice(0, from).join("")));
    let digits = "", open = true;
    for (let l = from; l < to; l++) {
      if (listed(p, l) || taken[p].has(l)) continue;
      const before = P.length;
      P.add(page.lines[l], p);
      if (open) { const at = P.length > before ? P.at[before] : page.lines[l].length; digits += page.lines[l].slice(0, at).replace(/\D/g, ""); open = P.length === before; }
      P.at.fill(l, before, P.length);
    }
    head.push(digits);
  });
  begins[n] = P.length;

  const same: Same[] = [];
  align(P, 0, P.length, F, 0, F.length, 0, same);
  // Neighbouring pieces on the same diagonal are one piece.
  const joined: Same[] = [];
  for (const s of same) { const last = joined[joined.length - 1]; if (last && last.p + last.n === s.p && last.f + last.n === s.f) last.n += s.n; else joined.push({ ...s }); }
  // A few letters far from anything else are the same by chance, unless they are most of what their page or a paper of a few words has.
  const held = new Float64Array(n + 1), short = F.length < 400 && joined.reduce((sum, s) => sum + s.n, 0) >= .6 * F.length;
  for (const s of joined) for (let p = P.part[s.p]; p < n && begins[p] < s.p + s.n; p++) held[p] += Math.max(0, Math.min(s.p + s.n, begins[p + 1]) - Math.max(s.p, begins[p]));
  const most = (p: number) => held[p] >= .6 * (begins[p + 1] - begins[p]);
  const near = (s: Same, i: number, step: number) => {
    for (let k = i + step; joined[k]; k += step) if (joined[k].n >= 20) return Math.abs(joined[k].f - joined[k].p - s.f + s.p) <= 60;
    return false;
  };
  const run = joined.filter((s, i) => s.n >= 20 || short || most(P.part[s.p]) || near(s, i, -1) || near(s, i, 1));

  const starts: PageStart[] = [], unmatched: number[] = [], matched = new Int32Array(n), firstF = new Int32Array(n).fill(-1), endF = new Int32Array(n).fill(-1);
  const firstP = new Int32Array(n).fill(-1), endP = new Int32Array(n).fill(-1);
  for (const s of run) for (let p = P.part[s.p]; p < n && begins[p] < s.p + s.n; p++) {
    const a = Math.max(s.p, begins[p]), b = Math.min(s.p + s.n, begins[p + 1]);
    if (b <= a) continue;
    // The note at the foot of a page is not in its text: the few letters it shares by chance with what comes next do not belong to the page.
    if (endP[p] >= 0 && b - a < 6 && a - endP[p] >= 6 && s.f + a - s.p - endF[p] >= 6) continue;
    if (firstF[p] < 0) { firstF[p] = s.f + a - s.p; firstP[p] = a; }
    matched[p] += b - a; endF[p] = s.f + b - s.p; endP[p] = b;
  }
  const sure = (p: number) => matched[p] >= Math.min(24, .6 * (begins[p + 1] - begins[p])) && matched[p] >= 3;
  let above = -1; // the last page with matched text
  for (let p = 0; p < n; p++) {
    const start = sure(p) ? wholeWord(startOf(p, above), p, above) : begins[p] === begins[p + 1] && above >= 0 ? amongNumbers(endF[above], head[p], foot(p - 1), p) : null, last = starts[starts.length - 1];
    if (start && (!last || start.block > last.block || start.block === last.block && start.offset > last.offset)) { start.page = pages[p].page; starts.push(start); }
    else unmatched.push(pages[p].page);
    if (matched[p] && sure(p)) above = p;
  }

  function startOf(p: number, above: number): PageStart | null {
    const a = above < 0 ? 0 : endF[above]; // first letter of the Word page that is not above any more
    let b = firstF[p];
    // A paragraph pasted twice: which of the two is the one from the PDF?
    const i = run.findIndex((s) => b < s.f + s.n), here = run[i];
    if (again(b, i ? run[i - 1].f + run[i - 1].n : 0, here.f, 30) || again(b, here.f + here.n, run[i + 1]?.f ?? F.length, 30)) return null;
    if (b > a) {
      const exact = firstP[p] === begins[p];
      // The caption and the head of a long table stand on its next page too; the page begins above them, where the paper has them only once and without "Tabulka 1:".
      const own = b - a >= 3 && b - a <= cut[p].length ? spell(F, a, b) : "", named = own && cut[p].endsWith(own) ? cut[p].slice(0, cut[p].length - own.length) : "";
      const top = named.length < 12 && NAMED.test(named) ? own : cut[p];
      if (exact && top && top.length <= b - a && spell(F, b - top.length, b) === top) {
        // What looked like a running header may be the text itself.
        if (top.length !== b - a) return null;
        b = a;
      } else if (!exact) {
        if (above !== p - 1 || endP[above] !== begins[p]) return null;
        // The page above ends exactly here; this one opens with something else than text (a formula).
        return pointAfter(a - 1);
      }
      if (exact && b > a) return again(b, a, b, 12) ? null : pointAt(b, b, "");
    }
    const start = pointAt(a, b, head[p], p ? foot(p - 1) : "", p);
    // The page begins with other letters than the paragraph found on it: on lines above it they are those of the formula above it. On its own line they
    // are the letter of an appendix or a formula in the sentence.
    if (!start || firstP[p] <= begins[p] || P.at[firstP[p]] === P.at[begins[p]]) return start;
    return start.early !== undefined ? { page: 0, block: start.early, offset: 0 } : start.offset ? start : { ...start, over: true };
  }
  /** Rows of numbers only: the page begins where its own digits do, when those above them are the last ones of the page before. Between letter `a` and the
   *  one above it there may be more than one page of them. */
  function amongNumbers(a: number, digits: string, tail: string, p: number): PageStart | null {
    const own = rowOf(a, digits, tail);
    if (own || !p || !headed(p) && !headed(p - 1)) return own;
    // The same without a head of numbers only.
    const head = pages[p].lines.slice(edge[p].top, edge[p].top + headed(p)).join("").replace(/\D/g, "");
    return rowOf(a, digits.startsWith(head) ? digits.slice(head.length) : digits, foot(p - 1, headed(p - 1)));
  }
  function rowOf(a: number, digits: string, tail: string): PageStart | null {
    if (a < 1 || a >= F.length || digits.length < 4 || !tail) return null;
    const first = F.part[a - 1], over: { k: number; from: number; to: number }[] = [];
    for (let k = first; k <= F.part[a]; k++) over.push({ k, from: k === first ? F.at[a - 1] + 1 : 0, to: k === F.part[a] ? F.at[a] : flow[k].text.length });
    const all = over.map(o => flow[o.k].text.slice(o.from, o.to).replace(/\D/g, "")).join(""), both = tail + digits, once = all.indexOf(both);
    let left = all.endsWith(both) ? all.length - digits.length : once >= 0 && all.indexOf(both, once + 1) < 0 ? once + tail.length : -1;
    if (left < 0) return null;
    for (const o of over) for (let i = o.from; i < o.to; i++) if (/\d/.test(flow[o.k].text[i]) && !left--) {
      while (i > o.from && /\S/.test(flow[o.k].text[i - 1])) i--;
      return { page: 0, block: flow[o.k].block, offset: flow[o.k].text.slice(0, i).trim() ? i : 0 };
    }
    return null;
  }
  /** The last digits of a page, behind all of its letters. */
  /** How many lines on top of a page are the head of a long table once more, when it has only numbers: they are none of its rows. */
  function headed(p: number): number {
    const above = p ? new Set(pages[p - 1].lines.map((l) => l.trim())) : null;
    let l = edge[p].top;
    while (above && l < pages[p].lines.length && /\d\D+\d/.test(pages[p].lines[l]) && !/\p{L}/u.test(pages[p].lines[l]) && above.has(pages[p].lines[l].trim())) l++;
    return l - edge[p].top;
  }
  function foot(p: number, skip = 0): string {
    let digits = "";
    for (let l = pages[p].lines.length - edge[p].bottom - 1; l >= edge[p].top + skip; l--) {
      const line = pages[p].lines[l], own = /[^\p{L}]*$/u.exec(line)![0];
      digits = own.replace(/\D/g, "") + digits;
      if (own.length < line.length) break;
    }
    return digits;
  }

  /** Are the `count` letters at `b` also in this (skipped) stretch of the Word page? */
  function again(b: number, from: number, to: number, count: number): boolean {
    return to - from >= 8 && spell(F, from, Math.min(to, from + 20000)).includes(spell(F, b, Math.min(b + count, F.length)));
  }

  /** A page begins inside a word only when the line above ends with a hyphen; otherwise a letter or two went to the wrong side. */
  function wholeWord(start: PageStart | null, p: number, above: number): PageStart | null {
    if (!start) return null;
    const at = flow.findIndex((t) => t.block === start.block), text = flow[at].text, letter = (i: number) => /\p{L}/u.test(text[i] ?? "");
    if (!letter(start.offset) || !letter(start.offset - 1)) {
      const dash = /^\s*[-–—]/.test(pages[p].lines[edge[p].top] ?? "") ? /(?:-{2,3}|–|—)\s*$/.exec(text.slice(0, start.offset)) : null;
      return dash ? { page: start.page, block: start.block, offset: dash.index } : start;
    }
    let from = start.offset, to = start.offset;
    while (letter(from - 1)) from--;
    while (letter(to)) to++;
    const word = lettersOf(text.slice(from, to));
    if (word !== spell(P, begins[p], begins[p] + word.length)) {
      const begun = lettersOf(text.slice(from, start.offset));
      if (above >= 0 && pages[above].lines.some((line) => /[-\u00ad\u2010]\s*$/.test(line) && lettersOf(line).endsWith(begun))) return start;
      if (start.offset - from > 3) {
        if (to - start.offset > 3) return null;
        while (/\S/.test(text[to] ?? "")) to++;
        while (/\s/.test(text[to] ?? "")) to++;
        return to < text.length ? { page: start.page, block: start.block, offset: to } : flow[at + 1] ? { page: start.page, block: flow[at + 1].block, offset: 0 } : null;
      }
    }
    return { page: start.page, block: start.block, offset: back(text, from, 0, false) };
  }

  /** The place of letter `b`; `a` = the first letter not on the page above. Between them there are no letters. */
  function pointAt(a: number, b: number, digits: string, tail = "", p = 0): PageStart | null {
    const block = F.part[b], text = flow[block].text, at = F.at[b];
    const prev = a > 0 ? a - 1 : -1, inside = prev >= 0 && F.part[prev] === block, floor = inside ? F.at[prev] + 1 : 0;
    const between = text.slice(floor, at);
    let offset = at;
    const numbers = between.replace(/\D/g, "");
    if (a < b || !numbers || !digits) offset = back(text, at, floor, false);
    else if (numbers.endsWith(digits)) {
      let left = digits.length, i = at;
      while (left) if (/\d/.test(text[--i])) left--;
      while (i > floor && /\S/.test(text[i - 1])) i--;
      offset = i;
    } else if (!inside && between.length <= 12) offset = 0;
    else if (between.length <= 40) offset = back(text, at, floor, true);
    else return null;
    if (!inside && !text.slice(0, offset).trim()) offset = 0;
    const start: PageStart = { page: 0, block: flow[block].block, offset };
    // Blocks without letters above: nothing says on which page they are.
    const upper = prev >= 0 ? F.part[prev] + 1 : 0;
    if (offset === 0 && a === b && upper <= block && prev >= 0) {
      // The rows of numbers under the last letters above: those of a caption or of a head stand in the block of the table itself.
      const own = amongNumbers(a, digits, tail, p);
      if (own) return own;
      let first = block;
      while (first > upper && !flow[first - 1].table) first--;
      if (first < block) start.early = flow[first].block;
    }
    return start;
  }

  /** The place right behind letter `i`: behind its word and the punctuation. */
  function pointAfter(i: number): PageStart | null {
    if (i < 0) return null;
    let block = F.part[i], at = F.at[i] + 1;
    const text = flow[block].text;
    // The next letter belongs to the same word: the word is divided.
    if (!/^[^\s\p{L}]*(?:\s|$)/u.test(text.slice(at, at + 12))) return { page: 0, block: flow[block].block, offset: at };
    while (at < text.length && /\S/.test(text[at])) at++;
    while (at < text.length && /\s/.test(text[at])) at++;
    if (at >= text.length) { if (++block >= flow.length) return null; at = 0; }
    return { page: 0, block: flow[block].block, offset: at };
  }

  /** The lines of the lists of the template, by the index of the page. */
  const lists: { from: number; to: number; fromLine: number; toLine: number }[] = [], made = madeParts();
  return { starts, unmatched, made, ...moved.some(Boolean) ? { floats: floatPlaces() } : {} };

  function floatPlaces(): FloatFound[] {
    // The lines of the text on every page, and the page every text ends on.
    const first = new Int32Array(n).fill(-1), last = new Int32Array(n).fill(-1), ends = new Int32Array(flow.length).fill(-1);
    for (const s of run) for (let k = 0; k < s.n; k++) {
      const p = P.part[s.p + k], l = P.at[s.p + k];
      if (first[p] < 0 || l < first[p]) first[p] = l;
      if (l > last[p]) last[p] = l;
      ends[F.part[s.f + k]] = p;
    }
    return moved.flatMap((m, i) => {
      if (!m) return [];
      let above = i - 1;
      while (above >= 0 && ends[above] < 0) above--;
      if (above < 0) return [];
      const later = m.page - ends[above];
      // A text the PDF has not, or has somewhere else, says nothing.
      if (later < 0 && !(later === -1 && pushed(above)) || flow.slice(above + 1, i).some((t, k) => !moved[above + 1 + k] && lettersOf(t.text).length > 12)) return [];
      // What stands over it and under it: the text of the author, and a list of the template, which may go on from the page above.
      let over = first[m.page] >= 0 && first[m.page] < m.to, under = last[m.page] >= m.from;
      for (const x of lists) if (x.from <= m.page && m.page <= x.to) {
        const free = (l: number) => l < pages[m.page].lines.length - edge[m.page].bottom && !taken[m.page].has(l);
        for (let l = x.from === m.page ? x.fromLine : edge[m.page].top, to = x.to === m.page ? x.toLine : 1e9; l < to && l < pages[m.page].lines.length; l++) if (free(l)) { if (l < m.from) over = true; else under = true; }
      }
      const slot = !over && !under ? "page" : !over ? "top" : !under ? "bottom" : "here";
      return later < 0 && slot === "here" ? [] : [{ block: flow[i].block, page: pages[m.page].page, later, slot }];
    });
    /** Does the page this text ends on begin with a heading, and is there nothing but headings down to it? */
    function pushed(at: number): boolean {
      const start = starts.find(s => s.page === pages[ends[at]].page), from = start && !start.offset ? flow.findIndex(t => t.block === start.block) : -1;
      return from >= 0 && from <= at && flow.slice(from, at + 1).every((t, k) => t.heading || moved[from + k]);
    }
  }

  function madeParts(): MadePart[] {
    const made: MadePart[] = [], owner = new Int32Array(n).fill(-1), limit = (p: number) => pages[p].lines.length - edge[p].bottom;
    // The first line of text of the author behind a place, on the given page.
    const textLine = (p: number, from: number) => {
      if (begins[p] === begins[p + 1]) return -1;
      for (const s of run) {
        if (s.n < 8 || s.p + s.n <= begins[p] || s.p >= begins[p + 1]) continue;
        const l = P.at[Math.max(s.p, begins[p])];
        if (l >= from) return l;
        if (P.at[Math.min(s.p + s.n, begins[p + 1]) - 1] >= from) return from;
      }
      return -1;
    };
    parts.forEach((x, i) => {
      const next = parts[i + 1];
      let to = x.to, toLine = x.toLine;
      if (x.kind === "bibliography") for (let p = x.from, l = x.fromLine + 1; ; p++, l = 0) {
        const stop = next && next.from === p ? next.fromLine : -1, text = textLine(p, l), end = [stop, text].filter((v) => v >= l);
        if (p > x.from && end.some((v) => v <= edge[p].top)) break;
        to = p; toLine = end.length ? Math.min(...end) : limit(p);
        if (end.length || p + 1 >= n) break;
      }
      made.push({ kind: x.kind, from: x.from, to, fromLine: x.fromLine, toLine, shared: false, after: 0, before: 0 });
      lists.push({ from: x.from, to, fromLine: x.fromLine, toLine });
      for (let p = x.from; p <= to; p++) owner[p] = i;
    });
    // Whole pages with no text of the author on them.
    const firstText = matched.findIndex((_, p) => sure(p)), firstPart = parts.length ? parts[0].from : n;
    for (let p = 0; p < n; p++) {
      if (owner[p] >= 0 || matched[p] > .2 * (begins[p + 1] - begins[p])) continue;
      let to = p;
      while (to + 1 < n && owner[to + 1] < 0 && matched[to + 1] <= .2 * (begins[to + 2] - begins[to + 1])) to++;
      const [a, b] = around(p, to), missing = b - a;
      // Text on the Word page that is nowhere in the PDF: these are pages of the author, only changed since.
      if (missing < .3 * (begins[to + 1] - begins[p]) || missing < 40) {
        // What the template does not make itself is not its title, whatever stands there (a page with nothing but a picture or numbers).
        const front = p < firstPart && (firstText < 0 || p < firstText) ? Math.min(to + 1, hints.front ?? n) : 0, rest = Math.max(p, front);
        // Pages of their own with the titles of the sources are the list, whatever its name is.
        const list: number[] = [];
        if (titles.length && !parts.some((x) => x.kind === "bibliography")) for (let q = rest; q <= to; q++) if (titled(spell(P, begins[q], begins[q + 1]))) list.push(q);
        const first = list[0] ?? to + 1, last = list[list.length - 1] ?? to;
        for (const [kind, a, b] of [["title", p, front - 1], ["other", rest, first - 1], ["bibliography", first, last], ["other", last + 1, to]] as [MadePart["kind"], number, number][])
          if (a <= b) { made.push({ kind, from: a, to: b, fromLine: 0, toLine: pages[b].lines.length, shared: false, after: 0, before: 0 }); if (kind === "bibliography") lists.push({ from: a, to: b, fromLine: 0, toLine: pages[b].lines.length }); }
      }
      p = to;
    }
    // An article has its title right above the text, which has to begin there: a picture between them is not known here.
    const line = hints.front === 0 && firstF[0] === 0 && !flow[0].text && F.part[0] === 1 ? Math.min(textLine(0, 0), parts[0]?.from === 0 ? parts[0].fromLine : 1e9) : 0;
    if (line && line > edge[0].top) made.push({ kind: "title", from: 0, to: 0, fromLine: 0, toLine: line, shared: false, after: 0, before: 0 });
    made.sort((a, b) => a.from - b.from || a.fromLine - b.fromLine);
    for (const m of made) {
      const top = textLine(m.from, 0), low = textLine(m.to, m.toLine);
      m.shared = top >= 0 && top < m.fromLine || low >= 0;
      const [a, b] = around(m.from, m.to, m.fromLine, m.toLine);
      m.after = a > 0 ? flow[F.part[a - 1]].block : -1;
      m.before = b < F.length ? flow[F.part[b]].block : Infinity;
      const floats = m.kind === "title" || m.kind === "other" ? [] : moved.flatMap((x) => x && x.page >= m.from && x.page <= m.to ? [{ page: pages[x.page].page, from: x.from, to: x.to }] : []);
      if (floats.length) m.floats = floats.sort((a, b) => a.page - b.page || a.from - b.from);
      m.from = pages[m.from].page; m.to = pages[m.to].page;
    }
    return made;
  }

  /** Letters of the Word page before and behind a stretch of the PDF. */
  function around(from: number, to: number, fromLine = 0, toLine = 1e9): [number, number] {
    let a = 0, b = F.length;
    for (const s of run) {
      if (s.n < 8) continue;
      const before = (i: number) => P.part[i] < from || P.part[i] === from && P.at[i] < fromLine;
      if (before(s.p)) { let k = s.n; while (!before(s.p + k - 1)) k--; a = s.f + k; }
      const end = s.p + s.n - 1;
      if (P.part[end] > to || P.part[end] === to && P.at[end] >= toLine) { let k = 0; while (!(P.part[s.p + k] > to || P.part[s.p + k] === to && P.at[s.p + k] >= toLine)) k++; b = s.f + k; break; }
    }
    return [a, b];
  }
}

const spell = (T: Letters, from: number, to: number) => String.fromCharCode(...T.codes.subarray(from, to));
/** Moves before the opening quotes and brackets (and numbers) that stick to the word at `at`. */
function back(text: string, at: number, floor: number, numbers: boolean): number {
  while (at > floor) {
    const ch = text[at - 1];
    if (/[„“‚‘"'`´«»<(\[{*]/.test(ch) && !/\p{L}/u.test(text[at - 2] ?? "") || numbers && /\d/.test(ch)) at--;
    else if (ch === "," && text[at - 2] === "," && at - 2 >= floor) at -= 2;
    else break;
  }
  return at;
}

/**
 * Page starts that still hold after the author changed something since the compile. A change moves everything below it up
 * to the next page that begins by force (chapter, \newpage). `changed`: the changed blocks, `forced`: the blocks that open
 * a page of their own; both numbered as in the match.
 */
export function startsStillValid(starts: PageStart[], changed: Iterable<number>, forced: Iterable<number>): PageStart[] {
  const edits = [...changed].sort((a, b) => a - b), breaks = [...forced].sort((a, b) => a - b);
  return starts.filter((s) => {
    const chapter = breaks.filter((b) => b <= s.block).pop() ?? -Infinity;
    return !edits.some((e) => e >= chapter && (e < s.block || e === s.block && s.offset > 0));
  });
}

/**
 * The lines a list of the template has on a page (`from`: the first one in the text there) without what is on the Word page itself: figures and
 * tables above it or under it, and the notes at the foot of the page. `heading`: its first line is its title, `body`: the size of the text in PDF points.
 */
export function listLines(lines: readonly PdfLine[], from: number, to: number, floats: readonly { from: number; to: number }[], heading: boolean, body: number): { from: number; to: number } {
  for (const f of floats) if (f.from <= from && f.to > from) from = f.to; else if (f.from > from) to = Math.min(to, f.from);
  const text = lines.slice(from + Number(heading), to), size = Math.min(body, Math.max(...text.map(l => l.size)));
  let first = to;
  while (first > from + Number(heading) + 1 && lines[first - 1].size <= size - .8) first--;
  // The notes are smaller, a rule stands above them, and every one begins with its mark.
  while (first < to && !(/^\s*(?:\d{1,3}|[*†‡§¶]+|[a-z](?=\s*\p{Lu}))\s*\S/u.test(lines[first].text) && lines[first].y - lines[first - 1].y > 1.3 * size)) first++;
  return { from, to: first };
}

/** The lines of the PDF between two texts that stand around a protected block: `lines[from..to)` of every page it is on. */
export type BlockLines = { page: number; from: number; to: number };
/** A line of the Word page to be found among those of the PDF. A formula, a number or a tracked change is an end of line in it: there the PDF
 *  may have letters of its own (the signs of the formula, the initials of the author). `sure`: it has enough letters to be known by them. */
function sameLine(text: string): { sure: boolean; test: (letters: string) => boolean } {
  const parts = text.split("\n").map(lettersOf), own = parts.join(""), first = parts[0], last = parts[parts.length - 1];
  if (parts.length < 2) return { sure: true, test: letters => letters === own };
  return { sure: own.length > 9, test: letters => {
    if (letters.length < own.length || !letters.startsWith(first) || !letters.endsWith(last)) return false;
    let at = first.length;
    return parts.slice(1, -1).every(p => { const found = letters.indexOf(p, at); at = found + p.length; return found >= 0; }) && at <= letters.length - last.length;
  } };
}
/** Initials the package `changes` prints behind a change of this author: they are no word of the source. */
const signsIn = (source: string) => [...source.matchAll(/\[[^\]]*?\bid\s*=\s*\{?([^,\]{}]+)/gu)].map(m => m[1].trim()).filter(Boolean);
/**
 * Where a block the page cannot set (code, a drawing, a list of abbreviations) is in the PDF: right between the last lines of
 * the text above it (or the place where a picture above it ends: the first line under it) and the first ones of the text
 * below. Null when it is not certain: such lines are not there or are there twice, or something else stands between them.
 * `source`: its LaTeX, which has every word that is printed; `body`: the size of the text in PDF points; the lines of a
 * page are only those of its text, without the header and the footer.
 */
export function blockLines(pages: readonly (readonly PdfLine[])[], above: readonly string[] | { page: number; line: number }, below: readonly string[], source: string, body: number): BlockLines[] | null {
  const all = pages.flatMap((lines, p) => lines.map((line, l) => ({ p, l, letters: lettersOf(line.text) }))).filter(x => x.letters);
  // One line may be in the paper more than once, two or three together hardly.
  const find = (texts: string[], last: boolean) => {
    for (let n = 1; n <= Math.min(3, texts.length); n++) {
      const want = (last ? texts.slice(-n) : texts.slice(0, n)).map(sameLine), at = want.some(w => w.sure) ? all.flatMap((_, i) => want.every((w, k) => i + k < all.length && w.test(all[i + k].letters)) ? [last ? i + n - 1 : i] : []) : [];
      if (at.length < 2) return at.length ? { p: all[at[0]].p, l: all[at[0]].l } : null;
    }
    return null;
  };
  const seen = (texts: readonly string[]) => texts.filter(t => t.includes("\n") || lettersOf(t)), over = "page" in above ? [] : seen(above), under = seen(below);
  const a = "page" in above ? { p: above.page, l: above.line - 1 } : find(over, true), b = find(under, false);
  if (!a || !b || b.p < a.p || b.p === a.p && b.l <= a.l || b.p - a.p > 3) return null;
  // The lower halves of the fractions in the line above, and the upper ones of the line below, are lines of the PDF between that line and the block.
  const parts = (at: { p: number; l: number }, step: 1 | -1) => {
    const lines = pages[at.p], y = lines[at.l].y;
    for (let l = at.l + step; lines[l] && Math.abs(lines[l].y - y) < .9 * body; l += step) { if (lettersOf(lines[l].text).length > 5) return false; at.l = l; }
    return true;
  };
  if (over[over.length - 1]?.includes("\n") && !parts(a, 1) || under[0].includes("\n") && !parts(b, -1) || b.p === a.p && b.l <= a.l) return null;
  const known = lettersOf(source), signs = signsIn(source), own = (line: PdfLine) => line.text.split(/[^\p{L}\p{N}]+/u).every(word => { const letters = lettersOf(word), sign = signs.find(s => word.endsWith(s)); return !letters || known.includes(letters) || !!sign && known.includes(lettersOf(word.slice(0, -sign.length))); });
  const out: BlockLines[] = [];
  for (let p = a.p; p <= b.p; p++) {
    const lines = pages[p], from = p === a.p ? a.l + 1 : 0, end = p === b.p ? b.l : lines.length;
    let to = from;
    while (to < end && own(lines[to])) to++;
    // Only the notes at the foot of the page may follow.
    if (to < end && (p === b.p || lines.slice(to, end).some(line => line.size > body - 1))) return null;
    if (to > from || a.p === b.p) out.push({ page: p, from, to });
  }
  return out.length ? out : null;
}
