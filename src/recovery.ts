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

/** How an offered draft gets back to the user: `apply` puts the text into the editor and answers false when
 *  that file is not open in it; `open` opens the file there. `rel` is the file's present name. */
export interface DraftTarget { apply(content: string, rel: string): boolean; open(rel: string): Promise<void>; }
interface Offer { draft: Draft; kind: "offer" | "changed"; target: DraftTarget; row: HTMLElement; }
/** Old drafts on offer: typing must not overwrite one before the user decides, whichever file is showing. */
const offers = new Map<string, Offer>();
let timer: number | null = null;

/** The unsaved text of every editor right now. */
export const unsavedSources = () => sources.map((source) => source()).filter((s): s is DraftSource => !!s);

export async function journalNow() {
  if (timer) { clearTimeout(timer); timer = null; }
  for (const s of unsavedSources()) {
    if (offers.has(key(s.root, s.rel))) continue;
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
  if (offers.has(key(root, rel))) return; // the old draft is still on offer
  await invoke("recovery_clear", { root, rel }).catch(() => {});
}

/** "Close without saving": the user chose to lose these changes, so no draft stays behind. */
export async function discardDrafts() {
  for (const s of unsavedSources()) {
    // Held back: the draft is the text on offer, not what was typed now, and the user has not decided about it.
    if (offers.has(key(s.root, s.rel))) continue;
    await invoke("recovery_clear", { root: s.root, rel: s.rel }).catch(() => {});
  }
}

/** The offers stand one under another; the strip goes away with the last one. */
function showRow(row: HTMLElement) {
  let bar = document.getElementById("recovery-bar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "recovery-bar";
    document.body.appendChild(bar);
  }
  bar.appendChild(row);
}

function release(offer: Offer) {
  for (const [at, open] of offers) if (open === offer) offers.delete(at);
  offer.row.remove();
  if (!offers.size) document.getElementById("recovery-bar")?.remove();
}

function describe(offer: Offer) {
  offer.row.querySelector("span")!.textContent = draftMessage(offer.draft.rel, offer.draft.savedAt, offer.kind);
}

/** Puts the kept text back, opening its file first when another one is showing. The offer ends only when that worked. */
async function restoreOffer(offer: Offer) {
  const { draft } = offer;
  let done = offer.target.apply(draft.content, draft.rel);
  if (!done) {
    try { await offer.target.open(draft.rel); } catch { /* the reason is in the status bar, the offer stays */ }
    // Opening the file may have moved the offer to the other editor.
    done = [...offers.values()].includes(offer) && offer.target.apply(draft.content, draft.rel);
  }
  if (!done) {
    const name = draft.rel.slice(draft.rel.lastIndexOf("/") + 1);
    offer.row.querySelector("span")!.textContent = `Soubor ${name} se nepodařilo otevřít. Neuložené změny se neztratily, zkuste to znovu.`;
    return;
  }
  release(offer);
  void journalNow();
}

/** After `rel` opened from disk: offers its kept draft back, if there is one that differs.
 *  A file whose draft is still on offer keeps that offer, for the editor it is open in now. */
export async function offerDraft(root: string, rel: string, disk: string, revision: string, target: DraftTarget) {
  const at = key(root, rel);
  let draft = offers.get(at)?.draft ?? null;
  if (!draft) {
    try { draft = await invoke<Draft | null>("recovery_load", { root, rel }); } catch { return; }
  }
  const kind = draftOffer(draft, disk, revision), before = offers.get(at);
  if (before && (kind === "offer" || kind === "changed")) {
    before.target = target;
    before.kind = kind;
    describe(before);
    return;
  }
  if (before) release(before);
  if (kind === "none" || !draft) return;
  if (kind === "same") { await clearDraft(root, rel); return; }
  const row = document.createElement("div");
  row.className = "recovery-row";
  row.setAttribute("role", "alert");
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
  row.append(document.createElement("span"), restore, drop);
  const offer: Offer = { draft, kind, target, row };
  restore.onclick = async () => {
    restore.disabled = true; // opening the file takes a moment
    try { await restoreOffer(offer); } finally { restore.disabled = false; }
  };
  drop.onclick = async () => {
    release(offer);
    await clearDraft(offer.draft.root, offer.draft.rel);
    void journalNow(); // what was typed while the offer stood is kept from now on
  };
  offers.set(at, offer);
  describe(offer);
  showRow(row);
}

/** Files were renamed or moved: their drafts, offered or not, go with them. */
export async function moveDrafts(root: string, moved: (rel: string) => string) {
  for (const [at, offer] of [...offers]) {
    const rel = moved(offer.draft.rel);
    if (offer.draft.root !== root || rel === offer.draft.rel) continue;
    offers.delete(at);
    offer.draft = { ...offer.draft, rel };
    offers.set(key(root, rel), offer);
    describe(offer);
  }
  try {
    for (const { root: project, rel } of await invoke<{ root: string; rel: string }[]>("recovery_list")) {
      const to = moved(rel);
      if (project !== root || to === rel) continue;
      const draft = await invoke<Draft | null>("recovery_load", { root, rel });
      if (!draft) continue;
      await invoke("recovery_save", { root, rel: to, content: draft.content, revision: draft.revision });
      await invoke("recovery_clear", { root, rel });
    }
  } catch { /* the draft stays under the old name */ }
}

/** Leaving the project without a decision keeps the drafts for next time. */
export function dismissDraftOffer() {
  offers.clear();
  document.getElementById("recovery-bar")?.remove();
}

// Every change in either editor reaches the progress tracker: keep a draft after each pause.
documentProgress.listeners.push(() => { if (documentProgress.unsaved.size) journalSoon(); });
