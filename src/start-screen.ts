// WORD-START-003: the start screen in the manner of Word's: templates with a small picture of their first page, the
// recent and starred works with search, and "O mně" (the details new works are filled in with). Before it, on the
// first start (or after "Ukázka"), the welcome with the typing demo and "Začít".
import { faculties } from "./semester-form";
import { startWelcomeDemo, stopWelcomeDemo } from "./welcome-demo";
import {
  aboutFilled, firstName, readAbout, readRecent, shownRecent, splitPath, toggleStar, whenOpened, writeAbout, writeRecent,
  type AboutMe, type RecentEntry,
} from "./start-data";

export type StartActions = {
  /** The wizard of a new work, with this template chosen (or the default one). */
  create: (template?: string) => void;
  more: () => void;
  open: (path: string) => void;
  profileName: () => string;
  setProfileName: (name: string) => void;
  /** RECOVERY-001: unsaved text kept from an earlier run, newest first. */
  drafts?: () => Promise<{ root: string; rel: string; savedAt: number }[]>;
};
let actions: StartActions | null = null;
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;

// A small first page drawn in HTML: a picture of what the template makes, not a real PDF.
const lines = (n: number, cls = "") => Array.from({ length: n }, (_, i) => `<i class="sl ${cls}" style="width:${[92, 86, 95, 70, 88, 64][i % 6]}%"></i>`).join("");
const LOOKS: Record<string, string> = {
  thesis: `<div class="sp-page"><b class="sp-logo"></b><i class="sp-kind">BAKALÁŘSKÁ PRÁCE</i><i class="sp-title"></i><i class="sp-title short"></i><span class="sp-gap"></span>${lines(3, "dim")}<b class="sp-foot"></b></div>`,
  semester: `<div class="sp-page"><b class="sp-logo small"></b><i class="sp-title"></i><i class="sp-sub"></i><span class="sp-gap small"></span><i class="sp-head"></i>${lines(5)}<i class="sp-head"></i>${lines(3)}</div>`,
  slides: `<div class="sp-page sp-slide"><b class="sp-bar"></b><i class="sp-title"></i>${lines(3)}<b class="sp-chip"></b></div>`,
  poster: `<div class="sp-page sp-poster"><b class="sp-bar tall"></b><div class="sp-cols"><div>${lines(5)}</div><div><b class="sp-figure"></b>${lines(2)}</div></div></div>`,
  blank: `<div class="sp-page sp-blank"><i class="sp-title short"></i>${lines(4, "dim")}</div>`,
};
export const START_CARDS = [
  { id: "tul-thesis", name: "Závěrečná práce", detail: "Bakalářská nebo diplomová", look: "thesis", word: true },
  { id: "tul-semester", name: "Semestrální práce", detail: "Titulní strana, kapitoly, literatura", look: "semester", word: true },
  { id: "tul-presentation", name: "Prezentace", detail: "Snímky 16 : 9", look: "slides", word: false },
  { id: "tul-poster", name: "Poster", detail: "A1 na výšku · ve vývoji", look: "poster", word: false },
  { id: "blank", name: "Prázdný dokument", detail: "Bez univerzitní šablony", look: "blank", word: true },
] as const;

function renderCards() {
  const holder = byId("start-cards");
  if (!holder || holder.childElementCount) return;
  for (const card of START_CARDS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "start-card";
    button.dataset.template = card.id;
    button.title = `Nový dokument ze šablony ${card.name}` + (card.word ? " · píše se i ve Word režimu" : " · píše se v LaTeX a Hybrid režimu");
    button.innerHTML = `<span class="start-thumb${card.look === "slides" ? " wide" : ""}">${LOOKS[card.look]}</span>`;
    const name = document.createElement("span"); name.className = "start-card-name"; name.textContent = card.name;
    const detail = document.createElement("span"); detail.className = "start-card-detail"; detail.textContent = card.detail;
    const badge = document.createElement("span");
    badge.className = "start-badge" + (card.word ? " word" : "");
    badge.textContent = card.word ? "Word i LaTeX" : "LaTeX";
    button.append(name, detail, badge);
    button.onclick = () => actions?.create(card.id);
    holder.append(button);
  }
}

