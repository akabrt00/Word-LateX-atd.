// WORD-SHELL-001: Word-style window chrome (title bar + status bar) shown only in "Word" mode.
// Everything here proxies existing controls; no editing logic lives in this file.
import "./word-chrome.css";
import { spellLabel, type SpellState } from "./word-spell-edit";

type Slot = { el: HTMLElement; parent: Node; next: Node | null };

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;

/** Remember where an element lives so it can be moved into the chrome and put back exactly. */
function remember(el: HTMLElement | null): Slot | null {
  return el && el.parentNode ? { el, parent: el.parentNode, next: el.nextSibling } : null;
}
function restore(slot: Slot | null) {
  if (!slot || slot.el.parentNode === slot.parent && slot.el.nextSibling === slot.next) return;
  // The original next sibling may have been removed meanwhile; then append at the end.
  const next = slot.next && slot.next.parentNode === slot.parent ? slot.next : null;
  slot.parent.insertBefore(slot.el, next);
}

/** Coalesce bursts of DOM mutations into one update per animation frame. */
function throttled(fn: () => void) {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(); });
  };
}

function iconButton(id: string, icon: string, label: string, title = label) {
  const b = document.createElement("button");
  b.type = "button";
  b.id = id;
  b.className = "ws-btn";
  b.setAttribute("aria-label", label);
  b.title = title;
  b.innerHTML = `<span aria-hidden="true">${icon}</span>`;
  return b;
}

function span(id: string, text = "") {
  const s = document.createElement("span");
  s.id = id;
  s.className = "ws-item";
  s.textContent = text;
  return s;
}

