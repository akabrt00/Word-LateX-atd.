// WORD-WYSIWYG-001: what the PDF of a paper looks like, for the page of Word mode. Pure: no DOM, no editor.
// Every number was measured in PDFs of the two TUL templates and of the blank document (TeX Live 2025); lengths are TeX
// points (72.27 to an inch, CSS px = pt * 96 / 72.27). A paper that sets its typography itself gets a reason, not a guess.
import { balanced, commentAt, mask } from "./word-paper.ts";

/** `before` and `after`: the space between the box of the heading and the box of the text above and below, when a line is a
 *  box of its line height with the baseline where baselineIn says; so they are plain margins that must not collapse. */
export type HeadingLook = {
  font: string; size: number; line: number; before: number; after: number; color: string;
  /** Between the number and the title. A numbered title of more lines hangs behind its number. */
  gap: number;
  newPage: boolean;
  /** Baseline of the first line under the top of the text when the heading starts a page. */
  top: number;
  numbered: boolean;
  /** False: \raggedright, no hyphenation. */
  justify: boolean;
};
/** One line of text in a font: size and line height in pt. */
type Type = { font: string; size: number; line: number };
export type Kind = "text" | "list" | "quote" | "center" | "equation" | "formula" | "float" | { heading: number };
export type Look = {
  id: "thesis" | "semester" | "article"; engine: "xetex" | "pdftex";
  page: { width: number; height: number; left: number; top: number; textWidth: number; textHeight: number };
  /** `skip`: extra space between paragraphs. `first`: baseline of the first line under the top of the text; the last
   *  baseline of a page is never below top + textHeight. A paragraph right behind a heading has no indent. */
  body: { font: string; size: number; line: number; indent: number; skip: number; justify: true; first: number };
  headings: HeadingLook[];
  /** `total`: "2 / 12". A thesis counts from its first sheet, a semester work from the one behind its title page. */
  number: { x: "right" | "center"; baseline: number; font: string; size: number; color: string; total: boolean };
  header: null | { logos: { file: string; x: number; y: number; width: number; height: number }[] };
  footer: null | { lines: string[]; x: number; baselines: number[]; font: string; size: number; color: string };
  /** By level, the outermost first. `x`: where the text starts, from the left edge of the text around the list; the label
   *  ends `labelSep` before it. `item`: baselines of two items; `enter`: of an item and the list inside it. */
  lists: { x: number[]; labelSep: number; bullets: { text: string; font: string }[]; item: number[]; enter: number[]; paragraph: number; quote: number };
  /** `figure`: bottom of the picture to the first baseline; `table`: bottom of the last rule to it. One line is centred,
   *  more lines fill the width. `byChapter`: 3.1 and A.1 instead of 1, 2, 3 (also for equations). */
  captions: Type & { figureName: string; tableName: string; separator: string; figure: number; table: number; byChapter: boolean;
    /** With the caption package: its struts, and the skip beside the table also when the caption stands above it. */
    strut?: boolean; part?: Type };
  tables: { row: number; first: number; last: number; rule: number; padding: number };
  equations: { open: string; close: string; byChapter: boolean };
  /** `above`: last baseline of the text to the first one of the notes on a full page; on a page that ends early (a chapter,
   *  \newpage, the end) the last note stands on the bottom of the text instead. */
  footnotes: Type & { indent: number; above: number; rule: { width: number; thickness: number; above: number };
    mark: { font: string; size: number; raise: number }; inText: { font: string; size: number; raise: number; color: string } };
  script: { font: string; size: number; up: number; down: number };
  /** Size of the big signs (sums, integrals, high brackets) in a formula when it is not the 10 pt they have without amsmath. */
  bigSigns?: number;
  /** Numbers of \ref and \cite, web addresses and marks of footnotes. */
  links: string;
  /** Baseline to baseline between what stands above and below, natural size; see gapBetween. */
  gaps: { headings: number[][]; from: Record<Row, number[]> };
  /** For the line breaking: \lefthyphenmin and \righthyphenmin; `vlna`: XeTeX ties k, s, v, z, o, u, a, i to the next word
   *  and repeats an explicit hyphen on the next line, babel does neither. */
  language: "czech"; hyphenMin: [number, number]; vlna: boolean;
  /** The paper asks the package `changes` not to print the author's initials behind a change. */
  unsigned?: boolean;
  /** Words the paper divides by its own \hyphenation{…}. */
  exceptions?: string;
  /** Files for lab_tex_font that the page needs. */
  fonts: string[];
};

// ------------------------------------------------------------------------------------------------ fonts
/** Descriptors for every `new FontFace` of these fonts: all of them then have the baseline at the same place of the line, for the
 *  text of 12/14.5 pt at 0.7 of it (4.35 pt above its bottom edge), as TeX's \strut has it. */
export const FONT_BOX = { ascentOverride: "75%", descentOverride: "26.67%", lineGapOverride: "0%" };
/** Where a browser puts the baseline in a line of this height with FONT_BOX, from its top. */
export const baselineIn = (size: number, line: number) => line / 2 + (0.75 - 0.2667) * size / 2;
/** Name of the family on the page: the file without its extension. */
export const familyOfFont = (file: string) => file.replace(/\.otf$/u, "");

