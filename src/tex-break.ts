// WORD-WYSIWYG-001: where TeX breaks the lines of a paragraph.
// A port of tex.web §813–890 (line breaking) and §891–899 (what is hyphenated), with what XeTeX and pdfTeX do
// differently; every rule here was read from \showbox and \tracingparagraphs of both templates (TeX Live 2025).
// Pure: widths and hyphenation patterns come from outside, nothing is measured or read here.

export type Hyphenate = (word: string) => number[];
export type Engine = "xetex" | "pdftex";
/** pos = a place in the ProseMirror document; in a text run character i stands at from+i (UTF-16). */
export type Run =
  /** mono: a font without a hyphen character (\texttt) – never hyphenated. solid: a box TeX never breaks inside (\underline, \textsuperscript). */
  | { kind: "text"; from: number; text: string; style: string; mono?: boolean; solid?: boolean }
  /** open: a word right before it may still be hyphenated (footnote mark; \cite of biblatex, not of plain LaTeX). */
  | { kind: "atom"; from: number; to: number; width: number; text?: string; open?: boolean;
      /** \hspace and \quad: a space of this width. A line may end at it as at any other space, and it is then gone; not so with `kept` (\hspace*). */
      skip?: boolean; kept?: boolean;
      /** Formula: the spaces around = and + stretch with the line. In LaTeX every space around a relation is 5/18 em plus
       *  5/18 em, around a binary operator 4/18 em plus 2/18 em minus 4/18 em. Sums over the whole formula, in pt. */
      stretch?: number; shrink?: number;
      /** Formula: places where TeX may end the line inside it – after a relation (penalty 500) or an operator (700) on
       *  its top level. Everything is counted from the start of the formula; `skip` is the space that then disappears. */
      breaks?: AtomBreak[] }
  /** shown: behind a formula on lines of its own; what follows opens a new list of TeX. */
  | { kind: "break"; from: number; to: number; shown?: boolean };
/** hyphen: the width of a hyphen that stands there only when the line ends there (a word divided inside the atom). 0: a \discretionary
 *  written there that prints nothing; TeX takes it also before it tries to divide words. */
export type AtomBreak = { width: number; stretch: number; shrink: number; skip: { width: number; stretch: number; shrink: number }; penalty: number; hyphen?: number };
export type Metrics = {
  /** Width in pt with kerning and ligatures. The text is as printed: `--` comes as an en dash. */
  width(text: string, style: string): number;
  /** Natural width, stretch and shrink of a space (\fontdimen 2, 3 and 4). */
  space(style: string): { width: number; stretch: number; shrink: number };
  hyphen(style: string): number;
  /** Italic correction after `text` (XeTeX: xetexItalic × size; pdfTeX: from the .tfm). Missing = 0. */
  italic?(text: string, style: string): number;
  /** Is the font slanted? No correction is added when the text goes on in a slanted font. */
  slanted?(style: string): boolean;
  /** How high above the baseline the letters of `text` reach and how deep under it, pt. */
  reach?(text: string, style: string): { rise: number; fall: number };
};
export type BreakOptions = {
  width: number; indent: number; justify: boolean; hyphenate: Hyphenate | null;
  /** Czech set up by the template. Only XeTeX (polyglossia) then ties v, k, s… to the next word and repeats a hyphen. */
  czech: boolean;
  /** Default "xetex". */
  engine?: Engine;
  /** XeTeX only: U+00A0 of the document is `~` in the source (default), or the character itself, which is rigid. */
  nbsp?: "tilde" | "char";
  /** \tolerance (200 when missing) and \emergencystretch in pt (0). LaTeX sets \sloppy – 9999 and 3 em – in every
   *  footnote, caption, minipage and table cell of a given width. */
  tolerance?: number; emergencyStretch?: number;
  /** XeTeX only: the text itself opens the paragraph – behind a heading, a formula or a list, after \noindent. Every other one opens
   *  with a box, be it the empty one of a paragraph without an indent. */
  bare?: boolean;
};
/** spacing = by how many pt every space of the line is wider than its natural width (negative = narrower).
 *  hyphen = the line ends with a hyphen that is not in the text; repeat = it starts with a repeated one (česko-/-německý).
 *  glue = how far the spaces inside the formulas of the line stretch (times their stretch) or shrink (negative, times their shrink).
 *  inside = the line ends inside the atom that stands right before `to`, at breaks[inside] of it; the rest of it opens the next line. */
export type Line = { from: number; to: number; hyphen: boolean; spacing: number; glue?: number; repeat?: boolean; inside?: number;
  /** The line is a formula on lines of its own: the space above it, its box, and the space TeX leaves under it, pt (page-look.ts). */
  shown?: { up: number; height: number; rise: number; under: number; short: boolean; whole?: boolean; empty?: number;
    /** Its depth in TeX, and how far under its baseline it is drawn, pt. */
    low?: number; foot?: number;
    /** A table: stretch and shrink of the space above it, under it, and above the item behind it. Without them the space is that of the paragraphs. */
    give?: { above?: number[]; under?: number[]; item?: number[]; cells: HTMLElement } };
  /** A new paragraph of an item begins here: the space above it, pt. */
  apart?: number };

