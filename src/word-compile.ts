// WORD-COMPILE-001: in Word mode you write without a PDF beside the text. "▶ Kompilovat" saves,
// compiles with the existing build (#btn-compile) and shows the finished PDF over the whole window.
// "← Zpět k úpravám" (or Esc) returns to the same place: the editor is only covered, never re-rendered.
// The saved pane layout (localStorage) is not touched: the PDF pane is hidden/shown with CSS only.
import "./word-compile.css";
import { documentProgress } from "./document-progress";
import { rerenderPdfSoon } from "./preview";
import { compileFailureHint, readableError } from "./ux-texts";

export function initWordCompile(): void {
  const root = document.documentElement;
  const app = document.getElementById("app");
  const pane = document.getElementById("pdf-pane");
  if (!app || !pane || document.getElementById("wv-bar")) return;

  const bar = document.createElement("div");
  bar.id = "wv-bar";
  bar.hidden = true;
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Hotové PDF");
  const back = document.createElement("button");
  back.type = "button";
  back.id = "wv-back";
  back.textContent = "← Zpět k úpravám (Esc)";
  const title = document.createElement("div");
  title.id = "wv-title";
  const state = document.createElement("span");
  state.id = "wv-state";
  state.setAttribute("role", "status");
  bar.append(back, title, state);

  const error = document.createElement("div");
  error.id = "wv-error";
  error.hidden = true;
  error.setAttribute("role", "alert");
  const errorText = document.createElement("p");
  const errorHint = Object.assign(document.createElement("p"), { className: "wv-hint" });
  const errorBack = document.createElement("button");
  errorBack.type = "button";
  errorBack.textContent = "← Zpět k úpravám";
  error.append(Object.assign(document.createElement("h2"), { textContent: "PDF se nepodařilo vytvořit" }), errorText, errorHint, errorBack);
  app.append(bar, error);

  const statusText = document.getElementById("status-text");
  const statusBox = document.getElementById("status");
  const docTitle = () => document.querySelector("#ws-title .ws-title-main")?.textContent?.trim() || "Dokument";
  let lastFocus: HTMLElement | null = null;
  let waiting = false;

  const isOpen = () => root.dataset.wordView === "pdf";
  function open(what = "hotové PDF") {
    if (!isOpen()) {
      lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      document.dispatchEvent(new CustomEvent("word-view", { detail: true })); // remember caret + scroll
      root.dataset.wordView = "pdf";
      bar.hidden = false;
    }
    title.innerHTML = "";
    title.append(Object.assign(document.createElement("strong"), { textContent: docTitle() }), " — " + what);
    back.focus({ preventScroll: true });
    // The pane was display:none while writing; redraw the pages at the full-window width.
    rerenderPdfSoon();
  }
  function close() {
    if (!isOpen()) return;
    delete root.dataset.wordView;
    bar.hidden = true;
    error.hidden = true;
    waiting = false;
    rerenderPdfSoon();
    const target = lastFocus && lastFocus.isConnected ? lastFocus : null;
    lastFocus = null;
    // The text editor puts the caret back where it was; otherwise focus returns to what had it.
    document.dispatchEvent(new CustomEvent("word-view", { detail: false }));
    if (!document.activeElement?.closest(".ProseMirror")) target?.focus({ preventScroll: true });
  }
  function showState() {
    const busy = pane!.getAttribute("aria-busy") === "true";
    if (busy) { state.textContent = "Překládám dokument…"; state.dataset.state = "busy"; error.hidden = true; return; }
    const failed = statusBox?.classList.contains("err");
    if (waiting && failed) {
      state.textContent = "Překlad se nezdařil";
      state.dataset.state = "err";
      errorText.textContent = readableError(statusText?.textContent ?? "") || "Kompilace se nezdařila.";
      // a compile saves first; when that failed, the text is not saved (ux-a11y-4)
      errorHint.textContent = compileFailureHint(documentProgress.unsaved.size);
      error.hidden = false;
      errorBack.focus({ preventScroll: true });
    } else {
      const fresh = document.getElementById("pdf-freshness")?.dataset.state;
      state.textContent = fresh === "current" ? "✓ Aktuální PDF" : fresh === "stale" ? "PDF je starší než text" : "";
      state.dataset.state = fresh ?? "";
    }
    waiting = false;
  }
  new MutationObserver(() => { if (isOpen()) showState(); }).observe(pane, { attributes: true, attributeFilter: ["aria-busy"] });
  new MutationObserver(() => { if (isOpen() && pane!.getAttribute("aria-busy") !== "true") showState(); })
    .observe(document.getElementById("pdf-freshness") ?? pane, { attributes: true, attributeFilter: ["data-state"] });

  /** Save + compile with the existing build, then show the PDF over the whole window. */
  function compile() {
    const button = document.getElementById("btn-compile") as HTMLButtonElement | null;
    open();
    if (!button || button.disabled) { showState(); return; }
    waiting = true;
    error.hidden = true;
    button.click();
    if (pane!.getAttribute("aria-busy") === "true") showState();
  }

  back.onclick = close;
  errorBack.onclick = close;
  document.addEventListener("keydown", e => {
    const ctrlEnter = e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey;
    // An open dialog (a comment, a footnote) keeps its keys: no compile behind it, and Esc closes the dialog.
    if (document.querySelector("dialog[open]")) {
      if (ctrlEnter && root.dataset.labMode === "word") e.preventDefault(); // the global Ctrl+Enter skips prevented keys
      return;
    }
    // Ctrl+Enter compiles everywhere in Writer; in Word mode it also shows the finished PDF.
    if (ctrlEnter && root.dataset.labMode === "word") {
      e.preventDefault(); e.stopPropagation(); compile(); return;
    }
    if (e.key === "Escape" && isOpen() && !document.querySelector("#ws-backstage:not([hidden])")) {
      e.preventDefault(); e.stopPropagation(); close();
    }
  }, true);
  document.addEventListener("lab-mode", e => { if ((e as CustomEvent<string>).detail !== "word") close(); });
  document.addEventListener("word-compile", compile);
  // WORD-DIFF-001: an already rendered PDF (the comparison of versions), without a new compile.
  document.addEventListener("word-show-pdf", e => { if (root.dataset.labMode === "word") { open((e as CustomEvent<string>).detail); state.textContent = ""; delete state.dataset.state; } });
  document.addEventListener("word-hide-pdf", close);
}
