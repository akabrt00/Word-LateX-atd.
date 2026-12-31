// WORD-INSERT-001: the Insert tab (karta Vložení) of Word mode and how inserted objects look on the page.
// Everything ends as one source edit through the host (one Ctrl+Z); the LaTeX forms live in word-objects.ts.
import "./word-insert.css";
import { drawMath } from "./word-math";
import { invoke } from "@tauri-apps/api/core";
import { open as openFile } from "@tauri-apps/plugin-dialog";
import { wordSchema } from "./word-syntax";
import { loadMathLive } from "./equation";
import type { AtomEdit, WordBlock } from "./word-edit";
import {
  encodeObject, fromVisual, mathOk as defaultMathOk, newTable, repairNote, repairTable, MAX_COLUMNS, MAX_ROWS, WIDTHS,
  type Align, type EquationObject, type FigureObject, type FixedCell, type Placement, type TableObject, type Width, type WordObject,
} from "./word-objects";
import { alignHere, boldAt, cellAlignAt, insertColumn, insertRow, mergeRight, removeColumn, removeRow, spanAt, splitCell, startOf, toggleBold, toggleHeader } from "./word-table";
import { holdsTyped } from "./word-pending";
import { nextTab } from "./word-tabs";

export type InsertHost = {
  /** The text block with the caret, if any. */
  current(): WordBlock | undefined;
  /** True when the caret is in a table, figure or equation: a new object then goes after it. */
  inObject(): boolean;
  /** True, with the reason in the note, while changes are tracked: such an object would be refused, so its dialog is not opened at all. */
  refused?(): boolean;
  /** Puts one object line at the caret (splitting the paragraph) or after the object, as one source edit. */
  insertBlock(line: string): boolean;
  note(message: string): void;
  root(): string | null;
};
export type ObjectHost = {
  /** Replaces this object's source line; an empty string removes the object. Says whether it is in the source.
   *  "quiet": the page shows the change already (text still being typed), so it is not drawn again. */
  replace(line: string, quiet?: boolean): boolean;
  root(): string | null;
  /** "keep": the page is about to be drawn again and the message must outlive it. */
  note(message: string, keep?: boolean): void;
};

const NEWPAGE = String.raw`\newpage`;
// Text symbols exist in the Latin Modern text font; the rest is written as inline maths ($\alpha$).
const TEXT_SYMBOLS = ["°", "±", "×", "·", "–", "—", "…", "„", "“", "§", "€", "‰", "µ", "½", "©"];
const MATH_SYMBOLS: [string, string][] = [
  ["α", "alpha"], ["β", "beta"], ["γ", "gamma"], ["δ", "delta"], ["λ", "lambda"], ["μ", "mu"], ["π", "pi"], ["σ", "sigma"],
  ["Δ", "Delta"], ["Σ", "Sigma"], ["Ω", "Omega"], ["≈", "approx"], ["≤", "leq"], ["≥", "geq"], ["≠", "neq"], ["∞", "infty"],
  ["→", "rightarrow"], ["√", "sqrt{x}"],
];
const PALETTE: [string, string][] = [
  ["α", String.raw`\alpha`], ["β", String.raw`\beta`], ["σ", String.raw`\sigma`], ["Σ", String.raw`\sum`], ["√", String.raw`\sqrt{}`],
  ["x²", "^{2}"], ["xᵢ", "_{i}"], ["a/b", String.raw`\frac{a}{b}`], ["≤", String.raw`\leq`], ["≈", String.raw`\approx`],
  ["±", String.raw`\pm`], ["∞", String.raw`\infty`], ["∫", String.raw`\int`], ["x̄", String.raw`\bar{x}`],
];

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = Object.assign(document.createElement(tag), props) as HTMLElementTagNameMap[K];
  node.append(...children);
  return node;
};
export const button = (text: string, props: Record<string, unknown> = {}) => el("button", { type: "button", textContent: text, ...props });

// ---------- dialogs ----------
let dialog: HTMLDialogElement | null = null;
/** The text, cell or caption written in last. A closed dialog or menu gives it the keyboard back, as Word does, and not the ribbon. */
let lastText: HTMLElement | null = null;
function backToText() {
  // The browser gives the keyboard back while the dialog leaves, and its caret can stay outside the text: letters would be lost.
  const now = document.activeElement, lost = !!lastText && now === lastText && !lastText.contains(getSelection()?.anchorNode ?? null);
  if (lost) lastText!.blur();
  if (lastText?.isConnected && (lost || !now || now === document.body || now.closest("#word-toolbar,.wi-popup"))) lastText.focus({ preventScroll: true });
}
export function modal(title: string, body: HTMLElement, okLabel: string, onOk: () => string | null, extra?: HTMLButtonElement, canClose = () => true) {
  dialog?.remove();
  const own = dialog = el("dialog", { id: "wi-dialog", className: "wi-dialog" });
  const error = el("p", { className: "wi-error", hidden: true });
  error.setAttribute("role", "alert");
  const ok = button(okLabel, { className: "wi-primary", id: "wi-ok" });
  const cancel = button("Zrušit", { id: "wi-cancel" });
  const buttons = el("div", { className: "wi-buttons" }, ...(extra ? [extra] : []), cancel, ok);
  dialog.append(el("h2", { textContent: title }), body, error, buttons);
  document.body.append(dialog);
  const close = () => { own.close(); own.remove(); if (dialog === own) dialog = null; backToText(); };
  cancel.onclick = () => { if (canClose()) close(); };
  own.addEventListener("cancel", e => { if (canClose()) close(); else e.preventDefault(); });
  ok.onclick = () => {
    const problem = onOk();
    if (problem) { error.textContent = problem; error.hidden = false; return; }
    close();
  };
  own.showModal();
  return { dialog: own, ok, error, close };
}
export function segmented<T extends string>(options: [T, string][], value: T, name: string) {
  const box = el("div", { className: "wi-seg" });
  box.setAttribute("role", "radiogroup");
  box.setAttribute("aria-label", name);
  let current = value;
  const buttons = options.map(([v, label]) => {
    const b = button(label);
    b.dataset.value = v;
    b.setAttribute("role", "radio");
    b.onclick = () => { current = v; sync(); box.dispatchEvent(new Event("change")); };
    return b;
  });
  const sync = () => buttons.forEach(b => b.setAttribute("aria-checked", String(b.dataset.value === current)));
  box.append(...buttons);
  sync();
  return { box, get: () => current };
}
export const row = (label: string, ...content: (Node | string)[]) =>
  el("div", { className: "wi-row" }, el("label", { textContent: label }), ...content);

