import "./word-backstage.css";
import { importDocxChecked, slidesProject } from "./slides-guard";
import { DOCX_IN_SLIDES } from "./slides-ui";
import { detailsName } from "./details-name";
import { openThesisCheck } from "./thesis-check-ui";

// WORD-SHELL-001: Word-like "Soubor" backstage. It only mirrors and clicks
// existing controls; it never owns document state.

type SectionId = "info" | "open" | "save" | "export" | "settings";

const MENU: ReadonlyArray<[SectionId, string]> = [
  ["info", "Informace"],
  ["open", "Otevřít"],
  ["save", "Uložit"],
  ["export", "Exportovat PDF"],
  ["settings", "Možnosti"],
];

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, children: Array<Node | string> = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const child of children) node.append(child);
  return node;
}

function clickById(id: string): void {
  const target = document.getElementById(id);
  if (target instanceof HTMLButtonElement && target.disabled) return;
  target?.click();
}

function isDisabled(id: string): boolean {
  const target = document.getElementById(id);
  return !target || (target instanceof HTMLButtonElement && target.disabled);
}

export function initWordBackstage(): void {
  const app = document.getElementById("app");
  const trigger = document.getElementById("rb-tab-file");
  if (!app || !trigger || document.getElementById("ws-backstage")) return;

  const root = el("div", { id: "ws-backstage", hidden: true });
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Soubor");
  // A click on an empty place focuses the Backstage itself, so Esc and the Tab trap below still get the keys.
  root.tabIndex = -1;
  root.style.outline = "none";

  // Left column
  const nav = el("nav", { className: "wb-nav" });
  nav.setAttribute("aria-label", "Soubor");
  const back = el("button", { id: "wb-back", type: "button", textContent: "← Zpět" });
  back.setAttribute("aria-label", "Zpět do dokumentu");
  nav.append(back, el("div", { className: "wb-sep" }));
  const menuButtons = new Map<SectionId, HTMLButtonElement>();
  for (const [id, label] of MENU) {
    const b = el("button", { id: `wb-${id}`, type: "button", textContent: label });
    b.setAttribute("aria-controls", `wb-section-${id}`);
    menuButtons.set(id, b);
    nav.append(b);
  }

  // Right area
  const main = el("div", { className: "wb-main" });
  const sections = new Map<SectionId, HTMLElement>();
  const section = (id: SectionId, title: string): HTMLElement => {
    const s = el("section", { id: `wb-section-${id}`, className: "wb-section", hidden: true });
    s.setAttribute("aria-label", title);
    sections.set(id, s);
    main.append(s);
    return s;
  };
  const bigButton = (label: string, onClick: () => void): HTMLButtonElement => {
    const b = el("button", { type: "button", className: "wb-big", textContent: label });
    b.addEventListener("click", onClick);
    return b;
  };

  // Informace
  const infoTitle = el("h2");
  const infoFile = el("p", { className: "wb-sub" });
  const infoSave = el("li");
  const infoPdf = el("li");
  const detailsBtn = Object.assign(bigButton(`${detailsName()}…`, () => { close(); clickById("btn-semester-details"); }), { id: "wb-details" });
  section("info", "Informace").append(
    infoTitle,
    infoFile,
    el("ul", { className: "wb-facts" }, [infoSave, infoPdf]),
    el("div", { className: "wb-actions" }, [detailsBtn]),
    el("p", { className: "wb-note", textContent: "Písmo, okraje a titulní strana se řídí šablonou TUL." }),
  );

  // Otevřít
  // WORD-SLIDES-001: a presentation does not take a chapter from Word; the button says why (slides-guard.ts).
  const docxBtn = Object.assign(bigButton("Importovat z Wordu (.docx)…", () => { close(); void importDocxChecked(); }), { id: "wb-docx" });
  section("open", "Otevřít").append(
    el("h2", { textContent: "Otevřít" }),
    el("p", { textContent: "Otevřít jiný projekt" }),
    el("div", { className: "wb-actions" }, [bigButton("Otevřít projekt…", () => { close(); clickById("btn-open"); })]),
    el("p", { textContent: "Vložit text z dokumentu Wordu jako novou kapitolu" }),
    el("div", { className: "wb-actions" }, [docxBtn]),
  );

  // Uložit
  const saveBtn = bigButton("Uložit (Ctrl+S)", () => { clickById("btn-save"); close(); });
  section("save", "Uložit").append(
    el("h2", { textContent: "Uložit" }),
    el("div", { className: "wb-actions" }, [saveBtn]),
    el("p", { className: "wb-note", textContent: "Uložení samo neobnoví PDF." }),
  );

  // Exportovat PDF
  // WORD-COMPILE-001: in Word mode the compile shows the finished PDF over the whole window.
  const compileBtn = bigButton("Překompilovat", () => {
    close();
    if (document.documentElement.dataset.labMode === "word") document.dispatchEvent(new CustomEvent("word-compile"));
    else clickById("btn-compile");
  });
  const exportBtn = bigButton("Uložit PDF…", () => { clickById("ux-export"); close(); });
  // WORD-CHECK-001: before the PDF goes out, the pre-submission check (it only reads).
  const checkBtn = Object.assign(bigButton("Kontrola před odevzdáním…", () => { close(); void openThesisCheck(trigger); }), { id: "wb-check" });
  section("export", "Exportovat PDF").append(
    el("h2", { textContent: "Exportovat PDF" }),
    el("div", { className: "wb-actions" }, [compileBtn, exportBtn]),
    el("p", { className: "wb-note", textContent: "PDF vzniká z LaTeXu, obsah dokumentu se nemění." }),
    el("p", { textContent: "Před odevzdáním zkontrolujte odkazy, citace, obrázky a zbytky ukázkového textu šablony." }),
    el("div", { className: "wb-actions" }, [checkBtn]),
  );

  // Možnosti
  section("settings", "Možnosti").append(
    el("h2", { textContent: "Možnosti" }),
    el("div", { className: "wb-actions" }, [bigButton("Nastavení aplikace", () => { close(); clickById("btn-settings"); })]),
  );

  root.append(nav, main);
  app.append(root);

  function select(id: SectionId): void {
    for (const [key, b] of menuButtons) {
      if (key === id) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    for (const [key, s] of sections) s.hidden = key !== id;
  }

  function refresh(): void {
    const project = document.getElementById("project-name")?.textContent?.trim() ?? "";
    const file = (document.getElementById("tab")?.textContent ?? "").replace(/[\s•●]+$/u, "").trim();
    infoTitle.textContent = project || "Projekt";
    infoFile.textContent = file ? `Soubor: ${file}` : "Žádný otevřený soubor";
    const saveDisabled = isDisabled("btn-save");
    // Same source as the title bar: #source-state covers every open editor; the Save button can be
    // enabled even with nothing to save, so it is only the fallback.
    const state = document.getElementById("source-state")?.dataset.state;
    const unsaved = state ? state === "unsaved" : !saveDisabled;
    infoSave.textContent = unsaved ? "Máte neuložené změny" : "Všechny změny jsou uložené";
    const pdfState = document.getElementById("pdf-freshness")?.dataset.state;
    infoPdf.textContent = pdfState === "current" ? "PDF je aktuální" : pdfState === "stale" ? "PDF je zastaralé" : document.getElementById("pdf-freshness")?.hasAttribute("data-found") ? "PDF je z\u00a0dřívějška" : "PDF zatím nevzniklo";
    saveBtn.disabled = saveDisabled;
    compileBtn.disabled = isDisabled("btn-compile");
    exportBtn.disabled = isDisabled("ux-export");
    detailsBtn.textContent = `${detailsName()}…`;
    docxBtn.disabled = slidesProject();
    docxBtn.title = docxBtn.disabled ? DOCX_IN_SLIDES : "";
  }

  function open(): void {
    if (!root.hidden) return;
    refresh();
    select("info");
    root.hidden = false;
    trigger?.setAttribute("aria-expanded", "true");
    back.focus();
  }

  function close(): void {
    if (root.hidden) return;
    root.hidden = true;
    trigger?.setAttribute("aria-expanded", "false");
    if (trigger instanceof HTMLElement && trigger.offsetParent !== null) trigger.focus();
  }

  trigger.setAttribute("aria-controls", "ws-backstage");
  trigger.setAttribute("aria-expanded", "false");
  trigger.addEventListener("click", () => {
    if (root.hidden) open();
    else close();
  });
  back.addEventListener("click", close);
  for (const [id, b] of menuButtons) b.addEventListener("click", () => select(id));

  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null);
    if (items.length === 0) { event.preventDefault(); return; }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === root || !root.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !root.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  });

  document.addEventListener("lab-mode", () => {
    const mode = document.documentElement.dataset.labMode;
    if (mode !== "word") close();
  });
}
