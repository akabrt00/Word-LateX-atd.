// WORD-UNLOCK-001: how a figure, table or formula of the author looks on the page, and its few places that can change.
// Every change is one replacement of one place (word-foreign.ts), checked against the whole file by the host.
import { drawMath } from "./word-math";
import { invoke } from "@tauri-apps/api/core";
import { open as openFile } from "@tauri-apps/plugin-dialog";
import { decodeForeign, encodeText, foreignColumnAdd, foreignCellMathOk, foreignColumnDelete, foreignMathOk, foreignRowAdd, foreignRowDelete, mathRows, replacePlace, shownMath, type Foreign, type TableEdit, type ForeignEquation, type ForeignFigure, type ForeignTable, type Place } from "./word-foreign";
import { movePieces, readField, type Rules } from "./word-paper";
import { cellPieces, plainText, wordSchema, type CellPiece } from "./word-syntax";
import { mountWordBlock, type WordBlock } from "./word-edit";
import { equationDialog, trackFields } from "./word-insert";
import { pictureCandidates } from "./thesis-check";
import { holdsTyped, pendingSoon } from "./word-pending";
import { TextSelection, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import type { NumberState } from "./word-numbers";

export type ForeignHost = {
  /** The block's source now: it changes with every edit, so places are always found in it anew. */
  current(): string;
  /** Replaces the whole block with `next` after checking the whole file; says whether it is in the source.
   *  "quiet": the page shows the change already (text still being typed), so it is not drawn again. */
  replace(next: string, quiet?: boolean): boolean;
  rules(): Rules;
  root(): string | null;
  /** The folder of the main file in the project ("" at the top), where TeX looks for pictures; null when unknown. */
  mainDir(): string | null;
  /** The folders of \graphicspath, relative to the main file. */
  graphicsPaths(): string[];
  note(message: string): void;
  /** The caret moved in a caption: the buttons of the ribbon follow it. */
  caret?(): void;
  /** A part of another file: shown, never edited. */
  readOnly?: boolean;
};
const REFUSED = "Tuto úpravu tady nejde bezpečně zapsat. Udělejte ji v LaTeX režimu.";
const LOCKED = "Obsahuje LaTeX, který tady nejde upravit. Upravte ho v LaTeX režimu.";
const savesOrCompiles = (e: KeyboardEvent) => (e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "s" || e.key === "Enter");
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export function renderForeign(card: HTMLElement, object: Foreign, host: ForeignHost) {
  card.dataset.object = object.type;
  card.dataset.foreign = "true";
  // One place of the block as it is now; the edit is refused when the block is no longer the same object.
  const change: Change = (pick, insert, quiet = false) => {
    const source = host.current(), now = decodeForeign(source, host.rules()), place = now && pick(now);
    const next = place ? replacePlace(source, place, insert, host.rules()) : null;
    if (next === null) { host.note(REFUSED); return false; }
    return next === source || host.replace(next, quiet);
  };
  if (object.type === "equation") return renderEquation(card, object, host, change);
  if (object.type === "figure") return renderFigure(card, object, host, change);
  return renderTable(card, object, host, change);
}
type Change = (pick: (o: Foreign) => Place | null | undefined, insert: string, quiet?: boolean) => boolean;

function renderEquation(card: HTMLElement, object: ForeignEquation, host: ForeignHost, change: Change) {
  // One formula with one number shows it like the formulas of the app; align, gather and multline get their own (below).
  const one = object.env === "equation" && object.numbered;
  const box = el("button", { type: "button", className: "lab-eq" + (one ? " numbered" : ""), title: host.readOnly ? "Rovnice" : "Rovnice autora · kliknutím upravíte vzorec" });
  if (ROWS.has(object.env)) {
    // WORD-UNLOCK-002: every numbered row gets the number of the last compile by its label, otherwise "?".
    box.classList.add("lab-eq-rows");
    box.dataset.env = object.env; box.dataset.tex = object.tex;
    drawRows(box, () => null);
  } else {
    box.dataset.env = object.env;
    box.innerHTML = drawMath(shownMath(object), true);
  }
  if (one) { box.dataset.num = "?"; box.dataset.number = "new"; }
  if (!host.readOnly) box.onclick = () => equationDialog({ tex: object.tex, kind: "display" }, ["display"], tex => {
    if (!change(o => o.type === "equation" ? o.math : null, tex)) return;
    object = { ...object, tex };
    // The rows are drawn from the new formula at once, not only after the page is drawn again.
    if (box.dataset.tex !== undefined) { box.dataset.tex = tex; drawRows(box, () => null); }
  }, undefined, { ok: tex => foreignMathOk(tex, object.multi), shown: tex => shownMath({ ...object, tex }) });
  card.append(box);
}

/** Numbered formulas of rows: align and gather number every row, multline the whole formula once. */
const ROWS = new Set(["align", "gather", "multline"]);
/** The formula of rows with the numbers the template gave (`numberOf` a label) or "?"; rows with \nonumber have none. */
function drawRows(box: HTMLElement, numberOf: (label: string) => string | null, state: NumberState = "none") {
  const env = box.dataset.env!, rows = mathRows(box.dataset.tex!);
  // Numbers of a compile of an older text look like the other old numbers of the page (dotted).
  box.dataset.rowsState = state;
  numbersOf = numberOf;
  // WORD-WYSIWYG-001: with the look of the PDF rows without a label are counted (page-look.ts leaves the numbers here).
  const live = box.dataset.live?.split("|") ?? [];
  let row = 0;
  const tag = (label: string | null) => { const own = live[row++]; return `\\tag{${(label && numberOf(label)) || own || "?"}}`; };
  const tex = env === "multline"
    ? `\\begin{gathered}${rows.map(r => r.tex).join(" \\\\ ")}\\end{gathered}${rows.every(r => r.numbered) ? tag(rows.find(r => r.label)?.label ?? null) : ""}`
    : `\\begin{${env}}${rows.map(r => r.tex + (r.numbered ? tag(r.label) : "\\notag")).join(" \\\\ ")}\\end{${env}}`;
  if (box.dataset.drawn === tex) return;
  box.dataset.drawn = tex;
  box.innerHTML = drawMath(tex, true);
}
let numbersOf: (label: string) => string | null = () => null;
/** The numbered rows of such a formula with the numbers of their labels, and the formula drawn again with `data-live`. */
export function numberedRows(box: HTMLElement): (string | null)[] {
  const rows = mathRows(box.dataset.tex!), number = (label: string | null) => label && numbersOf(label);
  if (box.dataset.env === "multline") return rows.every(r => r.numbered) ? [number(rows.find(r => r.label)?.label ?? null)] : [];
  return rows.filter(r => r.numbered).map(r => number(r.label));
}
export const redrawRows = (box: HTMLElement) => drawRows(box, numbersOf, box.dataset.rowsState as NumberState);
/** After a compile: the numbers of the rows of every formula of the author on the page. */
export function paintRows(root: HTMLElement, numberOf: (label: string) => string | null, state: NumberState) {
  for (const box of root.querySelectorAll<HTMLElement>(".lab-eq-rows")) drawRows(box, numberOf, state);
  // WORD-UNLOCK-003: figures in minipage with captions of their own, numbered by their labels.
  for (const at of root.querySelectorAll<HTMLElement>(".lab-part-num[data-label]")) {
    const number = numberOf(at.dataset.label!);
    at.dataset.num = number ?? "?";
    at.dataset.number = number === null ? "new" : state === "current" ? "now" : "old";
  }
}

const undoes = (e: KeyboardEvent) => (e.ctrlKey || e.metaKey) && !e.altKey && ["z", "y"].includes(e.key.toLowerCase());
/** The whole text of a caption at once; not a change to track. */
function putText(editor: EditorView, doc: PMNode) {
  if (!doc.eq(editor.state.doc)) editor.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, doc.content).setMeta("labTracked", true));
}
/** `written`: the caption as the source has it now; typed text goes back only into the same caption with the same text. */
type Caption = { editor: EditorView; typed: () => boolean; written: () => string | null;
  /** A comment or a change of the caption resolved: written into the source at once, or the caption stays as it was and the reason comes back ("": it was said already). */
  settle(tr: Transaction): string | null };
