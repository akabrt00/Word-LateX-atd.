// Opening and closing projects and files, and saving.
import { EditorView } from "codemirror";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import * as pdfjs from "pdfjs-dist";
import { DATA_FILE, showData } from "./data";
import { clearProblems, markProblemsInEditor } from "./problems";
import { $, assignDirty, baseName, current, dirty, mainFile, renderCrumb, root, setCurrent, setDirty, setMainFile, setRoot, setStatus, showLog, VIEWABLE } from "./core";
import { createEditorState, prefEffects, view } from "./editor";
import { isNotebook, leaveNotebook, notebookContent, stopKernel, updateNotebookView } from "./notebook";
import { readDocument, resolveFileConflict } from "./document-files";
import type { DocumentSession } from "./document-session";
import { documentProgress } from "./document-progress";
import { resetPdf } from "./preview";
import { setPaperless } from "./layout";
import { closeReader, isPaper, openReader } from "./reader";
import { closeTour, tourOnFirstProject } from "./tour";
import { restoreCursor, restoreSession, saveSession } from "./session";
import { loadSettings, resetSettings, toggleSettings } from "./settings";
import { pickPaper } from "./paper";
import { closeSide, sideFile } from "./split";
import { renderFileInfo } from "./statusbar";
import { refreshFiles } from "./sidebar";
import { dropTabs, noteOpened, resetTabs, showNoFile, stashEditor, takeStashed } from "./tabs";
import { canRunFile, resetTerminal } from "./terminal";
import { refreshIndex, refreshIndexSoon, VALUES_TEX } from "./texindex";
import { forgetRecentPath, renderRecent, showWelcome, touchRecentPath } from "./welcome";
import { revealStart } from "./start-screen";
import { addDraftSource, clearDraft, dismissDraftOffer, offerDraft } from "./recovery";
import { commitPendingFields } from "./word-pending";

let documentSession: DocumentSession | null = null;

export async function openFolder() {
  const picked = await open({ directory: true, multiple: false });
  if (typeof picked === "string") await openProject(picked);
}

export async function openProject(path: string, { requireMain = false } = {}) {
  const errEl = $("welcome-error");
  errEl.hidden = true;
  commitPendingFields();
  if (dirty) await save();

  let files: string[];
  try {
    files = await invoke<string[]>("list_files", { root: path });
  } catch {
    forgetRecentPath(path);
    renderRecent();
    errEl.textContent = `Projekt ${baseName(path)} nelze otevřít. Složka mohla být přesunutá, odstraněná nebo není přístupná.`;
    errEl.hidden = false;
    revealStart();
    if (requireMain) throw new Error(errEl.textContent);
    return;
  }

  await closeSide();
  await stopKernel();
  await resetTerminal();
  closeTour();
  dismissDraftOffer();
  setRoot(path);
  document.dispatchEvent(new CustomEvent("project-root", { detail: path }));
  documentSession = null;
  setCurrent(null);
  assignDirty(false);
  resetPdf();
  clearProblems();
  resetTabs();
  touchRecentPath(path);
  $("project-name").textContent = baseName(path);
  renderCrumb();
  setStatus("");
  showLog("Průběh", "", false);
  showWelcome(false);

  // Prefer a file that declares \documentclass as the compile root.
  // WORD-TEMPL-001a: the main file the wizard wrote into .tulwriter/project.json comes first (a semester work has a
  // tulthesis manual in podklady/, which the guess below would take).
  const declared = await invoke<string>("read_file", { root: path, rel: ".tulwriter/project.json" })
    .then(text => { const main = JSON.parse(text)?.main; return typeof main === "string" && files.includes(main) ? main : null; })
    .catch(() => null);
  setMainFile(declared ?? (files.includes("main.tex") ? "main.tex" : await findPaper(path, files)));
  await loadSettings(); // before the file list is drawn: it holds the saved file order
  // Back to where this project was left; a project opened for the first time starts on its paper.
  const hasPaper = files.some((f) => f.endsWith(".tex"));
  setPaperless(!hasPaper);
  if (!(await restoreSession(files)) || requireMain) {
    // A notes project starts on its index, its readme, or any note.
    const note = files.find((f) => /(^|\/)index\.md$/i.test(f)) ?? files.find((f) => /^readme\.md$/i.test(f)) ?? files.find((f) => /\.md$/i.test(f));
    if (files.includes(mainFile)) await openFile(mainFile);
    else if (!hasPaper && note) await openFile(note);
    else showNoFile();
  }
  refreshIndex().catch(() => {});
  if (requireMain && current !== mainFile) throw new Error(`Hlavní soubor ${mainFile} se nepodařilo otevřít. Dokument zůstává uložený ve složce ${path}.`);
  tourOnFirstProject();
}

