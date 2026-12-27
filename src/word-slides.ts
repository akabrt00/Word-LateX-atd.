// WORD-SLIDES-001: the slides of a presentation in Word mode. A slide is whole lines of the source, from its
// \begin{frame} line to its \end{frame} line. Adding, copying, deleting and moving each give one narrow change of the
// file (one undo step), and the change is refused unless the whole file read again has every other slide, and
// everything between the slides, exactly as it was. Nothing here touches the editor; the window applies the change.
import { mask, readPaper, readRules, type Paper, type PaperRun } from "./word-paper.ts";

export type Slide = {
  /** Whole lines: the start of the \begin{frame} line and the end of the \end{frame} line (before its line end). */
  from: number; to: number;
  /** Not recognised: shown protected as a whole, but still moved, copied and deleted. */
  raw: boolean;
  /** Indexes of its first and last run, and of its editable title (null when it has none). */
  first: number; last: number; title: number | null;
  /** It has text the page can edit between its title and its end (not so when all its text was deleted). */
  body: boolean;
};
/** The change of the file; `caret`: where the caret goes afterwards (the title of the slide), or -1. */
export type SlideEdit = { from: number; to: number; expected: string; insert: string; caret: number };

/** What "+ Nový snímek" writes: a title and one empty item to type into (an empty body would leave no place to write). */
export const NEW_SLIDE = "\\begin{frame}{Nový snímek}\n  \\begin{itemize}\n    \\item\n  \\end{itemize}\n\\end{frame}";
const TITLE_AT = "\\begin{frame}{".length;

const REFUSED = "Tuto změnu snímků nejde bezpečně zapsat. Udělejte ji v LaTeX režimu.";
const lineFrom = (s: string, at: number) => s.lastIndexOf("\n", at - 1) + 1;
const lineTo = (s: string, at: number) => { const i = s.indexOf("\n", at); return i < 0 ? s.length : i; };
const apply = (s: string, e: { from: number; to: number; insert: string }) => s.slice(0, e.from) + e.insert + s.slice(e.to);

/** Every slide of the page in order. A slide that is not on lines of its own is not one (it stays a protected block). */
export function slidesOf(source: string, runs: PaperRun[]): Slide[] {
  const out: Slide[] = [];
  let open: Omit<Slide, "to" | "last"> | null = null;
  runs.forEach((run, i) => {
    const { look, anchor } = run.block;
    if (look === "slide:raw") {
      const from = lineFrom(source, anchor.from), to = lineTo(source, anchor.to);
      if (!source.slice(from, anchor.from).trim() && /^[ \t]*(?:%[^\n]*)?$/u.test(source.slice(anchor.to, to))) out.push({ from, to, raw: true, first: i, last: i, title: null, body: true });
    } else if (look === "slide:start") open = { from: lineFrom(source, anchor.from), raw: false, first: i, title: null, body: false };
    else if (look === "slide:title" && open && open.title === null) open.title = i;
    else if (run.block.slide && run.model && open) open.body = true;
    else if (look === "slide:end" && open) { out.push({ ...open, to: lineTo(source, anchor.to), last: i }); open = null; }
  });
  return out;
}
/** The slide a run belongs to, or -1. */
export function slideOfRun(slides: Slide[], run: number): number {
  return slides.findIndex(x => run >= x.first && run <= x.last);
}
/** Whether the slide can step up (-1) or down (1): only over a neighbouring slide with nothing else in between. */
export function canMove(slides: Slide[], index: number, step: -1 | 1): boolean {
  const a = slides[Math.min(index, index + step)], b = slides[Math.max(index, index + step)];
  return !!a && !!b && b.first === a.last + 1;
}

type Before = { paper: Paper; slides: Slide[] };
function before(file: string, setup: string[], main: string | null): Before {
  const paper = readPaper(file, setup, main);
  if (paper.locked) throw Error(paper.locked);
  return { paper, slides: slidesOf(file, paper.runs) };
}
const key = (r: PaperRun) => [r.block.text, r.block.look ?? r.block.kind, r.model ? 1 : 0, r.block.slide ? 1 : 0].join("\u0000");
/**
 * The change, checked against the whole file read again. `plan`: the slides after the change in order, each the index
 * of a slide before it (its text, and how it is read, must stay the same) or the text of a new slide (it must be recognised).
 */