/** Equation dialog: LaTeX input with a palette and a live KaTeX preview. */
/** WORD-UNLOCK-001: a formula of the author has its own check (rows, inner environments) and its own preview. */
export type MathRules = { ok: (tex: string) => boolean; shown: (tex: string) => string };
export function equationDialog(initial: { tex: string; kind: "numbered" | "display" | "inline" }, kinds: ("numbered" | "display" | "inline")[],
  done: (tex: string, kind: "numbered" | "display" | "inline") => void, remove?: () => void, own?: MathRules) {
  const mathOk = own?.ok ?? defaultMathOk, shown = own?.shown ?? ((tex: string) => tex);
  const input = el("textarea", { id: "wi-tex", className: "wi-mono", value: initial.tex, rows: own ? Math.min(8, Math.max(2, initial.tex.split("\n").length)) : 2, spellcheck: false });
  input.setAttribute("aria-label", "Rovnice v zápisu LaTeX");
  const preview = el("div", { className: "wi-preview", id: "wi-preview" });
  preview.setAttribute("aria-live", "polite");
  const palette = el("div", { className: "wi-palette" }, ...PALETTE.map(([label, tex]) => {
    const b = button(label, { title: tex });
    b.onclick = () => {
      const { selectionStart: a, selectionEnd: z, value } = input;
      input.value = value.slice(0, a) + tex + value.slice(z);
      const caret = a + (tex.includes("{}") ? tex.indexOf("{}") + 1 : tex.length);
      input.focus(); input.setSelectionRange(caret, caret); draw();
    };
    return b;
  }));
  const labels = { numbered: "Samostatně, číslovaná", display: "Samostatně", inline: "V řádku textu" };
  const kind = segmented(kinds.map(k => [k, labels[k]] as [typeof k, string]), initial.kind, "Typ rovnice");
  const draw = () => {
    const tex = input.value.trim();
    if (!tex) { preview.textContent = "Napište vzorec, náhled se ukáže tady."; return; }
    if (!mathOk(tex)) { preview.textContent = "Tento zápis Lab nepřijme (nepovolený příkaz, $, % nebo neuzavřená závorka)."; return; }
    preview.innerHTML = drawMath(shown(tex), kind.get() !== "inline");
  };
  // ACADEMIC-001: the formula drawn as on paper (MathLive, MIT, already used by LaTeX mode). The LaTeX box stays below
  // and is the value saved. Only a change in the visual box rewrites it, so an untouched formula keeps its bytes.
  // A formula of the author (own rules: rows, inner environments) stays in the LaTeX box only.
  const visual = el("div", { className: "wi-visual", id: "wi-visual" });
  let field: (HTMLElement & { getValue(f: string): string; setValue(v: string, o?: object): void; insert(v: string, o?: object): boolean; executeCommand(c: string): boolean }) | null = null;
  let lastVisual = !own;
  const fromField = () => { if (field) { input.value = fromVisual(field.getValue("latex-expanded")); draw(); } };
  input.oninput = () => { lastVisual = false; field?.setValue(input.value, { silenceNotifications: true }); draw(); };
  palette.addEventListener("click", event => {
    if (!field || !lastVisual || !(event.target as HTMLElement).closest("button")) return;
    event.stopImmediatePropagation();
    const tex = (event.target as HTMLElement).closest("button")!.title.replace(/\{\}/gu, "{#?}").replace(String.raw`\frac{a}{b}`, String.raw`\frac{#?}{#?}`);
    field.insert(tex, { selectionMode: "placeholder", focus: true });
    fromField();
  }, true);
  kind.box.addEventListener("change", draw);
  const del = remove ? button("Odstranit", { className: "wi-danger" }) : undefined;
  const hint = el("p", { className: "wi-sub wi-visual-hint", textContent: "Pište jako na papíře: / udělá zlomek, ^ a _ horní a dolní index, \\ začne příkaz (\\alpha, \\sum). Tab skočí do dalšího políčka." });
  const body = el("div", {}, ...(own ? [] : [row("Napište", visual), hint]), row(own ? "Napište" : "Zápis LaTeX", input), palette,
    el("div", { className: "wi-sub", textContent: "Náhled" }), preview, ...(kinds.length > 1 ? [row("Typ", kind.box)] : []));
  const { close, dialog: box } = modal("∑ " + (initial.tex ? "Upravit rovnici" : "Vložit rovnici"), body, initial.tex ? "Uložit" : "Vložit", () => {
    const tex = input.value.trim();
    if (/\\placeholder\b/u.test(tex)) return "Ve vzorci zůstalo prázdné políčko. Doplňte ho, nebo ho smažte.";
    if (!mathOk(tex)) return "Vzorec obsahuje nepovolený zápis, $, % nebo neuzavřenou závorku.";
    done(tex, kind.get());
    return null;
  }, del);
  if (del) del.onclick = () => { close(); remove!(); };
  draw();
  if (own) { input.focus(); return; }
  input.focus();
  visual.textContent = "Načítám editor vzorců…";
  loadMathLive().then(ml => {
    if (!box.isConnected) return;
    const mf = new ml.MathfieldElement();
    mf.id = "wi-visual-field";
    mf.setAttribute("aria-label", "Rovnice, psaní jako na papíře");
    mf.smartFence = true;
    mf.mathVirtualKeyboardPolicy = "manual";
    mf.value = input.value;
    mf.addEventListener("input", () => { lastVisual = true; fromField(); });
    mf.addEventListener("focus", () => { lastVisual = true; });
    // MathLive takes Escape for its command mode, where Tab does not leave the field either. It keeps it only to end a command (\alpha).
    mf.addEventListener("keydown", e => {
      if (e.key !== "Escape" || mf.mode === "latex") return;
      e.preventDefault(); e.stopImmediatePropagation(); close();
    }, true);
    visual.replaceChildren(mf);
    // Popovers and the menu live outside the modal dialog and would stay hidden behind it (set once it is in the page).
    try { mf.popoverPolicy = "off"; mf.menuItems = []; } catch (error) { console.warn("MathLive options", error); }
    field = mf as unknown as typeof field;
    mf.focus();
    mf.executeCommand("moveToMathfieldEnd");
  }).catch(error => { console.error("MathLive", error); visual.textContent = "Editor vzorců se nenačetl. Pište do pole Zápis LaTeX."; });
}