const captions = new WeakMap<Element, Caption>();
/** The editor of the caption this part of the page belongs to, while it is on the page. */
export const captionAt = (at: Element | null): Caption | null => { const holder = at?.isConnected ? at.closest(".lab-cap-rich") : null; return holder && captions.get(holder) || null; };
/** Editors of the captions in `page`, before the page is drawn again: a ProseMirror that is only thrown away keeps listening in the document, and its whole card with it. */
export const closeCaptions = (page: Element) => { for (const holder of page.querySelectorAll(".lab-cap-rich")) captions.get(holder)?.editor.destroy(); };
const captionsOf = (card: Element) => [...card.querySelectorAll(".lab-cap-rich")].map(holder => captions.get(holder));
/** The caret in a caption and its text when it is not in the source yet: both come back when the page is drawn again. */
export type CaptionCaret = { index: number; anchor: number; head: number; doc: PMNode | null; written: string | null };
export function rememberCaption(card: Element): CaptionCaret | null {
  const all = captionsOf(card), index = all.findIndex(c => c?.editor.hasFocus());
  if (index < 0) return null;
  const { editor, typed, written } = all[index]!, { doc, selection: { anchor, head } } = editor.state;
  return { index, anchor, head, doc: typed() ? doc : null, written: written() };
}
export function restoreCaption(card: Element, kept: CaptionCaret) {
  const now = captionsOf(card)[kept.index], editor = now?.editor;
  if (!editor) return;
  editor.focus();
  if (kept.doc && now.written() === kept.written) putText(editor, kept.doc);
  const { doc, tr } = editor.state, at = (pos: number) => doc.resolve(Math.min(pos, doc.content.size));
  editor.dispatch(tr.setSelection(TextSelection.between(at(kept.anchor), at(kept.head))));
}