export function initWordChrome(): void {
  const app = byId("app");
  if (!app) return;

  // Capture original positions BEFORE anything is moved.
  const modesSlot = remember(byId("lab-modes"));
  const findSlot = remember(document.querySelector<HTMLElement>(".rb-quick .rb-find"));

  // ---------- Title bar ----------
  const top = document.createElement("header");
  top.id = "ws-top";
  top.dataset.tauriDragRegion = ""; // empty parts of the bar drag the window, like #titlebar
  const modes = document.createElement("div");
  modes.id = "ws-modes";
  const quick = document.createElement("div");
  quick.className = "ws-quick";
  const proxies: [HTMLButtonElement, string][] = [
    [iconButton("ws-save", "💾", "Uložit", "Uložit (Ctrl+S)"), "btn-save"],
    [iconButton("ws-undo", "↶", "Zpět", "Zpět (Ctrl+Z)"), "word-undo"],
    [iconButton("ws-redo", "↷", "Znovu", "Znovu (Ctrl+Y)"), "word-redo"],
  ];
  for (const [proxy, targetId] of proxies) {
    const target = byId<HTMLButtonElement>(targetId);
    proxy.onmousedown = e => e.preventDefault(); // the caret stays in the text
    proxy.onclick = () => byId<HTMLButtonElement>(targetId)?.click();
    if (target) {
      const sync = () => { proxy.disabled = target.disabled; };
      new MutationObserver(sync).observe(target, { attributes: true, attributeFilter: ["disabled"] });
      sync();
    }
    quick.append(proxy);
  }
  const title = document.createElement("div");
  title.id = "ws-title";
  title.dataset.tauriDragRegion = "";
  const titleMain = document.createElement("span");
  titleMain.className = "ws-title-main";
  const titleMeta = document.createElement("span");
  titleMeta.className = "ws-title-meta";
  title.append(titleMain, titleMeta);
  const search = document.createElement("div");
  search.id = "ws-search-slot";
  const pdf = document.createElement("button");
  pdf.type = "button";
  // WORD-COMPILE-001: one button saves, compiles and shows the finished PDF over the whole window
  // (word-compile.ts). Writing itself has no PDF beside the text.
  pdf.id = "ws-compile";
  pdf.className = "ws-btn ws-pdf";
  pdf.textContent = "▶ Kompilovat";
  pdf.title = "Uložit, přeložit a ukázat hotové PDF (Ctrl+Enter)";
  pdf.setAttribute("aria-label", "Kompilovat a ukázat hotové PDF");
  pdf.onclick = () => document.dispatchEvent(new CustomEvent("word-compile"));
  top.append(modes, quick, title, search, pdf);
  app.prepend(top);

  // Title: first heading of the projected document, else the file name.
  // Save state source: #source-state[data-state] ("saved"/"unsaved", set by preview.ts from
  // documentProgress, covers all open editors); fallback = #tab.dirty class (core.ts renderCrumb).
  const blocks = byId("lab-blocks");
  const tab = byId("tab");
  const sourceState = byId("source-state");
  const fileName = () => (tab?.textContent ?? "").replace(/[\s•●]+$/u, "").trim();
  const updateTitle = throttled(() => {
    const heading = blocks?.querySelector("h1, h2, h3, .lab-word-heading");
    const file = fileName();
    const main = heading?.textContent?.trim() || file || "Dokument";
    const unsaved = sourceState?.dataset.state
      ? sourceState.dataset.state === "unsaved"
      : !!tab?.classList.contains("dirty");
    const meta = [file, unsaved ? "Neuložené změny" : "Uloženo"].filter(Boolean).join(" · ");
    if (titleMain.textContent !== main) titleMain.textContent = main;
    titleMeta.textContent = ` — ${meta}`;
  });
  if (tab) new MutationObserver(updateTitle).observe(tab, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class"] });
  if (sourceState) new MutationObserver(updateTitle).observe(sourceState, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["data-state"] });

  // ---------- Status bar ----------
  const status = document.createElement("footer");
  status.id = "ws-status";
  const words = span("ws-words", "Počet slov: 0");
  const lang = span("ws-lang", "Čeština");
  // WORD-SPELL-001: the language item says whether the text is really spell checked (word-spell-ui.ts).
  const showSpell = (state: SpellState) => {
    const { text, title } = spellLabel(state);
    lang.textContent = text;
    lang.title = title;
    lang.dataset.spell = state;
  };
  showSpell("unknown");
  document.addEventListener("word-spell", (e) => showSpell((e as CustomEvent<SpellState>).detail));
  const pdfState = span("ws-pdf-state");
  // WORD-NUM-001: whether the numbers on the page are the template's numbers of this very text.
  const numbers = span("ws-numbers");
  const NUMBERS: Record<string, [string, string]> = {
    none: ["Čísla určí překlad", "Tabulky, obrázky, rovnice a nadpisy čísluje šablona. Čísla se ukážou po překladu."],
    old: ["Čísla z minulého překladu", "Text se od posledního překladu změnil. Nová čísla ukáže další překlad."],
    current: ["✓ Čísla podle šablony", "Čísla na stránce jsou stejná jako v PDF."],
  };
  const showNumbers = (state: string) => {
    if (numbers.dataset.state === state) return;
    numbers.dataset.state = state;
    [numbers.textContent, numbers.title] = NUMBERS[state];
  };
  showNumbers("none");
  document.addEventListener("word-numbers", (e) => showNumbers((e as CustomEvent<string>).detail));
  const message = span("ws-message");
  message.setAttribute("aria-hidden", "true"); // #status-text is already the live region
  const gap = document.createElement("span");
  gap.className = "ws-gap";

  const scale = byId<HTMLSelectElement>("ux-scale");
  const steps = ["0.8", "1", "1.25", "1.5"];
  const zoom = document.createElement("input");
  zoom.type = "range";
  zoom.id = "ws-zoom";
  zoom.min = "0";
  zoom.max = String(steps.length - 1);
  zoom.step = "1";
  zoom.setAttribute("aria-label", "Lupa");
  const minus = iconButton("ws-zoom-out", "−", "Zmenšit");
  const plus = iconButton("ws-zoom-in", "+", "Zvětšit");
  const fit = document.createElement("button");
  fit.type = "button";
  fit.id = "ws-fit";
  fit.className = "ws-btn ws-fit";
  fit.textContent = "Na šířku";
  fit.setAttribute("aria-label", "Přizpůsobit na šířku");
  const zoomLabel = span("ws-zoom-label");
  const zoomBox = document.createElement("div");
  zoomBox.className = "ws-zoom";
  zoomBox.append(fit, minus, zoom, plus, zoomLabel);

  const syncZoom = () => {
    const value = scale?.value ?? "1";
    const isFit = value === "fit";
    const index = steps.indexOf(value);
    zoom.value = String(index >= 0 ? index : 1);
    fit.setAttribute("aria-pressed", String(isFit));
    zoomLabel.textContent = isFit ? "Na šířku" : `${Math.round(Number(value) * 100)} %`;
  };
  // Drive the existing <select>; its own onchange (hybrid-modes.ts) applies the zoom.
  const setScale = (value: string) => {
    if (!scale) return;
    if (scale.value !== value) {
      scale.value = value;
      scale.dispatchEvent(new Event("change", { bubbles: true }));
    }
    syncZoom();
  };
  const stepIndex = () => (scale?.value === "fit" ? 1 : Math.max(0, steps.indexOf(scale?.value ?? "1")));
  zoom.oninput = () => setScale(steps[Number(zoom.value)]);
  minus.onclick = () => setScale(steps[Math.max(0, stepIndex() - (scale?.value === "fit" ? 0 : 1))]);
  plus.onclick = () => setScale(steps[Math.min(steps.length - 1, stepIndex() + (scale?.value === "fit" ? 0 : 1))]);
  fit.onclick = () => setScale("fit");
  scale?.addEventListener("change", syncZoom);
  syncZoom();

  status.append(words, lang, pdfState, numbers, message, gap, zoomBox);
  app.append(status);

  // Word count over the editable projection text; nested matches are counted once.
  const textSel = ".lab-structural, .lab-word-text, .lab-word-heading";
  // One key changes one block; the words of the others were counted before.
  const counted = new WeakMap<HTMLElement, { text: string; n: number }>();
  const wordsIn = (el: HTMLElement) => {
    const text = el.textContent ?? "", known = counted.get(el);
    if (known?.text === text) return known.n;
    let n = 0;
    for (const token of text.split(/\s+/u)) if (/[\p{L}\p{N}]/u.test(token)) n++;
    counted.set(el, { text, n });
    return n;
  };
  const updateWords = () => {
    let n = 0;
    for (const el of blocks?.querySelectorAll<HTMLElement>(textSel) ?? []) {
      if (el.parentElement?.closest(textSel)) continue;
      n += wordsIn(el);
    }
    words.textContent = `Počet slov: ${n}`;
  };
  const onBlocks = throttled(() => { updateWords(); updateTitle(); });
  if (blocks) new MutationObserver(onBlocks).observe(blocks, { childList: true, subtree: true, characterData: true });

  const freshness = byId("pdf-freshness");
  const updatePdfState = () => {
    const s = freshness?.dataset.state;
    pdfState.textContent = s === "current" ? "Aktuální PDF" : s === "stale" ? "Zastaralé PDF" : freshness?.hasAttribute("data-found") ? "PDF z\u00a0dřívějška" : "PDF zatím nevzniklo";
  };
  if (freshness) new MutationObserver(updatePdfState).observe(freshness, { attributes: true, attributeFilter: ["data-state", "data-found"] });

  const statusText = byId("status-text");
  const updateMessage = () => { message.textContent = statusText?.textContent?.trim() ?? ""; };
  if (statusText) new MutationObserver(updateMessage).observe(statusText, { childList: true, subtree: true, characterData: true });

  // ---------- Mode handling: move shared controls in/out of the chrome ----------
  const apply = (mode: string | undefined) => {
    if (mode === "word") {
      if (modesSlot) modes.append(modesSlot.el);
      if (findSlot) search.append(findSlot.el);
      onBlocks();
    } else {
      restore(modesSlot);
      restore(findSlot);
    }
  };
  document.addEventListener("lab-mode", (e) => apply((e as CustomEvent<string>).detail));

  updateTitle();
  updateWords();
  updatePdfState();
  updateMessage();
  apply(document.documentElement.dataset.labMode);
}
