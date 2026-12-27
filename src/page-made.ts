// WORD-WYSIWYG-001, part 4: the last PDF of the paper for the Word page. Its text says where the pages begin (page-flow.ts), and
// what the template made itself (title pages, contents, lists, bibliography) is shown as pictures of these pages.
import { invoke } from "@tauri-apps/api/core";
import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { mainFile, root } from "./core";
import { picturesLayer } from "./darkpdf";
import { documentProgress } from "./document-progress";
import { matchPages, pageLines, type FlowText, type PageMatch, type PaperHints, type PdfLine, type PdfPage } from "./page-flow";
import { sameNames, sameText } from "./page-sheets-plan";
import { onPaper } from "./preview";

/** The lines of every page; `y` in PDF points from the top of the page. */
export type PaperText = { page: number; lines: PdfLine[]; height: number; width: number }[];
/** `readAt`: which state of the text a PDF found on the disk was first seen with. */
let doc: PDFDocumentProxy | null = null, own = false, readAt = -1, text: PaperText | null = null, job = 0, place = "", listener: () => void = () => {};
/** The text of the last PDF, or null while there is none. */
export const paperText = () => text;
/** `changed`: another PDF was read, or there is none any more. */
export function initMade(changed: () => void) {
  listener = changed;
  onPaper((next, rel) => {
    // Notes and other texts of the project can be shown in the preview too.
    if (next && rel.split("/").pop() !== pdfName()) return;
    if (next) { place = root + "|" + mainFile; void take(next, false); } else drop();
  });
}
/** The status bar knows only the PDF of this session; one found on the disk is told to it here. */
function tellFound() { document.getElementById("pdf-freshness")?.toggleAttribute("data-found", own && !!text); }
const pdfName = () => mainFile.replace(/\.tex$/iu, "").split("/").pop() + ".pdf";
function drop() {
  job++;
  if (own) void doc?.destroy();
  doc = null; own = false; tellFound();
  if (text) { text = null; listener(); }
  place = "";
}
async function take(next: PDFDocumentProxy, mine: boolean) {
  const now = ++job, before = own ? doc : null, out: PaperText = [];
  for (let i = 1; i <= next.numPages; i++) {
    const page = await next.getPage(i), { width, height } = page.getViewport({ scale: 1 }), { items } = await page.getTextContent();
    if (now !== job) { if (mine) void next.destroy(); return; }
    out.push({ page: i, lines: pageLines(items, height), width, height });
    // Between two pages the browser takes what was typed.
    await new Promise(done => setTimeout(done, 0));
  }
  if (now !== job) { if (mine) void next.destroy(); return; }
  doc = next; own = mine; text = out; tellFound();
  void before?.destroy();
  listener();
}
/** A project that was compiled before has its PDF on the disk: it is read once, off the way of the first drawing. */
export function wantPaper() {
  const here = root + "|" + mainFile;
  if (!root || !mainFile || place === here) return;
  if (doc) drop();
  place = here;
  // Nobody knows what was typed since that compile, but what is typed from now on is newer than it.
  readAt = documentProgress.unsaved.size ? -1 : documentProgress.revision;
  const rel = "build/" + pdfName(), at = job;
  setTimeout(async () => {
    try {
      const bytes = await invoke<ArrayBuffer>("read_binary", { root, rel });
      if (at !== job || place !== here) return;
      const next = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
      if (at === job && place === here) await take(next, true); else void next.destroy();
    } catch { /* not compiled yet */ }
  }, 60);
}

