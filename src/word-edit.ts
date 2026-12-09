import { EditorState, Selection, TextSelection, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { baseKeymap, splitBlockAs } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import { Fragment, Slice, type Mark, type Node } from "prosemirror-model";
import { undo, redo } from "@codemirror/commands";
import "prosemirror-view/style/prosemirror.css";
import katex from "katex";
import { compile, saveFile } from "./build";
import { view as sourceView } from "./editor";
import { encodeInline, fullyMarked, inPaper, isReviewMark, MARK_COMMANDS, rawLabel, wordSchema } from "./word-syntax";
import { reviewView } from "./word-review-view";
import type { RefForm } from "./word-labels";
import { paintRef } from "./word-refs";
import { citeLabel, paintCite } from "./word-sources";
import type { Cite } from "./word-cite";
import { encodeGroup, isWordClipboard, plainSlice, splitPlainPaste } from "./word-structure";
import { keepsHeadings, richPaste, richSlice, type RichPaste } from "./word-paste";
import { indent, isList, listAt, joinBackward, joinForward, listTransaction, outdent, splitItem, toggleList, type ListEdit } from "./word-lists";

export type FormatKind = "bold"|"italic"|"smallcaps"|"mono"|"underline"|"sup"|"sub"|"clear";
export type ListKind = "bullet_list"|"ordered_list";
export { fullyMarked, listAt };
export type WordBlock = {
  editor:EditorView; style:(level:number)=>void; structural:boolean; mark:(kind:FormatKind)=>void;
  list:(kind:ListKind)=>void; level:(delta:1|-1)=>void;
  /** Ribbon: Shift+Enter as a button, and Paste / Paste text only with data read from the system clipboard. */
  lineBreak:()=>void; paste:(plain:string,html:string|null)=>void;
  /** WORD-INSERT-001: an inline atom (footnote, maths) or text at the caret; the caret split for block objects. */
  insertAtom:(node:Node)=>boolean; insertText:(text:string)=>boolean; split:()=>{before:Node[];after:Node[]};
  /** WORD-REF-001: the block's source with an atom put at the caret (or over `range`), without changing the page;
   *  `heading` gives the nth heading of this block a label in the same step. */
  withAtom:(node:Node,range?:{from:number;to:number},heading?:{nth:number;label:string})=>{source:string;pos:number};
  /** WORD-REV-001: the block's source for a changed document, without changing the page. */
  sourceOf:(doc:Node)=>string;
};
/** Clicking a footnote or formula asks the page to edit it; apply(null) removes it. */
export type AtomEdit={kind:"footnote"|"math";value:string;apply:(value:string|null)=>void};
/** WORD-REF-001: a click on a cross-reference opens its menu. */
export type RefClick={id:string;form:RefForm;dom:HTMLElement;editor:EditorView;range:()=>{from:number;to:number}|null;remove:()=>void};
function atomView(node:Node,view:EditorView,getPos:()=>number|undefined){
  if(node.type===wordSchema.nodes.ref)return refView(node,view,getPos);
  const math=node.type===wordSchema.nodes.math;
  const dom=document.createElement(math?"span":"sup");
  dom.className=math?"lab-math":"lab-fn";
  dom.contentEditable="false";
  if(math){
    dom.innerHTML=katex.renderToString(node.attrs.tex,{throwOnError:false});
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
      view.dispatch(tr.setMeta("labFormat",true));
      view.focus();
    }};
    document.dispatchEvent(new CustomEvent("word-atom",{detail}));
  });
  return {dom,ignoreMutation:()=>true};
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
      view.dispatch(view.state.tr.delete(at.from,at.to).setMeta("labFormat",true));
      view.focus();
    }};
    document.dispatchEvent(new CustomEvent("word-ref",{detail}));
  });
  return {dom,ignoreMutation:()=>true};
}

/** WORD-CITE-001: a click on a citation opens its menu. */
export type CiteClick={cite:Cite;dom:HTMLElement;editor:EditorView;range:()=>{from:number;to:number}|null;remove:()=>void};
function citeView(node:Node,view:EditorView,getPos:()=>number|undefined){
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
      view.dispatch(view.state.tr.delete(at.from,at.to).setMeta("labFormat",true));
      view.focus();
    }};
    document.dispatchEvent(new CustomEvent("word-cite",{detail}));
  });
  return {dom,ignoreMutation:()=>true};
}

/** WORD-MAIN-001: unknown LaTeX inside a sentence. It is shown, never edited here. */
function rawView(node:Node){
  const review=reviewView(node.attrs.source);
  if(review)return {dom:review,ignoreMutation:()=>true};
  const dom=document.createElement("span");
  dom.className="lab-raw";dom.contentEditable="false";
  if(/^\\[ ,;:!/@>-]$/u.test(node.attrs.source))dom.classList.add("lab-raw-space");
  dom.dataset.source=node.attrs.source;
  dom.textContent=rawLabel(node.attrs.source);
  dom.title="LaTeX: "+node.attrs.source+" · upravíte v LaTeX režimu";
  const ref=/^\\(?:page|eq|auto)?ref\{([^{}]+)\}$/u.exec(node.attrs.source);
  if(ref)dom.dataset.rawRef=ref[1];
  return {dom,ignoreMutation:()=>true};
}

