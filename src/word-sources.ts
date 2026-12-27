// WORD-CITE-001: citations and sources on the Reference tab. The text of the paper changes through the host
// (hybrid-modes.ts, one undo step); a .bib file changes only here, by lab_sources_save, and only where the author asked.
import "./word-sources.css";
import { invoke } from "@tauri-apps/api/core";
import { documentProgress } from "./document-progress";
import { el, button as plainButton, modal, row, segmented } from "./word-insert";
import { showMenu } from "./word-refs";
import { reloadSide, saveSide, sideFile } from "./split";
import { addEntry, authorsOf, editEntry, importValues, KINDS, kindOf, placeOf, readBib, readValues, shortName, titleOf, type BibEntry, type Kind, type Values } from "./word-bib";
import { citeKeys, citeText, NO_SETUP, type Cite, type CiteCommand, type CiteSetup } from "./word-cite";
import type { NumberState } from "./word-numbers";
import type { CiteClick } from "./word-edit";

export type SourceFile = { rel: string; text: string; revision: string; problem: string | null };
type Source = { entry: BibEntry; file: SourceFile };
let files: SourceFile[] = [], home: string | null = null, setup: CiteSetup = NO_SETUP, sources = new Map<string, Source>(), ready = false;
let numbers = new Map<string, string>(), state: NumberState = "none", counted = false;

/** What stands for one source in a citation. */
function mark(key: string): string {
  const number = numbers.get(key), found = sources.get(key);
  // Without the style's own numbers (author and year) the short name is what the reader sees.
  return number ?? (found ? shortName(found.entry) : known() ? "chybí zdroj" : key);
}
/** Every file with sources could be read, so a key that is not there really is missing. */
const known = () => ready && setup.whole && !otherNames && files.length > 0 && files.every(f => !f.problem);
/** An entry can be cited by other keys too (`ids`). */
let otherNames = false;
const missing = (keys: string) => known() && (citeKeys(keys) ?? []).some(k => !sources.has(k));
export const citeLabel = (cite: Pick<Cite, "keys" | "note" | "command">) => citeText(cite, setup, mark);
/** Shows what one citation on the page cites. */
export function paintCite(dom: HTMLElement) {
  const keys = dom.dataset.keys!, text = citeLabel({ keys, note: dom.dataset.note ?? "", command: dom.dataset.command as CiteCommand }), list = citeKeys(keys) ?? [];
  const lost = missing(keys);
  const how = lost ? "" : !list.every(k => numbers.has(k)) ? setup.numeric && known() ? "new" : "name" : state === "current" ? "now" : "old";
  const title = lost ? "Zdroj chybí v seznamu · kliknutím citaci změníte" :
    list.map(k => { const s = sources.get(k); return s ? [authorsOf(s.entry), titleOf(s.entry)].filter(Boolean).join(": ") : k; }).join("\n") +
    (how === "new" ? "\nČíslo doplní příští překlad" : how === "old" ? counted ? "\nČíslo spočítané z textu, potvrdí ho příští překlad" : "\nČíslo z minulého překladu, může se změnit" : "") + "\nKliknutím otevřete nabídku";
  if (dom.textContent !== text) dom.textContent = text;
  dom.dataset.number = how;
  dom.classList.toggle("missing", lost);
  if (dom.title !== title) dom.title = title;
}
/** `own`: the numbers were counted from the text (page-sources.ts), not read from the last compile. */
export function paintCites(blocks: HTMLElement, cites: [string, string][] | null, now: NumberState, own = false) {
  numbers = new Map(); state = now; counted = own;
  // A source with two different numbers (a list in each chapter) has none here.
  const twice = new Set<string>();
  for (const [key, number] of setup.numeric ? cites ?? [] : []) { if ((numbers.get(key) ?? number) !== number) twice.add(key); numbers.set(key, number); }
  twice.forEach(key => numbers.delete(key));
  blocks.querySelectorAll<HTMLElement>(".lab-cite").forEach(paintCite);
}
export const citeSetupNow = () => setup;
/** All sources of the paper, in the order of their files; null when some of them may be elsewhere. */
/** The keys the whole paper cites, as one text to compare; null while no paper is open. */
export const citedKeys = () => host ? [...host.cited()].sort().join("|") : null;
export const allSources = (): BibEntry[] | null => known() ? [...sources.values()].map(s => s.entry) : null;
export function setSources(next: SourceFile[], how: CiteSetup, root: string) {
  files = next; setup = how; home = root; ready = true; sources = new Map(); otherNames = false;
  for (const file of files) for (const entry of readBib(file.text)) {
    if (!sources.has(entry.key)) sources.set(entry.key, { entry, file });
    otherNames ||= entry.fields.some(f => f.name === "ids");
  }
}
export function forgetSources() { files = []; home = null; setup = NO_SETUP; sources = new Map(); numbers = new Map(); ready = false; }