// \fontdimen 2, 3, 4 in thousandths of the size: the space of the OpenType font, the space, stretch and shrink of the Type 1 one.
// XeTeX derives stretch = space / 2 and shrink = space / 3 (none in a monospaced font).
const SPACES: Record<string, [number, number, number, number]> = {
  "lmroman5-regular": [472, 472.23, 208.33, 138.89], "lmroman6-regular": [417, 416.67, 194.44, 129.63],
  "lmroman7-regular": [385, 384.92, 184.52, 123.02], "lmroman8-regular": [354, 354.17, 177.09, 118.06],
  "lmroman9-regular": [343, 342.59, 171.3, 114.2], "lmroman10-regular": [333, 333.33, 166.67, 111.11],
  "lmroman12-regular": [326, 326.38, 163.19, 108.8], "lmroman17-regular": [302, 301.89, 156.73, 104.49],
  "lmroman5-bold": [517, 516.67, 241.67, 161.11], "lmroman6-bold": [469, 468.52, 225, 150],
  "lmroman7-bold": [434, 434.13, 213.1, 142.06], "lmroman8-bold": [408, 408.33, 204.17, 136.11],
  "lmroman9-bold": [394, 394.44, 197.22, 131.48], "lmroman10-bold": [383, 383.33, 191.67, 127.78],
  "lmroman12-bold": [375, 375, 187.5, 125],
  "lmroman7-italic": [427, 427, 176.19, 117.46], "lmroman8-italic": [384, 384.03, 164.58, 109.72],
  "lmroman9-italic": [367, 367.29, 157.41, 104.94], "lmroman10-italic": [358, 357.78, 153.33, 102.22],
  "lmroman12-italic": [350, 350, 150, 100], "lmroman10-bolditalic": [414, 414.44, 176.67, 117.78],
  "lmromancaps10-regular": [378, 377.77, 175, 116.67],
  "lmsans8-regular": [354, 354.17, 177.09, 118.06], "lmsans9-regular": [343, 342.59, 171.3, 114.2],
  "lmsans10-regular": [333, 333.33, 166.67, 111.11], "lmsans12-regular": [326, 326.38, 163.19, 108.8],
  "lmsans17-regular": [313, 313.46, 156.73, 104.49], "lmsans8-oblique": [354, 354.17, 177.09, 118.06],
  "lmsans9-oblique": [343, 342.59, 171.3, 114.2], "lmsans10-oblique": [333, 333.33, 166.67, 111.11],
  "lmsans12-oblique": [326, 326.38, 163.19, 108.8], "lmsans17-oblique": [313, 313.46, 156.73, 104.49],
  "lmsans10-bold": [367, 366.67, 183.33, 122.22], "lmsans10-boldoblique": [367, 366.67, 183.33, 122.22],
  "lmmono8-regular": [531, 531.25, 0, 0], "lmmono9-regular": [525, 525, 0, 0], "lmmono10-regular": [525, 525, 0, 0],
  "lmmono12-regular": [515, 514.58, 0, 0], "lmmono10-italic": [525, 525, 0, 0],
  "lmmonolt10-bold": [525, 525, 0, 0], "lmmonolt10-boldoblique": [525, 525, 0, 0],
};
/** The space of a font at a size, as the engine of this look sets it. */
export function spaceOf(look: Look, font: string, size: number): { width: number; stretch: number; shrink: number } {
  const s = SPACES[familyOfFont(font)];
  if (!s) throw Error("No space is known for " + font);
  const [open, width, stretch, shrink] = s.map(v => v * size / 1000);
  return look.engine === "pdftex" ? { width, stretch, shrink } : { width: open, stretch: stretch && open / 2, shrink: shrink && open / 3 };
}

/** The size of a superscript in a text of this size (\DeclareMathSizes of LaTeX). */
export const scriptSize = (size: number): number => [[24, 20.74], [20, 14.4], [17, 12], [14, 10], [10.5, 8], [9.5, 7], [7.5, 6]].find(([from]) => size >= from)?.[1] ?? 5;
export type FontStyle = { family?: "roman" | "sans" | "mono"; bold?: boolean; italic?: boolean; caps?: boolean };
/** The file LaTeX picks: Latin Modern is drawn for several sizes. Latin Modern has no bold capitals; LaTeX takes the plain ones. */
export function fontOf(style: FontStyle, size: number): string {
  const near = (...sizes: number[]) => { // [design size, from which size on the next one is taken]
    for (let i = 0; i < sizes.length - 1; i += 2) if (size < sizes[i + 1]) return sizes[i];
    return sizes[sizes.length - 1];
  };
  const { bold, italic } = style;
  if (style.family === "mono") return bold ? `lmmonolt10-bold${italic ? "oblique" : ""}.otf` : italic ? "lmmono10-italic.otf" : `lmmono${near(8, 8.5, 9, 9.5, 10, 11, 12)}-regular.otf`;
  if (style.family === "sans") return bold ? `lmsans10-bold${italic ? "oblique" : ""}.otf` : `lmsans${near(8, 8.5, 9, 9.5, 10, 11, 12, 15.5, 17)}-${italic ? "oblique" : "regular"}.otf`;
  if (style.caps) return "lmromancaps10-regular.otf";
  if (bold && italic) return "lmroman10-bolditalic.otf";
  if (bold) return `lmroman${near(5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10, 11, 12)}-bold.otf`;
  if (italic) return `lmroman${near(7, 7.5, 8, 8.5, 9, 9.5, 10, 11, 12)}-italic.otf`;
  return `lmroman${near(5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10, 11, 12, 15, 17)}-regular.otf`;
}
const BODY_FONTS = [
  "lmroman12-regular.otf", "lmroman12-bold.otf", "lmroman12-italic.otf", "lmroman10-bolditalic.otf", "lmromancaps10-regular.otf",
  "lmmono12-regular.otf", "lmmonolt10-bold.otf", "lmroman8-regular.otf", // footnotes and superscripts
  "lmroman10-regular.otf", "lmroman10-bold.otf", "lmroman10-italic.otf", "lmmono10-regular.otf", "lmroman7-regular.otf",
];

