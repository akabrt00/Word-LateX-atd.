// Single edits of the Word editor as plain transactions, without the page, so that they can be tested.
import type { Node } from "prosemirror-model";
import { TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import { wordSchema } from "./word-syntax.ts";

/** Where a footnote, a citation or a reference belongs: at the caret, or right behind the selected words. A double click
 *  also selects the space after the word; the mark goes before it. */
export function afterSelection(state:EditorState):number {
  const {empty,to,$from,$to}=state.selection;
  const before=empty?null:$to.nodeBefore;
  if(!before?.isText)return to;
  const start=$from.sameParent($to)?$from.pos:$to.start(), text=before.text!.slice(start-to);
  const spaces=/ *$/u.exec(text)![0].length;
  return spaces<text.length?to-spaces:to;
}
/** A footnote stands behind the selected words, as in Word; a formula takes their place. */
export function insertAtomTr(state:EditorState,node:Node):Transaction {
  if(node.type!==wordSchema.nodes.footnote)return state.tr.replaceSelectionWith(node,false);
  const at=afterSelection(state), tr=state.tr.insert(at,node);
  return tr.setSelection(TextSelection.create(tr.doc,at+node.nodeSize));
}