// ---------------------------------------------------------------------------------------------- hyphenation (§919–965)
/** `patterns` and `exceptions` are the texts of hyph-cs.pat.txt and hyph-cs.hyp.txt. polyglossia 2, 2; babel 2, 3. */
export function hyphenator(patterns: string, exceptions: string, left = 2, right = 2): Hyphenate {
  const table = new Map<string, number[]>(), except = new Map<string, number[]>(), memo = new Map<string, number[]>();
  let longest = 0;
  for (const item of patterns.split(/\s+/u)) {
    if (!item) continue;
    const values: number[] = [];
    let letters = "";
    for (const c of item) if (c >= "0" && c <= "9") values[letters.length] = +c; else letters += c;
    for (let i = 0; i <= letters.length; i++) values[i] ??= 0;
    table.set(letters, values);
    longest = Math.max(longest, letters.length);
  }
  for (const item of exceptions.split(/\s+/u)) {
    if (!item) continue;
    const cuts: number[] = [];
    let letters = "";
    for (const c of item) if (c === "-") cuts.push(letters.length); else letters += c;
    except.set(letters, cuts);
  }
  return word => {
    let cuts = memo.get(word);
    if (cuts) return cuts;
    const lower = word.toLowerCase(), n = lower.length;
    if (n < left + right || n !== word.length) cuts = [];
    else if (except.has(lower)) cuts = except.get(lower)!.filter(i => i >= left && i <= n - right);
    else {
      const text = "." + lower + ".", found = new Uint8Array(text.length + 1);
      for (let i = 0; i < text.length; i++) for (let j = i + 1; j <= text.length && j - i <= longest; j++) {
        const values = table.get(text.slice(i, j));
        if (values) for (let k = 0; k < values.length; k++) if (values[k] > found[i + k]) found[i + k] = values[k];
      }
      cuts = [];
      for (let i = left; i <= n - right; i++) if (found[i + 1] & 1) cuts.push(i);
    }
    if (memo.size > 50000) memo.clear();
    memo.set(word, cuts);
    return cuts;
  };
}

// ---------------------------------------------------------------------------------------------- what TeX makes of the text
const LIGATURES: [string, string][] = [["---", "\u2014"], ["--", "\u2013"], ["''", "\u201d"], ["``", "\u201c"], [",,", "\u201e"],
  ["<<", "\u00ab"], [">>", "\u00bb"], ["!`", "\u00a1"], ["?`", "\u00bf"], ["'", "\u2019"], ["`", "\u2018"]];