/** Footnote dialog: plain text, no formats. */
export function footnoteDialog(initial: string, done: (text: string) => void, remove?: () => void) {
  const input = el("textarea", { id: "wi-footnote-text", value: initial, rows: 3 });
  input.setAttribute("aria-label", "Text poznámky pod čarou");
  const del = remove ? button("Odstranit", { className: "wi-danger" }) : undefined;
  const { close } = modal("¹ " + (initial ? "Upravit poznámku pod čarou" : "Poznámka pod čarou"),
    el("div", {}, row("Text", input), el("p", { className: "wi-sub", textContent: "Číslo se vloží u kurzoru. Přesné místo dole na stránce ukáže PDF." })),
    initial ? "Uložit" : "Vložit", () => {
      const text = input.value.replace(/\s+/g, " ").trim();
      if (!text) return "Napište text poznámky.";
      done(text);
      return null;
    }, del);
  if (del) del.onclick = () => { close(); remove!(); };
  input.focus();
}

async function assetUrl(root: string | null, rel: string): Promise<string | null> {
  if (!root) return null;
  try {
    const bytes = await invoke<number[]>("lab_asset", { root, rel });
    const type = rel.endsWith(".png") ? "image/png" : "image/jpeg";
    return URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type }));
  } catch { return null; }
}