function checked(file: string, setup: string[], main: string | null, was: Before, from: number, to: number, insert: string, plan: (number | string)[], caret: number): SlideEdit {
  const edit = { from, to, expected: file.slice(from, to), insert, caret };
  const changed = apply(file, edit), now = readPaper(changed, setup, main);
  if (now.locked) throw Error(REFUSED);
  const slides = slidesOf(changed, now.runs);
  if (slides.length !== plan.length) throw Error(REFUSED);
  const runsOf = (runs: PaperRun[], x: Slide) => runs.slice(x.first, x.last + 1).map(key).join("\u0001");
  plan.forEach((p, i) => {
    const x = slides[i];
    if (typeof p === "string") { if (x.raw || changed.slice(x.from, x.to) !== p) throw Error(REFUSED); return; }
    const old = was.slides[p];
    if (x.raw !== old.raw || changed.slice(x.from, x.to) !== file.slice(old.from, old.to) || runsOf(now.runs, x) !== runsOf(was.paper.runs, old)) throw Error(REFUSED);
  });
  // Everything outside the slides is read as before, in the same order.
  const outside = (runs: PaperRun[], list: Slide[]) => runs.filter((_, i) => slideOfRun(list, i) < 0).map(key).join("\u0001");
  if (outside(was.paper.runs, was.slides) !== outside(now.runs, slides)) throw Error(REFUSED);
  return edit;
}
const order = (n: number) => Array.from({ length: n }, (_, i) => i);
/** Where the title text of a slide starts, counted from the start of its first line; null without an editable title. */
const titleOffset = (was: Before, x: Slide) => x.title === null ? null : was.paper.runs[x.title].block.anchor.from - x.from;

/**
 * A new slide after the slide `after` (-1: before the first one). Without any slide it goes before the closing slide of
 * the template (\TULendframe), before the end of the document, or at the end of a file the presentation reads (\input).
 */
export function addSlide(file: string, setup: string[], after: number, main: string | null = null): SlideEdit {
  const was = before(file, setup, main), { slides } = was, plan: (number | string)[] = order(slides.length);
  if (after >= slides.length || after < -1) throw Error(REFUSED);
  if (after >= 0) {
    const at = slides[after].to;
    plan.splice(after + 1, 0, NEW_SLIDE);
    return checked(file, setup, main, was, at, at, "\n\n" + NEW_SLIDE, plan, at + 2 + TITLE_AT);
  }
  let at: number;
  if (slides.length) at = slides[0].from;
  else {
    const runs = was.paper.runs, closing = runs.find(r => /^\\TULendframe(?![A-Za-z@])/u.test(r.block.text)) ??
      runs.find(r => /^\\end\{document\}/u.test(r.block.text));
    if (!closing) {
      // A part of the presentation in a file of its own (\input): the new slide goes at its end, not before its last text.
      if (!runs.length) throw Error(REFUSED);
      const lead = file.endsWith("\n\n") ? "" : file.endsWith("\n") ? "\n" : "\n\n";
      plan.unshift(NEW_SLIDE);
      return checked(file, setup, main, was, file.length, file.length, lead + NEW_SLIDE + "\n", plan, file.length + lead.length + TITLE_AT);
    }
    at = lineFrom(file, closing.block.anchor.from);
  }
  plan.unshift(NEW_SLIDE);
  return checked(file, setup, main, was, at, at, NEW_SLIDE + "\n\n", plan, at + TITLE_AT);
}
/** What "+ Text" writes into a slide without any text: one empty item to type into, before its \end{frame} line. */
export const NEW_BODY = "  \\begin{itemize}\n    \\item\n  \\end{itemize}\n";
/**
 * A place to write in a slide without editable text (all of it deleted, or only protected parts): one empty item at
 * its end. The caret goes to the start of the new text.
 */