const LIGATURE_START = /[-'`,<>!?"]/u;
/** One printed character that begins at `i`, and how many typed ones it takes. */
export function printed(text: string, i: number, engine: Engine, mono: boolean): [string, number] {
  const c = text[i];
  if (!LIGATURE_START.test(c)) return [c, 1];
  if (mono && engine === "xetex") return [c, 1];
  if (c === "\"" && engine === "xetex") return ["\u201d", 1];
  for (const [typed, shown] of LIGATURES) if (text.startsWith(typed, i)) return [shown, typed.length];
  return [c, 1];
}
/** The text as the PDF shows it: `--` as an en dash, `<<` as a quotation mark and so on. */
export function printedText(text: string, engine: Engine = "xetex", mono = false): string {
  let out = "";
  for (let i = 0; i < text.length;) { const [shown, length] = printed(text, i, engine, mono); out += shown; i += length; }
  return out;
}

const SP = 65536, INF = 10000, AWFUL = 2 ** 30 - 1;
const sp = (pt: number) => Math.round(pt * SP) || 0;
// Pieces of a paragraph, the same for both passes.
const TEXT = 0, KERN = 1, DISC = 2, SPLIT = 3, ATOM = 4, SPACE = 5, NEWLINE = 6;
type Piece = {
  kind: number; end: number; w: number;
  /** TEXT: what is printed, and the document place of every character of it and of its end. */
  text: string; at: number[]; style: string; mono: boolean;
  st: number; sh: number; tie: boolean; open: boolean; breaks: AtomBreak[];
};
const NONE: AtomBreak[] = [];
const piece = (kind: number, end: number, more?: Partial<Piece>): Piece =>
  ({ kind, end, w: 0, text: "", at: [], style: "", mono: false, st: 0, sh: 0, tie: false, open: false, breaks: NONE, ...more });

const isSpace = (c: string) => c === " " || c === "\n" || c === "\t" || c === "\r";
const LETTER = /\p{L}/u;
const letter = (c: string) => c >= "a" && c <= "z" || c >= "A" && c <= "Z" || c > "\u007f" && LETTER.test(c);
/** The classes of gloss-czech.ldf: one-letter words tied to the next one, and the brackets they may follow.
 *  Its macro restarts after each of these letters, so a word made only of them (asi, kousku) is tied too. */
export const TIED = new Set("KkSsVvZzOoUuAaIi"), OPENING = new Set("([\u201e\u00bb");
/** Space factors that are not 1000; 0 leaves the previous one (LaTeX \frenchspacing; XeTeX has only the capitals). */
const FACTOR: Record<string, number> = { ".": 1006, "\u2026": 1006, "?": 1005, "!": 1004, ":": 1003, ";": 1002, ",": 1001, ")": 0, "]": 0, "'": 0, "\u2019": 0 };

class Widths {
  private styles = new Map<string, Map<string, number>>();
  private spaces = new Map<string, { w: number; st: number; sh: number }>();
  private hyphens = new Map<string, number>();
  metrics: Metrics;
  constructor(metrics: Metrics) { this.metrics = metrics; }
  of(text: string, style: string): number {
    if (!text) return 0;
    let map = this.styles.get(style);
    if (!map) this.styles.set(style, map = new Map());
    let w = map.get(text);
    if (w === undefined) {
      if (map.size > 50000) map.clear();
      map.set(text, w = sp(this.metrics.width(text, style)));
    }
    return w;
  }
  space(style: string) {
    let s = this.spaces.get(style);
    if (!s) { const m = this.metrics.space(style); this.spaces.set(style, s = { w: sp(m.width), st: sp(m.stretch), sh: sp(m.shrink) }); }
    return s;
  }
  hyphen(style: string) {
    let w = this.hyphens.get(style);
    if (w === undefined) this.hyphens.set(style, w = sp(this.metrics.hyphen(style)));
    return w;
  }
}
// Widths are remembered per Metrics object: when a font finishes loading, make a new one.
const known = new WeakMap<Metrics, Widths>();

function pieces(runs: Run[], widths: Widths, engine: Engine, czech: boolean, rigid: boolean): Piece[] {
  const out: Piece[] = [], xetex = engine === "xetex", { metrics } = widths;
  let factor = 1000, word = null as Piece | null, previous: Extract<Run, { kind: "text" }> | null = null;
  const glue = (style: string, end: number, tie: boolean, plain: boolean) => {
    const s = widths.space(style), f = plain ? 1000 : factor;
    out.push(piece(SPACE, end, { style, tie, w: s.w, st: Math.trunc(s.st * f / 1000), sh: Math.trunc(s.sh * 1000 / f) }));
    word = null;
  };
  /** The italic correction LaTeX adds where a format begins or ends (\maybe@ic): before the last space, unless `,` or `.` follows. */
  const correction = () => {
    if (!previous || !metrics.italic) return;
    let i = out.length;
    if (i && out[i - 1].kind === SPACE) i--;
    const last = out[i - 1];
    if (last?.kind === TEXT && last.text) out.splice(i, 0, piece(KERN, last.end, { w: sp(metrics.italic(last.text, last.style)) }));
    word = null;
  };
  for (const run of runs) {
    if (run.kind === "break") {
      if (out.length && out[out.length - 1].kind === SPACE) out.pop();
      out.push(piece(NEWLINE, run.to, { open: !!run.shown && xetex && czech }));
      word = null; previous = null;
      continue;
    }
    if (run.kind === "atom") {
      if (previous && metrics.slanted?.(previous.style)) correction();
      if (run.skip) out.push(piece(SPACE, run.to, { w: sp(run.width), tie: !!run.kept, open: true }));
      else out.push(piece(ATOM, run.to, { w: sp(run.width), st: sp(run.stretch ?? 0), sh: sp(run.shrink ?? 0), open: !!run.open, breaks: run.breaks ?? NONE }));
      if (!run.open) factor = 1000;
      word = null; previous = null;
      continue;
    }
    const { text, style } = run, mono = !!run.mono;
    if (!text) continue;
    if (previous && previous.style !== style && !metrics.slanted?.(style) && text[0] !== "," && text[0] !== ".") correction();
    previous = run;
    word = null;
    if (run.solid) {
      let w = 0;
      for (const part of printedText(text, engine, mono).split(/([ \u00a0])/u))
        w += part === " " || part === "\u00a0" ? widths.space(style).w : widths.of(part, style);
      out.push(piece(ATOM, run.from + text.length, { w }));
      factor = 1000; previous = null;
      continue;
    }
    const put = (shown: string, pos: number, length: number) => {
      if (!word) out.push(word = piece(TEXT, 0, { style, mono }));
      word.text += shown; word.at.push(pos); word.end = pos + length;
    };
    // What stands before a character decides the XeTeX rules: the edge of a word, an opening bracket, or a letter.
    let edge = true, opening = false, single = false;
    for (let i = 0; i < text.length;) {
      const c = text[i], pos = run.from + i;
      if (isSpace(c)) {
        let j = i + 1;
        while (j < text.length && isSpace(text[j])) j++;
        // babel czech makes " a command that swallows the spaces after it. At the start a space is nothing.
        if (!xetex && czech && i && text[i - 1] === "\"" && word) (word as Piece).end = run.from + j;
        else if (out.length) glue(style, run.from + j, single && xetex && czech, false);
        i = j; edge = true; opening = single = false;
        continue;
      }
      if (c === "\u00a0" && !(xetex && rigid)) {
        glue(style, pos + 1, true, true);
        i++; edge = true; opening = single = false;
        continue;
      }
      if (c === "-" && xetex && czech && !mono && !edge && !opening && text[i + 1] !== "-" && text[i - 1] !== "-") {
        out.push(piece(SPLIT, pos + 1, { style, w: widths.hyphen(style), at: [pos] }));
        word = null; factor = 1000;
        i++; edge = true;
        continue;
      }
      if (c === "\u2026" && !xetex && !mono) {
        // \textellipsis is three full stops with the stretch of a space after each.
        const { st } = widths.space(style);
        for (let n = 0; n < 3; n++) { word = null; put(".", pos, n === 2 ? 1 : 0); word = null; out.push(piece(KERN, pos + (n === 2 ? 1 : 0), { w: st, text: "." })); }
        factor = 1006; i++; edge = opening = single = false;
        continue;
      }
      const [shown, length] = printed(text, i, engine, mono);
      put(shown, pos, length);
      const f = xetex ? undefined : FACTOR[c];
      const next = f !== undefined ? f : c !== "\u00df" && letter(c) && c !== c.toLowerCase() ? 999 : 1000;
      if (next) factor = next > 1000 && factor < 1000 ? 1000 : next;
      edge = single = TIED.has(c) && (edge || opening);
      opening = OPENING.has(c);
      i += length;
      // A line may end after every hyphen, and after a dash: pdfTeX only when it is typed as `--`, XeTeX always.
      if (c === "-" ? !mono : xetex && (c === "\u2013" || c === "\u2014")) {
        out.push(piece(DISC, run.from + i));
        word = null;
      }
    }
  }
  for (const p of out) if (p.kind === TEXT) p.at.push(p.end);
  if (out.length && out[out.length - 1].kind === SPACE) out.pop(); // \unskip
  return out;
}

/** §891–899: from the piece after a space, the piece to hyphenate and the letters of it. */
function hyphenated(list: Piece[], from: number, xetex: boolean): { index: number; first: number; last: number } | null {
  for (let i = from; i < list.length; i++) {
    const p = list[i];
    if (p.kind !== TEXT) return null;
    let first = 0;
    while (first < p.text.length && !letter(p.text[first])) first++;
    if (first === p.text.length) continue;
    if (p.mono) return null;
    let last = first;
    while (last < p.text.length && last - first < 63 && letter(p.text[last])) last++;
    if (!xetex || last === p.text.length) for (let j = i + 1; j < list.length; j++) {
      const q = list[j];
      if (q.kind === TEXT && !xetex) continue;
      if (q.kind === DISC || q.kind === ATOM && !q.open) return null;
      break;
    }
    return { index: i, first, last };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------- the horizontal list
const BOX = 0, SKIP = 1, HARD = 2, PENALTY = 3, HYPHEN = 4; // char or box, glue, explicit kern, penalty, discretionary
type Nodes = {
  kind: number[]; penalty: number[]; end: number[];
  /** Sums before node i: width, stretch, shrink, how many infinite glues. One more entry at the end. */
  w: number[]; st: number[]; sh: number[]; fil: number[];
  /** HYPHEN: width before and after the break. */
  before: number[]; after: number[];
  /** Piece, and the part of its text (BOX) – for the spacing of the finished line. */
  piece: number[]; a: number[]; b: number[];
};
/** What polyglossia puts behind a one-letter word (\XeTeXinterchartoks) cuts the word there. XeTeX joins it again, but not when it opens
 *  the list: such a line is then broken without the kerning of its first two characters, though it is drawn with it ("Vý" .65 pt). */
function cutKern(p: Piece | undefined, widths: Widths): number {
  if (p?.kind !== TEXT || p.text.length < 2 || !(TIED.has(p.text[0]) || OPENING.has(p.text[0]) && TIED.has(p.text[1]))) return 0;
  return widths.of(p.text[0], p.style) + widths.of(p.text.slice(1), p.style) - widths.of(p.text, p.style);
}
function nodesOf(list: Piece[], widths: Widths, indent: number, hyphenate: Hyphenate | null, xetex: boolean, bare = false): Nodes {
  const n: Nodes = { kind: [], penalty: [], end: [], w: [0], st: [0], sh: [0], fil: [0], before: [], after: [], piece: [], a: [], b: [] };
  let w = 0, st = 0, sh = 0, fil = 0;
  const add = (kind: number, end: number, width: number, index: number, a = 0, b = 0, penalty = 0, before = 0, after = 0) => {
    w += width;
    n.kind.push(kind); n.end.push(end); n.piece.push(index); n.a.push(a); n.b.push(b);
    n.penalty.push(penalty); n.before.push(before); n.after.push(after);
    n.w.push(w); n.st.push(st); n.sh.push(sh); n.fil.push(fil);
  };
  add(BOX, 0, indent, -1);
  let part: { index: number; first: number; last: number } | null = null;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (p.kind === TEXT) {
      const total = widths.of(p.text, p.style);
      if (i ? list[i - 1].kind === NEWLINE && list[i - 1].open : bare) w += cutKern(p, widths);
      if (part?.index !== i) { add(BOX, p.end, total, i, 0, p.text.length); continue; }
      const { first, last } = part, cuts = hyphenate!(p.text.slice(first, last));
      if (xetex) {
        // XeTeX measures every piece alone, also those it does not break after all.
        let a = 0;
        if (first) { add(BOX, p.at[first], widths.of(p.text.slice(0, first), p.style), i, 0, first); a = first; }
        for (const cut of cuts) {
          const b = first + cut;
          add(BOX, p.at[b], widths.of(p.text.slice(a, b), p.style), i, a, b);
          add(HYPHEN, p.at[b], 0, i, b, b, 50, widths.hyphen(p.style));
          a = b;
        }
        add(BOX, p.at[last], widths.of(p.text.slice(a, last), p.style), i, a, last);
        if (last < p.text.length) add(BOX, p.end, widths.of(p.text.slice(last), p.style), i, last, p.text.length);
      } else {
        let a = 0, done = 0;
        for (const cut of cuts) {
          const b = first + cut, upto = total - widths.of(p.text.slice(b), p.style);
          add(BOX, p.at[b], upto - done, i, a, b);
          add(HYPHEN, p.at[b], 0, i, b, b, 50, widths.of(p.text.slice(0, b) + "-", p.style) - upto);
          a = b; done = upto;
        }
        add(BOX, p.end, total - done, i, a, p.text.length);
      }
    } else if (p.kind === ATOM) {
      let width = 0, stretch = 0, shrink = 0;
      p.breaks.forEach((b, k) => {
        if (b.hyphen && !hyphenate) return;
        st += sp(b.stretch) - stretch; sh += sp(b.shrink) - shrink;
        add(BOX, p.end, sp(b.width) - width, i);
        if (b.hyphen !== undefined) add(HYPHEN, p.end, 0, i, k, 1, 50, sp(b.hyphen)); else add(PENALTY, p.end, 0, i, k, 1, b.penalty);
        width = sp(b.width) + sp(b.skip.width); stretch = sp(b.stretch) + sp(b.skip.stretch); shrink = sp(b.shrink) + sp(b.skip.shrink);
        st += sp(b.skip.stretch); sh += sp(b.skip.shrink);
        // Only a real space: a skip of nothing behind a hyphen would let the line end there for free, unmarked, and the text ran off the paper.
        if (b.skip.width || b.skip.stretch || b.skip.shrink) add(SKIP, p.end, sp(b.skip.width), i);
      });
      st += p.st - stretch; sh += p.sh - shrink;
      add(BOX, p.end, p.w - width, i);
    } else if (p.kind === KERN) add(HARD, p.end, p.w, i);
    else if (p.kind === DISC) add(HYPHEN, p.end, 0, i, 0, 0, 50);
    else if (p.kind === SPLIT) {
      // \kern0pt\discretionary{-}{-}{-}\nobreak\hskip0pt
      add(HARD, p.at[0], 0, i);
      add(HYPHEN, p.end, p.w, i, 0, 0, 50, p.w, p.w);
      add(PENALTY, p.end, 0, i, 0, 0, INF);
      add(SKIP, p.end, 0, i);
    } else if (p.kind === SPACE) {
      if (p.tie) add(PENALTY, n.end[n.end.length - 1], 0, i, 0, 0, INF);
      st += p.st; sh += p.sh;
      add(SKIP, p.end, p.w, i, p.open ? 0 : 1);
    } else {
      add(PENALTY, n.end[n.end.length - 1], 0, i, 0, 0, INF);
      fil++;
      add(SKIP, n.end[n.end.length - 1], 0, i);
      add(PENALTY, p.end, 0, i, 0, 0, -INF);
    }
    if (hyphenate && (p.kind === SPACE || p.kind === SPLIT)) part = hyphenated(list, i + 1, xetex);
  }
  add(PENALTY, n.end[n.end.length - 1], 0, -1, 0, 0, INF);
  fil++;
  add(SKIP, n.end[n.end.length - 1], 0, -1);
  return n;
}

/** §108 */
function badness(t: number, s: number): number {
  if (t === 0) return 0;
  if (s <= 0) return INF;
  const r = t <= 7230584 ? Math.floor(t * 297 / s) : s >= 1663497 ? Math.floor(t / Math.floor(s / 297)) : t;
  return r > 1290 ? INF : Math.floor((r * r * r + 0o400000) / 0o1000000);
}

type Break = { node: number; start: number; w: number; st: number; sh: number; fil: number; fit: number; hyphen: boolean; total: number; prev: Break | null };
/** §816–§875. Nodes after which the lines end, or null when this pass has no solution. */
function fit(n: Nodes, width: number, ragged: boolean, tolerance: number, final: boolean, emergency = 0): Break[] | null {
  const count = n.kind.length;
  let active: Break[] = [{ node: -1, start: 0, w: 0, st: 0, sh: 0, fil: 0, fit: 2, hyphen: false, total: 0, prev: null }];
  const least = [AWFUL, AWFUL, AWFUL, AWFUL], place: (Break | null)[] = [null, null, null, null];
  const tryBreak = (i: number, penalty: number, hyphen: boolean) => {
    if (penalty >= INF) return;
    const forced = penalty <= -INF, extra = i < count && n.kind[i] === HYPHEN ? n.before[i] : 0;
    const W = n.w[i] + extra, ST = n.st[i], SH = n.sh[i], F = n.fil[i], kept: Break[] = [];
    let minimum = AWFUL;
    least[0] = least[1] = least[2] = least[3] = AWFUL;
    for (let k = 0; k < active.length; k++) {
      const r = active[k], shortfall = width - (W - r.w);
      let b: number, c: number, artificial = false;
      if (shortfall > 0) {
        if (ragged || F > r.fil) { b = 0; c = 2; }
        else {
          const stretch = ST - r.st + emergency;
          b = shortfall > 7230584 && stretch < 1663497 ? INF : badness(shortfall, stretch);
          c = b > 99 ? 0 : b > 12 ? 1 : 2;
        }
      } else {
        const shrink = SH - r.sh;
        b = -shortfall > shrink ? INF + 1 : badness(-shortfall, shrink);
        c = b > 12 ? 3 : 2;
      }
      if (b > INF || forced) {
        // The last way to go on is never lost: the line is then overfull.
        if (final && minimum === AWFUL && k === active.length - 1 && !kept.length) artificial = true;
        else if (b > tolerance) continue;
      } else {
        kept.push(r);
        if (b > tolerance) continue;
      }
      let d = 0;
      if (!artificial) {
        d = 10 + b;
        d = d >= 10000 ? 100000000 : d * d;
        if (penalty > 0) d += penalty * penalty; else if (penalty < 0 && !forced) d -= penalty * penalty;
        if (hyphen && r.hyphen) d += i < count ? 10000 : 5000;
        if (Math.abs(c - r.fit) > 1) d += 10000;
      }
      d += r.total;
      if (d <= least[c]) { least[c] = d; place[c] = r; if (d < minimum) minimum = d; }
    }
    if (minimum < AWFUL) {
      // §837–840: what disappears after the break. All lines have the same width, so they compete by fitness only.
      let start = i, w = n.w[i], discard = true;
      if (i < count && n.kind[i] === HYPHEN) { start = i + 1; w = n.w[start] - n.after[i]; discard = !n.after[i]; }
      if (discard) { while (start < count && n.kind[start] !== BOX && n.kind[start] !== HYPHEN) start++; w = n.w[start]; }
      const limit = 10000 >= AWFUL - minimum ? AWFUL - 1 : minimum + 10000;
      for (let c = 0; c < 4; c++) if (least[c] <= limit)
        kept.push({ node: i, start, w, st: n.st[start], sh: n.sh[start], fil: n.fil[start], fit: c, hyphen, total: least[c], prev: place[c] });
    }
    active = kept;
  };
  for (let i = 1; i < count && active.length; i++) {
    const kind = n.kind[i];
    if (kind === SKIP) { const p = n.kind[i - 1]; if (p === BOX || p === HYPHEN) tryBreak(i, 0, false); }
    else if (kind === HARD) { if (n.kind[i + 1] === SKIP) tryBreak(i, 0, false); }
    else if (kind === PENALTY) tryBreak(i, n.penalty[i], false);
    else if (kind === HYPHEN) tryBreak(i, 50, true);
  }
  if (active.length) tryBreak(count, -INF, true);
  let best: Break | null = null;
  for (const b of active) if (b.total < (best ? best.total : AWFUL)) best = b;
  if (!best) return null;
  const out: Break[] = [];
  for (let b: Break = best; b.prev; b = b.prev) out.unshift(b);
  return out;
}

/** The lines follow each other and cover the paragraph; there is always at least one, an unsolvable one overflows. */
export function breakParagraph(runs: Run[], metrics: Metrics, options: BreakOptions): Line[] {
  const from = runs.length ? runs[0].from : 0, end = runs.length ? endOf(runs[runs.length - 1]) : 0;
  let widths = known.get(metrics);
  if (!widths) known.set(metrics, widths = new Widths(metrics));
  const engine = options.engine ?? "xetex", xetex = engine === "xetex";
  const list = pieces(runs, widths, engine, options.czech, options.nbsp === "char");
  if (!list.length) return [{ from, to: end, hyphen: false, spacing: 0 }];
  const width = sp(options.width), indent = sp(options.indent);
  const bare = !!options.bare && xetex && options.czech;
  let n = nodesOf(list, widths, indent, null, xetex, bare);
  let breaks = fit(n, width, !options.justify, 100, false);
  if (!breaks) {
    n = nodesOf(list, widths, indent, options.hyphenate, xetex, bare);
    const tolerance = options.tolerance ?? 200, emergency = sp(options.emergencyStretch ?? 0);
    breaks = fit(n, width, !options.justify, tolerance, emergency <= 0) ?? fit(n, width, !options.justify, tolerance, true, emergency);
  }
  if (!breaks) return [{ from, to: end, hyphen: false, spacing: 0 }];
  const lines: Line[] = [];
  let start = 0, at = from, repeat = false;
  for (const b of breaks) {
    const last = b.node >= n.kind.length, kind = last ? -1 : n.kind[b.node];
    const word = kind === HYPHEN && list[n.piece[b.node]].kind === TEXT;
    let to = end;
    if (!last) {
      to = n.end[b.node];
      if (n.penalty[b.node] > -INF) for (let i = b.node + 1; i < b.start; i++) if (n.penalty[i] > -INF) to = Math.max(to, n.end[i]); else break;
    }
    const line: Line = { from: at, to: Math.max(at, Math.min(to, end)), hyphen: word, ...spacing(n, list, widths, start, b.node, word, width, xetex, !options.justify, repeat) };
    if (repeat) line.repeat = true;
    if ((kind === PENALTY || kind === HYPHEN && list[n.piece[b.node]].kind === ATOM) && n.b[b.node]) line.inside = n.a[b.node];
    lines.push(line);
    at = line.to; start = b.start;
    repeat = kind === HYPHEN && n.after[b.node] !== 0;
  }
  lines[lines.length - 1].to = Math.max(at, end);
  return lines;
}
const endOf = (run: Run) => run.kind === "text" ? run.from + run.text.length : run.to;

/** Space added to every space of the line, counted with the text as it is drawn (whole words, no italic correction). */
function spacing(n: Nodes, list: Piece[], widths: Widths, from: number, to: number, hyphen: boolean, width: number, xetex: boolean, ragged: boolean, repeat: boolean): { spacing: number; glue?: number } {
  let natural = 0, spaces = 0, shrink = 0, stretch = 0, inner = 0, innerShrink = 0;
  if (repeat) natural += n.after[from - 1];
  if (!hyphen && n.kind[to] === HYPHEN) natural += n.before[to];
  for (let i = from; i < to; i++) {
    const kind = n.kind[i], p = list[n.piece[i]];
    if (kind === SKIP) { natural += n.w[i + 1] - n.w[i]; if (n.a[i]) { spaces++; shrink += n.sh[i + 1] - n.sh[i]; stretch += n.st[i + 1] - n.st[i]; } else { inner += n.st[i + 1] - n.st[i]; innerShrink += n.sh[i + 1] - n.sh[i]; } }
    else if (kind === BOX && p?.kind === TEXT) {
      const a = n.a[i], style = p.style;
      let b = n.b[i];
      while (i + 1 < to && n.piece[i + 1] === n.piece[i] && (n.kind[i + 1] === BOX || n.kind[i + 1] === HYPHEN)) b = n.b[++i];
      const cut = hyphen && i + 1 >= to;
      natural += cut && !xetex ? widths.of(p.text.slice(a, b) + "-", style) : widths.of(p.text.slice(a, b), style) + (cut ? widths.hyphen(style) : 0);
    } else if (kind !== HARD || p?.text) { natural += n.w[i + 1] - n.w[i]; inner += n.st[i + 1] - n.st[i]; innerShrink += n.sh[i + 1] - n.sh[i]; }
  }
  const rest = width - natural;
  if (!spaces && !inner || rest > 0 && (ragged || n.fil[to] > n.fil[from])) return { spacing: 0 };
  // The spaces around = and + in a formula take their part of what the line needs.
  const all = rest > 0 ? stretch + inner : shrink + innerShrink, glue = all ? Math.max(rest / all, -1) : 0;
  if (rest > 0 && !inner || rest <= 0 && !innerShrink) return { spacing: spaces ? Math.max(rest, -shrink) / spaces / SP : 0 };
  return { spacing: spaces ? glue * (rest > 0 ? stretch : shrink) / spaces / SP : 0, glue };
}

// ---------------------------------------------------------------------------------------------- widths a browser cannot give
/** Italic corrections XeTeX takes from Latin Modern (12 pt faces, bold italic 10 pt), measured, in 1/1000 em: number|the characters that have it. */
const ITALIC: Record<string, string> = {
  n: "12|ď 17|ľ 43|f",
  b: "4|ĺ 54|ď 63|ľ 78|f",
  i: "1|Ř 7|e 9|Ľ= 11|cs 13|a 15|— 21|DĎ 23|hmnuOQúůÓüÖ 25|äö 28|g 29|ô 30|y 31|áó 32|B 34|vw 36|q 40|Gň– 41|t 42|29? 43|ß0 44|ký8 50|dijë 51|l 53|P3] 54|“ 55|x 56|zé 58|56 65|’ 66|!” 68|rEÉĚ 73|S 74|ŕ* 80|F 82|Š 84|X 90|ě 92|KTZŤŽ 94|° 95|J 97|CČ 100|Mť 104|HNUŇÚŮÜ 107|/ 108|Iř 113|č7 115|šž 126|VW 131|í 133|YÝ 146|f 152|ď 153|ľ 167|Í 233|ĺ",
  bi: "4|ceo 5|bpó 6|— 9|DĎ 10|OQÓÖ 12|ô 13|G 14|B 23|vw? 24|aá 26|ß 27|28 30|9 31|g 33|yý 34|hkmntuňúůü 35|é 36|] 37|356– 38|P“ 42|q 43|x 44|dl! 45|äö0 48|ijEÉĚ 49|z 53|S 57|* 59|”’ 60|rŕ 61|X 63|F 70|Š 73|Ľ 75|ë 76|TŤ 77|KZŽ 80|J 81|° 82|CěČ 90|/ 96|ř 102|ž 104|š 107|HMNUŇÚŮÜ 108|č 113|IV 114|W 115|7 119|YÝ 122|í 138|f 141|Í 142|ť 191|ďľ 230|ĺ",
};
const italics = new Map<string, Map<string, number>>();
/** Italic correction after `text` in em, for Metrics.italic with XeTeX. `face`: upright n, b (bold), i, bi. */
export function xetexItalic(text: string, face: string): number {
  let table = italics.get(face);
  if (!table) {
    italics.set(face, table = new Map());
    for (const item of (ITALIC[face] ?? "").split(" ")) { const [value, chars] = item.split("|"); for (const c of chars ?? "") table.set(c, +value / 1000); }
  }
  return table.get(text.slice(-1)) ?? 0;
}

const T1_LOW: Record<string, number> = { "\u201c": 16, "\u201d": 17, "\u201e": 18, "\u00ab": 19, "\u00bb": 20, "\u2013": 21, "\u2014": 22, "\u2019": 39, "\u2018": 96 };
const T1_HIGH = "\u0102\u0104\u0106\u010c\u010e\u011a\u0118\u011e\u0139\u013d\u0141\u0143\u0147\u014a\u0150\u0154\u0158\u015a\u0160\u015e\u0164\u0162\u0170\u016e\u0178\u0179\u017d\u017b\u0132\u0130\u0111\u00a7"
  + "\u0103\u0105\u0107\u010d\u010f\u011b\u0119\u011f\u013a\u013e\u0142\u0144\u0148\u014b\u0151\u0155\u0159\u015b\u0161\u015f\u0165\u0163\u0171\u016f\u00ff\u017a\u017e\u017c\u0133\u00a1\u00bf\u00a3";
/** Place of a character in the T1 encoding, or -1. */
function t1(c: string): number {
  const low = T1_LOW[c];
  if (low !== undefined) return low;
  const code = c.charCodeAt(0);
  if (code > 32 && code < 127) return code;
  const high = T1_HIGH.indexOf(c);
  if (high >= 0) return 128 + high;
  return c === "\u00df" ? 255 : c === "\u0152" ? 215 : c === "\u0153" ? 247 : code >= 192 && code < 255 && code !== 215 && code !== 247 ? code : -1;
}
const LIGATURE = 1e6;
/** A font as pdfTeX knows it: the .tfm file (T1 encoding, ec-lm*.tfm) and its size in pt. */
export type TfmFont = { tfm: Uint8Array; size: number };
/** Is this a whole .tfm? The same questions TeX asks before it uses one: the lengths of its tables add up, nothing points out of
 *  them and no program of ligatures runs past its end. A damaged file would give widths out of nowhere, or a search without end. */
export function soundTfm(tfm: Uint8Array): boolean {
  const half = (i: number) => tfm[i] * 256 + tfm[i + 1];
  if (tfm.length < 24 || half(0) * 4 !== tfm.length) return false;
  const [lf, lh, bc, ec, nw, nh, nd, ni, nl, nk, ne, np] = Array.from({ length: 12 }, (_, i) => half(i * 2)), count = ec - bc + 1;
  if (count < 1 || ec > 255 || lh < 2 || !nw || !nh || !nd || !ni || np < 4 || lf !== 6 + lh + count + nw + nh + nd + ni + nl + nk + ne + np) return false;
  const chars = (6 + lh) * 4, widths = chars + count * 4, ligs = widths + (nw + nh + nd + ni) * 4;
  for (let c = 0, at = chars; c < count; c++, at += 4) {
    if (tfm[at] >= nw || tfm[at + 1] >> 4 >= nh || (tfm[at + 1] & 15) >= nd || tfm[at + 2] >> 2 >= ni || (tfm[at + 2] & 3) === 1 && tfm[at + 3] >= nl) return false;
  }
  // No letter is wider than 16 times its size, and the first of each table is nothing.
  for (let at = widths; at < ligs; at += 4) if (tfm[at] !== 0 && tfm[at] !== 255) return false;
  for (let i = 0, at = ligs; i < nl; i++, at += 4) {
    const skip = tfm[at], op = tfm[at + 2], rest = tfm[at + 3];
    if (skip > 128 ? op * 256 + rest >= nl : op >= 128 && (op - 128) * 256 + rest >= nk || skip < 128 && i + skip + 1 >= nl) return false;
  }
  for (let i = 0, at = ligs + nl * 4; i < nk; i++, at += 4) if (tfm[at] !== 0 && tfm[at] !== 255) return false;
  return true;
}
/** Width of a program code or an address, pt. Neither has ligatures: `--` stays two hyphens there, in \texttt{--} it is a dash. */
export const codeWidth = (metrics: Metrics, text: string, style: string): number => { let sum = 0; for (const c of text) sum += metrics.width(c, style); return sum; };
/** Exact widths for pdfTeX. The OpenType fonts of the browser differ by up to 0.1 pt in a word, which moves up to 1 % of the line ends.
 *  What is not in the T1 encoding (°, €…) or a style without a font comes from `other`. */
export function tfmMetrics(fonts: Record<string, TfmFont>, other: Metrics): Metrics {
  type Font = { reach(text: string): { rise: number; fall: number }; width(text: string, style: string): number; space: { width: number; stretch: number; shrink: number }; italic(c: string): number; slant: number };
  const ready = new Map<string, Font>();
  for (const [style, { tfm, size }] of Object.entries(fonts)) {
    if (!soundTfm(tfm)) continue;
    const half = (i: number) => tfm[i] * 256 + tfm[i + 1], fix = (word: number) => (((tfm[word * 4] << 24) | (tfm[word * 4 + 1] << 16) | (tfm[word * 4 + 2] << 8) | tfm[word * 4 + 3]) / 1048576);
    const [, lh, bc, ec, nw, nh, nd, ni, nl, nk, ne] = Array.from({ length: 12 }, (_, i) => half(i * 2));
    const chars = 6 + lh, widths = chars + ec - bc + 1, italic = widths + nw + nh + nd, ligs = italic + ni, kerns = ligs + nl, params = kerns + nk + ne;
    const scale = (value: number) => Math.floor(value * size * SP) / SP;
    const info = (c: number) => c < bc || c > ec ? 0 : (chars + c - bc) * 4;
    /** The kern between two characters, or LIGATURE + the character they make. */
    const pairs = new Map<number, number>();
    const pair = (a: number, b: number): number => {
      const key = a * 256 + b, seen = pairs.get(key);
      if (seen !== undefined) return seen;
      let out = 0;
      const at = info(a);
      if (at && (tfm[at + 2] & 3) === 1) {
        let i = tfm[at + 3], p = (ligs + i) * 4;
        if (tfm[p] > 128) { i = tfm[p + 2] * 256 + tfm[p + 3]; p = (ligs + i) * 4; }
        for (; p + 3 < tfm.length; p += (tfm[p] + 1) * 4) {
          if (tfm[p + 1] === b && tfm[p] <= 128) { out = tfm[p + 2] >= 128 ? scale(fix(kerns + (tfm[p + 2] - 128) * 256 + tfm[p + 3])) : tfm[p + 2] === 0 ? LIGATURE + tfm[p + 3] : 0; break; }
          if (tfm[p] >= 128) break;
        }
      }
      pairs.set(key, out);
      return out;
    };
    const one = (c: number) => { const at = info(c); return at ? scale(fix(widths + tfm[at])) : 0; };
    ready.set(style, {
      width(text, name) {
        let sum = 0, last = -1;
        for (const c of text) {
          const code = t1(c);
          if (code < 0 || !info(code)) { if (last >= 0) sum += one(last); last = -1; sum += other.width(c, name); continue; }
          const k = last < 0 ? 0 : pair(last, code);
          if (k >= LIGATURE) { last = k - LIGATURE; continue; }
          if (last >= 0) sum += one(last) + k;
          last = code;
        }
        return last >= 0 ? sum + one(last) : sum;
      },
      reach(text) {
        const heights = widths + nw, all = [...text].map(c => info(t1(c))).filter(Boolean);
        return { rise: Math.max(0, ...all.map(at => scale(fix(heights + (tfm[at + 1] >> 4))))), fall: Math.max(0, ...all.map(at => scale(fix(heights + nh + (tfm[at + 1] & 15))))) };
      },
      italic(c) { const at = info(t1(c)); return at ? scale(fix(italic + (tfm[at + 2] >> 2))) : 0; },
      space: { width: scale(fix(params + 1)), stretch: scale(fix(params + 2)), shrink: scale(fix(params + 3)) }, slant: fix(params),
    });
  }
  return {
    width: (text, style) => ready.get(style)?.width(text, style) ?? other.width(text, style),
    space: style => ready.get(style)?.space ?? other.space(style),
    hyphen: style => ready.get(style)?.width("-", style) ?? other.hyphen(style),
    italic: (text, style) => ready.get(style)?.italic(text.slice(-1)) ?? other.italic?.(text, style) ?? 0,
    reach: (text, style) => ready.get(style)?.reach(text) ?? other.reach?.(text, style) ?? { rise: 0, fall: 0 },
    slanted: style => { const font = ready.get(style); return font ? font.slant > 0 : !!other.slanted?.(style); },
  };
}