/** Figure dialog: the chosen file is copied into obrazky/ of the project (never overwriting anything). */
function figureDialog(host: InsertHost) {
  let file = "";
  const name = el("span", { className: "wi-file", id: "wi-file", textContent: "Zatím nevybráno" });
  const thumb = el("img", { className: "wi-thumb", alt: "", hidden: true });
  const choose = button("Vybrat…", { id: "wi-choose" });
  const caption = el("input", { id: "wi-caption", value: "Popisek obrázku" });
  const width = segmented<Width>([["0.5", "50 %"], ["0.75", "75 %"], ["1", "100 %"]], "0.75", "Šířka");
  const place = segmented<Placement>([["htbp", "Kde je místo"], ["h!", "Přesně tady"]], "htbp", "Umístění");
  const info = el("p", { className: "wi-sub", textContent: "Soubor se zkopíruje do složky projektu obrazky/. Nic se nemaže ani nepřepisuje." });
  choose.onclick = async () => {
    const root = host.root();
    const picked = await openFile({ multiple: false, filters: [{ name: "Obrázky", extensions: ["png", "jpg", "jpeg"] }] }).catch(() => null);
    if (!root || typeof picked !== "string") return;
    await importFile(root, picked);
  };
  async function importFile(root: string, source: string) {
    try {
      const rel = await invoke<string>("lab_import_image", { root, source });
      file = rel.replace(/^obrazky\//, "");
      name.textContent = rel;
      const url = await assetUrl(root, rel);
      if (url) { thumb.src = url; thumb.hidden = false; }
    } catch (e) { name.textContent = "Soubor nelze použít: " + String(e); file = ""; }
  }
  // Tests (and a future drag & drop) can hand over a path without the system dialog.
  (window as unknown as { __labImportImage?: (p: string) => Promise<void> }).__labImportImage = p => importFile(host.root() ?? "", p);
  const body = el("div", {}, row("Soubor", name, choose), row("", thumb), info, row("Popisek", caption),
    row("Šířka", width.box, el("span", { className: "wi-sub", textContent: "šířky textu" })), row("Umístění", place.box));
  modal("🖼 Vložit obrázek", body, "Vložit", () => {
    if (!file) return "Nejdříve vyberte obrázek.";
    try {
      const line = encodeObject({ type: "figure", file, width: width.get(), caption: caption.value.trim() || "Obrázek", placement: place.get() });
      return host.insertBlock(line) ? null : "Obrázek se nepodařilo vložit. Klikněte nejdříve do textu.";
    } catch (e) { return String(e); }
  });
}

// ---------- ribbon ----------
export function initWordInsert(host: InsertHost) {
  const home = document.getElementById("rb-tab-home"), insert = document.getElementById("rb-tab-insert");
  const refs = document.getElementById("rb-tab-refs"), review = document.getElementById("rb-tab-review"), view = document.getElementById("rb-tab-view");
  const panels = { home: document.getElementById("rb-panel-home"), insert: document.getElementById("rb-panel-insert"), refs: document.getElementById("rb-panel-refs"),
    review: document.getElementById("rb-panel-review"), view: document.getElementById("rb-panel-view") };
  if (!home || !insert || !refs || !review || !view || !panels.home || !panels.insert || !panels.refs || !panels.review || !panels.view) return;
  const tabs = { home, insert, refs, review, view };
  const select = (which: keyof typeof tabs) => {
    for (const name of Object.keys(tabs) as (keyof typeof tabs)[]) {
      tabs[name].setAttribute("aria-selected", String(which === name));
      tabs[name].tabIndex = which === name ? 0 : -1;
      panels[name]!.hidden = which !== name;
    }
  };
  home.onclick = () => select("home");
  insert.onclick = () => select("insert");
  refs.onclick = () => select("refs");
  review.onclick = () => select("review");
  view.onclick = () => select("view");
  // Only the selected tab is in the Tab order; the arrows reach the others.
  const names = Object.keys(tabs) as (keyof typeof tabs)[];
  for (const name of names) tabs[name].addEventListener("keydown", e => {
    const next = e.ctrlKey || e.altKey || e.metaKey ? null : nextTab(names, name, e.key);
    if (!next) return;
    e.preventDefault();
    select(next);
    tabs[next].focus();
  });
  // Keep the caret in the text while using the tab (and while choosing it).
  for (const b of [...Object.values(tabs), ...panels.insert.querySelectorAll<HTMLButtonElement>("button"), ...panels.refs.querySelectorAll<HTMLButtonElement>("button"),
    ...panels.review.querySelectorAll<HTMLButtonElement>("button"), ...panels.view.querySelectorAll<HTMLButtonElement>("button")]) b.onmousedown = e => e.preventDefault();

  const need = () => { const word = host.current(); if (!word) host.note("Klikněte nejdříve do textu, kam se má vkládat."); return word; };
  const place = () => host.inObject() || !!need();
  const insertLine = (line: string, done: string) => { if (host.insertBlock(line)) host.note(done + " Zpět vrátí Ctrl+Z."); };
  const byId = (id: string) => document.getElementById(id) as HTMLButtonElement;

  byId("wi-pagebreak").onclick = () => { if (place()) insertLine(NEWPAGE, "Vložen konec stránky."); };
  byId("wi-figure").onclick = () => { if (place() && !host.refused?.()) figureDialog(host); };
  byId("wi-equation").onclick = () => {
    if (!place() || host.refused?.()) return;
    // Cells and captions are plain text, so there is no inline formula there.
    const word = host.inObject() ? undefined : host.current();
    equationDialog({ tex: "", kind: "numbered" }, word ? ["numbered", "display", "inline"] : ["numbered", "display"], (tex, kind) => {
      if (kind === "inline") word?.insertAtom(wordSchema.nodes.math.create({ tex }));
      else insertLine(encodeObject({ type: "equation", tex, numbered: kind === "numbered" }), "Rovnice vložena.");
    });
  };
  byId("wi-footnote").onclick = () => {
    const word = need();
    // Asked before the note is written, not after.
    if (!word || word.refuses(true)) return;
    footnoteDialog("", text => { word.insertAtom(wordSchema.nodes.footnote.create({ text })); });
  };

  // Table size picker (like Word): hover chooses rows × columns, click inserts.
  const picker = el("div", { id: "wi-table-picker", className: "wi-popup", hidden: true });
  picker.setAttribute("role", "dialog");
  picker.setAttribute("aria-label", "Velikost tabulky");
  const label = el("div", { className: "wi-sub", textContent: "Tabulka" });
  const grid = el("div", { className: "wi-grid" });
  const header = el("input", { type: "checkbox", id: "wi-table-header", checked: true });
  const ROWS = 8, COLS = 8;
  let size = [0, 0];
  const cells: HTMLButtonElement[] = [];
  for (let r = 1; r <= ROWS; r++) for (let c = 1; c <= COLS; c++) {
    const cell = button("", { className: "wi-cell", title: `${r} × ${c}` });
    cell.dataset.r = String(r); cell.dataset.c = String(c);
    cell.setAttribute("aria-label", `Tabulka ${r} řádků × ${c} sloupců`);
    cell.onmouseenter = cell.onfocus = () => { size = [r, c]; paint(); };
    cell.onmousedown = e => e.preventDefault();
    cell.onclick = () => {
      picker.hidden = true;
      if (!place()) return;
      insertLine(encodeObject(newTable(r, c, header.checked)), `Vložena tabulka ${r} × ${c}. Do buněk pište přímo, Tab přejde na další.`);
    };
    cells.push(cell);
  }
  const paint = () => {
    label.textContent = size[0] ? `Tabulka ${size[0]} × ${size[1]}` : "Tabulka";
    for (const cell of cells) cell.classList.toggle("on", +cell.dataset.r! <= size[0] && +cell.dataset.c! <= size[1]);
  };
  grid.append(...cells);
  picker.append(label, grid, el("label", { className: "wi-check" }, header, " první řádek jako záhlaví"));
  document.body.append(picker);
  const popup = (target: HTMLElement, box: HTMLElement) => {
    // The size of the interface zooms the window: the place read has it, the place written gets it.
    const r = target.getBoundingClientRect(), zoom = Number(document.documentElement.style.zoom) || 1;
    box.style.left = `${Math.round(r.left / zoom)}px`;
    box.style.top = `${Math.round(r.bottom / zoom + 4)}px`;
    box.hidden = !box.hidden;
    if (!box.hidden) (box.querySelector("button") as HTMLButtonElement | null)?.focus({ preventScroll: true });
  };
  byId("wi-table").onclick = () => { if (place() && !host.refused?.()) { size = [0, 0]; paint(); symbols.hidden = true; popup(byId("wi-table"), picker); } };

  // Symbol menu: text characters go in as text, the others as inline maths.
  const symbols = el("div", { id: "wi-symbols", className: "wi-popup wi-symbols", hidden: true });
  symbols.setAttribute("role", "menu");
  for (const s of TEXT_SYMBOLS) {
    const b = button(s, { title: "Znak " + s });
    b.setAttribute("role", "menuitem");
    b.onmousedown = e => e.preventDefault();
    b.onclick = () => { symbols.hidden = true; need()?.insertText(s); };
    symbols.append(b);
  }
  for (const [s, tex] of MATH_SYMBOLS) {
    const b = button(s, { title: "Vzorec \\" + tex, className: "wi-math" });
    b.setAttribute("role", "menuitem");
    b.onmousedown = e => e.preventDefault();
    b.onclick = () => { symbols.hidden = true; need()?.insertAtom(wordSchema.nodes.math.create({ tex: "\\" + tex })); };
    symbols.append(b);
  }
  document.body.append(symbols);
  byId("wi-symbol").onclick = () => { if (need()) { picker.hidden = true; popup(byId("wi-symbol"), symbols); } };
  document.addEventListener("mousedown", e => {
    for (const box of [picker, symbols]) if (!box.hidden && !box.contains(e.target as Node) && !(e.target as Element).closest?.("#wi-table,#wi-symbol")) box.hidden = true;
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !(picker.hidden && symbols.hidden)) { picker.hidden = true; symbols.hidden = true; backToText(); } });
  document.addEventListener("focusin", e => { lastText = (e.target as Element).closest?.<HTMLElement>("#lab-blocks [contenteditable=true]") ?? lastText; });
  document.addEventListener("lab-mode", () => { picker.hidden = true; symbols.hidden = true; select("home"); });

  // Clicking a footnote number or an inline formula edits it.
  document.addEventListener("word-atom", event => {
    const { kind, value, apply } = (event as CustomEvent<AtomEdit>).detail;
    if (kind === "footnote") footnoteDialog(value, text => apply(text), () => apply(null));
    else equationDialog({ tex: value, kind: "inline" }, ["inline"], tex => apply(tex), () => apply(null));
  });
}