/** The caption: edited like a paragraph (maths, citations and other LaTeX stay as protected pieces). */
// WORD-UNLOCK-003: a part of a figure has a caption of its own: "(a)" for a subfigure, "Obrázek N" (by its label) for a minipage.
type CaptionOf = { pick: (o: Foreign) => Place | null | undefined; letter?: string; label?: string | null };
function caption(kind: "figure" | "table", host: ForeignHost, change: Change, part?: CaptionOf) {
  const pick = part?.pick ?? ((o: Foreign) => o.type === kind ? (o as ForeignFigure | ForeignTable).caption : null);
  const cap = el("div", { className: part?.letter ? "lab-cap lab-cap-part" : `lab-cap lab-cap-${kind}` });
  // The number of the whole figure is painted on .lab-cap-num; a part's own number is not that one.
  const number = el("span", { className: part ? "lab-part-num" : "lab-cap-num" });
  number.dataset.num = part?.letter ?? "?"; number.dataset.number = part?.letter ? "" : "new";
  if (part && !part.letter && part.label) number.dataset.label = part.label;
  const fieldNow = () => {
    const source = host.current(), object = decodeForeign(source, host.rules()), place = object && pick(object);
    return place ? { place, field: readField(source, place.from, place.to, host.rules()), text: source.slice(place.from, place.to) } : null;
  };
  const start = fieldNow();
  if (!start) return null;
  if (!start.field || host.readOnly) {
    cap.append(number, el("span", { className: "lab-cap-locked", textContent: plainText(start.text), title: host.readOnly ? "" : LOCKED }));
    return cap;
  }
  // Not a .lab-cap-text: those are plain fields that a redraw fills in again (word-insert.ts), this one is an editor.
  const holder = el("div", { className: "lab-cap-rich" });
  let pending: string | null = null;
  /** Says whether everything typed is in the source; a refused text stays on the page and is tried again. */
  const commit = (quiet = false): boolean => {
    if (pending === null) return true;
    const n = pending, now = fieldNow();
    // A caption that is no longer an editable place (the object changed meanwhile) has nothing to write into.
    if (!now?.field || n === now.field.n) { pending = null; return true; }
    if (!n.trim()) { if (!quiet) host.note("Popisek nesmí být prázdný."); return false; }
    // Only the pieces of changed characters are new, so the rest of the caption stays as the author wrote it.
    const insert = movePieces(now.field, n).join(""), back = readField(insert, 0, insert.length, host.rules());
    if (!back || back.n !== n) { host.note(REFUSED); return false; }
    if (!change(pick, insert, quiet)) return false;
    pending = null;
    return true;
  };
  const doc = wordSchema.node("doc", null, [wordSchema.node("paragraph", null, start.field.nodes)]);
  let block: WordBlock | null = null;
  block = mountWordBlock(holder, doc, kind === "figure" ? "Popisek obrázku" : "Popisek tabulky", false, next => {
    pending = next;
    // A change made from a dialog (a formula in the caption) comes while the caret is elsewhere.
    if (!block?.editor.hasFocus()) queueMicrotask(() => commit());
    else pendingSoon();
  }, () => host.caret?.(), message => host.note(message));
  const { editor } = block;
  captions.set(holder, { editor, typed: () => pending !== null, written: () => fieldNow()?.field?.n ?? null, settle: tr => {
    // What was typed before is a step of its own.
    if (!commit(true)) return "";
    const before = editor.state.doc;
    editor.dispatch(tr);
    const empty = pending !== null && !pending.trim();
    if (!empty && commit(true)) return null;
    putText(editor, before);
    return empty ? "Popisek by zůstal prázdný. Napište do něj nejdříve jiný text." : "";
  } });
  holdsTyped(holder, pause => { block?.settle(pause); commit(true); });
  holder.addEventListener("focusout", () => commit());
  holder.addEventListener("keydown", e => {
    if (savesOrCompiles(e)) commit(true);
    else if (undoes(e)) {
      // The typed caption is a step of its own: undo takes back that one, never an older change elsewhere on the page.
      const empty = pending !== null && !pending.trim(), now = empty ? fieldNow() : null;
      if (!empty && commit(true)) return;
      e.preventDefault(); e.stopPropagation();
      // An emptied caption never reached the source, so its undo is the caption as it was.
      if (now?.field) putText(editor, wordSchema.node("doc", null, [wordSchema.node("paragraph", null, now.field.nodes)]));
    }
    else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); block?.editor.dom.blur(); }
  }, true);
  cap.append(number, holder);
  return cap;
}