/** The .tex file that declares \documentclass (projects from Overleaf often aren't main.tex). */
async function findPaper(path: string, files: string[]): Promise<string> {
  const tex = files.filter((f) => f.endsWith(".tex") && f !== VALUES_TEX && !f.startsWith(".")).sort((a, b) => a.split("/").length - b.split("/").length);
  const texts: { file: string; text: string }[] = [];
  for (const file of tex.slice(0, 40)) texts.push({ file, text: await invoke<string>("read_file", { root: path, rel: file }).catch(() => "") });
  return pickPaper(texts) ?? tex[0] ?? "main.tex";
}

export async function closeProject() {
  if (!root) return;
  commitPendingFields();
  if (dirty) await save();
  saveSession();
  await closeSide();
  await stopKernel();
  await resetTerminal();
  $("btn-run-file").hidden = true;
  closeTour();
  dismissDraftOffer();
  setRoot(null);
  document.dispatchEvent(new CustomEvent("project-root", { detail: null }));
  documentSession = null;
  setCurrent(null);
  assignDirty(false);
  resetPdf();
  clearProblems();
  resetTabs();
  leaveNotebook();
  toggleSettings(false);
  // Settings are per project; the welcome screen always uses the default look.
  resetSettings();
  document.documentElement.removeAttribute("data-density");
  document.documentElement.style.removeProperty("--editor-fs");
  renderRecent();
  showWelcome(true);
}

export const listDirs = async (): Promise<string[]> => (root ? invoke<string[]>("list_dirs", { root }) : []);

export async function listFiles(): Promise<string[]> {
  if (!root) return [];
  return invoke<string[]>("list_files", { root });
}

// The editor pane shows exactly one of: the text editor, notebook cells, a file preview, or
// (with no file open) a hint.
export function setMainView(which: "editor" | "notebook" | "preview" | "data" | "none") {
  if (which !== "preview") closeReader(); // its Highlight button goes with it
  $("no-file").hidden = which !== "none";
  $("data-view").hidden = which !== "data";
  if (which !== "data") $("data-view").replaceChildren();
  $("editor").hidden = which !== "editor";
  $("notebook-view").hidden = which !== "notebook";
  $("file-preview").hidden = which !== "preview";
  $("btn-run-file").hidden = !canRunFile();
  renderFileInfo();
  if (which !== "preview") {
    previewJob++;
    $("file-preview").replaceChildren();
  }
}

export const IMAGE_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml" };
export let previewJob = 0;

// PDFs and images (figures, mostly) open as a picture of themselves in the editor pane.
export async function showFilePreview(rel: string) {
  const box = $("file-preview");
  const job = ++previewJob;
  box.replaceChildren();
  closeReader();
  try {
    const bytes = new Uint8Array(await invoke<ArrayBuffer>("read_binary", { root, rel }));
    const ext = rel.slice(rel.lastIndexOf(".") + 1).toLowerCase();
    // Papers to read open in the reader, with selectable text and highlights.
    if (isPaper(rel)) {
      await openReader(rel, bytes, box, () => job !== previewJob);
      return;
    }
    const frag = document.createDocumentFragment();
    if (ext === "pdf") {
      const doc = await pdfjs.getDocument({ data: bytes }).promise;
      const dpr = window.devicePixelRatio || 1;
      const room = Math.max(200, box.clientWidth - 48);
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const base = page.getViewport({ scale: 1 });
        // Fit the pane, but don't blow a small figure up past twice its real size.
        const cssWidth = Math.min(room, base.width * 2);
        const vp = page.getViewport({ scale: (cssWidth / base.width) * dpr });
        const canvas = document.createElement("canvas");
        canvas.width = vp.width;
        canvas.height = vp.height;
        canvas.style.width = `${cssWidth}px`;
        await page.render({ canvasContext: canvas.getContext("2d")!, viewport: vp }).promise;
        frag.appendChild(canvas);
      }
    } else {
      const img = new Image();
      img.alt = rel;
      img.src = URL.createObjectURL(new Blob([bytes], { type: IMAGE_MIME[ext] ?? "application/octet-stream" }));
      img.onload = () => URL.revokeObjectURL(img.src);
      frag.appendChild(img);
    }
    if (job === previewJob) box.replaceChildren(frag);
  } catch (e) {
    if (job !== previewJob) return;
    const note = document.createElement("div");
    note.className = "empty";
    note.textContent = `Couldn't preview ${rel}: ${e}`;
    box.replaceChildren(note);
  }
}

