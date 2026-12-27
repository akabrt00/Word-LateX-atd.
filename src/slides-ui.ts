// WORD-SLIDES-001 step 2: what the page of a presentation shows around the slides. Pure: the window (hybrid-modes.ts)
// draws a slide as consecutive cards with these roles (no wrapper element), and puts the slide buttons on its first card.
import { canMove, type Slide } from "./word-slides.ts";
import type { PaperRun } from "./word-paper.ts";

/** The part of a slide a card shows. `part`: a hidden piece of its first lines (the "}{" between title and subtitle). */
export type SlideRole = "start" | "raw" | "title" | "subtitle" | "body" | "part" | "end";
export type SlideCard = { slide: number; role: SlideRole };

/** The short note above the slides: what Word mode edits here and where the look of a slide is seen. */
export const SLIDES_INTRO = "Prezentace se tu upravuje jako seznam snímků: nadpis a text každého snímku. Rozvržení, písmo a to, zda se text na snímek vejde, ukáže náhled PDF.";
export const SLIDES_NOTE = "Klikněte do nadpisu nebo textu snímku. Vzhled snímků ukazuje PDF.";
/** Why the Word import is not offered in a presentation: it writes a chapter of a thesis. */
export const DOCX_IN_SLIDES = "Do prezentace nejde vložit dokument Wordu: import vytváří kapitolu práce, kterou snímky neumějí. Text zkopírujte do snímků.";
export const NO_REFS_IN_SLIDES = "V prezentaci se odkazy na obrázky a tabulky nevkládají: snímky je nečíslují.";
export const NO_TRACKING_IN_SLIDES = "V prezentaci se změny nesledují. Vypněte sledování změn (karta Revize), jinak tady psát nejde.";
export const NO_SLIDE_EDIT_TRACKED = "Při sledování změn se snímky nepřidávají, nekopírují, nemažou ani nepřesouvají. Vypněte sledování (karta Revize).";

/** The role of each run of the page in its slide, by the index of the run; null for a run outside every slide. */
export function slideCards(runs: PaperRun[], slides: Slide[]): (SlideCard | null)[] {
  const out: (SlideCard | null)[] = runs.map(() => null);
  slides.forEach((x, slide) => {
    for (let i = x.first; i <= x.last && i < runs.length; i++) {
      const { look, slide: inside } = runs[i].block;
      const role: SlideRole = i === x.first ? (x.raw ? "raw" : "start") : look === "slide:title" ? "title" : look === "slide:subtitle" ? "subtitle" :
        look === "slide:end" ? "end" : inside ? "body" : "part";
      out[i] = { slide, role };
    }
  });
  return out;
}
/** CSS classes of a card with this role. Every card of a slide is `lab-slide`; the first and last close it at the top and bottom. */
export function slideClasses(card: SlideCard | null): string[] {
  if (!card) return [];
  const own: Record<SlideRole, string[]> = { start: ["lab-slide-start"], raw: ["lab-slide-start", "lab-slide-raw", "lab-slide-end"], title: ["lab-slide-title"],
    subtitle: ["lab-slide-subtitle"], body: ["lab-slide-body"], part: ["lab-slide-part"], end: ["lab-slide-end"] };
  return ["lab-slide", ...own[card.role]];
}
/** The editable title or subtitle of a slide: mounted as a heading (one line, no Enter, no list, no line break). */
export const isSlideHeading = (card: SlideCard | null) => card?.role === "title" || card?.role === "subtitle";

export type SlideTool = { id: "up" | "down" | "copy" | "delete" | "add" | "text"; text: string; label: string; title: string; disabled: boolean };
/** The buttons on the first card of a slide, in order, each with what it does and why it may not. A slide without
 *  editable text (all of it deleted) gets "+ Text" first: otherwise there would be no place left to write in it. */