export type SourcesHost = {
  blocks: HTMLElement;
  root(): string | null;
  /** The .bib file that the source editor holds right now; it must not be written behind it. */
  editing(): string | null;
  /** Keys the paper cites. */
  cited(): Set<string>;
  open(at?: CiteClick): void;
  note(message: string): void;
  /** Reads the .bib files again and repaints the page. */
  reload(): Promise<void>;
};
let host: SourcesHost | null = null;

const bad = (problem: unknown) => {
  const text = String(problem instanceof Error ? problem.message : problem);
  return text.startsWith("FILE_CONFLICT") ? "Soubor se zdroji se mezitím změnil. Otevřete okno znovu." : text;
};
/** Writes one .bib file of the project it was read from, and reads it back. */
async function save(file: SourceFile, content: string, root: string | null): Promise<void> {
  if (!root || host?.root() !== root) throw Error("Dokument se mezitím zavřel.");
  if (host!.editing() === file.rel) throw Error(`Soubor ${file.rel} máte otevřený v editoru. Vraťte se k textu práce.`);
  // persistence-09: a .bib open beside the paper is saved first and shows the new entry afterwards.
  if (file.rel === sideFile) await saveSide();
  try { await invoke("lab_sources_save", { root, rel: file.rel, content, revision: file.revision }); }
  catch (e) { if (String(e).startsWith("FILE_CONFLICT")) await host!.reload().catch(() => {}); throw e; }
  documentProgress.invalidate();
  await reloadSide(file.rel);
  await host!.reload();
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** The form of one source. `done` gets its key, or null when nothing was saved. */
export function sourceForm(edit: string | null, done: (key: string | null) => void) {
  const found = edit === null ? null : sources.get(edit) ?? null, root = home;
  if (edit !== null && !found) { host?.note("Zdroj už v seznamu není."); done(null); return; }
  const target = found?.file ?? files.find(f => !f.problem);
  if (!target) { host?.note("Soubor se zdroji nejde přečíst."); done(null); return; }
  let values: Values = found ? readValues(found.entry) : {};
  const kinds = (Object.keys(KINDS) as Kind[]).filter(k => !(setup.bibtex && (k === "web" || k === "thesis" || k === "norm")));
  const start: Kind = found ? kindOf(found.entry.type) : "book";
  const pick = el("select", { id: "wc-kind", disabled: !!found }, ...kinds.map(k => el("option", { value: k, textContent: KINDS[k].label })));
  pick.value = start;
  if (found) pick.replaceChildren(el("option", { value: start, textContent: KINDS[start].label }));
  pick.setAttribute("aria-label", "Druh zdroje");
  const fields = el("div", { className: "wc-fields" });
  const kind = () => pick.value as Kind;
  const collect = (): Values => {
    const out: Values = { ...values };
    fields.querySelectorAll<HTMLInputElement>("input[data-field]").forEach(i => { if (!i.disabled) out[i.dataset.field!] = i.value; });
    return out;
  };
  let org = false;
  const draw = () => {
    org = !!values.organization;
    const rows: HTMLElement[] = [];
    for (const field of KINDS[kind()].fields) {
      const locked = values[field.id] === null;
      const id = "wc-" + field.id;
      const input = el("input", { id, value: locked ? "Upravíte v LaTeX režimu" : values[field.id] ?? "", disabled: locked, placeholder: field.hint ?? "", spellcheck: false });
      input.dataset.field = field.id;
      const line = row(field.label + (field.required ? " *" : ""), input);
      line.querySelector("label")!.htmlFor = id;
      rows.push(line);
      if (field.id !== "author" || locked) continue;
      const people = line, institution = el("input", { id: "wc-organization", value: values.organization ?? "", placeholder: "Technická univerzita v Liberci" });
      institution.dataset.field = "organization";
      const other = row("Instituce", institution);
      other.querySelector("label")!.htmlFor = "wc-organization";
      const which = segmented<"people" | "org">([["people", "Osoby"], ["org", "Instituce"]], org ? "org" : "people", "Autor je");
      const sync = () => {
        people.hidden = which.get() === "org"; other.hidden = !people.hidden;
        if (people.hidden) input.value = ""; else institution.value = "";
      };
      which.box.addEventListener("change", sync);
      rows.pop();
      rows.push(row("Autor je", which.box), people, other);
      sync();
    }
    fields.replaceChildren(...rows);
  };
  pick.onchange = () => {
    values = collect();
    // Only a web page always has the day it was read.
    if (kind() === "web") values.urldate ||= today(); else if (values.urldate === today() && !values.url) values.urldate = "";
    draw();
  };
  const body = el("div", { className: "wc-form" });
  if (!found) {
    const doi = el("input", { id: "wc-find", placeholder: "10.1234/…", spellcheck: false });
    doi.setAttribute("aria-label", "DOI pro vyhledání");
    const go = plainButton("Vyhledat", { id: "wc-find-go" }), state = el("span", { className: "wi-sub", id: "wc-find-state" });
    state.setAttribute("aria-live", "polite");
    go.onclick = async () => {
      const id = doi.value.trim();
      if (!id) return;
      go.disabled = true; state.textContent = "Hledám na internetu…";
      try {
        const result = importValues((await invoke<{ bibtex: string }>("fetch_bibtex", { id })).bibtex);
        if (!result) throw Error("Odpovědi nerozumím.");
        pick.value = kinds.includes(result.kind) ? result.kind : "other";
        values = result.values; draw();
        state.textContent = "Vyplněno. Údaje zkontrolujte.";
      } catch { state.textContent = "Nenašlo se, nebo není připojení."; }
      go.disabled = false;
    };
    doi.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); go.click(); } };
    body.append(row("Podle DOI", doi, go), state);
  }
  body.append(row("Druh", pick), fields);
  draw();
  let saving = false;
  const { dialog, ok, error, close } = modal(found ? "📖 Upravit zdroj" : "📖 Nový zdroj", body, "Uložit", () => {
    if (saving) return "Ukládám…";
    let next: string, key: string;
    try {
      if (found) { next = editEntry(found.file.text, edit!, collect()); key = edit!; }
      else ({ text: next, key } = addEntry(target.text, kind(), collect(), [...sources.keys()]));
    } catch (e) { return bad(e); }
    if (next === target.text) { queueMicrotask(() => done(key)); return null; }
    saving = true; ok.disabled = true;
    save(target, next, root).then(() => {
      const open = dialog.isConnected;
      close(); host?.note(found ? "Zdroj uložen." : "Zdroj přidán do seznamu.");
      if (open) done(key);
    }, e => {
      saving = false; ok.disabled = false; error.textContent = bad(e); error.hidden = false;
      if (!dialog.open) host?.note(bad(e));
    });
    return "Ukládám…";
  }, undefined, () => !saving);
  dialog.classList.add("wc-dialog");
  body.addEventListener("input", () => { if (!saving) error.hidden = true; });
  const leave = () => { if (!saving) done(null); };
  dialog.querySelector("#wi-cancel")!.addEventListener("click", leave);
  dialog.addEventListener("cancel", leave);
  (fields.querySelector("input:not(:disabled)") as HTMLElement | null)?.focus();
}