// ---------- objects on the page ----------
/** Renders a table, figure or equation object into its card; edits go back through host.replace(). */
export function renderObject(card: HTMLElement, object: WordObject, host: ObjectHost) {
  card.dataset.object = object.type;
  if (object.type === "equation") return renderEquation(card, object, host);
  if (object.type === "figure") return renderFigure(card, object, host);
  return renderTable(card, object, host);
}

function renderEquation(card: HTMLElement, object: EquationObject, host: ObjectHost) {
  const box = button("", { className: "lab-eq" + (object.numbered ? " numbered" : ""), title: "Rovnice · kliknutím upravíte" });
  box.innerHTML = drawMath(object.tex, true);
  if (object.numbered) { box.dataset.num = "?"; box.dataset.number = "new"; }
  box.onclick = () => equationDialog({ tex: object.tex.trim(), kind: object.numbered ? "numbered" : "display" }, ["numbered", "display"],
    (tex, kind) => host.replace(encodeObject({ ...object, tex, numbered: kind === "numbered" })), () => host.replace(""));
  card.append(box);
}

/**
 * WORD-NUM-001: text typed into a cell or caption that is not in the source yet. When the page is drawn again (another
 * edit of the same table was just written), the new card gets this text and the caret back.
 */
export type Typed = { cells: number; changed: [number, string][] };
const typedIn = new WeakMap<Element, () => Typed>();
const FIELDS = ".lab-table th,.lab-table td,.lab-cap-text";
const fieldsOf = (card: Element) => [...card.querySelectorAll<HTMLElement>(FIELDS)];
function caretIn(field: HTMLElement): [number, number] | null {
  const selection = getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!field.contains(range.startContainer) || !field.contains(range.endContainer)) return null;
  const upTo = (node: Node, offset: number) => { const r = document.createRange(); r.selectNodeContents(field); r.setEnd(node, offset); return r.toString().length; };
  return [upTo(range.startContainer, range.startOffset), upTo(range.endContainer, range.endOffset)];
}
export type Field = { typed: Typed; index: number; caret: [number, number] | null };
export function rememberField(card: Element): Field | null {
  const typed = typedIn.get(card)?.(), focused = document.activeElement as HTMLElement | null;
  const index = focused ? fieldsOf(card).indexOf(focused) : -1;
  return typed && index >= 0 ? { typed, index, caret: caretIn(focused!) } : null;
}
export function restoreField(card: Element, field: Field) {
  const fields = fieldsOf(card);
  if (fields.length !== field.typed.cells) return;
  for (const [i, text] of field.typed.changed) fields[i].textContent = text;
  const target = fields[field.index];
  target.focus({ preventScroll: true });
  // A cell with a dash drawn over its two hyphens (word-foreign-ui.ts) is more pieces.
  if (target.childNodes.length > 1) target.textContent = target.textContent;
  const selection = getSelection(), node = target.firstChild, length = node?.textContent?.length ?? 0;
  if (!selection || !field.caret) return;
  if (node) selection.setBaseAndExtent(node, Math.min(field.caret[0], length), node, Math.min(field.caret[1], length));
  else selection.collapse(target, 0);
}
/** `written` is what the source has for each cell and then the caption. */
/** WORD-UNLOCK-001: the cells of a table of the author keep their typed text and caret over a redraw too. */
export const trackFields = (card: Element, written: () => string[]) => trackTyped(card, written);
const trackTyped = (card: Element, written: () => string[]) => typedIn.set(card, () => {
  const fields = fieldsOf(card), source = written();
  return { cells: fields.length, changed: fields.map((f, i): [number, string] => [i, f.textContent ?? ""]).filter(([i, text]) => text !== source[i]) };
});

