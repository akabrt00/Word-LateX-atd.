// AUDIT-001: text typed into a cell or a caption of the Word page is written into the source when the caret leaves the
// object. Until then the source, the unsaved mark and the drafts do not know of it, so whoever saves or closes asks here first.
// A leaf module: the files that save and close import it.

const commits = new WeakMap<Element, (pause: boolean) => void>();
/** `commit` writes what was typed inside `field` so far; the caret and the page stay as they are. `pause`: only because the
 *  typing paused, so letters just being composed are left alone. */
export const holdsTyped = (field: Element, commit: (pause: boolean) => void) => { commits.set(field, commit); };

let timer: ReturnType<typeof setTimeout> | undefined;
export const PENDING_DELAY = 1200;
/** Writes the text of the cell or caption with the caret, if it is not in the source yet. */
export function commitPendingFields(pause = false) {
  clearTimeout(timer);
  for (let at = document.activeElement; at; at = at.parentElement) {
    const commit = commits.get(at);
    if (!commit) continue;
    // Whatever is wrong with this one text, the rest of the document must still be saved.
    try { commit(pause); } catch (e) { console.error(e); }
    return;
  }
}
/** After a pause in typing, so that a draft kept for a crash has the text too. */
export function pendingSoon() {
  clearTimeout(timer);
  timer = setTimeout(() => commitPendingFields(true), PENDING_DELAY);
}
