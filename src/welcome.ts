// Welcome screen: document actions, recent projects and optional setup details.
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { formatKeys, getCommand } from "./commands";
import { ICONS } from "./icons";
import { $, appEl, baseName, setStatus, welcomeEl } from "./core";
import { openPalette, promptInput } from "./palette";
import { profile } from "./profile";
import { openProject } from "./project";
import { TEMPLATES } from "./templates";
import { refreshWorkspaceLabel, showWorkspace } from "./workspace";
import { stopWelcomeDemo } from "./welcome-demo";
import { importErrorText, installErrorText, readableError, templateTexts } from "./ux-texts";
import { readRecent, recentFromPaths, touchRecent, writeRecent } from "./start-data";
import { renderStartList, showIntro } from "./start-screen";

export function showWelcome(show: boolean) {
  welcomeEl.classList.toggle("hidden", !show);
  appEl.classList.toggle("hidden", show);
  // WORD-START-003: back from a work, the start screen (the welcome with the demo only at the start of the app).
  if (show) showIntro(false);
  else stopWelcomeDemo();
  if (show) void refreshWorkspaceLabel();
}

// ---------- recent projects (WORD-START-003: with the time opened and a star, shown by start-screen.ts) ----------
export function getRecent(): string[] {
  return readRecent(localStorage).map(e => e.path);
}

export function setRecent(list: string[]) {
  writeRecent(localStorage, recentFromPaths(readRecent(localStorage), list));
}

/** The work just opened goes first, with the time it was opened. */
export function touchRecentPath(path: string) {
  writeRecent(localStorage, touchRecent(readRecent(localStorage), path, Date.now()));
}

/** A work that cannot be opened leaves the list, unless it is starred (a USB disk may be back tomorrow). */
export function forgetRecentPath(path: string) {
  writeRecent(localStorage, readRecent(localStorage).filter(e => e.path !== path || e.pinned));
}

/** "Clear Recent" keeps the starred works. */
export function clearRecent() {
  writeRecent(localStorage, readRecent(localStorage).filter(e => e.pinned));
}

export function renderRecent() {
  renderStartList();
}

// ---------- welcome: setup check, shortcuts, new project ----------
export interface Tools { tex: string | null; python: string | null; }

export function setupRow(ok: boolean, name: string, detail: string): HTMLElement {
  const li = document.createElement("li");
  li.className = ok ? "ok" : "missing";
  const icon = document.createElement("span");
  icon.className = "row-icon";
  icon.innerHTML = ok ? ICONS.check : ICONS.warn;
  const title = document.createElement("span");
  title.className = "setup-name";
  title.textContent = name;
  const sub = document.createElement("span");
  sub.className = "setup-detail";
  sub.textContent = detail;
  li.append(icon, title, sub);
  return li;
}

// No LaTeX: one click installs Tectonic, instead of a page of instructions.
function installRow(): HTMLElement {
  const li = setupRow(false, "Chybí překladač LaTeXu",
    "Tectonic z tohoto tlačítka stačí pro importované dokumenty. Šablony TUL potřebují LaTeX dodaný s aplikací, MiKTeX nebo TeX Live.");
  const button = document.createElement("button");
  button.className = "btn btn-outline setup-install";
  button.textContent = "Nainstalovat překladač";
  button.onclick = () => installLatex();
  li.appendChild(button);
  return li;
}

let installing = false;

/** Download Tectonic into Scribe's own folder; afterwards papers compile with no TeX installed. */
export async function installLatex() { await installTectonic(); }

/** installLatex, saying whether Tectonic is there afterwards. */
export async function installTectonic(): Promise<boolean> {
  if (installing) return false;
  installing = true;
  $("welcome-error").hidden = true;
  setStatus("Stahuji překladač Tectonic…", "busy");
  for (const b of document.querySelectorAll<HTMLButtonElement>(".setup-install")) {
    b.disabled = true;
    b.textContent = "Instaluji…";
  }
  try {
    const version = await invoke<string>("install_tectonic");
    setStatus(`Nainstalováno: ${version}. První překlad může trvat déle kvůli stažení balíčků dokumentu.`, "ok");
    return true;
  } catch (e) {
    setStatus(installErrorText(e), "err");
    // the status bar belongs to an open work; on the start screen the error shows there (ux-a11y-6)
    if (appEl.classList.contains("hidden")) showWelcomeError(installErrorText(e));
    return false;
  } finally {
    installing = false;
    renderSetup();
  }
}

// Says up front whether compiling and notebooks will work on this machine.
export async function renderSetup() {
  const list = $("setup-list");
  let tools: Tools;
  try {
    tools = await invoke<Tools>("check_tools");
  } catch {
    list.closest("section")!.hidden = true;
    return;
  }
  list.closest("section")!.hidden = false;
  // Missing TeX blocks the main document flow; optional Python never does.
  if (!tools.tex) $<HTMLDetailsElement>("welcome-options").open = true;
  list.replaceChildren(
    tools.tex
      ? setupRow(true, "LaTeX", tools.tex)
      : installRow(),
    tools.python
      ? setupRow(true, "Python", tools.python)
      : setupRow(false, "Python — volitelné", "Potřebný pouze pro spouštění notebooků a tvorbu grafů."),
  );
}

