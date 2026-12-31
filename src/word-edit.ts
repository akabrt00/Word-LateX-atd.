import { EditorState, NodeSelection, Selection, TextSelection, type Transaction } from "prosemirror-state";
import { EditorView, type Decoration } from "prosemirror-view";
import { baseKeymap, splitBlockAs } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import { Fragment, Mark, Slice, type Node } from "prosemirror-model";
import { undo, redo } from "@codemirror/commands";
import "prosemirror-view/style/prosemirror.css";
import { drawMath } from "./word-math";
import { compile, saveFile } from "./build";
import { view as sourceView } from "./editor";
import { BLANK_LINE, encodeInline, fullyMarked, inPaper, isDisplayed, isReviewMark, MARK_COMMANDS, rawLabel, wordSchema } from "./word-syntax";
import { reviewView } from "./word-review-view";
import type { RefForm } from "./word-labels";
import { paintRef } from "./word-refs";
import { citeLabel, paintCite } from "./word-sources";
import type { Cite } from "./word-cite";
import { encodeGroup, headingProblem, isWordClipboard, plainSlice, splitPlainPaste } from "./word-structure";
import { headingSlice, keepEdgeSpaces, keepsHeadings, ownSlice, richPaste, richSlice, withoutLabels, type RichPaste } from "./word-paste";
import { afterSelection, insertAtomTr } from "./word-edit-ops";
import { dressAtom, isShown, lockedViews, pageLookPlugin, rawNumber, uiZoom } from "./page-look";
import { pageSheetsPlugin } from "./page-sheets";
import { composePlugin, linePlugin, overFormula } from "./word-compose";
import { indent, isList, listAt, joinBackward, joinForward, listTransaction, outdent, splitItem, toggleList, type ListEdit } from "./word-lists";

export type FormatKind = "bold"|"italic"|"smallcaps"|"mono"|"underline"|"sup"|"sub"|"clear";
export type ListKind = "bullet_list"|"ordered_list";
export { afterSelection, fullyMarked, listAt };
/** The ribbon lies over the top of the box the page scrolls in: a caret is in view only under it. Set when the ribbon changes, so typing measures nothing. */
let ribbon=0;
// ProseMirror compares them with rectangles of the window, where the size of the interface is in.
const scrollThreshold={left:0,right:0,get top(){return ribbon*uiZoom();},bottom:0}, scrollMargin={left:5,right:5,get top(){return ribbon?(ribbon+8)*uiZoom():5;},bottom:5};
export function setRibbonRoom(height:number){ribbon=height;}
/** ProseMirror adds what it measured in the window to scrollTop, which counts without the size of the interface. A place far away (the end of a long
 *  pasted text) would be missed, so it is brought to the edge here first. */
function reach(view:EditorView):false{
  const size=uiZoom(), panel=size===1?null:view.dom.closest<HTMLElement>("#lab-projection");
  if(panel){
    const at=view.coordsAtPos(view.state.selection.head), box=panel.getBoundingClientRect();
    if(at.top<box.top+scrollThreshold.top)panel.scrollTop-=(box.top+scrollMargin.top-at.top)/size;
    else if(at.bottom>box.bottom)panel.scrollTop+=(at.bottom+scrollMargin.bottom-box.bottom)/size;
  }
  return false;
}
export type WordBlock = {
  editor:EditorView; style:(level:number)=>void; structural:boolean; mark:(kind:FormatKind)=>void;
  list:(kind:ListKind)=>void; level:(delta:1|-1)=>void;
  /** Ribbon: Shift+Enter as a button, and Paste / Paste text only with data read from the system clipboard. */
  lineBreak:()=>void; paste:(plain:string,html:string|null)=>void;
  /** WORD-INSERT-001: an inline atom (footnote, maths) or text at the caret; the caret split for block objects. */
  insertAtom:(node:Node)=>boolean; /** True while changes are tracked, or for a footnote beside a table, with the reason said: insertAtom would refuse. */ refuses:(note?:boolean)=>boolean; insertText:(text:string)=>boolean; split:()=>{before:Node[];after:Node[]};
  /** WORD-REF-001: the block's source with an atom put at the caret (or over `range`), without changing the page;
   *  `heading` gives the nth heading of this block a label in the same step. */
  withAtom:(node:Node|Fragment,range?:{from:number;to:number},heading?:{nth:number;label:string})=>{source:string;pos:number};
  /** Letters composed over a selection that are not in the source yet are written now; `pause` = never into a composition. */
  settle:(pause?:boolean)=>void;
  /** WORD-REV-001: the block's source for a changed document, without changing the page. */
  sourceOf:(doc:Node)=>string;
};
/** Clicking a footnote or formula asks the page to edit it; apply(null) removes it. */
export type AtomEdit={kind:"footnote"|"math";value:string;apply:(value:string|null)=>void};
/** WORD-REF-001: a click on a cross-reference opens its menu. */
export type RefClick={id:string;form:RefForm;dom:HTMLElement;editor:EditorView;range:()=>{from:number;to:number}|null;remove:()=>void};
/** WORD-WYSIWYG-001: where lines end inside an atom and what it shows is drawn anew when the look of the page asks for it. */
const dressedView=(node:Node,dom:HTMLElement,decorations:readonly Decoration[],plain?:()=>string)=>{
  dressAtom(dom,decorations,plain);
  return {dom,ignoreMutation:()=>true,update:(next:Node,now:readonly Decoration[])=>{if(!next.sameMarkup(node))return false;dressAtom(dom,now,plain);return true;}};
};
function atomView(node:Node,view:EditorView,getPos:()=>number|undefined,decorations:readonly Decoration[]){
  if(node.type===wordSchema.nodes.ref)return refView(node,view,getPos);
  const math=node.type===wordSchema.nodes.math;
  const dom=document.createElement(math?"span":"sup");
  dom.className=math?"lab-math":"lab-fn";
  dom.contentEditable="false";
  if(math){
    dom.innerHTML=drawMath(node.attrs.tex);
    dom.title="Vzorec · kliknutím upravíte";
  }else{dom.title="Poznámka pod čarou: "+node.attrs.text+" · kliknutím upravíte";dom.dataset.text=node.attrs.text;}
  dom.addEventListener("mousedown",e=>e.preventDefault());
  dom.addEventListener("click",e=>{
    e.preventDefault();
    const detail:AtomEdit={kind:math?"math":"footnote",value:math?node.attrs.tex:node.attrs.text,apply:value=>{
      const pos=getPos();
      if(pos===undefined)return;
      const tr=value===null?view.state.tr.delete(pos,pos+1):
        view.state.tr.setNodeMarkup(pos,undefined,math?{tex:value}:{text:value});
      view.dispatch(tr.setMeta("labFormat",true).setMeta("labUntracked",true));
      view.focus();
    }};
    document.dispatchEvent(new CustomEvent("word-atom",{detail}));
  });
  return dressedView(node,dom,decorations);
}