/** The host takes this many paths at once (PICTURE_CANDIDATES); the thesis template has ten folders, five extensions each. */
const PATHS_AT_ONCE = 24;
export async function findPicture(root: string, candidates: string[]) {
  for (let at = 0; ; at += PATHS_AT_ONCE) {
    try { return await invoke<{ rel: string; data: number[] }>("lab_project_image", { root, candidates: candidates.slice(at, at + PATHS_AT_ONCE) }); }
    catch (e) { if (at + PATHS_AT_ONCE >= candidates.length) throw e; }
  }
}

function renderFigure(card: HTMLElement, object: ForeignFigure, host: ForeignHost, change: Change) {
  if (object.parts.length) return renderParts(card, object, host, change);
  card.append(...preview(object.path, host));
  const cap = caption("figure", host, change);
  if (cap) card.append(cap);
  const swap = object.pathOk && swapButton(host, change, o => o.type === "figure" ? o.file : null);
  if (swap) card.append(el("div", { className: "lab-obj-tools" }, swap));
}

/** WORD-UNLOCK-003: pictures side by side, each with its caption and its own "Vyměnit obrázek…", then the caption of all. */
function renderParts(card: HTMLElement, object: ForeignFigure, host: ForeignHost, change: Change) {
  const row = el("div", { className: "lab-fig-parts" }), swaps: HTMLButtonElement[] = [];
  object.parts.forEach((part, i) => {
    const box = el("div", { className: "lab-fig-part" });
    box.append(...preview(part.path, host));
    // LaTeX counts a subfigure only by its \caption (review WORD-UNLOCK-003): parts without one and minipages do not move the letter.
    const counted = object.parts.slice(0, i + 1).filter(p => p.env === "subfigure" && p.caption).length;
    const letter = part.env === "subfigure" && part.caption ? `(${String.fromCharCode(96 + counted)})` : undefined;
    const cap = part.caption && caption("figure", host, change, { pick: o => o.type === "figure" ? o.parts[i]?.caption : null, letter, label: part.label });
    if (cap) box.append(cap);
    const swap = part.pathOk && swapButton(host, change, o => o.type === "figure" ? o.parts[i]?.file : null, `Vyměnit ${letter ?? "obrázek " + (i + 1)}…`);
    if (swap) swaps.push(swap);
    row.append(box);
  });
  card.append(row);
  const cap = object.caption && caption("figure", host, change);
  if (cap) card.append(cap);
  // One panel of tools under the card, as for every object (its place is fixed by CSS).
  if (swaps.length) card.append(el("div", { className: "lab-obj-tools" }, ...swaps));
}