/** `keepMain`: the file is a part of the paper that is open (WORD-FILES-001). */
export async function openFile(rel: string, keepMain = false) {
  if (!root) return;
  commitPendingFields();
  if (dirty) await save();
  if (rel === sideFile) await closeSide(); // one editor per file: it moves to the main pane
  stashEditor(); // the file being left keeps its undo history, cursor and scroll
  if (VIEWABLE.test(rel)) {
    setCurrent(rel);
    assignDirty(false);
    leaveNotebook();
    noteOpened(rel);
    renderCrumb();
    setMainView("preview");
    await refreshFiles();
    await showFilePreview(rel);
    return;
  }
  let text: string;
  let openedSession: DocumentSession;
  try {
    const snapshot = await readDocument(root, rel);
    text = snapshot.content;
    openedSession = snapshot.session;
  } catch (e) {
    // Gone or unreadable (deleted outside the app, say): don't leave a dead tab behind.
    setStatus(`Couldn't open ${rel}: ${e}`, "err");
    await dropTabs((tab) => tab === rel);
    return;
  }
  if (DATA_FILE.test(rel)) {
    // Data opens as a table and plot; to edit it as text, open it to the side.
    setCurrent(rel);
    assignDirty(false);
    leaveNotebook();
    noteOpened(rel);
    renderCrumb();
    setMainView("data");
    showData(rel, text);
    await refreshFiles();
    return;
  }
  setCurrent(rel);
  documentSession = openedSession;
  const back = takeStashed(rel, text);
  const project = root, revision = openedSession.revision;
  if (back) {
    view.setState(back.state);
    // Theme, Vim keys or line numbers may have changed while this tab was in the background.
    view.dispatch({ effects: prefEffects() });
    requestAnimationFrame(() => { view.scrollDOM.scrollTop = back.scroll; });
  } else {
    view.setState(createEditorState(text, rel));
  }
  // RECOVERY-001: text typed here before a crash or a forced quit is offered back, on every return to the file.
  void offerDraft(project, rel, text, revision, {
    apply: (content, file) => {
      if (root !== project || current !== file || $("editor").hidden) return false;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: content } });
      return true;
    },
    open: async (file) => { if (root === project) await openFile(file); },
  });
  assignDirty(false);
  noteOpened(rel);
  if (!back) restoreCursor(rel); // a tab reopened from a saved session returns to its place
  renderCrumb();
  if (!keepMain && rel.endsWith(".tex") && /^[^%\n]*\\documentclass(?!(?:\[[^\]]*\])?\{subfiles\})/mu.test(text)) setMainFile(rel);
  markProblemsInEditor();
  await refreshFiles();
  await updateNotebookView(text);
}

/** Opens `rel` if it isn't already open and puts the cursor on `line` (1-based). */
export async function revealLine(rel: string, line: number, col = 0) {
  if (current !== rel) await openFile(rel);
  if ($("editor").hidden || line < 1) return; // notebooks and previews have no lines to go to
  const target = view.state.doc.line(Math.min(line, view.state.doc.lines));
  view.dispatch({
    selection: { anchor: Math.min(target.from + col, target.to) },
    effects: EditorView.scrollIntoView(target.from, { y: "center" }),
  });
  view.focus();
}

export async function save() {
  if (!root || !current) return;
  // A cell or caption of the Word page still being typed is a part of what is saved.
  commitPendingFields();
  // A preview or a data table has nothing to write, and must never overwrite the file.
  if (VIEWABLE.test(current) || DATA_FILE.test(current)) return;
  if (!dirty) return;
  const session = documentSession;
  if (!session) throw new Error("Soubor nemá načtenou revizi. Znovu jej otevřete.");
  const project = root, rel = current;
  const content = isNotebook() ? notebookContent() : view.state.doc.toString();
  try {
    await session.save(content);
  } catch (error) {
    setStatus(`Neuloženo: ${rel}. Vaše úpravy zůstávají v editoru.`, "err");
    await resolveFileConflict(error, rel, async () => {
      if (root !== project || current !== rel || documentSession !== session) return;
      const snapshot = await readDocument(project, rel);
      documentSession = snapshot.session;
      documentProgress.invalidate();
      view.setState(createEditorState(snapshot.content, rel));
      await updateNotebookView(snapshot.content);
      setDirty(false);
      markProblemsInEditor();
      setStatus(`Načtena aktuální verze: ${rel}`, "ok");
    });
    // Abort tab/project closing and compilation, even after an explicit reload.
    throw new Error(`Uložení ${rel} bylo zastaveno. ${String(error)}`);
  }
  // Typing while IPC is in flight must leave the new edits dirty.
  if (root === project && current === rel && documentSession === session) {
    const now = isNotebook() ? notebookContent() : view.state.doc.toString();
    setDirty(now !== content);
    if (!dirty) void clearDraft(project, rel);
    if (dirty) throw new Error("Během ukládání přibyly další úpravy. Uložte soubor znovu.");
  }
  refreshIndexSoon(); // new labels, citations or figure cells
}

/** The open file was renamed or moved on disk: the next save goes to its new place. */
export function retargetMain(moved: (rel: string) => string) {
  if (documentSession) documentSession.rel = moved(documentSession.rel);
}

// RECOVERY-001: the main editor's unsaved text, wherever it is shown (LaTeX or Word mode).
addDraftSource(() => {
  if (!dirty) return null;
  const doc = labDocument();
  return doc ? { root: doc.root, rel: doc.rel, content: doc.source, revision: doc.diskRevision } : null;
});

/** Identity follows the current main-editor session, including project and tab changes. */
export function labDocument() {
  if (!root || !current || !documentSession || isNotebook() || $("editor").hidden) return null;
  return { root, rel: current, session: documentSession, doc: view.state.doc,
    source: view.state.doc.toString(), diskRevision: documentSession.revision };
}
