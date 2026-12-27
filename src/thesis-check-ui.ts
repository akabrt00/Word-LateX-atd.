import { invoke } from "@tauri-apps/api/core";
import { EditorView } from "@codemirror/view";
import { current, mainFile, root } from "./core";
import { view } from "./editor";
import { editDocumentDetails } from "./document-metadata";
import { labDocument, listFiles, revealLine } from "./project";
import { sideFile, sideView } from "./split";
import { detailsName } from "./details-name";
import { appearance, appearanceListeners } from "./appearance";
import { checkThesis, type Finding } from "./thesis-check";
import { gatherPaper, inComment, pdfStateOf, templateOf, unchanged, wordAction } from "./thesis-check-view";
import { createThesisCheckPanel, type CheckRun, type RevealOutcome, type ThesisCheckPanel } from "./thesis-check-panel";

// WORD-CHECK-001 step 2: "Kontrola před odevzdáním" in the app. It reads the paper (the open editors as they are,
// the other files from the disk) and shows the findings; a click goes to the place through Word mode's own jump
// (the `lab-reveal` event of hybrid-modes.ts) or, in LaTeX mode, the editor's. Nothing is written.

/** Detail of the `lab-reveal` event; hybrid-modes.ts fills `shown` when it takes the event. */
export interface RevealDetail { file: string; line: number; col: number; shown: "exact" | "near" | "file" | "none" | "busy"; }

/** The panel starts under the ribbon (Word mode) or the row of tabs, so it never covers their buttons. */
function place() {
  if (!panel?.isOpen) return;
  const mode = labMode();
  const under = document.getElementById(mode === "latex" ? "work" : "word-toolbar")?.getBoundingClientRect();
  // The size of the interface zooms the window: a place read from it has the zoom, a length written gets it, and 100vh gets it as well.
  const zoom = appearance.uiScale || 1, high = window.innerHeight / zoom;
  const top = under?.height ? Math.round((mode === "latex" ? under.top : under.bottom) / zoom) + 8 : 132;
  panel.element.style.setProperty("--tc-top", `${Math.max(8, Math.min(top, Math.round(high) - 240))}px`);
  panel.element.style.setProperty("--tc-high", `${Math.floor(high)}px`);
}

let panel: ThesisCheckPanel | null = null;
const labMode = () => document.documentElement.dataset.labMode ?? "latex";

async function runCheck(): Promise<CheckRun> {
  const project = root;
  if (!project) throw new Error("Nejdřív otevřete dokument.");
  const main = mainFile;
  const projectFiles = await listFiles();
  // What is in an editor counts, saved or not; the rest is read from the disk.
  const open = new Map<string, string>();
  const doc = labDocument();
  if (doc && doc.root === project) open.set(doc.rel, doc.source);
  if (sideFile && sideView) open.set(sideFile, sideView.state.doc.toString());
  const read = async (rel: string) => open.get(rel) ?? await invoke<string>("read_file", { root: project, rel }).catch(() => null);
  const paper = await gatherPaper(main, projectFiles, read);
  const template = templateOf(await invoke<string>("read_file", { root: project, rel: ".tulwriter/project.json" }).catch(() => null));
  const badge = document.getElementById("pdf-freshness");
  const pdf = pdfStateOf(!!badge && !badge.hidden, badge?.dataset.state);
  if (root !== project) throw new Error("Mezitím se otevřel jiný dokument. Spusťte kontrolu znovu.");
  const result = checkThesis({ main, files: paper.files, bibs: paper.bibs, projectFiles, template, pdf });
  const texts = new Map<string, string>();
  for (const f of [...paper.files, ...paper.bibs]) texts.set(f.path, f.text);
  return { root: project, result, texts };
}

/** A ribbon button that can be pressed (it may sit on a tab that is not shown right now). */
const clickable = (id: string) => {
  const target = document.getElementById(id);
  return target instanceof HTMLButtonElement && !target.disabled ? target : null;
};

/** The text of a file as the editor has it now, or null when it is not open in the main editor. */
function editorText(file: string): string | null {
  const doc = labDocument();
  return doc && doc.rel === file ? doc.source : null;
}

const MOVED = "Text se od kontroly změnil, místo může být posunuté. Spusťte kontrolu znovu.";