type Choice = { keys: string[]; note: string; search: string; command: CiteCommand };
/** The list of sources; with `cite` it picks them for a citation, without it only shows and edits them. */
export function sourcesDialog(choice: Choice, cite: { changing: boolean; done: (keys: string[], note: string) => string | null } | null) {
  const again = (key: string | null) => {
    const keys = key && cite && !choice.keys.includes(key) ? [...choice.keys, key] : choice.keys;
    sourcesDialog({ ...choice, keys, search: key && !matches(key, choice.search) ? "" : choice.search }, cite);
  };
  const search = el("input", { id: "wc-search", type: "text", value: choice.search, placeholder: "Hledat autora, název, rok…" });
  search.setAttribute("aria-label", "Hledat ve zdrojích");
  const list = el("div", { className: "wr-list wc-list", id: "wc-list" });
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Zdroje");
  if (cite) list.setAttribute("aria-multiselectable", "true");
  const note = el("input", { id: "wc-note", value: choice.note, placeholder: "například s. 15 nebo kap. 3" });
  const preview = el("div", { className: "wi-preview wr-preview", id: "wc-preview" });
  const add = plainButton("+ Nový zdroj", { id: "wc-new" });
  const used = host?.cited() ?? new Set<string>();
  let last: string | null = choice.keys[choice.keys.length - 1] ?? null;
  const edit = (key: string) => { keep(); close(); sourceForm(key, again); };
  const keep = () => { choice = { ...choice, note: note.value, search: search.value }; };
  const mark_ = () => {
    for (const item of list.querySelectorAll<HTMLElement>(".wr-item")) item.setAttribute("aria-selected", String(choice.keys.includes(item.dataset.key!)));
    if (!cite) return;
    ok.disabled = !choice.keys.length;
    preview.replaceChildren(choice.keys.length ? el("span", { className: "lab-cite", textContent: citeLabel({ keys: choice.keys.join(","), note: note.value.trim(), command: choice.command }) }) : "Vyberte zdroj. Můžete jich vybrat i víc.");
  };
  // A key with no source stays in the list, so that it can be taken out of the citation.
  const lost = choice.keys.filter(k => !sources.has(k));
  const lostLine = (key: string) => {
    const item = el("button", { type: "button", className: "wr-item" }, el("i", { className: "wc-number", textContent: "⚠" }),
      el("span", {}, el("b", { textContent: key }), el("small", { textContent: known() ? "Chybí v seznamu zdrojů. Kliknutím ho z citace odeberete." : "Není v načtených souborech se zdroji." })));
    item.dataset.key = key;
    item.setAttribute("role", "option");
    item.onclick = () => { choice.keys = choice.keys.includes(key) ? choice.keys.filter(k => k !== key) : [...choice.keys, key]; mark_(); };
    return el("div", { className: "wc-line" }, item);
  };
  const draw = () => {
    const shown = [...sources.values()].filter(s => matches(s.entry.key, search.value));
    list.replaceChildren(...shown.map(({ entry }) => {
      const number = numbers.get(entry.key);
      const small = el("small", { textContent: [authorsOf(entry), placeOf(entry)].filter(Boolean).join(" · ") || entry.key });
      const item = el("button", { type: "button", className: "wr-item" }, el("i", { className: "wc-number", textContent: number ? `[${number}]` : "📖" }), el("span", {}, el("b", { textContent: titleOf(entry) }), small));
      item.dataset.key = entry.key;
      item.setAttribute("role", "option");
      item.onclick = () => {
        last = entry.key;
        if (!cite) { edit(entry.key); return; }
        choice.keys = choice.keys.includes(entry.key) ? choice.keys.filter(k => k !== entry.key) : [...choice.keys, entry.key];
        mark_();
      };
      item.onkeydown = e => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        ((e.key === "ArrowDown" ? line.nextElementSibling : line.previousElementSibling)?.querySelector(".wr-item") as HTMLElement | null)?.focus();
      };
      if (!used.has(entry.key)) item.append(el("em", { className: "wc-unused", textContent: "necitováno" }));
      const change = plainButton("✎", { className: "wc-edit", title: "Upravit zdroj" });
      change.setAttribute("aria-label", "Upravit zdroj " + titleOf(entry));
      change.onclick = () => edit(entry.key);
      const line = el("div", { className: "wc-line" }, item, change);
      return line;
    }));
    list.prepend(...lost.map(lostLine));
    if (!shown.length) list.append(el("p", { className: "wi-sub wr-empty", textContent: sources.size ? "Nic takového v seznamu není." : "Seznam zdrojů je prázdný. Přidejte první zdroj." }));
    mark_();
  };
  const body = el("div", {}, el("div", { className: "wi-row" }, search, add), list,
    ...files.filter(f => f.problem).map(f => el("p", { className: "wi-error", textContent: `${f.rel}: ${f.problem}` })),
    ...(cite ? [row("Strana", note), row("V textu", preview)] : [el("p", { className: "wi-sub", textContent: "Do práce se vysázejí jen citované zdroje. Kliknutím zdroj upravíte." })]));
  body.querySelector<HTMLLabelElement>(".wi-row:has(#wc-note)>label")?.setAttribute("for", "wc-note");
  const { dialog, ok, close } = modal(cite ? cite.changing ? "📖 Změnit citaci" : "📖 Vložit citaci" : "📖 Zdroje", body, cite ? cite.changing ? "Změnit" : "Vložit" : "Hotovo",
    () => cite ? choice.keys.length ? cite.done(choice.keys, note.value.trim()) : "Vyberte zdroj." : null);
  dialog.classList.add("wc-dialog");
  add.onclick = () => { keep(); close(); sourceForm(null, again); };
  search.oninput = draw;
  note.oninput = mark_;
  for (const field of [search, note]) field.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); if (field === note || !cite) ok.click(); } };
  draw();
  const at = last === null ? null : [...list.querySelectorAll<HTMLElement>(".wr-item")].find(i => i.dataset.key === last);
  at?.scrollIntoView({ block: "nearest" });
  (at ?? search).focus();
}
const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/gu, "").toLowerCase();
function matches(key: string, query: string): boolean {
  const s = sources.get(key);
  if (!s) return false;
  const text = fold([s.entry.key, titleOf(s.entry), authorsOf(s.entry), placeOf(s.entry)].join(" "));
  return fold(query).split(/\s+/u).every(word => text.includes(word));
}
/** Whether a citation can be put into this document at all; otherwise why not. */
export function citeProblem(): string | null {
  if (!ready) return "Načítám zdroje…";
  if (!files.length) return "Práce nemá připojený soubor se zdroji (.bib).";
  return files.some(f => !f.problem) ? null : files[0].problem;
}

export function initWordSources(next: SourcesHost) {
  host = next;
  const byId = (id: string) => document.getElementById(id) as HTMLButtonElement;
  byId("wc-cite").onclick = () => host!.open();
  byId("wc-sources").onclick = () => {
    void host!.reload().then(() => {
      const problem = citeProblem();
      if (problem) host!.note(problem); else sourcesDialog({ keys: [], note: "", search: "", command: "cite" }, null);
    });
  };
  document.addEventListener("word-cite", event => {
    const click = (event as CustomEvent<CiteClick>).detail;
    const keys = (citeKeys(click.cite.keys) ?? []).filter(k => sources.has(k));
    showMenu(click.dom, [
      { text: "✎ Změnit citaci…", run: () => host!.open(click), disabled: !!citeProblem() },
      ...keys.slice(0, 6).map(key => ({ text: `📖 Upravit zdroj ${shortName(sources.get(key)!.entry)}…`, run: () => void host!.reload().then(() => sourceForm(key, () => {})), disabled: false })),
      { text: "✕ Odstranit citaci", run: () => click.remove(), disabled: false },
    ]);
  });
}