/** WORD-MAIN-001: what was last cut or copied here, so that a moved sentence keeps its citations, notes and formulas.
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
  const slice=view.state.selection.content();
  copied=view.state.selection.empty||!hasAtoms(slice)?null:{text:flat(sliceText(slice)),slice,paper:inPaper()};
  return false;
}

/** WORD-FILES-001: a text of another file of the paper. It can be read, selected and copied; a click opens its file. */
export function mountWordView(host:HTMLElement, doc:Node):EditorView {
  const editor:EditorView=new EditorView(host,{
    state:EditorState.create({doc}),
    editable:()=>false,
    handleDOMEvents:{copy:rememberCopy},
    clipboardTextSerializer:sliceText,
    handlePaste:()=>true,handleDrop:()=>true,
    nodeViews:{math:atomView,footnote:atomView,ref:atomView,cite:citeView,raw:rawView},
    dispatchTransaction(tr){if(!tr.docChanged)editor.updateState(editor.state.apply(tr));},
  });
  return editor;
}

const inItem=(state:EditorState)=>state.selection.$head.depth>1;

/** WORD-REV-002: tracked changes in every Word block while set (hybrid-modes.ts sets it when tracking is on). */
export type WordTracker={track:(state:EditorState,tr:Transaction)=>Transaction|null;marks:(state:EditorState)=>readonly Mark[]|null|"refuse"};
let tracker:WordTracker|null=null;
export const setWordTracker=(next:WordTracker|null)=>{tracker=next;};
export const wordTracking=()=>!!tracker;