/** The swap of a picture: a new file is copied into obrazky/ of the project, only its path changes in LaTeX. */
function swapButton(host: ForeignHost, change: Change, pick: (o: Foreign) => Place | null | undefined, label = "Vyměnit obrázek…") {
  const root = host.root();
  // TeX finds a new picture from the main file, so only at the top of the project.
  if (host.readOnly || host.mainDir() !== "") return null;
  const swap = el("button", { type: "button", className: "btn", textContent: label });
  swap.addEventListener("mousedown", e => e.preventDefault());
  swap.onclick = async () => {
    const picked = await openFile({ multiple: false, filters: [{ name: "Obrázky", extensions: ["png", "jpg", "jpeg"] }] }).catch(() => null);
    if (!root || typeof picked !== "string") return;
    try {
      const rel = await invoke<string>("lab_import_image", { root, source: picked });
      if (change(pick, rel)) host.note(`Obrázek vyměněn za ${rel}. Původní soubor zůstal v projektu.`);
    } catch (e) { host.note("Soubor nelze použít: " + String(e)); }
  };
  return swap;
}

/** The picture from the project folder, or a line saying why there is none. */
export function preview(path: string, host: Pick<ForeignHost, "root" | "mainDir" | "graphicsPaths">): HTMLElement[] {
  const img = el("img", { className: "lab-fig-img", alt: "" });
  img.hidden = true;
  const missing = el("div", { className: "lab-fig-missing", textContent: `Obrázek ${path} se nepodařilo najít.`, hidden: true });
  const root = host.root(), dir = host.mainDir();
  if (root !== null && dir !== null) {
    void findPicture(root, pictureCandidates(path, dir, host.graphicsPaths())).then(found => {
      if (!found.data.length) { missing.textContent = `Obrázek ${found.rel}: náhled ukáže PDF.`; missing.hidden = false; return; }
      const type = /\.png$/iu.test(found.rel) ? "image/png" : "image/jpeg";
      img.src = URL.createObjectURL(new Blob([Uint8Array.from(found.data)], { type }));
      // The page is drawn again after edits: the picture's memory goes once it is shown.
      img.onload = () => URL.revokeObjectURL(img.src);
      img.hidden = false;
    }).catch(() => { missing.hidden = false; });
  } else missing.hidden = false;
  return [img, missing];
}