function refView(node:Node,view:EditorView,getPos:()=>number|undefined){
  const dom=document.createElement("span");
  dom.className="lab-ref";dom.contentEditable="false";
  dom.dataset.ref=node.attrs.id;dom.dataset.form=node.attrs.form;
  paintRef(dom);
  dom.addEventListener("mousedown",e=>e.preventDefault());
  dom.addEventListener("click",e=>{
    e.preventDefault();
    const range=()=>{const pos=getPos();return pos===undefined?null:{from:pos,to:pos+1};};
    const detail:RefClick={id:node.attrs.id,form:node.attrs.form,dom,editor:view,range,remove:()=>{
      const at=range();
      if(!at)return;
      view.dispatch(view.state.tr.delete(at.from,at.to).setMeta("labFormat",true).setMeta("labUntracked",true));
      view.focus();
    }};
    document.dispatchEvent(new CustomEvent("word-ref",{detail}));
  });
  return {dom,ignoreMutation:()=>true};
}

/** WORD-CITE-001: a click on a citation opens its menu. */
export type CiteClick={cite:Cite;dom:HTMLElement;editor:EditorView;range:()=>{from:number;to:number}|null;remove:()=>void};
function citeView(node:Node,view:EditorView,getPos:()=>number|undefined,decorations:readonly Decoration[]){
  const dom=document.createElement("span"), text=document.createElement("span");
  dom.className="lab-cite-wrap";dom.contentEditable="false";
  text.className="lab-cite";
  text.dataset.keys=node.attrs.keys;text.dataset.command=node.attrs.command;text.dataset.note=node.attrs.note;
  if(node.attrs.tie)dom.append("\u00a0");
  dom.append(text);
  paintCite(text);
  dom.addEventListener("mousedown",e=>e.preventDefault());
  dom.addEventListener("click",e=>{
    e.preventDefault();
    const range=()=>{const pos=getPos();return pos===undefined?null:{from:pos,to:pos+1};};
    const detail:CiteClick={cite:node.attrs as Cite,dom:text,editor:view,range,remove:()=>{
      const at=range();
      if(!at)return;
      view.dispatch(view.state.tr.delete(at.from,at.to).setMeta("labFormat",true).setMeta("labUntracked",true));
      view.focus();
    }};
    document.dispatchEvent(new CustomEvent("word-cite",{detail}));
  });
  return dressedView(node,dom,decorations);
}

/** WORD-MAIN-001: unknown LaTeX inside a sentence. It is shown, never edited here. */
function rawView(node:Node,view:EditorView,getPos:()=>number|undefined,decorations:readonly Decoration[]){
  const review=reviewView(node.attrs.source);
  if(review)return dressedView(node,review,decorations);
  const dom=document.createElement("span");
  dom.className="lab-raw";dom.contentEditable="false";
  // "{}" is what an item starting with "<" or "[" is written behind: no text of the author.
  if(/^(?:\\[ ,;:!/@>-]|\{\})$/u.test(node.attrs.source))dom.classList.add("lab-raw-space");
  dom.dataset.source=node.attrs.source;
  if(node.attrs.source===BLANK_LINE){dom.classList.add("lab-raw-par");dom.title="Tady začíná další odstavec téže položky";return dressedView(node,dom,decorations,()=>"");}
  if(isDisplayed(node.attrs.source))dom.addEventListener("mousedown",e=>besideFormula(view,getPos,dom,e));
  // Where nothing behind it can be written in, the browser puts its caret at the start of the text once the button is up, and a letter would be written there.
  if(isLarge(node))dom.addEventListener("click",()=>{const {selection}=view.state;if(selection instanceof NodeSelection&&selection.from===getPos())view.focus();});
  dom.textContent=rawLabel(node.attrs.source);
  dom.title="LaTeX: "+node.attrs.source+" · upravíte v LaTeX režimu";
  const ref=/^\\(?:page|eq|auto)?ref\{([^{}]+)\}$/u.exec(node.attrs.source);
  if(ref){dom.dataset.rawRef=ref[1];}
  return dressedView(node,dom,decorations,()=>ref&&!node.attrs.source.startsWith("\\page")?rawNumber(ref[1])??rawLabel(node.attrs.source):rawLabel(node.attrs.source));
}

/** WORD-WYSIWYG-001: a formula on lines of its own takes the whole width of the text. A click beside what is printed puts the caret there, as
 *  beside a picture in Word; only a click on the formula itself selects it. */
function besideFormula(view:EditorView,getPos:()=>number|undefined,dom:HTMLElement,e:MouseEvent){
  const pos=getPos(), ink=[...dom.querySelectorAll(".katex-html .katex-base")].map(b=>b.getBoundingClientRect());
  if(e.button||pos===undefined||!ink.length||!view.editable)return;
  const left=Math.min(...ink.map(r=>r.left))-3, right=Math.max(...ink.map(r=>r.right))+3;
  if(e.clientX>=left&&e.clientX<=right)return;
  e.preventDefault();view.focus();
  const {doc,selection}=view.state, to=doc.resolve(e.clientX<left?pos:pos+1);
  view.dispatch(view.state.tr.setSelection(e.shiftKey?TextSelection.between(selection.$anchor,to):TextSelection.create(doc,to.pos)));
}
const isBlank=(node:Node|null|undefined)=>node?.type===wordSchema.nodes.raw&&node.attrs.source===BLANK_LINE;
/** A table without a float (word-paper.ts reads it as a piece of an item): it is a paragraph of its own, also when it is written on one line. */
const isTable=(node:Node|null|undefined)=>node?.type===wordSchema.nodes.raw&&/^\\begin\{(tabular[*x]?)\}[^]*\\end\{\1\}$/u.test(node.attrs.source);
const besideTable=(doc:Node,from:number,to:number)=>isTable(doc.resolve(from).nodeBefore)||isTable(doc.resolve(to).nodeAfter);
/** Such a formula, such a table, a picture, or the locked rest of an item: too much to lose by one letter. */
const isLarge=(node:Node|null|undefined):node is Node=>node?.type===wordSchema.nodes.raw&&(isDisplayed(node.attrs.source)||isPicture(node.attrs.source)||isTable(node)||node.attrs.source.includes("\n"));
/** What comes beside a table of an item is a paragraph above or under it, never a word in its line. What stood beside it before (a comment, a locked rest of
 *  the item) stays as the author wrote it. */
