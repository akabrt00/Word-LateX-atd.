import { Transaction as CMTransaction } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { applyTransaction, type SourceEdit } from "./document-core";
import { view } from "./editor";
import { labDocument } from "./project";
import { mainFile, wordStep } from "./core";
import type { WorkFile } from "./word-files";

export type HybridContext = NonNullable<ReturnType<typeof labDocument>>;
export type Anchor = Pick<SourceEdit,"from"|"to"|"expected">;
export type ObjectKind = "text"|"heading"|"image"|"table"|"equation"|"citation"|"reference"|"list"|"opaque"|"object";
export type ProjectedObject = { kind:ObjectKind; anchor:Anchor; text:string; image:number|null; edit:Anchor|null; level:number };
export type Graphic = { id:number; command:Anchor; trim:Anchor|null; margins:[number,number,number,number]; reason:string|null };
export type Projection = { bufferRevision:string; blocks:ProjectedObject[]; images:Graphic[]; png:number[];
  widthBp:number; heightBp:number; parseMs:number; thesis:boolean; paper?:boolean; setup?:string[];
  /** WORD-FILES-001: the main file when another file of the paper is open, and the other files it reads. */
  main?:WorkFile|null; files?:WorkFile[] };

export function request({root,rel,source,diskRevision}:HybridContext) {
  return {root,rel,source,diskRevision,main:mainFile};
}
export function isCurrent(captured:HybridContext) {
  const now=labDocument();
  return now?.root===captured.root && now.rel===captured.rel && now.session===captured.session &&
    now.doc===captured.doc && now.diskRevision===captured.diskRevision;
}
/** Our own save of the very same text: only the disk revision moved, so the model still fits the source. */
export function savedOnly(captured:HybridContext) {
  const now=labDocument();
  return !!now && now.root===captured.root && now.rel===captured.rel && now.session===captured.session &&
    now.doc===captured.doc && now.diskRevision!==captured.diskRevision;
}
/** Several edits as one source change and one undo step (a reference and the label it points to). */
export function applyHybridEdits(captured:HybridContext, edits:SourceEdit[]) {
  if(!isCurrent(captured)) throw Error("Konflikt: změnil se zdroj nebo aktivní dokument.");
  const real=edits.filter(e=>e.expected!==e.insert);
  if(!real.length||applyTransaction(captured.source,{base:captured.source,edits:real})===captured.source) return false;
  view.dispatch({changes:real.map(e=>({from:e.from,to:e.to,insert:e.insert})),annotations:isolateHistory.of("full")});
  return true;
}
/** `groupTyping`: "compose" = the next letter of the composition (an IME, a dead key) just written, always one step back with it. */
export function applyHybridEdit(captured:HybridContext, edit:SourceEdit, groupTyping:boolean|"compose"=false) {
  if(!isCurrent(captured)) throw Error("Konflikt: změnil se zdroj nebo aktivní dokument.");
  const next=applyTransaction(captured.source,{base:captured.source,edits:[edit]});
  if(next===captured.source) return false;
  view.dispatch({changes:{from:edit.from,to:edit.to,insert:edit.insert},annotations:groupTyping==="compose"?[CMTransaction.userEvent.of("input.type.compose"),wordStep.of(true)]:
    groupTyping?CMTransaction.userEvent.of("input.type.word"):isolateHistory.of("full")});
  return true;
}