/** WORD-UNLOCK-002: the cell where the caret goes when the page is drawn again after a change of rows or columns. */
let nextFocus: { source: string; row: number; column: number } | null = null;
const STRUCTURE = "Tady to nejde bezpečně: přes tento sloupec vede sloučená buňka, čára s čísly sloupců nebo neobvyklý typ sloupce. Upravte to v LaTeX režimu.";
/** Where LaTeX prints the notes of cells: under the page for a longtable, and for a tabularx that does not float; a minipage has them itself; of a tabular and of the head and foot of a longtable it prints only the number. */
type CellNotes = "page" | "own" | "lost";
function cellNotes(object: ForeignTable, source: string): CellNotes {
  const around = [...source.slice(0, object.spec.from).matchAll(/\\begin\s*\{([^{}]*)\}/gu)].map(m => m[1]), grid = around[around.length - 1];
  return around.includes("minipage") ? "own" : grid === "longtable" || grid === "tabularx" && !around.some(e => /^(?:table|figure)\*?$/u.test(e)) ? "page" : "lost";
}
/** A note in a cell: its number, the text is under the page and in the tooltip. */
function noteInCell(p: CellPiece, notes: CellNotes): HTMLElement {
  const text = p.kind === "note" ? plainText(p.text) : "", mark = el("sup", { className: "lab-fn" });
  if (p.kind === "mark" || notes !== "page") mark.classList.add("lab-fn-lost");
  if (p.kind === "note") mark.dataset.source = `\\footnote{${p.text}}`; else mark.dataset.text = "Text této poznámky je v LaTeXu mimo tabulku.";
  if (notes === "own" || p.no !== undefined) mark.dataset.no = notes === "own" ? "?" : p.no!;
  mark.title = p.kind === "mark" ? "Číslo poznámky pod čarou. Její text je v LaTeXu mimo tabulku." : `Poznámka pod čarou: ${text}` + (notes === "lost" ? " – Pozor: v PDF bude jen její číslo, text poznámky z této tabulky LaTeX nevytiskne." : "");
  return mark;
}
/** A grey cell as the PDF shows it: its formulas $…$ drawn, the rest as plain text. */
const shownWithMath = (td: HTMLElement, raw: string, notes: CellNotes) => td.replaceChildren(...cellPieces(raw).map(p => {
  if (p.kind === "text") return document.createTextNode(p.text);
  if (p.kind === "note" || p.kind === "mark") return noteInCell(p, notes);
  const piece = el(p.kind === "math" ? "span" : p.kind === "sup" || p.kind === "sub" ? p.kind : "span", p.kind === "math" ? {} : { className: "lab-cell-" + p.kind });
  if (p.kind === "math") piece.innerHTML = drawMath(p.text); else piece.textContent = p.text;
  return piece;
}));
/** The text of a cell that is typed into: over its `--` the dash of the PDF is drawn, the two hyphens stay in the text. */
function showTyped(td: HTMLElement, text: string) {
  if (!text.includes("--")) { if (td.textContent !== text || td.childNodes.length > 1) td.textContent = text; return; }
  td.replaceChildren(...text.split(/(---?)/u).filter(Boolean).map(part => {
    if (!part.startsWith("--")) return document.createTextNode(part);
    const dash = el("span", { className: "lab-cell-dash", textContent: part });
    dash.dataset.shown = part === "--" ? "\u2013" : "\u2014";
    return dash;
  }));
}

