// Letters written in several steps (an IME, a dead key on some systems) right behind a footnote mark, a comment or another
// inline atom. Edge finds the unfinished letters again only behind something a caret can stand at; a mark drawn by CSS is
// nothing to it, so every step was written anew and „ř“ was saved as „ˇř“. While such letters are being written, an empty
// picture stands between the atom and them. It is a decoration: never in the text or the source, and gone when they are done.
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import type { Node } from "prosemirror-model";
import { BLANK_LINE, isDisplayed } from "./word-syntax.ts";

const key = new PluginKey<DecorationSet>("compose-anchor");
/** The caret or the start of the selection is right behind an inline atom. */
export function behindAtom({ selection }: EditorState): boolean {
  const before = selection.$from.nodeBefore;
  return selection instanceof TextSelection && !!before && before.isInline && !before.isText;
}
const picture = (cls = "lab-compose-anchor") => { const img = document.createElement("img"); img.alt = ""; img.className = cls; return img; };
export function composePlugin(): Plugin {
  const clear = (view: EditorView) => { if (!view.isDestroyed && !view.composing && key.getState(view.state)?.find().length) view.dispatch(view.state.tr.setMeta(key, false)); };
  const later = (view: EditorView) => { setTimeout(clear, 40, view); return false; };
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, old) {
        const on = tr.getMeta(key) as boolean | undefined;
        if (on !== undefined) return on ? DecorationSet.create(tr.doc, [Decoration.widget(tr.selection.from, () => picture(), { side: -1, ignoreSelection: true, key: "compose-anchor" })]) : DecorationSet.empty;
        return tr.docChanged && old !== DecorationSet.empty ? old.map(tr.mapping, tr.doc) : old;
      },
    },
    props: {
      decorations: state => key.getState(state),
      handleDOMEvents: {
        compositionstart(view) {
          // Over a selection the caret already waits in front of it (word-edit.ts).
          if (!view.editable || view.composing || !view.state.selection.empty || !behindAtom(view.state)) return false;
          view.dispatch(view.state.tr.setMeta(key, true));
          return false;
        },
        // The editor reads the last letters 20 ms after the end; the picture leaves when they are in the text.
        compositionend: later,
        blur: later,
      },
    },
  });
}

const sourceOf = (node: Node | null) => node?.type.name === "raw" ? node.attrs.source as string : "";
/** What stands in the margin and takes no place among the lines: a page break, and a figure or a table LaTeX places itself. */
const ASIDE = /^\\(?:newpage|clearpage|cleardoublepage)(?![A-Za-z@])|^\\begin\{(?:figure|table)\*?\}/u;
/** WORD-WYSIWYG-001: whether the caret (or the start of a selection: letters composed over it are written there) stands beside a formula or a
 *  figure on lines of its own, or a piece in the margin there is chosen, where the browser has nothing to hold it: it would write into the first
 *  text of the page. "behind" the formula or "before" it there is no line at all: at the edge of an item, at a blank line, at a line break or
 *  between two formulas. "in": the line is there, but what stands beside the caret is in the margin. Null beside a text or another piece in the
 *  line, where the page keeps the empty picture of ProseMirror (page-look.css). */
export function lineless({ selection }: EditorState, own: (n: Node) => boolean = n => isDisplayed(sourceOf(n))): "behind" | "before" | "in" | null {
  const { $from } = selection, formula = (n: Node | null) => !!n && !n.isText && own(n), aside = (n: Node | null) => !!n && !formula(n) && ASIDE.test(sourceOf(n));
  if (!(selection instanceof TextSelection || selection instanceof NodeSelection && aside(selection.node))) return null;
  const by = formula($from.nodeBefore) ? 1 : formula($from.nodeAfter) ? -1 : 0, at = (i: number) => $from.parent.maybeChild(by > 0 ? $from.index() + i : $from.index() - 1 - i);
  if (!by || $from.textOffset) return null;
  let i = 0;
  while (aside(at(i))) i++;
  // A piece in the margin has a line under it, unless a formula follows.
  const next = at(i), none = i ? formula(next) : !next || formula(next) || sourceOf(next) === BLANK_LINE || by < 0 && next.type.name === "hard_break";
  return none ? by > 0 ? "behind" : "before" : i ? "in" : null;
}
/** While the caret is at such a place, an empty picture is what it stands at. Where there is no line, it makes one; the page takes its height
 *  away again (page-look.css). */
export const linePlugin = (own?: (n: Node) => boolean) => new Plugin({ props: { decorations(state) {
  const at = lineless(state, own);
  return at && DecorationSet.create(state.doc, [Decoration.widget(state.selection.from, () => at === "in" ? picture() : picture("lab-line-caret lab-caret-" + at), { side: -1, ignoreSelection: true, key: "line-caret-" + at })]);
} } });
/** Up from behind a formula and Down from in front of it, where there is no text on the caret's side: the browser finds no line over a formula from
 *  there, and with Shift it would choose everything up to the beginning of the text. The caret goes to the line on its other side, or, where there
 *  is none, to the place beside it; `more`: the selection goes with it. */
export const overFormula = (up: boolean, own: (n: Node) => boolean, more = false) => (state: EditorState, dispatch?: (tr: Transaction) => void, view?: EditorView): boolean => {
  const { $head: $from, head: from, anchor, empty } = state.selection, node = up ? $from.nodeBefore : $from.nodeAfter, side = up ? $from.nodeAfter : $from.nodeBefore;
  if (!view || !(empty || more && state.selection instanceof TextSelection) || !node || node.isText || side?.isText) return false;
  // An item that begins with a piece in the margin and a formula has no line over them either.
  if (!own(node) && !(up && $from.index() === 1 && side && own(side) && ASIDE.test(sourceOf(node)))) return false;
  const to = up ? from - node.nodeSize : from + node.nodeSize, line = view.coordsAtPos(to, up ? -1 : 1), hit = view.posAtCoords({ left: view.coordsAtPos(from).left, top: (line.top + line.bottom) / 2 })?.pos;
  const next = state.doc.resolve(hit !== undefined && state.doc.resolve(hit).parent === $from.parent && (up ? hit < to : hit > to) ? hit : to);
  dispatch?.(state.tr.setSelection(more ? TextSelection.between(state.doc.resolve(anchor), next, up ? -1 : 1) : TextSelection.near(next, up ? -1 : 1)).scrollIntoView());
  return true;
};
