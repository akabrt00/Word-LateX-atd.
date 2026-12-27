// WORD-REF-001: the Reference tab of Word mode: choosing a target, showing numbers, the menu of a reference.
// The source change itself is made by the host (hybrid-modes.ts) as one undo step.
import "./word-refs.css";
import { drawMath } from "./word-math";
import { refText, WORDS, prefixOf, type RefForm } from "./word-labels";
import { referenceNumbers, UNKNOWN, type AuxNumbers, type NumberState } from "./word-numbers";
import { PREFIX, type Target, type TargetKind } from "./word-targets";
import { el, modal, row, segmented } from "./word-insert";
import { appearance } from "./appearance";
import type { RefClick } from "./word-edit";

export type RefsHost = {
  blocks: HTMLElement;
  open(at?: RefClick): void;
  goTo(id: string): void;
  near(): string | null;
  scrollTo(el: Element): void;
};

export type MenuItem = { text: string; run: () => void; disabled: boolean };
/** The small menu of a reference or a citation; initWordRefs gives it its element. */
export let showMenu: (dom: HTMLElement, items: MenuItem[]) => void = () => {};

let numbers = new Map<string, string>();
let state: NumberState = "none";
/** new: the template has not numbered it yet · old: from the last compile, the text changed since */
const look = (number: string) => number.includes(UNKNOWN) ? "new" : state === "current" ? "now" : "old";
const OLD = "Číslo z minulého překladu, může se změnit", COUNTED = "Číslo spočítané z textu, potvrdí ho příští překlad";
const WHY: Record<string, string> = { new: "Číslo doplní příští překlad", old: OLD, now: "Číslo určila šablona" };
/** Shows the current number in one reference on the page. */
export function paintRef(dom: HTMLElement) {
  const id = dom.dataset.ref!, number = numbers.get(id) ?? null;
  const text = refText(id, dom.dataset.form as RefForm, number), how = number === null ? "" : look(number);
  const word = number === null || dom.dataset.form === "number" ? "" : WORDS[prefixOf(id)][dom.dataset.form === "lower" ? 0 : 1] + " ";
  if (dom.textContent === (number === null ? text : word + text.slice(word.length)) && dom.dataset.number === how) return;
  dom.dataset.number = how;
  if (number === null) dom.textContent = text;
  else dom.replaceChildren(word, el("span", { className: "lab-num", textContent: text.slice(word.length) }));
  dom.classList.toggle("missing", number === null);
  dom.title = number === null ? "Cíl odkazu chybí · kliknutím ho změníte" : WHY[how] + " · kliknutím odkaz otevřete";
}
/** Puts the number on a table, figure or equation of the page. */
export function paintNumber(card: Element, number: string) {
  for (const at of card.querySelectorAll<HTMLElement>(".lab-cap-num,.lab-eq.numbered")) {
    if (at.dataset.num === number && at.dataset.number === look(number)) continue;
    at.dataset.num = number;
    at.dataset.number = look(number);
    if (at.classList.contains("lab-cap-num")) at.title = WHY[look(number)];
  }
}
/** The text of a reference as the page shows it now. */
export const shownRef = (id: string, form: RefForm) => refText(id, form, numbers.get(id) ?? null);
/** How many references and citations lead nowhere. */
export function countMissing(blocks: HTMLElement) {
  const missing = blocks.querySelectorAll(MISSING).length;
  const button = document.getElementById("wr-missing") as HTMLButtonElement | null;
  if (button) button.disabled = !missing;
  const count = document.getElementById("wr-missing-count");
  const text = `Chybějící (${missing})`;
  if (count && count.textContent !== text) count.textContent = text;
}
/** Not those of protected paragraphs: the page can not change them. */
const MISSING = ".lab-ref.missing:not(.pdf-locked *),.lab-cite.missing:not(.pdf-locked *)";
/** `counted`: the numbers of a text that changed since the compile were counted from it (page-numbers.ts). */
export function setTargets(targets: Target[], blocks: HTMLElement, source: string, aux: AuxNumbers | null, now: NumberState, counted = false) {
  state = now;
  WHY.old = counted ? COUNTED : OLD;
  numbers = referenceNumbers(targets, source, aux);
  const shown = blocks.querySelectorAll<HTMLElement>(".lab-ref");
  shown.forEach(paintRef);
}

const ICONS: Record<TargetKind, string> = { table: "▦", figure: "🖼", equation: "∑", heading: "H" };
const NAMES: Record<TargetKind, string> = { table: "Tabulka", figure: "Obrázek", equation: "Rovnice", heading: "Nadpis" };