// ------------------------------------------------------------------------------------------------ comparing
let worker: Worker | null | undefined, asked = 0;
const waiting = new Map<number, (answer: { match: PageMatch; same: boolean }) => void>();
/** What the title pages and the contents show: the headings of the paper, its title and author. */
export type PaperNames = { headings: string[]; titles: string[]; hints: PaperHints };
/** How many of the last lines stand where the look has the lines of the footer (`feet`, pt). */
function footOf(lines: PdfLine[], feet: readonly number[]): number {
  let n = 0;
  while (n < lines.length && feet.some(y => Math.abs(lines[lines.length - 1 - n].y * 72.27 / 72 - y) < 2)) n++;
  return n;
}
/** Compares the paper with the PDF in a worker; without one (it could not start) here, when there is nothing else to do. */
export function comparePaper(flow: FlowText[], names: PaperNames, feet: readonly number[]): Promise<{ match: PageMatch; same: boolean } | null> {
  const pages = text?.map(p => ({ page: p.page, lines: p.lines.map(l => l.text), foot: footOf(p.lines, feet) }));
  if (!pages) return Promise.resolve(null);
  if (worker === undefined) try {
    worker = new Worker(new URL("./page-match.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; match: PageMatch; same: boolean }>) => { waiting.get(e.data.id)?.(e.data); waiting.delete(e.data.id); };
    worker.onerror = () => { worker = null; for (const [id, done] of waiting) { waiting.delete(id); done(here(pages, flow, names)); } };
  } catch { worker = null; }
  if (!worker) return new Promise(done => requestIdleCallback(() => done(here(pages, flow, names)), { timeout: 2000 }));
  return new Promise(done => { const id = ++asked; waiting.set(id, done); worker!.postMessage({ id, pages, flow, names }); });
}
const here = (pages: PdfPage[], flow: FlowText[], names: PaperNames) => ({ match: matchPages(pages, flow, names.hints), same: sameText(pages.flatMap(p => p.lines), flow.map(t => t.sure ?? t.text)) && sameNames(pages.flatMap(p => p.lines), names.headings, names.titles) });

/** Is the text newer than the PDF the pages show? Null: nobody knows (a PDF found on the disk, nothing was changed since). */
export const paperStale = (): boolean | null => own ? documentProgress.revision !== readAt || null : documentProgress.pdfState === "unknown" ? null : documentProgress.pdfState === "stale";

// ------------------------------------------------------------------------------------------------ pictures
/** One picture: a page, or a strip of it (from, to in PDF points from the top of the page). */
export type Shot = { page: number; from: number; to: number };
type Drawn = { shot: Shot; near: boolean; key: string; task: RenderTask | null; job: number };
const shots = new Map<HTMLElement, Drawn>();
let near: IntersectionObserver | null = null, scaleOf: () => number = () => 1;
const DARK = () => document.documentElement.dataset.theme !== "light";
/** Pictures are drawn only within one screen of the view and let go when they leave it, so a long paper takes no more memory. */
export function initShots(scroller: HTMLElement, scale: () => number) {
  scaleOf = scale;
  near = new IntersectionObserver(entries => {
    for (const e of entries) {
      const it = shots.get(e.target as HTMLElement);
      if (!it) continue;
      it.near = e.isIntersecting;
      if (it.near) void draw(e.target as HTMLElement); else release(e.target as HTMLElement, it);
    }
  }, { root: scroller, rootMargin: "100% 0px" });
  new MutationObserver(redrawShots).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.addEventListener("resize", redrawShots);
}
export function showShot(box: HTMLElement, shot: Shot) {
  const it = shots.get(box);
  if (it) { const same = it.shot.page === shot.page && Math.abs(it.shot.from - shot.from) < .01 && Math.abs(it.shot.to - shot.to) < .01; it.shot = shot; if (!same && it.near) void draw(box); return; }
  shots.set(box, { shot, near: false, key: "", task: null, job: 0 });
  near?.observe(box);
}
export function dropShot(box: HTMLElement) {
  const it = shots.get(box);
  if (it) release(box, it);
  shots.delete(box); near?.unobserve(box);
}
/** Zoom, the scale of the screen or the theme changed: pictures in view are drawn again, the old ones stay until then. */
export function redrawShots() { for (const [box, it] of shots) if (it.near) void draw(box); }
const clear = (box: HTMLElement) => { for (const c of box.querySelectorAll("canvas")) { c.width = c.height = 0; c.remove(); } };
function release(box: HTMLElement, it: Drawn) { it.job++; it.task?.cancel(); it.task = null; it.key = ""; clear(box); }
async function draw(box: HTMLElement) {
  const it = shots.get(box), from = doc;
  if (!it || !from || it.shot.page > from.numPages) return;
  const scale = scaleOf() * 96 / 72 * (window.devicePixelRatio || 1), dark = DARK(), key = [job, it.shot.page, it.shot.from, it.shot.to, scale.toFixed(4), dark].join("|");
  if (it.key === key) return;
  it.key = key;
  const now = ++it.job;
  it.task?.cancel();
  try {
    const page: PDFPageProxy = await from.getPage(it.shot.page);
    if (now !== it.job) return;
    const viewport = page.getViewport({ scale, offsetY: -it.shot.from * scale }), canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width); canvas.height = Math.max(1, Math.round((it.shot.to - it.shot.from) * scale));
    // Without a background the paper of the app is seen under the letters, light or dark.
    it.task = page.render({ canvasContext: canvas.getContext("2d")!, viewport, background: "rgba(0,0,0,0)" });
    await it.task.promise;
    if (now !== it.job) return;
    const pictures = dark ? await picturesLayer(canvas, page, viewport).catch(() => null) : null;
    if (now !== it.job) return;
    clear(box);
    canvas.className = "pdf-shot-page";
    box.append(canvas, ...pictures ? [pictures] : []);
  } catch { if (now === it.job) it.key = ""; }
}