// ---------- recent works ----------
let starredTab = false;
const ICON_DOC = `<svg width="22" height="26" viewBox="0 0 22 26" aria-hidden="true"><path d="M2 1.5h12l6 6v17H2z" fill="#fff" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M14 1.5v6h6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.5 13h11M5.5 16.5h11M5.5 20h7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;

export function renderStartList(now = Date.now()) {
  const list = byId("start-recent-list"), empty = byId("start-recent-empty");
  if (!list || !empty) return;
  const all = readRecent(localStorage);
  const query = byId<HTMLInputElement>("start-search")?.value ?? "";
  const shown = shownRecent(all, query, starredTab);
  byId("start-tab-recent")?.setAttribute("aria-pressed", String(!starredTab));
  byId("start-tab-starred")?.setAttribute("aria-pressed", String(starredTab));
  list.replaceChildren(...shown.map(entry => row(entry, now)));
  empty.hidden = shown.length > 0;
  empty.textContent = query.trim() ? "Žádná práce neodpovídá hledání." :
    starredTab ? "Zatím nic oblíbeného. Hvězdičkou ☆ u práce si ji sem připnete." :
    "Zatím tu nic není. Založte první práci kliknutím na šablonu nahoře, nebo otevřete existující složku.";
}
/** A change of the list; the keyboard focus stays on the same button of the same work (or the next row). */
function update(change: (list: RecentEntry[]) => RecentEntry[], path: string, button: "start-star" | "start-remove") {
  const rows = () => [...document.querySelectorAll<HTMLLIElement>("#start-recent-list li")];
  const at = rows().findIndex(li => li.dataset.path === path);
  writeRecent(localStorage, change(readRecent(localStorage)));
  renderStartList();
  const now = rows(), same = now.find(li => li.dataset.path === path);
  (same?.querySelector<HTMLButtonElement>("." + button) ?? now[Math.min(at, now.length - 1)]?.querySelector<HTMLButtonElement>(".start-row") ??
    byId("start-search"))?.focus();
}
function row(entry: RecentEntry, now: number): HTMLLIElement {
  const { name, folder } = splitPath(entry.path);
  const open = document.createElement("button");
  open.type = "button"; open.className = "start-row"; open.title = entry.path;
  open.innerHTML = `<span class="start-row-icon">${ICON_DOC}</span>`;
  const text = document.createElement("span"); text.className = "start-row-text";
  const nameEl = document.createElement("span"); nameEl.className = "start-row-name"; nameEl.textContent = name;
  const folderEl = document.createElement("span"); folderEl.className = "start-row-folder"; folderEl.textContent = folder;
  text.append(nameEl, folderEl);
  const when = document.createElement("span"); when.className = "start-row-when"; when.textContent = whenOpened(entry.opened, now);
  open.append(text, when);
  open.onclick = () => actions?.open(entry.path);
  const star = document.createElement("button");
  star.type = "button"; star.className = "icon-btn start-star" + (entry.pinned ? " on" : "");
  star.textContent = entry.pinned ? "★" : "☆";
  star.title = entry.pinned ? "Odebrat z oblíbených" : "Přidat do oblíbených";
  star.setAttribute("aria-label", `${star.title}: ${name}`);
  star.setAttribute("aria-pressed", String(entry.pinned));
  star.onclick = () => update(list => toggleStar(list, entry.path), entry.path, "start-star");
  const remove = document.createElement("button");
  remove.type = "button"; remove.className = "icon-btn start-remove"; remove.textContent = "×";
  remove.title = "Odebrat ze seznamu (složka zůstane na disku)";
  remove.setAttribute("aria-label", `Odebrat ze seznamu: ${name}`);
  remove.onclick = () => update(list => list.filter(e => e.path !== entry.path), entry.path, "start-remove");
  const li = document.createElement("li");
  li.dataset.path = entry.path;
  li.append(open, star, remove);
  return li;
}

// ---------- "O mně" ----------
function renderGreeting() {
  const name = actions?.profileName().trim() ?? "";
  const greeting = byId("start-greeting");
  const first = firstName(name);
  if (greeting) greeting.textContent = first ? `Dobrý den, ${first}` : "Dobrý den";
  const hint = byId("start-about-hint");
  if (hint) {
    const filled = aboutFilled(readAbout(localStorage), name);
    hint.hidden = filled;
    hint.textContent = "👤 Vyplňte jednou „O mně“ (jméno, fakulta, studijní program) a každá nová práce je dostane předvyplněné.";
  }
}
const option = (value: string, label: string, chosen: string) => `<option value="${value}"${value === chosen ? " selected" : ""}>${label}</option>`;
export function aboutDialog() {
  if (document.querySelector("dialog.start-about")) return;
  const about = readAbout(localStorage);
  const dialog = document.createElement("dialog");
  dialog.className = "workspace-dialog start-about";
  dialog.setAttribute("aria-labelledby", "about-title");
  dialog.innerHTML = `<form method="dialog">
    <div class="workspace-scroll">
    <div class="workspace-heading"><div><p class="tul-eyebrow">Osobní šablona</p><h2 id="about-title">O mně</h2></div><button type="button" class="icon-btn workspace-close" aria-label="Zavřít">×</button></div>
    <p class="workspace-intro">Vyplňte jednou. Nová práce dostane tyto údaje předvyplněné v průvodci; změnit je můžete i tam. Existující práce se nemění. Uloží se jen v tomto počítači.</p>
    <fieldset class="semester-fields">
      <label>Jméno a příjmení<input id="about-name" type="text" maxlength="200" autocomplete="name" placeholder="Například Anna Bartlová" /></label>
      <label>Fakulta nebo součást TUL<select id="about-faculty">${option("", "— nevybráno —", about.faculty)}${faculties.map(([id, label]) => option(id, label, about.faculty)).join("")}</select></label>
      <div class="semester-grid">
        <label>Typ práce<select id="about-type">${option("", "— nevybráno —", about.workType)}${option("BP", "Bakalářská práce", about.workType)}${option("DP", "Diplomová práce", about.workType)}</select></label>
        <label>Prohlášení<select id="about-declaration">${option("", "— nevybráno —", about.declaration)}${option("male", "Mužský rod", about.declaration)}${option("female", "Ženský rod", about.declaration)}</select></label>
      </div>
      <label>Vedoucí práce včetně titulů<input id="about-supervisor" type="text" maxlength="200" /></label>
      <label>Kód studijního programu<input id="about-programme-code" type="text" maxlength="80" placeholder="Například B0715A270008" /></label>
      <label>Studijní program česky<input id="about-programme" type="text" maxlength="200" /></label>
      <label>Studijní program anglicky<input id="about-programme-en" type="text" maxlength="200" /></label>
      <label>Pracoviště (katedra, ústav)<input id="about-institute" type="text" maxlength="200" /></label>
    </fieldset>
    </div>
    <div class="workspace-actions"><button type="button" class="btn workspace-cancel">Zrušit</button><button type="submit" class="btn btn-primary" id="about-save">Uložit</button></div>
  </form>`;
  const input = (id: string) => dialog.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;
  input("about-name").value = actions?.profileName() ?? "";
  input("about-supervisor").value = about.supervisor;
  input("about-programme-code").value = about.programmeCode;
  input("about-programme").value = about.programme;
  input("about-programme-en").value = about.programmeEn;
  input("about-institute").value = about.institute;
  const close = () => dialog.close();
  dialog.querySelector<HTMLButtonElement>(".workspace-close")!.onclick = close;
  dialog.querySelector<HTMLButtonElement>(".workspace-cancel")!.onclick = close;
  dialog.addEventListener("keydown", event => event.stopPropagation());
  dialog.addEventListener("close", () => dialog.remove());
  dialog.querySelector("form")!.onsubmit = event => {
    event.preventDefault();
    const value = (id: string) => input(id).value.replace(/\s+/gu, " ").trim();
    const next: AboutMe = {
      faculty: value("about-faculty"), workType: value("about-type") as AboutMe["workType"], declaration: value("about-declaration") as AboutMe["declaration"],
      supervisor: value("about-supervisor"), programmeCode: value("about-programme-code"), programme: value("about-programme"),
      programmeEn: value("about-programme-en"), institute: value("about-institute"),
    };
    writeAbout(localStorage, next);
    actions?.setProfileName(value("about-name"));
    renderGreeting();
    dialog.close();
  };
  document.body.append(dialog);
  dialog.showModal();
  input("about-name").focus();
}

// ---------- welcome → start ----------
export const INTRO_SEEN_KEY = "tulwriter.introSeen";
export const INTRO_ALWAYS_KEY = "tulwriter.introAlways";
const flag = (key: string) => { try { return localStorage.getItem(key) === "1"; } catch { return false; } };
const setFlag = (key: string, on: boolean) => { try { if (on) localStorage.setItem(key, "1"); else localStorage.removeItem(key); } catch {} };

/** The welcome with the demo (true) or the start screen (false). */
export function showIntro(on: boolean) {
  const intro = byId("welcome-intro"), start = byId("start");
  if (!intro || !start) return;
  intro.hidden = !on;
  start.hidden = on;
  if (on) {
    const always = byId<HTMLInputElement>("welcome-intro-always");
    if (always) always.checked = flag(INTRO_ALWAYS_KEY);
    startWelcomeDemo();
    byId("welcome-start")?.focus();
  } else {
    stopWelcomeDemo();
    // Back on the start screen: the whole list again, not an old search.
    starredTab = false;
    const search = byId<HTMLInputElement>("start-search");
    if (search) search.value = "";
    renderStart();
  }
}
/** An error of the start screen (opening a work failed) must be seen even while the welcome is shown. */
export function revealStart() {
  if (!byId("welcome-intro")?.hidden) showIntro(false);
}
export function renderStart() {
  renderCards();
  renderGreeting();
  renderStartList();
  void renderDrafts();
}

// ---------- RECOVERY-001: unsaved work from an earlier run ----------
export async function renderDrafts() {
  const title = byId("start-recent-title");
  if (!title || !actions?.drafts) return;
  let drafts: { root: string; rel: string; savedAt: number }[] = [];
  try { drafts = await actions.drafts(); } catch { return; }
  byId("start-drafts")?.remove();
  if (!drafts.length) return;
  const box = document.createElement("div");
  box.id = "start-drafts";
  box.className = "start-drafts";
  box.setAttribute("role", "status");
  const lead = document.createElement("p");
  lead.textContent = "Neuložené změny z minula. Otevřete práci a aplikace vám je nabídne k obnovení:";
  const list = document.createElement("ul");
  const roots = [...new Map(drafts.map(d => [d.root, d])).values()].slice(0, 3);
  for (const d of roots) {
    const files = drafts.filter(x => x.root === d.root).map(x => x.rel);
    const li = document.createElement("li");
    const open = document.createElement("button");
    open.type = "button"; open.className = "welcome-import-link"; open.dataset.draftRoot = d.root;
    open.textContent = splitPath(d.root).name;
    open.title = d.root;
    open.onclick = () => actions?.open(d.root);
    li.append(open, document.createTextNode(` – ${files.join(", ")}`));
    list.appendChild(li);
  }
  box.append(lead, list);
  title.after(box);
}
/** Once at the start of the app: the welcome the first time (or always, if chosen), otherwise the start screen. */
export function initStartScreen(next: StartActions) {
  actions = next;
  const on = (id: string, run: () => void) => { const el = byId(id); if (el) el.onclick = run; };
  on("welcome-start", () => {
    setFlag(INTRO_SEEN_KEY, true);
    setFlag(INTRO_ALWAYS_KEY, !!byId<HTMLInputElement>("welcome-intro-always")?.checked);
    showIntro(false);
    document.querySelector<HTMLButtonElement>("#start-cards button")?.focus();
  });
  on("start-demo", () => showIntro(true));
  on("start-about", aboutDialog);
  on("start-about-hint", aboutDialog);
  on("start-more", () => actions?.more());
  on("start-tab-recent", () => { starredTab = false; renderStartList(); });
  on("start-tab-starred", () => { starredTab = true; renderStartList(); });
  const search = byId<HTMLInputElement>("start-search");
  if (search) search.oninput = () => renderStartList();
  showIntro(!flag(INTRO_SEEN_KEY) || flag(INTRO_ALWAYS_KEY));
  void renderDrafts();
}
