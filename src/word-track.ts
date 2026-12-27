// WORD-REV-002: tracked changes while writing in Word mode. With tracking on, what is typed or pasted gets the
// `added` mark (\added[id=XX]{…}) and what is deleted becomes a \deleted[id=XX]{…} atom, in the same transaction
// as the edit, so the paragraph patch and Ctrl+Z take the whole change. The rules are those of LaTeX mode
// (track.ts): inside one's own insertion an edit is just an edit, a deletion next to one's own deletion joins it,
// one cursor only. What would cut through a comment or another change is refused with a reason, never done silently.
import { Fragment, type Mark, type Node, type Slice } from "prosemirror-model";
import { TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import { ReplaceStep } from "prosemirror-transform";
import { encodeInline, isDisplayed, isReviewMark, wordSchema } from "./word-syntax.ts";
import { optionsInfo, reviewAtom } from "./word-review.ts";

export const trackOptions = (id: string) => `[id=${id}]`;
const isOwnAdded = (m: Mark, id: string) => m.type === wordSchema.marks.added && optionsInfo(m.attrs.options).id === id;
const ownAdded = (n: Node, id: string) => n.marks.some(m => isOwnAdded(m, id));
/** The `\deleted` atom written by `id`, with its text. */
function ownDeleted(n: Node | null | undefined, id: string): string | null {
  if (n?.type !== wordSchema.nodes.raw) return null;
  const atom = reviewAtom(n.attrs.source);
  return atom?.kind === "deleted" && atom.id === id ? atom.body : null;
}
const sameMarks = (a: readonly Mark[], b: readonly Mark[]) => a.length === b.length && a.every(m => m.isInSet(b));

/** The inline content a slice puts into one paragraph, or null when it brings blocks (several paragraphs, a list). */
function inlineOf(slice: Slice): Fragment | null {
  if (slice.openStart !== slice.openEnd) return null;
  let content = slice.content;
  for (let depth = slice.openStart; depth > 0; depth--) {
    if (content.childCount !== 1) return null;
    content = content.firstChild!.content;
  }
  let inline = true;
  content.forEach(n => { if (!n.isInline) inline = false; });
  return inline ? content : null;
}
const OBJECTS = new Set(["footnote", "math", "ref", "cite"]);
/** The same objects written in a way the page does not know: the marks of `changes` cannot hold them, the PDF would fail. */
const FRAGILE = /\\(?:footnote|footnotemark|footnotetext|[A-Za-z]*cite[A-Za-z]*|[A-Za-z]*ref|verb|lstinline|label|index|begin)(?![A-Za-z@])/u;
const isObject = (n: Node) => OBJECTS.has(n.type.name) || (n.type === wordSchema.nodes.raw && (FRAGILE.test(n.attrs.source) || isDisplayed(n.attrs.source) || /\n[ \t]*\n/u.test(n.attrs.source)));

/** The tracked form of an edit of the author `id`, or null when it stays as it is. Throws (with the reason shown to
 *  the author) when tracking cannot keep it honest. Only typing, deleting and pasting inside one paragraph are
 *  tracked; formats, styles, Enter and objects of the Insert tab come with their own meta and never get here. */
export function trackTr(state: EditorState, tr: Transaction, id: string): Transaction | null {
  if (!tr.docChanged) return null;
  if (tr.steps.length !== 1 || !(tr.steps[0] instanceof ReplaceStep)) {
    throw Error("Při sledování změn upravujte text v jednom odstavci, nebo sledování vypněte (karta Revize).");
  }
  const step = tr.steps[0] as unknown as { from: number; to: number; slice: Slice };
  const { from, to } = step, doc = state.doc;
  const $from = doc.resolve(from), $to = doc.resolve(to);
  const inserted = inlineOf(step.slice);
  if (!$from.sameParent($to) || !$from.parent.isTextblock || !inserted) {
    throw Error("Při sledování změn se mění jen text v jednom odstavci. Odstavce spojte nebo rozdělte po vypnutí sledování.");
  }
  if ($from.parent.type === wordSchema.nodes.heading) {
    throw Error("Nadpisy se při sledování změn neupravují. Vypněte sledování, nebo upravte nadpis v LaTeX režimu.");
  }
  const removed: Node[] = [];
  doc.slice(from, to).content.forEach(n => { removed.push(n); });
  const added: Node[] = [];
  inserted.forEach(n => { added.push(n); });

  // A Backspace or Delete on a deletion (of anyone): the caret steps over it, the text stays deleted.
  const sel = state.selection, back = sel.empty && sel.head === to, forward = sel.empty && sel.head === from;
  if (!added.length && removed.length === 1 && reviewAtom(removed[0].type === wordSchema.nodes.raw ? removed[0].attrs.source : "")?.kind === "deleted" && (back || forward)) {
    return state.tr.setSelection(TextSelection.create(doc, back ? from : to));
  }
  for (const n of removed) {
    if (n.type === wordSchema.nodes.raw && reviewAtom(n.attrs.source)) throw Error("Při sledování změn nejde mazat přes komentář nebo jinou změnu. Přijměte nebo vyřešte ji v kartě Revize.");
    if (n.marks.some(m => m.type === wordSchema.marks.highlight)) throw Error("Text s komentářem se při sledování změn nemaže. Komentář nejdřív vyřešte.");
    if (isObject(n) && !ownAdded(n, id)) throw Error("Citaci, odkaz, poznámku nebo vzorec při sledování změn nemažte. Vypněte sledování, nebo je smažte v LaTeX režimu.");
  }
  for (const n of removed) if (n.type === wordSchema.nodes.hard_break && !ownAdded(n, id)) throw Error("Zalomení řádku se při sledování změn nemaže. Vypněte sledování, nebo ho smažte v LaTeX režimu.");
  for (const n of added) {
    if (n.type === wordSchema.nodes.hard_break) throw Error("Vkládaný text má víc řádků. Při sledování změn vložte text bez zalomení.");
    if (n.type === wordSchema.nodes.raw && reviewAtom(n.attrs.source)) throw Error("Vkládaný text obsahuje komentář nebo sledovanou změnu. Vložte ho po vypnutí sledování změn.");
    if (n.marks.some(m => m.type === wordSchema.marks.highlight)) throw Error("Do textu s komentářem se při sledování změn nepíše. Pište vedle, nebo komentář vyřešte.");
    if (isObject(n) && !ownAdded(n, id)) throw Error("Vkládaný text obsahuje citaci, odkaz, poznámku nebo vzorec. Vložte ho po vypnutí sledování změn.");
  }
  // Inside one's own insertion an edit is just an edit (also deleting it again).
  const gone = removed.filter(n => !ownAdded(n, id));
  const fresh = added.filter(n => n.type !== wordSchema.nodes.hard_break && !ownAdded(n, id));
  if (!gone.length && !fresh.length) return null;

  const mark = wordSchema.marks.added.create({ options: trackOptions(id) });
  const put = added.map(n => n.type === wordSchema.nodes.hard_break ? n : n.mark(mark.addToSet(n.marks)));
  let start = from, end = to, atom: Node | null = null;
  if (gone.length) {
    // The atom keeps the formats all the deleted text shares; the rest is written inside it.
    const shared = gone[0].marks.filter(m => !isReviewMark(m) || !isOwnAdded(m, id)).filter(m => gone.every(n => m.isInSet(n.marks)));
    const inner = gone.map(n => n.type === wordSchema.nodes.hard_break ? n : n.mark(n.marks.filter(m => !m.isInSet(shared))));
    let body = encodeInline(wordSchema.node("doc", null, [wordSchema.node("paragraph", null, inner)]));
    // Next to one's own deletion with the same formats: it joins that one, as in LaTeX mode.
    const after = $to.nodeAfter, before = $from.nodeBefore;
    const afterBody = !added.length && !forward ? ownDeleted(after, id) : null;
    const beforeBody = !added.length && forward ? ownDeleted(before, id) : null;
    if (afterBody !== null && sameMarks(after!.marks, shared)) { body = glue(body, afterBody); end = to + after!.nodeSize; }
    else if (beforeBody !== null && sameMarks(before!.marks, shared)) { body = glue(beforeBody, body); start = from - before!.nodeSize; }
    atom = wordSchema.nodes.raw.create({ source: `\\deleted${trackOptions(id)}{${body}}` }, null, shared);
  }
  const out = state.tr.replaceWith(start, end, Fragment.from(atom ? [atom, ...put] : put));
  const size = (atom?.nodeSize ?? 0) + put.reduce((s, n) => s + n.nodeSize, 0);
  // Backspace leaves the caret before the deletion, Delete after it; new text keeps the caret after itself.
  const caret = put.length || forward || !sel.empty ? start + size : start;
  out.setSelection(TextSelection.create(out.doc, caret));
  for (const key of ["uiEvent"]) if (tr.getMeta(key) !== undefined) out.setMeta(key, tr.getMeta(key));
  if (tr.scrolledIntoView) out.scrollIntoView();
  return out.setMeta("labTracked", true);
}

/** Two LaTeX texts one after the other: a control word at the end of the first never swallows the letters after it. */
export function glue(a: string, b: string): string {
  return /\\[A-Za-z@]+\*?$/u.test(a) && /^[A-Za-z@*[]/u.test(b) ? a + "{}" + b : a + b;
}
/** The marks new text gets at the caret while tracking (used when an IME or a dead key starts a composition):
 *  null when it needs none (inside one's own insertion), "refuse" inside a comment, where tracking cannot write. */
export function trackedMarks(state: EditorState, id: string): readonly Mark[] | null | "refuse" {
  const marks = state.storedMarks ?? state.selection.$from.marks();
  if (marks.some(m => m.type === wordSchema.marks.highlight)) return "refuse";
  if (marks.some(m => isOwnAdded(m, id))) return null;
  return wordSchema.marks.added.create({ options: trackOptions(id) }).addToSet(marks);
}
