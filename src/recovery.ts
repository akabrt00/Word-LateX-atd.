// RECOVERY-001: unsaved text is kept outside the project after each pause in typing, offered
// back when its file opens again, and the window asks before closing over unsaved changes.
import { invoke } from "@tauri-apps/api/core";
import { documentProgress } from "./document-progress";
import { draftMessage, draftOffer, type Draft } from "./recovery-logic";

export interface DraftSource { root: string; rel: string; content: string; revision: string; }

/** Each editor reports its unsaved text here, or null when it has nothing unsaved. */
const sources: (() => DraftSource | null)[] = [];
export const addDraftSource = (source: () => DraftSource | null) => { sources.push(source); };

export const DRAFT_DELAY = 1200;
const key = (root: string, rel: string) => `${root}\u0000${rel}`;
/** Files whose old draft is on offer: typing must not overwrite it before the user decides. */
const held = new Set<string>();
let timer: number | null = null;

/** The unsaved text of every editor right now. */
export const unsavedSources = () => sources.map((source) => source()).filter((s): s is DraftSource => !!s);

export async function journalNow() {
  if (timer) { clearTimeout(timer); timer = null; }
  for (const s of unsavedSources()) {
    if (held.has(key(s.root, s.rel))) continue;
    try {
      await invoke("recovery_save", { root: s.root, rel: s.rel, content: s.content, revision: s.revision });
    } catch { /* a draft is a safety net: failing to keep one must never block typing */ }
  }
}

export function journalSoon() {
  if (timer) clearTimeout(timer);
  timer = window.setTimeout(() => { timer = null; void journalNow(); }, DRAFT_DELAY);
}

export async function clearDraft(root: string, rel: string) {
  if (held.has(key(root, rel))) return; // the old draft is still on offer
  await invoke("recovery_clear", { root, rel }).catch(() => {});
}

/** "Close without saving": the user chose to lose these changes, so no draft stays behind. */
export async function discardDrafts() {
  for (const s of unsavedSources()) {
    held.delete(key(s.root, s.rel));
    await invoke("recovery_clear", { root: s.root, rel: s.rel }).catch(() => {});
  }
}

let bar: HTMLElement | null = null;
let barKey: string | null = null;

function closeBar() {
  if (barKey) held.delete(barKey);
  bar?.remove();
  bar = null;
  barKey = null;
}

/** After `rel` opened fresh from disk: offers its kept draft back, if there is one that differs.
 *  `apply` puts the text into the editor and answers false when that file is no longer open. */
export async function offerDraft(root: string, rel: string, disk: string, revision: string, apply: (content: string) => boolean) {
  let draft: Draft | null = null;
  try { draft = await invoke<Draft | null>("recovery_load", { root, rel }); } catch { return; }
  const kind = draftOffer(draft, disk, revision);
  if (kind === "none" || !draft) return;
  if (kind === "same") { await clearDraft(root, rel); return; }
  closeBar();
  const kept = draft;
  barKey = key(root, rel);
  held.add(barKey);
  bar = document.createElement("div");
  bar.id = "recovery-bar";
  bar.setAttribute("role", "alert");
  const text = document.createElement("span");
  text.textContent = draftMessage(rel, kept.savedAt, kind);
  const restore = document.createElement("button");
  restore.type = "button";
  restore.className = "btn-primary";
  restore.dataset.recovery = "restore";
  restore.textContent = "Obnovit změny";
  restore.title = "Vrátí text do editoru jako neuloženou změnu. Na disk se zapíše až po Uložit; Ctrl+Z ho vrátí.";
  const drop = document.createElement("button");
  drop.type = "button";
  drop.dataset.recovery = "discard";
  drop.textContent = "Zahodit";
  drop.title = "Nechá soubor tak, jak je na disku, a neuložené změny smaže.";
  restore.onclick = () => {
    closeBar();
    if (!apply(kept.content)) return;
    void journalNow();
  };
  drop.onclick = async () => {
    closeBar();
    await clearDraft(root, rel);
  };
  bar.append(text, restore, drop);
  document.body.appendChild(bar);
}

/** Leaving the project or the file without a decision keeps the draft for next time. */
export const dismissDraftOffer = () => closeBar();

// Every change in either editor reaches the progress tracker: keep a draft after each pause.
documentProgress.listeners.push(() => { if (documentProgress.unsaved.size) journalSoon(); });