export function mountWordBlock(host:HTMLElement, doc:Node, label:string, emptyBody:boolean,
  onChange:(source:string,typing:boolean)=>void, onFocus:()=>void, error:(s:string)=>void, structural=false):WordBlock {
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
  function runList(edit:ListEdit) {
    if(untracked())return true;
    if(!structural){error("Seznam vytvoříte v souvislém textu dokumentu.");return true;}
    const result=listTransaction(editor.state,edit);
    if(typeof result==="string")error(result);
    else editor.dispatch(result);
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
      let breaks=false;
      state.doc.nodesBetween(state.selection.from,state.selection.to,n=>{if(n.type===wordSchema.nodes.hard_break)breaks=true;});
      if(breaks){error("Nadpis nepřijímá zalomení řádku. Nejprve ho odstraňte.");return;}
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
    editor.dispatch(state.tr.replaceSelectionWith(wordSchema.nodes.hard_break.create()).scrollIntoView().setMeta("labFormat",true));
    return true;
  }
  const editor=new EditorView(host,{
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
      Tab:state=>inItem(state)?runList(indent):false,
      "Shift-Tab":state=>inItem(state)?runList(outdent):false,
      Backspace:()=>boundary(true),
      Delete:()=>boundary(false),
    }),keymap(baseKeymap)]}),
    attributes:{"aria-label":label,"aria-multiline":String(structural),role:"textbox",spellcheck:"false"},
    handleDOMEvents:{
      focus:()=>{onFocus();return false;},
      // WORD-REV-002: a composition (a dead key such as ˇ, an IME) is not rewritten while it runs; it starts with
      // the added mark instead, so the composed letters are tracked like typed ones.
      compositionstart(view){
        if(!tracker)return false;
        // A composition over a selection would delete it untracked: the selection becomes a deletion first.
        if(!view.state.selection.empty)view.dispatch(view.state.tr.deleteSelection());
        const marks=view.state.selection.empty?tracker.marks(view.state):"refuse";
        if(marks==="refuse"){
          // Inside a comment (or a refused deletion) nothing may be composed: the text loses the focus.
          view.dom.blur();
          error("Tady se při sledování změn psát nedá (komentář nebo chráněný text). Pište vedle, nebo sledování vypněte.");
          return true;
        }
        if(marks)view.dispatch(view.state.tr.setStoredMarks(marks));
        return false;
      },
      keydown(view,event){
        const key=event.key;
        const shortcut=event.ctrlKey||event.metaKey;
        const writes=key==="Backspace"||key==="Delete"||key==="Enter"||
          (key.length===1&&(!shortcut||["x","v","b","i","u"].includes(key.toLowerCase())));
        return writes&&blockBoundary(view,event);
      },
      beforeinput:blockBoundary,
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
      const kept=copied&&copied.paper===inPaper()&&plain!=null&&flat(plain)===copied.text?copied.slice:null;
      if(kept){
        const many=kept.content.childCount>1||isList(kept.content.firstChild);
        if(many&&!structural){error("Tento řádek nepřijímá více odstavců ani seznam.");return true;}
        const heading=headingBlock||view.state.selection.$head.parent.type===wordSchema.nodes.heading;
        if(heading&&!(kept.content.childCount===1&&kept.content.firstChild!.type===wordSchema.nodes.heading)){
          error("Text s citací, poznámkou nebo vzorcem vložte do běžného odstavce.");return true;
        }
        view.dispatch(view.state.tr.replaceSelection(kept).scrollIntoView().setMeta("uiEvent","paste"));
        return true;
      }
      // Formatting from Word or a web page comes from text/html; the parsed document is inert (no scripts, no loads).
      let rich:RichPaste|null=null;
      if(html){
        try{rich=richPaste(new DOMParser().parseFromString(html,"text/html"));}catch{rich=null;}
      }
      if(!rich&&!plain)return true;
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
  function dispatch(tr:Transaction){
      try{
        // WORD-REV-002: with tracking on, typing, deleting and pasting become \added / \deleted in this same
        // transaction. Formats, styles, Enter and Insert-tab objects carry their own meta and stay as they are.
        if(tracker&&tr.docChanged&&!editor.composing&&!tr.getMeta("labFormat")&&!tr.getMeta("labStyle")&&!tr.getMeta("labTracked")){
          tr=tracker.track(editor.state,tr)??tr;
        }
        const next=editor.state.apply(tr);
        if(tr.docChanged){
          if(crossesBoundary(editor)) {
            throw Error("Výběr zasahuje mimo editovatelný blok.");
          }
          const old=editor.state;
          if(structural&&!tr.getMeta("labStyle")&&old.selection.$from.index(0)!==old.selection.$to.index(0)){
            let hasHeading=false;
            old.doc.nodesBetween(old.selection.from,old.selection.to,node=>{
              if(node.type===wordSchema.nodes.heading)hasHeading=true;
            });
            if(hasHeading)throw Error("Výběr zasahuje do nadpisu.");
          }
          // Guard native deletion, IME and browser beforeinput from implicitly rewriting headings.
          if(structural&&!tr.getMeta("labStyle")){
            const levels=(doc:Node)=>{const a:number[]=[];doc.forEach(n=>{if(n.type===wordSchema.nodes.heading)a.push(n.attrs.level);});return a;};
            const before=levels(old.doc), after=levels(next.doc);
            // A paste may add headings from Word; existing headings must survive unchanged and in order.
            const allowed=tr.getMeta("uiEvent")==="paste"?keepsHeadings(before,after):before.join(",")===after.join(",");
            if(!allowed)throw Error("Tato operace by změnila chráněnou hranici nadpisu.");
          }
          onChange(structural?encodeGroup(next.doc):encodeInline(next.doc,emptyBody),
            next.doc.childCount===old.doc.childCount&&!tr.getMeta("labStyle")&&!tr.getMeta("labFormat")&&!tr.getMeta("uiEvent"));
        }
        editor.updateState(next);
        if(editor.hasFocus())onFocus();
      }catch(e){error(String(e));editor.updateState(editor.state);}
  }
  function list(kind:ListKind){runList(toggleList(kind));editor.focus();}
  function level(delta:1|-1){
    if(!inItem(editor.state)){error("Úroveň lze měnit jen u položek seznamu.");return;}
    runList(delta>0?indent:outdent);editor.focus();
  }
  return {editor,style,structural,mark:kind=>{editor.focus();format(kind);},list,level,
    lineBreak:()=>{editor.focus();lineBreak(editor.state);},
    paste:(plain,html)=>{editor.focus();pasteData(editor,plain,html);},
    insertAtom:node=>{
      if(untracked())return false;
      const state=editor.state;
      if(headingBlock||state.selection.$from.parent.type===wordSchema.nodes.heading){error("Do nadpisu se poznámka ani vzorec nevkládá.");return false;}
      editor.dispatch(state.tr.replaceSelectionWith(node,false).scrollIntoView().setMeta("labFormat",true));
      editor.focus();
      return true;
    },
    withAtom:(node,range,heading)=>{
      if(tracker)throw Error("Při sledování změn se citace a odkazy nevkládají. Vypněte sledování (karta Revize), vložte je a sledování zapněte.");
      const state=editor.state, {from,to}=range??state.selection;
      const at=state.doc.resolve(from).parent;
      if(headingBlock||!at.isTextblock||at.type===wordSchema.nodes.heading)throw Error("Do nadpisu se odkaz ani citace nevkládá.");
      if(!state.doc.resolve(to).sameParent(state.doc.resolve(from)))throw Error("Výběr přesahuje jeden odstavec.");
      const tr=state.tr.replaceWith(from,to,node);
      if(heading){
        let n=0;
        tr.doc.forEach((block,offset)=>{
          if(block.type===wordSchema.nodes.heading&&n++===heading.nth)tr.setNodeAttribute(offset,"label",heading.label);
        });
      }
      return {source:structural?encodeGroup(tr.doc):encodeInline(tr.doc,emptyBody),pos:from+1};
    },
    sourceOf:doc=>structural?encodeGroup(doc):encodeInline(doc,emptyBody),
    insertText:text=>{editor.dispatch(editor.state.tr.insertText(text).scrollIntoView());editor.focus();return true;},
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