// ------------------------------------------------------------------------------------------------ measured looks
type Row = "text" | "list" | "center" | "equation" | "formula" | "float";
// Columns of every row below: text, the headings, list or quote, center, equation, \[ \], float.
// A float is measured from its top edge to the last baseline of its caption; the line before it is taken with a descender.
type Gaps = Look["gaps"];
const NO_CHAPTER = 0; // a chapter starts a page, whatever is above it
const THESIS_GAPS: Gaps = {
  headings: [
    [56.86, NO_CHAPTER, 63.9, 61.1, 58.65, 56.83, 56.86, 57.5, 74, 61.5],
    [27.86, NO_CHAPTER, 33.9, 32.1, 29.65, 27.82, 27.86, 28.5, 45, 32.5],
    [22.26, NO_CHAPTER, 29.76, 25.76, 24.31, 22.26, 22.26, 22.26, 39.66, 27.16],
    [22.26, NO_CHAPTER, 29.76, 25.76, 22.26, 22.26, 22.26, 22.26, 38.61, 26.11],
  ],
  from: {
    text: [14.5, NO_CHAPTER, 40.1, 34.81, 31.31, 27.5, 27.5, 29, 28.95, 16.45],
    list: [27.5, NO_CHAPTER, 40.1, 34.81, 31.31, 27.5, 27.5, 42, 41.95, 29.45],
    center: [27.5, NO_CHAPTER, 40.1, 34.81, 31.31, 27.5, 27.5, 42, 41.95, 29.45],
    equation: [21, NO_CHAPTER, 40.1, 34.81, 31.31, 27.5, 27.5, 35.5, 36.01, 23.51],
    formula: [26.5, NO_CHAPTER, 40.1, 34.81, 31.31, 27.5, 27.5, 41, 40.83, 28.33],
    float: [28.38, NO_CHAPTER, 53.98, 48.69, 45.19, 41.38, 41.38, 42.88, 42.83, 30.33],
  },
};
const ARTICLE_GAPS: Gaps = {
  headings: [
    [26.38, 33.88, 29.88, 26.38, 26.38, 26.38, 26.38, 38.38, 25.88],
    [22.25, 29.75, 25.75, 22.25, 22.25, 22.25, 22.25, 34.25, 21.75],
    [22.25, 29.75, 25.75, 22.25, 22.25, 22.25, 22.25, 34.25, 21.75],
  ],
  from: {
    text: [14.5, 40.08, 34.79, 31.29, 27.5, 27.5, 29, 28.83, 16.33],
    list: [27.5, 40.08, 34.79, 31.29, 27.5, 27.5, 42, 41.83, 29.33],
    center: [27.5, 40.08, 34.79, 31.29, 27.5, 27.5, 42, 41.83, 29.33],
    equation: [21, 40.08, 34.79, 31.29, 27.5, 27.5, 35.5, 36, 23.5],
    formula: [26.5, 40.08, 34.79, 31.29, 27.5, 27.5, 41, 40.83, 28.33],
    float: [28.5, 54.08, 48.79, 45.29, 41.5, 41.5, 43, 42.83, 30.33],
  },
};
const SEMESTER_GAPS: Gaps = {
  headings: [
    [32.38, 39.88, 35.88, 32.38, 31.38, 32.38, 32.38, 32.38, 25.88],
    [28.25, 35.75, 31.75, 28.25, 27.25, 28.25, 28.25, 28.25, 21.75],
    [28.25, 35.75, 31.75, 28.25, 27.25, 28.25, 28.25, 28.25, 21.75],
  ],
  from: {
    text: [20.5, 46.08, 40.79, 37.29, 33.5, 33.5, 35, 35, 16.33],
    list: [33.5, 46.08, 40.79, 37.29, 33.5, 33.5, 48, 48, 29.33],
    center: [33.5, 46.08, 40.79, 37.29, 33.5, 33.5, 48, 48, 29.33],
    equation: [27, 46.08, 40.79, 37.29, 33.5, 33.5, 41.5, 41.5, 23.5],
    formula: [27, 46.08, 40.79, 37.29, 33.5, 33.5, 41.5, 41.5, 22.83],
    float: [28.5, 54.08, 48.79, 45.29, 41.5, 41.5, 43, 43, 24.33],
  },
};
/** Baseline to baseline between two neighbours on the page. A float (picture, table) starts with its top edge and ends with
 *  the last baseline of its caption. A chapter below anything starts a new page: null. */
export function gapBetween(look: Look, above: Kind, below: Kind): number | null {
  const levels = look.headings.length;
  const at = (k: Kind) => typeof k === "object" ? k.heading : 1 + levels + { text: -1 - levels, list: 0, quote: 0, center: 1, equation: 2, formula: 3, float: 4 }[k];
  if (typeof below === "object" && look.headings[below.heading - 1]?.newPage) return null;
  const row = typeof above === "object" ? look.gaps.headings[above.heading - 1] : look.gaps.from[above === "quote" ? "list" : above];
  const gap = row?.[at(below)];
  if (gap === undefined) throw Error("No such level of heading");
  return gap;
}
/** A float with [H] (float.sty) is a box of the text: over it stands 1 pt of \lineskip; under it \parskip is not taken away and the space of a
 *  heading or of a list is not added to \intextsep, it only completes it (\addvspace). What gapBetween lacks for it, without the depth of the
 *  line above it, which does not count under such a box. The same for a longtable, which has \LTpost there. */
export const FIXED_ABOVE = 1, INTEXTSEP = 14, LTPOST = 12;
export function fixedBelow(look: Look, below: Kind, space = INTEXTSEP): number {
  const heading = typeof below === "object" ? look.headings[below.heading - 1] : null, own = heading || below === "list" || below === "quote" || below === "center";
  return look.body.skip - INTEXTSEP + Math.max(0, space - (own ? (gapBetween(look, "text", below) ?? Infinity) - (heading || look.body).line : 0));
}

/** With amsmath an unnumbered formula is set as a numbered one; a float behind it comes 0.67 pt closer. */
function withAmsmath(gaps: Gaps): Gaps {
  const like = (row: number[]) => { const out = [...row]; out[out.length - 2] = out[out.length - 3]; return out; };
  const from = Object.fromEntries(Object.entries(gaps.from).map(([k, row]) => [k, like(row)])) as Gaps["from"];
  const formula = [...from.equation];
  formula[formula.length - 1] = 22.83;
  return { headings: gaps.headings.map(like), from: { ...from, formula } };
}
/** The caption package puts a strut into the caption: 4.35 pt closer to a picture, 0.85 pt farther from a table, 2.02 pt farther from what follows. */
function withCaption(look: Look): Look {
  const chapters = look.headings.map(h => h.newPage);
  const float = look.gaps.from.float.map((v, i) => chapters[i - 1] ? v : Math.round((v + 2.02) * 100) / 100);
  return { ...look, captions: { ...look.captions, figure: 20.15, table: 20.15, strut: true, part: { font: "lmroman10-regular.otf", size: 10.95, line: 13.6 } }, gaps: { ...look.gaps, from: { ...look.gaps.from, float } } };
}