/** Bring in a project from elsewhere: an Overleaf download (zip) or a git link. */
export function importProject() {
  openPalette({
    placeholder: "Importovat projekt z…",
    empty: "",
    items: [
      { label: "Souboru .zip", detail: "Z Overleafu: Menu > Download > Source", run: importZip },
      { label: "Odkazu Git", detail: "Odkaz Git z Overleafu, GitHubu, GitLabu…", run: importGit },
    ],
  });
}

function showWelcomeError(text: string) {
  const errEl = $("welcome-error");
  errEl.textContent = text;
  errEl.hidden = false;
}

// Shown on the welcome screen when that's where the import started, and in the status line.
function importFailed(e: unknown) {
  showWelcomeError(importErrorText(e));
  setStatus(importErrorText(e), "err");
}

async function chooseParent(): Promise<string | null> {
  const parent = await open({ directory: true, title: "Vyberte, kam projekt uložit" });
  return typeof parent === "string" ? parent : null;
}

async function importZip() {
  const zip = await open({ title: "Vyberte soubor .zip s projektem", filters: [{ name: "ZIP", extensions: ["zip"] }] });
  if (typeof zip !== "string") return;
  const parent = await chooseParent();
  if (!parent) return;
  $("welcome-error").hidden = true;
  setStatus("Rozbaluji projekt…", "busy");
  try {
    const path = await invoke<string>("import_zip", { zip, parent });
    setStatus("");
    await openProject(path);
  } catch (e) {
    importFailed(e);
  }
}

function importGit() {
  promptInput({
    placeholder: "Odkaz Git",
    hint: "Overleaf: Menu > Git, s tokenem v odkazu: https://git:<token>@git.overleaf.com/<id>",
    submit: async (url) => {
      const parent = await chooseParent();
      if (!parent) return;
      $("welcome-error").hidden = true;
      setStatus("Stahuji projekt…", "busy");
      try {
        const path = await invoke<string>("clone_project", { url, parent });
        setStatus("");
        await openProject(path);
      } catch (e) {
        importFailed(e);
      }
    },
  });
}

export function renderShortcuts() {
  const list = $("shortcut-list");
  const labels: Record<string, string> = {
    "build.compile": "Kompilovat", "build.runNotebooks": "Spustit notebooky", "view.palette": "Příkazy",
    "view.quickOpen": "Přejít na soubor", "edit.findInProject": "Hledat v projektu",
  };
  list.replaceChildren();
  for (const id of Object.keys(labels)) {
    const command = getCommand(id);
    if (!command?.keys) continue;
    const li = document.createElement("li");
    const icon = document.createElement("span");
    icon.className = "row-icon";
    icon.innerHTML = command.icon ?? "";
    const keys = document.createElement("span");
    keys.className = "shortcut-keys";
    keys.textContent = formatKeys(command.keys);
    li.append(icon, labels[id], keys);
    list.appendChild(li);
  }
}

// Templates leave the author blank or as a placeholder; fill in the profile when there is one.
function signed(content: string): string {
  if (!profile.name) return content;
  return content
    .replace("\\author{}", () => `\\author{${profile.name}}`)
    .replace(/\\author\{(Your Name|First Author)\}/, () => `\\author{${profile.name}}`)
    .replace("\\IEEEauthorblockN{First Author}", () => `\\IEEEauthorblockN{${profile.name}}`)
    .replace("email@example.org", () => profile.email || "email@example.org")
    .replace(/\\institution\{University\}/, () => `\\institution{${profile.affiliation || "University"}}`);
}

// Pick (or create) a folder. A folder that already has a paper just opens; an empty one is
// started from a template.
export async function newProject(template?: string) {
  await showWorkspace(true, legacyNewProject, template);
}

export async function legacyNewProject() {
  const picked = await open({ directory: true, multiple: false, title: "Vyberte nebo vytvořte složku pro projekt" });
  if (typeof picked !== "string") return;
  const fail = (e: unknown) => showWelcomeError(`Projekt se nepodařilo založit. Podrobnosti: ${readableError(String(e))}`);

  let files: string[];
  try {
    files = await invoke<string[]>("list_files", { root: picked });
  } catch (e) {
    fail(e);
    return;
  }
  // Already a paper or a set of notes (a lone readme doesn't count): open it as it is.
  if (files.some((f) => f.endsWith(".tex") || (/\.md$/i.test(f) && !/(^|\/)readme\.md$/i.test(f)))) {
    await openProject(picked);
    return;
  }

  openPalette({
    placeholder: `Založit ${baseName(picked)} ze šablony…`,
    empty: "Žádné šablony.",
    items: TEMPLATES.map((template) => ({
      label: templateTexts(template.name, template.detail)[0],
      detail: templateTexts(template.name, template.detail)[1],
      run: async () => {
        try {
          for (const [rel, content] of Object.entries(template.files)) {
            if (!files.includes(rel)) await invoke("write_file", { root: picked, rel, content: signed(content) }); // never overwrite
          }
        } catch (e) {
          fail(e);
          return;
        }
        await openProject(picked);
      },
    })),
  });
}
