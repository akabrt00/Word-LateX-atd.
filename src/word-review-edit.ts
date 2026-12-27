// WORD-REV-001: what the Revize tab does to one paragraph in Word mode, as ProseMirror transactions. The editor
// writes the result back through the usual paragraph patch, so only that place of the source changes and Ctrl+Z
// takes it back.
import { Fragment, type Mark, type Node } from "prosemirror-model";
import { NodeSelection, type EditorState, type Transaction } from "prosemirror-state";
import { BLANK_LINE, decodeInline, isDisplayed, isReviewMark, wordSchema } from "./word-syntax.ts";
import { commentSource, highlightOptions, reviewAtom, type ReviewAtom } from "./word-review.ts";

export type ReviewFound =
  | { kind: "added" | "highlight"; mark: Mark; from: number; to: number }
  | { kind: ReviewAtom["kind"]; node: Node; pos: number; atom: ReviewAtom };

const atomAt = (node: Node | null | undefined, pos: number): ReviewFound | null => {
  if (node?.type !== wordSchema.nodes.raw) return null;
  const atom = reviewAtom(node.attrs.source);
  return atom ? { kind: atom.kind, node, pos, atom } : null;
};

/** The comment or change at the caret: a selected or neighbouring atom, or the marked text around the caret. */
export function reviewAt(state: EditorState): ReviewFound | null {
  const sel = state.selection;
  if (sel instanceof NodeSelection) return atomAt(sel.node, sel.from);
  const $head = sel.$head;
  const after = atomAt($head.nodeAfter, $head.pos), before = atomAt($head.nodeBefore, $head.pos - ($head.nodeBefore?.nodeSize ?? 0));
  const marks = [...($head.nodeAfter?.marks ?? []), ...($head.nodeBefore?.marks ?? [])].filter(isReviewMark);
  if (!marks.length) return after ?? before;
  const mark = marks[0], parent = $head.parent, start = $head.start();
  // The run of the paragraph's children carrying exactly this mark around the caret.
  let offset = 0, from = -1;
  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i), a = start + offset, b = a + child.nodeSize;
    offset += child.nodeSize;
    if (!mark.isInSet(child.marks)) { from = -1; continue; }
    if (from < 0) from = a;
    const last = i + 1 === parent.childCount || !mark.isInSet(parent.child(i + 1).marks);
    if (last && from <= $head.pos && $head.pos <= b) return { kind: mark.type.name as "added" | "highlight", mark, from, to: b };
  }
  return after ?? before;
}

/** LaTeX of a change's text as editor content with the formats of the place; null when it is more than plain text. */
function content(source: string, marks: readonly Mark[]): Fragment | null {
  if (!source) return Fragment.empty;
  const doc = decodeInline(source);
  if (!doc) return null;
  const nodes: Node[] = [];
  let ok = true;
  doc.firstChild!.forEach(node => {
    if (marks.length && node.type.spec.marks === "") ok = false;
    nodes.push(node.mark(marks.reduce((set, m) => m.addToSet(set), node.marks)));
  });
  return ok ? Fragment.from(nodes) : null;
}

/** Accept (true) or reject (false) the change at the caret; a comment is resolved either way. */
export function resolveReview(state: EditorState, found: ReviewFound, accept: boolean): Transaction {
  const tr = state.tr.setMeta("labFormat", true);
  switch (found.kind) {
    case "added": return accept ? tr.removeMark(found.from, found.to, found.mark) : tr.delete(found.from, found.to);
    case "highlight": return tr.removeMark(found.from, found.to, found.mark);
    case "comment": return tr.delete(found.pos, found.pos + found.node.nodeSize);
    case "deleted": case "replaced": {
      const keep = found.kind === "deleted" ? (accept ? "" : found.atom.body) : accept ? found.atom.body : found.atom.old ?? "";
      const fragment = content(keep, found.node.marks);
      if (!fragment) throw Error("Tato změna obsahuje LaTeX, který Word režim nezobrazí. Přijměte ji nebo odmítněte v LaTeX režimu.");
      return tr.replaceWith(found.pos, found.pos + found.node.nodeSize, fragment);
    }
  }
}

const FORMAT = (m: Mark) => !isReviewMark(m);
/** A new comment: on the selected text a highlight with the note, at a bare caret a \comment. A format that runs
 *  over an edge of the selection is taken in whole, so the comment stays the outermost command around its text. */
export function commentTr(state: EditorState, id: string, note: string): Transaction {
  const { $from, $to, empty } = state.selection;
  if ($from.parent.type === wordSchema.nodes.heading) throw Error("Komentář k nadpisu vložte k textu pod ním.");
  if (!$from.sameParent($to)) throw Error("Komentář jde přidat jen k textu v jednom odstavci.");
  const here = [...($from.nodeAfter?.marks ?? []), ...($from.nodeBefore?.marks ?? [])];
  if (here.some(m => m.type === wordSchema.marks.highlight)) throw Error("Tady už komentář je. Vyřešte ho, nebo vyberte jiný text.");
  const tr = state.tr.setMeta("labFormat", true);
  if (empty) {
    const marks = $from.marks().filter(FORMAT);
    return tr.replaceSelectionWith(wordSchema.nodes.raw.create({ source: commentSource(id, note) }, null, marks), false);
  }
  let from = $from.pos, to = $to.pos;
  const parent = $from.parent, start = $from.start();
  const children: { a: number; b: number; node: Node }[] = [];
  let offset = 0;
  parent.forEach(node => { children.push({ a: start + offset, b: start + offset + node.nodeSize, node }); offset += node.nodeSize; });
  /** The children around child `i` that carry `mark` without a gap: where they start and end. */
  const run = (i: number, mark: Mark) => {
    let a = i, b = i;
    while (a > 0 && mark.isInSet(children[a - 1].node.marks)) a--;
    while (b + 1 < children.length && mark.isInSet(children[b + 1].node.marks)) b++;
    return [children[a].a, children[b].b];
  };
  for (let changed = true; changed;) {
    changed = false;
    const first = children.findIndex(c => c.a <= from && from < c.b), last = children.findIndex(c => c.a < to && to <= c.b);
    for (const m of first < 0 ? [] : children[first].node.marks.filter(FORMAT)) {
      const [a, b] = run(first, m);
      if (a < from) { from = a; changed = true; }
      if (b > to) { to = b; changed = true; }
    }
    for (const m of last < 0 ? [] : children[last].node.marks.filter(FORMAT)) {
      const [a, b] = run(last, m);
      if (a < from) { from = a; changed = true; }
      if (b > to) { to = b; changed = true; }
    }
  }
  state.doc.nodesBetween(from, to, node => {
    if (node.isText || node.isTextblock) return;
    if (node.type === wordSchema.nodes.raw ? reviewAtom(node.attrs.source) || node.attrs.source === BLANK_LINE || isDisplayed(node.attrs.source) : node.isInline)
      throw Error("Komentář jde přidat jen k textu bez citací, odkazů, vzorců a jiných komentářů.");
  });
  if (state.doc.rangeHasMark(from, to, wordSchema.marks.added) || state.doc.rangeHasMark(from, to, wordSchema.marks.highlight))
    throw Error("Ve výběru je sledovaná změna nebo komentář. Vyberte jiný text.");
  return tr.addMark(from, to, wordSchema.marks.highlight.create({ options: highlightOptions(id, note) }));
}