const BLACK = "#000000", ROMAN = "lmroman12-regular.otf", PURPLE = "#5948ad";
const A4 = { width: 597.508, height: 845.047 };
const heading = (font: string, size: number, line: number, gap: number, top: number, more: Partial<HeadingLook> = {}): HeadingLook =>
  ({ font, size, line, before: 0, after: 0, color: BLACK, gap, newPage: false, top, numbered: true, justify: true, ...more });
/** The measured distances from and to the text as margins. */
function withMargins(look: Look): Look {
  const text = baselineIn(look.body.size, look.body.line), round = (n: number) => Math.round(n * 100) / 100;
  return { ...look, headings: look.headings.map((h, i) => {
    const at = baselineIn(h.size, h.line);
    return { ...h, before: h.newPage ? 0 : round(look.gaps.from.text[i + 1] - (look.body.line - text) - at), after: round(look.gaps.headings[i][0] - (h.line - at) - text) };
  }) };
}
const lists = (x: number[], labelSep: number, skip: number): Look["lists"] => ({
  x, labelSep, bullets: [{ text: "•", font: ROMAN }, { text: "–", font: "lmroman12-bold.otf" }, { text: "∗", font: ROMAN }, { text: "·", font: ROMAN }],
  item: [24.5, 19.5, 17, 17], enter: [24.5, 19.5, 17], paragraph: 19.5, quote: skip,
});
const shared = (textWidth: number, byChapter: boolean, links: string) => ({
  captions: { font: ROMAN, size: 12, line: 14.5, figureName: "Obrázek", tableName: "Tabulka", separator: ": ", figure: 24.5, table: 19.3, byChapter },
  tables: { row: 14.5, first: 10.55, last: 4.75, rule: 0.4, padding: 6 },
  equations: { open: "(", close: ")", byChapter },
  footnotes: {
    font: "lmroman10-regular.otf", size: 10, line: 12, indent: 18, above: 21.65,
    rule: { width: Math.round(textWidth * 40) / 100, thickness: 0.4, above: 11.2 },
    mark: { font: "lmroman7-regular.otf", size: 7, raise: 3.63 }, inText: { font: "lmroman8-regular.otf", size: 8, raise: 4.355, color: links },
  },
  script: { font: "lmroman8-regular.otf", size: 8, up: 4.355, down: 1.8 },
  links, language: "czech" as const,
});

function thesisLook(title: string, links: string): Look {
  const sans = "lmsans10-bold.otf", textWidth = 426.791;
  return withMargins({
    id: "thesis", engine: "xetex",
    page: { ...A4, left: 100.725, top: 72.27, textWidth, textHeight: 654.413 },
    body: { font: ROMAN, size: 12, line: 14.5, indent: 18, skip: 0, justify: true, first: 12 },
    headings: [
      heading(sans, 20.74, 25, 20.74, 87, { color: title, newPage: true, justify: false }),
      heading(sans, 17.28, 22, 17.28, 15.4, { color: title, justify: false }),
      heading(sans, 14.4, 18, 14.4, 12.6),
      heading(sans, 12, 14.5, 0, 12, { numbered: false }),
    ],
    number: { x: "right", baseline: 769.36, font: ROMAN, size: 12, color: BLACK, total: false },
    header: null, footer: null,
    lists: lists([30, 56.4, 78.84, 99.24], 6, 30),
    ...shared(textWidth, true, links),
    gaps: THESIS_GAPS, hyphenMin: [2, 2], vlna: true,
    fonts: [...BODY_FONTS, sans],
  });
}
function articleLook(): Look {
  const bold = "lmroman12-bold.otf", textWidth = 390;
  return withMargins({
    id: "article", engine: "pdftex",
    page: { ...A4, left: 103.27, top: 129.27, textWidth, textHeight: 592 },
    body: { font: ROMAN, size: 12, line: 14.5, indent: 17.625, skip: 0, justify: true, first: 12 },
    headings: [
      heading(bold, 17.28, 22, 19.44, 12),
      heading(bold, 14.4, 18, 16.2, 12),
      heading(bold, 12, 14.5, 13.5, 12),
    ],
    number: { x: "center", baseline: 751.27, font: ROMAN, size: 12, color: BLACK, total: false },
    header: null, footer: null,
    lists: lists([29.375, 55.224, 77.197, 97.171], 5.875, 29.375),
    ...shared(textWidth, false, BLACK),
    gaps: ARTICLE_GAPS, hyphenMin: [2, 3], vlna: false,
    fonts: [...BODY_FONTS],
  });
}

// Parts of the university as podklady of the semester template name them; sizes of logo-*-txt.pdf in PDF points.
type Part = { name: string; color: string; address: string; logo: [number, number] };
const STUDENTSKA = "Studentská 1402/2, 461 17 Liberec 1";
const PARTS: Record<string, Part> = {
  TUL: { name: "Technická univerzita v Liberci", color: PURPLE, address: STUDENTSKA, logo: [1064.41, 63.35] },
  FS: { name: "Fakulta strojní", color: "#888b95", address: STUDENTSKA, logo: [657.83, 63.35] },
  FT: { name: "Fakulta textilní", color: "#924c14", address: STUDENTSKA, logo: [694.25, 63.35] },
  FP: { name: "Fakulta přírodovědně-humanitní a pedagogická", color: "#0076d5", address: "Univerzitní náměstí 1410/1, 461 17 Liberec 1", logo: [775.7, 167.7] },
  EF: { name: "Ekonomická fakulta", color: "#65a812", address: "Voroněžská 1329/13, 460 02 Liberec 2", logo: [766.4, 63.35] },
  FUA: { name: "Fakulta umění a architektury", color: "#006443", address: STUDENTSKA, logo: [1126.44, 63.59] },
  FM: { name: "Fakulta mechatroniky, informatiky a mezioborových studií", color: "#ea7603", address: STUDENTSKA, logo: [955.12, 167.94] },
  FZS: { name: "Fakulta zdravotnických studií", color: "#00b0be", address: STUDENTSKA, logo: [1145.14, 63.35] },
  CXI: { name: "Ústav pro nanomateriály, pokročilé technologie a inovace", color: "#c20019", address: STUDENTSKA, logo: [839.65, 178.55] },
};
function semesterLook(code: string): Look {
  const part = PARTS[code], low = code.toLowerCase(), base = articleLook(), textWidth = 455.244, k = 0.22 * 72.27 / 72;
  const size = (n: number) => Math.round(n * k * 1000) / 1000;
  return withMargins({
    ...base, id: "semester",
    page: { ...A4, left: 71.132, top: 136.573, textWidth, textHeight: 628.806 },
    body: { ...base.body, indent: 0, skip: 6 },
    number: { x: "right", baseline: 808.059, font: "lmsans9-regular.otf", size: 9, color: "#808080", total: true },
    header: { logos: [
      { file: `podklady/logo-${low}-txt.pdf`, x: 71.132, y: 46.864, width: size(part.logo[0]), height: size(part.logo[1]) },
      { file: `podklady/symbol-${low}.pdf`, x: 463.78, y: 46.864, width: 62.596, height: 62.596 },
    ] },
    footer: {
      lines: [PARTS.TUL.name + (code === "TUL" ? "" : " | " + part.name), `${part.address} | www.${code === "TUL" ? "" : low + "."}tul.cz`],
      x: 71.132, baselines: [798.059, 808.059], font: "lmsans8-regular.otf", size: 8, color: part.color,
    },
    ...shared(textWidth, false, BLACK),
    gaps: SEMESTER_GAPS,
    fonts: [...BODY_FONTS, "lmsans8-regular.otf", "lmsans9-regular.otf"],
  });
}