function partTables(tr:Transaction):Transaction{
  const found:{at:number;above:boolean;under:boolean}[]=[], stood=new Map<Node,(Node|null|undefined)[]>(), blank=()=>wordSchema.nodes.raw.create({source:BLANK_LINE});
  tr.before.descendants((node,_at,parent,index)=>{if(isTable(node))stood.set(node,[index?parent?.child(index-1):null,parent?.maybeChild(index+1)]);});
  tr.doc.descendants((node,at)=>{
    if(!isTable(node))return;
    const $at=tr.doc.resolve(at), before=$at.nodeBefore, after=$at.parent.maybeChild($at.index()+1);
    if($at.depth>1)found.push({at,above:!!before&&!isBlank(before)&&stood.get(node)?.[0]!==before,under:!!after&&!isBlank(after)&&!isTable(after)&&stood.get(node)?.[1]!==after});
  });
  for(const {at,above,under} of found.reverse()){
    if(under)tr.insert(at+1,blank());
    if(!above)continue;
    const {empty,head}=tr.selection;
    tr.insert(at,blank());
    if(empty&&head===at)tr.setSelection(TextSelection.create(tr.doc,at)); // the caret stays at the end of the text above it
  }
  return tr;
}
const isPicture=(source:string)=>/^\\includegraphics(?![A-Za-z@])/u.test(source);
const largeName=(source:string)=>isPicture(source)||source.startsWith("\\begin{figure")?"Obrázek":isDisplayed(source)&&!/^\\begin\{(?:table|center)/u.test(source)?"Vzorec":"";

/** WORD-MAIN-001: what was last cut or copied here, so that a moved sentence keeps its citations, notes and formulas,
 *  and also its comments, tracked changes, item labels and spaces at the edges.
 *  The system clipboard holds only their look; this is used only while it still holds the same text. */
let copied:{text:string;slice:Slice;paper:boolean}|null=null;
const flat=(text:string)=>text.replace(/\s+/gu," ").trim();
const atomText=(node:Node)=>node.isText?node.text!:node.type===wordSchema.nodes.raw?rawLabel(node.attrs.source):
  node.type===wordSchema.nodes.math?node.attrs.tex:node.type===wordSchema.nodes.ref?node.attrs.id:
  node.type===wordSchema.nodes.cite?(node.attrs.tie?" ":"")+citeLabel(node.attrs as Cite):
  node.type===wordSchema.nodes.footnote?"":" ";
const sliceText=(slice:Slice)=>slice.content.textBetween(0,slice.content.size,"\n\n",atomText);
function hasAtoms(slice:Slice){
  let found=false;
  slice.content.descendants(n=>{if(n.isAtom&&!n.isText&&n.type!==wordSchema.nodes.hard_break)found=true;});
  return found;
}
function rememberCopy(view:EditorView){
  const slice=view.state.selection.content(), text=flat(sliceText(slice));
  // The copy itself must never fail; without the exact slice the paste falls back to the clipboard HTML.
  try{copied=text||hasAtoms(slice)?{text,slice:ownSlice(slice),paper:inPaper()}:null;}catch{copied=null;}
  return false;
}
/** The other files of the paper (hybrid-modes.ts sets it): a label is unique in all of them. */
let otherSources=():string[]=>[];
export const setOtherSources=(next:()=>string[])=>{otherSources=next;};
const labelExists=(id:string)=>[sourceView.state.doc.toString(),...otherSources()].some(text=>text.includes(`\\label{${id}}`));

/** WORD-FILES-001: a text of another file of the paper. It can be read, selected and copied; a click opens its file. */
export function mountWordView(host:HTMLElement, doc:Node):EditorView {
  const editor:EditorView=new EditorView(host,{
    state:EditorState.create({doc,plugins:[pageLookPlugin(),pageSheetsPlugin()]}),
    editable:()=>false,
    handleDOMEvents:{copy:rememberCopy},
    clipboardTextSerializer:sliceText,
    handlePaste:()=>true,handleDrop:()=>true,
    nodeViews:{math:atomView,footnote:atomView,ref:atomView,cite:citeView,raw:rawView},
    dispatchTransaction(tr){if(!tr.docChanged)editor.updateState(editor.state.apply(tr));},
  });
  return editor;
}

lockedViews.mount=mountWordView;

const inItem=(state:EditorState)=>state.selection.$head.depth>1;

/** WORD-REV-002: tracked changes in every Word block while set (hybrid-modes.ts sets it when tracking is on). */
export type WordTracker={track:(state:EditorState,tr:Transaction)=>Transaction|null;marks:(state:EditorState)=>readonly Mark[]|null|"refuse"};
let tracker:WordTracker|null=null;
export const setWordTracker=(next:WordTracker|null)=>{tracker=next;};
export const wordTracking=()=>!!tracker;
/** What the changes package cannot mark is written, but never without saying so. */
export const UNTRACKED_NOTE="Změna je zapsaná, ale sledování změn ji neoznačí. Vedoucí ji ve sledovaných změnách neuvidí, upozorněte na ni třeba komentářem.";

/** Where two states of a text differ: `from`–`a` in the old one is `from`–`b` in the new one; null when they are the same. */
function changeOf(old:Node,next:Node):{from:number;a:number;b:number}|null{
  const from=old.content.findDiffStart(next.content), end=from===null?null:old.content.findDiffEnd(next.content);
  if(from===null||!end)return null;
  const more=Math.max(0,from-Math.min(end.a,end.b));
  return {from,a:end.a+more,b:end.b+more};
}
/** `ready`: can the source take a change just now? Not while the page waits to be drawn again: `keep` then takes the letters.
 *  `instead`: what of them the source has already in front of the caret (the ˇ of an ř). */
export type Source={ready:()=>boolean;keep:(text:string,instead:string)=>void};
export function mountWordBlock(host:HTMLElement, doc:Node, label:string, emptyBody:boolean,
  onChange:(source:string,typing:boolean|"compose")=>void, onFocus:()=>void, error:(s:string)=>void, structural=false, writes?:Source):WordBlock {
  // A single-line heading block is mounted with emptyBody=false; it accepts neither breaks nor lists.
  const headingBlock=!structural&&!emptyBody;
  function crossesBoundary(view:EditorView) {
    const selection=view.dom.ownerDocument.getSelection();
    return !!selection&&!selection.isCollapsed&&
      (!view.dom.contains(selection.anchorNode)||!view.dom.contains(selection.focusNode));
  }
  function blockBoundary(view:EditorView,event:Event) {
    if(!crossesBoundary(view))return false;
    event.preventDefault();
    error("Výběr zasahuje mimo editovatelný blok.");
    return true;
  }
  const format=(kind:FormatKind)=>{
    const state=editor.state;
    const {from,to,empty,$from}=state.selection;
    const current=state.storedMarks??$from.marks();
    if(kind==="clear"){
      // WORD-REV-001: a comment or a tracked change is not a format; it stays until it is resolved.
      if(empty){editor.dispatch(state.tr.setStoredMarks(current.filter(isReviewMark)));return;}
      const tr=state.tr;
      for(const name of Object.keys(MARK_COMMANDS))tr.removeMark(from,to,wordSchema.marks[name]);
      editor.dispatch(tr.setMeta("labFormat",true));return;
    }
    const type=wordSchema.marks[kind];
    // Bold applied inside italic keeps the italic command outside: \textit{… \textbf{…} …}.
    const attrs=kind==="bold"?{inner:fullyMarked(state,wordSchema.marks.italic)}:undefined;
    const on=!fullyMarked(state,type);
    if(empty){
      const marks:readonly Mark[]=on?type.create(attrs).addToSet(current):type.removeFromSet(current);
      editor.dispatch(state.tr.setStoredMarks(marks));
      return;
    }
    const tr=on?state.tr.addMark(from,to,type.create(attrs)):state.tr.removeMark(from,to,type);
    editor.dispatch(tr.setMeta("labFormat",true));
  };
  const split=splitBlockAs(node=>node.type===wordSchema.nodes.heading?
    {type:wordSchema.nodes.paragraph}:null);
  /** WORD-REV-002: what tracking cannot mark (paragraphs, line breaks, styles, lists, objects) is refused while it
   *  is on, never written untracked. */
  function untracked():boolean{
    if(!tracker)return false;
    error("Při sledování změn se mění jen text v odstavci. Odstavce, zalomení, styly, seznamy a objekty upravte po vypnutí sledování (karta Revize).");
    return true;
  }
  /** A footnote belongs to a word; beside a table there is none. */
  function refuses(note=false):boolean{
    if(untracked())return true;
    const at=afterSelection(editor.state);
    if(!note||!besideTable(editor.state.doc,at,at))return false;
    error("Vedle tabulky poznámka nemá k čemu patřit. Klikněte do textu nad ní nebo pod ní.");
    return true;
  }
  function runList(edit:ListEdit) {
    if(untracked())return true;
    if(!structural){error("Seznam vytvoříte v souvislém textu dokumentu.");return true;}
    try{
      const result=listTransaction(editor.state,edit);
      if(typeof result==="string")error(result);
      else editor.dispatch(result);
    }catch(e){error(e instanceof Error?e.message:String(e));}
    return true;
  }
  function boundary(back:boolean){
    const state=editor.state;
    const {$head,empty}=state.selection;
    if(!empty || (back?$head.parentOffset!==0:$head.parentOffset!==$head.parent.content.size))return false;
    if(!structural||untracked())return true;
    const other=$head.index(0)+(back?-1:1);
    // Lists: lift an item, or join the neighbouring paragraph into the item.
    if(inItem(state)||isList(state.doc.maybeChild(other)))return runList(back?joinBackward:joinForward);
    if(other<0||other>=state.doc.childCount||
      $head.parent.type!==wordSchema.nodes.paragraph||state.doc.child(other).type!==wordSchema.nodes.paragraph){
      error("Na této hranici nelze spojit odstavce.");
      return true;
    }
    const edge=back?$head.before(1):$head.after(1);
    const tr=state.tr.join(edge);
    tr.setSelection(TextSelection.create(tr.doc,tr.mapping.map(edge,-1)));
    editor.dispatch(tr.setMeta("labFormat",true));
    return true;
  }
  function style(level:number){
    if(untracked())return;
    if(!structural||level<0||level>3)return;
    const state=editor.state;
    if(state.selection.$from.index(0)!==state.selection.$to.index(0)){
      error("Zvolte styl v jednom jednoduchém odstavci.");return;
    }
    if(inItem(state)){error("Položku seznamu nelze změnit na nadpis.");return;}
    if(level){
      const problem=headingProblem(state.selection.$from.parent);
      if(problem){error(problem);return;}
    }
    const kept=state.selection.$from.parent.attrs;
    if(!level&&(kept.tail||kept.open||(inPaper()&&kept.label))){error("Nadpis má návěští nebo volbu. Upravte ho v LaTeX režimu.");return;}
    const type=level?wordSchema.nodes.heading:wordSchema.nodes.paragraph;
    editor.dispatch(state.tr.setBlockType(state.selection.from,state.selection.to,type,
      level?{level,label:kept.label??null,open:kept.open??"",tail:kept.tail??""}:null).setMeta("labStyle",true));
    editor.focus();
  }
  // Enter next to a Shift+Enter break would leave \newline at a paragraph edge, which LaTeX cannot start a paragraph with.
  function trimEdgeBreaks(tr:Transaction){
    const {$from}=tr.selection;
    const after=$from.parent, index=$from.index($from.depth-1);
    const before=index>0?$from.node($from.depth-1).child(index-1):null;
    if(after.firstChild?.type===wordSchema.nodes.hard_break)tr.delete($from.start(),$from.start()+1);
    if(before?.lastChild?.type===wordSchema.nodes.hard_break){
      const end=tr.selection.$from.before()-1;
      tr.delete(end-1,end);
    }
    return tr;
  }
  function lineBreak(state:EditorState) {
    if(untracked())return true;
    const {$from}=state.selection;
    if(headingBlock||$from.parent.type===wordSchema.nodes.heading){error("Nadpis nepřijímá zalomení řádku.");return true;}
    if($from.parentOffset===0&&state.selection.empty){error("Zalomení řádku vložte až za text.");return true;}
    if(behindLarge(editor))state=editor.state;
    editor.dispatch(state.tr.replaceSelectionWith(wordSchema.nodes.hard_break.create()).scrollIntoView().setMeta("labFormat",true));
    return true;
  }
  /** What typing `text` does here (ProseMirror types over an atom or over several paragraphs in its own way). */
  const typed=({tr,selection}:EditorState,text:string)=>selection instanceof TextSelection&&selection.$from.sameParent(selection.$to)?
    tr.insertText(text,selection.from,selection.to):tr.insertText(text);
  /** Why a letter typed here would be refused, or null. */
  function refusal(state:EditorState):string|null{
    try{const tr=typed(state,"x");keepHeadings(state,tracker?.track(state,tr)??tr);return null;}
    catch(e){return e instanceof Error?e.message:String(e);}
  }
  /** Letters composed over a selection. Before it says that a composition starts, the browser counts how much text stands before the
   *  selection, and puts the caret there again behind the first letter. A \deleted left in front of the letter moved it out of the
   *  composition, and the next step was written beside the first one (\added{ˇř}); with a citation or another atom chosen, the browser
   *  counted another place and took the text up to it away. So the caret waits (at `at`) in front of the selection, which stays as it
   *  is, and the source hears nothing. When the letters are done, they are written over the selection as if they had been typed there:
   *  the same source and one step back. Without a letter (Esc) the selection is chosen again. Letters that typing would refuse (`why`)
   *  wait too, the browser cannot be stopped in the middle; then they go. So do letters at a caret when the source cannot take them,
   *  from the start or from the middle (`written`: the last state the source has; `began`: where the letters at a caret started). */
  let composed:{before:EditorState;at:number;why:string|null;ended?:boolean;written?:EditorState;text?:string}|null=null, began:{before:EditorState;at:number}|null=null;
  /** The composition whose letters were written last, and the letters of the one that runs (its end was not heard yet), as the browser says them. */
  let composition:number|undefined, letters:string|null=null, running=false;
  /** Whether the page differs from what it was before the composition that runs by its letters only. */
  function onlyLetters():boolean{
    const {before}=composed??began??{}, change=running&&before&&changeOf(before.doc,editor.state.doc);
    return change===null||!!change&&change.a===change.from&&editor.state.doc.textBetween(change.from,change.b,"\n","\n")===letters;
  }
  /** The browser lost the letters it was writing (it wrote them elsewhere) and begins again with all of them: those on the page go away. What
   *  the source has of them it keeps until they are done; its state is returned. */
  function composeAgain():EditorState|undefined{
    const {before,at,written}=composed??{...began!,written:editor.state}, {state}=editor;
    const back=state.tr.replaceWith(0,state.doc.content.size,before.doc.content);
    composed=null;
    editor.updateState(state.apply(back.setSelection(Selection.fromJSON(back.doc,before.selection.toJSON())).setStoredMarks(before.storedMarks)));
    return written&&written.doc.textBetween(at,at+Math.max(0,written.doc.content.size-before.doc.content.size))?written:undefined;
  }
  function finishComposed(clicked?:number){
    if(!composed||editor.isDestroyed)return;
    const {before,at,why,ended,written,text:whole}=composed, {state}=editor, size=state.doc.content.size-before.doc.content.size, ready=writes?.ready()??true, back=state.tr;
    composed=null;
    let text=whole??(size>0?state.doc.textBetween(at,at+size):"");
    if(size>0)back.delete(at,at+size);
    if(whole===undefined&&text.length!==Math.max(size,0)||!back.doc.eq(before.doc)){
      // Something else than letters in front of the selection: what is on the page there is written, nothing gets lost. Tracked changes, and
      // letters the browser wrote to another place, are written as if they had been typed over the selection.
      const change=changeOf(before.doc,state.doc), {from,to}=before.selection;
      if(!why&&ready&&!tracker&&!(change&&(change.from>to||change.a<from))){
        try{onChange(structural?encodeGroup(state.doc):encodeInline(state.doc,emptyBody),false);}catch(e){error(e instanceof Error?e.message:String(e));}
        return;
      }
      text=letters??(change?state.doc.textBetween(change.from,change.b):"");
      back.replaceWith(0,back.doc.content.size,before.doc.content);
    }else if(!text&&!ended&&!written&&(!state.selection.empty||state.selection.head!==at))return;
    const shown=written??before, had=written?written.doc.textBetween(at,at+Math.max(0,written.doc.content.size-before.doc.content.size)):"";
    if(written)back.replaceWith(0,back.doc.content.size,written.doc.content);
    editor.updateState(state.apply(back.setSelection(Selection.fromJSON(back.doc,shown.selection.toJSON())).setStoredMarks(shown.storedMarks)));
    if(!why&&text!==had){
      if(!ready)writes!.keep(text,had);
      else if(text||written)dispatch(written?editor.state.tr.insertText(text,at,at+had.length):typed(editor.state,text).scrollIntoView());
    }else if(editor.hasFocus())onFocus(); // the ribbon still shows what the waiting caret stood at
    // A click ended the composition: the caret goes there, the browser has lost the place with the text that was written anew.
    if(clicked===undefined||clicked>at&&clicked<before.selection.to+size)return;
    const now=editor.state.doc, to=clicked>at?now.content.size-(state.doc.content.size-clicked):clicked;
    editor.dispatch(editor.state.tr.setSelection(TextSelection.near(now.resolve(to))));
  }
  /** What is typed or pasted while a formula or a locked piece is selected goes behind it. It is removed only by Delete, Backspace or cutting. */
  let kept="";
  function behindLarge(view:EditorView):boolean{
    const {selection,doc}=view.state;
    if(!(selection instanceof NodeSelection)||!isLarge(selection.node))return false;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc,selection.to)));
    if(selection.node.attrs.source===BLANK_LINE)return true;
    kept=largeName(selection.node.attrs.source)?largeName(selection.node.attrs.source)+" zůstal na svém místě, píšete za něj. Smažete ho klávesou Delete.":"Zamčená část zůstala na svém místě, píšete za ni. Smažete ji klávesou Delete.";
    error(kept);
    return true;
  }
  /** Letters composed beside a table are written into a paragraph that is there before them: it cannot come under the browser's hands. The
   *  source hears nothing of an empty one. */
  function roomBeside(view:EditorView){
    const {tr,selection:{empty,$from,from}}=view.state, under=isTable($from.nodeBefore);
    if(!empty||$from.depth<2||!under&&!isTable($from.nodeAfter))return;
    tr.insert(from,wordSchema.nodes.raw.create({source:BLANK_LINE}));
    view.updateState(view.state.apply(tr.setSelection(TextSelection.create(tr.doc,under?from+1:from))));
  }
  /** Backspace behind a formula or a locked piece (Delete before it) first selects it, the next press removes it, as with an equation in Word.
   *  The blank line between a table and a text cannot go away, so from there the table is selected at once. */
  function takeLarge(back:boolean):boolean{
    const {selection,doc}=editor.state, beside=(at:number)=>back?doc.resolve(at).nodeBefore:doc.resolve(at).nodeAfter;
    let at=selection.from, node=selection.empty?beside(at):null;
    const here=back?selection.$from.nodeAfter:selection.$from.nodeBefore;
    if(isBlank(node)&&here&&!isBlank(here)){at+=back?-1:1;node=beside(at);if(!isTable(node))return false;}
    if(!isLarge(node)||node.attrs.source===BLANK_LINE)return false;
    editor.dispatch(editor.state.tr.setSelection(NodeSelection.create(doc,back?at-node.nodeSize:at)));
    error(largeName(node.attrs.source)?largeName(node.attrs.source)+" je označený. Dalším stisknutím ho smažete.":"Zamčená část je označená. Dalším stisknutím ji smažete.");
    return true;
  }
  /** Ctrl+Delete in the last word above such a piece (Ctrl+Backspace in the first one under it): the browser takes the piece for a part of the word. */
  function wordBeside(back:boolean):boolean{
    const {tr,doc,selection}=editor.state, beside=(at:number)=>back?doc.resolve(at).nodeBefore:doc.resolve(at).nodeAfter;
    if(!selection.empty)return false;
    let at=selection.from, word="";
    for(let node=beside(at);node?.isText;node=beside(at)){word=back?node.text+word:word+node.text;at+=back?-node.nodeSize:node.nodeSize;}
    if(!word||/\s/u.test(word.trim())||!isLarge(beside(at)))return false;
    editor.dispatch(tr.delete(Math.min(at,selection.from),Math.max(at,selection.from)));
    return true;
  }
  /** An arrow steps over the blank line of an item at once; there is nothing to select. */
  const overBlank=(back:boolean)=>(state:EditorState,dispatch?:(tr:Transaction)=>void)=>{
    const {empty,$from,from}=state.selection;
    if(!empty||(back?$from.nodeBefore:$from.nodeAfter)?.attrs.source!==BLANK_LINE)return false;
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc,from+(back?-1:1))).scrollIntoView());
    return true;
  };
  // Someone used to Word presses Tab for an indent. The browser would go to a button of the page, where Enter and a letter do something else.
  // Esc and then Tab leaves the text for those who need the keyboard.
  let leave=false;
  // The selection the author moved the caret from last, by a key that does it or by a click beside a piece of LaTeX.
  let moved:Selection|null=null;
  const stay=(state:EditorState)=>{
    if(!structural||leave)return false;
    if(!inItem(state))error("Odsazení odstavce dělá šablona sama. Z\u00a0textu odejdete klávesami Esc a\u00a0Tab.");
    return true;
  };
  const editor:EditorView=new EditorView(host,{
    state:EditorState.create({doc,plugins:[keymap({
      "Mod-z":()=>undo(sourceView),
      "Mod-y":()=>redo(sourceView),
      "Mod-Shift-z":()=>redo(sourceView),
      "Mod-s":()=>{void saveFile();return true;},
      "Mod-Enter":()=>{void compile();return true;},
      "Mod-b":()=>{format("bold");return true;},
      "Mod-i":()=>{format("italic");return true;},
      "Mod-u":()=>{format("underline");return true;},
      "Mod-Shift-8":()=>{list("bullet_list");return true;},
      "Mod-Shift-7":()=>{list("ordered_list");return true;},
      "Mod-a":(state,dispatch)=>{
        dispatch?.(state.tr.setSelection(TextSelection.between(Selection.atStart(state.doc).$from,Selection.atEnd(state.doc).$to)));
        return true;
      },
      Enter:(state,dispatch,view)=>{
        if(untracked())return true;
        if(!structural){error("Zalamovaný řádek upravte ve zdroji.");return true;}
        if(inItem(state)){
          if(state.selection.$from.parent!==state.selection.$to.parent){error("Výběr přesahuje položku seznamu.");return true;}
          return runList(splitItem(state));
        }
        if(state.selection.$head.parent.type===wordSchema.nodes.heading&&
           (!state.selection.empty||state.selection.$head.parentOffset!==state.selection.$head.parent.content.size)){
          error("Nový odstavec vytvoříte na konci nadpisu.");return true;
        }
        split(state,tr=>dispatch?.(trimEdgeBreaks(tr).setMeta("labFormat",true)),view);
        return true;
      },
      "Shift-Enter":state=>lineBreak(state),
      Tab:state=>inItem(state)&&runList(indent)||stay(state),
      "Shift-Tab":state=>inItem(state)&&runList(outdent)||stay(state),
      Escape:()=>{leave=true;return false;},
      Backspace:()=>boundary(true)||takeLarge(true),
      Delete:()=>boundary(false)||takeLarge(false),
      "Mod-Backspace":()=>boundary(true)||takeLarge(true)||wordBeside(true),
      "Mod-Shift-Backspace":()=>boundary(true)||takeLarge(true),
      "Shift-Backspace":()=>boundary(true)||takeLarge(true),
      "Mod-Delete":()=>boundary(false)||takeLarge(false)||wordBeside(false),
      "Alt-Delete":()=>boundary(false)||takeLarge(false),
      // From a selected piece the browser may have its caret there already (createSelectionBetween below) and say nothing.
      "Mod-Home":(state,dispatch)=>{if(!(state.selection instanceof NodeSelection))return false;dispatch?.(state.tr.setSelection(Selection.atStart(state.doc)).scrollIntoView());return true;},
      ArrowLeft:overBlank(true),
      ArrowRight:overBlank(false),
      ArrowUp:overFormula(true,isShown),
      ArrowDown:overFormula(false,isShown),
      "Shift-ArrowUp":overFormula(true,isShown,true),
      "Shift-ArrowDown":overFormula(false,isShown,true),
    }),keymap(baseKeymap),composePlugin(),linePlugin(isShown),pageLookPlugin(),pageSheetsPlugin()]}),
    scrollThreshold,scrollMargin,handleScrollToSelection:reach,
    // With nothing to write in behind a selected piece the browser moves its caret to the start of the text by itself, when the button is up and again at
    // the next key. Read as a move of the author, the letter would be written there, in a heading far above.
    createSelectionBetween(view,$anchor,$head){
      const {selection,doc}=view.state;
      return selection instanceof NodeSelection&&!moved?.eq(selection)&&$anchor.pos===$head.pos&&$head.pos===Selection.atStart(doc).from?selection:null;
    },
    // WebView2's own speller stays off: Word mode underlines with its Czech checker (word-spell-ui.ts), never twice.
    attributes:{"aria-label":label,"aria-multiline":String(structural),role:"textbox",spellcheck:"false"},
    handleDOMEvents:{
      focus:()=>{leave=false;onFocus();return false;},
      // WORD-REV-002: a composition (a dead key such as ˇ, an IME) is not rewritten while it runs; at a caret it starts with
      // the added mark instead, so the composed letters are tracked like typed ones.
      compositionstart(view){
        // The next letter at once behind the last one, before that was written: both wait and are written together.
        if(composed&&!view.composing&&!running){
          const {empty,head}=view.state.selection, size=view.state.doc.content.size-composed.before.doc.content.size;
          if(size>0&&empty&&head>=composed.at&&head<=composed.at+size)return false;
        }
        const again=onlyLetters(), had=again?composeAgain():undefined;
        if(!again)finishComposed();
        letters=null;running=true;
        if(view.composing&&!again)return false;
        behindLarge(view); // an IME can start without a key
        if(!refusal(view.state))roomBeside(view);
        const {state}=view, {empty}=state.selection, why=refusal(state);
        const caret=empty?state.selection:TextSelection.near(state.doc.resolve(state.selection.from));
        const there=empty?state:state.apply(state.tr.setSelection(caret)), {$from}=there.selection, {nodeBefore,nodeAfter}=$from;
        // Behind an atom the browser writes into the text that follows, whatever its format: the letters say what typing gives them here.
        const own=there.storedMarks??(nodeBefore&&!nodeBefore.isText&&nodeAfter?.isText&&!Mark.sameSet($from.marks(),nodeAfter.marks)?$from.marks():null);
        const marks=why?null:tracker?.marks(there)??own;
        if(!empty||why||had||!(writes?.ready()??true))composed={before:state,at:caret.head,why,...had?{written:had}:{}};
        began=composed?null:{before:state,at:caret.head};
        if(why)error(why);
        if(!empty||marks&&marks!=="refuse")view.dispatch(state.tr.setSelection(caret).setStoredMarks(marks==="refuse"?null:marks));
        return false;
      },
      // The browser still puts the caret behind the letters after this event, so they are written over the selection after it, or
      // before anything else the author does: the next key, a click (ProseMirror ends the composition on it), leaving the text.
      compositionupdate(_,event){letters=event.data;return false;},
      compositionend(view,event){letters=event.data;running=false;if(composed){composed.ended=true;setTimeout(()=>{if(!view.composing)finishComposed();},0);}return false;},
      mousedown(view,event){
        moved=event.target instanceof Element&&event.target.closest(".lab-raw")?null:view.state.selection;
        if(!composed)return false;
        const at=view.posAtCoords({left:event.clientX,top:event.clientY})?.pos;
        queueMicrotask(()=>finishComposed(at));
        return false;
      },
      blur(){running=false;finishComposed();return false;},
      keydown(view,event){
        moved=/^(?:Home|End|Page|Arrow)/u.test(event.key)?view.state.selection:null;
        if(!/^(?:Escape|Tab|Shift)$/u.test(event.key))leave=false;
        const key=event.key;
        if(!event.isComposing&&!view.composing&&!(running&&(event.keyCode===229||key==="Process"||key==="Dead")))finishComposed();
        const shortcut=event.ctrlKey||event.metaKey;
        const writes=key==="Backspace"||key==="Delete"||key==="Enter"||
          (key.length===1&&(!shortcut||["x","v","b","i","u"].includes(key.toLowerCase())));
        if(writes&&blockBoundary(view,event))return true;
        // A letter (also of a dead key, or with AltGr), Enter: before the browser puts it in place of the selected piece.
        if(key==="Enter"||key==="Dead"||key==="Process"||key.length===1&&(!shortcut||event.ctrlKey&&event.altKey))behindLarge(view);
        return false;
      },
      beforeinput(view,event){
        const {inputType,data}=event as InputEvent;
        // The browser lost the letters and now puts all of them there at once: the ones on the page go, these are written as typed.
        if(!event.isComposing&&inputType==="insertText"&&data&&onlyLetters()){
          event.preventDefault();running=false;
          const {before,at,why}=composed??{...began!,why:null}, written=composeAgain();
          composed={before,at,why,ended:true,text:data,...written?{written}:{}};
          finishComposed();return true;
        }
        if(!event.isComposing&&!view.composing)finishComposed();
        if(blockBoundary(view,event))return true;
        // Signs that come without a key (the panel of Windows with symbols).
        if(!view.composing&&inputType==="insertText"&&data&&behindLarge(view)){event.preventDefault();view.dispatch(view.state.tr.insertText(data));return true;}
        return false;
      },
      paste:blockBoundary,
      copy:rememberCopy,
      cut:(view,event)=>blockBoundary(view,event)||rememberCopy(view),
    },
    clipboardTextSerializer:sliceText,
    handlePaste(view,event){
      pasteData(view,event.clipboardData?.getData("text/plain"),event.clipboardData?.getData("text/html"));
      return true;
    },
    handleDrop:()=>true,
    nodeViews:{math:atomView,footnote:atomView,ref:atomView,cite:citeView,raw:rawView},
    dispatchTransaction:dispatch,
  });
  function pasteData(view:EditorView,plain:string|undefined,html:string|undefined|null){
      behindLarge(view);
      const kept=copied&&copied.paper===inPaper()&&plain!=null&&flat(plain)===copied.text?copied.slice:null;
      if(kept){
        const many=kept.content.childCount>1||isList(kept.content.firstChild);
        if(many&&!structural){error("Tento řádek nepřijímá více odstavců ani seznam.");return true;}
        const heading=headingBlock||view.state.selection.$head.parent.type===wordSchema.nodes.heading;
        const slice=heading?headingSlice(kept):kept;
        if(!slice){
          error(many?"Vložte více odstavců do běžného textu.":"Text s citací, poznámkou nebo vzorcem vložte do běžného odstavce.");return true;
        }
        view.dispatch(view.state.tr.replaceSelection(withoutLabels(slice,labelExists)).scrollIntoView().setMeta("uiEvent","paste"));
        return true;
      }
      // Formatting from Word or a web page comes from text/html; the parsed document is inert (no scripts, no loads).
      let rich:RichPaste|null=null;
      if(html){
        try{rich=richPaste(new DOMParser().parseFromString(html,"text/html"));}catch{rich=null;}
      }
      if(!rich&&!plain)return true;
      if(rich?.blocks.length===1&&!isList(rich.blocks[0])&&plain)rich.blocks[0]=keepEdgeSpaces(rich.blocks[0],plain);
      const lines=isWordClipboard(html);
      const count=rich?rich.blocks.length:splitPlainPaste(plain!,lines).length;
      const lists=!!rich?.blocks.some(isList);
      const target=view.state.selection.$head.parent;
      if(!structural&&(count>1||lists)){error("Tento řádek nepřijímá více odstavců ani seznam.");return true;}
      if((count>1||lists)&&target.type===wordSchema.nodes.heading){
        error("Vložte více odstavců do běžného textu.");return true;
      }
      let slice:Slice|null=null;
      if(rich){
        slice=richSlice(rich.blocks);
        // Headings cannot hold \newline: line breaks pasted into one become spaces.
        if((headingBlock||target.type===wordSchema.nodes.heading)&&count===1){
          const inline:Node[]=[];
          rich.blocks[0].forEach(n=>inline.push(n.type===wordSchema.nodes.hard_break?wordSchema.text(" "):n));
          slice=new Slice(Fragment.from(wordSchema.nodes.paragraph.create(null,inline)),1,1);
        }
      }
      const tr=slice ? view.state.tr.replaceSelection(slice) :
        count===1 ? view.state.tr.insertText(splitPlainPaste(plain!,lines)[0]) :
        view.state.tr.replaceSelection(plainSlice(plain!,lines));
      const prior=view.state.doc;
      view.dispatch(tr.setMeta("uiEvent","paste"));
      // Report what LaTeX projection could not keep, but only once the paste is in the source.
      if(rich?.simplified.length&&view.state.doc!==prior)error(`Vloženo. Zjednodušeno: ${rich.simplified.join(", ")}.`);
      return true;
  }
  /** Guards native deletion, IME and browser beforeinput from implicitly rewriting headings. */
  function keepHeadings(old:EditorState,tr:Transaction){
    if(!structural||tr.getMeta("labStyle"))return;
    if(old.selection.$from.index(0)!==old.selection.$to.index(0)){
      let hasHeading=false;
      old.doc.nodesBetween(old.selection.from,old.selection.to,node=>{
        if(node.type===wordSchema.nodes.heading)hasHeading=true;
      });
      if(hasHeading)throw Error("Výběr zasahuje do nadpisu.");
    }
    const levels=(doc:Node)=>{const a:number[]=[];doc.forEach(n=>{if(n.type===wordSchema.nodes.heading)a.push(n.attrs.level);});return a;};
    const before=levels(old.doc), after=levels(tr.doc);
    // A paste may add headings from Word; existing headings must survive unchanged and in order.
    const allowed=tr.getMeta("uiEvent")==="paste"?keepsHeadings(before,after):before.join(",")===after.join(",");
    if(!allowed)throw Error("Tato operace by změnila chráněnou hranici nadpisu.");
  }
  /** Letters composed at the caret `at` that would be written to another place, or (while changes are tracked) without the mark. */
  function astray(tr:Transaction,at:number):boolean{
    const {doc}=editor.state, change=changeOf(doc,tr.doc);
    if(!change)return false;
    if(change.from>at+(letters?.length??0)||change.a<at)return true;
    try{return !!tracker?.track(editor.state,editor.state.tr.replace(change.from,change.a,tr.doc.slice(change.from,change.b)));}catch{return true;}
  }
  function dispatch(tr:Transaction){
      try{
        // WORD-REV-002: with tracking on, typing, deleting and pasting become \added / \deleted in this same
        // transaction. Formats, styles, Enter and Insert-tab objects carry their own meta and stay as they are.
        if(tracker&&tr.docChanged&&!((editor.composing||composed)&&tr.getMeta("composition")!==undefined)&&!tr.getMeta("labFormat")&&!tr.getMeta("labStyle")&&!tr.getMeta("labTracked")){
          tr=tracker.track(editor.state,tr)??tr;
        }
        if(tr.docChanged&&tr.getMeta("composition")===undefined)partTables(tr);
        const next=editor.state.apply(tr);
        if(tr.docChanged){
          if(crossesBoundary(editor)) {
            throw Error("Výběr zasahuje mimo editovatelný blok.");
          }
          const old=editor.state;
          keepHeadings(old,tr);
          // Another change than the letters being composed over a selection: all of it is written as it is.
          const id=tr.getMeta("composition") as number|undefined, typing=next.doc.childCount===old.doc.childCount&&!tr.getMeta("labStyle")&&!tr.getMeta("labFormat")&&!tr.getMeta("uiEvent");
          if(id===undefined){began=null;running=false;}
          if(composed&&id===undefined){
            if(composed.why||tracker||!(writes?.ready()??true)){finishComposed();return;}
            composed=null;
          }
          // The paper changed in the middle of letters at a caret, or the browser writes them elsewhere: the rest of them waits as well.
          if(!composed&&began&&id!==undefined&&(!(writes?.ready()??true)||astray(tr,began.at))){
            composed={...began,why:null,written:old};
            if(!editor.composing)setTimeout(finishComposed,0);
          }
          if(!composed){
            onChange(structural?encodeGroup(next.doc):encodeInline(next.doc,emptyBody),typing&&id!==undefined&&id===composition?"compose":typing);
            composition=id;
          }
        }
        editor.updateState(next);
        if(tracker&&tr.docChanged&&tr.getMeta("labUntracked"))error(UNTRACKED_NOTE);
        else if(tr.docChanged&&kept)error(kept);
        if(!tr.docChanged&&tr.selectionSet)kept="";
        if(editor.hasFocus())onFocus();
      }catch(e){kept="";error(e instanceof Error?e.message:String(e));editor.updateState(editor.state);}
  }
  function list(kind:ListKind){runList(toggleList(kind));editor.focus();}
  function level(delta:1|-1){
    if(!inItem(editor.state)){error("Úroveň lze měnit jen u položek seznamu.");return;}
    runList(delta>0?indent:outdent);editor.focus();
  }
  return {editor,style,structural,mark:kind=>{editor.focus();format(kind);},list,level,
    lineBreak:()=>{editor.focus();lineBreak(editor.state);},
    paste:(plain,html)=>{editor.focus();pasteData(editor,plain,html);},
    refuses,
    insertAtom:node=>{
      const note=node.type===wordSchema.nodes.footnote;
      if(refuses(note))return false;
      if(!note)behindLarge(editor); // a formula takes the place of selected words, not of a table
      const state=editor.state;
      if(headingBlock||[state.selection.$from,state.selection.$to].some(p=>p.parent.type===wordSchema.nodes.heading)){error("Do nadpisu se poznámka ani vzorec nevkládá.");return false;}
      editor.dispatch(insertAtomTr(state,node).scrollIntoView().setMeta("labFormat",true));
      editor.focus();
      return true;
    },
    withAtom:(node,range,heading)=>{
      if(tracker)throw Error("Při sledování změn se citace a odkazy nevkládají. Vypněte sledování (karta Revize), vložte je a sledování zapněte.");
      // Without a range the citation or reference comes behind the selected words, never instead of them.
      const state=editor.state, end=afterSelection(state), {from,to}=range??{from:end,to:end};
      const at=state.doc.resolve(from).parent;
      if(headingBlock||!at.isTextblock||at.type===wordSchema.nodes.heading)throw Error("Do nadpisu se odkaz ani citace nevkládá.");
      if(!state.doc.resolve(to).sameParent(state.doc.resolve(from)))throw Error("Výběr přesahuje jeden odstavec.");
      if(besideTable(state.doc,from,to))throw Error("Vedle tabulky citace ani odkaz nejde vložit. Klikněte do textu nad ní nebo pod ní.");
      const tr=state.tr.replaceWith(from,to,node);
      if(heading){
        let n=0;
        tr.doc.forEach((block,offset)=>{
          if(block.type===wordSchema.nodes.heading&&n++===heading.nth)tr.setNodeAttribute(offset,"label",heading.label);
        });
      }
      return {source:structural?encodeGroup(tr.doc):encodeInline(tr.doc,emptyBody),pos:from+(node instanceof Fragment?node.size:node.nodeSize)};
    },
    settle:pause=>{
      if(!composed||pause&&editor.composing)return;
      // Still being composed (a save by mouse, closing the window): losing the focus ends it and writes the letters.
      const here=editor.composing&&editor.hasFocus();
      if(here)editor.dom.blur();
      finishComposed();
      if(here&&!editor.isDestroyed)editor.focus();
    },
    sourceOf:doc=>structural?encodeGroup(doc):encodeInline(doc,emptyBody),
    insertText:text=>{behindLarge(editor);editor.dispatch(editor.state.tr.insertText(text).scrollIntoView());editor.focus();return true;},
    split:()=>{
      // Block objects go between paragraphs: the paragraph at the caret is split there (formats are closed
      // and reopened by the encoder); after a heading or a list the object follows the whole node.
      const state=editor.state, {$from}=state.selection;
      const index=$from.index(0), top=state.doc.child(index);
      const nodes:Node[]=[];state.doc.forEach(n=>{nodes.push(n);});
      let before=nodes.slice(0,index), after=nodes.slice(index+1);
      if(top.type===wordSchema.nodes.paragraph&&$from.depth===1){
        let left=top.cut(0,$from.parentOffset), right=top.cut($from.parentOffset);
        if(left.lastChild?.type===wordSchema.nodes.hard_break)left=left.cut(0,left.content.size-1);
        if(right.firstChild?.type===wordSchema.nodes.hard_break)right=right.cut(1);
        if(left.content.size)before=[...before,left];
        if(right.content.size)after=[right,...after];
      }else before=[...before,top];
      return {before,after};
    }};
}