/** In LaTeX mode: the line and column, then the finding's text selected when the file is as it was checked. */
async function revealInSource(finding: Finding, at: { line: number; col: number }, run: CheckRun): Promise<RevealOutcome | void> {
  await revealLine(finding.file, at.line, at.col);
  if (current !== finding.file) return;
  const now = editorText(finding.file), checked = run.texts.get(finding.file);
  if (now === null || checked === undefined || !unchanged(checked, now)) return { note: MOVED };
  const line = view.state.doc.line(Math.min(at.line, view.state.doc.lines));
  const from = Math.min(line.from + at.col, line.to), to = Math.min(from + Math.max(0, finding.length), view.state.doc.length);
  view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
}

async function reveal(finding: Finding, at: { line: number; col: number }, run: CheckRun): Promise<RevealOutcome | void> {
  if (root !== run.root) return { note: "Mezitím se otevřel jiný dokument. Spusťte kontrolu znovu." };
  const mode = labMode();
  const detail: RevealDetail = { file: finding.file, line: at.line, col: at.col, shown: "none" };
  const pageReveal = () => !document.dispatchEvent(new CustomEvent("lab-reveal", { detail, cancelable: true }));
  if (mode === "latex") return revealInSource(finding, at, run);
  if (mode !== "word") {
    // Hybrid: the source is beside the page. The page follows in the open file; another file opens in the source.
    if (current === finding.file) pageReveal();
    return revealInSource(finding, at, run);
  }
  // Word mode never moves the hidden source editor's caret by itself: typing would then go where nobody sees it.
  // Some findings are fixed in a dialog, not in the text.
  const action = wordAction(finding);
  if (action === "details") {
    // The same dialog as the Údaje práce (Údaje prezentace) button; a project without that form goes to the place instead.
    let unsupported = false;
    await editDocumentDetails({ orElse: () => { unsupported = true; } });
    if (!unsupported) return { note: `Ukázkové údaje přepíšete v okně ${detailsName()}.` };
    if (root !== run.root) return;
  }
  const sources = action === "sources" && clickable("wc-sources");
  if (sources) { sources.click(); return { note: "Zdroj najdete v okně Zdroje." }; }
  const taken = pageReveal();
  const checked = run.texts.get(finding.file), now = editorText(finding.file);
  const moved = checked !== undefined && now !== null && !unchanged(checked, now);
  if (taken && detail.shown === "busy") return { note: "Stránka se právě načítá. Zkuste to za okamžik znovu." };
  // A comment inside the text (a TODO note) has its paragraph on the page, but is not seen there either.
  const hidden = checked !== undefined && inComment(checked, finding.offset);
  if (taken && (detail.shown === "near" || (hidden && detail.shown !== "none"))) return { note: "Toto místo je ve zdrojovém textu, který se na stránce nezobrazuje (například poznámka). Ukazuji nejbližší text.", action: sourceAction(finding, at, run) };
  if (taken && detail.shown !== "none") return moved ? { note: MOVED } : undefined;
  // The page cannot show it (a file that is not on the page, the beginning of the document): the source text can.
  return { note: `Toto místo se na stránce nezobrazuje. Je v souboru ${finding.file} na řádku ${at.line}.`, action: sourceAction(finding, at, run) };
}

/** Shows the place in the source text: Hybrid mode has the page and the source side by side. */
function sourceAction(finding: Finding, at: { line: number; col: number }, run: CheckRun): RevealOutcome["action"] {
  const hybrid = document.querySelector<HTMLButtonElement>('#lab-modes [data-mode="hybrid"]');
  if (!hybrid || hybrid.disabled) return undefined;
  return {
    label: "Ukázat ve zdrojovém textu",
    run: async () => {
      if (root !== run.root) return;
      if (labMode() !== "hybrid") hybrid.click();
      if (labMode() !== "hybrid") return;
      await revealInSource(finding, at, run);
    },
  };
}

/** Opens the panel (made on first use) and runs the check. Again while open: checks again. */
export function openThesisCheck(opener?: Element | null): Promise<void> {
  if (!panel) {
    panel = createThesisCheckPanel({ run: runCheck, reveal, showLines: () => labMode() !== "word" });
    // Line numbers are shown outside Word mode only.
    document.addEventListener("lab-mode", () => { panel?.redraw(); requestAnimationFrame(place); });
    window.addEventListener("resize", place);
    // The browser measures with another size of the interface only from its next frame.
    appearanceListeners.push(() => requestAnimationFrame(() => requestAnimationFrame(place)));
    const watch = new ResizeObserver(place);
    for (const id of ["work", "word-toolbar"]) { const box = document.getElementById(id); if (box) watch.observe(box); }
  }
  const opened = panel.open(opener);
  place();
  return opened;
}