const captionOf = (span: Element) => (span.textContent ?? "").replace(/\s+/g, " ").trim();
/** "current" is the caption in the source: a pause in typing may write it before the caret leaves. */
function caption(kind: "table" | "figure", current: () => string, commit: (text: string) => boolean) {
  const cap = el("div", { className: `lab-cap lab-cap-${kind}` });
  const span = el("span", { className: "lab-cap-text", textContent: current() });
  let before = current();
  span.onfocus = () => { before = current(); };
  span.contentEditable = "plaintext-only";
  span.spellcheck = false;
  span.setAttribute("role", "textbox");
  span.setAttribute("aria-label", kind === "table" ? "Popisek tabulky" : "Popisek obrázku");
  span.onkeydown = e => {
    // The save that follows must already have this caption in the source.
    if (savesOrCompiles(e)) { span.blur(); return; }
    if (e.key === "Enter") { e.preventDefault(); span.blur(); }
    if (e.key === "Escape") { span.textContent = before; span.blur(); }
  };
  span.onblur = () => {
    if (!span.isConnected) return;
    const next = captionOf(span); if (next && next !== current()) commit(next); else span.textContent = current(); };
  // The number is the template's; paintNumber (word-refs.ts) fills it in. It is never text of the page.
  const number = el("span", { className: "lab-cap-num" });
  number.dataset.num = "?"; number.dataset.number = "new";
  cap.append(number, span);
  return cap;
}

function objectTools(...items: HTMLElement[]) {
  const tools = el("div", { className: "lab-obj-tools" }, ...items);
  for (const b of tools.querySelectorAll("button")) b.addEventListener("mousedown", e => e.preventDefault());
  return tools;
}

function renderFigure(card: HTMLElement, object: FigureObject, host: ObjectHost) {
  const img = el("img", { className: "lab-fig-img", alt: object.caption });
  img.style.width = `${Number(object.width) * 100}%`;
  const missing = el("div", { className: "lab-fig-missing", textContent: `Obrázek obrazky/${object.file} se nepodařilo načíst.`, hidden: true });
  void assetUrl(host.root(), "obrazky/" + object.file).then(url => { if (url) img.src = url; else { img.hidden = true; missing.hidden = false; } });
  const set = (patch: Partial<FigureObject>, quiet = false) => {
    try {
      const next = { ...object, ...patch }, done = host.replace(encodeObject(next), quiet);
      if (done) object = next;
      return done;
    } catch (e) { host.note((e as Error).message); return false; }
  };
  trackTyped(card, () => [object.caption]);
  const widths = objectTools(
    el("span", { textContent: "Šířka:" }),
    ...WIDTHS.map(w => { const b = button(`${Number(w) * 100} %`); b.setAttribute("aria-pressed", String(w === object.width)); b.onclick = () => set({ width: w }); return b; }),
    button(object.placement === "htbp" ? "Umístění: kde je místo" : "Umístění: přesně tady", { onclick: () => set({ placement: object.placement === "htbp" ? "h!" : "htbp" }) }),
    button("Smazat obrázek", { className: "wi-danger", onclick: () => host.replace("") }));
  const cap = caption("figure", () => object.caption, text => set({ caption: text }));
  holdsTyped(card, () => { const text = captionOf(cap.querySelector(".lab-cap-text")!); if (text && text !== object.caption) set({ caption: text }, true); });
  card.append(img, missing, cap, widths);
}