type Filter = "all" | TargetKind;
/** Word's "Cross-reference" dialog: the list is read from the document, the author only picks. */
export function refDialog(targets: Target[], context: { before: string; current: { id: string; form: RefForm } | null },
  done: (target: Target, form: RefForm) => string | null) {
  const list = el("div", { className: "wr-list", id: "wr-list" });
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Na co má odkaz vést");
  const filter = segmented<Filter>([["all", "Vše"], ["table", "Tabulky"], ["figure", "Obrázky"], ["equation", "Rovnice"], ["heading", "Nadpisy"]], "all", "Ukázat");
  const form = segmented<"word" | "number">([["word", "Slovo a číslo"], ["number", "Jen číslo"]], context.current?.form === "number" ? "number" : "word", "Vložit jako");
  const preview = el("div", { className: "wi-preview wr-preview", id: "wr-preview" });
  let chosen: Target | null = targets.find(t => t.id !== null && t.id === context.current?.id) ?? null;
  // A reference that starts a sentence gets a capital letter.
  const starts = !context.before.trim() || /[.!?…]\s+$/u.test(context.before);
  const refForm = (): RefForm => form.get() === "number" ? "number" : starts ? "upper" : "lower";
  const shown = () => targets.filter(t => filter.get() === "all" || t.kind === filter.get());
  const draw = () => {
    const items = shown();
    if (!chosen || !items.includes(chosen)) chosen = items[0] ?? null;
    list.replaceChildren(...items.map(t => {
      const what = t.kind === "equation" ? `Rovnice (${t.number})` : t.kind === "heading" ? (t.number === UNKNOWN ? t.title : `${t.number} ${t.title}`) : `${NAMES[t.kind]} ${t.number}`;
      const small = el("small", { textContent: t.kind === "heading" ? "nadpis" : t.title });
      if (t.kind === "equation") small.innerHTML = drawMath(t.title);
      const item = el("button", { type: "button", className: "wr-item" }, el("i", { textContent: ICONS[t.kind] }), el("span", {}, el("b", { textContent: what }), small));
      item.dataset.kind = t.kind;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(t === chosen));
      item.onclick = () => { chosen = t; mark(); };
      item.ondblclick = () => ok.click();
      item.onkeydown = e => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const next = (e.key === "ArrowDown" ? item.nextElementSibling : item.previousElementSibling) as HTMLButtonElement | null;
        next?.focus(); next?.click();
      };
      return item;
    }));
    if (!items.length) list.append(el("p", { className: "wi-sub wr-empty", textContent: "V dokumentu zatím není nic takového, na co by šlo odkázat." }));
    mark();
  };
  const mark = () => {
    const items = shown();
    [...list.querySelectorAll(".wr-item")].forEach((b, i) => b.setAttribute("aria-selected", String(items[i] === chosen)));
    ok.disabled = !chosen;
    if (!chosen) { preview.textContent = ""; return; }
    const label = el("span", { className: "lab-ref", textContent: refText(PREFIX[chosen.kind] + ":x", refForm(), chosen.number) });
    const before = context.before.slice(-45);
    preview.replaceChildren((before.length < context.before.length ? "…" : "") + before, label);
  };
  const body = el("div", {}, row("Ukázat", filter.box), list, row("Vložit jako", form.box), row("V textu", preview));
  const { ok } = modal("🔗 " + (context.current ? "Změnit odkaz" : "Vložit odkaz"), body, context.current ? "Změnit" : "Vložit",
    () => chosen ? done(chosen, refForm()) : "Vyberte, na co má odkaz vést.");
  filter.box.addEventListener("change", draw);
  form.box.addEventListener("change", mark);
  draw();
  (list.querySelector("[aria-selected=true]") as HTMLElement | null)?.focus();
}

export function initWordRefs(host: RefsHost) {
  const byId = (id: string) => document.getElementById(id) as HTMLButtonElement;
  byId("wr-link").onclick = () => host.open();
  byId("wr-goto").onclick = () => { const id = host.near(); if (id) host.goTo(id); };
  let seen = -1;
  byId("wr-missing").onclick = () => {
    const all = [...host.blocks.querySelectorAll<HTMLElement>(MISSING)];
    if (!all.length) return;
    seen = (seen + 1) % all.length;
    host.scrollTo(all[seen]);
    all[seen].classList.add("lab-flash");
    setTimeout(() => all[seen]?.classList.remove("lab-flash"), 1600);
  };

  const menu = el("div", { id: "wr-menu", className: "wi-popup wr-menu", hidden: true });
  menu.setAttribute("role", "menu");
  document.body.append(menu);
  let anchor: { dom: HTMLElement; top: number; left: number } | null = null;
  const close = () => { menu.hidden = true; anchor = null; };
  showMenu = (dom, entries) => {
    const item = ({ text, run, disabled }: MenuItem) => {
      const b = el("button", { type: "button", textContent: text, disabled });
      b.setAttribute("role", "menuitem");
      b.onmousedown = e => e.preventDefault();
      b.onclick = () => { close(); run(); };
      return b;
    };
    menu.replaceChildren(...entries.map(item));
    const box = dom.getBoundingClientRect();
    menu.hidden = false;
    anchor = { dom, top: box.top, left: box.left };
    // The size of the interface zooms the window: the place read has it, the place written gets it.
    const zoom = appearance.uiScale || 1;
    menu.style.left = `${Math.round(Math.min(box.left / zoom, innerWidth / zoom - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.round(Math.min(box.bottom / zoom + 4, innerHeight / zoom - menu.offsetHeight - 8))}px`;
    (menu.querySelector("button:not(:disabled)") as HTMLElement | null)?.focus({ preventScroll: true });
  };
  document.addEventListener("word-ref", event => {
    const click = (event as CustomEvent<RefClick>).detail;
    const missing = click.dom.classList.contains("missing");
    showMenu(click.dom, [
      { text: missing ? "⇥ Cíl odkazu chybí" : "⇥ Přejít na cíl", run: () => host.goTo(click.id), disabled: missing },
      { text: "✎ Změnit odkaz…", run: () => host.open(click), disabled: false },
      { text: "✕ Odstranit odkaz", run: () => click.remove(), disabled: false }]);
  });
  menu.onkeydown = e => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
  };
  document.addEventListener("mousedown", e => { if (!menu.hidden && !menu.contains(e.target as Node)) close(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  // A late scroll event from before the click must not close the menu: only a reference that really moved does.
  document.addEventListener("scroll", () => {
    if (!anchor) return;
    const box = anchor.dom.getBoundingClientRect();
    if (Math.abs(box.top - anchor.top) > 2 || Math.abs(box.left - anchor.left) > 2) close();
  }, true);
  document.addEventListener("lab-mode", close);
}