function renderTable(card: HTMLElement, object: ForeignTable, host: ForeignHost, change: Change) {
  const cap = caption("table", host, change);
  if (cap) card.append(cap);
  const table = el("table", { className: "lab-table lab-foreign-table" });
  const source = host.current(), notes = cellNotes(object, source), heads = Math.max(-1, ...[...source.matchAll(/\\end(?:firsthead|head|foot|lastfoot)(?![A-Za-z])/gu)].map(m => m.index));
  // The cell of the caret: the tools add or remove rows and columns there.
  let at: { row: number; column: number; span: number } | null = null;
  const tools: HTMLButtonElement[] = [];
  // After a change of rows or columns the source is new at once, the page a moment later (review WORD-UNLOCK-002):
  // until then the rows and columns of this card are old, so nothing more is written from it.
  let moved = false;
  const outdated = () => { if (moved) host.note("Tabulka se právě překresluje, zkuste to znovu."); return moved; };
  // The text typed into a cell is written before the rows or columns change (a button keeps the caret in the cell).
  const commits = new Map<HTMLElement, () => void>();
  object.rows.forEach((row, r) => {
    const tr = el("tr");
    let column = 0;
    row.forEach((cell, c) => {
      const td = el("td", { colSpan: cell.span });
      const place = { row: r, column, span: cell.span };
      td.dataset.row = String(r); td.dataset.col = String(column);
      column += cell.span;
      if (!host.readOnly) td.addEventListener("focus", () => { at = place; for (const b of tools) b.disabled = moved; });
      if (cell.style === "textbf") td.classList.add("lab-cell-bold");
      else if (cell.style) td.classList.add("lab-cell-italic");
      if (cell.math !== undefined) {
        // A cell with one formula: drawn, and edited in the formula dialog like the formulas of the page.
        td.innerHTML = drawMath(cell.math);
        if (!host.readOnly) {
          td.classList.add("lab-cell-math");
          td.tabIndex = 0;
          td.title = "Vzorec · kliknutím ho upravíte";
          td.setAttribute("role", "button");
          td.setAttribute("aria-label", `Vzorec v buňce ${r + 1}, ${c + 1}: ${cell.math}`);
          const math = cell.math, open = () => { if (!outdated()) equationDialog({ tex: math, kind: "inline" }, ["inline"], tex => {
            if (!outdated()) change(o => o.type === "table" ? o.rows[r]?.[c] : null, `$${tex}$`);
          }, undefined, { ok: tex => foreignCellMathOk(tex), shown: tex => tex }); };
          td.onclick = open;
          td.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
        }
      } else if (cell.text === null || host.readOnly) {
        if (cell.text === null) shownWithMath(td, source.slice(cell.from, cell.to), cell.from < heads ? "lost" : notes); else showTyped(td, cell.shown);
        if (cell.text === null && !host.readOnly) {
          td.classList.add("lab-cell-locked"); td.title = LOCKED; td.tabIndex = 0;
          td.setAttribute("aria-label", `Buňka ${r + 1}, ${c + 1} s LaTeXem, upravuje se v LaTeX režimu: ${[td.textContent ?? "", ...[...td.querySelectorAll<HTMLElement>("sup.lab-fn")].map(n => n.title)].join(" ")}`);
        }
      } else {
        let text = cell.text;
        showTyped(td, text);
        td.contentEditable = "plaintext-only";
        td.spellcheck = false;
        td.setAttribute("role", "textbox");
        td.setAttribute("aria-label", `Buňka ${r + 1}, ${c + 1}`);
        // Escape gives back the text from when the caret came, also when a pause has written some of it since.
        let before = text;
        td.onfocus = () => { before = text; };
        const commit = (quiet = false) => {
          const next = (td.textContent ?? "").replace(/[\t\n\r]+/gu, " ").replace(/ {2,}/gu, " ").trim();
          if (next === text || quiet && moved) return;
          if (outdated()) { td.textContent = text; return; }
          let insert: string;
          try { insert = encodeText(next); } catch (e) { host.note(String(e instanceof Error ? e.message : e)); if (!quiet) td.textContent = text; return; }
          if (change(o => o.type === "table" ? o.rows[r]?.[c] : null, insert, quiet)) text = next; else if (!quiet) td.textContent = text;
        };
        commits.set(td, commit);
        holdsTyped(td, () => commit(true));
        td.onblur = () => { if (td.isConnected) { commit(); if (td.isConnected && td.textContent === text) showTyped(td, text); } };
        td.onkeydown = e => {
          if (savesOrCompiles(e)) { td.blur(); return; }
          if (e.key === "Enter") { e.preventDefault(); td.blur(); }
          if (e.key === "Escape") { td.textContent = before; td.blur(); }
        };
      }
      tr.append(td);
    });
    table.append(tr);
  });
  card.append(table);
  // What the source has for each cell, in the order of the page (only cells are such fields here).
  // A cell that is not typed into (a formula, LaTeX) is never "typed": what it shows counts as written, so a redraw keeps it drawn.
  if (!host.readOnly) trackFields(card, () => {
    const now = decodeForeign(host.current(), host.rules()), shown = [...table.querySelectorAll<HTMLElement>("td")];
    return now?.type === "table" ? now.rows.flat().map((c, i) => c.text ?? shown[i]?.textContent ?? "") : [];
  });
  if (!host.readOnly && object.rows.some(row => row.some(cell => cell.text === null && cell.math === undefined)))
    card.append(el("p", { className: "lab-obj-note", textContent: "Šedé buňky obsahují LaTeX (příkaz, víc vzorců s textem). Upravte je v LaTeX režimu." }));
  if (host.readOnly) return;
  // WORD-UNLOCK-002: rows and columns at the cell of the caret. Each is one change of the source, checked like a cell.
  const structure = (make: (source: string) => TableEdit | null) => {
    if (outdated()) return;
    // A cell's own text does not move rows or columns, so it is written first and the change then made on top of it.
    const typing = document.activeElement instanceof HTMLElement ? commits.get(document.activeElement) : undefined;
    typing?.();
    const edit = make(host.current());
    if (!edit) { host.note(STRUCTURE); return; }
    nextFocus = { source: edit.source, row: edit.focus.row, column: edit.focus.column };
    if (host.replace(edit.source)) { moved = true; for (const b of tools) b.disabled = true; }
    else nextFocus = null;
  };
  const tool = (label: string, title: string, run: (p: { row: number; column: number; span: number }) => TableEdit | null) => {
    const b = el("button", { type: "button", className: "btn", textContent: label, title, disabled: true });
    b.addEventListener("mousedown", e => e.preventDefault());
    b.onclick = () => { const p = at; if (p) structure(() => run(p)); };
    tools.push(b);
    return b;
  };
  const rules = () => host.rules();
  card.append(el("div", { className: "lab-obj-tools" },
    tool("Řádek nad", "Přidá prázdný řádek nad řádek s kurzorem", p => foreignRowAdd(host.current(), p.row, false, rules())),
    tool("Řádek pod", "Přidá prázdný řádek pod řádek s kurzorem", p => foreignRowAdd(host.current(), p.row, true, rules())),
    tool("− řádek", "Smaže řádek s kurzorem (Ctrl+Z ho vrátí)", p => foreignRowDelete(host.current(), p.row, rules())),
    tool("Sloupec vlevo", "Přidá prázdný sloupec vlevo od kurzoru", p => foreignColumnAdd(host.current(), p.column, rules())),
    tool("Sloupec vpravo", "Přidá prázdný sloupec vpravo od kurzoru", p => foreignColumnAdd(host.current(), p.column + p.span, rules())),
    tool("− sloupec", "Smaže sloupec s kurzorem (Ctrl+Z ho vrátí)", p => foreignColumnDelete(host.current(), p.column, rules()))));
  // After a change of rows or columns the caret is in the new (or the next) cell.
  if (nextFocus && nextFocus.source === source) {
    const want = nextFocus;
    nextFocus = null;
    requestAnimationFrame(() => table.querySelector<HTMLElement>(`td[data-row="${want.row}"][data-col="${want.column}"]`)?.focus());
  }
}