// After Tab adds a row the table is drawn again; the caret goes to the first cell of the new row.
// After Ctrl+S in a cell it returns to the end of that cell.
let refocus: { line: string; cell: number; end?: boolean } | null = null;
const savesOrCompiles = (e: KeyboardEvent) => (e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "s" || e.key === "Enter");

function renderTable(card: HTMLElement, object: TableObject, host: ObjectHost) {
  const table = el("table", { className: "lab-table" });
  const body = el("tbody");
  table.append(body);
  // WORD-TABLE-002: a place covered by a merged cell has no cell of its own (null).
  const cells: (HTMLTableCellElement | null)[][] = [];
  // The cell with the caret: the tools work at its row and column, like in Word.
  let at: { r: number; c: number } | null = null;
  const typed = (): TableObject => ({ ...object, rows: cells.map(r => r.map(c => (c?.textContent ?? "").replace(/\s+/g, " ").trim())) });
  /** The typed cells; one that cannot be written gets its old text back, and only that one. */
  let fixed: FixedCell[] = [];
  const read = (): TableObject => {
    if (outdated) return typed();
    const repaired = repairTable(typed(), object);
    fixed = repaired.fixed;
    for (const f of fixed) cells[f.row][f.column]!.textContent = f.text;
    return repaired.table;
  };
  const shape = (t: TableObject) => JSON.stringify([t.rows.length, t.rows[0].length, t.span ?? null]);
  // After a row or column was added or removed, the cells here no longer fit the source; the page is being drawn again.
  let outdated = false;
  const commit = (next: TableObject, quiet = false): boolean => {
    const back = fixed;
    fixed = [];
    if (outdated) return false;
    let done = false;
    try {
      const line = encodeObject(next);
      if (line !== encodeObject(object)) {
        if (!host.replace(line, quiet)) return false;
        outdated = shape(next) !== shape(object);
        object = next;
        done = true;
      }
    } catch (e) { host.note((e as Error).message); return false; }
    if (back.length) host.note(repairNote(back), done && !quiet);
    return done;
  };
  trackTyped(card, () => outdated ? fieldsOf(card).map(f => f.textContent ?? "") : [...object.rows.flatMap((r, i) => r.filter((_, j) => startOf(object, i, j) === j)), object.caption]);
  // Escape gives back the cells as they were when the caret came into the table, also when a pause has written some since.
  let before = object;
  table.addEventListener("focusin", e => { if (!table.contains(e.relatedTarget as Node)) before = object; });
  const reset = () => (shape(before) === shape(object) ? before : object).rows.forEach((r, i) => r.forEach((text, j) => { const cell = cells[i]?.[j]; if (cell) cell.textContent = text; }));
  object.rows.forEach((r, i) => {
    const tr = el("tr");
    cells.push(r.map((text, j) => {
      if (startOf(object, i, j) !== j) return null;
      const cell = el(object.header && i === 0 ? "th" : "td", { textContent: text }) as HTMLTableCellElement;
      cell.colSpan = spanAt(object, i, j);
      cell.style.textAlign = { l: "left", c: "center", r: "right" }[cellAlignAt(object, i, j)];
      if (boldAt(object, i, j)) cell.style.fontWeight = "700";
      cell.onfocus = () => { at = { r: i, c: j }; state(); };
      cell.contentEditable = "plaintext-only";
      cell.spellcheck = false;
      cell.setAttribute("role", "textbox");
      cell.setAttribute("aria-label", `Buňka ${i + 1}, ${j + 1}`);
      cell.onkeydown = e => {
        // Ctrl+S and Ctrl+Enter: write the typed cells first, so they are part of the save or the PDF.
        if (savesOrCompiles(e)) {
          const now = read();
          try {
            const line = encodeObject(now);
            if (!outdated && line !== encodeObject(object)) refocus = { line, cell: cells.flat().indexOf(cell), end: true };
          } catch { refocus = null; }
          commit(now);
          return;
        }
        if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "b") { e.preventDefault(); e.stopPropagation(); bold.click(); return; }
        if (e.key === "Tab") {
          e.preventDefault();
          const flat = cells.flat().filter(c => c !== null), index = flat.indexOf(cell), next = flat[index + (e.shiftKey ? -1 : 1)];
          // Tab in the last cell adds a row, like Word.
          if (!next && !e.shiftKey) {
            if (cells.length >= MAX_ROWS) return;
            const t = read();
            const grown = insertRow(t, t.rows.length);
            try { refocus = { line: encodeObject(grown), cell: t.rows.length * t.rows[0].length }; } catch { refocus = null; }
            commit(grown);
            return;
          }
          next?.focus();
          if (next) getSelection()?.selectAllChildren(next);
        }
        if (e.key === "Enter") { e.preventDefault(); cell.blur(); }
        if (e.key === "Escape") { reset(); cell.blur(); }
      };
      tr.append(cell);
      return cell;
    }));
    body.append(tr);
  });
  // One source edit when the focus leaves the table (all typed cells together).
  table.addEventListener("focusout", e => { if (!table.isConnected || table.contains(e.relatedTarget as Node)) return; at = null; state(); commit(read()); });
  /** One table change; the caret stays in the table, in the given cell. */
  const change = (edit: (t: TableObject) => TableObject, cell?: { r: number; c: number }) => {
    // An empty header cell is no mistake when the change takes the header away, or joins the cell with another.
    let next = edit(typed());
    try { encodeObject(next); } catch { next = edit(read()); }
    if (cell) {
      const r = Math.min(cell.r, next.rows.length - 1), c = Math.min(cell.c, next.rows[0].length - 1);
      try { refocus = { line: encodeObject(next), cell: r * next.rows[0].length + c, end: true }; } catch { refocus = null; }
    }
    if (!commit(next) && cell) refocus = null;
  };
  const aligned = (a: Align, text: string, lines: [number, number][]) => {
    const b = button("", { title: text, onclick: () => { const x = at; if (x) change(t => alignHere(t, x.r, x.c, a), x); } });
    b.setAttribute("aria-label", text);
    b.dataset.align = a;
    b.innerHTML = '<svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true">' + lines.map(([x, w], i) =>
      '<rect x="' + x + '" y="' + (1 + i * 4) + '" width="' + w + '" height="2" fill="currentColor"/>').join("") + "</svg>";
    return b;
  };
  // A merged cell is aligned on its own; any other cell aligns its whole column (LaTeX aligns columns).
  const aligns = [aligned("l", "Zarovnat vlevo (sloupec, ve sloučené buňce jen ji)", [[0, 14], [0, 8], [0, 11]]), aligned("c", "Na střed (sloupec, ve sloučené buňce jen ji)", [[0, 14], [3, 8], [1, 12]]), aligned("r", "Zarovnat vpravo (sloupec, ve sloučené buňce jen ji)", [[0, 14], [6, 8], [3, 11]])];
  const bold = button("B", { title: "Tučná buňka (Ctrl+B)", className: "wi-bold", onclick: () => { const x = at; if (x) change(t => toggleBold(t, x.r, x.c), x); } });
  bold.setAttribute("aria-label", "Tučná buňka");
  const merge = button("Sloučit →", { title: "Sloučit buňku s buňkou vpravo (texty se spojí)", onclick: () => { const x = at; if (x) change(t => mergeRight(t, x.r, x.c), x); } });
  const split = button("Rozdělit", { title: "Rozdělit sloučenou buňku, text zůstane v první", onclick: () => { const x = at; if (x) change(t => splitCell(t, x.r, x.c), x); } });
  const state = () => {
    for (const b of aligns) { b.disabled = !at; b.setAttribute("aria-pressed", String(!!at && cellAlignAt(object, at.r, at.c) === b.dataset.align)); }
    merge.disabled = !at || at.c + spanAt(object, at.r, at.c) >= object.rows[0].length;
    split.disabled = !at || spanAt(object, at.r, at.c) === 1;
    bold.disabled = !at || (object.header && at.r === 0);
    bold.setAttribute("aria-pressed", String(!!at && boldAt(object, at.r, at.c)));
  };
  const tools = objectTools(
    // WORD-TABLE-002: like Word, rows above and below and columns left and right of the caret; without it at the end.
    button("Řádek nad", { title: "Nový řádek nad kurzorem", onclick: () => { const x = at; change(t => insertRow(t, x ? x.r : t.rows.length), x ? { r: Math.max(x.r, object.header ? 1 : 0), c: 0 } : undefined); } }),
    button("Řádek pod", { title: "Nový řádek pod kurzorem, jinak na konec", onclick: () => { const x = at; change(t => insertRow(t, x ? x.r + 1 : t.rows.length), x ? { r: x.r + 1, c: 0 } : undefined); } }),
    button("Sloupec vlevo", { title: "Nový sloupec vlevo od kurzoru", onclick: () => { const x = at; change(t => insertColumn(t, x ? x.c : t.rows[0].length), x ? { r: x.r, c: x.c } : undefined); } }),
    button("Sloupec vpravo", { title: "Nový sloupec vpravo od kurzoru, jinak na konec", onclick: () => { const x = at; const n = x ? x.c + spanAt(object, x.r, x.c) : 0; change(t => insertColumn(t, x ? n : t.rows[0].length), x ? { r: x.r, c: n } : undefined); } }),
    button("− řádek", { title: "Smaže řádek s kurzorem, jinak poslední", onclick: () => { const x = at; change(t => removeRow(t, x ? x.r : t.rows.length - 1), x ?? undefined); } }),
    button("− sloupec", { title: "Smaže sloupec s kurzorem, jinak poslední", onclick: () => { const x = at; change(t => removeColumn(t, x ? x.c : t.rows[0].length - 1), x ?? undefined); } }),
    merge, split,
    ...aligns, bold,
    button(object.header ? "Bez záhlaví" : "Záhlaví", { onclick: () => change(toggleHeader, at ?? undefined) }),
    button("Smazat tabulku", { className: "wi-danger", onclick: () => host.replace("") }));
  state();
  const cap = caption("table", () => object.caption, text => commit({ ...read(), caption: text }));
  holdsTyped(card, () => { if (!outdated) commit(repairTable({ ...typed(), caption: captionOf(cap.querySelector(".lab-cap-text")!) }, object).table, true); });
  card.append(table, cap, tools);
  if (refocus && refocus.line === encodeObject(object)) {
    const width = object.rows[0].length, row = Math.floor(refocus.cell / width), target = cells[row]?.[startOf(object, row, refocus.cell % width)], end = refocus.end;
    refocus = null;
    requestAnimationFrame(() => {
      if (!target?.isConnected) return;
      target.focus();
      getSelection()?.selectAllChildren(target);
      if (end) getSelection()?.collapseToEnd();
    });
  }
}
