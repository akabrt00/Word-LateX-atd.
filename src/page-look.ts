// WORD-WYSIWYG-001: the page of Word mode set like the PDF: its fonts, margins, colours, numbers and TeX's line ends.
// Only the look: everything here is a class, a style or a decoration, the document and its source never change. A paper
// whose look is not known (pdf-look.ts), or a computer without LaTeX, keeps the page as it was, with no class added.
import "./page-look.css";
import { drawMath, mathTree } from "./word-math";
import { unitsFormula, unitsVersion } from "./tex-units";
import { invoke } from "@tauri-apps/api/core";
import { Plugin, PluginKey, type EditorState, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import type { Mark, Node as PMNode } from "prosemirror-model";
import { codeWidth, hyphenator, printedText, tfmMetrics, xetexItalic, type AtomBreak, type BreakOptions, type Hyphenate, type Metrics, type TfmFont } from "./tex-break";
import { baselineIn, familyOfFont, FIXED_ABOVE, fixedBelow, FONT_BOX, INTEXTSEP, LTPOST, fontOf, gapBetween, lookOf, numberHeadings, scriptSize, spaceOf, type FontStyle, type Kind, type Look } from "./pdf-look";
import { BEFORE_TEXT, addressBreaks, evenTies, flowPart, itemLabel, layParagraph, lineRoom, signsOf, textParts, tightList, type AtomCuts, type AtomPart, type Cut, type Laid, type TextStyle } from "./page-lines";
import { isList } from "./word-lists";
import { encodeGroup } from "./word-structure";
import { mask, paperLook, readField, type PaperBlock, type Rules } from "./word-paper";
import { BLANK_LINE, encodeInline, floatIn, isStructured, NOTHING, plainText, rawLabel, wordSchema } from "./word-syntax";
import { reviewAtom } from "./word-review";
import { captionKey, type AuxNumbers, type NumberState } from "./word-numbers";
import { shownRef } from "./word-refs";
import { allSources, citeLabel } from "./word-sources";
import { frontPages, listNames, listStyle, numberSources, printed, printedText as sourceText, sourceTitles, type ListStyle } from "./page-sources";
import type { RefForm } from "./word-labels";
import { glueOf, paginate, type FlowItem, type PaperHints } from "./page-flow";
import { thinFont } from "./page-thin";
import { EM, fitFormula, roomOf, unfitFormula, type MathFont } from "./page-math";
import { doubtOf, ownCounting, type Doubt, type OwnCounting } from "./page-doubt";
import mainUrl from "katex/dist/fonts/KaTeX_Main-Regular.ttf?url";
import mathUrl from "katex/dist/fonts/KaTeX_Math-Italic.ttf?url";
import { numberedFloats, type FloatKind } from "./page-sheets-plan";
import { chooser, countPaper, marksOf, ownCommands, type Count, type Mark as NumberMark, type Numbered, type Own, type Shown as ShownNumbers } from "./page-numbers";
import { root } from "./core";
import { findPicture, numberedRows, preview, redrawRows, renderForeign, type ForeignHost } from "./word-foreign-ui";
import { readLocked, type Locked, type LockedPiece, type SizeName } from "./page-locked";
import { pictureFile, pictureSize, readPicture, type LockedPicture, type PictureFile } from "./page-picture";
import { pictureCandidates } from "./thesis-check";
import { codeAt, codeVersion, uprightQuotes } from "./tex-code";
import type { Cite } from "./word-cite";
import { longParts, PART_END, scaleOf, type LongTable } from "./page-tables";
import { decodeForeign, mathRows, type ForeignFigure, type ForeignTable } from "./word-foreign";
import type { BibEntry } from "./word-bib";

/** CSS px in one TeX point. */
export const PT = 96 / 72.27;
const px = (pt: number) => `${Math.round(pt * PT * 10000) / 10000}px`;
const S = wordSchema.nodes;

// ------------------------------------------------------------------------------------------------ fonts and patterns
type Font = { file: string; size: number };
type Assets = { look: Look; metrics: Metrics; drawn: (text: string, style: string) => number; hyphenate: Hyphenate; version: number };
const fonts = new Map<string, "loading" | "ready" | "failed">();
const familyName = (file: string) => "lab-" + familyOfFont(file);
const styleName = (font: Font) => font.file + "|" + font.size;
const fontOfStyle = (style: string): Font => { const at = style.lastIndexOf("|"); return { file: style.slice(0, at), size: Number(style.slice(at + 1)) }; };
let patterns: Promise<{ patterns: string; exceptions: string }> | null = null;
/** A font LaTeX has: the browser gets it from the installation that compiles the paper, it is never a part of the app. */
/** What the Rust side refuses with is a Czech sentence; an error of the browser is not for the author of the paper, `instead` is. */
const said = (e: unknown, instead: string): string => { if (typeof e === "string") return e; console.error("page-look", e); return instead; };
async function loadFont(file: string) {
  if (fonts.get(file) === "ready") return;
  fonts.set(file, "loading");
  try {
    const face = new FontFace(familyName(file), evenTies(await invoke<ArrayBuffer>("lab_tex_font", { name: file })), FONT_BOX);
    await face.load();
    document.fonts.add(face);
    fonts.set(file, "ready");
  } catch (e) { fonts.set(file, "failed"); throw said(e, "Písmo Latin Modern v LaTeXu na tomto počítači je poškozené. Přeinstalujte v LaTeXu balíček lm."); }
}
/** Letters, digits and brackets of KaTeX as light as TeX prints them (page-thin.ts); the amounts give the ink of Latin Modern. What is
 *  not here (∑, −, ≤, Greek capitals) and the small indices stay as KaTeX has them. */
const LIGHTER: [family: string, url: string, by: number, FontFaceDescriptors][] = [
  ["lab-formula", mainUrl, 7, { unicodeRange: "U+21, U+28-29, U+2C, U+2E-3B, U+3F, U+41-5B, U+5D, U+61-7A" }],
  ["lab-formula", mainUrl, 4, { unicodeRange: "U+2B, U+3D" }],
  ["lab-formula-italic", mathUrl, 6.5, { style: "italic" }]];
let thinned: Promise<void> | null = null;
/** Without them the page is drawn all the same, only with the heavier letters. */
const loadThin = () => thinned ??= (async () => { await Promise.all(LIGHTER.map(async ([family, url, by, more]) => { const face = new FontFace(family, thinFont(await (await fetch(url)).arrayBuffer(), by), more); await face.load(); document.fonts.add(face); })); })().catch(e => { console.error("page-look", e); });
const pen = document.createElement("canvas").getContext("2d")!;
let penFont = "";
/** Width as the browser draws it, in pt; measured large, so that nothing is rounded. */
function drawn(text: string, style: string): number {
  const { file, size } = fontOfStyle(style), font = `1000px "${familyName(file)}"`;
  if (penFont !== font) { pen.font = penFont = font; }
  return pen.measureText(text).width * size / 1000;
}
function reached(text: string, style: string): { rise: number; fall: number } {
  const { size } = fontOfStyle(style), k = size / 1000;
  if (!text.trim()) return { rise: 0, fall: 0 };
  drawn("", style);
  const box = pen.measureText(text);
  return { rise: Math.max(0, box.actualBoundingBoxAscent) * k, fall: Math.max(0, box.actualBoundingBoxDescent) * k };
}
const faceOf = (file: string) => !file.startsWith("lmroman1") || file.startsWith("lmromancaps") ? "" : file.includes("bolditalic") ? "bi" : file.includes("-bold") ? "b" : file.includes("-italic") ? "i" : "n";
/** The .tfm of a font, where pdfLaTeX has its widths. */
const TFM: Record<string, string> = { "lmroman12-regular": "ec-lmr12", "lmroman12-bold": "ec-lmbx12", "lmroman12-italic": "ec-lmri12", "lmroman10-bolditalic": "ec-lmbxi10",
  "lmroman10-regular": "ec-lmr10", "lmroman10-bold": "ec-lmbx10", "lmroman10-italic": "ec-lmri10", "lmroman8-regular": "ec-lmr8", "lmromancaps10-regular": "ec-lmcsc10",
  "lmmono12-regular": "ec-lmtt12", "lmmono10-regular": "ec-lmtt10" };
async function loadMetrics(look: Look): Promise<Metrics> {
  const base: Metrics = {
    width: drawn,
    space: style => { const { file, size } = fontOfStyle(style); return spaceOf(look, file, size); },
    hyphen: style => drawn("-", style),
    italic: (text, style) => { const { file, size } = fontOfStyle(style), face = look.engine === "xetex" ? faceOf(file) : ""; return face ? xetexItalic(text, face) * size : 0; },
    slanted: style => /italic|oblique|slant/u.test(style),
    reach: reached,
  };
  if (look.engine !== "pdftex") return base;
  const own: Record<string, TfmFont> = {}, sizes = [...new Set([look.body.size, look.script.size, look.footnotes.size, ...look.headings.map(h => h.size), ...Object.values(SIZES)])];
  await Promise.all(Object.entries(TFM).map(async ([family, name]) => {
    // Without a .tfm the widths of the drawn font serve; they are right to a hundredth of a word.
    const tfm = await invoke<ArrayBuffer>("lab_tex_font", { name: name + ".tfm" }).then(b => new Uint8Array(b), () => null);
    if (tfm?.length) for (const size of sizes) own[styleName({ file: family + ".otf", size })] = { tfm, size };
  }));
  return tfmMetrics(own, base);
}

// ------------------------------------------------------------------------------------------------ state
type Found = { look: Look } | { reason: string };
let paper: HTMLElement | null = null, switchButton: HTMLButtonElement | null = null;
let found: Found | null = null, foundFor: string[] = [], assets: Assets | null = null, loadingFor = "", failure: string | null = null;
let wanted = true, wordMode = false, active: Assets | null = null, version = 0;
let onChange: () => void = () => {};
/** The fonts are being read for longer than a moment; `told` is what the note under the page last heard about the look. */
let slow = false, told = "";
/** The look failed on something nobody thought of: the paper then has the page of the app, whole and as sure as before the look. */
let crashed = false;
const CRASHED = "Vzhled se pro tento text nepodařilo vykreslit.";
/** Runs a part of the look. When it throws, the rest of the caller goes on (a typed letter gets into the source, the page is drawn to its
 *  end) and still before the next frame the look is taken off; the switch, a compile or Word mode opened again try it anew. */
export function guarded<T>(run: () => T, instead: T): T {
  try { return run(); } catch (e) { crash(e); return instead; }
}
export function crash(e: unknown) {
  console.error("page-look", e);
  mounting = null;
  if (crashed) return;
  crashed = true; failure = CRASHED;
  queueMicrotask(() => { if (crashed) settle(); });
}

export const pageLookOn = () => !!active;
/** The look the page is drawn with now, or null when it has the look of the app. */
export const pageLookNow = (): Look | null => active?.look ?? null;
/** Why this paper cannot look like its PDF; null when it can (or is not known yet). */
export const pageLookReason = (): string | null => found && "reason" in found ? found.reason : failure;

/** The page still has the look of the app only because the fonts are being read. */
export const pageLookWaits = (): boolean => slow && !!loadingFor && pageLookReason() === null;

/** `changed`: the look came or went without the page being drawn again (fonts were read, the switch, another mode), or there is
 *  something else to say about it (pageLookReason, pageLookWaits). */
export function initPageLook(page: HTMLElement, button: HTMLButtonElement | null, changed: () => void) {
  paper = page; switchButton = button; onChange = changed;
  document.addEventListener("word-numbers", e => { numbersNow = (e as CustomEvent<string>).detail !== "none"; if (active) refreshLook(true); });
  document.addEventListener("lab-mode", e => { wordMode = (e as CustomEvent<string>).detail === "word"; if (wordMode) retryLook(); settle((e as CustomEvent<string>).detail !== "latex"); });
  // KaTeX reads its fonts when a formula first needs them: what was measured before that is not true any more.
  document.fonts.addEventListener("loadingdone", e => {
    if (![...(e as FontFaceSetLoadEvent).fontfaces].some(f => f.family.includes("KaTeX"))) return;
    measured.clear();
    if (active) { active = { ...active, version: ++version }; refreshLook(); }
  });
  document.addEventListener("selectionchange", keepLineStart, true);
  for (const name of ["compositionstart", "compositionend"]) document.addEventListener(name, e => { strayComposition = name === "compositionstart" && !(e.target instanceof Element && e.target.closest(".ProseMirror")); }, true);
}
/** A dead key pressed while a button beside the text has the focus: the browser starts composing on the button and puts the letter
 *  into the text, so the editor never hears of the start. Its lines wait for the end of it all the same. */
let strayComposition = false;
/** The place behind a word divided at the end of a line is one place of the document but two of the page: behind the hyphen and
    at the start of the next line. The browser knows both (Home goes to the second one), ProseMirror always writes the first one
    back. A caret the browser put at the start of a line is therefore put there again, before the next frame is drawn. */
let lineStart: { view: EditorView; node: Text } | null = null;
const atLineStart = () => {
  if (!lineStart || lineStart.view.isDestroyed || !lineStart.node.isConnected) return false;
  const { view, node } = lineStart, { selection } = view.state;
  return selection.empty && selection.head === view.posAtDOM(node, 0);
};
/** Puts the caret back at the start of its line when ProseMirror moved it behind the hyphen. */
function backToLineStart(): boolean {
  if (active && atLineStart() && lineStart!.view.hasFocus() && !lineStart!.view.composing) {
    const { view, node } = lineStart!, now = document.getSelection();
    // The next key may have moved the caret already, and ProseMirror not read it yet: that move must not be undone.
    if (now?.isCollapsed && now.focusNode !== node && now.focusNode && view.dom.contains(now.focusNode) && view.posAtDOM(now.focusNode, now.focusOffset) === view.state.selection.head) now.collapse(node, 0);
  } else lineStart = null;
  return false;
}
function keepLineStart(event: Event) {
  if (!active) return;
  const chosen = document.getSelection(), node = chosen?.focusNode;
  if (!chosen?.isCollapsed || chosen.focusOffset || !(node instanceof Text) || !behindHyphen(node)) return;
  const view = [...views].find(v => v.dom.contains(node));
  if (!view?.editable || view.composing) return;
  lineStart = { view, node };
  // ProseMirror has this place already: reading it again would only move the caret back.
  if (atLineStart()) event.stopImmediatePropagation();
  else requestAnimationFrame(backToLineStart);
}
/** A click at the start of a line behind a hyphen: ProseMirror writes that place behind the hyphen above, without asking and
    again when the text gets the focus, so the caret is put to the line that was clicked after both. */
function clickedLineStart(view: EditorView, pos: number, y: number) {
  if (!active || !view.editable || !view.state.doc.resolve(pos).parent.isTextblock || view.coordsAtPos(pos, 1).top > y) return;
  const place = view.domAtPos(pos, 1);
  let node: Node | null = place.node instanceof Text ? place.offset ? null : place.node : place.node.childNodes[place.offset] ?? null;
  while (node && !(node instanceof Text)) node = node.firstChild;
  if (!node || !behindHyphen(node)) return;
  const start = { view, node: node as Text }, back = () => { if (!view.isDestroyed && view.state.selection.empty && view.state.selection.head === pos) { lineStart = start; backToLineStart(); } };
  setTimeout(back, 0); setTimeout(back, 30);
}
/** Is the letter before this text the last one of a line with a hyphen? */
function behindHyphen(node: Node): boolean {
  let at: Node | null = node;
  while (at && !at.previousSibling) { at = at.parentNode; if (at instanceof HTMLElement && at.matches("p,h1,h2,h3,h4")) return false; }
  at = at?.previousSibling ?? null;
  while (at?.lastChild) at = at.lastChild;
  return !!at?.parentElement?.closest(".pdf-h");
}
/** The switch „Vzhled jako PDF“ of the Zobrazení tab. */
export function setPageLook(on: boolean) { wanted = on; retryLook(); settle(); }
/** What could not be read (no LaTeX yet) may be there now: called when the user asks for the look again and after a compile. */
export function retryLook() {
  if (!failure) return;
  failure = null; loadingFor = ""; crashed = false;
  settle();
}

/** Which paper the page shows; called before its cards are made, so a known look is there from the first drawing. */
export function openPageLook(main: string, setup: string[]) {
  const texts = [main, ...setup];
  if (!found || texts.length !== foundFor.length || texts.some((t, i) => t !== foundFor[i])) {
    foundFor = texts;
    if (crashed) { crashed = false; failure = null; }
    try { found = lookOf(main, setup); } catch { found = { reason: "Nastavení práce se nepodařilo přečíst." }; }
  }
  settle(false);
}
export function closePageLook() { parts = bases = []; paperItems = []; dropLocked(); }

const lookKey = (look: Look) => JSON.stringify(look);
function settle(tell = true) {
  const look = found && "look" in found ? found.look : null, key = look ? lookKey(look) : "";
  if (look && wordMode && wanted && (!assets || lookKey(assets.look) !== key) && loadingFor !== key) {
    loadingFor = key; failure = null; slow = false;
    const wait = setTimeout(() => { slow = true; settle(); }, 1000);
    void (async () => {
      try {
        patterns ??= invoke<{ patterns: string; exceptions: string }>("lab_hyphenation", {});
        patterns.catch(() => { patterns = null; });
        const [words, metrics] = await Promise.all([patterns, loadMetrics(look), ...look.fonts.map(loadFont), loadThin(), ...["KaTeX_Main", "KaTeX_Math", "italic KaTeX_Math", "KaTeX_Size1"].map(f =>
          document.fonts.load(f.startsWith("italic ") ? `italic 12px ${f.slice(7)}` : `12px ${f}`).catch(() => []))]);
        assets = { look, metrics, drawn, hyphenate: hyphenator(words.patterns, words.exceptions + "\n" + (look.exceptions ?? ""), ...look.hyphenMin), version: ++version };
      } catch (e) { failure = said(e, "Písma nebo dělení slov z LaTeXu se nepodařilo načíst."); }
      clearTimeout(wait); slow = false;
      if (loadingFor === key) loadingFor = failure ? key : "";
      settle();
    })();
  }
  const next = !crashed && look && wordMode && wanted && assets && lookKey(assets.look) === key ? assets : null;
  const button = switchButton;
  if (button) {
    const reason = pageLookReason();
    button.setAttribute("aria-pressed", String(wanted));
    button.classList.toggle("rb-off", !!reason);
    button.title = reason ? `Tuto práci zatím nejde ukázat jako PDF. ${reason} Zůstává dosavadní vzhled stránky.` : wanted && pageLookWaits() ? "Načítám písma z LaTeXu… Zatím zůstává dosavadní vzhled stránky." : "Písmo, okraje, čísla a řádky na stránce budou jako ve výsledném PDF. Dokument se nemění.";
  }
  const now = !wordMode || !wanted ? "" : pageLookReason() ?? (pageLookWaits() ? "…" : ""), news = now !== told;
  told = now;
  if (next === active) { if (tell && news) onChange(); return; }
  active = next;
  // Taking the look off must reach its end, whatever state a failure left.
  guarded(expand, undefined);
  guarded(dress, undefined);
  if (tell) { refreshLook(); onChange(); }
}

// ------------------------------------------------------------------------------------------------ the page
let sheet: HTMLStyleElement | null = null;
const rule = (selector: string, style: string) => `${selector}{${style}}`;
const fontRule = (style: FontStyle, size: number) => `font-family:"${familyName(fontOf(style, size))}"`;
/** The rules that follow from the look: fonts and sizes. The rest is in page-look.css. */
function rulesOf(look: Look): string {
  const p = "#lab-projection .lab-page.lab-pdf ", out: string[] = [], { body, page, script } = look;
  // One font per pair of bold and italic, as LaTeX picks it: the browser never slants or thickens letters by itself.
  const marks = (at: string, base: FontStyle, size: number) => {
    const pick = (selector: string, style: FontStyle) => out.push(rule(selector.split(",").map(s => at + s).join(","), fontRule({ ...base, ...style }, size)));
    pick(" strong", { bold: true });
    pick(" em", { italic: true });
    pick(" strong em, em strong", { bold: true, italic: true });
    pick(" .lab-sc", { caps: true });
    pick(" code", { family: "mono" });
    pick(" .pdf-url", { family: "mono" });
    pick(" .pdf-code", { family: "mono" });
    for (const [name, small] of Object.entries(CODE_SIZE)) out.push(rule(`${at} .pdf-code-${name}`, `${fontRule({ family: "mono" }, small)};font-size:${px(small)}`));
    pick(" code strong, strong code", { family: "mono", bold: true });
    pick(" code em, em code", { family: "mono", italic: true });
  };
  const text = ".ProseMirror", quote = look.lists.quote;
  out.push(`${p.trim()}{--pdf-title:${look.headings[0].color};--pdf-link:${look.links};width:${px(page.width)};padding:${px(page.top)} ${px(page.width - page.left - page.textWidth)} ${px(page.height - page.top - page.textHeight)} ${px(page.left)};` +
    `min-height:${px(page.height)};${fontRule({}, body.size)};font-size:${px(body.size)};line-height:${px(body.line)};--pdf-indent:${px(body.indent)};--pdf-quote:${px(quote)};--pdf-sep:${px(look.lists.labelSep)};--pdf-width:${px(page.textWidth)};--pdf-left:${px(page.left)};--pdf-front-width:${px(FRONT_WIDTH)};--pdf-front-left:${px(FRONT_LEFT)};--pdf-front-size:${px(look.headings[1].size)};--pdf-front-line:${px(look.headings[1].line)};--pdf-front-gap:${px(39.9 - look.headings[1].line)};--pdf-front-skip:${px(body.line / 2)}}`);
  marks(p + text, {}, body.size);
  // Letters of another size stand on the baselines of the usual lines.
  for (const [name, size] of Object.entries(SIZES)) {
    const at = `${p}${text} p.pdf-size-${name}`;
    out.push(rule(at, `${fontRule({}, size)};font-size:${px(size)};--pdf-size:${px(size)};position:relative;top:${px(baselineIn(body.size, body.line) - baselineIn(size, body.line))}`));
    marks(at, {}, size);
  }
  look.headings.forEach((h, i) => {
    const at = `${p}${text} h${i + 1}`, base: FontStyle = { family: h.font.startsWith("lmsans") ? "sans" : "roman", bold: true };
    out.push(rule(at, `font-family:"${familyName(h.font)}";font-size:${px(h.size)};line-height:${px(h.line)};--pdf-size:${px(h.size)};color:${h.color === "#000000" ? "inherit" : "var(--pdf-heading)"}`));
    marks(at, base, h.size);
  });
  out.push(rule(`${p}:is(sup:not(.lab-fn),sub)`, `font-family:"${familyName(script.font)}";font-size:${px(script.size)}`));
  out.push(rule(`${p}sup:not(.lab-fn)`, `top:${px(-script.up)}`), rule(`${p}sub`, `top:${px(script.down)}`));
  const mark = look.footnotes.inText;
  out.push(rule(`${p}sup.lab-fn,${p}.lab-raw.pdf-foot::before`, `font-family:"${familyName(mark.font)}";font-size:${px(mark.size)};top:${px(-mark.raise)};margin-right:${px(0.5)}`));
  look.lists.bullets.forEach((b, i) => out.push(rule(`${p}${text} ul>li[data-depth="${i}"]:not(.lab-labelled)::before`, `font-family:"${familyName(b.font)}"`)));
  out.push(rule(`${p}${text} :is(ol>li,li.lab-labelled)::before`, fontRule({}, body.size)), rule(`${p}${text} li.pdf-described::before`, fontRule({ bold: true }, body.size)));
  out.push(rule(`${p}.lab-cap-figure`, `margin-top:${px(look.captions.figure - baselineIn(look.captions.size, look.captions.line))}`));
  out.push(rule(`${p}:is(.lab-table+.lab-cap-table,.pdf-below>.lab-cap-table)`, `margin-top:${px(look.captions.table - baselineIn(look.captions.size, look.captions.line))}`));
  out.push(rule(`${p}.pdf-cap-over>.lab-cap-figure`, "margin-top:0"));
  if (look.captions.part) out.push(rule(`${p}.lab-cap-part`, `font-family:"${familyName(look.captions.part.font)}";font-size:${px(look.captions.part.size)};line-height:${px(look.captions.part.line)}`), rule(`${p}*+.lab-cap-part`, `margin-top:${px(6)}`));
  out.push(rule(`${p}.lab-cap-figure::before`, `content:"${look.captions.figureName} "`), rule(`${p}.lab-cap-table::before`, `content:"${look.captions.tableName} "`));
  out.push(rule(`${p}.lab-table :is(td,th)`, `height:${px(look.tables.row)};line-height:${px(look.tables.row)};padding:calc(var(--pdf-r1,0px) + var(--pdf-s1,0px) + var(--pdf-a,0px) + var(--pdf-u,0px)) ${px(look.tables.padding)} calc(var(--pdf-r2,0px) + var(--pdf-s2,0px) + var(--pdf-d,0px));--pdf-rule:${px(look.tables.rule)}`));
  out.push(rule(`${p}.lab-table :is(th,.lab-cell-bold)`, fontRule({ bold: true }, body.size)), rule(`${p}.lab-table .lab-cell-italic`, fontRule({ italic: true }, body.size)));
  out.push(rule(`${p}.lab-table .lab-cell-mono`, fontRule({ family: "mono" }, body.size)));
  // \small and the like in front of a table: smaller letters and lower rows.
  for (const [name, size] of Object.entries(SIZES) as [SizeName, number][]) {
    const at = `${p}.lab-foreign-table.pdf-size-${name}`, line = px(SIZE_LINES[name]);
    out.push(rule(`${at} :is(td,th)`, `${fontRule({}, size)};font-size:${px(size)};height:${line};line-height:${line}`));
    for (const [cell, style] of [[".lab-cell-bold", { bold: true }], [".lab-cell-italic", { italic: true }], [".lab-cell-mono", { family: "mono" }]] as [string, FontStyle][]) out.push(rule(`${at} ${cell}`, fontRule(style, size)));
  }
  // A formula stands on a line of its own of the usual height; one that is higher makes it higher.
  out.push(rule(`${p}.lab-eq .katex-html::before`, `height:${px(body.line)};vertical-align:${px(baselineIn(body.size, body.line) - body.line)}`));
  out.push(rule(`${p}.lab-raw.pdf-par::before`, `height:${px(look.lists.paragraph - body.line)}`));
  // booktabs: \belowrulesep and \aboverulesep, 0.65 and 0.4 of the height of x.
  out.push(rule(`${p}.lab-foreign-table .pdf-under`, `--pdf-s1:${px(0.65 * EX)}`), rule(`${p}.lab-foreign-table .pdf-over`, `--pdf-s2:${px(0.4 * EX)}`));
  const note = look.footnotes;
  out.push(rule(`${p}.lab-footnotes`, `font-family:"${familyName(note.font)}";font-size:${px(note.size)};line-height:${px(note.line)};--pdf-rule:${px(note.rule.thickness)};--pdf-rule-width:${px(note.rule.width)}`));
  out.push(rule(`${p}.lab-footnotes li`, `text-indent:${px(note.indent)}`), rule(`${p}.lab-footnotes li::before`, `font-family:"${familyName(note.mark.font)}";font-size:${px(note.mark.size)};top:${px(-note.mark.raise)}`));
  return out.join("\n");
}
/** The height of x in the font of the text at 12 pt. */
const EX = 5.167;
const HOST = "pdf-measure";
function dress() {
  if (!paper) return;
  paper.classList.toggle("lab-pdf", !!active);
  if (!active) {
    if (sheets.off) guarded(sheets.off, undefined);
    guarded(undressFronts, undefined); guarded(undressEquations, undefined);
    sheet?.remove(); sheet = null; delete paper.dataset.look;
    for (const p of parts) p.card?.style.removeProperty("margin-top");
    undressTables(); paper.querySelectorAll(".pdf-fit").forEach(unfitFormula);
    return;
  }
  paper.dataset.look = active.look.id;
  if (!sheet) document.head.append(sheet = Object.assign(document.createElement("style"), { id: "lab-pdf-rules" }));
  const text = rulesOf(active.look);
  if (sheet.textContent !== text) sheet.textContent = text;
}
/** Zoom of the whole page like in a PDF viewer; `fit` is „Na šířku“: smaller than A4 in a narrow window, never larger. */
export function pageLookZoom(value: string, room: number): string {
  if (!active) return value === "fit" ? "1" : value;
  if (value !== "fit") return value;
  return String(Math.max(0.3, Math.min(1, Math.floor(room / (active.look.page.width * PT) * 1000) / 1000)));
}

/** Nastavení > Velikost rozhraní is a zoom of the whole window: a rectangle read from the browser has it in it, lengths of styles and scrollTop do not.
 *  The browser applies another zoom only with its next frame, so it is asked for the one it has. */
export const uiZoom = () => Math.round(((document.documentElement as { currentCSSZoom?: number }).currentCSSZoom ?? (Number(document.documentElement.style.zoom) || 1)) * 1000) / 1000;
/** Pixels of the window in one pixel of the paper. */
export const pageZoom = () => (Number(paper?.style.zoom) || 1) * uiZoom();

// ------------------------------------------------------------------------------------------------ parts of the page
/** What one card of the page is for the distances, numbers and widths around it. */
export type PagePart = {
  card: HTMLElement | null; view: EditorView | null; model: PMNode | null;
  /** In quotation, unlike quote, every paragraph has an indent. */
  indented?: boolean;
  kind: Kind | "hidden" | "chip"; env: string | null; appendix: boolean;
  /** A single heading (a document outside a paper): its level, else 0. */
  single: number;
  /** For every block of the text (one for any other part): it goes on without a blank line, as behind a list or a formula. */
  joined: boolean[];
  /** A table outside of a float. */
  bare?: boolean;
  /** The block of the source, with the characters between its paragraphs as they are now. */
  block?: PaperBlock;
  /** For the sheets (page-sheets.ts): a chip of something the PDF does not print hangs in the margin; what the template makes
   *  itself; a page of its own begins here; \\vspace above, in pt. */
  hang?: boolean; note?: string; made?: Made; turn?: boolean; clear?: boolean; barrier?: boolean; skip?: number; give?: number;
  /** Commands under each other without a blank line are one card that makes several parts; `ends`: a page break stands behind them. */
  mades?: readonly Made[]; ends?: boolean;
  /** An abstract, key words or thanks of the thesis: what the class prints above the text or at its beginning. */
  front?: Front; run?: string; wide?: boolean;
  /** The space \\[…] has above this piece of a protected paragraph. */
  apart?: string;
  /** A picture without a figure, pt: a line of the text as high as the picture. */
  picture?: { width: number; height: number; place: LockedPicture["place"] };
  /** A piece of a protected paragraph that the author set in another size. */
  size?: SizeName;
  /** What hides here begins (1) or ends (-1) an environment. */
  edge?: 1 | -1;
  /** A size alone in its paragraph, right at the beginning of one. */
  sets?: string;
  /** A protected paragraph whose text and formulas are known: while the look is on, `subs` stand for it, each a part of its card. */
  locked?: { text: string; pieces: LockedPiece[] }; subs?: PagePart[];
  /** The LaTeX of a protected block that stays a grey box: the last PDF may show it (page-sheets.ts). */
  source?: string;
  /** What in it takes a number of figures or tables; null: it cannot be said. */
  floats?: FloatKind[] | null;
  /** Headings and notes its LaTeX counts and the page does not know (page-doubt.ts). */
  doubt?: Doubt | null;
  /** Where the source lets TeX put this figure or table: "htbp", "H"… */
  ask?: string;
  /** This figure or table stands in a paragraph: there is no blank line above it. */
  tied?: boolean;
};
/** [H] of the package float: the figure is set where it is written. */
/** A table that is no float: TeX sets it as one large letter on a line of the text. */
const BARE = /\\begin\{tabular(?:\*|x|y)?\}/u;
export const heldFloat = (part: PagePart) => /H/u.test(part.ask ?? "");
export type Made = "title" | "contents" | "figures" | "tables" | "bibliography";
/** The names the class prints: the title of the paper (above an abstract only) and the name of the part. */
export type Front = { title: string; name: string };
/** `size`: of its letters; `face`: a \itshape… at the start of the quotation or centred text; `line`: a \small… at the start of the quotation or centred text also has its own distance of lines there, pt. */
type Around = { size?: SizeName; line?: number; face?: FontStyle; on?: boolean; small?: boolean; run?: string; wide?: boolean; indented?: boolean; headed?: boolean; above: Kind | null; env: string | null; joined: boolean[]; numbers: string[]; notes: number[]; single: number };
/** `lines`: its paragraphs with their lines, by the distance from its start. The same node may stand in two places of the page (the
 *  same paragraph twice in the paper) with other lines, so they belong to the place and not to the node. */
type Block = { node: PMNode; around: string; lines?: Map<number, Spaced> };
/** A paragraph with its lines and the space above it: `before` in pt, a margin of the node at `at` (from the start of the block),
 *  which is `own` there (a list and its first item may both have one). `item`: it opens an item of a list; `give`: how much of
 *  the space TeX may take or add for \\medskip and the like. */
export type Spaced = { laid: Laid | null; before: number; own: number; at: number; item: boolean; give?: number };
export type LookState = { version: number; around: Around | null; set: DecorationSet; blocks: Block[]; shape: string; stale: boolean };
/** `bases`: one for every item of the page; `parts`: the same with the pieces of protected paragraphs. */
let parts: PagePart[] = [], bases: PagePart[] = [], mounting: PagePart | null = null;
const partOf = new WeakMap<EditorView, PagePart>();
const views = new Set<EditorView>();

type RunItem = { rel: string; run: { block: PaperBlock; model: PMNode | null }; child?: string };
const NUMBERED = /^\s*(?:%[^\n]*\n\s*)*\\begin\{(?:equation|align|gather|multline|eqnarray)\}/u, DISPLAY = /^\s*(?:%[^\n]*\n\s*)*(?:\\\[|\$\$|\\begin\{(?:equation|align|gather|multline|eqnarray|displaymath)\*?\})/u;
/** What puts out the figures and tables that wait, before the new page begins. */
export const CLEARS = /\\clear(?:double)?page(?![A-Za-z@])/u;
/** Chips of commands that print nothing. */
const SILENT = /^(?:Začátek příloh|Styl stránky|Číslování stran|Nastavení počítadla|Položka obsahu|Styl literatury|Vlastní příkaz|Nastavení práce|Konec stránky|Hranice obrázků|Mezera|Text poznámky)$/u;
const MADE: [RegExp, Made][] = [[/^(?:Titulní list a prohlášení|Zadání a prohlášení|Titulní strana)/u, "title"], [/^Obsah$/u, "contents"], [/^Seznam obrázků$/u, "figures"], [/^Seznam tabulek$/u, "tables"], [/^Seznam literatury$/u, "bibliography"]];
const MAKES: Record<string, Made> = { ThesisStart: "title", TitulniStrana: "title", maketitle: "title", tableofcontents: "contents", listoffigures: "figures", listoftables: "tables", printbibliography: "bibliography", bibliography: "bibliography" };
/** What a card with nothing but commands of the template makes, in order, and whether pages end before and behind it. Null: something else. */
export function madeBy(source: string): { mades: Made[]; turn: boolean; ends: boolean } | null {
  let rest = source.replace(/(^|[^\\])%[^\n]*/gu, "$1").trim(), turn = false, ends = false;
  const mades: Made[] = [];
  while (rest) {
    const m = /^\\([A-Za-z@]+)\*?((?:\s*\[[^\]]*\]|\s*\{[^{}]*\})*)\s*/u.exec(rest);
    if (!m) return null;
    if (/^(?:newpage|clearpage|cleardoublepage)$/u.test(m[1])) { if (mades.length) ends = true; else turn = true; }
    else if (MAKES[m[1]]) { mades.push(MAKES[m[1]]); ends = false; }
    else if (!/^(?:phantomsection|addcontentsline|bibliographystyle|nocite|thispagestyle|pagestyle|pagenumbering|setcounter|small|med|big)(?:skip)?$/u.test(m[1])) return null;
    rest = rest.slice(m[0].length);
  }
  return mades.length ? { mades, turn, ends } : null;
}
/** The height of a chip „Mezera“ in pt. */
function skipOf(text: string): number {
  let sum = 0;
  for (const m of text.matchAll(/\\(small|med|big)skip(?![A-Za-z@])|\\vspace\*?\{([^{}]*)\}/gu)) sum += m[1] ? { small: 3, med: 6, big: 12 }[m[1] as "small"] : (/^\s*-/u.test(m[2]) ? -1 : 1) * (lengthOf(m[2].replace(/^\s*-/u, "").replace(/\\baselineskip/u, "\\hsize"), active?.look.body.line ?? 14.5) ?? 0);
  return sum;
}
/** By how much TeX may stretch or shrink such a space, pt; \\vspace{…} is fixed. */
const giveOf = (text: string) => [...text.matchAll(/\\(small|med|big)skip(?![A-Za-z@])/gu)].reduce((sum, m) => sum + { small: 1, med: 2, big: 4 }[m[1] as "small"], 0);
/** Prints nothing and does not begin a paragraph: such a command, or the spaces between two of them. */
const isSilent = (node: PMNode) => node.type === S.raw ? BEFORE_TEXT.test(node.attrs.source as string) : node.isText && !/[^ \t\r\n]/u.test(node.text!);
/** The same for the commands at the start of a paragraph or of the first item of a list, or for those at the end of a paragraph. */
function skipIn(block: PMNode | null | undefined, end: boolean, of = skipOf): number {
  if (block && isList(block) && !end) block = block.firstChild?.firstChild;
  if (block?.type !== S.paragraph) return 0;
  let sum = 0, i = end ? block.childCount - 1 : 0;
  for (; i >= 0 && i < block.childCount && isSilent(block.child(i)); i += end ? -1 : 1) if (block.child(i).type === S.raw) sum += of(block.child(i).attrs.source as string);
  // Without any text they stand above what follows, and that has them already.
  return i < 0 ? 0 : sum;
}
/** What such commands put between a block and the one above it, and how much of it TeX may give. */
const lifts = new WeakMap<PMNode, { skip: number; give: number }>();
/** What TeX may move to another place. */
const FLOATS = /\\begin\{(?:figure|table|algorithm|wrap\w+|sideways\w+|SC\w+|floating\w+|listing)\*?\}|\\(?:input|include|subfile|import|subimport)\s*\{/u;
/** A figure or a table that stays where it is written ([H] of the package float), so its place in the PDF is known as that of any other block. */
const STANDS = /^\s*\\begin\{(?:figure|table|algorithm|listing)\*?\}\s*\[\s*H\s*\]/u, floating = (text: string) => FLOATS.test(text.replace(STANDS, ""));
const FRONT_PART = /^\s*(?:%[^\n]*\n\s*)*\\begin\{(abstractCZ|abstractEN|keywordsCZ|keywordsEN|acknowledgement)\}\s*(\[wide\])?/u;
/** What the class of the thesis prints at the beginning of these environments. */
function frontOf(name: string): { front?: Front; run?: string } {
  const english = foundFor.some(t => /\\documentclass\s*\[[^\]]*\bEN\b/u.test(t));
  if (name === "acknowledgement") return { front: { title: "", name: english ? "Acknowledgements" : "Poděkování" } };
  if (name.startsWith("keywords")) return { run: name.endsWith("CZ") ? "Klíčová slova:" : "Keywords:" };
  const titles = foundFor.map(t => /\\TULtitle\s*\{((?:[^{}]|\{[^{}]*\})*)\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}/u.exec(t.replace(/^\s*%.*$/gmu, ""))).find(Boolean);
  return { front: { title: plainText(titles?.[name.endsWith("CZ") ? 1 : 2] ?? "").trim(), name: name.endsWith("CZ") ? "Abstrakt" : "Abstract" } };
}
const blank = (text: string) => /\n[ \t]*\n/u.test(text.replace(/^[ \t]*%.*\n/gmu, ""));
const lockedTexts = new Map<string, Locked | null>();
let lockedFor: Rules | null = null, lockedUnits = "";
/** The pieces of a protected paragraph; null when it stays a grey box. */
function lockedOf({ run: { block, model }, child }: RunItem, rules: Rules | null): Locked | null {
  if (model || child || !rules || rules.slides || block.kind !== "opaque" || block.look) return null;
  const settings = unitsVersion + "|" + codeVersion;
  if (lockedFor !== rules || lockedUnits !== settings || lockedTexts.size > 2000) { lockedTexts.clear(); lockedFor = rules; lockedUnits = settings; }
  let known = lockedTexts.get(block.text);
  if (known === undefined) {
    const paragraph = DISPLAY.test(block.text) || /^(?:Zamčený odstavec$|Obrázek )/u.test(paperLook(block).label);
    // With numbers of its own \paragraph is set otherwise.
    known = paragraph ? readLocked(block.text, rules) : null;
    if (known && /^\s*\\paragraph/mu.test(block.text) && foundFor.some(t => /\\setcounter\s*\{secnumdepth\}\s*\{[4-9]\}|\\title(?:format|spacing)\*?\s*\{?\s*\\paragraph/u.test(t))) known = null;
    lockedTexts.set(block.text, known);
  }
  return known;
}
/** Where the figures and tables without […] go: \floatplacement or \fps@figure of the paper. */
const placementOf = (name: string) => foundFor.map(t => new RegExp(String.raw`\\floatplacement\s*\{${name}\}\s*\{([^{}]*)\}|\\fps@${name}\}?\s*\{([^{}]*)\}`, "u").exec(t.replace(/(^|[^\\])%[^\n]*/gu, "$1"))).map(m => m?.[1] ?? m?.[2]).find(Boolean) ?? "tbp";
/** Does a paragraph still go on behind this part? */
const isOpen = (over: PagePart | undefined, env: string | null): boolean => !!over && over.env === env && (!!over.locked || isDisplay(over.kind as Kind) || over.kind === "float" && !!over.tied && !heldFloat(over)
  || over.kind === "text" && !over.single && !!over.model?.lastChild && kindOf(over.model.lastChild) === "text");
const floatTexts = new Map<string, FloatKind[] | null>();
function floatsOf({ run: { block, model }, child }: RunItem, rules: Rules | null): FloatKind[] | null {
  if (model || !rules) return [];
  // The blocks of a file that is read in stand on the page themselves.
  if (/\\(?:input|include|subfile|import|subimport)(?![A-Za-z@])/u.test(block.text)) return child ? [] : null;
  if (!/\\(?:caption|begin\s*\{(?:long|tall|xtblr|supertab)|\w*counter|ContinuedFloat)/u.test(block.text)) return [];
  let known = floatTexts.get(block.text);
  if (known === undefined) { if (floatTexts.size > 2000) floatTexts.clear(); floatTexts.set(block.text, known = numberedFloats(mask(block.text, rules.verbatim))); }
  return known;
}
/** What a piece of LaTeX counts; the commands of the author are read from the setup of the paper. */
let counting: { of: string[]; chapters: boolean; own: OwnCounting; known: Map<string, Doubt | null> } | null = null;
function doubtIn(text: string): Doubt | null {
  if (!text.includes("\\")) return null;
  const chapters = !found || !("look" in found) || found.look.captions.byChapter;
  if (counting?.of !== foundFor || counting.chapters !== chapters) counting = { of: foundFor, chapters, known: new Map(), own: ownCounting(foundFor.map(t => t.replace(/(^|[^\\])%[^\n]*/gu, "$1")), chapters) };
  let out = counting.known.get(text);
  if (out === undefined) { if (counting.known.size > 2000) counting.known.clear(); counting.known.set(text, out = doubtOf(mask(text, noteRules.verbatim), counting.own, chapters)); }
  return out;
}
/** The highest level of a heading the commands inside a text may count. */
function headingDoubt(node: PMNode): number {
  let out = 0;
  node.descendants(c => { const level = c.type === S.raw && !isNote(c) && doubtIn(c.attrs.source as string)?.heading || 0; if (level) out = out ? Math.min(out, level) : level; });
  return out;
}
/** The parts of the page in order, before any card is made. `sourceOf`: the text of a file of the paper. */
export function planPage(items: RunItem[], sourceOf: (rel: string) => string, rules: Rules | null = null) {
  try { planParts(items, sourceOf, rules); } catch (e) {
    // The page is drawn without the look: first the cards that stay from the last drawing lose it.
    crash(e); settle();
    parts = bases = []; arounds = [];
  }
}
let noteRules: Rules = { redefined: new Set(), denied: new Set(), arity: new Map(), environments: new Set(), verbatim: new Set() };
function planParts(items: RunItem[], sourceOf: (rel: string) => string, rules: Rules | null) {
  if (rules) noteRules = rules;
  paperItems = items;
  // What was found out about the last compile holds for one paper only.
  if (plannedFor !== root + "|" + items[0]?.rel) { plannedFor = root + "|" + items[0]?.rel; choose = chooser(); }
  const next: PagePart[] = [], envs: string[] = [], quotations: boolean[] = [];
  let end = -1, rel = "", appendix = false, afterFloat = false, turn = false, clear = false, barrier = false, skip = 0, give = 0, title: string | undefined;
  const fronts: ({ name: string; run?: string; wide: boolean } | null)[] = [];
  for (const [place, { rel: file, run: { block, model }, child }] of items.entries()) {
    const locked = lockedOf(items[place], rules);
    const part: PagePart = { card: null, view: null, model, kind: "chip", env: envs[envs.length - 1] ?? null, appendix, single: 0, joined: [], ...quotations[quotations.length - 1] ? { indented: true } : {} };
    // A figure or table between paragraphs floats away: the text right under it starts a new paragraph. So it does under a long table, which ends its own.
    const joined: boolean = part.joined[0] = !((model || locked) && afterFloat) && file === rel && end >= 0 && end <= block.anchor.from && !blank(sourceOf(file).slice(end, block.anchor.from)) && next.some(p => p.kind !== "hidden");
    if (model) {
      part.kind = "text"; part.block = block;
      if (block.kind === "heading") part.single = Math.max(1, block.level);
      part.joined = joinsOf(block, model, joined);
    } else if (locked?.pieces.length) part.locked = { text: block.text, pieces: locked.pieces };
    else if (block.kind === "object" || DISPLAY.test(block.text)) part.kind = NUMBERED.test(block.text) ? "equation" : DISPLAY.test(block.text) ? "formula" : "float";
    else {
      const shown = paperLook(block);
      if (shown.kind === "hidden" || child) part.kind = "hidden";
      if (block.look?.startsWith("env:")) {
        part.edge = 1; envs.push(block.look.slice(4)); quotations.push(/\\begin\{quotation\}/u.test(block.text)); part.kind = "hidden";
        const at = FRONT_PART.exec(block.text), own = at && frontOf(at[1]);
        fronts.push(at ? { name: at[1], run: own!.run, wide: !!at[2] } : null);
        if (own?.front) { part.kind = { heading: 2 }; part.front = own.front; part.wide = !!at![2]; }
        else if (own) part.hang = true;
      } else if (block.look === "end") { part.edge = -1; envs.pop(); quotations.pop(); if (fronts.pop()?.name === "acknowledgement") turn = true; }
      else if (part.kind !== "hidden") {
        // The text of a note needs a line above it, on whose page it stands.
        const under = shown.label === "Text poznámky";
        if (SILENT.test(shown.label) && (!under || next.some(p => p.kind !== "hidden"))) {
          part.kind = "hidden"; part.hang = true; end = -1;
          if (under) part.note = block.text;
          if (shown.label === "Konec stránky") { turn = true; clear ||= CLEARS.test(block.text); }
          else if (shown.label === "Hranice obrázků") barrier = true;
          else if (shown.label === "Mezera") { skip += skipOf(block.text); give += giveOf(block.text); }
        }
        else if (next[next.length - 1]?.edge === 1 && SWITCH.test(block.text)) { part.kind = "hidden"; part.hang = true; part.sets = SWITCH.exec(block.text)![1]; }
        // \paragraph{…} with a blank line behind it: its title begins the next paragraph, and that one the page knows.
        else if (locked?.run !== undefined && beginsParagraph(items[place + 1], rules)) { part.kind = "hidden"; part.hang = true; end = -1; title = locked.run; }
        const several = part.kind === "hidden" ? null : madeBy(block.text);
        part.made = several?.mades[0] ?? MADE.find(([test]) => test.test(shown.label))?.[1];
        if (part.made) part.mades = several?.mades ?? [part.made];
        else if (part.kind === "chip" && shown.kind === "lock" && !floating(block.text)) part.source = block.text;
        if (several?.turn) turn = true;
        if (several?.ends) part.ends = true;
      }
      if (/\\appendix(?![A-Za-z@])/u.test(block.text)) appendix = true;
    }
    part.floats = floatsOf(items[place], rules);
    // The blocks of a file that is read in, and the pieces of a protected paragraph, are counted themselves.
    if (!model && !child && !part.locked) part.doubt = doubtIn(block.text);
    const ask = part.kind === "float" ? /^\s*\\begin\{(?:figure|table)\}\s*(?:\[([^\]]*)\])?/u.exec(block.text) : null;
    if (part.kind === "float" && !ask && BARE.test(block.text) && !/\\begin\{(?:figure|table|longtable|wrap|sideways)|\\caption(?![A-Za-z@])/u.test(block.text)) part.bare = true;
    if (ask) part.ask = ask[1] ?? placementOf(/\{table/u.test(ask[0]) ? "table" : "figure");
    if (part.kind === "float" && joined && isOpen(next.filter(p => p.kind !== "hidden").pop(), part.env)) part.tied = true;
    if (part.kind !== "hidden") {
      if (turn) part.turn = true;
      if (clear) part.clear = true;
      if (barrier) part.barrier = true;
      if (skip) part.skip = skip;
      if (give) part.give = give;
      const front = fronts[fronts.length - 1];
      if (model && front) { if (front.run) part.run = front.run; if (front.wide) part.wide = true; front.run = undefined; }
      if (title !== undefined) { part.run = title; title = undefined; }
      turn = clear = barrier = false; skip = give = 0;
      end = block.anchor.to; rel = file; afterFloat = part.kind === "float" && (!part.tied || heldFloat(part)) && /\\begin\{(?:figure|table)\*?\}/u.test(block.text) || part.kind === "float" && /\\end\{longtable\}\s*$/u.test(block.text); }
    next.push(part);
  }
  bases = next;
  expand();
  if (active) { warm(parts); arounds = plan(); }
}
function beginsParagraph(item: RunItem | undefined, rules: Rules | null): boolean {
  if (!item) return false;
  const first = item.run.model ? null : lockedOf(item, rules)?.pieces[0];
  return item.run.block.kind !== "heading" && item.run.model?.firstChild?.type === S.paragraph || first?.kind === "text" && first.run === undefined;
}

// ------------------------------------------------------------------------------------------------ protected paragraphs
/** Read-only editors of the texts in them (word-edit.ts makes them, and it reads this module). */
export const lockedViews: { mount?: (host: HTMLElement, doc: PMNode) => EditorView } = {};
type LockedCard = { text: string; host: HTMLElement; boxes: HTMLElement[]; views: (EditorView | null)[] };
/** The cards of other files stay from one drawing of the page to the next, and so do their pieces. */
const lockedCards = new Map<HTMLElement, LockedCard>();
/** Puts the pieces in the place of the protected paragraphs, or takes them away again. */
function expand() {
  parts = active ? bases.flatMap(b => b.locked && drawable(b) ? subsOf(b) : [b]) : bases;
  if (!active) { dropLocked(); return; }
  for (const b of bases) if (b.locked && b.card) placeLocked(b);
}
const placeLocked = (base: PagePart) => { if (base.source === undefined) mountLocked(base); else dropLocked(card => card === base.card); };
/** A picture is drawn when its file has said how large it is; until then, and when nobody can say it, its paragraph stays a grey box. */
function drawable(base: PagePart): boolean {
  const [piece] = base.locked!.pieces;
  if (piece.kind !== "picture") {
    // Larger letters may touch inside a paragraph; the lines of one paragraph all stand at the usual distance here.
    if (subsOf(base).every(evenLines)) delete base.source; else base.source = base.locked!.text;
    return base.source === undefined;
  }
  const { textWidth, textHeight } = active!.look.page, file = pictureFileOf(piece.picture.path);
  const size = file && pictureSize(piece.picture.options, file, { textWidth, textHeight, line: textWidth - (base.env === "Citát" ? 2 * active!.look.lists.quote : 0) }, lengthOf);
  if (size) { subsOf(base)[0].picture = { ...size, place: piece.picture.place }; delete base.source; } else base.source = base.locked!.text;
  return !!size;
}
function evenLines(part: PagePart): boolean {
  const { look, metrics } = active!, size = part.size ? SIZES[part.size] : 0, block = part.model?.firstChild;
  if (size <= look.body.size || !block) return true;
  const style = styleOf(look, { style: {}, size });
  let rise = 0, fall = 0, width = look.body.indent, more = 0;
  block.forEach(node => {
    if (node.type === S.hard_break) more++;
    const text = node.isText ? node.text! : "0", name = style(node.marks).style, reach = metrics.reach!(text, name);
    rise = Math.max(rise, reach.rise); fall = Math.max(fall, reach.fall); width += metrics.width(text, name);
  });
  return !more && width < look.page.textWidth - (part.env === "Citát" ? 2 * look.lists.quote : 0) || fall + rise + 1 <= look.body.line;
}
/** Where the paper has its pictures (hybrid-modes.ts knows it). */
export const lockedPictures: { host?: () => Pick<ForeignHost, "root" | "mainDir" | "graphicsPaths"> } = {};
const pictureFiles = new Map<string, { file: PictureFile | null; asked: boolean; at: number }>();
/** What the head of a picture file says; null while it is read, and for a file that is not there. That one is looked for again after a while. */
function pictureFileOf(path: string): PictureFile | null {
  const host = lockedPictures.host?.(), base = host?.root() ?? null, dir = host?.mainDir() ?? null, engine = active!.look.engine;
  if (!host || base === null || dir === null) return null;
  const candidates = pictureCandidates(path, dir, host.graphicsPaths()), id = [base, engine, ...candidates].join("\n"), old = pictureFiles.get(id);
  if (old && (old.asked || old.file || Date.now() - old.at < 3000)) return old.file;
  const own = { file: null as PictureFile | null, asked: true, at: 0 };
  if (pictureFiles.size > 500) pictureFiles.clear();
  pictureFiles.set(id, own);
  void findPicture(base, candidates).then(found => { own.file = pictureFile(found.data, engine); }, () => {}).then(() => { own.asked = false; own.at = Date.now(); if (own.file && active && !crashed) guarded(() => { expand(); refresh(false); }, undefined); });
  return null;
}
function subsOf(base: PagePart): PagePart[] {
  const { pieces } = base.locked!, last = pieces.length - 1;
  // The same text twice on the page: what is known of its lines belongs to each of them alone.
  const own = (doc: PMNode) => doc.type.create(doc.attrs, doc.content.content.map(p => p.type.create(p.attrs, p.content, p.marks)));
  return base.subs ??= pieces.map((piece, i): PagePart => ({ card: null, view: null, model: piece.kind === "text" ? own(piece.doc) : null, kind: piece.kind !== "formula" ? "text" : piece.formula.numbered ? "equation" : "formula",
    env: base.env, appendix: base.appendix, single: 0, joined: [i ? true : base.joined[0]], ...base.indented ? { indented: true } : {}, ...piece.kind === "text" && piece.run ? { run: piece.run } : {}, ...piece.kind === "text" && piece.gap ? { apart: piece.gap } : {}, ...piece.kind === "text" && piece.size ? { size: piece.size } : {},
    ...i ? {} : { turn: base.turn, clear: base.clear, barrier: base.barrier, skip: base.skip, give: base.give, wide: base.wide, ...base.run ? { run: base.run } : {} }, ...i === last && base.ends ? { ends: true } : {} }));
}
/** The pieces are drawn over the hidden text of the card and nothing in them can be reached: the button of the card lies over them. */
function mountLocked(base: PagePart) {
  const card = base.card!, { text, pieces } = base.locked!, subs = subsOf(base);
  if (lockedCards.get(card)?.text !== text) dropLocked(c => c === card);
  let own = lockedCards.get(card);
  if (!own) {
    const host = document.createElement("div");
    host.className = "pdf-locked"; host.inert = true; host.setAttribute("aria-hidden", "true");
    lockedCards.set(card, own = { text, host, boxes: pieces.map(() => host.appendChild(document.createElement("div"))), views: pieces.map(() => null) });
    // While it was a grey box it had a distance of its own.
    card.prepend(host); card.classList.add("pdf-locked-card"); card.style.removeProperty("margin-top");
    pieces.forEach((piece, i) => {
      const box = own!.boxes[i];
      if (piece.kind === "text") { mounting = subs[i]; own!.views[i] = lockedViews.mount!(box, subs[i].model!); mounting = null; return; }
      const host: ForeignHost = { current: () => "", replace: () => false, rules: () => lockedFor!, root: () => null, mainDir: () => null, graphicsPaths: () => [], note: () => {}, readOnly: true };
      if (piece.kind === "picture") {
        box.className = "pdf-locked-picture";
        renderForeign(box, { type: "figure", env: "", caption: null, file: null, path: piece.picture.path, pathOk: false, label: null, parts: [] }, { ...host, ...lockedPictures.host?.() });
        const img = box.querySelector<HTMLImageElement>(".lab-fig-img");
        img?.classList.add("pdf-sized");
        // Another picture may have taken its name since its head was read.
        img?.addEventListener("load", () => { const now = pictureFileOf(piece.picture.path); if (now && active && !crashed && Math.min(img.naturalWidth, img.naturalHeight) !== Math.min(now.width, now.height)) { pictureFiles.clear(); guarded(() => { expand(); refresh(false); }, undefined); } });
        return;
      }
      renderForeign(box, piece.formula, host);
      if (piece.formula.label) box.querySelector<HTMLElement>(".lab-eq.numbered")?.setAttribute("data-label", piece.formula.label);
    });
  }
  subs.forEach((sub, i) => { sub.card = own!.boxes[i]; sub.view = own!.views[i]; if (sub.view) partOf.set(sub.view, sub); });
}
function dropLocked(which: (card: HTMLElement) => boolean = () => true) {
  for (const [card, own] of [...lockedCards]) if (which(card)) {
    lockedCards.delete(card);
    for (const view of own.views) view?.destroy();
    own.host.remove(); card.classList.remove("pdf-locked-card");
  }
}
/** From the source kept for every character: whether a blank line stands before each block of the text. */
function joinsOf(block: PaperBlock, model: PMNode, first: boolean): boolean[] {
  const out = [first], layout = block.layout;
  if (!layout || model.childCount < 2) return out;
  let at = 0;
  model.forEach((child, _, i) => {
    if (i) { out[i] = !blank(layout.pieces.slice(at, at + 2).join("")); at += 2; }
    at += encodeGroup(S.doc.create(null, child)).length;
  });
  return at === layout.n.length ? out : [first];
}
/** The editor made next belongs to this part (its first drawing already has the right lines). */
export function mountPart(index: number) { mounting = bases[index]?.kind === "text" ? bases[index] : null; }
export function placePart(index: number, card: HTMLElement, view: EditorView | null) {
  const part = bases[index];
  mounting = null;
  if (!part) return;
  part.card = card;
  if (view) { part.view = view; partOf.set(view, part); }
  if (!active || crashed) return;
  guarded(() => {
    if (part.locked) placeLocked(part);
    // Pieces stand only behind the place their paragraph has among the cards.
    const pieces = part.locked && part.source === undefined ? part.subs! : [part];
    let at = parts === bases ? index : parts.indexOf(pieces[0], index);
    for (let n = pieces.length; n--;) space(at++);
  }, undefined);
}
/** All cards are on the page: kept cards of other files get what changed around them. */
export function pagePlaced() {
  const now = new Set(bases.map(b => b.card));
  dropLocked(card => !now.has(card));
  if (active) refreshLook();
}

const kindOf = (node: PMNode): Kind => node.type === S.heading ? { heading: node.attrs.level as number } : isList(node) ? "list" : "text";
const envKind = (kind: Kind, env: string | null): Kind => kind === "text" && env === "Citát" ? "quote" : kind === "text" && env === "Na střed" ? "center" : kind;
/** A footnote with LaTeX in it: the editor keeps it as one protected piece, the page shows its mark and lists it as the others. */
const NOTE = /^\\footnote\s*(?:\[[^\]]*\]\s*)?\{/u, isNote = (node: PMNode) => node.type === S.raw && NOTE.test(node.attrs.source as string);
/** Only the text of a footnote, whose mark stands somewhere else (in a table above): in the PDF nothing stands at its place. */
const NOTE_UNDER = /^\\footnotetext\s*(?:\[([^\]]*)\]\s*)?\{/u;
/** Only the mark of one: its text stands somewhere else. */
const NOTE_MARK = /^\\footnotemark(?![A-Za-z@])(?!\s*\[)/u, isMark = (node: PMNode) => node.type === S.raw && NOTE_MARK.test(node.attrs.source as string);
const notesIn = new WeakMap<PMNode, number>();
function notesOf(node: PMNode): number {
  let n = notesIn.get(node);
  if (n === undefined) { n = 0; node.descendants(c => { if (c.type === S.footnote || isNote(c) || isMark(c)) n!++; }); notesIn.set(node, n); }
  return n;
}
/** What of a text other parts depend on: headings, footnotes, the first and the last block. */
function shapeOf(doc: PMNode): string {
  let out = "";
  doc.forEach(child => { out += child.type === S.heading ? `h${child.attrs.level}${child.attrs.open === "*" ? "*" : ""}` : isList(child) ? "l" : "p"; out += notesOf(child) || ""; });
  return out + switchesOf(doc.firstChild).join("") + (skipIn(doc.firstChild, false) || "") + "/" + (skipIn(doc.lastChild, true) || "");
}
/** The switches a paragraph begins with (\small, \itshape…, also between commands that print nothing). */
function switchesOf(paragraph: PMNode | null | undefined): string[] {
  const found: string[] = [];
  for (let i = 0; paragraph?.type === S.paragraph && i < paragraph.childCount; i++) {
    const node = paragraph.child(i), source = node.type === S.raw ? node.attrs.source as string : "", name = SWITCH.exec(source)?.[1];
    if (name) found.push(name); else if (!source || rawLabel(source) !== NOTHING) break;
  }
  return found;
}
const SWITCH = /^\\(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|itshape|it|em|upshape|bfseries|bf|mdseries|ttfamily|tt|sffamily|sf|rmfamily|rm|normalfont)\s*$/u;
/** What a switch makes of the letters; those of two letters begin with the usual ones. */
const FACES: Record<string, (now: FontStyle) => FontStyle> = { itshape: f => ({ ...f, italic: true }), em: f => ({ ...f, italic: !f.italic }), upshape: f => ({ ...f, italic: false }), bfseries: f => ({ ...f, bold: true }), mdseries: f => ({ ...f, bold: false }),
  ttfamily: f => ({ ...f, family: "mono" }), sffamily: f => ({ ...f, family: "sans" }), rmfamily: f => ({ ...f, family: undefined }), it: () => ({ italic: true }), bf: () => ({ bold: true }), tt: () => ({ family: "mono" }), sf: () => ({ family: "sans" }), rm: () => ({}), normalfont: () => ({}) };
let arounds: (Around | null)[] = [];
const raws = new WeakMap<PMNode, boolean>();
const rawIn = (node: PMNode): boolean => { let has = raws.get(node); if (has === undefined) { has = false; node.descendants(c => { if (c.type === S.raw) has = true; }); raws.set(node, has); } return has; };
/** Headings behind a part nobody can read take the number the references to them show, when there is one (paperNumbers: the last compile
 *  while nothing moved). `numbersNow`: they were just chosen for this very text; `compiled`: which headings it had then. */
let numbersNow = false, compiled = "";
const titleKeys = new WeakMap<PMNode, string>();
function knownHeadings(headings: { level: number; starred: boolean; known?: string }[], titles: PMNode[], look: Look) {
  const names = look.captions.byChapter ? ["chapter", "section", "subsection", "subsubsection"] : ["section", "subsection", "subsubsection"];
  const keys = titles.map((title, i) => { let key = titleKeys.get(title); if (key === undefined) titleKeys.set(title, key = captionKey(sourceOf(S.doc.create(null, S.paragraph.create(null, title.content))))); return (names[headings[i].level - 1] ?? "") + (headings[i].starred ? "*" : "") + "|" + key; });
  const all = keys.join("\n");
  if (numbersNow) compiled = all; else if (compiled !== all) return;
  const count = new Map<string, number>();
  for (const key of keys) count.set(key, (count.get(key) ?? 0) + 1);
  const at = new Map<string, number>();
  keys.forEach((key, i) => { const numbers = listed.get(key), n = at.get(key) ?? 0; at.set(key, n + 1); if (numbers?.length === count.get(key) && !numbers![n].includes("?")) headings[i].known = numbers![n]; });
}
/** Goes through the paper once: numbers of headings, order of footnotes, what stands above every part. */
function plan(changed?: { part: PagePart; doc: PMNode }): (Around | null)[] {
  const look = active!.look, headings: { level: number; starred: boolean; appendix: boolean; doubt?: number; known?: string }[] = [], owners: number[] = [], titles: PMNode[] = [];
  let doubt = 0;
  const doubts = (level = 0) => { if (level) doubt = doubt ? Math.min(doubt, level) : level; };
  const docOf = (part: PagePart) => part === changed?.part ? changed.doc : part.view?.state.doc ?? part.model;
  // LaTeX leaves the indent out in the first paragraph after a heading. A float in between changes nothing about it, only one it puts right
  // there (h) takes the order back; so does a long table and everything else.
  let headed = false;
  const keeps = (part: PagePart) => part.kind === "float" && part.ask !== undefined && (heldFloat(part) || !/h/u.test(part.ask));
  let above: Kind | null = null, notes = 0, letters: SizeName | undefined, face: FontStyle = {}, opened = false;
  const sizes: [SizeName | undefined, FontStyle][] = [], turn = (names: string[]) => { for (const name of names) if (FACES[name]) face = FACES[name](face); else letters = name === "normalsize" ? undefined : name as SizeName; };
  const out = parts.map((part, i): Around | null => {
    if (part.edge === 1) { sizes.push([letters, face]); opened = true; } else if (part.edge) [letters, face] = sizes.pop() ?? [undefined, {}];
    if (part.sets && opened && (part.env === "Citát" || part.env === "Na střed")) turn([part.sets]);
    if (part.kind === "hidden") return null;
    if (opened && part.kind === "text" && (part.env === "Citát" || part.env === "Na střed")) turn(switchesOf(docOf(part)?.firstChild));
    opened = false;
    const around: Around = { above, env: part.env, joined: part.joined, numbers: [], notes: [], single: part.single, ...part.indented ? { indented: true } : {}, ...part.run ? { run: part.run } : {}, ...part.wide ? { wide: true } : {}, ...part.size ?? letters ? { size: part.size ?? letters } : {}, ...letters ? { line: SIZE_LINES[letters] } : {}, ...face.bold || face.italic || face.family ? { face } : {}, ...part.apart ? { on: true } : {} };
    const doc = part.kind === "text" ? docOf(part) : null;
    if (!doc) { headed &&= keeps(part); doubts(part.doubt?.heading); above = part.kind === "chip" ? null : envKind(part.bare ? "text" : part.kind as Kind, part.env); return around; }
    if (headed) around.headed = true;
    doc.forEach(child => {
      const level = part.single || (child.type === S.heading ? child.attrs.level as number : 0);
      if (level) { headings.push({ level, starred: child.attrs.open === "*", appendix: part.appendix, ...doubt ? { doubt } : {} }); doubt = 0; titles.push(child); owners.push(i); if (look.headings[level - 1]?.newPage && look.captions.byChapter) notes = 0; }
      around.notes.push(notes);
      notes += notesOf(child);
      if (rawIn(child)) doubts(headingDoubt(child));
      above = level ? { heading: level } : envKind(kindOf(child), part.env); headed = !!level;
    });
    return around;
  });
  if (headings.some(h => h.doubt)) knownHeadings(headings, titles, look);
  const numbers = numberHeadings(headings, look);
  owners.forEach((i, n) => out[i]!.numbers.push(numbers[n]));
  return out;
}

const boxTop = (look: Look, kind: Kind): number => typeof kind === "object" ? baselineIn(look.headings[kind.heading - 1].size, look.headings[kind.heading - 1].line) : kind === "float" ? 0 : baselineIn(look.body.size, look.body.line);
const boxBottom = (look: Look, kind: Kind): number => typeof kind === "object" ? look.headings[kind.heading - 1].line - boxTop(look, kind) : look.body.line - baselineIn(look.body.size, look.body.line);
const CHIP_GAP = 8, NEW_PAGE_GAP = 48;
/** The abstracts and the thanks of a thesis stand on a page of their own with a text 12 cm wide. */
const FRONT = /^(?:Abstrakt|Klíčová slova|Poděkování)/u, FRONT_WIDTH = 341.433, FRONT_LEFT = 42.68;
/** Its class asks for half a line above every paragraph and title there. LaTeX since 2023 takes it away; the application gives it back when it compiles (tul_build.rs, SPACING). */
const frontSkip = (look: Look, env: string | null | undefined, wide: boolean | undefined) => look.id === "thesis" && !wide && FRONT.test(env ?? "") ? look.body.line / 2 : 0;
const isDisplay = (kind: Kind | null): kind is "equation" | "formula" => kind === "equation" || kind === "formula", isBlock = (kind: Kind | null) => kind === "list" || kind === "quote" || kind === "center";
/** How the source goes on: `joined`: no blank line above this block; `before`: none above the one before it. */
type Flow = { joined?: boolean; before?: boolean };
/** Only what stands in a paragraph goes on in it: behind a heading or another list a list always has its \partopsep. */
const inParagraph = (kind: Kind | null) => kind === "text" || isDisplay(kind);
/** \paragraph*{Klíčová slova:} stands 24.7 pt under the text above it; the next title 31.85 pt under the key words, because the
 *  narrow text above it ends a list. */
const RUN_ABOVE = 10.24, FRONT_ABOVE = -8.25, PARTOPSEP = 3;
/** quotation: \listparindent is 1.5 em, and there is no \parsep between its paragraphs, as there is in quote. */
const quoteIndent = (look: Look) => look.engine === "xetex" ? 18 : 17.62;
const quoteSkip = (look: Look, indented: boolean | undefined) => indented ? 0 : look.lists.paragraph - look.body.line;
/** The margin between two paragraphs of one quotation or of one centred text, where nothing ends or begins; null between others. */
const innerGap = (look: Look, above: Kind | null, kind: Kind, indented: boolean | undefined) => above !== kind || kind !== "quote" && kind !== "center" ? null
  : look.body.line + (kind === "quote" ? quoteSkip(look, indented) : look.body.skip) - boxBottom(look, kind) - boxTop(look, kind);
const oneBlock = (index: number, last: number) => parts.slice(Math.max(last, 0), index).every(p => p.env === parts[index].env);
/** The margin above a block, in pt, that puts its first baseline where the PDF has it. */
function marginOf(look: Look, above: Kind | null, below: Kind, { joined, before }: Flow = {}): number {
  if (above === null) return typeof below === "object" ? 3 * CHIP_GAP : CHIP_GAP;
  let gap = gapBetween(look, above, below);
  if (gap === null) return NEW_PAGE_GAP;
  // pdf-look.ts has the distances of parts with a blank line around them. A list right behind the text has no \partopsep.
  if (typeof below !== "object" && (isBlock(below) && joined && inParagraph(above) || isBlock(above) && before)) gap -= PARTOPSEP;
  return gap - boxBottom(look, above) - boxTop(look, below);
}
const visibleAbove = (index: number) => { let last = index - 1; while (last >= 0 && parts[last].kind === "hidden") last--; return last; };
const formulas = new WeakMap<Element, { drawn: string; width: number; rise: number; fall: number }>();
/** Width, height above and depth below the baseline of the formula a card has, pt. */
function formulaSize(index: number): { width: number; rise: number; fall: number } | null {
  const card = parts[index].card?.querySelector(".lab-eq"), text = card?.textContent ?? "";
  if (!card) return null;
  let known = formulas.get(card);
  if (known?.drawn !== text) {
    const em = 0.98 * active!.look.body.size, struts = [...card.querySelectorAll<HTMLElement>(".katex-html>.katex-base>.katex-strut")].map(s => [parseFloat(s.style.height) || 0, parseFloat(s.style.verticalAlign) || 0]);
    formulas.set(card, known = { drawn: text, width: [...card.querySelectorAll(".katex-html>.katex-base")].reduce((w, b) => w + b.getBoundingClientRect().width, 0) / PT / pageZoom(),
      rise: Math.max(0, ...struts.map(([height, low]) => height + low)) * em, fall: Math.max(0, ...struts.map(([, low]) => -low)) * em });
  }
  return known;
}
const lineAbove = (index: number) => {
  const above = parts[visibleAbove(index)], doc = above?.view?.state.doc ?? above?.model, last = doc?.lastChild;
  const laid = last?.isTextblock ? above!.view ? lookLines(above!.view).pop()?.laid : cache.get(last)?.laid : null;
  return laid && last ? { laid, text: last.textBetween(Math.min(laid.lines[laid.lines.length - 1]?.from ?? 0, last.content.size), last.content.size, "", " ") } : null;
};
/** What TeX has between two baselines, a line or, where they would touch, both and 1 pt, less what the boxes on the page have. */
function touch(fall: number, rise: number): number {
  const { look } = active!;
  return (fall + rise > look.body.line ? fall + rise + 1 : look.body.line) - Math.max(fall, boxBottom(look, "text")) - Math.max(rise, boxTop(look, "text"));
}
/** How deep what stands above this part reaches under its last baseline. */
function fallAbove(index: number, last: number): number {
  const { card, view, model } = parts[last], text = () => lineAbove(index)?.text ?? (view?.state.doc ?? model)?.textContent.slice(-12) ?? "";
  return isDisplay(parts[last].kind as Kind) ? isRows(last) ? 0 : Math.max(formulaSize(last)?.fall ?? 0, card?.querySelector(".lab-eq.numbered") ? 3 : 0) : arounds[last]?.size ? reachOf(last, true).fall : DEEP.test(text()) ? 2.4 : 0;
}
/** How far the letters of the first or of the last line of a text reach above and under the baseline, pt. */
function reachOf(index: number, end: boolean): { rise: number; fall: number } {
  const { look, metrics } = active!, { view, model } = parts[index], size = arounds[index]?.size, out = { rise: 0, fall: 0 };
  let block = view?.state.doc ?? model;
  while (block && !block.isTextblock) block = end ? block.lastChild : block.firstChild;
  const lines = block ? cache.get(block)?.laid?.lines : undefined, from = end ? lines?.[lines.length - 1]?.from ?? 0 : 0, to = end ? Infinity : lines?.[1]?.from ?? Infinity, style = styleOf(look, size ? { style: {}, size: SIZES[size] } : body(look));
  block?.forEach((node, at) => {
    if (at >= to || at + node.nodeSize <= from) return;
    const text = node.isText ? node.text!.slice(Math.max(0, from - at), to - at) : node.isInline && node.type !== S.hard_break && node.attrs.source !== "\\noindent" ? "0" : "", { rise, fall } = metrics.reach!(text, style(node.marks).style);
    out.rise = Math.max(out.rise, rise); out.fall = Math.max(out.fall, fall);
  });
  return out;
}
/** Larger letters would touch those of the line above: TeX then sets the two lines 1 pt apart. Under a heading of the thesis the sheets know it. */
function crowded(index: number, last: number): number {
  const { look } = active!, above = arounds[index]!.above, heading = typeof above === "object" && above;
  if (last < 0 || !parts[index].size && !parts[last].size || heading && look.id === "thesis") return 0;
  const { rise } = reachOf(index, false), fall = above === "float" ? 2.33 : heading ? DEEP.test((parts[last].view?.state.doc ?? parts[last].model)?.lastChild?.textContent ?? "") ? .1945 * look.headings[heading.heading - 1].size : 0 : fallAbove(index, last);
  return Math.max(0, fall + rise + 1 - look.body.line);
}
/** Headings of the thesis have a strut; the first line under a figure below them stands by it (page-sheets.ts). */
export const HEADING_LOW = [5.17, 5.17, 5.17, 4.35];
const DEEP = /[gjpqyýQ,;()[\]{}|]/u;
/** The same for this formula and what stands above it; formulas of rows have it in their own rows. */
function highFormula(index: number, last: number, joined: boolean, boxed: boolean): number {
  const rise = isRows(index) ? 0 : formulaSize(index)?.rise ?? 0, fall = fallAbove(index, last);
  // Under that empty box TeX sets no line: it stands right below the depth of what is above it, in pdf-look.ts a text of the usual depth.
  return joined ? touch(fall, rise) : (!boxed ? touch(fall, 0) : isDisplay(parts[last].kind as Kind) ? Math.min(fall, boxBottom(active!.look, "text")) : fall - 2.4) + touch(0, rise);
}
/** Ends the text above this formula before the formula begins (with 2 em to spare)? A formula right behind another one has no text above it. */
function isShort(index: number): boolean {
  const above = parts[visibleAbove(index)];
  if (above && isDisplay(above.kind as Kind)) return true;
  const last = lineAbove(index)?.laid, known = last && formulaSize(index);
  if (!known) return false;
  const { page, body, lists } = active!.look, block = envKind("text", parts[index].env), width = page.textWidth - (block === "quote" ? 2 * lists.quote : 0);
  return (block === "center" ? (width + last.end) / 2 : last.end) + 2 * quadOf(active!.look) <= (width - known.width) / 2;
}
/** 1 em of the text for TeX: the font file of pdfTeX has a little less than its size. */
const quadOf = ({ engine, body }: Look) => engine === "pdftex" && body.size === 12 ? 11.75 : body.size;
/** \abovedisplayskip and \belowdisplayskip, the smaller one under a formula behind a short line (above it there is then nothing). */
const DISPLAY_SKIP = 12, SHORT_SKIP = 6.5;
/** align, gather… of amsmath always have the whole space around them, with a star too; multline 3 pt more above. KaTeX sets their
 *  first and last line .27 and .12 pt lower and higher than the others. */
const envOf = (index: number) => isDisplay(parts[index]?.kind as Kind) ? parts[index].card?.querySelector<HTMLElement>(".lab-eq")?.dataset.env ?? "" : "";
const isRows = (index: number) => /^(?:align|gather|multline|flalign|alignat|eqnarray)/u.test(envOf(index));
/** Nothing above it to shrink: the formula stands behind a short line, or behind the empty line TeX sets when it begins a paragraph. */
export const shortFormula = (index: number) => !isRows(index) && (parts[index].joined[0] ? isShort(index) : parts[index].kind === "equation" || gapBetween(active!.look, "text", "formula") === gapBetween(active!.look, "text", "equation"));
/** The space a formula leaves under itself, pt. */
function underFormula(index: number): number {
  const { look } = active!, above = arounds[index]?.above ?? null, last = parts[visibleAbove(index)];
  if (isRows(index)) return DISPLAY_SKIP;
  if (parts[index].joined[0] && (inParagraph(above) || isBlock(above) && above !== "list" && last?.env === parts[index].env)) return isShort(index) ? SHORT_SKIP : DISPLAY_SKIP;
  return gapBetween(look, parts[index].kind as Kind, "text")! - look.body.line - look.body.skip;
}
/** Does the quotation or the centred text this part ends go on in a paragraph (no blank line above it)? */
function goesOn(index: number): boolean {
  let first = index;
  for (let i = visibleAbove(index); i >= 0 && parts[i].env === parts[index].env; i = visibleAbove(i)) first = i;
  return parts[first].joined[0] && inParagraph(arounds[first]?.above ?? null);
}
/** The margin above a card that is a formula or stands under one, pt; null where the general distances hold. Without a blank line a
 *  formula belongs to the paragraph; behind one TeX sets an empty line before it (pdf-look.ts has it measured). In a quotation and in a
 *  centred text it is the same as in the text, only with the space of its paragraphs. */
function formulaGap(index: number, last: number, above: Kind, below: Kind): number | null {
  const { look } = active!, { line } = look.body, part = parts[index], over = parts[last], up = isDisplay(above), down = isDisplay(below);
  if (!up && !down || !over) return null;
  const same = part.env === over.env, own = envKind("text", part.env), outer = envKind("text", over.env), joined = !!part.joined[0];
  const plain = (kind: Kind) => kind === "text" || same && kind === own, skip = same && own !== "text" ? quoteSkip(look, part.indented) : look.body.skip;
  const rows = down && isRows(index), more = rows ? DISPLAY_SKIP : 0;
  // Without amsmath \[ outside of a paragraph begins one with an empty box: always a line and the whole space.
  const boxed = below === "formula" && gapBetween(look, "text", "formula") !== gapBetween(look, "text", "equation");
  let gap: number;
  if (up && !same && outer !== "text") gap = (gapBetween(look, outer, down && !boxed ? "text" : below) ?? NaN) - (goesOn(last) ? PARTOPSEP : 0);
  else if (up) {
    const under = underFormula(last);
    if (down && boxed && !joined) gap = line + under + DISPLAY_SKIP;
    else if (down) gap = line + under + more + (joined ? 0 : skip + gapBetween(look, "text", below)! - line - look.body.skip);
    else if (plain(below)) gap = line + under + (joined ? 0 : skip);
    else if (isBlock(below) && joined) gap = Math.max(gapBetween(look, above, below)! - PARTOPSEP, line + under);
    else return null;
  } else if (plain(above)) gap = joined ? line + (rows || !isShort(index) ? DISPLAY_SKIP : 0) : skip + gapBetween(look, "text", below)! - look.body.skip + more;
  else if (isBlock(above) && joined) gap = gapBetween(look, above, boxed ? below : "text")! - (flowOf(index).before ? PARTOPSEP : 0) + more;
  else if (rows || typeof above !== "object") gap = gapBetween(look, above, below)! + more;
  else return null;
  if (Number.isNaN(gap)) return null;
  return gap - boxBottom(look, above) - boxTop(look, below) + (down ? highFormula(index, last, joined && (up || plain(above) || !boxed), boxed) : 0) + (rows ? 0.27 + (envOf(index).startsWith("multline") ? 2.86 : 0) : 0) + (up && isRows(last) ? 0.12 : 0);
}
/** Without amsmath \[ in a paragraph of its own starts with \nointerlineskip: how deep the text above reaches does not count. */
export const boxedFormula = (index: number) => { const { look } = active!, { kind, joined } = parts[index]; return kind === "formula" && !joined[0] && gapBetween(look, "text", "formula") !== gapBetween(look, "text", "equation"); };
function flowOf(index: number): Flow {
  const last = visibleAbove(index), before = parts[last];
  const inner = before?.view?.state.doc ?? before?.model, over = inner && inner.childCount > 1 ? kindOf(inner.child(inner.childCount - 2)) : arounds[last]?.above ?? null;
  return { joined: parts[index].joined[0], before: before && isBlock(envKind("text", before.env)) ? goesOn(last) : before?.joined[before.joined.length - 1] && inParagraph(over) };
}
/** A picture without a figure is a line as high as the picture: 1 pt under the depth of the line above it, not a line under its baseline.
 *  Behind a heading of the thesis there is no \baselineskip: the distances of pdf-look.ts were measured with letters 8.37 pt high there. */
function pictureLift(index: number, last: number): number {
  const { look } = active!, { height, place } = parts[index].picture!, above = arounds[index]!.above, up = boxTop(look, "text"), { line, skip } = look.body, level = typeof above === "object" && above ? above.heading : 0;
  // \centerline begins no paragraph, so \parskip is not above it.
  const less = place === "line" && !parts[index].env ? skip : 0;
  // \begin{center} is a list with an empty label and a place to end the line behind it. A picture wider than the text ends the line there, and
  // the empty line above it is \baselineskip high; the heading of the thesis has a strut 6.6 pt deep.
  const wide = parts[index].env === "Na střed" && parts[index].picture!.width > look.page.textWidth && !oneBlock(index, last);
  if (level && look.id === "thesis") return up - 8.37 - less + (wide ? line - 6.6 : 0);
  if (wide) return up - less + 1;
  const card = parts[last]?.card, words = above === "float" && !card?.querySelector("table") ? [...card?.querySelectorAll(".lab-cap-text,.lab-cap-rich .ProseMirror") ?? []].pop()?.textContent ?? "" : level ? (parts[last].view?.state.doc ?? parts[last].model)?.lastChild?.textContent ?? "" : null;
  const fall = words === null ? last < 0 || above === "float" ? 0 : fallAbove(index, last) : DEEP.test(words) ? .1945 * (level ? look.headings[level - 1].size : look.body.size) : 0;
  return up - less + (fall + height > line ? fall + 1 - line : -height);
}
/** Its place on the line and, under it, what a line of the text has under its baseline. */
function placePicture(index: number) {
  const { look } = active!, { card, picture, env, joined, indented } = parts[index], { width, height, place } = picture!, around = arounds[index]!, quote = env === "Citát" ? look.lists.quote : 0, room = look.page.textWidth - 2 * quote;
  const flush = place === "flush" || !!quote && !indented || !indented && joined[0] || typeof around.above === "object" && around.above !== null || !indented && !!around.headed, center = place === "center" || env === "Na střed";
  const left = quote + (place === "line" ? (room - width) / 2 : center ? Math.max(0, (room - width) / 2) : flush ? 0 : indented ? quoteIndent(look) : look.body.indent);
  card!.style.marginLeft = px(left);
  // What is wider than the paper ends where the paper does.
  card!.style.width = px(Math.min(width, look.page.width - look.page.left - left)); card!.style.height = px(height + boxBottom(look, "text"));
  card!.style.setProperty("--pdf-w", px(width)); card!.style.setProperty("--pdf-h", px(height));
}
/** pdf-look.ts has the distances of a picture with its caption under it. A table, and a caption above one, stand a little otherwise
 *  (measured with and without the caption package): how much is to be added above and below that card. */
function tableShift(card: HTMLElement | null, above: boolean): number {
  const table = card && tables.get(card)?.table, strut = active!.look.captions.strut;
  const picture = !!card?.classList.contains("pdf-cap-over");
  if (!table && !picture) return 0;
  const over = picture || !!table!.caption && capOver(table!);
  // \LTpre instead of \intextsep, and its caption is a row without a space above.
  if (above && table?.env === "longtable") return -4.33;
  if (above) return over ? strut ? -2.33 : 5.87 : -2.3;
  return over || !table!.caption ? strut ? 2.33 : 4.35 : 0;
}
/** How much more than under a float is under a long table, pt: \LTpost instead of \intextsep, which \addvspace joins with the space of a heading
 *  or of a list. Not when LaTeX puts something back there, a float that went elsewhere or the notes of the page (behindNotes): then both are there (`split`). */
function underLong(look: Look, below: Kind, split: boolean): number {
  const { line, skip } = look.body;
  if (below === "float" || isDisplay(below)) return skip + (look.captions.strut ? .35 : 2.35);
  const own = typeof below === "object" ? look.headings[below.heading - 1].line : line;
  const plain = gapBetween(look, "text", below)!;
  return (split ? LTPOST + plain : Math.max(LTPOST + skip + own, plain)) - gapBetween(look, "float", below)! + boxBottom(look, "float");
}
/** Whether the caption stands above its table: a longtable has it inside, in front of its first row. */
const capOver = (table: ForeignTable) => !!table.caption && table.caption.from < (table.env === "longtable" ? table.rows[0]?.[0]?.from ?? table.spec.from : table.spec.from);
/** The sheets (page-sheets.ts) hear when the look was drawn anew, when a text changed, and move cards to another page. */
export const sheets: { drawn?: () => void; changed?: (view: EditorView) => void; push?: (part: PagePart) => number; off?: () => void } = {};
/** The distance of a card from the one above it. */
function space(index: number) {
  const part = parts[index], gap = gapOf(index);
  if (!part?.card || gap === null) return;
  if (part.picture) placePicture(index);
  if (part.bare) placeBare(index);
  const value = `${Math.round((gap * PT + (sheets.push?.(part) ?? 0)) * 1e8) / 1e8}px`;
  if (part.card.style.marginTop !== value) part.card.style.marginTop = value;
}
export const spacePart = (index: number) => { if (active && !crashed) space(index); };
/** \paragraph puts 3.25 ex above its title, in place of a smaller space a list or a formula leaves there; right behind a heading nothing. */
export const RUN_SPACE = 16.8;
const runAbove = (look: Look, part: PagePart, above: Kind, last: number) => FRONT.test(part.env ?? "") ? RUN_ABOVE : typeof above === "object" ? 0
  : Math.max(0, RUN_SPACE - (above === "text" || above === "float" ? 0 : isDisplay(above) ? underFormula(last) : gapBetween(look, above, "text")! - look.body.line - look.body.skip));
/** How deep a formula reaches under the baseline of its last line, pt. */
export const formulaLow = (index: number) => isRows(index) ? .3 * active!.look.body.line : Math.max(formulaSize(index)?.fall ?? 0, parts[index].kind === "equation" ? 3 : 0);
/** How far a table outside of a float reaches above and under the baseline of its line, pt: tabular puts its middle on the axis of formulas. */
export function bareBox(index: number): { rise: number; fall: number } {
  const table = parts[index].card?.querySelector("table"), high = table ? table.getBoundingClientRect().height / PT / pageZoom() : 0, axis = active!.look.body.size / 4;
  return { rise: high / 2 + axis, fall: high / 2 - axis };
}
/** Outside of center it begins where the paragraph does. */
function placeBare(index: number) {
  const { look } = active!, { card, env, joined, indented } = parts[index], around = arounds[index]!, quote = env === "Citát" ? look.lists.quote : 0;
  const flush = !!quote && !indented || !indented && (joined[0] || typeof around.above === "object" && around.above !== null || !!around.headed);
  card!.classList.toggle("pdf-bare", env !== "Na střed");
  card!.style.setProperty("--pdf-bare", px(quote + (flush ? 0 : indented ? quoteIndent(look) : look.body.indent)));
}
/** What such a table changes above and under itself. The distances of pdf-look.ts are those of lines; where two lines would touch, TeX sets them 1 pt apart. */
function bareShift(index: number, last: number, above: Kind | null, below: Kind | null): number {
  const { look } = active!, part = parts[index], over = parts[last];
  if (!part.bare && !over?.bare || above === null || below === null || marginOf(look, above, below) === NEW_PAGE_GAP) return 0;
  const heading = typeof above === "object" ? look.headings[above.heading - 1] : null, next = typeof below === "object" ? look.headings[below.heading - 1] : null, up = boxTop(look, "text");
  // Behind a heading of the thesis there is no \\baselineskip, see pictureLift().
  if (heading && look.id === "thesis") return up - 8.37;
  const line = next?.line ?? look.body.line, words = (over.view?.state.doc ?? over.model)?.lastChild?.textContent ?? "";
  const fall = over.bare ? bareBox(last).fall : heading ? DEEP.test(words) ? .1945 * heading.size : 0 : above === "float" ? 2.33 : fallAbove(index, last);
  const rise = part.bare ? bareBox(index).rise : next ? look.id === "thesis" ? .7 * next.line : .7 * next.size : part.kind === "text" ? reachOf(index, false).rise : up;
  return (over.bare ? boxBottom(look, above) : fall) - line + (line - fall - rise >= 0 ? line - fall - rise : 1) + (part.bare ? up : rise);
}
/** What a float changes that does not float freely: one with [H], and one inside a paragraph, under which \parskip is not taken away unless the paragraph goes on. */
function heldShift(index: number, last: number, look: Look, above: Kind | null, below: Kind | null): number {
  const part = parts[index], over = parts[last], gap = below && over?.kind === "float" && !over.bare ? marginOf(look, above, below) : NEW_PAGE_GAP;
  const long = !!over?.card?.classList.contains("pdf-long-table"); // underLong has all of it
  return (last >= 0 && part.kind === "float" && heldFloat(part) ? FIXED_ABOVE : 0)
    + (gap === NEW_PAGE_GAP || long ? 0 : heldFloat(over) ? fixedBelow(look, part.run ? { heading: look.headings.length } : below!) : over.tied && !(part.kind === "text" && part.joined[0]) ? look.body.skip : 0)
    // pdf-look.ts has a formula in a paragraph of its own above a float; behind a long line it leaves more.
    + (last >= 0 && part.kind === "float" && !part.bare && isDisplay(above) ? underFormula(last) - gapBetween(look, above, "text")! + look.body.line + look.body.skip : 0)
    // Without a caption it ends with the picture, which has no line under it.
    + (gap === NEW_PAGE_GAP || tables.has(over.card!) || over.card?.querySelector(".lab-cap") ? 0 : look.captions.strut ? 2.33 : 4.35);
}
const isLong = (p: PagePart | undefined) => p?.kind === "float" && !!p.card?.classList.contains("pdf-long-table");
/** What a part begins with. */
function firstOf(part: PagePart): Kind | null {
  const doc = part.view?.state.doc ?? part.model;
  return part.kind === "chip" ? null : part.kind === "text" && doc ? part.single ? { heading: part.single } : envKind(kindOf(doc.firstChild!), part.env) : envKind(part.bare ? "text" : part.kind as Kind, part.env);
}
/** How much farther under the long table above it a part is, pt, when the page has a footnote by then: longtable puts the notes back behind itself, and
 *  \addvspace finds no space there to join with its own. */
export function behindNotes(index: number): number {
  const last = visibleAbove(index), first = firstOf(parts[index]), look = active!.look;
  if (first === null || !isLong(parts[last]) || marginOf(look, "float", first) === NEW_PAGE_GAP) return 0;
  return underLong(look, first, true) - underLong(look, first, false) + (parts[index].run ? LTPOST : 0);
}
/** The same in pt, without what the sheets add; null for a part that has no place of its own. `last`: what stands above it, when the figures
 *  between them are somewhere else. */
export function gapOf(index: number, last = visibleAbove(index)): number | null {
  const part = parts[index], around = arounds[index], look = active!.look;
  if (!part?.card || !around) return null;
  const doc = part.view?.state.doc ?? part.model, first = firstOf(part);
  const start = !arounds.slice(0, index).some(Boolean), above = last === visibleAbove(index) ? around.above : arounds.find((a, i) => i > last && a)?.above ?? null;
  // The lines \\[…] moves apart are lines of one paragraph, in a centred text too.
  if (part.apart) return lengthOf(part.apart, 0)! + crowded(index, last);
  const long = last >= 0 && isLong(parts[last]), split = long && last !== visibleAbove(index);
  // The space above a long table begins where a heading ends, not under a descender.
  const shift = (start ? 0 : tableShift(part.bare ? null : part.card, true) + (typeof above === "object" && above && isLong(part) ? 2.33 : 0)) + (last >= 0 && first !== null && marginOf(look, above, first) !== NEW_PAGE_GAP ? long ? underLong(look, first, split) : tableShift(parts[last].bare ? null : parts[last].card, false) : 0) + (start ? 0 : bareShift(index, last, above, first));
  const formula = start || !first || above === null ? null : formulaGap(index, last, above, first);
  const run = part.run && above !== null ? runAbove(look, part, above, last) - (long && !split ? LTPOST : 0) : part.front && !part.wide && last >= 0 && FRONT.test(arounds[last]?.env ?? "") && !arounds[last]!.wide ? FRONT_ABOVE : 0;
  const inside = part.kind !== "text" || goesOnFrom(above, part.joined[0]) ? 0 : skipIn(doc?.firstChild, false);
  const under = last >= 0 && parts[last].kind === "text" && first !== null && marginOf(look, above, first) !== NEW_PAGE_GAP ? skipIn((parts[last].view?.state.doc ?? parts[last].model)?.lastChild, true) : 0;
  const picture = part.picture && !start ? pictureLift(index, last) : part.kind === "text" && typeof first !== "object" && !start ? crowded(index, last) : 0;
  const list = last >= 0 && above === "list" ? underList(look, (parts[last].view?.state.doc ?? parts[last].model)?.lastChild, first, !!part.joined[0] || !!flowOf(index).before) : 0;
  // Behind a heading a quotation has only the \parskip of its own paragraphs above it; the distances were measured with those of quote.
  const less = first === "quote" && part.indented && look.body.skip && typeof above === "object" && above ? quoteSkip(look, false) : 0;
  const narrow = start || part.kind !== "text" || part.run || first !== "text" ? 0 : frontSkip(look, part.env, part.wide);
  return shift + narrow + heldShift(index, last, look, above, first) + run + inside + under + picture + list - less + (part.skip ?? 0) + (start ? look.body.first - boxTop(look, "text") : first ? formula ?? (oneBlock(index, last) ? innerGap(look, above, first, part.indented) : null) ?? marginOf(look, above, first, flowOf(index)) : CHIP_GAP);
}

/** Behind a formula without a blank line the paragraph goes on: TeX sets a \\vspace there under its line. */
const goesOnFrom = (above: Kind | null, joined: boolean | undefined) => isDisplay(above) && !!joined;
/** By how much TeX may stretch or shrink the space above a card for \\medskip and the like, pt (for the sheets). `last`: the card above it. */
export function giveAt(index: number, last = visibleAbove(index)): number {
  const part = parts[index], docOf = (p: PagePart | undefined) => p?.kind === "text" ? p.view?.state.doc ?? p.model : null;
  return (part.give ?? 0) + skipIn(docOf(part)?.firstChild, false, giveOf) + skipIn(docOf(parts[last])?.lastChild, true, giveOf);
}

/** Draws again what no longer fits: a number after a compile, a heading added above, another look. `numbers`: only numbers may be
 *  others (this comes after every key), so when none of them is, nothing on the page moves and the sheets stay as they are. */
export const refreshLook = (numbers = false) => guarded(() => refresh(numbers), undefined);
function refresh(numbers: boolean) {
  // What failed is taken off by settle(), not drawn once more.
  if (active && crashed) return;
  let changed = !numbers;
  if (active) {
    warm(parts);
    fitAll();
    arounds = plan();
    dress();
    if (dressCaptions()) changed = true;
    if (literatureDrawn !== (literature?.key ?? "?")) { literatureDrawn = literature?.key ?? "?"; changed = true; }
  }
  for (const view of [...views]) {
    if (view.isDestroyed || !key.getState(view.state)) continue;
    const at = parts.findIndex(p => p.view === view), old = key.getState(view.state)!;
    if (old.version === (active?.version ?? 0) && !old.stale && active && !changedIn(old, view.state.doc, at < 0 ? captionAround(view) : arounds[at])) continue;
    if (!active && !old.version) continue;
    changed = true;
    view.dispatch(view.state.tr.setMeta(key, true).setMeta("addToHistory", false));
  }
  if (!active) return;
  if (dressEquations()) changed = true;
  dressMultlines();
  if (!changed) return;
  dressTables();
  dressFronts();
  parts.forEach((_, i) => space(i));
  sheets.drawn?.();
  document.dispatchEvent(new CustomEvent("page-look"));
}

// The numbers of the whole paper, counted from its text (page-numbers.ts): everything on the page and all that points to it
// takes them from here. A key counts again only the block it is in, and the paper only when that block changed its numbers.
let paperItems: RunItem[] = [], ownFor: string[] | null = null, own: Own | null = null, amsmath = false, cleanTexts: string[] = [], listing: ListStyle | null = null, lastMarks: NumberMark[][] = [], counted: Count | null = null, shownNumbers: ShownNumbers | null = null, literature: { count: Count; from: unknown; list: BibEntry[]; numbers: [string, string][] | null; key: string } | null = null, literatureDrawn = "", choose = chooser(), plannedFor = "";
let blockMarks = new WeakMap<object, { text: string; marks: NumberMark[] }>();
const markPool = new Map<string, NumberMark[]>(), NO_MARKS: NumberMark[] = [];
const marksIn = (of: object, text: string): NumberMark[] => {
  const old = blockMarks.get(of);
  return old?.text === text ? old.marks : keepMarks(of, text, marksOf(text, mask(text, noteRules.verbatim), own!, amsmath));
};
function keepMarks(of: object, text: string, found: NumberMark[]): NumberMark[] {
  let marks = NO_MARKS;
  if (found.length) { const name = JSON.stringify(found); if (markPool.size > 5000) markPool.clear(); marks = markPool.get(name) ?? found; markPool.set(name, marks); }
  blockMarks.set(of, { text, marks });
  return marks;
}
function countNow(): Count | null {
  // Right after another paper was opened, its page is not drawn yet.
  if (!active || crashed || !paperItems.length || !plannedFor.startsWith(root + "|")) return null;
  if (ownFor !== foundFor) {
    cleanTexts = foundFor.map(t => t.replace(/(^|[^\\])%[^\n]*/gu, "$1")); listing = listStyle(cleanTexts);
    const now = ownCommands(cleanTexts), ams = foundFor.some(t => /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\b(?:amsmath|mathtools)\b/u.test(t));
    if (!own || ams !== amsmath || !sameOwn(own, now)) { own = now; amsmath = ams; blockMarks = new WeakMap(); counted = null; }
    ownFor = foundFor;
  }
  const marks = paperItems.map(({ run: { block, model }, child }, i) => {
    if (child) return NO_MARKS;
    const doc = model && (bases[i]?.view?.state.doc ?? model);
    if (!doc) return marksIn(block, block.anchor.expected);
    const old = blockMarks.get(doc);
    if (old) return old.marks;
    const all: NumberMark[] = [];
    doc.forEach(node => { all.push(...blockMarks.get(node)?.marks ?? marksIn(node, encodeGroup(S.doc.create(null, node)))); });
    return keepMarks(doc, "", all);
  });
  if (counted && marks.length === lastMarks.length && marks.every((m, i) => m === lastMarks[i])) return counted;
  lastMarks = marks;
  return counted = countPaper(marks, own!, active.look.id === "thesis");
}
const sameOwn = (a: Own, b: Own) => { const text = (o: Own) => JSON.stringify([[...o.risky], [...o.forgets], [...o.opens], [...o.theorems], o.always, o.tabularxBreaks, o.caption, o.nocite, o.named]); return text(a) === text(b); };
/** The numbers to show: those of the last compile, and where the text changed since or there was none, the counted ones. */
export function paperNumbers(aux: AuxNumbers | null, state: NumberState): AuxNumbers | null {
  const count = guarded(countNow, null);
  const all = allSources(), from = all && all[0];
  if (!count?.cites || !all) literature = null;
  else if (literature?.count !== count || literature.from !== from) {
    const list = printed(count.cites, all), key = list.map(e => e.key).join("|");
    // BibTeX reads the citations of a caption already in the list of figures.
    literature = { count, from, list, key, numbers: listing && !(listing.bibtex && count.moving) ? numberSources(count.cites, all, listing) : null };
  }
  shownNumbers = count && choose(count, aux, state, literature?.numbers ?? null);
  return shownNumbers?.aux ?? aux;
}
/** The pages before the text of a thesis. `pagesOf`: how many has a PDF of the school, when it is known. */
export const lookFront = (pagesOf: (pdf: string) => number | null) => frontPages(cleanTexts.length ? cleanTexts : foundFor, pagesOf);
/** What tells the pages of the template from those of the text in a PDF. */
export function lookHints(): PaperHints {
  // How many pages a thesis has in front of its text is only counted from its options (lookFront), and the PDF knows it better.
  const { id } = active!.look, texts = cleanTexts.length ? cleanTexts : foundFor, front = id === "thesis" ? undefined : id === "semester" || texts.some(t => /\\documentclass\s*\[(?:[^\]]*,)?\s*titlepage\s*[,\]]/u.test(t)) ? 1 : 0;
  return { front, lists: listNames(texts), sources: sourceTitles(allSources() ?? []) };
}
const literatureTexts = new Map<string, PMNode>();
/** The list of literature line by line, before a PDF shows it: nothing when no source is cited, null when that is not known. */
export function lookLiterature(look: Look): FlowItem[] | null {
  if (!literature || !listing || (allSources()?.length ?? 0) === 0) return null;
  const thesis = look.id === "thesis", size = look.body.size, line = look.body.line, width = look.page.textWidth - (thesis ? 2.05 : 1.95) * size, out: FlowItem[] = [];
  // Without a citation nobody runs BibTeX, so there is not even its heading.
  if (!literature.list.length && (!listing.bibtex || !literature.count.cites?.length)) return [];
  out.push(thesis ? { kind: "box", before: 0, height: 136.3, forced: true } : { kind: "heading", before: 29.5, height: 16.2 });
  literature.list.forEach((e, n) => {
    const text = sourceText(e, 0, listing!.bibtex).replace(/^\[0\] /u, "");
    let node = literatureTexts.get(text);
    if (!node) { if (literatureTexts.size > 2000) literatureTexts.clear(); literatureTexts.set(text, node = S.paragraph.create(null, wordSchema.text(text))); }
    const count = entryLines(node, width, look);
    // BibTeX sets a usual list, whose spaces TeX pulls together when the last source would not fit on the page.
    const glue = !thesis && n ? glueOf({ role: "item" }, { role: "item" }, "semester") : {};
    for (let i = 0; i < count; i++) out.push({ kind: "line", before: i ? 0 : n ? thesis ? 4.67 : 10 : thesis ? 0 : 18.3, height: line, first: !i, last: i === count - 1, ...i ? {} : glue });
  });
  return out;
}
/** The numbers of the figures and tables, or of the formulas, of one card; null when it shows other ones than its source has. */
const numbersOfCard = (index: number, kind: "floats" | "equations", count: number): (string | null)[] | null => {
  const own: Numbered[] | undefined = shownNumbers?.count.parts[index]?.[kind];
  return own?.length === count ? own.map(n => shownNumbers!.things.get(n) ?? null) : null;
};
/** How many pages it has in a thesis, where it begins on a page of its own; null when the sources are not known. */
export function literaturePages(look: Look): number | null {
  const lines = lookLiterature(look);
  return lines && (lines.length ? paginate(lines, look.page.textHeight).length : 0);
}
/** "Obrázek: …" of a figure inside a text, with the place of its number. */
function numbered(label: string): (string | HTMLElement)[] {
  const [, name, rest] = /^(Obrázek|Tabulka)([^]*)$/u.exec(label) ?? [];
  if (!name) return [label];
  const number = document.createElement("span");
  number.className = "pdf-live-num";
  return [name, number, rest];
}
/** Numbers of figures and tables the last compile does not know. */
function dressCaptions(): boolean {
  let changed = false;
  bases.forEach((p, i) => {
    const own = [...p.card?.querySelectorAll<HTMLElement>(p.kind === "text" ? ".pdf-live-num" : ".lab-cap:not(.lab-cap-part)>.lab-cap-num") ?? []], numbers = own.length ? numbersOfCard(i, "floats", own.length) : null;
    own.forEach((at, k) => {
      const live = numbers?.[k] ?? null;
      if ((at.dataset.live ?? null) === live) return;
      if (live === null) delete at.dataset.live; else at.dataset.live = live;
      changed = true;
    });
  });
  return changed;
}
const tocLines = new WeakMap<PMNode, { key: string; count: number }>();
/** How many lines a text takes in the contents or in a list; TeX breaks it as a paragraph there. */
function entryLines(node: PMNode, width: number, look: Look): number {
  const key = active!.version + "|" + width, old = tocLines.get(node);
  if (old?.key === key) return old.count;
  const text = S.paragraph.createChecked(null, node.content.cut(0)), laid = lay(text, { width, indent: 0, justify: true, base: body(look), loose: true, notes: 0 }, look).laid;
  const count = laid?.lines.length || Math.max(1, Math.ceil(node.textContent.length * .5 * look.body.size / width));
  tocLines.set(node, { key, count });
  return count;
}
/**
 * How many pages the contents and the lists `kinds` will take, before a compile says it: one line for every heading and
 * caption, broken as in the paper, with the distances of the class (report: a chapter 12 pt above, a list 10 pt between
 * chapters; article: a section 12 pt above). Measured on the compiled templates. `rest`: how much the last page has, pt.
 */
export function listPages(kinds: readonly Made[], look: Look): { pages: number[]; rest: number } {
  const thesis = look.id === "thesis", em = look.body.size, line = look.body.line, items: FlowItem[] = [], from: number[] = [];
  const depth = Number(foundFor.map(t => /\\setcounter\s*\{tocdepth\}\s*\{(-?\d)\}/u.exec(t)?.[1]).find(d => d !== undefined) ?? (thesis ? 2 : 3)) + (thesis ? 1 : 0);
  // Where the number of every level begins and what it takes (\l@section and the others).
  const left = thesis ? [1.5, 3.8, 7] : [1.5, 3.8, 7, 10], room = (level: number) => look.page.textWidth - (left[Math.min(level, left.length) - 1] + 2.55) * em;
  const entry = (count: number, above: number) => { for (let i = 0; i < count; i++) items.push({ kind: "line", before: i ? 0 : above + look.body.skip, height: line, first: !i, last: i === count - 1 }); };
  for (const kind of kinds) {
    from.push(items.length);
    // The heading of a chapter or of a section, down to the first entry.
    items.push(thesis ? { kind: "box", before: 0, height: 133.9, forced: true } : { kind: "heading", before: 0, height: 16.2 });
    if (kind === "contents") parts.forEach((p, i) => {
      const doc = p.kind === "text" ? p.view?.state.doc ?? p.model : null;
      if (p.source?.includes("{abbrList}")) entry(1, 0);
      if (!doc) return;
      let n = 0;
      doc.forEach(child => {
        const level = p.single || (child.type === S.heading ? child.attrs.level as number : 0);
        if (!level || !arounds[i]?.numbers[n++] || level > depth) return;
        entry(entryLines(child, room(level), look), level > 1 ? 0 : 12);
      });
    });
    else {
      let chapter = false;
      parts.forEach(p => {
        const doc = p.kind === "text" ? p.view?.state.doc ?? p.model : null;
        if (doc && thesis) { if (p.single === 1 || doc.childCount && doc.firstChild!.type === S.heading && doc.firstChild!.attrs.level === 1) chapter = true; return; }
        if (!p.floats?.includes(kind === "figures" ? "figure" : "table")) return;
        for (const cap of p.card?.querySelectorAll(".lab-cap:not(.lab-cap-part)") ?? []) if (cap.classList.contains("lab-cap-table") === (kind === "tables")) {
          const view = [...views].find(v => cap.contains(v.dom)), text = view?.state.doc.firstChild;
          entry(text ? entryLines(text, look.page.textWidth - 6.35 * em, look) : 1, chapter ? 10 : 0);
          chapter = false;
        }
      });
    }
  }
  if (!items.length) return { pages: [], rest: 0 };
  const starts = paginate(items, look.page.textHeight), rest = items.slice(starts[starts.length - 1]).reduce((sum, item, i) => sum + (i ? item.before : 0) + item.height, 0);
  return { rest, pages: !thesis ? [starts.length] : from.map((at, k) => starts.filter(s => s >= at && s < (from[k + 1] ?? items.length)).length) };
}

/** How many numbers of formulas a piece of LaTeX inside a text takes. */
let takenBy: { own: Own | null; amsmath: boolean; known: Map<string, number> } = { own: null, amsmath: false, known: new Map() };
function numbersTaken(source: string): number {
  if (!own || !/\\begin\s*\{/u.test(source)) return 0;
  if (takenBy.own !== own || takenBy.amsmath !== amsmath || takenBy.known.size > 2000) takenBy = { own, amsmath, known: new Map() };
  let count = takenBy.known.get(source);
  if (count === undefined) takenBy.known.set(source, count = marksOf(source, mask(source, noteRules.verbatim), own, amsmath).filter(m => m.t === "step" && m.c === "equation").length);
  return count;
}
/** Numbers of the formulas without a \label (the formulas of the app and those of the author). */
function dressEquations(): boolean {
  let changed = false;
  bases.forEach((p, i) => {
    if (p.kind === "text") {
      if (!p.card?.querySelector(".lab-raw:is(.pdf-numbered,.pdf-rows)")) return;
      // Formulas of more lines stand among them as a box; the numbers they take are counted all the same.
      const own = [...p.card.querySelectorAll<HTMLElement>(".lab-raw")].map(box => ({ box, count: numbersTaken(box.dataset.source ?? "") })), numbers = numbersOfCard(i, "equations", own.reduce((sum, o) => sum + o.count, 0));
      let at = 0;
      for (const { box, count } of own) {
        const rows = box.matches(".pdf-rows"), live = numbers && (rows || count === 1) ? numbers.slice(at, at + count).map(n => n ?? "?").join("|") : "?";
        at += count;
        if (!rows && !box.matches(".pdf-numbered") || box.dataset.live === live) continue;
        box.dataset.live = live;
        if (!rows) continue;
        box.innerHTML = drawMath(rowsTex(box.dataset.source!, live)!, true); fitFormula(box.querySelector(".katex")!, mathOf(active!));
      }
      return;
    }
    const rows: { box: HTMLElement; count: number }[] = [];
    for (const box of p.card?.querySelectorAll<HTMLElement>(".lab-eq.numbered,.lab-eq-rows") ?? []) {
      // The formula of a protected paragraph is no target the app knows; its \label has the number of the last compile.
      if (box.dataset.label) { const number = labels.get(box.dataset.label) ?? "?"; box.dataset.num = number; box.dataset.number = number === "?" ? "new" : "old"; }
      rows.push({ box, count: box.matches(".lab-eq-rows") ? numberedRows(box).length : 1 });
    }
    if (!rows.length) return;
    const numbers = numbersOfCard(i, "equations", rows.reduce((sum, r) => sum + r.count, 0));
    let at = 0;
    for (const { box, count } of rows) {
      const live = numbers?.slice(at, at += count).map(n => n ?? "?").join("|") ?? "?";
      if (box.dataset.live === live) continue;
      box.dataset.live = live; changed = true;
      if (box.matches(".lab-eq-rows")) redrawRows(box);
    }
  });
  return changed;
}
/** multline: the first row at the left, the last one with the number at the right, both 10 pt (\multlinegap) from the edge. KaTeX centres them
 *  all; how far each one goes is measured once after it was drawn, and only page-look.css uses it, so the old page stays as it is. */
function dressMultlines() {
  const zoom = pageZoom(), gap = 10 * PT;
  for (const { card } of parts) for (const box of card?.querySelectorAll<HTMLElement>(".lab-eq[data-env^=multline]") ?? []) {
    const rows = [...box.querySelectorAll<HTMLElement>(".mtable .vlist-r:first-child>.vlist>span")].filter(r => r.closest(".mtable")!.parentElement!.closest(".mtable") === null && r.querySelector(":scope>.mord"));
    const first = rows[0], last = rows[rows.length - 1], tag = box.querySelector<HTMLElement>(".katex-tag"), edge = box.getBoundingClientRect();
    if (rows.length < 2 || first.dataset.moved === String(active!.version) || !edge.width) continue;
    for (const e of [first, last, tag]) e?.style.removeProperty("--pdf-move");
    const row = (r: HTMLElement) => r.querySelector(":scope>.mord")!.getBoundingClientRect(), number = tag?.getBoundingClientRect().width ?? 0;
    first.style.setProperty("--pdf-move", `${gap - (row(first).left - edge.left) / zoom}px`);
    last.style.setProperty("--pdf-move", `${(edge.right - number - row(last).right) / zoom - gap}px`);
    first.dataset.moved = last.dataset.moved = String(active!.version);
    if (tag) tag.style.setProperty("--pdf-move", `${(baseline(last.querySelector(":scope>.mord")!) - baseline(tag.querySelector(".mord") ?? tag)) / zoom}px`);
  }
}
function baseline(e: Element): number {
  const mark = document.createElement("span");
  mark.style.cssText = "display:inline-block;width:0;height:0";
  e.prepend(mark);
  const { bottom } = mark.getBoundingClientRect();
  mark.remove();
  return bottom;
}
function undressEquations() {
  for (const { card } of parts) for (const box of card?.querySelectorAll<HTMLElement>("[data-live]") ?? []) { delete box.dataset.live; if (box.matches(".lab-eq-rows")) redrawRows(box); }
}
/** Names of the front parts and what hangs in the margin: only attributes of the cards, page-look.css draws them. */
function dressFronts() {
  const thesis = active!.look.id === "thesis";
  for (const p of parts) if (p.card) {
    p.card.classList.toggle("pdf-hang", !!p.hang);
    p.card.classList.toggle("pdf-note-text", !!p.note);
    if (p.note) { const at = p.note.indexOf("{"), no = /\[([^\]]*)\]/u.exec(p.note.slice(0, at))?.[1]; p.card.dataset.source = "\\footnote" + p.note.trimEnd().slice(at); if (no !== undefined) p.card.dataset.no = no.trim(); }
    const front = thesis ? p.front : undefined;
    p.card.classList.toggle("pdf-front", !!front);
    p.card.classList.toggle("pdf-wide-front", !!front && !!p.wide);
    if (front) { p.card.dataset.frontName = front.name; if (front.title) p.card.dataset.frontTitle = front.title; }
  }
}
function undressFronts() {
  for (const { card } of parts) if (card) { if (card.classList.contains("pdf-note-text")) { delete card.dataset.source; delete card.dataset.no; } card.classList.remove("pdf-hang", "pdf-note-text", "pdf-front", "pdf-wide-front"); card.style.removeProperty("--pdf-top"); delete card.dataset.frontName; delete card.dataset.frontTitle; }
}

// ------------------------------------------------------------------------------------------------ what stands on a line
type Base = { style: FontStyle; size: number };
const body = (look: Look): Base => ({ style: {}, size: look.body.size });
/** \small, \large… in a class of 12 pt, the only one with a look here. */
export const SIZES: Record<SizeName, number> = { tiny: 6, scriptsize: 8, footnotesize: 10, small: 10.95, large: 14.4, Large: 17.28, LARGE: 20.74, huge: 24.88, Huge: 24.88 };
/** \baselineskip of the same (size12.clo). */
export const SIZE_LINES: Record<SizeName, number> = { tiny: 7, scriptsize: 9.5, footnotesize: 12, small: 13.6, large: 18, Large: 22, LARGE: 25, huge: 30, Huge: 30 };
/** Captions of the parts of a figure are smaller. */
const partBase = (look: Look): Base => ({ style: {}, size: look.captions.part?.size ?? look.body.size });
const headingBase = (look: Look, level: number): Base => { const h = look.headings[level - 1]; return { style: { family: h.font.startsWith("lmsans") ? "sans" : "roman", bold: true }, size: h.size }; };
const extra = new Set<string>();
/** The style of a text with these formats; a font that only now is needed is read and the page set again. */
function styleOf(look: Look, base: Base) {
  return (marks: readonly Mark[]): TextStyle => {
    const has = (name: string) => marks.some(m => m.type.name === name), slant = marks.find(m => m.type.name === "italic"), small = has("sup") || has("sub"), size = small ? look.script.size : base.size;
    const mono = has("mono") || base.style.family === "mono", file = small ? look.script.font : fontOf({ ...base.style, ...mono ? { family: "mono" } : {}, bold: base.style.bold || has("bold"), italic: slant ? !(base.style.italic && slant.attrs.command === "emph") : base.style.italic, caps: has("smallcaps") }, size);
    if (fonts.get(file) !== "ready" && !extra.has(file)) {
      extra.add(file);
      void loadFont(file).then(() => { if (active) { active = { ...active, version: ++version }; refreshLook(); } }, () => {});
    }
    return { style: styleName({ file, size }), mono, solid: small || has("underline") };
  };
}

/** How this paper sets formulas (page-math.ts); a new one with every new state of the look. */
let mathFont: { of: Assets; font: MathFont } | null = null;
function mathOf(now: Assets): MathFont {
  if (mathFont?.of === now) return mathFont.font;
  const { look, metrics } = now, { body, script } = look, tex = look.engine === "pdftex", files = [fontOf({}, body.size), script.font], styles = [styleName({ file: files[0], size: body.size }), styleName({ file: script.font, size: script.size })];
  const correction = (word: string, style: string) => metrics.italic?.(word, style) ?? 0, [bold, slant] = [{ bold: true }, { italic: true }].map(s => styleName({ file: fontOf(s, body.size), size: body.size }));
  const font: MathFont = { big: look.bigSigns ?? 10, tex, faces: files.map(familyName), space: metrics.space(styles[0]).width, quad: tex ? 11.75 : 12,
    drawn: (letter, level) => now.drawn(letter, styles[level]), width: (word, level) => metrics.width(word, styles[level]), correction: (word, level) => correction(word, styles[level]),
    slant: familyName(fontOfStyle(slant).file), slanted: (word, corrected) => tex ? metrics.width(word, slant) + (corrected ? correction(word, slant) : 0) : [...word].reduce((sum, c) => sum + metrics.width(c, slant), 0), drawnSlant: letter => now.drawn(letter, slant),
    ...tex ? { bold: (word: string, corrected: boolean) => metrics.width(word, bold) + (corrected ? correction(word, bold) : 0) } : {} };
  mathFont = { of: now, font };
  return font;
}
/** How far the spaces of a formula stretch or shrink with their line. */
const stretched = (glue: number, size: number): [string, string][] => {
  const space = active!.metrics.space(styleName({ file: fontOf({}, size), size }));
  return [["--pdf-rel", px(Math.max(0, glue) * size * 5 / 18)], ["--pdf-bin", px(glue * size / (glue > 0 ? 9 : 4.5))], ["--pdf-word", px(glue * (glue > 0 ? space.stretch : space.shrink))]];
};
/** The formulas of the page that were drawn without the look, or for another paper. */
function fitAll() { if (active && paper) for (const e of paper.querySelectorAll(":is(.lab-math,.lab-raw.pdf-math) .katex")) fitFormula(e, mathOf(active)); }
/** `rise`, `fall`: above and under the baseline, pt. `room`: height and depth of the pieces between the places where a line may end, as TeX has them. */
type Size = { width: number; stretch: number; shrink: number; breaks: AtomBreak[]; cuts: Cut[]; rise?: number; fall?: number; room?: [number, number][] };
const measured = new Map<string, Size | null>();
/** What they hold for: the units, and the look, because another paper sets the same formula with other letters and big signs. */
let measuredFor = -1, measuredLook: Look | null = null;
/** Widths of formulas, read from the drawn KaTeX: all that are new at once, so the page is laid out once for them. */
function measure(all: string[]) {
  const look = active?.look ?? null;
  if (measuredFor !== unitsVersion || measuredLook !== look) { measured.clear(); measuredFor = unitsVersion; measuredLook = look; }
  const news = [...new Set(all)].filter(tex => !measured.has(tex));
  if (!news.length || !paper) return;
  const host = document.createElement("div");
  host.style.zoom = String(1 / uiZoom());
  host.className = HOST;
  host.setAttribute("aria-hidden", "true");
  // Drawn eight times larger: the browser rounds every box to 1/64 px, which a formula of twenty letters would feel.
  host.style.fontSize = px(8 * (active?.look.body.size ?? 12));
  const boxes = news.map(tex => { const box = document.createElement("span"); box.innerHTML = drawMath(tex); const drawn = box.querySelector(".katex"); if (drawn && active) fitFormula(drawn, mathOf(active)); host.append(box); return box; });
  document.body.append(host);
  const em = active?.look.body.size ?? 12, blank = active && { ...active.metrics.space(styleName({ file: fontOf({}, em), size: em })), penalty: Infinity };
  news.forEach((tex, i) => {
    const box = boxes[i].getBoundingClientRect(), width = box.width / PT / 8;
    if (!(width > 0) && tex.trim()) { measured.set(tex, null); return; }
    // The outer spaces around relations and operators stretch with the line, and TeX may end the line behind them.
    const struts = [...boxes[i].querySelectorAll<HTMLElement>(".katex-html>.katex-base>.katex-strut")].map(s => [parseFloat(s.style.height) || 0, parseFloat(s.style.verticalAlign) || 0]);
    const size: Size = { width, stretch: 0, shrink: 0, breaks: [], cuts: [], rise: Math.max(0, ...struts.map(([height, low]) => height + low)) * .98 * em, fall: Math.max(0, ...struts.map(([, low]) => -low)) * .98 * em }, bases = [...boxes[i].querySelectorAll<HTMLElement>(".katex-html>.katex-base")];
    const glue = (space: Element) => {
      const w = parseFloat((space as HTMLElement).style.marginRight);
      if (Math.abs(w - 0.2778) < 0.001) return { width: em * 5 / 18, stretch: em * 5 / 18, shrink: 0, penalty: 500 };
      if (Math.abs(w - 0.2222) < 0.001) return { width: em * 2 / 9, stretch: em / 9, shrink: em * 2 / 9, penalty: 700 };
      // `~` and `\ ` in a formula are the spaces of the text, but no line ends there.
      return space.textContent === "\u00a0" ? blank : null;
    };
    bases.forEach((base, b) => {
      const spaces = [...base.children].filter(c => c.classList.contains("mspace")).map(glue), last = base.lastElementChild?.classList.contains("mspace") ? spaces[spaces.length - 1] : null;
      for (const s of spaces) if (s && s !== last) { size.stretch += s.stretch; size.shrink += s.shrink; }
      if (last && b < bases.length - 1) {
        size.breaks.push({ width: (base.getBoundingClientRect().right - box.left) / PT / 8 - last.width, stretch: size.stretch, shrink: size.shrink, skip: { width: last.width, stretch: last.stretch, shrink: last.shrink }, penalty: last.penalty });
        size.cuts.push({ at: b + 1, cls: "base" });
        size.stretch += last.stretch; size.shrink += last.shrink;
      }
    });
    if (active) size.room = roomOf(mathTree(tex), active.look.bigSigns ?? 10, active.look.engine === "pdftex");
    measured.set(tex, size);
  });
  host.remove();
}
/** What the lines are counted with for one formula (for the tests). */
export const mathSize = (tex: string): Size | null => { measure([tex]); return measured.get(tex) ?? null; };
/** Measures the formulas of the whole page in one go. */
function warm(all: PagePart[]) {
  const texs: string[] = [];
  for (const p of all) (p.view?.state.doc ?? p.model)?.descendants(n => { if (n.type === S.math) texs.push(n.attrs.tex as string); else if (n.type === S.raw) { const value = unitsFormula(n.attrs.source as string); if (value) texs.push(value); } });
  measure(texs);
}

const ZERO = /^(?:\\(?:FloatBarrier|label|index|noindent|phantomsection|protect|relax|nobreak|glsadd|smallskip|medskip|bigskip|markright|markboth|pagebreak|nopagebreak|enlargethispage|vspace|hypertarget|todo|protect|leavevmode)(?![A-Za-z@])|\{\}$|\\[-/@!]$)/u;
const SIGNS: Record<string, string> = { textbackslash: "\\", textasciitilde: "~", textasciicircum: "^", S: "§", textsection: "§", textdegree: "°", copyright: "©", textcopyright: "©", textregistered: "®", texttrademark: "™", textperthousand: "‰", textless: "<", textgreater: ">", textbar: "|", textendash: "–", textemdash: "—" };
const THIN: Record<string, number> = { "\\,": 1 / 6, "\\thinspace": 1 / 6, "\\:": 2 / 9, "\\>": 2 / 9, "\\;": 5 / 18, "\\quad": 1, "\\qquad": 2, "\\enspace": 0.5 };
let labels = new Map<string, string>(), places = new Map<string, { page: string; name: string }>();
/** Numbers of the last compile for references with labels of the author's own names. */
export function setRawNumbers(known: Map<string, string>, captions: [string, string, string][] = [], where: [string, string, string][] = []) {
  labels = known;
  places = new Map(where.map(([id, page, anchor]) => [id, { page, name: anchor.split(".")[0] }]));
  listed = new Map();
  for (const [list, tex, number] of captions) { const at = list + "|" + captionKey(tex); listed.set(at, [...listed.get(at) ?? [], number]); }
}
/** Numbers of figures and tables by the text of their caption, for those without a \label; the same caption twice has two, in order. */
let listed = new Map<string, string[]>();
const captionAt = (cap: Element, tex: string) => (cap.classList.contains("lab-cap-table") ? "table|" : "figure|") + captionKey(tex);
/** The number of a caption without a \label: of several with the same text the one that comes in the same order. */
function listedNumber(cap: Element, tex: string): string | undefined {
  const at = captionAt(cap, tex), all = listed.get(at);
  if (!all || all.length < 2) return all?.[0];
  const texOf = (c: Element) => { const own = [...views].find(v => c.contains(v.dom)); return own ? sourceOf(own.state.doc) : c.querySelector(".lab-cap-text")?.textContent ?? ""; };
  const same = [...document.querySelectorAll("#lab-blocks .lab-cap")].filter(c => c === cap || captionAt(c, texOf(c)) === at);
  return same.length === all.length ? all[same.indexOf(cap)] : undefined;
}
/** The number of such a reference, for a piece that ProseMirror draws again between two compiles. */
export const rawNumber = (label: string): string | undefined => labels.get(label);
/** `text`: what the page shows in place of the label of the app; `ink`: which characters of it have the colour of links. */
type Shown = { parts: AtomPart[] | null; shot?: Shot; thumb?: string; grid?: string; cls?: string; space?: number; text?: string; tex?: string; rows?: string; ink?: [number, number][]; color?: string };
/** Sizes of \small and \footnotesize in a paper of 12 pt. */
const CODE_SIZE: Record<string, number> = { small: SIZES.small, footnotesize: SIZES.footnotesize };
const ADDRESS = /^\\(?:url|nolinkurl)\s*\{/u, REF = /^\\(page|eq|auto)?ref\{([^{}]+)\}$/u;
/** What \autoref writes before the number; hyperref has no Czech names, so they are English until the paper sets its own. */
const AUTO: Record<string, string> = { equation: "Equation", figure: "Figure", table: "Table", appendix: "Appendix", part: "Part", chapter: "chapter", section: "section", subsection: "subsection", subsubsection: "subsubsection", paragraph: "paragraph", Item: "item", theorem: "Theorem" };
function refText(kind: string | undefined, label: string): string {
  const number = labels.get(label), place = places.get(label);
  if (kind === "page") return place?.page || "?";
  if (number === undefined) return label;
  if (kind === "eq") return `(${number})`;
  if (kind !== "auto" || !place?.name) return number;
  for (const text of foundFor) { const own = new RegExp(`\\\\${place.name}autorefname\\}?\\s*\\{([^{}]*)\\}`, "u").exec(text); if (own) return `${plainText(own[1])}\u00a0${number}`; }
  return AUTO[place.name] ? `${AUTO[place.name]}\u00a0${number}` : number;
}
/** Colours of the xcolor package, which are not those of CSS. */
const COLORS: Record<string, string> = { red: "#f00", green: "#0f0", blue: "#00f", cyan: "#0ff", magenta: "#f0f", yellow: "#ff0", black: "#000", white: "#fff", gray: "#808080", darkgray: "#404040", lightgray: "#bfbfbf", brown: "#bf8040", lime: "#bfff00", olive: "#808000", orange: "#ff8000", pink: "#ffbfbf", purple: "#bf0040", teal: "#008080", violet: "#800080" };
type Dress = { show?: string; tex?: string; rows?: string; ink?: string; cut?: string; turn?: string; shot?: string; thumb?: string; grid?: string; room?: string };
/** Draws an atom as the look says: its text, colours, and the ends of lines inside it. They are again only spans in its own
 *  element, the document does not know of them. `plain` gives the text it has without the look. */
export const dressAtom = (dom: HTMLElement, decorations: readonly Decoration[], plain?: () => string) => guarded(() => dressOf(dom, decorations, plain), undefined);
function dressOf(dom: HTMLElement, decorations: readonly Decoration[], plain?: () => string) {
  const formula = active && dom.classList.contains("lab-math") ? dom.querySelector(".katex") : null;
  if (formula) fitFormula(formula, mathOf(active!));
  const dress: Dress = Object.assign({}, ...decorations.map(d => d.spec as Dress)), was = dressed.get(dom);
  if (!was && dress.show === undefined && !dress.tex && !dress.ink && !dress.cut && !dress.turn && !dress.shot && dress.thumb === undefined && !dress.grid && !dress.room) return;
  if (dress.shot) { if (was?.shot !== dress.shot) dom.replaceChildren(...preview(dress.shot, { root: () => null, mainDir: () => null, graphicsPaths: () => [], ...lockedPictures.host?.() })); dressed.set(dom, dress); return; }
  if (dress.thumb !== undefined) {
    // A figure in an item: a small picture with its caption beside the text.
    if (was?.thumb !== dress.thumb || was.show !== dress.show) dom.replaceChildren(...dress.thumb ? preview(dress.thumb, { root: () => null, mainDir: () => null, graphicsPaths: () => [], ...lockedPictures.host?.() }) : [], ...numbered(dress.show ?? ""));
    dressed.set(dom, dress); return;
  }
  if (dress.grid) {
    // The look may have changed under the same source: the table of now is another box then.
    const grid = gridIn(S.raw.create({ source: dress.grid }));
    if (grid && drawnGrids.get(dom) !== grid) { dom.replaceChildren(grid.box.cloneNode(true)); drawnGrids.set(dom, grid); }
    dressed.set(dom, dress); return;
  }
  drawnGrids.delete(dom);
  dom.querySelectorAll<HTMLElement>(".pdf-cut").forEach(e => e.replaceWith(...e.childNodes));
  dom.querySelectorAll<HTMLElement>(".katex-html>.katex-base").forEach(b => { b.style.removeProperty("--pdf-rel"); b.style.removeProperty("--pdf-bin"); b.style.removeProperty("--pdf-word"); b.style.removeProperty("--pdf-up"); b.style.removeProperty("--pdf-down"); });
  dom.normalize();
  if (dress.tex) { if (was?.tex !== dress.tex || was.rows !== dress.rows) dom.innerHTML = dress.rows ? drawMath(rowsTex(dress.rows, dom.dataset.live ?? "")!, true) : drawMath(dress.tex); const drawn = dom.querySelector(".katex"); if (active && drawn) fitFormula(drawn, mathOf(active)); }
  else if (plain) { const text = dress.show ?? plain(); if (dom.textContent !== text) dom.textContent = text; }
  if (dress.show === undefined && !dress.tex && !dress.ink && !dress.cut && !dress.room) dressed.delete(dom); else dressed.set(dom, dress);
  for (const [from, to] of JSON.parse(dress.ink ?? "[]") as [number, number][]) wrap(dom, from, to, "pdf-ink");
  const bases = [...dom.querySelectorAll<HTMLElement>(".katex-html>.katex-base")], cut = dress.cut ? JSON.parse(dress.cut) as AtomCuts : null;
  if (dress.room) (JSON.parse(dress.room) as [number, number][]).forEach(([up, down], i) => {
    for (const base of bases.slice(cut?.cuts[i - 1]?.at ?? 0, cut?.cuts[i]?.at)) {
      const strut = base.querySelector<HTMLElement>(":scope>.katex-strut")?.style, deep = -(parseFloat(strut?.verticalAlign ?? "") || 0), high = (parseFloat(strut?.height ?? "") || 0) - deep;
      base.style.setProperty("--pdf-up", px(up - high * EM)); base.style.setProperty("--pdf-down", px(down - deep * EM));
    }
  });
  if (!cut) return;
  const { cuts, spacing, glue } = cut;
  spacing.forEach((space, i) => {
    const from = cuts[i - 1]?.at ?? 0, cut = cuts[i];
    if (!bases.length) {
      wrap(dom, from, cut?.at ?? Infinity, "", `word-spacing:${px(space)}`);
      if (cut) wrap(dom, cut.at - 1, cut.at, cut.cls);
      return;
    }
    const size = active?.look.body.size ?? 12;
    for (const base of bases.slice(from, cut?.at)) for (const [name, value] of stretched(glue[i], size)) base.style.setProperty(name, value);
    if (cut) bases[cut.at - 1]?.after(Object.assign(document.createElement("span"), { className: "pdf-cut pdf-b" }));
  });
  // The line behind this cut opens a sheet: the gap hangs in the line above it, before its last space (page-sheets.ts, gapPlace).
  const [n, gap] = dress.turn?.split("|").map(Number) ?? [], turn = cuts[n];
  if (!turn) return;
  if (!bases.length) {
    const above = (dom.textContent ?? "").slice(0, turn.at), space = above.search(/\s\S*$/u), at = space > (cuts[n - 1]?.at ?? -1) ? space : turn.at - 1;
    wrap(dom, at, at + 1, "pdf-turn", `--pdf-gap:${gap}px`);
    return;
  }
  const at = Object.assign(document.createElement("span"), { className: "pdf-cut pdf-turn" });
  at.style.setProperty("--pdf-gap", `${gap}px`);
  bases[turn.at - 1]?.after(at);
}
const dressed = new WeakMap<HTMLElement, Dress>(), drawnGrids = new WeakMap<HTMLElement, Grid>();
function wrap(dom: HTMLElement, from: number, to: number, cls: string, style = "") {
  const walk = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT), all: Text[] = [];
  while (walk.nextNode()) all.push(walk.currentNode as Text);
  let at = 0;
  for (const node of all) {
    const start = Math.max(from - at, 0), end = Math.min(to - at, node.length);
    at += node.length;
    if (start >= end) continue;
    const part = start ? node.splitText(start) : node, span = document.createElement("span");
    if (end - start < part.length) part.splitText(end - start);
    span.className = `pdf-cut ${cls}`.trim();
    if (style) span.style.cssText = style;
    part.replaceWith(span); span.append(part);
  }
}
/** Notes with LaTeX in them count as notes only while the look shows their marks. */
export const noteMarks = (blocks: HTMLElement) => [...blocks.querySelectorAll<HTMLElement>(active ? "sup.lab-fn:not(.lab-fn-lost),.lab-raw.pdf-foot:not(.pdf-foot-mark),.pdf-note-text" : "sup.lab-fn")];
/** The text of a footnote in the editor, null for any other piece. */
export const noteOf = (node: PMNode): string | null => node.type === S.footnote ? String(node.attrs.text) : isNote(node) || node.type === S.raw && NOTE_UNDER.test(node.attrs.source as string) ? plainNote(node.attrs.source as string) : null;
export const noteText = (mark: HTMLElement) => mark.dataset.text ?? plainNote(mark.dataset.source ?? "");
/** The LaTeX of notes with formulas or formats, by their plain text: only drawing and measuring them needs it. */
const richNotes = new Map<string, string>();
function plainNote(source: string): string {
  const inner = source.replace(NOTE_UNDER.test(source) ? NOTE_UNDER : NOTE, "{"), text = plainText(inner);
  if (/[\\$]/u.test(inner)) richNotes.set(text, inner.slice(1, -1)); else richNotes.delete(text);
  return text;
}
/** A formula on lines of its own inside an item: the reader of the text keeps it as one piece (word-paper.ts, readAround). What KaTeX cannot
 *  draw stays the piece it was. */
const DISPLAYED = /^\s*(?:\\\[([^]*)\\\]|\$\$([^]*)\$\$|\\begin\{(displaymath|equation\*?)\}([^]*)\\end\{\3\})\s*$/u, displayed = new Map<string, string | null>();
/** align and gather there: every row may have its number, which KaTeX draws beside it. A \\ behind the last row makes an empty one, which is not drawn. */
const ROWED = /^\s*\\begin\{(align|gather)(\*?)\}([^]*)\\end\{\1\2\}\s*$/u;
/** As one box to measure, or, with the `numbers` of its rows ("1|2", "" before they are counted), as it is drawn. */
function rowsTex(source: string, numbers?: string): string | null {
  const found = ROWED.exec(source), rows = found ? mathRows(found[3]) : [], live = numbers?.split("|") ?? [], ends = found ? [...found[3].matchAll(/\\\\\*?(\[[^\]]*\])?/gu)].map(m => m[1] ?? "") : [];
  // Behind the last row, or not known to which row a \\[2mm] belongs.
  if (!found || !rows.length || /\\\\\*?(?:\[[^\]]*\])?\s*$/u.test(found[3]) || ends.length !== rows.length - 1 && ends.some(Boolean)) return null;
  let n = 0;
  const env = found[1] + (numbers === undefined ? "ed" : ""), tag = (numbered: boolean) => numbers === undefined ? "" : numbered && !found[2] ? `\\tag{${live[n++] || "?"}}` : "\\notag";
  return `\\begin{${env}}${rows.map((r, i) => r.tex + tag(r.numbered) + (i < rows.length - 1 ? ` \\\\${ends.length === rows.length - 1 ? ends[i] : ""} ` : "")).join("")}\\end{${env}}`;
}
function displayTex(node: PMNode | null | undefined): string | null {
  if (node?.type !== S.raw) return null;
  const source = node.attrs.source as string;
  let tex = displayed.get(source);
  if (tex === undefined) {
    const found = /^\s*(?:\\\[|\$\$|\\begin)/u.test(source) ? DISPLAYED.exec(source) : null;
    tex = found ? "\\displaystyle " + (found[1] ?? found[2] ?? found[4]).replace(/\\label\s*\{[^{}]*\}/gu, "").trim() : rowsTex(source);
    if (tex && /katex-error|#cc0000/u.test(drawMath(tex))) tex = null;
    if (displayed.size > 2000) displayed.clear();
    displayed.set(source, tex);
  }
  return tex;
}
/** A figure an item has between its lines ([H], [h]), which TeX sets as wide as the whole text (\columnwidth), not as the item: its picture and how much it takes with its caption, pt; null while that is not certain. */
function heldIn(source: string, room: number): Shot & { all: number } | null {
  const float = floatIn(source), shot = float?.here ? shotOf(float.here, room) : null, look = active?.look;
  if (!float || !shot || !look) return null;
  const { font, size, line, strut, figure, figureName, separator } = look.captions, text = float.label.replace(/^\S+:? ?/u, "");
  const lines = Math.max(1, Math.ceil(active!.metrics.width(figureName + " 1" + separator + text, styleName({ file: font, size })) / room));
  return { ...shot, all: shot.height + (/\\caption/u.test(source) ? figure + (lines - 1) * line + (strut || DEEP.test(text) ? 2.33 : 0) : 0) };
}
/** A table without a float in an item, in a paragraph of its own or in center (word-paper.ts, readAround): drawn as every other table, only to look at. */
const GRID = /^(\\begin\{center\}\s*(\\[A-Za-z]+\s*)?)?(\\begin\{(tabular[*x]?)\}[^]*\\end\{\4\})(?:\s*\\end\{center\})?$/u;
type Grid = { box: HTMLElement; width: number; height: number; middle: boolean };
const grids = new Map<string, Grid | null>();
let gridsFor = "", gridRules: Rules | null = null;
function gridIn(node: PMNode | null | undefined): Grid | null {
  if (!active || !paper || node?.type !== S.raw) return null;
  const source = node.attrs.source as string, found = source.includes("\\begin{tabular") ? GRID.exec(source) : null;
  if (!found) return null;
  if (gridsFor !== `${active.version}|${unitsVersion}` || gridRules !== noteRules) { grids.clear(); gridsFor = `${active.version}|${unitsVersion}`; gridRules = noteRules; }
  let own = grids.get(source);
  if (own !== undefined) return own;
  const table = decodeForeign(found[3], noteRules);
  own = null;
  if (table?.type === "table" && (!found[2] || /^\\(?:centering|normalsize)\s*$/u.test(found[2]) || tableSize(found[2]))) {
    const box = document.createElement("div"), host: ForeignHost = { current: () => found[3], replace: () => false, rules: () => noteRules, root: () => null, mainDir: () => null, graphicsPaths: () => [], note: () => {}, readOnly: true };
    box.style.cssText = "position:absolute;visibility:hidden;left:0;top:0;width:max-content";
    renderForeign(box, table, host);
    paper.append(box);
    dressTable(box, { table, source: found[3] }, tableSize(found[2] ?? ""));
    const size = box.querySelector("table")!.getBoundingClientRect(), scale = PT * pageZoom();
    box.remove(); box.removeAttribute("style");
    if (size.height) own = { box, width: size.width / scale, height: size.height / scale, middle: !!found[1] };
  }
  if (grids.size > 500) grids.clear();
  grids.set(source, own);
  return own;
}
export const isShown = (node: PMNode) => displayTex(node) !== null || isHeld(node) || gridIn(node) !== null;
const isHeld = (node: PMNode | null | undefined) => !!active && node?.type === S.raw && heldIn(node.attrs.source as string, active.look.page.textWidth) !== null;
/** The blank line before the next paragraph of an item. */
const isBlank = (node: PMNode | null | undefined) => node?.type === S.raw && node.attrs.source === BLANK_LINE;
/** A blank line in front of a figure that ends the paragraph, or the item: TeX puts no line there. */
const isIdle = (paragraph: PMNode, n: number) => { let to = n + 1; while (to < paragraph.childCount && isFloatIn(paragraph.child(to))) to++; return to > n + 1 && isBlank(paragraph.child(n)) && (to === paragraph.childCount || isBlank(paragraph.child(to)) || isHeld(paragraph.child(n + 1))); };
const isFloatIn = (node: PMNode) => node.type === S.raw && floatIn(node.attrs.source as string) !== null;
/** The last paragraph of a list when it ends with such a formula. */
function endsShown(node: PMNode | null | undefined): PMNode | null {
  while (node && !node.isTextblock) node = node.lastChild;
  return node?.lastChild && isShown(node.lastChild) ? node : null;
}
/** What the space under that formula adds to the one of the list, `own` pt: \addvspace takes the larger of the two. */
const underShown = (node: PMNode, own: number) => { const end = endsShown(node), shown = end && cache.get(end)?.laid?.lines.slice(-1)[0]?.shown; return shown ? shown.whole ? shown.under : Math.max(0, shown.under - own) : 0; };
/** The same for a block behind the list, whose end gives that space the difference between its \parsep and the \parskip of the text. */
function underList(look: Look, list: PMNode | null | undefined, kind: Kind | null, joined: boolean): number {
  if (!list || !isList(list) || kind === null || typeof kind === "object") return 0;
  return underShown(list, (gapBetween(look, "list", kind) ?? Infinity) - look.body.line - (joined ? PARTOPSEP : 0) - endParsep(look, list, 0));
}
/** \parsep of a list at a level (0 = outermost), and that of the innermost of the lists that end at once with this one: every end of a list
 *  gives the space the difference between the two around it. */
const parsepOf = (look: Look, list: PMNode, level: number) => tightList((list.attrs.open as string) ?? "") || level > 1 ? 0 : (look.lists.item[level] - look.body.line) / 2;
function endParsep(look: Look, list: PMNode, level: number): number {
  const last = list.lastChild?.lastChild;
  return isList(last) ? endParsep(look, last!, level + 1) : parsepOf(look, list, level);
}
/** Does this node of a paragraph still stand where its item begins? A label or a space of its own does not begin the text. */
const leadsItem = (paragraph: PMNode, n: number) => { for (let k = 0; k < n; k++) if (!/^\\(?:label|index|vspace|smallskip|medskip|bigskip)(?![A-Za-z@])/u.test(paragraph.child(k).attrs.source as string ?? "")) return false; return true; };
/** What stands above a paragraph that begins with a table: its depth in TeX and how far under its baseline it is drawn, pt. */
function depthOver(over: PMNode, look: Look): { low: number; foot: number } {
  const foot = boxBottom(look, "text"), lines = cache.get(over)?.laid?.lines, shown = lines?.[lines.length - 1]?.shown;
  if (shown) return { low: shown.low ?? 0, foot: shown.foot ?? foot };
  const deep = DEEP.test(over.textBetween(Math.min(lastLine(over), over.content.size), over.content.size, "", " "));
  if (over.type === S.heading) { const level = (over.attrs.level as number) - 1; return { low: look.id === "thesis" ? HEADING_LOW[level] ?? 0 : deep ? .1945 * (look.headings[level]?.size ?? look.body.size) : 0, foot }; }
  return { low: deep ? 2.4 : 0, foot };
}
/** Places the formulas of a paragraph among its lines: the space TeX has around each of them, and how high its box is. */
function placeShown(paragraph: PMNode, laid: Laid | null, place: Place, look: Look): Map<number, string> {
  const out = new Map<number, string>(), { line } = look.body, high = 8.33;
  paragraph.forEach((node, at, n) => {
    // A blank line is the space between two paragraphs; what is behind it begins one.
    if (isBlank(node) && isIdle(paragraph, n)) return;
    if (isBlank(node)) { const next = laid?.lines.find(l => l.from === at), apart = place.apart ?? look.lists.paragraph - line; if (next) { next.from = at + 1; next.apart = apart; } out.set(at, `height:${px(apart)}`); return; }
    const held = node.type === S.raw ? heldIn(node.attrs.source as string, look.page.textWidth) : null;
    if (held) {
      // \intextsep above and under it; the depth of the line above counts there as under every float (fixedBelow), \parsep only before a text.
      const n1 = laid?.lines.findIndex(l => l.from <= at && at < l.to) ?? -1, over = laid?.lines[n1 - 1], low = over && DEEP.test(paragraph.textBetween(over.from, over.to, "", " ")) ? 2.4 : 0, fixed = /^\s*\\begin\{figure\}\s*\[[^\]]*H/u.test(node.attrs.source as string);
      // Behind [h] the space of the item or of the end of the list stays whole, and a text that goes on is the same paragraph.
      const next = paragraph.maybeChild(n + 1), up = INTEXTSEP + (fixed ? FIXED_ABOVE : 0) + low - boxBottom(look, "text"), under = INTEXTSEP + boxBottom(look, "text") - (fixed ? 0 : low) + ((fixed ? next && !isBlank(next) : isBlank(paragraph.maybeChild(n - 1))) ? (fixed ? 1 : -1) * (place.apart ?? look.lists.paragraph - line) : 0);
      if (n1 >= 0) laid!.lines[n1].shown = { up, height: held.all, rise: held.all, under, short: true, ...fixed ? {} : { whole: true } };
      const { font, size, line: high, figure } = look.captions;
      out.set(at, `padding-top:${px(up)};height:${px(held.all + (next ? under : 0))};--pdf-out:${px(look.page.textWidth - place.width)};--pdf-aside:${px(aside(node.attrs.source as string, look))};--pdf-w:${px(held.width)};--pdf-h:${px(held.height)};--pdf-cap:${px(figure - baselineIn(size, high))};font:${px(size)}/${px(high)} "${familyName(font)}"`);
      return;
    }
    const grid = gridIn(node);
    if (grid) {
      // Its middle stands on the axis of formulas. center has \topsep around itself, in a list twice its \parsep.
      const axis = look.body.size / 4, rise = grid.height / 2 + axis, fall = grid.height / 2 - axis, i = laid?.lines.findIndex(l => l.from <= at && at < l.to) ?? -1, over = laid?.lines[i - 1], apart = place.apart ?? look.lists.paragraph - line;
      const low = over && DEEP.test(paragraph.textBetween(over.from, over.to, "", " ")) ? 2.4 : 0, next = paragraph.maybeChild(n + 1), split = isBlank(paragraph.maybeChild(n - 1));
      // Right behind \item center has neither, only the space of the paragraph that follows it.
      const bare = grid.middle && !!place.opens && leadsItem(paragraph, n), above = !over && place.over;
      const up = (above ? Math.max(line, above.low + rise + 1) - above.foot - Math.max(rise, boxTop(look, "text")) : touch(low, rise)) + (grid.middle && !bare ? 2 * apart + (split ? PARTOPSEP : apart) : 0);
      const under = grid.middle ? (bare ? 0 : 2 * apart + (split ? PARTOPSEP : 0)) + (next && !isBlank(next) ? apart : 0) : 0;
      const foot = Math.max(fall, boxBottom(look, "text")) + touch(fall, high), height = Math.max(rise, boxTop(look, "text")) + foot;
      // center gives \topsep and \partopsep, a table of its own paragraph only \parsep, which is already the one of the empty line.
      const [top, par] = apart > 4 ? [[4, 6], [2.5, 1]] : apart ? [[2.5, 1], [1, 1]] : [[0, 0], [0, 0]], own = split ? [2, 2] : [0, 0], text = next && !isBlank(next) ? par : [0, 0];
      const give = grid.middle && !bare ? { above: split ? top.map((v, k) => v + own[k]) : top.map((v, k) => v + par[k]), under: top.map((v, k) => v + own[k] + text[k]), item: top.map((v, k) => v + own[k] + par[k]), cells: grid.box } : { cells: grid.box };
      if (i >= 0) laid!.lines[i].shown = { up, height, rise: Math.max(rise, boxTop(look, "text")), under, short: true, give, low: fall, foot };
      out.set(at, `padding-top:${px(Math.max(0, up))};${up < 0 ? `margin-top:${px(up)};--pdf-closer:${px(up)};` : ""}height:${px(height + (next ? under : 0))}`);
      return;
    }
    const tex = displayTex(node), own = tex === null ? null : measured.get(tex), i = laid?.lines.findIndex(l => l.from <= at && at < l.to) ?? -1;
    if (!own) return;
    const begins = !n || isBlank(paragraph.child(n - 1)), over = begins ? undefined : laid?.lines[i - 1], before = displayTex(paragraph.maybeChild(n - 1)), behind = displayTex(paragraph.maybeChild(n + 1)), last = n === paragraph.childCount - 1;
    // Rows have their distances in themselves and always the whole space around them, as outside of a list (isRows).
    // Behind another formula there is no text above it. In an item that begins with one it stands under an empty line, where \[ without
    // amsmath sets a box as wide as a long line.
    const rowed = ROWED.test(node.attrs.source as string), short = !rowed && (before !== null || begins && (/^\s*(?:\$\$|\\begin\{equation\})/u.test(node.attrs.source as string) || gapBetween(look, "text", "formula") === gapBetween(look, "text", "equation")) || !!over && laid!.reaches![i - 1] + 2 * quadOf(look) <= (place.width - own.width) / 2), under = short ? SHORT_SKIP : DISPLAY_SKIP;
    const low = over && DEEP.test(paragraph.textBetween(over.from, over.to, "", " ")) ? 2.4 : 0, rise = own.rise!, fall = own.fall!;
    const up = (begins ? line : 0) + (short ? 0 : DISPLAY_SKIP) + (before !== null ? 0 : touch(low, rowed ? 0 : rise)) + (rowed ? .27 : 0);
    const foot = Math.max(fall, boxBottom(look, "text")) + (rowed ? .12 : touch(fall, behind === null ? high : ROWED.test(paragraph.child(n + 1).attrs.source as string) ? 0 : measured.get(behind)?.rise ?? 0)), height = Math.max(rise, boxTop(look, "text")) + foot;
    if (i >= 0) laid!.lines[i].shown = { up, height, rise: Math.max(rise, boxTop(look, "text")), under, short, low: rowed ? Math.max(fall, .3 * line) : fall, foot, ...begins ? { empty: boxTop(look, "text") } : {} };
    out.set(at, `${up < 0 ? "margin" : "padding"}-top:${px(up)};height:${px(height + (last ? 0 : under))};--pdf-tag:${px(Math.max(0, up) + Math.max(rise, boxTop(look, "text")) - boxTop(look, "text"))}`);
  });
  return out;
}
/** A picture in a line of a text (an item of a list may have one): its file and its size, pt; null while that is not certain. */
type Shot = { path: string; width: number; height: number };
function shotOf(source: string, room: number): Shot | null {
  const found = readPicture(source, noteRules), file = found?.place === "text" ? pictureFileOf(found.path) : null, { textWidth, textHeight } = active!.look.page;
  const size = file && pictureSize(found!.options, file, { textWidth, textHeight, line: room }, lengthOf);
  return size ? { path: found!.path, ...size } : null;
}
/** Such a picture stands on the baseline; where it would touch the line above, TeX leaves 1 pt between them, the page the foot of that line. */
function shotStyle(paragraph: PMNode, laid: Laid | null, at: number, { width, height }: Shot, above: number, look: Look): string {
  const over = laid?.lines[laid.lines.findIndex(l => l.from <= at && at < l.to) - 1], low = over ? DEEP.test(paragraph.textBetween(over.from, over.to, "", " ")) ? 2.4 : 0 : above;
  return `width:${px(width)};height:${px(height)}` + (low + height + 1 > look.body.line ? `;margin-top:${px(low + 1 - boxBottom(look, "text"))}` : "");
}
/** What a piece of LaTeX inside a sentence is in the PDF. `room`: \linewidth. */
function shownRaw(source: string, style: string, look: Look, room = look.page.textWidth): Shown {
  if (source === BLANK_LINE) return { parts: [{ newline: true }], cls: "pdf-para" };
  if (ZERO.test(source) || rawLabel(source) === NOTHING) return { parts: [{ width: 0, open: true }], cls: "pdf-zero" };
  if (/^\\(?:newpage|clearpage|cleardoublepage)(?![A-Za-z@])/u.test(source)) return { parts: [{ width: 0 }], cls: "pdf-break" };
  const shot = source.startsWith("\\includegraphics") ? shotOf(source, room) : null;
  if (shot) return { parts: [{ width: shot.width }], cls: "pdf-inset", shot };
  if (NOTE.test(source)) return { parts: null, cls: "pdf-foot", text: "" };
  if (NOTE_MARK.test(source)) return { parts: null, cls: "pdf-foot pdf-foot-mark", text: "" };
  if (NOTE_UNDER.test(source)) return { parts: [{ width: 0, open: true }], cls: "pdf-zero pdf-note-text", text: "" };
  // LaTeX puts it where it has place, between the lines or on another page: nobody counts that here, so the text goes on as if it were not there.
  const float = floatIn(source), held = float && heldIn(source, look.page.textWidth);
  if (held) return { parts: [{ newline: true }, { width: Math.min(held.width, room), open: true }, { newline: true }], cls: "pdf-display pdf-figure-in", text: float!.label, thumb: held.path };
  if (float) return { parts: [{ width: 0, open: true }], cls: "pdf-float-in", text: float.label, thumb: float.path ?? "" };
  const grid = gridIn(S.raw.create({ source }));
  if (grid) return { parts: [{ newline: true }, { width: Math.min(grid.width, room), open: true }, { newline: true }], cls: "pdf-display pdf-table-in" + (grid.middle ? "" : " pdf-table-left"), grid: source };
  const alone = displayTex(S.raw.create({ source }));
  if (alone) {
    measure([alone]);
    const size = measured.get(alone);
    return { parts: size ? [{ newline: true }, { width: size.width, open: true }, { newline: true }] : null, tex: alone, cls: "pdf-math pdf-display" + (/^\s*\\begin\{equation\}/u.test(source) ? " pdf-numbered" : ROWED.test(source) ? " pdf-rows" : ""), ...ROWED.test(source) ? { rows: source } : {} };
  }
  if (source === "\\ ") return { parts: [{ glue: style }], cls: "pdf-space" };
  const thin = THIN[source.trim().replace(/\{\}$/u, "")];
  if (thin) return { parts: [{ width: thin * fontOfStyle(style).size, ...thin >= 1 ? { skip: true } : {} }], cls: "pdf-thin", space: thin };
  // A line may end at \\hspace and at \\quad, and they are then gone; before \\hspace* TeX puts an empty box, so it stays.
  const space = /^\\hspace(\*?)\s*\{\s*(-?)([^{}]*)\}$/u.exec(source), wide = space && lengthOf(space[3], look.page.textWidth), by = space?.[2] ? -(wide ?? 0) : wide;
  if (by) return { parts: [...space![1] ? [{ width: 0 }] : [], { width: by, skip: true, kept: !!space![1] }], cls: "pdf-thin", space: by / fontOfStyle(style).size };
  const sign = SIGNS[/^\\([A-Za-z]+)\s*(?:\{\})?$/u.exec(source)?.[1] ?? ""];
  if (sign) return { parts: [{ width: active!.metrics.width(sign, style), open: true }], text: sign };
  // pdfLaTeX has no letter for \dots: it prints three full stops, each with the stretch of a space behind it (tex-break.ts does the same with a typed one).
  if (look.engine === "pdftex" && /^\\(?:l?dots|textellipsis)\s*(?:\{\})?$/u.test(source)) {
    const { stretch } = active!.metrics.space(style);
    return { parts: [{ width: 3 * (active!.metrics.width(".", style) + stretch), open: true }], text: "...", cls: "pdf-dots", space: stretch / fontOfStyle(style).size };
  }
  const review = reviewAtom(source);
  // The bubble of a comment is of the app: it hangs over the text and takes no place in it.
  if (review?.kind === "comment") return { parts: [{ width: 0, open: true }], cls: "pdf-note" };
  // A formula in a heading is kept as one piece; it is drawn as the others, in the size of the heading.
  const tex = /^\$([^$]+)\$$/u.exec(source)?.[1] ?? unitsFormula(source);
  if (tex) {
    measure([tex]);
    const size = measured.get(tex), scale = fontOfStyle(style).size / look.body.size;
    return { parts: size ? [sized(size, scale)] : null, tex, cls: "pdf-math" };
  }
  const code = codeAt(source, 0);
  if (code) {
    // pdfLaTeX prints ' in code as an apostrophe. Where listings may divide it, it has a discretionary that prints nothing.
    const size = CODE_SIZE[code.size] ?? fontOfStyle(style).size, text = look.engine === "pdftex" && !uprightQuotes() ? code.text.replace(/'/gu, "’").replace(/`/gu, "‘") : code.text;
    const mono = styleName({ file: fontOf({ family: "mono" }, size), size }), width = (t: string) => codeWidth(active!.metrics, t, mono), none = { width: 0, stretch: 0, shrink: 0 };
    return { parts: [{ width: width(text), ...code.ends ? { breaks: code.ends.map(at => ({ width: width(text.slice(0, at)), stretch: 0, shrink: 0, skip: none, penalty: 50, hyphen: 0 })), cuts: code.ends.map(at => ({ at, cls: "pdf-b" })) } : {} }], cls: `pdf-code${CODE_SIZE[code.size] ? ` pdf-code-${code.size}` : ""}`, text };
  }
  const ref = REF.exec(source), metrics = active!.metrics;
  if (ref) {
    const text = refText(ref[1], ref[2]);
    return { parts: textParts(text, style, metrics.width.bind(metrics), look.id === "thesis"), text, ink: [ref[1] === "eq" && text[0] === "(" ? [1, text.length - 1] : [0, text.length]] };
  }
  const colored = /^\\textcolor\s*(?:\[\w+\]\s*)?\{([^{}]*)\}\s*(\{[\s\S]*\})$/u.exec(source);
  const text = review ? [plainText(review.body) || "…", review.kind === "replaced" ? plainText(review.old ?? "") || "…" : ""].filter(Boolean).join("") : colored ? plainText(colored[2]) : rawLabel(source);
  if (ADDRESS.test(source)) {
    // An address is set in typewriter letters; its lines end behind the signs url.sty has for it.
    const { size } = fontOfStyle(style), mono = styleName({ file: fontOf({ family: "mono" }, size), size }), width = (t: string) => codeWidth(active!.metrics, t, mono);
    const ends = addressBreaks(text), breaks = ends.map(({ at, penalty }) => ({ width: width(text.slice(0, at)), stretch: 0, shrink: 0, skip: { width: 0, stretch: 0, shrink: 0 }, penalty }));
    return { parts: [{ width: width(text), breaks, cuts: ends.map(({ at }) => ({ at, cls: "pdf-b" })) }], cls: "pdf-url pdf-link" };
  }
  // Where more than a text is locked, the page says what it is, in the letters of the app; how much place it takes in the PDF is not known.
  if (!review && isStructured(source)) return { parts: null, cls: "pdf-locked" + (/^\s*\n/u.test(source) ? " pdf-below-text" : ""), text };
  // A deleted text or a link can go over the end of a line, as in the PDF. What is struck out has no divided words there, and no typewriter letters have.
  const part = flowPart(text, style, metrics, { hyphenate: review || /mono/u.test(fontOfStyle(style).file) ? null : active!.hyphenate, vlna: look.vlna });
  // A blank line in a protected piece starts a new paragraph of the item.
  const paragraph = /^\s*\n[ \t]*\n/u.test(source);
  return { parts: paragraph ? [{ newline: true }, part] : [part], ...paragraph ? { cls: "pdf-par" } : {}, ...review ? {} : { text }, ...source.startsWith("\\href") ? { cls: "pdf-link" } : {}, ...colored && COLORS[colored[1].trim()] ? { color: COLORS[colored[1].trim()] } : {} };
}
const volatile = new WeakMap<PMNode, boolean>();
const isVolatile = (node: PMNode): boolean => {
  let known = volatile.get(node);
  if (known === undefined) { known = false; node.descendants(n => { if (n.type === S.ref || n.type === S.cite || n.type === S.raw) known = true; }); volatile.set(node, known); }
  return known;
};
/** The shown texts of the atoms of a block that can change without it: numbers of references and citations. */
function numbersIn(node: PMNode): string {
  if (!isVolatile(node)) return "";
  let out = "";
  node.descendants(n => { if (n.type === S.ref) out += "|" + shownRef(n.attrs.id, n.attrs.form as RefForm); else if (n.type === S.cite) out += "|" + citeLabel(n.attrs as Cite); else if (n.type === S.raw) { const r = REF.exec(n.attrs.source); if (r) out += "|" + refText(r[1], r[2]); else if (n.attrs.source.includes("\\includegraphics")) { const shot = shotOf(floatIn(n.attrs.source)?.here ?? n.attrs.source, 100); out += "|" + (shot ? shot.width + "x" + shot.height : ""); } } });
  return out;
}

// ------------------------------------------------------------------------------------------------ decorations of a text
type Place = { width: number; indent: number; justify: boolean; base: Base; loose?: boolean; title?: string; lead?: string; notes: number; note?: boolean; apart?: number;
  /** `item`: of a list; `goesOn`: behind a formula without a blank line. */
  item?: boolean; goesOn?: boolean;
  /** Nothing stands before its text in TeX, not even an empty indent (BreakOptions.bare). */
  bare?: boolean;
  /** The first of an item: center has no space around itself there. */
  opens?: boolean;
  /** For a paragraph that begins with a table: how deep in TeX the line above it reaches, and how far it is drawn, pt. */
  over?: { low: number; foot: number };
  /** For a paragraph with a picture in it: how deep the line above it reaches, pt. */
  low?: number };
/** A formula in a text of another size than that of the text; `whole`: no line ends in it. */
const sized = ({ width, stretch, shrink, breaks, cuts }: Size, by: number, whole = false): Size => ({ width: width * by, stretch: stretch * by, shrink: shrink * by, cuts: whole ? [] : cuts,
  breaks: whole ? [] : breaks.map(b => ({ ...b, width: b.width * by, stretch: b.stretch * by, shrink: b.shrink * by, skip: { width: b.skip.width * by, stretch: b.skip.stretch * by, shrink: b.skip.shrink * by } })) });
type Drawn = { at: number; to?: number; cls?: string; style?: string; show?: string; tex?: string; rows?: string; ink?: string; by?: string; shot?: Shot; thumb?: string; grid?: string; room?: string };
const cache = new WeakMap<PMNode, { key: string; laid: Laid | null; marks: Drawn[] }>();
/** How high the pictures among these characters of a paragraph are, pt; 0 without one. */
export const insetHigh = (paragraph: PMNode, from: number, to: number) => Math.max(0, ...(cache.get(paragraph)?.marks ?? []).map(m => m.shot && m.at >= from && m.at < to ? m.shot.height : 0));
function lay(paragraph: PMNode, place: Place, look: Look) {
  const id = [active!.version, place.width, place.indent, place.justify, place.base.size, place.base.style.family ?? "", place.base.style.bold ?? "", place.base.style.italic ?? "", place.loose ?? "", place.apart ?? "", place.low ?? "", place.opens ?? "", place.over ? `${place.over.low}/${place.over.foot}` : "", place.lead ?? "", place.title ?? "", place.item ?? "", place.goesOn ?? "", place.bare ?? "", notesOf(paragraph) ? place.notes : "", numbersIn(paragraph)].join("|");
  const old = cache.get(paragraph);
  if (old?.key === id) return old;
  const textStyle = styleOf(look, place.base), plain = textStyle([]).style, width = active!.metrics.width.bind(active!.metrics);
  // Its line has begun already: with the item, or behind another such formula.
  const marks: Drawn[] = [], formulas: string[] = [], begun = new Set<PMNode>(), idle = new Set<PMNode>(), ended = new Set<PMNode | null>([paragraph.lastChild]), drops = place.lead || place.note ? null : dropsIn(paragraph, !!place.goesOn, !place.item);
  paragraph.forEach((node, at, n) => {
    if (!n || isShown(paragraph.child(n - 1)) || isBlank(paragraph.child(n - 1)) && !idle.has(paragraph.child(n - 1))) begun.add(node);
    if (n && isBlank(node)) ended.add(paragraph.child(n - 1));
    if (node.type === S.math) formulas.push(node.attrs.tex as string);
    if (node.type === S.cite && look.links !== "#000000") {
      // Only the numbers are links, not the brackets and commas around them.
      const label = citeLabel(node.attrs as Cite), ink = [...label.matchAll(/(?<=[([,;]\s?|^)[^\s()[\],;]+(?=[)\],;]|$)/gu)].map(m => [m.index + (node.attrs.tie ? 1 : 0), m.index + m[0].length + (node.attrs.tie ? 1 : 0)]);
      marks.push({ at, ink: JSON.stringify(ink) });
    }
    if (node.type !== S.raw) return;
    if (isIdle(paragraph, n)) idle.add(node);
    const { cls, space, text, tex, rows, ink, color, shot, thumb, grid } = shownRaw(idle.has(node) ? "{}" : node.attrs.source as string, textStyle(node.marks).style, look, place.width), drop = drops?.get(at), style = thumb !== undefined ? `--pdf-out:${px(look.page.textWidth - place.width)};--pdf-side:${px(Math.min(72, look.page.left - 10))}` : space ? `--pdf-space:${space}em` : color ? `--pdf-color:${color}` : drop ? `--pdf-drop:${px(drop + boxBottom(look, "text"))}` : "";
    if (cls || text !== undefined) marks.push({ at, ...cls || color ? { cls: [cls, color && "pdf-colored", drop && "pdf-drop"].filter(Boolean).join(" ") } : {}, ...style ? { style } : {}, ...text !== undefined ? { show: text } : {}, ...tex ? { tex } : {}, ...rows ? { rows } : {}, ...ink ? { ink: JSON.stringify(ink) } : {}, ...shot ? { shot } : {}, ...thumb !== undefined ? { thumb } : {}, ...grid ? { grid } : {} });
  });
  measure(formulas);
  // The author's initials behind a change: in the PDF they have their place on the line, here they are drawn by a rule (data-by).
  // They are set in the format around the change (\textbf{\deleted…}), not in the one inside it.
  const small = { ...place.base, size: scriptSize(place.base.size) }, signs = look.unsigned ? [] : signsOf(paragraph, n => n.type !== S.raw || !ZERO.test(n.attrs.source as string)).map(s => { const { style } = styleOf(look, small)(s.marks); return { ...s, style, width: width(s.id, style) + 0.5 }; });
  // In a superscript they are smaller still and higher: such a line is not computed.
  const odd = signs.some(s => s.marks.some(m => m.type.name === "sup" || m.type.name === "sub"));
  for (const s of signs) marks.push({ at: s.from, to: s.to, by: s.id, style: `--pdf-by:"${familyName(fontOfStyle(s.style).file)}";--pdf-by-size:${px(small.size)};--pdf-by-up:${px(look.script.up * place.base.size / look.body.size)}` });
  let note = place.notes;
  const atomOf = (node: PMNode): AtomPart[] | null => {
    if (node.type === S.math) { const size = measured.get(node.attrs.tex as string), by = place.base.size / look.body.size; return size ? [by === 1 && !place.note ? size : sized(size, by, place.note)] : null; }
    if (node.type === S.footnote || isNote(node) || isMark(node)) return [{ width: width(String(++note), styleName(look.footnotes.inText.font ? { file: look.footnotes.inText.font, size: look.footnotes.inText.size } : { file: look.script.font, size: look.script.size })) + 0.5, open: true }];
    if (node.type === S.ref) return textParts(shownRef(node.attrs.id, node.attrs.form as RefForm), plain, width);
    if (node.type === S.cite) return [...node.attrs.tie ? [{ tie: plain }] : [], flowPart(citeLabel(node.attrs as Cite), plain, active!.metrics, { open: look.id === "thesis", skip: node.attrs.tie ? 1 : 0, vlna: look.vlna, penalty: look.id === "thesis" ? () => 0 : comma(citeLabel(node.attrs as Cite)) })];
    if (node.type === S.raw) {
      const { parts, cls } = shownRaw(idle.has(node) ? "{}" : node.attrs.source as string, textStyle(node.marks).style, look, place.width);
      return cls?.includes("pdf-display") ? parts?.slice(begun.has(node) ? 1 : 0, ended.has(node) ? -1 : undefined) ?? null : parts;
    }
    return null;
  };
  // \noindent at the start: the paragraph is not indented.
  const start = unindented(paragraph) ? { ...place, indent: 0 } : place;
  const options: BreakOptions = { width: start.width, indent: start.indent, justify: start.justify, hyphenate: active!.hyphenate, czech: true, engine: look.engine, ...place.bare || place.goesOn || start !== place ? { bare: true } : {}, ...start.loose ? { tolerance: 9999, emergencyStretch: 3 * start.base.size } : {} };
  let laid: Laid | null = null;
  try { laid = odd ? null : layParagraph(paragraph, options, active!.metrics, drawn, textStyle, atomOf, place.lead ? { text: place.lead, style: plain } : place.title ? { text: place.title, style: runStyle(look), gap: look.body.size } : undefined, signs, !!place.goesOn || !!place.note); } catch (e) { console.error("page-look", e); }
  for (const [at, style] of placeShown(paragraph, laid, place, look)) for (const m of marks) if (m.at === at) m.style = style;
  for (const m of marks) if (m.shot) m.style = shotStyle(paragraph, laid, m.at, m.shot, place.low ?? 2.4, look);
  if (laid?.lines.length && !place.lead && !place.note && place.base.size === look.body.size && !place.base.style.family) marks.push(...roomMarks(paragraph, laid, look));
  const made = { key: id, laid, marks };
  cache.set(paragraph, made);
  return made;
}

/** What a formula takes above and below its line, where that is not the usual place of a line: every piece of it then ends exactly there.
 *  The browser rounds the place of the letters in their line to whole pixels, so one that adds nothing stays a little inside. */
const INSIDE = 0.8;
function roomMarks(paragraph: PMNode, laid: Laid, look: Look): Drawn[] {
  const top = boxTop(look, "text"), bottom = boxBottom(look, "text"), of = (node: PMNode) => {
    const tex = node.type === S.math ? node.attrs.tex as string : node.type === S.raw && !isShown(node) ? shownRaw(node.attrs.source as string, styleName({ file: look.body.font, size: look.body.size }), look).tex : undefined, size = tex === undefined ? null : measured.get(tex);
    return size?.room ? { heights: size.room, cuts: size.cuts } : null;
  };
  let some = false;
  paragraph.forEach(node => { some ||= node.type === S.math || node.type === S.raw && /\$|\\\(/u.test(node.attrs.source as string); });
  if (!some) return [];
  return [...lineRoom(paragraph, laid.lines, look.body.line, look.body.size, of)].flatMap(([at, by]) => {
    const tall = of(paragraph.nodeAt(at)!)!.heights.some(([h, d]) => h > top - INSIDE || d > bottom - INSIDE);
    return tall || by.some(b => b[0] || b[1]) ? [{ at, room: JSON.stringify(by.map(b => [top + (b[0] || -INSIDE), bottom + (b[1] || -INSIDE)])) }] : [];
  });
}

const unindented = (paragraph: PMNode) => {
  let i = 0;
  while (i < paragraph.childCount && isSilent(paragraph.child(i))) i++;
  const next = paragraph.maybeChild(i);
  return next?.type === S.raw && /^\\noindent(?![A-Za-z@])/u.test(next.attrs.source as string);
};
/** \\vspace in a line of a paragraph: TeX puts the space under that line. By the place of the command, in pt; more of them beside each
 *  other add up. Not those of skipIn, which move the whole paragraph; one that would move lines closer stays without effect. */
function dropsIn(paragraph: PMNode, goesOn: boolean, end: boolean): Map<number, number> | null {
  let first = 0, last = paragraph.childCount, sum = 0, out: Map<number, number> | null = null;
  if (!goesOn) while (first < last && isSilent(paragraph.child(first))) first++;
  if (end) while (last > first && isSilent(paragraph.child(last - 1))) last--;
  paragraph.forEach((node, at, i) => {
    const skip = i >= first && i < last && node.type === S.raw && isSilent(node) ? skipOf(node.attrs.source as string) : 0;
    sum = isSilent(node) ? sum + skip : 0;
    if (skip && sum > 0) (out ??= new Map()).set(at, sum);
  });
  return out;
}
/** \cite of plain LaTeX has \penalty 1000 between two numbers, and an ordinary space before the note. */
const comma = (label: string) => (at: number) => label[at - 1] === "," && /^\s\d+(?:[,\]]|$)/u.test(label.slice(at)) ? 1000 : 0;
/** Decorations of one paragraph whose own tag stands at `pos`; `attrs` go on the tag. */
/** The lines of the block that is being drawn, by the place of the paragraph. */
let drawing = new Map<number, Spaced>();
/** The space above the paragraph drawn next, as the list or the block around it has it (see Spaced; `at` is a place of the text). */
let above_: { before: number; own: number; at: number; item: boolean; give?: number } | null = null;
/** The paragraph above the one drawn next, when it is in the same text. */
let over_: PMNode | null = null;
const lastParagraph = (node: PMNode | null): PMNode | null => { while (node && !node.isTextblock) node = node.lastChild; return node; };
const lastLine = (paragraph: PMNode) => { const lines = cache.get(paragraph)?.laid?.lines; return lines?.[lines.length - 1]?.from ?? 0; };
const hasInset = (node: PMNode) => { let found = false; node.forEach(n => { if (n.type === S.raw && (n.attrs.source as string).startsWith("\\includegraphics")) found = true; }); return found; };
function paragraphDecorations(out: Decoration[], paragraph: PMNode, pos: number, place: Place, look: Look, attrs: Record<string, string>, classes: string[]) {
  if (over_ && hasInset(paragraph)) place = { ...place, low: DEEP.test(over_.textBetween(Math.min(lastLine(over_), over_.content.size), over_.content.size, "", " ")) ? 2.4 : 0 };
  if (over_ && gridIn(paragraph.firstChild)) place = { ...place, over: depthOver(over_, look) };
  over_ = paragraph;
  const { laid, marks } = lay(paragraph, place, look);
  drawing.set(pos, { laid, ...above_ ?? { before: 0, own: 0, at: pos, item: false } });
  above_ = null;
  if (!laid) classes.push("pdf-free");
  else if (laid.lines.length < 2) classes.push("pdf-one");
  const start = pos + 1;
  if (classes.length) attrs.class = classes.join(" ");
  if (Object.keys(attrs).length) out.push(Decoration.node(pos, pos + paragraph.nodeSize, attrs));
  for (const m of marks) out.push(Decoration.inline(start + m.at, start + (m.to ?? m.at + 1), { ...m.cls ? { class: m.cls } : {}, ...m.style ? { style: m.style } : {}, ...m.by ? { "data-by": m.by } : {} }, { ...m.show !== undefined ? { show: m.show } : {}, ...m.tex ? { tex: m.tex } : {}, ...m.rows ? { rows: m.rows } : {}, ...m.grid ? { grid: m.grid } : {}, ...m.ink ? { ink: m.ink } : {}, ...m.shot ? { shot: m.shot.path } : {}, ...m.thumb !== undefined ? { thumb: m.thumb } : {}, ...m.room ? { room: m.room } : {} }));
  for (const m of laid?.mends ?? []) {
    if (m.atom) { out.push(Decoration.inline(start + m.from, start + m.to, {}, { cut: JSON.stringify(m.atom) })); continue; }
    const own: Record<string, string> = {};
    if (m.cls) own.class = m.cls;
    if (m.spacing !== undefined) own.style = `word-spacing:${px(m.spacing)}`;
    if (m.shown !== undefined) { own["data-shown"] = m.shown; own.style = `letter-spacing:${px(m.tracking!)}${m.shift ? `;--pdf-shift:${px(m.shift)}` : ""}${m.apart ? `;--pdf-apart:${px(m.apart)}` : ""}`; }
    if (m.glue) own.style = stretched(m.glue, place.base.size).map(p => p.join(":")).join(";");
    out.push(Decoration.inline(start + m.from, start + m.to, own));
  }
}
/** What commands at the start of an item of a list put above it. */
const itemSkip = (item: PMNode, of = skipOf) => item.firstChild?.type === S.paragraph ? skipIn(item.firstChild, false, of) : 0;
/** `within`: in how many bulleted and in how many numbered lists it stands; LaTeX chooses the mark by those of its own kind, the places by all. */
function listDecorations(out: Decoration[], list: PMNode, pos: number, depth: number, margin: number, outer: Omit<Place, "notes">, notes: number, look: Look, within: readonly [number, number] = [0, 0]): number {
  const { x, labelSep, bullets, item: apart, enter } = look.lists, level = Math.min(depth, x.length - 1), left = x[level], lead = left - (depth ? x[level - 1] : 0), open = (list.attrs.open as string) ?? "";
  const line = look.body.line, tight = tightList(open), parsep = parsepOf(look, list, level), ordered = list.type === S.ordered_list, described = list.attrs.env === "description";
  const mark = Math.min(within[ordered ? 1 : 0], bullets.length - 1), deeper: [number, number] = [within[0] + (ordered || described ? 0 : 1), within[1] + (ordered ? 1 : 0)];
  out.push(Decoration.node(pos, pos + list.nodeSize, { style: `margin-top:${px(margin)};margin-left:${px(lead)}` }));
  let at = pos + 1, n = 0;
  const own: number = margin, over = above_;
  list.forEach((item, _, i) => {
    const spaced = i ? (tight ? line : apart[level]) - line : 0, between = i ? spaced + itemSkip(item) : 0, ended = i ? list.child(i - 1).lastChild : null, more = i ? underShown(list.child(i - 1), spaced / 2 + (isList(ended) ? parsep - endParsep(look, ended!, level + 1) : 0)) : 0;
    // The first item has the space above the whole list; a list right at the start of an item has also the one of the item.
    above_ = i ? { before: between + more, own: between + more, at, item: true, give: itemSkip(item, giveOf) } : over ? { ...over, before: over.before + own } : { before: own, own, at: pos, item: true, give: depth ? skipIn(list, false, giveOf) : lifts.get(list)?.give };
    const label = item.attrs.label as string | null, attrs: Record<string, string> = { "data-depth": String(mark) };
    if (label === null) attrs["data-label"] = ordered ? itemLabel(++n, mark, open) : bullets[mark].text;
    else attrs["data-label"] = printedText(rawLabel(label.slice(1, -1)), look.engine, false);
    const style = i ? [`margin-top:${px(between + more)}`] : [];
    // A term of description starts where the text around the list does, the text follows it.
    if (described) { attrs.class = "pdf-described"; style.push(`--pdf-from:${px(lead)}`); }
    let inner = at + 1;
    item.forEach((child, _o, k) => {
      const inside = isList(child) ? (tight ? line : enter[Math.min(level, enter.length - 1)]) - line : 0;
      if (isList(child)) notes = listDecorations(out, child, inner, depth + 1, inside + skipIn(child, false) + (k ? underShown(item.child(k - 1), inside) : 0), outer, notes, look, deeper);
      else {
        const shown = described && label && !k ? drawn(attrs["data-label"], styleName({ file: fontOf({ bold: true }, look.body.size), size: look.body.size })) + labelSep - lead : 0;
        const own: Record<string, string> = {};
        if (shown) own.style = `text-indent:${px(shown)}`;
        paragraphDecorations(out, child, inner, { ...outer, width: outer.width - left, indent: shown, notes, apart: parsep, item: true, ...k ? {} : { opens: true } }, look, own, []);
        notes += notesOf(child);
        // The mark of the item stands on the baseline of its first line, under a picture in it.
        const high = k ? 0 : insetHigh(child, 0, cache.get(child)?.laid?.lines[1]?.from ?? Infinity);
        if (high + 3.4 > line) style.push(`--pdf-mark-down:${px(high + 3.4 - line)}`);
      }
      inner += child.nodeSize;
    });
    if (style.length) attrs.style = style.join(";");
    out.push(Decoration.node(at, at + item.nodeSize, attrs));
    at += item.nodeSize;
  });
  return notes;
}
/** Decorations of one top block of a text. */
function blockDecorations(block: PMNode, pos: number, index: number, around: Around, above: Kind | null, before: boolean, number: string, look: Look, prior: PMNode | null): Decoration[] {
  const out: Decoration[] = [], { textWidth } = look.page, level = around.single || (block.type === S.heading ? block.attrs.level as number : 0);
  const kind = level ? { heading: level } : envKind(kindOf(block), around.env), margin = index ? (innerGap(look, above, kind, around.indented) ?? marginOf(look, above, kind, { joined: around.joined[index], before })) + (kind === "text" ? frontSkip(look, around.env, around.wide) : 0) + (lifts.get(block)?.skip ?? 0) + underList(look, prior, kind, around.joined[index] || before) : 0;
  const style: string[] = margin ? [`margin-top:${px(margin)}`] : [];
  const notes = around.notes[index] ?? 0;
  above_ = { before: margin, own: margin, at: pos, item: false, give: lifts.get(block)?.give };
  if (level) {
    const h = look.headings[level - 1], numbered = number ? drawn(number, styleName({ file: h.font, size: h.size })) + h.gap : 0, attrs: Record<string, string> = {};
    if (numbered) { style.push(`padding-left:${px(numbered)}`); attrs["data-no"] = number; }
    if (style.length) attrs.style = style.join(";");
    paragraphDecorations(out, block, pos, { width: textWidth - numbered, indent: 0, justify: h.justify, base: headingBase(look, level), notes }, look, attrs, around.single ? ["pdf-single", "pdf-h" + level] : []);
    return out;
  }
  const front = look.id === "thesis" && FRONT.test(around.env ?? ""), quote = around.env === "Citát", center = around.env === "Na střed", width = front && !around.wide ? FRONT_WIDTH : textWidth - (quote ? 2 * look.lists.quote : 0);
  // As wide as its lines (and the 3 px every text has to spare), or a short last one would still fit behind the line above it.
  if (front && !around.wide) style.push(`margin-left:${px(FRONT_LEFT)};margin-right:calc(${px(textWidth - FRONT_LEFT - width)} - 3px)`);
  if (isList(block)) { above_ = null; listDecorations(out, block, pos, 0, margin, { width, indent: 0, justify: !center, base: body(look) }, notes, look); return out; }
  const flush = front || !!around.run && !index || quote && !around.indented || center || around.joined[index] && (!around.indented || isDisplay(above)) || !!around.on && !index || !around.indented && (typeof above === "object" && above !== null || !index && !!around.headed) || unindented(block), classes: string[] = [];
  if (flush) classes.push("pdf-flush");
  if (quote) classes.push("pdf-quote");
  if (center) classes.push("pdf-center");
  if (around.size) classes.push("pdf-size-" + around.size);
  // Its baselines are so far from the text around it as if its first line alone were lower or higher.
  if (around.size && around.line) style.push(`line-height:${px(around.line)}`, `top:${px(baselineIn(look.body.size, look.body.line) - look.body.line + around.line - baselineIn(SIZES[around.size], around.line))}`);
  const indent = around.indented ? quoteIndent(look) : look.body.indent;
  if (!flush && indent !== look.body.indent) style.push(`text-indent:${px(indent)}`);
  // „Klíčová slova:“ or the title of \paragraph stands at the start of the first line, 1 em before the text, and breaks with it into lines.
  // Behind a heading, and behind a list, a quotation and the like without a blank line.
  const bare = flush && !front && !quote && !center && !(around.run && !index) && (typeof above === "object" && above !== null || !index && !!around.headed || around.joined[index]);
  const run = around.run && !index ? around.run : "", place: Place = { width, indent: run || flush ? 0 : indent, justify: !center, base: { style: around.face ?? {}, size: around.size ? SIZES[around.size] : look.body.size }, notes, ...run ? { title: run } : {}, ...goesOnFrom(above, around.joined[index]) ? { goesOn: true } : {}, ...bare ? { bare } : {} };
  const title = run ? lay(block, place, look).laid?.title : undefined;
  if (run) {
    style.push(`text-indent:0;--pdf-run:"${familyName(fontOfStyle(runStyle(look)).file)}"`, `--pdf-run-first:${px(title?.first ?? 0)}`, `--pdf-run-gap:${px(title && !title.goesOn ? 0 : look.body.size)}`);
    if (title?.rest) style.push(`word-spacing:${px(title.rest)}`);
    classes.push("pdf-run");
  }
  // Every piece of such a text says its font itself: it is not that of its format alone.
  if (around.face) { const styled = styleOf(look, place.base); block.forEach((node, at) => { if (node.type !== S.math && node.type !== S.hard_break) out.push(Decoration.inline(pos + 1 + at, pos + 1 + at + node.nodeSize, { style: `font-family:"${familyName(fontOfStyle(styled(node.marks).style).file)}"` })); }); }
  paragraphDecorations(out, block, pos, place, look, { ...style.length ? { style: style.join(";") } : {}, ...run ? { "data-run": title?.shown ?? run } : {} }, classes);
  return out;
}
/** Titles of \paragraph: bold, in the family of the headings. */
const runStyle = (look: Look) => look.id === "thesis" ? styleName({ file: "lmsans10-bold.otf", size: look.body.size }) : styleOf(look, body(look))([wordSchema.marks.bold.create()]).style;
const sourceOf = (doc: PMNode) => { try { return encodeInline(doc); } catch { return doc.textContent; } };
/** A caption: "Obrázek 3.1: " in its first line; one line is centred, more fill the width. */
function captionAround(view: EditorView | null): Around | null {
  const cap = view?.dom.closest<HTMLElement>(".lab-cap");
  if (!cap) return null;
  const at = cap.querySelector<HTMLElement>(".lab-cap-num,.lab-part-num"), known = at?.dataset.num ?? "?", { figureName, tableName, separator } = active!.look.captions;
  const number = known === "?" ? listedNumber(cap, sourceOf(view!.state.doc)) ?? at?.dataset.live ?? "?" : known;
  const label = cap.classList.contains("lab-cap-part") ? number + " " : (cap.classList.contains("lab-cap-table") ? tableName : figureName) + " " + number + separator;
  return { ...cap.classList.contains("lab-cap-part") ? { small: true } : {}, above: null, env: null, joined: [], numbers: [label], notes: [], single: -1 };
}
function captionDecorations(doc: PMNode, around: Around, look: Look, room: number): Decoration[] {
  // The label is a part of the first line: its spaces stretch with it, only the one before the number ties.
  const out: Decoration[] = [], label = around.numbers[0], lead = label.replace(" ", around.numbers[0].trimEnd().includes(" ") ? "\u00a0" : " "), place: Place = { width: room, indent: 0, justify: true, base: around.small ? partBase(look) : body(look), loose: true, lead, notes: 0 };
  const wider = lay(doc.firstChild!, place, look).laid?.lead;
  paragraphDecorations(out, doc.firstChild!, 0, place, look, { "data-caption": label, ...wider ? { style: `--pdf-lead:${px(wider)}` } : {} }, ["pdf-caption"]);
  return out;
}

const EMPTY: LookState = { version: 0, around: null, set: DecorationSet.empty, blocks: [], shape: "", stale: false };
const key = new PluginKey<LookState>("page-look");
const firstParagraph = (node: PMNode | null): PMNode | null => { while (node && !node.isTextblock) node = node.firstChild; return node; };
/** A number for each block: a list that begins with a table is drawn again whenever the block above it changes. */
const serials = new WeakMap<PMNode, number>();
let serial = 0;
const serialOf = (node: PMNode) => serials.get(node) ?? (serials.set(node, ++serial), serial);
/** What a block's drawing depends on besides its own text. */
function blocksOf(doc: PMNode, around: Around): { list: Block[]; above: (Kind | null)[]; before: boolean[]; numbers: string[] } {
  const list: Block[] = [], above: (Kind | null)[] = [], before: boolean[] = [], numbers: string[] = [];
  let last = around.above, n = 0;
  doc.forEach((node, _, i) => {
    const heading = around.single > 0 || node.type === S.heading, number = around.single < 0 ? around.numbers[0] : heading ? around.numbers[n++] ?? "" : "";
    const lift = i && !(heading && active!.look.headings[(around.single || node.attrs.level as number) - 1]?.newPage) ? skipIn(node, false) + skipIn(doc.child(i - 1), true) : 0;
    lifts.set(node, { skip: lift, give: lift && skipIn(node, false, giveOf) + skipIn(doc.child(i - 1), true, giveOf) });
    const tail = i ? endsShown(doc.child(i - 1)) : null;
    before.push(i > 0 && !!around.joined[i - 1] && inParagraph(above[i - 1])); above.push(last); numbers.push(number);
    list.push({ node, around: [i ? "" : around.run ?? "", !i && around.headed ? "headed" : "", around.wide ? "wide" : "", typeof last === "object" && last ? "h" + last.heading : last, number, around.env + (around.indented ? "+" : ""), (around.joined[i] ? 1 : 0) + (before[i] ? 2 : 0), notesOf(node) ? around.notes[i] : "", numbersIn(node), lift || "", around.size ? around.size + (around.line ?? "") : "", around.face ? JSON.stringify(around.face) : "", tail ? sourceOf(S.doc.create(null, tail)) : "", i && gridIn(firstParagraph(node)?.firstChild) ? serialOf(doc.child(i - 1)) : ""].join("|") });
    last = heading ? { heading: around.single || node.attrs.level as number } : envKind(kindOf(node), around.env);
  });
  return { list, above, before, numbers };
}
const same = (a: Block | undefined, b: Block | undefined) => !!a && !!b && a.node === b.node && a.around === b.around;
function changedIn(old: LookState, doc: PMNode, around: Around | null): boolean {
  if (!around || !old.around) return around !== old.around;
  const { list } = blocksOf(doc, around);
  return list.length !== old.blocks.length || list.some((b, i) => !same(b, old.blocks[i]));
}
/** The part of the old document the steps replaced. A command may write the same blocks anew (lists do): the nodes are then
 *  the old ones, but their decorations went with the replaced range. */
function touched(tr: Transaction): { from: number; to: number } {
  let from = Infinity, to = -Infinity;
  tr.mapping.maps.forEach((map, i) => {
    const back = tr.mapping.slice(0, i).invert();
    map.forEach((a, b) => { from = Math.min(from, back.map(a, -1)); to = Math.max(to, back.map(b, 1)); });
  });
  return { from, to };
}
/** The decorations of a text; only blocks that changed since `old` are made again. */
function draw(doc: PMNode, around: Around, room: number, old: LookState | null, tr: Transaction | null): LookState {
  const look = active!.look, { list, above, before, numbers } = blocksOf(doc, around), usable = old && old.version === active!.version && !old.stale;
  let from = 0, to = 0, set = usable ? tr?.docChanged ? old.set.map(tr.mapping, doc) : old.set : DecorationSet.empty;
  if (usable) {
    const gone = tr?.docChanged ? touched(tr) : null;
    let place = 0, back = old.blocks.reduce((size, b) => size + b.node.nodeSize, 0);
    for (; from < list.length && same(list[from], old.blocks[from]) && (!gone || (place += list[from].node.nodeSize) <= gone.from); from++);
    for (; to < list.length - from && to < old.blocks.length - from && same(list[list.length - 1 - to], old.blocks[old.blocks.length - 1 - to]) && (!gone || (back -= list[list.length - 1 - to].node.nodeSize) >= gone.to); to++);
  }
  const made: Decoration[] = [];
  let at = 0, start = 0, end = 0;
  for (let i = 0; i < list.length - to; i++) {
    if (i === from) start = at;
    drawing = new Map(); above_ = null; over_ = i ? lastParagraph(list[i - 1].node) : null;
    if (i < from) list[i].lines = old!.blocks[i].lines;
    else made.push(...around.single < 0 ? captionDecorations(doc, around, look, room) : blockDecorations(list[i].node, at, i, around, above[i], before[i], numbers[i], look, i ? list[i - 1].node : null));
    if (i >= from) list[i].lines = new Map([...drawing].map(([pos, spaced]) => [pos - at, { ...spaced, at: spaced.at - at }]));
    at += list[i].node.nodeSize;
  }
  for (let i = 1; i <= to; i++) list[list.length - i].lines = old!.blocks[old!.blocks.length - i].lines;
  end = at;
  // Blocks only went away: nothing is drawn again, and nothing above the place where they stood may lose its lines.
  if (from >= list.length - to) start = at;
  if (usable && from < Math.max(list.length, old.blocks.length) - to) {
    const gone = set.find(start, end).filter(d => d.from >= start && d.to <= end && (d.from < end || d.to < end));
    if (gone.length) set = set.remove(gone);
  }
  if (made.length) set = usable ? set.add(doc, made) : DecorationSet.create(doc, made);
  return { version: active!.version, around, set, blocks: list, shape: shapeOf(doc), stale: false };
}
/** The width a caption may fill: the text, the box of its part of the figure, or \LTcapwidth (4in) of a long table. */
const captionRoom = (view: EditorView | null) => {
  const box = view?.dom.closest<HTMLElement>(".lab-fig-part");
  if (tables.get(view?.dom.closest<HTMLElement>(".lab-object")!)?.table.env === "longtable" && !active!.look.captions.strut) return Math.min(289.08, active!.look.page.textWidth);
  return box ? box.getBoundingClientRect().width / PT / pageZoom() : active!.look.page.textWidth;
};

/** What a changed text moves outside of itself: the formula under it, numbers in the parts below. */
function textChanged(now: EditorView, before: EditorState) {
  const state = key.getState(now.state)!, old = key.getState(before), mine = partOf.get(now);
  // The last line of the text decides how far the formula under it stands.
  const below = mine ? parts.map((p, i) => i).filter(i => i > parts.indexOf(mine) && parts[i].kind !== "hidden").slice(0, 2) : [];
  if (below.length && isDisplay(parts[below[0]].kind as Kind)) below.forEach(space);
  // A heading or a footnote more: the parts below have other numbers.
  if (!mine || state.shape === old?.shape) return;
  // The source is written by now, so the blank lines between the blocks are known again.
  const joined = mine.block && joinsOf(mine.block, now.state.doc, mine.joined[0]);
  if (joined?.length === now.state.doc.childCount) mine.joined = joined; else if (state.around) mine.joined = state.around.joined;
  queueMicrotask(() => { if (active && !now.isDestroyed) refreshLook(); });
}
/** For every editor of Word mode, also the read-only ones; it does nothing while the look is off. */
export function pageLookPlugin(): Plugin<LookState> {
  let own: EditorView | null = null;
  const part = mounting;
  mounting = null;
  const aroundOf = (doc: PMNode, old: LookState | null): Around | null => {
    const mine = own ? partOf.get(own) ?? part : part;
    if (!mine) return own ? captionAround(own) : null;
    const index = parts.indexOf(mine);
    if (index < 0) return old?.around ?? null;
    if (!old || shapeOf(doc) === old.shape) return arounds[index] ?? null;
    // Blocks came or went: the flags of the blocks before and behind the change stay with them.
    if (old.blocks.length !== doc.childCount) {
      let from = 0, to = 0;
      while (from < doc.childCount && doc.child(from) === old.blocks[from]?.node) from++;
      while (to < doc.childCount - from && doc.child(doc.childCount - 1 - to) === old.blocks[old.blocks.length - 1 - to]?.node) to++;
      const was = mine.joined;
      const joined = Array.from({ length: doc.childCount }, (_, i) => i <= from ? was[i] : i >= doc.childCount - to ? was[i - doc.childCount + old.blocks.length] : false);
      return { ...plan({ part: mine, doc })[index]!, joined };
    }
    return plan({ part: mine, doc })[index];
  };
  const plugin: Plugin<LookState> = new Plugin<LookState>({
    key,
    state: {
      init(_, state) {
        if (!active || crashed) return EMPTY;
        return guarded(() => {
          const around = aroundOf(state.doc, null);
          return around ? draw(state.doc, around, captionRoom(null), null, null) : EMPTY;
        }, EMPTY);
      },
      apply(tr, old, _before, state: EditorState) {
        if (!active) return old.version ? EMPTY : old;
        if (!tr.docChanged && !tr.getMeta(key)) return old;
        // Letters being composed (a dead key, an IME) are the browser's until they are done.
        if (own?.composing || strayComposition) return { ...old, set: old.set.map(tr.mapping, tr.doc), stale: true };
        if (crashed) return EMPTY;
        // A letter must get into the document whatever happens to its look.
        return guarded(() => {
          const around = aroundOf(state.doc, old.version ? old : null);
          return around ? draw(state.doc, around, captionRoom(own), old, tr) : EMPTY;
        }, EMPTY);
      },
    },
    props: {
      decorations(state) { return this.getState(state)!.set; },
      // The key then starts from the line where the caret is seen.
      handleKeyDown: () => !!lineStart && backToLineStart(),
      handleClick(view, pos, event) { clickedLineStart(view, pos, event.clientY); return false; },
      handleDOMEvents: {
        // Typing over a selection that begins or ends where a line does: Edge deletes the text, but loses the letter between the
        // spans of two lines (no input event follows). ProseMirror writes it itself then, as it does over more paragraphs.
        // Over more paragraphs that holds without the look too: when Edge joins them itself (a letter that comes without a key: the panel
        // of emoji, dictation), a footnote behind the selection can be lost.
        beforeinput(view, e) {
          const event = e as InputEvent, { from, to, empty, $from, $to } = view.state.selection, text = event.data;
          if (!active && $from.sameParent($to) || event.inputType !== "insertText" || !text || empty || event.isComposing || view.composing || !view.editable) return false;
          const typed = () => view.state.tr.insertText(text, from, to).scrollIntoView();
          event.preventDefault();
          if (!view.someProp("handleTextInput", f => f(view, from, to, text, typed))) view.dispatch(typed());
          return true;
        },
        compositionend(view) {
          const again = () => { if (!view.isDestroyed && !view.composing && key.getState(view.state)?.stale) view.dispatch(view.state.tr.setMeta(key, true)); };
          setTimeout(again, 0); setTimeout(again, 60);
          return false;
        },
      },
    },
    view(view) {
      own = view; views.add(view);
      if (part) { partOf.set(view, part); part.view = view; }
      return {
        update(now, before) {
          if (lineStart?.view === now) backToLineStart();
          if (active && !crashed && now.state.doc !== before.doc) guarded(() => textChanged(now, before), undefined);
        },
        destroy() { views.delete(view); },
      };
    },
  });
  return plugin;
}
/** For the sheets: every paragraph of a text with its lines, in order. `pos` is the place before the paragraph. */
export function lookLines(view: EditorView): { pos: number; node: PMNode; laid: Laid | null }[] {
  const out: { pos: number; node: PMNode; laid: Laid | null }[] = [];
  const blocks = key.getState(view.state)?.blocks ?? [];
  view.state.doc.forEach((block, start, i) => {
    const lines = blocks[i]?.node === block ? blocks[i].lines : null, add = (node: PMNode, pos: number) => out.push({ pos, node, laid: lines?.get(pos - start)?.laid ?? null });
    if (block.isTextblock) add(block, start);
    else block.descendants((node, pos) => { if (!node.isTextblock) return true; add(node, start + 1 + pos); return false; });
  });
  return out;
}
/** The blocks of a text with the lines and spaces of their paragraphs, for the sheets; `fresh` = false while letters are being composed. */
export function lookBlocks(view: EditorView): { blocks: readonly { node: PMNode; lines?: Map<number, Spaced> }[]; fresh: boolean } {
  const state = key.getState(view.state);
  return { blocks: state?.blocks ?? [], fresh: !!state?.version && !state.stale };
}
/** The size of the letters of a part when it is not that of the text, and the distance of its lines, pt. */
export const lookSize = (index: number): { size?: SizeName; line?: number } => arounds[index] ?? {};
/** The numbers of the headings of a part, in order. */
export const lookNumbers = (index: number): readonly string[] => arounds[index]?.numbers ?? [];
type NoteLaid = { doc: PMNode; laid: Laid | null };
const noted = new Map<string, NoteLaid>();
let notedFor = 0;
/** The lines TeX makes of a footnote. Kept by its text: typing beside a hundred of them must not break them all anew. */
function noteLaid(text: string): NoteLaid {
  if (notedFor !== active!.version || noted.size > 4000) { noted.clear(); notedFor = active!.version; }
  const source = richNotes.get(text), key = source === undefined ? text : "\\" + source;
  let known = noted.get(key);
  if (!known) {
    const shown = text.replace(/[^\S\u00a0]+/gu, " "), doc = source !== undefined && richNote(source) || S.paragraph.create(null, shown ? [wordSchema.text(shown)] : []);
    noted.set(key, known = { doc, laid: lay(doc, { width: active!.look.page.textWidth, indent: active!.look.footnotes.indent, justify: true, base: noteBase(active!.look), notes: 0, note: true }, active!.look).laid });
  }
  return known;
}
const noteBase = (look: Look): Base => ({ style: {}, size: look.footnotes.size });
/** A note with formulas and the common formats; null when there is anything else in it, then its plain text is shown. */
function richNote(source: string): PMNode | null {
  const line = source.replace(/\s+/gu, " ").trim();
  let nodes: readonly PMNode[] = [];
  try { nodes = readField(line, 0, line.length, noteRules)?.nodes ?? []; } catch { /* the plain text */ }
  const known = nodes.length && nodes.every(n => (n.isText || n.type === S.math) && n.marks.every(m => ["bold", "italic", "mono", "smallcaps"].includes(m.type.name)));
  return known ? S.paragraph.create(null, nodes) : null;
}
/** How many lines a footnote has. */
export const noteLines = (text: string): number => Math.max(1, noteLaid(text).laid?.lines.length ?? 1);
const drawnNotes = new WeakMap<Element, { text: string; laid: NoteLaid }>();
/** The text of a footnote in the list, also when its lines are drawn. */
export const listedNote = (li: Element): string | null => drawnNotes.get(li)?.text ?? li.textContent;
/** Gives a footnote of the list exactly the lines its place on the sheet was planned with; the browser would break it otherwise. */
export function drawNote(li: HTMLElement) {
  const text = listedNote(li) ?? "", note = noteLaid(text), { laid } = note;
  if (drawnNotes.get(li)?.laid === note) return;
  drawnNotes.set(li, { text, laid: note });
  li.classList.toggle("pdf-note-laid", !!laid);
  li.replaceChildren(...laidSpans(note, noteBase(active!.look)));
}
/** A text with its lines as TeX made them; what is drawn at their ends is no part of it. */
function laidSpans(note: NoteLaid, base: Base): HTMLElement[] {
  const { doc, laid } = note, look = active!.look, size = doc.content.size, mends = (laid?.mends ?? []).filter(m => !m.atom), cuts = new Set([0, size]);
  for (const m of mends) { cuts.add(m.from); cuts.add(m.to); }
  for (const line of laid?.lines.slice(1) ?? []) cuts.add(line.from);
  doc.forEach((_, at) => cuts.add(at));
  const places = [...cuts].filter(n => n >= 0 && n <= size).sort((a, b) => a - b), ends = new Set(laid?.lines.slice(1).map(l => l.from)), out: HTMLElement[] = [];
  for (let i = 0; i + 1 < places.length; i++) {
    const from = places[i], to = places[i + 1], piece = document.createElement("span");
    const node = doc.nodeAt(from)!;
    if (node.isText) piece.textContent = doc.textBetween(from, to);
    else { piece.className = "pdf-note-math"; piece.innerHTML = drawMath(node.attrs.tex as string); const drawn = piece.querySelector(".katex"); if (drawn) fitFormula(drawn, mathOf(active!)); }
    if (node.isText && node.marks.length) piece.style.fontFamily = `"${familyName(fontOfStyle(styleOf(look, base)(node.marks).style).file)}"`;
    for (const m of mends) if (m.from <= from && m.to >= to) {
      if (m.glue) for (const [name, value] of stretched(m.glue, base.size)) piece.style.setProperty(name, value);
      // pdf-s and pdf-b are ends of lines, and those are drawn here.
      if (m.cls && m.cls !== "pdf-s" && m.cls !== "pdf-b" && m.cls !== "pdf-h") piece.classList.add(m.cls);
      if (m.spacing) piece.style.wordSpacing = px(m.spacing);
      if (m.shown !== undefined) { piece.dataset.shown = m.shown; piece.style.letterSpacing = px(m.tracking!); if (m.shift) piece.style.setProperty("--pdf-shift", px(m.shift)); if (m.apart) piece.style.setProperty("--pdf-apart", px(m.apart)); }
    }
    out.push(piece);
    if (ends.has(to)) { const end = document.createElement("span"); end.className = mends.some(m => m.cls === "pdf-h" && m.to === to) ? "pdf-note-end pdf-note-hyphen" : "pdf-note-end"; out.push(end); }
  }
  return out;
}
/** A capital with an accent is higher than the \strut of its row: by how much, pt (Latin Modern of 12 pt, measured in TeX). */
function overStrut(line: string): number {
  const old = active!.look.engine === "pdftex";
  return /[ÁÉÍÓÚÝ]/u.test(line) ? old ? .85 : .71 : /[ČĎĚŇŘŠŤŮŽ]/u.test(line) ? old ? .39 : line.includes("Ů") ? .53 : .25 : 0;
}
/** A cell of a column with a width has the lines of TeX, with its hyphens. Its text stays what it was: typing takes the lines away, and they are made again when the caret has left. */
const brokenCells = new WeakMap<HTMLElement, string>();
function breakCell(td: HTMLElement, width: number, justify: boolean, size: SizeName | null = null) {
  const text = td.textContent ?? "", key = [active!.version, width.toFixed(1), justify, size, td.className.includes("lab-cell-bold"), td.className.includes("lab-cell-italic"), text].join("|"), old = brokenCells.get(td);
  if (old === key || width < 20 || td.contains(document.activeElement) || old === undefined && [...td.childNodes].some(n => n.nodeType !== Node.TEXT_NODE)) return;
  // Two hyphens are drawn as a dash (word-foreign-ui.ts), and more spaces are one: there the browser breaks the lines.
  const plain = !!text && !/--|[^\S\u00a0]{2}|[^\S\u00a0 ]/u.test(text), marks = [...td.classList.contains("lab-cell-bold") ? [wordSchema.marks.bold.create()] : [], ...td.classList.contains("lab-cell-italic") ? [wordSchema.marks.italic.create()] : []];
  const look = active!.look, doc = S.paragraph.create(null, plain ? [wordSchema.text(text, marks)] : []), { laid } = plain ? lay(doc, { width, indent: 0, justify, base: size ? { style: {}, size: SIZES[size] } : body(look), notes: 0, note: true, loose: true }, look) : { laid: null };
  // One line whose spaces TeX made narrower would be two in the browser.
  if (laid && (laid.lines.length > 1 || laid.lines[0].spacing < 0)) { td.replaceChildren(...laidSpans({ doc, laid }, size ? { style: {}, size: SIZES[size] } : body(look))); td.classList.add("pdf-cell-laid"); td.oninput = () => td.classList.remove("pdf-cell-laid"); }
  else unbreakCell(td);
  brokenCells.set(td, key);
}
function unbreakCell(td: HTMLElement) {
  brokenCells.delete(td);
  if (!td.querySelector(".pdf-note-end")) return;
  td.classList.remove("pdf-cell-laid"); td.oninput = null;
  td.textContent = td.textContent;
}
/** After the caret has left a cell its lines are made again. */
document.addEventListener("focusout", e => { const card = (e.target as Element).closest?.<HTMLElement>(".lab-foreign-table .pdf-wide")?.closest<HTMLElement>(".lab-object"); if (card) requestAnimationFrame(() => { if (active && !crashed && card.isConnected && tables.has(card)) guarded(() => dressTable(card), undefined); }); });
/** Without the look every footnote is one text again. */
export function undrawNote(li: HTMLElement) {
  const own = drawnNotes.get(li);
  if (!own) return;
  drawnNotes.delete(li); li.classList.remove("pdf-note-laid"); if (!li.className) li.removeAttribute("class");
  li.textContent = own.text;
}
/** What the title pages say, as the source has it now; empty when they come from a PDF of the school or cannot be read. */
export function lookTitles(): string[] {
  const all = foundFor.map(t => t.replace(/(^|[^\\])%[^\n]*/gu, "$1")), group = "\\s*\\{((?:[^{}]|\\{[^{}]*\\})*)\\}";
  const of = (pattern: string, n = 1) => { for (const t of all) { const m = new RegExp(pattern, "u").exec(t); if (m) return [plainText(m[n]).replace(/\\\\|~/gu, " ").trim()]; } return []; };
  if (active!.look.id === "thesis") return all.some(t => /\\ThesisStart\s*\{(?:fe)?male\}/u.test(t)) ? [...of("\\\\TULtitle" + group + group, all.some(t => /\\documentclass\s*\[[^\]]*\bEN\b/u.test(t)) ? 2 : 1), ...of("\\\\TULauthor" + group)] : [];
  return all.some(t => /\\TitulniStrana(?![A-Za-z@])/u.test(t)) ? ["NazevPrace", "AutorPrace"].flatMap(name => of("\\\\(?:re)?newcommand\\*?\\s*\\{?\\s*\\\\" + name + "\\s*\\}?" + group)) : [];
}
/** Zoom and size are of the app, so the sheets can turn px of the window into those of the page. */
export const lookPaper = () => paper;
/** The parts of the page in order, with their cards, editors and kinds. */
export const lookParts = (): readonly PagePart[] => parts;

// ------------------------------------------------------------------------------------------------ tables and footnotes
type Table = { table: ForeignTable; source: string };
const tables = new Map<HTMLElement, Table>();
/** Remembers a table of the author, whose rules the page then draws where the PDF has them. */
export function lookTable(card: HTMLElement, table: ForeignTable, source: string) { tables.set(card, { table, source }); if (active && !crashed) guarded(() => dressTable(card), undefined); }
const uncommented = (text: string) => text.replace(/(^|[^\\])%[^\n]*/gu, "$1");
/** The parts of a long table (page-tables.ts); null: no long table, or one whose pages nobody can say here. */
export function longTable(card: HTMLElement): LongTable | null {
  const { table, source } = tables.get(card) ?? {};
  if (!table || !source || table.env !== "longtable") return null;
  const lines = table.lines, last = lines[lines.length - 1];
  return longParts([...lines.map((line, r) => source.slice(r ? lines[r - 1].next ?? lines[r - 1].end : table.spec.to, line.from)), source.slice(last.next ?? last.end)].map(uncommented));
}
/** The size of the letters a table has from the commands in front of it. A group that has ended, also its caption, says nothing about it. */
function tableSize(source: string): SizeName | null {
  let text = uncommented(source).replace(/\\[{}]/gu, "");
  for (let was = ""; was !== text;) { was = text; text = text.replace(/\{[^{}]*\}/gu, " "); }
  const name = [...text.matchAll(/\\(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)(?![A-Za-z@])/gu)].pop()?.[1];
  return name && name !== "normalsize" ? name as SizeName : null;
}
/** booktabs: \defaultaddspace is half an em. */
const addedSpace = (text: string) => [...text.matchAll(/\\addlinespace(?![A-Za-z@])\s*(?:\[([^\]]*)\])?/gu)].reduce((sum, m) => sum + (m[1] === undefined ? UNITS.em / 2 : lengthOf(m[1], 0) ?? 0), 0);
const TABLE_RULE = /\\(?:hline|cline|toprule|midrule|bottomrule|cmidrule)(?![A-Za-z@])/gu;
/** The space above and under the rules in what stands between two rows. */
function spacesBy(text: string): { over: number; under: number } {
  const rules = [...text.matchAll(TABLE_RULE)];
  return rules.length ? { over: addedSpace(text.slice(0, rules[0].index)), under: addedSpace(text.slice(rules[0].index)) } : { over: addedSpace(text), under: 0 };
}
/** \\[6pt]: the row is so much deeper. */
const deeper = (end: string) => Math.max(0, lengthOf(/\[([^\]]*)\]\s*$/u.exec(end)?.[1] ?? "", 0) ?? 0);
/** Letters of a \multirow stand in the middle of its rows. */
function middleRows(card: HTMLElement, table: ForeignTable, source: string) {
  const rows = [...card.querySelectorAll<HTMLTableRowElement>(".lab-foreign-table tr")];
  rows.forEach((tr, r) => { for (const td of tr.querySelectorAll<HTMLTableCellElement>("td")) {
    const cell = table.rows[r]?.[td.cellIndex], n = Number(cell && /^\s*\\multirow\s*(?:\[[^\]]*\]\s*)?\{\s*(\d+)\s*\}/u.exec(source.slice(cell.outer.from, cell.outer.to))?.[1]), last = rows[r + n - 1];
    let box = td.querySelector<HTMLElement>(":scope>.pdf-multirow");
    if (!(n > 1) || !last) { if (box) box.replaceWith(...box.childNodes); continue; }
    if (!box) { box = document.createElement("span"); box.className = "pdf-multirow"; box.append(...td.childNodes); td.append(box); }
    const own = tr.getBoundingClientRect(), end = last.getBoundingClientRect(), scale = pageZoom() * (Number(td.closest<HTMLElement>(".lab-foreign-table")!.style.zoom) || 1);
    box.style.top = px((end.bottom - own.bottom) / 2 / scale / PT);
  } });
}
const LINES = ["pdf-top", "pdf-bottom", "pdf-left", "pdf-right", "pdf-heavy", "pdf-heavy-bottom", "pdf-light", "pdf-light-bottom", "pdf-under", "pdf-over", "pdf-wide", "pdf-tight-left", "pdf-tight-right"];
const UNITS: Record<string, number> = { pt: 1, cm: 28.4528, mm: 2.84528, in: 72.27, bp: 1.00375, pc: 12, em: 11.75, ex: EX };
/** A length of the source in pt; `\\textwidth` and the like are `width`. Null: not a plain length. */
export function lengthOf(text: string, width: number): number | null {
  const m = /^\s*(\d*[.,]?\d*)\s*(pt|cm|mm|in|bp|pc|em|ex|\\(?:textwidth|linewidth|columnwidth|hsize))\s*$/u.exec(text);
  if (!m || !m[1] && m[2][0] !== "\\") return null;
  return (m[1] ? Number(m[1].replace(",", ".")) : 1) * (UNITS[m[2]] ?? width);
}
/** Figures with their caption above the picture. */
const overFigures = new Set<HTMLElement>();
/** Pictures of the author: as wide as the source says. Only custom properties, page-look.css uses them while the look is on. */
/** With hyperref (the thesis has it) and float, but without caption, the end of the line between a picture and its caption stays a space, so the picture stands
 *  half of it to the left, pt. */
const aside = (source: string, look: Look | undefined) => look?.id === "thesis" && !look.captions.strut && foundFor.some(t => /\\usepackage\s*(?:\[[^\]]*\]\s*)?\{(?:[^{}]*,)?\s*float\s*[,}]/u.test(t)) && /\\includegraphics\*?\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}[ \t]*(?:\n[ \t]*|[ \t])\\caption(?![A-Za-z@])/u.test(source) ? -1.956 : 0;
export function lookFigure(card: HTMLElement, figure: ForeignFigure, source: string) {
  const first = figure.parts[0]?.file ?? figure.file, over = !!figure.caption && !!first && figure.caption.from < first.from;
  card.classList.toggle("pdf-cap-over", over);
  if (over) overFigures.add(card); else overFigures.delete(card);
  const textWidth = active?.look.page.textWidth ?? (found && "look" in found ? found.look.page.textWidth : 0);
  if (!textWidth) return;
  const options = (place: { from: number } | null) => place ? /\\includegraphics\*?\s*(?:\[([^\]]*)\])?\s*\{$/u.exec(source.slice(0, place.from))?.[1] ?? "" : "";
  const beside = figure.parts.length ? 0 : aside(source, active?.look ?? (found && "look" in found ? found.look : undefined)), only = card.querySelector<HTMLElement>("img.lab-fig-img");
  if (beside) only?.style.setProperty("--pdf-aside", px(beside)); else only?.style.removeProperty("--pdf-aside");
  const size = (img: HTMLImageElement | null, text: string, room: number) => {
    const get = (name: string) => { const m = new RegExp(`(?:^|,)\\s*${name}\\s*=\\s*([^,]*)`, "u").exec(text); return m ? lengthOf(m[1].replace(/\\textheight/u, `${active?.look.page.textHeight ?? 0}pt`), room) : null; };
    const width = get("width"), height = get("height");
    if (!img || width === null && height === null) return;
    const put = () => {
      const ratio = img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0, both = width !== null && height !== null;
      if (both && !/keepaspectratio/u.test(text)) img.style.setProperty("--pdf-h", px(height));
      const wide = width === null ? ratio * height! : both && ratio && /keepaspectratio/u.test(text) ? Math.min(width, ratio * height) : width;
      if (wide) { img.style.setProperty("--pdf-w", px(wide)); img.classList.add("pdf-sized"); }
    };
    if (img.complete && img.naturalWidth) put(); else { put(); img.addEventListener("load", put, { once: true }); }
  };
  if (!figure.parts.length) { size(card.querySelector("img.lab-fig-img"), options(figure.file), textWidth); return; }
  const boxes = card.querySelectorAll<HTMLElement>(".lab-fig-part");
  figure.parts.forEach((part, i) => {
    const before = source.slice(0, part.file.from), at = before.lastIndexOf(`\\begin{${part.env}}`), width = lengthOf(/^\\begin\{\w+\}\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/u.exec(before.slice(at))?.[1] ?? "", textWidth);
    if (width) boxes[i]?.style.setProperty("--pdf-part", px(width));
    size(boxes[i]?.querySelector("img.lab-fig-img") ?? null, options(part.file), width ?? textWidth);
  });
  card.querySelector(".lab-fig-parts")?.classList.toggle("pdf-fill", /\\end\{(?:subfigure|minipage)\}\s*(?:%[^\n]*\n\s*)?\\hfill/u.test(source));
}
/** A table in \resizebox and the like is as wide as the source says; its own width changes with what is typed into it. */
const WRAPPED = /\\(?:resizebox|scalebox|adjustbox)(?![A-Za-z@])/u, scaled = new ResizeObserver(entries => { for (const { target } of entries) guarded(() => scaleTable(target.closest<HTMLElement>(".lab-object")!, target as HTMLElement), undefined); });
function scaleTable(card: HTMLElement, grid: HTMLElement) {
  const { table, source } = tables.get(card) ?? {}, now = Number(grid.style.zoom) || 1, wide = grid.getBoundingClientRect().width / pageZoom();
  if (!active || !table || !source || !wide) return;
  const room = active.look.page.textWidth, to = scaleOf(uncommented(source.slice(0, table.spec.from)), wide / now / PT, room, text => lengthOf(text, room));
  if (Math.abs(to / now - 1) * wide >= .75) {
    grid.style.zoom = to === 1 ? "" : to.toFixed(4);
    grid.style.setProperty("--pdf-scale", String(to));
  }
  // Its box stands around the axis of formulas. One that is lower than a line keeps the distance of lines from its caption instead of \lineskip.
  const { line } = active.look.body, high = grid.getBoundingClientRect().height / pageZoom() / PT / 2 + 3 * to, free = line - high - (active.look.captions.strut ? .3 * line : .13);
  grid.style.setProperty("--pdf-low", px(free > 0 && table.env !== "longtable" ? free - 1 : 0));
}
function undressTables() {
  scaled.disconnect();
  for (const card of overFigures) card.style.removeProperty("--pdf-under-cap");
  for (const box of [...tables.keys()].flatMap(card => [...card.querySelectorAll<HTMLElement>(".pdf-multirow")])) box.replaceWith(...box.childNodes);
  for (const card of tables.keys()) { const grid = card.querySelector<HTMLElement>(".lab-foreign-table"); grid?.classList.remove(...Object.keys(SIZES).map(name => "pdf-size-" + name)); for (const name of ["width", "zoom", "--pdf-scale", "--pdf-low"]) grid?.style.removeProperty(name); if (!grid?.getAttribute("style")) grid?.removeAttribute("style"); }
  for (const card of tables.keys()) { card.classList.remove("pdf-below", "pdf-long-table", "pdf-cap-wide", "pdf-bare"); card.style.removeProperty("--pdf-bare"); card.style.removeProperty("--pdf-under-cap"); }
  for (const card of tables.keys()) for (const td of card.querySelectorAll<HTMLElement>("td")) { unbreakCell(td); td.classList.remove(...LINES); for (const name of ["text-align", "width", "min-width", "max-width", "vertical-align", "padding-left", "--pdf-u", "--pdf-a", "--pdf-d"]) td.style.removeProperty(name); if (!td.className) td.removeAttribute("class"); if (!td.getAttribute("style")) td.removeAttribute("style"); }
}
/** How far under its caption a table or a picture stands. */
function underCap(card: HTMLElement, cap: Element, long = false) {
  // Without the caption package only the letters of its last line keep the table away, and \lineskip.
  const editor = [...views].find(v => cap.contains(v.dom)), laid = editor && lookLines(editor)[0]?.laid, words = laid && editor ? editor.state.doc.firstChild!.textBetween(laid.lines[laid.lines.length - 1]?.from ?? 0, editor.state.doc.firstChild!.content.size, "", " ") : cap.textContent ?? "";
  const { line, size } = active!.look.body, depth = /[gjpqyýQ,;()[\]/]/u.test(words) ? 2.45 : 0.13;
  card.style.setProperty("--pdf-under-cap", px(active!.look.captions.strut ? 10 : depth + (long ? line : 1) - (line - baselineIn(size, line))));
}
function dressTables() {
  for (const card of overFigures) { const cap = card.isConnected && [...card.children].find(c => c.classList.contains("lab-cap")); if (cap) underCap(card, cap); else if (!parts.some(p => p.card === card)) overFigures.delete(card); }
  for (const card of [...tables.keys()]) if (card.isConnected) dressTable(card); else if (!parts.some(p => p.card === card)) tables.delete(card); }
function dressTable(card: HTMLElement, { table, source }: Table = tables.get(card)!, letters = tableSize(source.slice(0, table.spec.from))) {
  const textWidth = active!.look.page.textWidth, columns: { align: string; left: boolean; right: boolean; width: number | null; fill: boolean; vertical: string; tightLeft: boolean; tightRight: boolean; even: boolean }[] = [];
  let spec = source.slice(table.spec.from, table.spec.to), bar = false, tight = false, before = "";
  while (/\*\{\d+\}\{[^{}]*\}/u.test(spec)) spec = spec.replace(/\*\{(\d+)\}\{([^{}]*)\}/u, (_, n: string, what: string) => what.repeat(Math.min(30, Number(n))));
  const group = (from: number) => { let depth = 0, i = from; do { if (spec[i] === "{") depth++; else if (spec[i] === "}") depth--; i++; } while (depth && i < spec.length); return spec.slice(from + 1, i - 1); };
  card.classList.toggle("pdf-below", !!table.caption && !capOver(table));
  // \LTcapwidth; the caption package does not take it.
  card.classList.toggle("pdf-long-table", table.env === "longtable"); card.classList.toggle("pdf-cap-wide", table.env === "longtable" && !!active!.look.captions.strut);
  for (let i = 0; i < spec.length; i++) {
    const c = spec[i];
    if (c === "{") i += group(i).length + 1;
    else if (c === "|") { bar = true; if (columns.length) columns[columns.length - 1].right = true; }
    else if (c === "@" && spec[i + 1] === "{") { tight = true; if (columns.length) columns[columns.length - 1].tightRight = true; }
    else if (c === ">" && spec[i + 1] === "{") before = group(i + 1);
    else if (/[lcrXpmbLCRYS]/u.test(c)) {
      const wide = "pmb".includes(c) && spec[i + 1] === "{" ? lengthOf(group(i + 1), textWidth) : null, own = /\\centering/u.test(before) ? "center" : /\\raggedleft/u.test(before) ? "right" : /\\raggedright/u.test(before) ? "left" : "";
      columns.push({ align: own || (c === "c" || c === "C" ? "center" : c === "r" || c === "R" ? "right" : "left"), left: bar, right: false, width: wide, fill: c === "X" || c === "Y", vertical: c === "m" ? "middle" : c === "b" ? "bottom" : "", tightLeft: tight, tightRight: false, even: !own });
      bar = tight = false; before = "";
    }
  }
  // tabularx: the X columns share what the others leave of its width. tabular*: the space between the columns does, with \extracolsep{\fill}.
  const filled = columns.filter(c => c.fill).length, spread = table.env !== "longtable" && !filled && /@\{\s*\\extracolsep\s*\{\s*\\fill\s*\}\s*\}/u.test(source.slice(table.spec.from, table.spec.to));
  const total = filled || spread ? lengthOf(/\\begin\{tabular[x*]\}\s*\{([^{}]*)\}\s*(?:\[[^\]]*\]\s*)?\{$/u.exec(source.slice(0, table.spec.from))?.[1] ?? "", textWidth) : null;
  const grid = card.querySelector<HTMLElement>(".lab-foreign-table"), cap = [...card.children].find(c => c.classList.contains("lab-cap"));
  if (capOver(table) && cap) {
    underCap(card, cap, table.env === "longtable");
  } else card.style.removeProperty("--pdf-under-cap");
  for (const name of Object.keys(SIZES)) grid?.classList.toggle("pdf-size-" + name, name === letters);
  if (grid) grid.style.width = total && !spread ? px(total) : "";
  if (grid && tables.has(card) && (table.lines.length < 3 || WRAPPED.test(source.slice(0, table.spec.from)))) { scaleTable(card, grid); scaled.observe(grid); }
  const rules = (from: number, to: number) => uncommented(source.slice(Math.max(0, from), Math.max(0, to)));
  const has = (text: string) => ({ line: /\\(?:hline|toprule|midrule|bottomrule)(?![A-Za-z@])/u.test(text), heavy: /\\(?:toprule|bottomrule)(?![A-Za-z@])/u.test(text), light: /\\midrule(?![A-Za-z@])/u.test(text), spaced: /\\(?:toprule|midrule|bottomrule|cmidrule)(?![A-Za-z@])/u.test(text), some: [...text.matchAll(/\\(?:cline|cmidrule(?:\[[^\]]*\])?(?:\([^)]*\))?)\{(\d+)-(\d+)\}/gu)].map(m => [Number(m[1]) - 1, Number(m[2]) - 1]) });
  const last = table.lines.length - 1, close = source.indexOf("\\end{", table.lines[last]?.end ?? 0), shared: [HTMLElement, boolean][] = [];
  card.querySelectorAll<HTMLTableRowElement>(".lab-foreign-table tr").forEach((tr, r) => {
    const line = table.lines[r];
    if (!line) return;
    const gap = r < last ? rules(line.end, table.rows[r + 1][0]?.outer.from ?? line.end) : "", [under, ...parts] = gap.split(PART_END);
    // What a long table prints on other pages, or under all of its rows, has its own rules around it.
    const above = has(rules(r ? table.lines[r - 1].end : table.spec.to, table.rows[r][0]?.outer.from ?? line.from).split(PART_END).pop()!), below = r === last ? has(rules(line.end, close < 0 ? source.length : close)) : parts.length ? has(under) : null;
    // Rules written before the first cell on its own row belong to its `outer` place.
    const own = has(rules(line.from, table.rows[r][0]?.from ?? line.from));
    // \\[6pt] and \addlinespace.
    const between = (from: number, to: number) => spacesBy(rules(from, to)), lead = between(r ? table.lines[r - 1].next ?? table.lines[r - 1].end : table.spec.to, table.rows[r][0]?.outer.from ?? line.from), tail = between(line.next ?? line.end, r < last ? table.rows[r + 1][0]?.outer.from ?? line.end : close < 0 ? source.length : close);
    const down = tail.over + (line.next === null ? 0 : deeper(uncommented(source.slice(line.end, line.next)))), up = lead.under + (r ? 0 : lead.over);
    const next = r < last ? has(under) : null, nextOwn = r < last && !parts.length ? has(rules(table.lines[r + 1].from, table.rows[r + 1][0]?.from ?? 0)) : null;
    for (const td of tr.querySelectorAll<HTMLTableCellElement>("td")) {
      const column = Number(td.dataset.col), end = column + td.colSpan - 1, in_ = (list: number[][]) => list.some(([a, b]) => column >= a && end <= b);
      td.classList.toggle("pdf-top", above.line || own.line || in_(above.some) || in_(own.some));
      td.classList.toggle("pdf-heavy", above.heavy || own.heavy);
      td.classList.toggle("pdf-light", above.light || own.light);
      td.classList.toggle("pdf-under", above.spaced || own.spaced);
      td.classList.toggle("pdf-over", !!below?.spaced || !!next?.spaced || !!nextOwn?.spaced);
      td.classList.toggle("pdf-bottom", !!below && (below.line || in_(below.some)));
      td.classList.toggle("pdf-heavy-bottom", !!below?.heavy);
      td.classList.toggle("pdf-light-bottom", !!below?.light);
      td.classList.toggle("pdf-left", !!columns[column]?.left);
      td.classList.toggle("pdf-right", !!columns[end]?.right);
      // \multicolumn has a column of its own.
      const cell = table.rows[r][td.cellIndex], many = cell && /^\s*\\multicolumn\s*\{\s*\d+\s*\}\s*\{\s*(\|*)[^{}|]*?([lcr])[^{}|]*(\|*)\s*\}/u.exec(source.slice(cell.outer.from, cell.outer.to));
      if (many) { td.classList.toggle("pdf-left", !!many[1] || !!columns[column - 1]?.right); td.classList.toggle("pdf-right", !!many[3]); }
      const one = td.colSpan > 1 || many ? null : columns[column], width = one?.width ? px(one.width) : "";
      td.classList.toggle("pdf-tight-left", !!columns[column]?.tightLeft);
      td.classList.toggle("pdf-tight-right", !!columns[end]?.tightRight);
      td.classList.toggle("pdf-wide", !!width || !!one?.fill && !!total);
      if (up) td.style.setProperty("--pdf-a", px(up)); else td.style.removeProperty("--pdf-a");
      if (down) td.style.setProperty("--pdf-d", px(down)); else td.style.removeProperty("--pdf-d");
      td.style.textAlign = many ? many[2] === "l" ? "left" : many[2] === "r" ? "right" : "center" : td.colSpan > 1 ? "center" : one?.align ?? "left";
      td.style.verticalAlign = one?.vertical ?? "";
      td.style.minWidth = td.style.maxWidth = width;
      td.style.width = width || (total && !spread && one ? one.fill ? `${100 / filled}%` : "1px" : "");
      if (one?.width) breakCell(td, one.width, one.even, letters); else if (one?.fill && total) shared.push([td, one.even]); else unbreakCell(td);
    }
  });
  for (const [td, even] of shared) breakCell(td, (parseFloat(getComputedStyle(td).width) || 0) / PT, even, letters);
  if (grid) spreadTable(grid, spread ? total : null, columns.length);
  for (const td of card.querySelectorAll<HTMLElement>(".lab-foreign-table td")) {
    const over = overStrut(td.querySelector(".pdf-note-end") ? [...td.childNodes].slice(0, [...td.children].findIndex(e => e.classList.contains("pdf-note-end"))).map(n => n.textContent).join("") : td.textContent ?? "");
    if (over) td.style.setProperty("--pdf-u", px(over)); else td.style.removeProperty("--pdf-u");
  }
  middleRows(card, table, source);
}
/** tabular* with \extracolsep{\fill}: what its columns leave of its width stands in front of every one but the first. */
function spreadTable(grid: HTMLElement, total: number | null, count: number) {
  const cells = [...grid.querySelectorAll<HTMLTableCellElement>("td")].filter(td => Number(td.dataset.col) > 0);
  for (const td of cells) td.style.removeProperty("padding-left");
  if (total === null || count < 2) return;
  // The browser rounds the width of every column, so what is still missing is shared once more.
  for (let i = 0; i < 2; i++) {
    const free = total - grid.getBoundingClientRect().width / pageZoom() / (Number(grid.style.zoom) || 1) / PT;
    if (free > 0) for (const td of cells) td.style.paddingLeft = px((parseFloat(getComputedStyle(td).paddingLeft) || 0) / PT + free / (count - 1));
  }
}
/** Numbers of the notes under the text: a thesis counts them anew in every chapter. */
export function numberNotes(blocks: HTMLElement, list: HTMLOListElement) {
  const chapters = !!active?.look.captions.byChapter, all = [...list.children] as HTMLLIElement[];
  if (!active) { for (const li of all) { delete li.dataset.number; } for (const el of blocks.querySelectorAll("[data-unsure]")) el.removeAttribute("data-unsure"); return; }
  let n = 0, at = 0, unsure = false;
  // Behind LaTeX with more marks than the page shows, nobody can say the number of the next one up to a chapter that counts anew.
  const doubted = new Set<Element>(bases.flatMap(b => b.card && b.doubt && b.doubt.notes > b.card.querySelectorAll("sup.lab-fn,.lab-raw.pdf-foot").length ? [b.card] : []));
  for (const card of blocks.querySelectorAll("[data-unsure=part]")) if (!doubted.has(card)) card.removeAttribute("data-unsure");
  for (const card of doubted) if (card.getAttribute("data-unsure") !== "part") card.setAttribute("data-unsure", "part");
  for (const el of blocks.querySelectorAll<HTMLElement>("sup.lab-fn,.lab-raw,.pdf-note-text,[data-unsure=part]" + (chapters ? ",.ProseMirror h1" : ""))) {
    if (el.tagName === "H1") { n = 0; unsure = false; continue; }
    if (el.dataset.unsure === "part") { unsure = true; continue; }
    // The text of a note in a table under it has the number of the last mark; a number the author wrote counts nothing.
    const under = el.matches(".pdf-note-text"), no = el.dataset.no ?? (under ? NOTE_UNDER.exec(el.dataset.source ?? "")?.[1]?.trim() : undefined);
    if (!under && !el.matches("sup.lab-fn,.pdf-foot")) { if (el.dataset.source && doubtIn(el.dataset.source)?.notes) unsure = true; continue; }
    if (!under && el.hasAttribute("data-unsure") !== (unsure && !no)) el.toggleAttribute("data-unsure", unsure && !no);
    if (!under && !no) n++;
    if (!under && el.closest(".pdf-long-table")) el.dataset.n = unsure ? "?" : String(n);
    if (all[at] && !el.matches(".lab-fn-lost,.pdf-foot-mark")) all[at++].dataset.number = no ?? (unsure || !n ? "?" : String(n));
  }
}