// ------------------------------------------------------------------------------------------------ what the paper sets itself
/** Those that load amsmath. */
const AMSMATH = "amsmath mathtools empheq physics chemformula mhchem commath nicematrix datatool glossaries".split(" ");
/** Packages that were loaded into a sample of each look and moved nothing on it (or a table by at most 0.2 pt). */
const HARMLESS = new Set(`accents acro acronym adjustbox afterpage algorithm algorithm2e algorithmic algpseudocode amsfonts amsmath amssymb amsthm
appendix array attachfile babelbib bbm bibentry biblatex bigstrut blindtext bm bookmark booktabs braket calc cancel capt-of caption cases changes
chemformula chngcntr circuitikz cite cleveref cmap color colortbl commath comment csquotes csvsimple ctable currfile datatool datetime2 dcolumn
derivative diagbox dirtytalk dsfont empheq emptypage endnotes enumerate enumitem epigraph epsfig epstopdf esint eso-pic etoolbox eurosym fancyhdr
fancyvrb filecontents fix-cm fixltx2e flafter float fmtcount fontawesome5 framed gensymb glossaries graphicx grffile hhline hyperref hyphenat
icomma iftex ifthen imakeidx import interval lastpage lettrine lineno lipsum listings longtable lscape ltablex makecell makeidx marvosym mathdots
mathrsfs mathtools mdframed mdwlist media9 menukeys mhchem minitoc minted moreverb multibib multicol multirow nameref natbib nicefrac nicematrix
nomencl numprint paralist pdfcomment pdflscape pdfpages pgfgantt pgfplots pgfplotstable physics pifont placeins pstricks qrcode ragged2e rccol
relsize rotating rotfloat schemata setspace sidecap siunitx smartdiagram soul soulutf8 standalone steinmetz stfloats stmaryrd subcaption subfig
subfiles svg systeme tablefootnote tabu tabularray tabularx tabulary tcolorbox textalpha textcomp textgreek threeparttable tikz tikz-cd titling
tocbibind tocloft todonotes totcount transparent trfsigns units upgreek url varioref verbatim wasysym wrapfig xcolor xfrac xltabular xparse
xspace xurl`.split(/\s+/u));
const FONT_PACKAGES = new Set(`fontspec unicode-math mathspec times mathptmx mathpazo palatino helvet courier charter bookman newcent utopia fourier
libertine libertinus libertinust1math newtxtext newtxmath newpxtext newpxmath tgtermes tgpagella tgheros tgcursor tgbonum tgschola tgadventor
cm-super ae kpfonts kpfonts-otf txfonts pxfonts lato roboto opensans sourcesanspro sourceserifpro noto carlito arev cmbright sansmath sfmath
ebgaramond garamondx XCharter erewhon stix stix2 iwona kurier cabin raleway montserrat fira firasans FiraSans plex-sans plex-serif`.split(/\s+/u));
const MARGINS = "Práce má vlastní okraje stránky.", FONT = "Práce má vlastní písmo.", SPACING = "Práce má vlastní řádkování.";
const PARAGRAPHS = "Práce má vlastní odsazení odstavců.", TITLES = "Práce má vlastní vzhled nadpisů.", PAGES = "Práce má vlastní záhlaví nebo číslování stran.";
const LISTS = "Práce má vlastní vzhled seznamů.", CAPTIONS = "Práce má vlastní vzhled popisků.", NOTES = "Práce má vlastní vzhled poznámek pod čarou.";
const NUMBERS = "Práce má vlastní číslování.", BREAKS = "Práce má vlastní nastavení řádků.", COLUMNS = "Práce je sázená do sloupců nebo na šířku.";
const LANGUAGE = "Práce nemá jako hlavní jazyk češtinu.";
const TELLING: Record<string, string> = {
  geometry: MARGINS, vmargin: MARGINS, anysize: MARGINS, a4wide: MARGINS, fullpage: MARGINS, typearea: MARGINS, layout: MARGINS,
  parskip: PARAGRAPHS, indentfirst: PARAGRAPHS, titlesec: TITLES, sectsty: TITLES, fncychap: TITLES, quotchap: TITLES, floatrow: CAPTIONS,
  footmisc: NOTES, microtype: "Balíček microtype láme řádky jinak.", subdepth: "Práce má vlastní vzhled rovnic.", nccmath: "Práce má vlastní vzhled rovnic.",
  scrextend: "Práce používá balíček KOMA-Script.",
};
const EQUATIONS = "Práce má vlastní vzhled rovnic.", LINKS = "Práce má vlastní barvy odkazů.", CHANGES = "Práce má vlastní vzhled sledovaných změn.";
/** Options of packages that change the page although the package alone does not. */
const COLORED_LINKS = /(?:^|[,{\s])(?:colorlinks(?!\s*=\s*false)|(?:all|link|cite|url|file|anchor|menu|run)colors?\s*=)/u;
const OPTIONS: Record<string, [RegExp, string]> = {
  setspace: [/^(?:onehalfspacing|doublespacing)$/u, SPACING], hyphenat: [/^(?:none|htt)$/u, BREAKS], ragged2e: [/^(?!originalcommands$|originalparameters$)/u, BREAKS],
  hyperref: [COLORED_LINKS, LINKS], amsmath: [/^(?:fleqn|leqno)$/u, EQUATIONS], mathtools: [/^(?:fleqn|leqno)$/u, EQUATIONS], changes: [/^(?:final$|(?:default|added|deleted|highlight|comment)?markup\b|authormarkup(?:\s*=(?!\s*(?:superscript|none)$)|position\s*=(?!\s*right$)|text\s*=(?!\s*id$)))/u, CHANGES],
};
const NAMED = String.raw`\s*\*?\s*\{?\s*\\`, END = "(?![A-Za-z@])";
const command = (names: string) => new RegExp(String.raw`\\(?:${names})${END}`, "u");
const redefined = (names: string) => new RegExp(String.raw`\\(?:renewcommand|renewrobustcmd|RenewDocumentCommand|DeclareRobustCommand|def|gdef|let|patchcmd|pretocmd|apptocmd|xpatchcmd|xpretocmd|xapptocmd)${NAMED}(?:${names})${END}`, "u");
/** \setlength{\x}{…}, \x=1pt, \x 1pt */
const length = (names: string) => new RegExp(String.raw`\\(?:setlength|addtolength)\s*\{?\s*\\(?:${names})${END}|(?<!dimexpr\s*|[\d.])\\(?:${names})\s*(?:=\s*-?\s*|)(?:\d|\.\d|\\z@)`, "u");
const RULES: [RegExp, string][] = [
  [command("geometry|newgeometry|areaset|setmarginsrb"), MARGINS],
  [length(String.raw`textwidth|textheight|oddsidemargin|evensidemargin|topmargin|headheight|headsep|footskip|hoffset|voffset|paperwidth|paperheight|topskip|marginparwidth`), MARGINS],
  [command("setmainfont|setromanfont|setsansfont|setmonofont|setmathfont|defaultfontfeatures"), FONT],
  [redefined("familydefault|rmdefault|sfdefault|ttdefault|bfdefault|normalsize|small|footnotesize"), FONT],
  [command("linespread|setstretch|onehalfspacing|doublespacing|openup"), SPACING],
  [redefined("baselinestretch"), SPACING], [length("baselineskip|lineskip"), SPACING],
  [length("parindent|parskip"), PARAGRAPHS],
  [command("titleformat|titlespacing|titlelabel|allsectionsfont|chapterfont|sectionfont|subsectionfont|subsubsectionfont|chapterstyle|@startsection|@makechapterhead|@makeschapterhead|addtokomafont|setkomafont"), TITLES],
  [redefined("chapter|section|subsection|subsubsection|@seccntformat"), TITLES],
  [redefined("thechapter|thesection|thesubsection|thesubsubsection|thefigure|thetable|theequation"), NUMBERS],
  [/\\(?:setcounter|addtocounter)\s*\{\s*(?:chapter|section|subsection|subsubsection|secnumdepth|figure|table|equation)\s*\}/u, NUMBERS],
  [command("numberwithin|counterwithin|counterwithout|@addtoreset"), NUMBERS],
  [command("fancyhead|fancyfoot|fancyhf|lhead|chead|rhead|lfoot|cfoot|rfoot|pagenumbering"), PAGES],
  [/\\pagestyle\s*\{(?!\s*plain\s*\})/u, PAGES], [redefined("thepage|ps@plain"), PAGES], [/\\setcounter\s*\{\s*page\s*\}/u, PAGES],
  [command("setlist|setitemize|setenumerate"), LISTS], [redefined("labelitemi{1,3}|labelitemiv|labelenumi{1,3}|labelenumiv|theenumi{1,3}"), LISTS],
  [length(String.raw`itemsep|parsep|topsep|partopsep|leftmargin|leftmargini{1,3}|labelsep|labelwidth`), LISTS],
  [command("captionsetup|DeclareCaptionFormat|DeclareCaptionLabelFormat|DeclareCaptionLabelSeparator"), CAPTIONS],
  [redefined("figurename|tablename|@makecaption"), CAPTIONS], [length("abovecaptionskip|belowcaptionskip|floatsep|textfloatsep|intextsep"), CAPTIONS],
  [length("abovedisplayskip|belowdisplayskip|abovedisplayshortskip|belowdisplayshortskip"), "Práce má vlastní vzhled rovnic."],
  [length(String.raw`footnotesep|skip\s*\\footins`), NOTES], [redefined("thefootnote|footnoterule|@makefntext"), NOTES],
  [redefined("arraystretch"), "Práce má vlastní vzhled tabulek."], [length("tabcolsep|arrayrulewidth|extrarowheight"), "Práce má vlastní vzhled tabulek."],
  [command("twocolumn"), COLUMNS], [command("flushbottom"), "Strany práce se natahují na plnou výšku."],
  [command("lefthyphenmin|righthyphenmin|exhyphenpenalty|hyphenpenalty|tolerance|pretolerance|emergencystretch|frenchspacing|nonfrenchspacing"), BREAKS],
  // Switches that hooks bring into the text; those written right into it are among SWITCHES.
  [/\\(?:AtBeginDocument|AtBeginEnvironment|AddToHook)\s*(?:\{[^{}]*\}\s*)*\{[^{}]*\\(?:tiny|scriptsize|footnotesize|small|large|Large|LARGE|huge|Huge|sffamily|ttfamily|bfseries|itshape|sloppy|raggedright)(?![A-Za-z@])/u, FONT],
  [redefined("emph|textbf|textit|textsc|texttt|textsf"), FONT], [/\\setkeys\s*\{Gin\}/u, "Práce má vlastní velikost obrázků."],
  [command("DeclareMathSizes"), EQUATIONS], [/\\hypersetup\s*\{(?:[^{}]|\{[^{}]*\})*?(?<=[,{\s])(?:colorlinks(?!\s*=\s*false)|(?:all|link|cite|url|file|anchor|menu|run)colors?\s*=)/u, LINKS],
  [command("set(?:added|deleted|highlight|comment|author)markup|setauthormarkup(?:position|text)"), CHANGES],
  [command("linenumbers"), "Práce má číslované řádky."], [command("pagecolor"), "Práce má barevné stránky."],
  [/\\(?:selectlanguage|setdefaultlanguage|setmainlanguage)\s*(?:\[[^\]]*\]\s*)?\{(?!\s*czech\s*\})/u, LANGUAGE],
];
/** Switches that count only outside braces: inside them they belong to one table cell or one word. */
const SWITCHES: [RegExp, string][] = [
  [command("sloppy|raggedright|RaggedRight|raggedleft|nohyphens"), BREAKS], [command("sffamily|ttfamily|selectfont|bfseries|itshape|tiny|scriptsize|footnotesize|small|large|Large|LARGE|huge|Huge"), FONT],
];

const uncomment = (text: string) => text.split("\n").map(l => { const at = commentAt(l); return at < 0 ? l : l.slice(0, at); }).join("\n");
/** Without what an environment (list, table, centred text…) sets for itself only. */
function outside(s: string): string {
  const open: { name: string; at: number }[] = [], cut: [number, number][] = [];
  for (const m of s.matchAll(/\\(begin|end)\s*\{([^{}]*)\}/gu)) {
    if (m[2] === "document") continue;
    if (m[1] === "begin") { open.push({ name: m[2], at: m.index }); continue; }
    const i = open.map(o => o.name).lastIndexOf(m[2]);
    if (i < 0) continue;
    const [first] = open.splice(i);
    while (cut.length && cut[cut.length - 1][0] > first.at) cut.pop();
    cut.push([first.at, m.index + m[0].length]);
  }
  let out = "", done = 0;
  for (const [from, to] of cut) { out += s.slice(done, from) + " "; done = to; }
  return out + s.slice(done);
}
function outerBraces(s: string): string {
  let out = "", depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\") { if (!depth) out += s.slice(i, i + 2); i++; continue; }
    if (s[i] === "{") depth++;
    else if (s[i] === "}") { depth = Math.max(0, depth - 1); if (!depth) out += " "; }
    else if (!depth) out += s[i];
  }
  return out;
}
type Load = { name: string; options: string[] };
const words = (s: string) => s.split(",").map(p => p.trim()).filter(Boolean);
/** `\usepackage[options]{names}` and `\documentclass…` of a text without comments. */
function loads(s: string, what: string): Load[] {
  const out: Load[] = [];
  for (const m of s.matchAll(new RegExp(String.raw`\\(?:${what})\s*`, "gu"))) {
    let at = m.index + m[0].length, options: string[] = [];
    if (s[at] === "[") {
      const end = balanced(s, at, s.length);
      if (end < 0) continue;
      options = words(s.slice(at + 1, end - 1));
      at = end + /^\s*/u.exec(s.slice(end))![0].length;
    }
    const end = s[at] === "{" ? balanced(s, at, s.length) : -1;
    if (end > 0) for (const name of words(s.slice(at + 1, end - 1))) out.push({ name, options });
  }
  return out;
}

const STYLE = /\\ProvidesPackage\s*\{tul-semestralni\}/u;
/** The style of the semester template sets margins and the footer itself, so the only question is whether it is the original.
 *  The wizard writes „Autoři práce" into it, and the analysis leaves \catcode out. */
const STYLE_PRINT = 0xa16d43b5;
export function stylePrint(text: string): number {
  let h = 0x811c9dc5;
  for (const c of uncomment(text.replace(/\r\n?/gu, "\n")).replace("Autoři práce", "Autor práce").replaceAll("\\catcode", "").replace(/\s+/gu, "")) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  return h;
}

// tul.sty processes its options in the order it declares them, so the last one of this list wins, not the last one written.
const THESIS_PARTS: [string, string][] = [["FS", "FS"], ["FT", "FT"], ["FP", "FP"], ["EF", "EF"], ["FE", "EF"], ["FUA", "FUA"], ["FA", "FUA"], ["FM", "FM"], ["FZS", "FZS"], ["CXI", "CXI"]];
const THESIS_OPTIONS = new Set("report EN BP DP Dis Hab Teze Autoref Proj SP UZS bwtitles bw sfheadings nopdf a4paper 12pt oneside onecolumn openany final".split(" "));
const ARTICLE_OPTIONS = new Set("a4paper 12pt oneside onecolumn final titlepage notitlepage czech".split(" "));
const wrongOption = (o: string) => /^\d+pt$/u.test(o) ? "Práce má jinou velikost písma než 12 bodů." : o === "twoside" || o === "openright" ? "Práce je pro oboustranný tisk."
  : o === "twocolumn" || o === "landscape" ? COLUMNS : /paper$/u.test(o) ? "Práce nemá velikost papíru A4." : o === "fonts" || o === "localfonts" ? FONT
  : `Volba „${o}“ v nastavení práce mění vzhled stránky.`;

/** The look of the PDF, or a sentence why it cannot be promised. `main` is the main file of the paper, `setup` the other
 *  files it reads (as the analysis of Word mode returns them; the main file may be among them). */
export function lookOf(main: string, setup: string[]): { look: Look } | { reason: string } {
  const clean = (text: string) => uncomment(mask(text.replace(/\r\n?/gu, "\n"), new Set())), first = clean(main);
  const style = setup.find(t => STYLE.test(uncomment(t)));
  const texts = [first, ...setup.filter(t => t !== main && t !== style).map(clean)].map(outside);
  const classes = loads(first, "documentclass|LoadClass");
  if (classes.length !== 1) return { reason: "Práce nemá jeden hlavní soubor s nastavením stránky." };
  const { name, options } = classes[0], classOptions = options, thesis = name === "tulthesis";
  if (!thesis && name !== "article") return { reason: `Šablonu „${name}“ stránka zatím neumí ukázat jako PDF.` };

  const known = thesis ? THESIS_OPTIONS : ARTICLE_OPTIONS;
  const wrong = options.find(o => !known.has(o) && !(thesis && THESIS_PARTS.some(([p]) => p === o)));
  if (wrong) return { reason: wrongOption(wrong) };
  if (!thesis && !options.includes("12pt")) return { reason: "Práce má jinou velikost písma než 12 bodů." };
  if (!thesis && !options.includes("a4paper")) return { reason: "Práce nemá velikost papíru A4." };

  const packages = texts.flatMap(t => loads(t, "usepackage|RequirePackage|RequirePackageWithOptions")), has = (p: string) => packages.some(l => l.name === p);
  // \PassOptionsToPackage gives a package options without loading it.
  for (const t of texts) for (const m of t.matchAll(/\\PassOptionsToPackage\s*\{([^{}]*)\}\s*\{([^{}]*)\}/gu)) packages.push({ name: m[2].trim(), options: words(m[1]) });
  const semester = !thesis && has("tul-semestralni");
  const own = new Set(setup.flatMap(t => [...uncomment(t).matchAll(/\\ProvidesPackage\s*\{([^{}]*)\}/gu)].map(m => m[1].trim())));
  for (const { name, options } of packages) {
    if (name === "tul-semestralni" ? semester : name === "inputenc" || own.has(name)) continue;
    if (name === "fontenc" || name === "lmodern") { if (!thesis && (name === "lmodern" || options[options.length - 1] === "T1")) continue; return { reason: FONT }; }
    if (name === "babel" && !thesis) {
      const main = options.find(o => /^main\s*=/u.test(o))?.replace(/^main\s*=\s*/u, "") ?? options.filter(o => !o.includes("=")).pop() ?? (classOptions.includes("czech") ? "czech" : "");
      if (main !== "czech") return { reason: LANGUAGE };
      continue;
    }
    if (name === "polyglossia" && thesis) continue;
    if (name === "ulem" && options.includes("normalem")) continue;
    if ((name === "caption" || name === "subcaption" || name === "subfig") && options.length) return { reason: CAPTIONS };
    const [wrong, why] = OPTIONS[name] ?? [];
    if (wrong && options.some(o => wrong.test(o))) return { reason: why! };
    if (HARMLESS.has(name)) continue;
    return { reason: TELLING[name] ?? (FONT_PACKAGES.has(name) ? FONT : `Balíček „${name}“ může měnit vzhled stránky.`) };
  }
  if (thesis ? !texts.some(t => /\\set(?:default|main)language\s*(?:\[[^\]]*\]\s*)?\{\s*czech\s*\}/u.test(t)) : !has("babel") && !options.includes("czech")) return { reason: LANGUAGE };
  if (!thesis && !(has("fontenc") && has("lmodern"))) return { reason: FONT };
  if (!thesis && !has("babel")) return { reason: LANGUAGE };
  if (semester && style !== undefined && stylePrint(style) !== STYLE_PRINT) return { reason: "Soubor tul-semestralni.sty je upravený." };

  for (const [rule, reason] of RULES) if (texts.some(t => rule.test(t))) return { reason };
  const outer = texts.map(outerBraces);
  for (const [rule, reason] of SWITCHES) if (outer.some(t => rule.test(t))) return { reason };

  let look: Look;
  if (thesis) {
    const part = THESIS_PARTS.filter(([o]) => options.includes(o)).pop()?.[1] ?? "TUL";
    look = thesisLook(options.includes("bw") || options.includes("bwtitles") ? BLACK : PARTS[part].color, options.includes("nopdf") ? BLACK : PURPLE);
  } else if (semester) {
    const code = texts.flatMap(t => [...t.matchAll(/\\Fakulta\s*\{([^{}]*)\}/gu)].map(m => m[1].trim())).pop() ?? "TUL";
    if (!Object.keys(PARTS).includes(code)) return { reason: `Fakultu „${code}“ šablona nezná.` };
    look = semesterLook(code);
  } else look = articleLook();
  const exceptions = texts.flatMap(t => [...t.matchAll(/\\hyphenation\s*\{([^{}]*)\}/gu)].map(m => m[1].trim())).join(" ");
  if (exceptions) { if (/[^\p{L}\s-]/u.test(exceptions)) return { reason: BREAKS }; look = { ...look, exceptions }; }
  if (packages.some(l => l.name === "changes" && l.options.some(o => /^authormarkup\s*=\s*none$/u.test(o)))) look = { ...look, unsigned: true };
  if (semester || AMSMATH.some(has)) look = { ...look, gaps: withAmsmath(look.gaps) };
  // amsmath and amsfonts load the font of the big signs in the size of the text, but only that of Computer Modern.
  if (thesis && [...AMSMATH, "amsfonts", "amssymb"].some(has)) look = { ...look, bigSigns: look.body.size };
  if (["caption", "subcaption", "subfig"].some(has)) look = withCaption(look);
  return { look };
}

// ------------------------------------------------------------------------------------------------ numbers of headings
/** Numbers as LaTeX prints them, "" for a heading without one. `level` as in the editor, 1 = Nadpis 1; `appendix`: behind \appendix.
 *  `doubt`: headings from this level down may have been counted before this one in a part nobody can read: their numbers are "?" up to
 *  the next heading that counts them anew, or `known`, what the last compile gave this one. */
export function numberHeadings(list: { level: number; starred: boolean; appendix: boolean; doubt?: number; known?: string }[], look: Look): string[] {
  const counts = look.headings.map(() => 0), unsure = look.headings.map(() => false);
  let appendix = false;
  return list.map(h => {
    if (h.appendix && !appendix) { appendix = true; counts[0] = 0; counts[1] = 0; unsure.fill(false); }
    if (h.doubt) unsure.fill(true, h.doubt - 1);
    if (h.starred || !look.headings[h.level - 1]?.numbered) return "";
    counts[h.level - 1]++;
    counts.fill(0, h.level);
    unsure.fill(false, h.level);
    if (h.known && unsure.includes(true)) return h.known;
    return counts.slice(0, h.level).map((n, i) => unsure[i] ? "?" : appendix && !i ? n > 26 ? "" : n ? String.fromCharCode(64 + n) : "" : String(n)).join(".");
  });
}
