// WORD-REV-001: how a \deleted, \replaced or \comment looks on the Word page. It is kept whole and never edited here.
import { reviewAtom, shownNote } from "./word-review";
import { plainText } from "./word-syntax";

const span = (tag: string, className: string, text: string) => {
  const el = document.createElement(tag);
  el.className = className; el.textContent = text;
  return el;
};
/** The element for a review atom, or null when `source` is not one. */
export function reviewView(source: string): HTMLElement | null {
  const atom = reviewAtom(source);
  if (!atom) return null;
  const who = atom.id ? ` (${atom.id})` : "";
  const dom = document.createElement("span");
  dom.contentEditable = "false";
  dom.dataset.source = source;
  dom.className = "lab-rev lab-rev-" + atom.kind;
  if (atom.kind === "comment") {
    const note = shownNote(atom.note);
    dom.append(span("span", "lab-rev-bubble", "💬" + (atom.id ? " " + atom.id : "")));
    dom.title = `Komentář${who}: ${note}`;
    // With a role the label is read, and not only the initials in the bubble.
    dom.setAttribute("role", "img");
    dom.setAttribute("aria-label", `Komentář${who}: ${note}`);
  } else if (atom.kind === "deleted") {
    const text = plainText(atom.body) || "…";
    dom.append(span("del", "", text));
    dom.title = `Smazáno${who}: ${text}`;
  } else {
    const now = plainText(atom.body) || "…", old = plainText(atom.old ?? "") || "…";
    dom.append(span("ins", "", now), span("del", "", old));
    dom.title = `Nahrazeno${who}: „${old}“ → „${now}“`;
  }
  return dom;
}
