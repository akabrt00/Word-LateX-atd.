// RECOVERY-001: closing the window over unsaved changes asks first, like a word processor.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { dirty } from "./core";
import { documentProgress } from "./document-progress";
import { saveFile } from "./build";
import { discardDrafts, journalNow } from "./recovery";
import { commitPendingFields } from "./word-pending";
import "./recovery.css";

export type CloseChoice = "save" | "discard" | "cancel";

const unsavedFiles = () => [...documentProgress.unsaved];
export const hasUnsaved = () => dirty || documentProgress.unsaved.size > 0;

/** The three-way question; `note` explains why a previous attempt did not close. */
export function askClose(files: string[], note = ""): Promise<CloseChoice> {
  document.getElementById("close-guard")?.remove();
  const dialog = document.createElement("dialog");
  dialog.id = "close-guard";
  dialog.setAttribute("aria-labelledby", "close-guard-title");
  const title = document.createElement("h2");
  title.id = "close-guard-title";
  title.textContent = "Uložit změny před zavřením?";
  const lead = document.createElement("p");
  lead.textContent = files.length > 1 ? "Tyto soubory mají neuložené změny:" : "Tento soubor má neuložené změny:";
  const list = document.createElement("ul");
  for (const file of files.length ? files : ["otevřený dokument"]) {
    const item = document.createElement("li");
    item.textContent = file;
    list.appendChild(item);
  }
  const row = document.createElement("div");
  row.className = "row";
  const button = (label: string, choice: CloseChoice, primary = false) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.dataset.close = choice;
    if (primary) b.className = "btn-primary";
    return b;
  };
  const save = button("Uložit a zavřít", "save", true);
  row.append(save, button("Zavřít bez uložení", "discard"), button("Zrušit", "cancel"));
  dialog.append(title, lead, list);
  if (note) {
    const err = document.createElement("p");
    err.className = "err";
    err.textContent = note;
    dialog.appendChild(err);
  }
  dialog.appendChild(row);
  document.body.appendChild(dialog);
  return new Promise((resolve) => {
    const done = (choice: CloseChoice) => { dialog.close(); dialog.remove(); resolve(choice); };
    row.addEventListener("click", (event) => {
      const choice = (event.target as HTMLElement).closest<HTMLElement>("[data-close]")?.dataset.close as CloseChoice | undefined;
      if (choice) done(choice);
    });
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); done("cancel"); });
    dialog.showModal();
    save.focus();
  });
}

let asking = false;

/** Answers whether the window may close now. */
export async function confirmClose(): Promise<boolean> {
  commitPendingFields();
  if (!hasUnsaved()) return true;
  if (asking) return false;
  asking = true;
  try {
    await journalNow(); // whatever happens next, the text is kept outside the window first
    let note = "";
    for (;;) {
      const choice = await askClose(unsavedFiles(), note);
      if (choice === "cancel") return false;
      if (choice === "discard") { await discardDrafts(); return true; }
      await saveFile();
      if (!hasUnsaved()) return true;
      note = "Uložení se nepodařilo, okno zůstává otevřené. Podrobnosti jsou ve stavovém řádku.";
    }
  } finally {
    asking = false;
  }
}

export function initCloseGuard() {
  try {
    const appWindow = getCurrentWindow();
    void appWindow.onCloseRequested(async (event) => {
      // Alt+F4 does not take the caret out of a table cell: its text is written first.
      commitPendingFields();
      if (!hasUnsaved()) return; // Tauri closes the window itself
      event.preventDefault();
      if (await confirmClose()) await appWindow.destroy();
    });
  } catch { /* not running inside Tauri */ }
}