export function slideTools(slides: Slide[], index: number): SlideTool[] {
  const step = (s: -1 | 1) => {
    const other = slides[index + s];
    if (!other) return { disabled: true, why: s < 0 ? "Toto je první snímek." : "Toto je poslední snímek." };
    if (!canMove(slides, index, s)) return { disabled: true, why: "Mezi snímky je nadpis oddílu nebo jiný obsah. Posunout snímek přes něj jde v LaTeX režimu." };
    return { disabled: false, why: "" };
  };
  const up = step(-1), down = step(1), slide = slides[index];
  return [
    ...slide && !slide.raw && !slide.body ? [{ id: "text" as const, text: "+ Text", label: "Přidat text do snímku",
      title: "Snímek nemá text, do kterého jde psát. Vloží do něj prázdnou odrážku.", disabled: false }] : [],
    { id: "up", text: "↑", label: "Posunout snímek výš", title: up.why || "Posunout snímek výš (prohodí ho s předchozím)", disabled: up.disabled },
    { id: "down", text: "↓", label: "Posunout snímek níž", title: down.why || "Posunout snímek níž (prohodí ho s následujícím)", disabled: down.disabled },
    { id: "copy", text: "Duplikovat", label: "Duplikovat snímek", title: "Vložit kopii snímku hned za něj", disabled: false },
    { id: "delete", text: "Smazat", label: "Smazat snímek", title: "Smazat snímek; vrátí ho Zpět (Ctrl+Z)", disabled: false },
    { id: "add", text: "+ Nový snímek", label: "Nový snímek za tento", title: "Vložit za tento snímek nový snímek s nadpisem a jednou odrážkou", disabled: false },
  ];
}
/** The name of a slide above its cards: by its number among the slides of the file, as the Navigation pane counts them. */
export const slideName = (index: number, raw: boolean) => `Snímek ${index + 1}` + (raw ? " · upravit jde v LaTeX režimu" : "");
/** What the page says after a slide change (it stays through the redraw the change causes). */
export const SLIDE_DONE: Record<SlideTool["id"], string> = {
  up: "Snímek posunut výš. Zpět vrátí Ctrl+Z.", down: "Snímek posunut níž. Zpět vrátí Ctrl+Z.", copy: "Snímek zkopírován. Zpět vrátí Ctrl+Z.",
  delete: "Snímek smazán. Zpět vrátí Ctrl+Z.", add: "Nový snímek přidán. Napište jeho nadpis.",
  text: "Do snímku přibyla prázdná odrážka, pište do ní. Zpět vrátí Ctrl+Z.",
};

/** Where the caret goes after a slide change: the run of the page that starts at `pos` (a title), else the first editable one after it,
 *  else the last one before it (the last slide was deleted), so that Ctrl+Z has a text to work from. */
export function slideFocus(runs: { from: number; editable: boolean }[], pos: number): { index: number; exact: boolean } | null {
  const exact = runs.findIndex(r => r.editable && r.from === pos);
  if (exact >= 0) return { index: exact, exact: true };
  const next = runs.findIndex(r => r.editable && r.from >= pos);
  const near = next >= 0 ? next : runs.map(r => r.editable).lastIndexOf(true);
  return near >= 0 ? { index: near, exact: false } : null;
}

/** Whether the text is a presentation: its own (not commented) \documentclass is tulpresentation or beamer. */
export function isPresentationSource(tex: string): boolean {
  const head = tex.replace(/^\ufeff/u, "").replace(/(?<!\\)((?:\\\\)*)%[^\n]*/gu, "$1").split("\\begin{document}")[0];
  return /\\documentclass\s*(?:\[[^\]]*\])?\s*\{\s*(?:tulpresentation|beamer)\s*\}/u.test(head);
}
/** Whether a project is a presentation: made from the presentation template, or with a presentation as its main file. */
export const isPresentationProject = (template: string | null, main: string | null) => template === "tul-presentation" || (!!main && isPresentationSource(main));