export function addBody(file: string, setup: string[], index: number, main: string | null = null): SlideEdit {
  const was = before(file, setup, main), x = was.slides[index];
  if (!x || x.raw || x.body) throw Error(REFUSED);
  const at = lineFrom(file, was.paper.runs[x.last].block.anchor.from), plan: (number | string)[] = order(was.slides.length);
  plan[index] = file.slice(x.from, at) + NEW_BODY + file.slice(at, x.to);
  return checked(file, setup, main, was, at, at, NEW_BODY, plan, at);
}
/** A copy of the slide right after it. A slide with a label is not copied: a reference would then have two targets. */
export function duplicateSlide(file: string, setup: string[], index: number, main: string | null = null): SlideEdit {
  const was = before(file, setup, main), x = was.slides[index];
  if (!x) throw Error(REFUSED);
  const text = file.slice(x.from, x.to);
  // Read without comments and code (\verb, verbatim); label= counts only among the options of \begin{frame}.
  const read = mask(text, readRules(file, setup, main).verbatim);
  const options = /^[ \t]*\\begin\{frame\}(?:\s*<[^<>\n]*>)?((?:\s*\[[^\]\n]*\])*)/u.exec(read)?.[1] ?? "";
  if (/\\label\s*\{/u.test(read) || /(?:^|[[,\s])label\s*=/u.test(options))
    throw Error("Na tento snímek může vést odkaz (má návěští), kopie by ho zdvojila. Zkopírujte ho v LaTeX režimu.");
  const plan = order(was.slides.length);
  plan.splice(index + 1, 0, index);
  const offset = titleOffset(was, x);
  return checked(file, setup, main, was, x.to, x.to, "\n\n" + text, plan, x.to + 2 + (offset ?? 0));
}
/** Removes the slide with its lines and the blank lines after it; comments around it stay. */
export function deleteSlide(file: string, setup: string[], index: number, main: string | null = null): SlideEdit {
  const was = before(file, setup, main), x = was.slides[index];
  if (!x) throw Error(REFUSED);
  let from = x.from, to = x.to;
  const gap = /^\n(?:[ \t]*\n)*/u.exec(file.slice(to));
  if (gap) to += gap[0].length; else if (from > 0) from--;
  const plan = order(was.slides.length);
  plan.splice(index, 1);
  return checked(file, setup, main, was, from, to, "", plan, -1);
}
/**
 * Swaps the slide with its neighbour above (-1) or below (1). Only the two slides move; comments and blank lines between
 * them stay where they are. A slide never steps over anything else, such as a heading or the title slide of the template.
 */
export function moveSlide(file: string, setup: string[], index: number, step: -1 | 1, main: string | null = null): SlideEdit {
  const was = before(file, setup, main), { slides } = was;
  if (!slides[index]) throw Error(REFUSED);
  const other = index + step;
  if (!slides[other]) throw Error(step < 0 ? "Výš už tento snímek posunout nejde." : "Níž už tento snímek posunout nejde.");
  const a = slides[Math.min(index, other)], b = slides[Math.max(index, other)];
  if (!canMove(slides, index, step)) {
    const between = was.paper.runs.slice(a.last + 1, b.first);
    throw Error(between.some(r => r.model && /^\\(?:sub)*section\*?[[{]/u.test(r.block.text))
      ? "Snímek nejde posunout přes nadpis oddílu. Udělejte to v LaTeX režimu."
      : "Mezi snímky je jiný obsah, přes který snímek posunout nejde. Udělejte to v LaTeX režimu.");
  }
  const A = file.slice(a.from, a.to), B = file.slice(b.from, b.to), middle = file.slice(a.to, b.from);
  const plan = order(slides.length);
  [plan[index], plan[other]] = [plan[other], plan[index]];
  const moved = slides[index], start = step < 0 ? a.from : a.from + B.length + middle.length;
  return checked(file, setup, main, was, a.from, b.to, B + middle + A, plan, start + (titleOffset(was, moved) ?? 0));
}
