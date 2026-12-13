import { invoke } from "@tauri-apps/api/core";
import { EditorView } from "@codemirror/view";
import { changeListeners } from "./core";
import { view } from "./editor";
import { fullyMarked, listAt, mountWordBlock, mountWordView, setWordTracker, type FormatKind, type ListKind, type WordBlock } from "./word-edit";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { findMatches, type FindMatch } from "./word-find";
import { decodeInline, inlinePatch, setPaper, wordSchema } from "./word-syntax";
import { setImportedLists } from "./word-lists";
import { headingsBefore, isPaperTarget, objectEdit, paperEdit, paperLook, readPaper, readRules, type PaperBlock, type PaperEdit } from "./word-paper";
import { decodeForeign } from "./word-foreign";
import { graphicsPathsOf, paintRows, renderForeign, type ForeignHost } from "./word-foreign-ui";
import { encodeGroup, structuralRuns } from "./word-structure";
import { decodeObject } from "./word-objects";
import { initWordInsert, rememberField, renderObject, restoreField } from "./word-insert";
import { scanTargets, newLabel, withLabel, type Target } from "./word-targets";
import { countMissing, initWordRefs, paintNumber, setTargets, shownRef, refDialog } from "./word-refs";
import { citeLabel, citeProblem, citeSetupNow, forgetSources, initWordSources, paintCites, setSources, sourcesDialog, type SourceFile } from "./word-sources";
import { citeKeys, citeSetup, NO_SETUP, THESIS_SETUP, usualCommand, type Cite, type CiteSetup } from "./word-cite";
import { stripComments, scanCites } from "./texindex";
import { applyNumbers, otherLabels, type AuxNumbers, type NumberState } from "./word-numbers";
import type { RefForm } from "./word-labels";
import type { CiteClick, RefClick } from "./word-edit";
import type { Node as PMNode } from "prosemirror-model";
import { rawPresentation } from "./word-raw";
import { NodeSelection, TextSelection } from "prosemirror-state";
import { acceptAllEdits, changesSetup, reviewId } from "./word-review";
import { commentTr, resolveReview, reviewAt } from "./word-review-edit";
import { initWordReview } from "./word-review-ui";
import { wordRefusal, type Refusal } from "./word-support";
import { trackTr, trackedMarks } from "./word-track";
import { trackPrefs } from "./track";
import { profile } from "./profile";
import { undo, redo, undoDepth, redoDepth } from "@codemirror/commands";
import { togglePane } from "./layout";
import { showOutline } from "./outline";
import { labDocument, openFile } from "./project";
import { editDocumentDetails } from "./document-metadata";
import { sideFile } from "./split";
import { assemble, rulesKey as keyOf, share as workShare, workTargets, type Work, type WorkItem } from "./word-files";
import type { EditorView as WordView } from "prosemirror-view";
import { setThesis } from "./word-headings";
import { isCurrent, savedOnly, request, applyHybridEdit, applyHybridEdits, type Anchor, type HybridContext, type Projection, type ProjectedObject } from "./hybrid-transaction";
import type { SourceEdit } from "./document-core";

type Mode = "latex"|"hybrid"|"word";
export function initHybridModes() {
  const buttons=Array.from(document.querySelectorAll<HTMLButtonElement>("#lab-modes [data-mode]"));
  const panel=document.querySelector<HTMLElement>("#lab-projection")!;
  const blocks=document.querySelector<HTMLElement>("#lab-blocks")!;
  const note=document.querySelector<HTMLElement>("#lab-projection-note")!;
  let mode:Mode="latex", captured:HybridContext|null=null, ticket=0, timer=0, png="";
  let mapped:{element:HTMLElement;block:ProjectedObject}[]=[];
  let editors=new Map<number,WordBlock>(), active:number|null=null, syncing=false;
  const toolbar=document.querySelector<HTMLElement>("#word-toolbar")!;
  const styleButtons=Array.from(toolbar.querySelectorAll<HTMLButtonElement>("button[data-style]"));
  const scale=document.querySelector<HTMLSelectElement>("#ux-scale")!;
  const paper=panel.querySelector<HTMLElement>(".lab-page")!;
  const layout=document.querySelector<HTMLElement>("#layout")!;
  const button=(id:string)=>document.getElementById(id) as HTMLButtonElement;
  const modeName={latex:"LaTeX",hybrid:"Hybrid",word:"Word"};
  const freshness=document.getElementById("pdf-freshness")!;
  const status=()=>{document.getElementById("ux-status")!.textContent=[
    modeName[mode],document.getElementById("tab")?.textContent,
    mode==="latex"?"":scale.selectedOptions[0].text,
    freshness.dataset.state==="stale"?"Zastaralé PDF":freshness.dataset.state==="current"?"Aktuální PDF":""
  ].filter(Boolean).join(" · ");};
  new MutationObserver(status).observe(freshness,{attributes:true,attributeFilter:["data-state"]});
  new MutationObserver(status).observe(document.getElementById("tab")!,{subtree:true,characterData:true,childList:true});
  scale.onchange=()=>{
    paper.style.zoom=scale.value==="fit"?"1":scale.value;
    paper.classList.toggle("fixed-width",scale.value!=="fit");
    status();
  };
  const split=document.querySelector<HTMLInputElement>("#ux-split")!;
  split.oninput=()=>{layout.style.setProperty("--ux-source",split.value+"%");view.requestMeasure();};
  button("ux-preview").onclick=()=>togglePane("preview");
  // WORD-DIFF-001: main.ts offers the versions; the marked-up PDF then opens over the window (word-compile.ts).
  button("wv-compare").onclick=()=>document.dispatchEvent(new CustomEvent("lab-compare"));
  const exportPdf=button("pdf-download");
  button("ux-export").onclick=()=>exportPdf.click();
  function actions(){
    button("ux-export").disabled=exportPdf.disabled;
    button("ux-preview").setAttribute("aria-pressed",String(!layout.classList.contains("no-preview")));
  }
  new MutationObserver(actions).observe(layout,{attributes:true,attributeFilter:["class"]});
  new MutationObserver(actions).observe(exportPdf,{attributes:true,attributeFilter:["disabled"]});
  actions();
  for(const name of ["files","outline"]){
    button("ux-"+name).onclick=()=>{
      document.getElementById("files-panel")!.classList.toggle("structure-only",name==="outline");
      for(const tab of ["files","outline"])button("ux-"+tab).setAttribute("aria-pressed",String(tab===name));
      if(name==="outline")showOutline(true);
    };
  }
  document.addEventListener("lab-outline",event=>{
    const {file,line}= (event as CustomEvent).detail;
    if(mode!=="latex"&&switching){event.preventDefault();return;}
    if(mode==="latex"||!captured||!fresh())return;
    const other=captured.rel!==file&&workNow()?.texts.get(file);
    if(typeof other==="string"&&workNow()!.items.some(i=>i.rel===file)){
      const before=other.split("\n").slice(0,line-1).join("\n");
      event.preventDefault();
      void activate({rel:file,from:before?before.length+1:0});
      return;
    }
    if(captured.rel!==file||line>view.state.doc.lines)return;
    const from=view.state.doc.line(line).from;
    const entry=mapped.find(({block})=>block.anchor.from<=from&&block.anchor.to>=from);
    if(!entry)return;
    event.preventDefault();
    showSource(from);
  });
  /** Scrolls the page (and the source) to what starts at this source position. */
  function showSource(from:number):Element|null {
    const entry=mapped.find(({block})=>block.anchor.from<=from&&block.anchor.to>=from);
    if(!entry||!captured)return null;
    const prior=captured.source.slice(entry.block.anchor.from,from);
    const ordinal=(prior.match(/^\\(?:chapter|(?:sub)*section)[*[{]/gm)||[]).length;
    const shown=entry.element.querySelectorAll("h1,h2,h3,h4")[ordinal]??entry.element;
    view.dispatch({selection:{anchor:from},effects:EditorView.scrollIntoView(from,{y:"center"})});
    panel.scrollTop+=shown.getBoundingClientRect().top-panel.getBoundingClientRect().top-panel.clientHeight*0.28;
    selectFromSource();
    return shown;
  }
  // The table, figure or equation with the caret (a cell, a caption): the Insert tab puts new objects after it.
  let target:ProjectedObject|null=null;
  /** The captured document if it still fits the source. A save of the same text only moves the disk revision:
   *  the page is not drawn again, so the caret, the selection and fast typing survive it. */
  function fresh():HybridContext|null{
    if(captured&&savedOnly(captured))captured=labDocument();
    return captured&&isCurrent(captured)?captured:null;
  }
  // Letters typed while the page waits for a redraw (just after undo) are kept and put in afterwards.
  let typedAhead="";
  // WORD-MAIN-001: a paper in its main file (a ZIP from Overleaf). Its blocks keep the author's own spelling.
  let rules:ReturnType<typeof readRules>|null=null, setup:string[]=[];
  /** WORD-REV-001: the main file of the paper (where `changes` is loaded), or null outside a paper. */
  let paperMain:string|null=null;
  const spelled=(block:ProjectedObject)=>(block as PaperBlock).layout&&rules?block as PaperBlock:null;
  function blockEdit(file:string,block:ProjectedObject,next:string,objects=false):{edit:Pick<PaperEdit,"from"|"to"|"expected"|"insert">;paper?:PaperEdit}{
    const paper=spelled(block);
    if(!paper)return {edit:inlinePatch(block.edit!.from,block.edit!.expected,next)};
    const edit=paperEdit(file,setup,paper,next,rules!,objects,mainText);
    return {edit,paper:edit};
  }
  // WORD-FILES-001: a paper in more files is one page. `work` is the page; only the open file has editors, the parts
  // of the others are cards that open their file when clicked. Opening saves the file that is left (project.ts).
  let work:Work|null=null, workRoot="", mainText:string|null=null, switching=false, failed="", drawn="";
  let mainDir:string|null=null, graphicPaths:string[]=[];
  type Goal={rel:string;index?:number;pos?:number;to?:number;from?:number;top?:number;text?:string};
  let goal:Goal|null=null;
  type PartCard={item:WorkItem;card:HTMLElement;view:WordView|null};
  let parts=new Map<string,{root:string;rules:string;text:string;cards:Map<number,PartCard>}>(), shownParts:PartCard[]=[];
  const workNow=()=>{const now=labDocument();return work&&now&&now.root===workRoot&&work.papers.has(now.rel)?work:null;};
  const otherTexts=()=>{const now=labDocument(), all=workNow();return all?[...all.texts].filter(([rel])=>rel!==now!.rel&&all.papers.has(rel)).map(([,text])=>text):[];};
  async function activate(next:Goal){
    if(switching||mode==="latex")return;
    switching=true;goal=next;failed="";
    ticket++;clearTimeout(timer);
    // From now on letters wait for the new place (typedAhead). The click took the focus out of the text,
    // so they go to a field that is not seen until the new place is ready.
    captured=null;
    catcher.focus({preventScroll:true});
    target=null;
    note.textContent="Otevírám "+next.rel+"…";
    try{
      await openFile(next.rel,true);
      if(labDocument()?.rel!==next.rel)throw Error("Soubor "+next.rel+" se nepodařilo otevřít.");
    }catch(e){goal=null;failed=String(e instanceof Error?e.message:e);}
    finally{switching=false;}
    schedule(true);
  }
  /** One part of a file that is not open: the same look, no editing. */
  function partCard(item:WorkItem):PartCard {
    const {run:{block,model}}=item;
    const card=document.createElement("article");
    card.className="lab-object lab-part";card.dataset.kind=block.kind;card.dataset.file=item.rel;
    card.title=item.rel;
    let shown:WordView|null=null;
    let details=false;
    const object=block.kind==="object"?decodeObject(block.text):null;
    const foreign=block.kind==="object"&&!object&&rules?decodeForeign(block.text,rules):null;
    if(model){
      const host=document.createElement("div");
      host.className="lab-word-text lab-structural";
      card.append(host);
      shown=mountWordView(host,model);
    }else if(object){
      renderObject(card,object,{replace:()=>false,root:()=>workRoot,note:()=>{}});
      for(const child of card.children)(child as HTMLElement).inert=true;
    }else if(foreign){
      renderForeign(card,foreign,{current:()=>block.text,replace:()=>false,rules:()=>rules!,root:()=>workRoot,mainDir:()=>mainDir,
        graphicsPaths:()=>graphicPaths,note:()=>{},readOnly:true});
      for(const child of card.children)(child as HTMLElement).inert=true;
    }else{
      const pre=document.createElement("pre");pre.textContent=block.text;
      const look=paperLook(block), chip=document.createElement("button");
      card.dataset.kind="opaque";
      card.dataset.word=look.kind==="hidden"?"comment":look.kind;
      card.classList.add("lab-paper-"+look.kind);
      paintChip(chip,look,item.why);
      details=detailsChip(chip,look.label);
      card.append(pre,chip);
    }
    const open=(pos?:number)=>void activate({rel:item.rel,index:item.index,text:item.run.block.text,pos,top:card.getBoundingClientRect().top});
    card.addEventListener("click",e=>{
      e.preventDefault();e.stopPropagation();
      if(dragged)return;
      const chosen=getSelection();
      if(chosen&&!chosen.isCollapsed&&card.contains(chosen.anchorNode))return;
      const pos=shown?.posAtCoords({left:e.clientX,top:e.clientY})?.pos;
      if(details){void editDocumentDetails({orElse:()=>open(pos)});return;}
      open(pos);
    },true);
    return {item,card,view:shown};
  }
  /** The thesis settings and its front pages are edited in the Údaje práce form. */
  function detailsChip(chip:HTMLButtonElement,label:string){
    if(label!=="Nastavení práce"&&!label.startsWith("Titulní list a prohlášení")&&!label.startsWith("Zadání a prohlášení"))return false;
    chip.title="Kliknutím upravíte údaje práce: název, autora, vedoucího, fakultu a PDF zadání";
    chip.classList.add("lab-paper-details");
    return true;
  }
  function paintChip(chip:HTMLButtonElement,look:ReturnType<typeof paperLook>,why?:string){
    chip.type="button";
    chip.className="lab-paper-chip";
    chip.replaceChildren(...(look.kind==="title"?[look.label]:["🔒 "+look.label]));
    const below=why??look.text;
    if(below){
      const text=document.createElement("span");text.className="lab-paper-text";text.textContent=below;chip.append(text);
    }
    chip.title="Zamčeno, v souboru se nemění · kliknutím otevřete místo v Hybrid režimu";
  }
  /** Parts of a file are kept between drawings as long as their text and the rules of reading it are the same. */
  function partOf(item:WorkItem,rulesKey:string):PartCard {
    const text=work!.texts.get(item.rel)!;
    let kept=parts.get(item.rel);
    if(!kept||kept.root!==workRoot||kept.rules!==rulesKey||kept.text!==text){
      for(const {view:old} of kept?.cards.values()??[])old?.destroy();
      parts.set(item.rel,kept={root:workRoot,rules:rulesKey,text,cards:new Map()});
    }
    let made=kept.cards.get(item.index);
    // Whether the line of another file stays closed can change with any other file.
    if(!made||made.item.why!==item.why){made?.view?.destroy();kept.cards.set(item.index,made=partCard(item));}
    return made;
  }
  function dropParts(keep:Set<string>){
    for(const [rel,kept] of parts)if(!keep.has(rel)){for(const {view:old} of kept.cards.values())old?.destroy();parts.delete(rel);}
  }
  // WORD-FILES-002: a selection by the mouse over parts of more files. Text can be edited only in one file, so while
  // such a selection is there nothing on the page is editable; it can be copied, and the first key or click ends it.
  let dragged=false, pressed:{x:number;y:number;card:Element|null;node:Node;offset:number}|null=null, pageSelect:{cells:[HTMLElement,string][]}|null=null;
  const cardAt=(node:Node|null)=>(node instanceof Element?node:node?.parentElement)?.closest("#lab-blocks>.lab-object")??null;
  const pointAt=(x:number,y:number)=>{
    const p=document.caretPositionFromPoint?.(x,y);
    if(p)return {node:p.offsetNode,offset:p.offset};
    const r=document.caretRangeFromPoint?.(x,y);
    return r?{node:r.startContainer,offset:r.startOffset}:null;
  };
  const fileOf=(card:Element|null)=>card instanceof HTMLElement?card.dataset.file??labDocument()?.rel:null;
  function startPageSelect(){
    for(const word of editors.values())word.editor.setProps({editable:()=>false});
    // Every other editable place (cells of tables, plaintext-only ones too), with the value it had.
    const cells:[HTMLElement,string][]=[...blocks.querySelectorAll<HTMLElement>("[contenteditable]:not([contenteditable=false])")].map(cell=>[cell,cell.contentEditable]);
    for(const [cell] of cells)cell.contentEditable="false";
    pageSelect={cells};blocks.dataset.pageSelect="";
  }
  function endPageSelect(collapse=false){
    if(!pageSelect)return;
    if(collapse){const s=getSelection();if(s?.focusNode)s.collapse(s.focusNode,s.focusOffset);}
    for(const word of editors.values())word.editor.setProps({editable:()=>true});
    for(const [cell,value] of pageSelect.cells)if(cell.isConnected)cell.contentEditable=value;
    pageSelect=null;delete blocks.dataset.pageSelect;
  }
  blocks.addEventListener("pointerdown",e=>{
    // A right click keeps the selection, its menu may copy it.
    if(e.button!==0)return;
    dragged=false;
    if(pageSelect){endPageSelect();getSelection()?.removeAllRanges();}
    const at=e.button===0&&!e.shiftKey?pointAt(e.clientX,e.clientY):null;
    pressed=at&&{x:e.clientX,y:e.clientY,card:cardAt(e.target as Node),...at};
  },true);
  blocks.addEventListener("pointermove",e=>{
    if(!pressed||!(e.buttons&1))return;
    if(Math.abs(e.clientX-pressed.x)+Math.abs(e.clientY-pressed.y)>4)dragged=true;
    const card=cardAt(document.elementFromPoint(e.clientX,e.clientY));
    if(!pageSelect&&(!card||card===pressed.card||fileOf(card)===fileOf(pressed.card)&&!card.classList.contains("lab-part")&&!pressed.card?.classList.contains("lab-part")))return;
    if(!work)return;
    if(!pageSelect)startPageSelect();
    const end=pointAt(e.clientX,e.clientY);
    if(end&&blocks.contains(end.node)){e.preventDefault();getSelection()?.setBaseAndExtent(pressed.node,pressed.offset,end.node,end.offset);}
  },true);
  document.addEventListener("pointerup",()=>{
    pressed=null;
    // A click ends with a collapsed selection: nothing to copy, the page is editable again.
    if(pageSelect&&getSelection()?.isCollapsed!==false)endPageSelect();
    setTimeout(()=>{dragged=false;},0);
  },true);
  blocks.addEventListener("copy",e=>{
    if(!pageSelect)return;
    e.preventDefault();e.stopPropagation();
    // Only the text of the paper: buttons of the page (Přejít na zdroj, locked places) are left out.
    const s=getSelection(), box=document.createElement("div");
    for(let i=0;s&&i<s.rangeCount;i++)box.append(s.getRangeAt(i).cloneContents());
    box.querySelectorAll("button,[role=button],[aria-hidden=true]").forEach(b=>b.remove());
    box.style.cssText="position:fixed;left:-99999px;top:0;white-space:pre-wrap";document.body.append(box);
    const text=box.innerText;box.remove();
    e.clipboardData?.setData("text/plain",text.replace(/[ \t]+\n/gu,"\n").replace(/\n{3,}/gu,"\n\n").trim());
    note.textContent="Zkopírováno.";
  },true);
  const onlyCopy="Výběr přes více souborů jde jen zkopírovat (Ctrl+C). Upravit jde text v jednom souboru.";
  document.addEventListener("keydown",e=>{
    if(!pageSelect)return;
    // Typing in a field of a dialog or of the toolbar ends the selection and goes on as usual.
    if(!(e.target instanceof Node)||!(blocks.contains(e.target)||e.target===document.body||e.target===document.documentElement)){endPageSelect(true);return;}
    const command=e.ctrlKey||e.metaKey, key=e.key.toLowerCase();
    if(command&&["c","insert"].includes(key)||["Control","Meta","Shift","Alt"].includes(e.key))return;
    const typed=!command&&!e.altKey&&(e.key.length===1||["Backspace","Delete","Enter","Tab"].includes(e.key));
    if(typed||command&&!e.altKey&&["x","v"].includes(key)||e.shiftKey&&!command&&["Delete","Insert"].includes(e.key)){
      e.preventDefault();e.stopPropagation();
      note.textContent=onlyCopy;
      return;
    }
    // Arrows and other shortcuts: the selection ends at the place where the mouse left it.
    endPageSelect(true);
  },true);
  // Buttons of the toolbar would change one file only; while the selection is there they wait.
  document.addEventListener("click",e=>{
    if(!pageSelect||!(e.target instanceof Element)||blocks.contains(e.target))return;
    if(!e.target.closest("button,[role=button],[role=menuitem],select"))return;
    e.preventDefault();e.stopImmediatePropagation();
    note.textContent=onlyCopy;
  },true);
  for(const type of ["paste","cut","beforeinput"])document.addEventListener(type,e=>{
    if(!pageSelect||e.target instanceof Node&&!blocks.contains(e.target)&&e.target!==document.body)return;
    e.preventDefault();e.stopImmediatePropagation();
    note.textContent=onlyCopy;
  },true);
  const paperNote=document.createElement("span");
  paperNote.id="lab-paper-share";paperNote.hidden=true;
  const catcher=document.createElement("textarea");
  catcher.id="lab-catcher";catcher.tabIndex=-1;catcher.setAttribute("aria-hidden","true");
  blocks.after(catcher);
  const early=(e:InputEvent)=>{
    if(captured||mode==="latex"||!(e.target===catcher||(e.target as Element).closest?.(".ProseMirror")))return;
    if(e.inputType==="insertText"&&e.data)typedAhead+=e.data;
    else if(e.inputType==="deleteContentBackward"&&typedAhead)typedAhead=typedAhead.slice(0,-1);
    else return;
    e.preventDefault();e.stopPropagation();
  };
  blocks.addEventListener("beforeinput",early,true);
  catcher.addEventListener("beforeinput",early);
  // Dead keys and input methods are written into the field first.
  catcher.addEventListener("input",()=>{
    if(!captured&&mode!=="latex")typedAhead+=catcher.value;
    else note.textContent="Klikněte nejdříve do textu.";
    catcher.value="";
  });
  function typeAhead(){
    const text=typedAhead.replace(/[\p{Cc}\u2028\u2029]+/gu," ");typedAhead="";
    if(document.activeElement===catcher)catcher.blur();
    if(!text)return;
    const word=current(), before=word?.editor.state.doc;
    word?.insertText(text);
    if(!word||word.editor.state.doc===before)note.textContent="Text „"+text+"“ se nepodařilo vložit. Napište ho prosím znovu.";
  }
  let bookmark:{ctx:HybridContext,index:number,anchor:number,head:number,scroll:number,sourcePos:number}|undefined;
  function formatting() {
    button("word-undo").disabled=!undoDepth(view.state);
    button("word-redo").disabled=!redoDepth(view.state);
    const word=active===null?undefined:editors.get(active);
    const state=word?.editor.state;
    for(const child of toolbar.querySelectorAll<HTMLButtonElement>("button[data-format]")){
      // Bold and italic also work on an empty selection (they apply to the next typed text).
      child.disabled=!state||(child.dataset.format==="clear"&&state.selection.empty&&!state.storedMarks?.length);
      const mark=state?.schema.marks[child.dataset.format!];
      if(mark&&state)child.setAttribute("aria-pressed",String(fullyMarked(state,mark)));
      else child.removeAttribute("aria-pressed");
    }
    const list=state?listAt(state):null;
    for(const child of toolbar.querySelectorAll<HTMLButtonElement>("button[data-list]")){
      child.disabled=!word?.structural;
      child.setAttribute("aria-pressed",String(list===child.dataset.list));
    }
    for(const child of toolbar.querySelectorAll<HTMLButtonElement>("button[data-level]"))child.disabled=!list;
    const block=word?.editor.state.selection.$head.parent;
    const level=block?.type.name==="heading"?block.attrs.level:0;
    for(const child of styleButtons){
      child.disabled=!word?.structural;
      child.setAttribute("aria-pressed",String(!!word&&Number(child.dataset.style)===level));
    }
    // Clipboard group: paste needs a cursor, cut and copy a selection.
    button("word-paste").disabled=!state;
    button("word-cut").disabled=button("word-copy").disabled=!state||state.selection.empty;
    button("word-break").disabled=!state||block?.type.name==="heading";
    // WORD-INSERT-001: the Insert tab works at the caret; footnotes and formulas never go into a heading.
    for(const id of ["wi-pagebreak","wi-table","wi-figure","wi-equation"])button(id).disabled=!state&&!target;
    button("wi-symbol").disabled=!state;
    button("wi-footnote").disabled=!state||block?.type.name==="heading"||(!word?.structural&&mapped[active??-1]?.block.kind==="heading");
    button("wr-link").disabled=button("wi-footnote").disabled;
    button("wr-goto").disabled=!refNear();
    const cite=citeProblem();
    button("wc-sources").disabled=!!cite;
    button("wc-cite").disabled=!!cite||button("wi-footnote").disabled;
    button("wc-cite").title=cite??"Vložit citaci zdroje k místu s kurzorem · \\cite";
    button("wc-sources").title=cite??"Přidat a upravit zdroje práce";
    // WORD-REV-001: comments and changes, only in a paper (a ZIP or a thesis made in the Lab).
    const found=state&&rules?reviewAt(state):null;
    button("wv-comment").disabled=!rules||button("wi-footnote").disabled;
    button("wv-comment").title=rules?"Komentář k vybranému textu, bez výběru u kurzoru · \\highlight, \\comment (balíček changes)":
      "Komentáře jdou psát v práci vložené ze ZIPu nebo založené v Labu.";
    button("wv-next").disabled=!rules||!blocks.querySelector(".lab-rev");
    button("wv-resolve").disabled=!(found&&(found.kind==="comment"||found.kind==="highlight"));
    button("wv-accept").disabled=button("wv-reject").disabled=!(found&&(found.kind==="added"||found.kind==="deleted"||found.kind==="replaced"));
    button("wv-accept-all").disabled=!rules||!/\\(?:added|deleted|replaced)(?![A-Za-z@])/u.test(captured?.source??"");
    // WORD-REV-002: the switch shows the project's setting; tracking itself follows it in every block.
    button("wv-track").setAttribute("aria-pressed",String(trackPrefs.on));
    button("wv-track").disabled=!rules||paperMain===null;
    syncTracker();
  }
  for(const child of toolbar.querySelectorAll<HTMLButtonElement>("button[data-format]")){
    child.onmousedown=e=>e.preventDefault();
    child.onclick=()=>{if(active!==null)editors.get(active)?.mark(child.dataset.format as FormatKind);formatting();};
  }
  for(const child of toolbar.querySelectorAll<HTMLButtonElement>("button[data-list],button[data-level]")){
    child.onmousedown=e=>e.preventDefault();
    child.onclick=()=>{
      const word=active===null?undefined:editors.get(active);
      if(!word)return;
      if(child.dataset.list)word.list(child.dataset.list as ListKind);
      else word.level(Number(child.dataset.level) as 1|-1);
      formatting();
    };
  }
  for(const child of styleButtons){
    child.onmousedown=e=>e.preventDefault();
    child.onclick=()=>{if(active!==null)editors.get(active)?.style(Number(child.dataset.style));formatting();};
  }
  const current=()=>active===null?undefined:editors.get(active);
  // ---- WORD-REV-001: the Revize tab. ----
  const problem=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/^Error: /u,"");
  /** A comment at the caret or on the selection, with the `changes` package and its author in the main file:
   *  the main file open here gets them in the same undo step; another main file is saved first (checked revision). */
  async function addComment(name:string,text:string):Promise<string|null>{
    const index=active, ctx=fresh();
    if(index===null||!editors.get(index)||!ctx)return "Klikněte nejdříve do textu, ke kterému patří komentář.";
    if(!rules||paperMain===null)return "Komentáře jdou psát v práci vložené ze ZIPu nebo založené v Labu.";
    const word=editors.get(index)!;
    let id=reviewId(name);
    try{commentTr(word.editor.state,id,text);}catch(e){return problem(e);}
    const edits:SourceEdit[]=[];
    let savedMain=false;
    try{
      if(paperMain===ctx.rel){
        id=reviewId(name,ctx.source);
        const setup=changesSetup(ctx.source,id,name);
        if(setup)edits.push(setup);
      }else{
        if(paperMain===sideFile)return "Hlavní soubor práce "+paperMain+" je otevřený vedle. Zavřete ho a zkuste to znovu.";
        const main=await invoke<{content:string;revision:string}>("read_document",{root:ctx.root,rel:paperMain});
        id=reviewId(name,main.content);
        const setup=changesSetup(main.content,id,name);
        if(setup){
          note.textContent="Doplňuji balíček changes do souboru "+paperMain+"…";
          await invoke("save_document",{root:ctx.root,rel:paperMain,content:main.content.slice(0,setup.from)+setup.insert+main.content.slice(setup.to),expectedRevision:main.revision});
          savedMain=true;
        }
      }
    }catch(e){return problem(e);}
    const now=fresh(), still=editors.get(index);
    if(now!==ctx||still!==word)return "Stránka se mezitím změnila. Balíček je připravený, komentář vložte znovu.";
    try{
      const tr=commentTr(word.editor.state,id,text);
      edits.push(blockEdit(ctx.source,mapped[index].block,word.sourceOf(tr.doc)).edit);
      caretTo={index,pos:tr.selection.to};
      if(!applyHybridEdits(ctx,edits)){caretTo=null;return "Komentář se nepodařilo vložit.";}
    }catch(e){caretTo=null;return problem(e);}
    note.textContent=edits.length>1?"Komentář vložen, hlavní soubor dostal balíček changes. Zpět vrátí obojí (Ctrl+Z).":
      savedMain?`Komentář vložen. Zpět (Ctrl+Z) vrátí komentář; balíček changes v ${paperMain} zůstane.`:"Komentář vložen. Zpět vrátí Ctrl+Z.";
    return null;
  }
  /** Accept, reject or resolve what is at the caret: one paragraph patch, one undo step. */
  function resolveHere(accept:boolean,comments:boolean):string|null{
    const word=current();
    const found=word?reviewAt(word.editor.state):null;
    const isComment=found?.kind==="comment"||found?.kind==="highlight";
    if(!word||!found||isComment!==comments)return comments?"U kurzoru není komentář.":"U kurzoru není sledovaná změna.";
    try{word.editor.dispatch(resolveReview(word.editor.state,found,accept));}catch(e){return problem(e);}
    word.editor.focus();
    note.textContent=(comments?"Komentář vyřešen.":accept?"Změna přijata.":"Změna odmítnuta.")+" Zpět vrátí Ctrl+Z.";
    formatting();
    return null;
  }
  function acceptAllHere():{count:number;apply:()=>string|null}|string{
    const ctx=fresh();
    if(!ctx||!rules)return "Stránka se mezitím změnila. Zkuste to znovu.";
    const edits=acceptAllEdits(ctx.source);
    if(!edits.length)return "V tomto souboru nejsou sledované změny.";
    return {count:edits.length,apply:()=>{
      try{if(fresh()!==ctx||!applyHybridEdits(ctx,edits))return "Stránka se mezitím změnila. Zkuste to znovu.";}catch(e){return problem(e);}
      note.textContent="Všechny sledované změny v souboru přijaty. Komentáře zůstaly. Zpět vrátí Ctrl+Z.";
      return null;
    }};
  }
  let lastReview:Element|null=null;
  function nextReview(){
    const all=[...blocks.querySelectorAll<HTMLElement>(".lab-rev")];
    if(!all.length){note.textContent="Na stránce nejsou komentáře ani změny.";return;}
    const anchor=getSelection()?.focusNode??null;
    let at=anchor?all.findIndex(el=>!el.contains(anchor)&&!!(anchor.compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING)):0;
    if(at<0)at=0;
    if(all[at]===lastReview)at=(at+1)%all.length;
    const found=all[at];lastReview=found;
    const entry=[...editors].find(([,w])=>w.editor.dom.contains(found));
    if(entry){
      const [index,word]=entry, doc=word.editor.state.doc, pos=word.editor.posAtDOM(found,0);
      const atom=found.dataset.source!==undefined?doc.nodeAt(pos):null;
      const selection=atom?.type===wordSchema.nodes.raw?NodeSelection.create(doc,pos):TextSelection.near(doc.resolve(Math.min(pos,doc.content.size)));
      word.editor.dispatch(word.editor.state.tr.setSelection(selection));
      word.editor.focus();active=index;target=null;
    }
    found.scrollIntoView({block:"center"});
    // An animation, not a class: a changed attribute on a mark inside the editor is read back by ProseMirror and drops the mark.
    found.animate([{outline:"3px solid #f0b429",outlineOffset:"3px"},{outline:"3px solid #f0b429",outlineOffset:"3px",offset:.8},{outline:"3px solid transparent",outlineOffset:"3px"}],{duration:1600});
    note.textContent=found.title||"Komentář nebo změna";
    formatting();
  }
  // WORD-REV-002: tracked changes while writing. On and off is the project's "Sledovat změny" (the same setting as in
  // LaTeX mode); in Word mode the author's id comes from the main file of the paper, prepared as for a comment.
  let trackAuthor:{root:string;main:string;id:string;name:string}|null=null, preparing=false, trackFailed="";
  // A message that must survive the redraw its own edit causes (the preamble of the open main file).
  let nextNote="";
  const takeNote=()=>{const text=nextNote;nextNote="";return text;};
  async function startTracking(name:string,auto=false):Promise<string|null>{
    const ctx=fresh();
    // Between an edit and its redraw the page is not ready: the automatic start just tries again later.
    if(auto&&!ctx)return null;
    if(!ctx||!rules||paperMain===null)return "Sledování změn jde zapnout v textu práce vložené ze ZIPu nebo založené v Labu.";
    const main=paperMain;
    let id:string, savedMain=false;
    try{
      if(main===ctx.rel){
        id=reviewId(name,ctx.source);
        const setup=changesSetup(ctx.source,id,name);
        if(setup&&!applyHybridEdits(ctx,[setup]))return "Balíček changes se nepodařilo doplnit.";
      }else{
        if(main===sideFile)return "Hlavní soubor práce "+main+" je otevřený vedle. Zavřete ho a zkuste to znovu.";
        const file=await invoke<{content:string;revision:string}>("read_document",{root:ctx.root,rel:main});
        id=reviewId(name,file.content);
        const setup=changesSetup(file.content,id,name);
        if(setup){
          await invoke("save_document",{root:ctx.root,rel:main,content:file.content.slice(0,setup.from)+setup.insert+file.content.slice(setup.to),expectedRevision:file.revision});
          savedMain=true;
        }
      }
    }catch(e){return problem(e);}
    trackAuthor={root:ctx.root,main,id,name};
    // The LaTeX editor (track.ts) marks with the same id the preamble defines, never initials of the profile ("Me").
    trackPrefs.author={id,name};
    if(!auto)document.dispatchEvent(new CustomEvent("word-track",{detail:true}));
    const said=`Sledování změn je zapnuté (${id}): psaní se ukládá jako přidaný text, mazání jako smazaný.`+
      (savedMain?` Soubor ${main} dostal balíček changes.`:"");
    // The preamble of the open main file redraws the page: the message is shown again after that redraw.
    note.textContent=said;if(main===ctx.rel)nextNote=said;
    formatting();
    return null;
  }
  function syncTracker(){
    if(mode==="latex"||!trackPrefs.on){setWordTracker(null);return;}
    if(!rules||paperMain===null){
      // The approved test copy: Word mode cannot track there, and it never writes untracked while tracking is on.
      setWordTracker({track:()=>{throw Error("Sledování změn tady funguje jen v LaTeX režimu. Přepněte do LaTeX režimu, nebo sledování vypněte.");},marks:()=>"refuse"});
      return;
    }
    const ctx=captured??labDocument();
    // Ctrl+Z may take the preamble lines back: then the author is prepared again before anything is tracked.
    if(trackAuthor&&ctx&&trackAuthor.main===ctx.rel&&ctx.root===trackAuthor.root){
      try{if(changesSetup(ctx.source,trackAuthor.id,trackAuthor.name))trackAuthor=null;}catch{trackAuthor=null;}
      if(!trackAuthor)trackPrefs.author=null;
    }
    if(trackAuthor&&ctx&&trackAuthor.root===ctx.root&&trackAuthor.main===paperMain){
      const id=trackAuthor.id;
      setWordTracker({track:(state,tr)=>trackTr(state,tr,id),marks:state=>trackedMarks(state,id)});
      return;
    }
    const name=profile.name.trim(), key=(ctx?.root??"")+"|"+paperMain;
    // Until the author is ready nothing is written untracked.
    setWordTracker({track:()=>{throw Error(trackFailed===key?"Sledování změn se nepodařilo připravit. Vypněte ho a zapněte znovu (karta Revize).":
      name?"Připravuji sledování změn…":"Sledování změn je zapnuté, ale chybí jméno autora. Klikněte v kartě Revize na Sledovat změny.");},marks:()=>null});
    if(name&&ctx&&!preparing&&trackFailed!==key){
      preparing=true;
      // Not from inside a redraw (formatting() runs during one): the preamble edit comes after it.
      void new Promise(done=>setTimeout(done,0)).then(()=>startTracking(name,true)).then(message=>{if(message){trackFailed=key;note.textContent=message;}}).finally(()=>{preparing=false;formatting();});
    }
  }
  function trackOff(){
    document.dispatchEvent(new CustomEvent("word-track",{detail:false}));
    setWordTracker(null);trackFailed="";trackPrefs.author=null;
    note.textContent="Sledování změn je vypnuté. Co je už označené, zůstává.";
    formatting();
  }
  initWordReview({comment:addComment,resolve:resolveHere,acceptAll:acceptAllHere,next:nextReview,
    note:message=>{note.textContent=message;},enabled:()=>!!rules&&active!==null,
    track:name=>startTracking(name),trackOff,tracking:()=>trackPrefs.on&&!!trackAuthor});
  // WORD-INSERT-001: a block object (table, figure, equation, page break) is one source line put at the caret.
  // In a paragraph group the paragraph is split there; otherwise the line follows the block. One undo step.
  let focusAt:number|null=null, tearing=false;
  function insertBlock(line:string){
    if(trackPrefs.on&&mode!=="latex"){note.textContent="Při sledování změn se tabulky, obrázky a rovnice nevkládají. Vypněte sledování (karta Revize), vložte je a sledování zapněte.";return false;}
    if(active===null&&target)return insertAfter(target,line);
    const word=current(), entry=active===null?undefined:mapped[active];
    if(!word||!entry?.block.edit||!captured||!fresh()){note.textContent="Klikněte nejdříve do textu, kam se má vkládat.";return false;}
    const span=entry.block.edit;
    let edit, start:number;
    try{
      if(word.structural){
        const {before,after}=word.split();
        const part=(nodes:PMNode[])=>nodes.length?encodeGroup(wordSchema.node("doc",null,nodes)):"";
        const head=part(before), tail=part(after);
        const made=blockEdit(captured.source,entry.block,[head,line,tail].filter(Boolean).join("\n\n"),true);
        edit=made.edit;
        start=(made.paper?.start??span.from)+(made.paper?made.paper.layout.pieces.slice(0,head?head.length+2:0).join("").length:head?head.length+2:0);
      }else{
        const at=entry.block.anchor.to;
        if(spelled(entry.block))throw Error("Sem objekt vložit nejde.");
        edit={from:at,to:at,expected:"",insert:"\n\n"+line};
        start=at+2;
      }
      if(!applyHybridEdit(captured,edit,false))return false;
    }catch(e){note.textContent=String(e instanceof Error?e.message:e);return false;}
    focusAt=start;
    return true;
  }
  /** Finds an object's line in the current source: at its place, else by its exact text if that occurs once. */
  function locate(block:ProjectedObject){
    const ctx=fresh()??labDocument();
    if(!ctx||!block.edit)return null;
    const old=block.edit.expected;
    let at=block.edit.from;
    if(ctx.source.slice(at,at+old.length)!==old){
      at=ctx.source.indexOf(old);
      if(at<0||ctx.source.indexOf(old,at+1)>=0)return null;
    }
    return {ctx,at,old};
  }
  /** The caret is in a cell or caption: its text is written first (its own undo step), then the line follows the object. */
  function insertAfter(block:ProjectedObject,line:string){
    const focused=document.activeElement;
    if(focused instanceof HTMLElement&&blocks.contains(focused))focused.blur();
    const found=locate(block);
    if(!found){note.textContent="Zastaralý vizuální model. Počkejte na aktualizaci.";return false;}
    const at=found.at+found.old.length;
    try{
      const near=rules&&/^[ \t]*\n[ \t]*\S/u.test(found.ctx.source.slice(at))?"\n":"";
      if(!applyHybridEdit(found.ctx,{from:at,to:at,expected:"",insert:"\n\n"+line+near},false))return false;
    }catch(e){note.textContent=String(e instanceof Error?e.message:e);return false;}
    focusAt=at+2;
    return true;
  }
  /** Replaces (or with "" removes) an object's line; removing also drops one blank-line gap. */
  function replaceObject(block:ProjectedObject,line:string){
    // An edit right after another one (caption after a cell) may arrive before the page is drawn again:
    // the object is then found by its exact line in the current source, if that line occurs exactly once.
    if(tearing)return false;
    const found=locate(block);
    if(!found){note.textContent="Zastaralý vizuální model. Počkejte na aktualizaci.";return false;}
    const {ctx,at,old}=found, src=ctx.source;
    let edit;
    if(line)edit=inlinePatch(at,old,line);
    else{
      const from=at, to=at+old.length;
      let a=from,b=to;
      while(a>0&&/[ \t\r\n]/.test(src[a-1]))a--;
      while(b<src.length&&/[ \t\r\n]/.test(src[b]))b++;
      const gapBefore=src.slice(a,from), gapAfter=src.slice(to,b);
      const lines=(s:string)=>(s.match(/\n/g)||[]).length;
      const keep=a===0||b===src.length?"":lines(gapAfter)>lines(gapBefore)?gapAfter:gapBefore;
      edit={from:a,to:b,expected:src.slice(a,b),insert:keep};
    }
    try{
      if(applyHybridEdit(ctx,edit,false)){
        note.textContent=line?"Změna je ve zdroji. Uložte ji přes Ctrl+S.":"Objekt odstraněn. Zpět vrátí Ctrl+Z.";
        // The card stays until the page is drawn again; a further edit of it must find the new line.
        if(line)block.edit=block.anchor={from:at,to:at+line.length,expected:line};
        else if(target){target=null;formatting();}
        return true;
      }
    }catch(e){note.textContent=String(e instanceof Error?e.message:e);}
    return false;
  }
  /** WORD-UNLOCK-001: a figure, table or formula of the author with one place changed; the whole file is checked. */
  function replaceForeign(block:ProjectedObject,next:string){
    if(tearing)return false;
    const found=locate(block);
    if(!found){note.textContent="Zastaralý vizuální model. Počkejte na aktualizaci.";return false;}
    try{
      const span={from:found.at,to:found.at+found.old.length,expected:found.old};
      const edit=objectEdit(found.ctx.source,setup,{...block,anchor:span,edit:span} as PaperBlock,next,mainText);
      if(applyHybridEdit(found.ctx,edit,false)){
        note.textContent="Změna je ve zdroji. Uložte ji přes Ctrl+S.";
        block.edit=block.anchor={from:found.at,to:found.at+next.length,expected:next};
        return true;
      }
    }catch(e){note.textContent=String(e instanceof Error?e.message:e);}
    return false;
  }
  const foreignHost=(block:ProjectedObject):ForeignHost=>({current:()=>block.edit!.expected,replace:next=>replaceForeign(block,next),rules:()=>rules!,
    root:()=>captured?.root??null,mainDir:()=>mainDir,graphicsPaths:()=>graphicPaths,note:message=>{note.textContent=message;}});
  initWordInsert({current,inObject:()=>active===null&&!!target,insertBlock,note:message=>{note.textContent=message;},root:()=>captured?.root??null});
  // WORD-REF-001: cross-references. Targets and numbers are read from the source after every change.
  let targets:Target[]=[], refFrame=0, caretTo:{index:number;pos:number}|null=null;
  function refreshRefs(now=false){
    cancelAnimationFrame(refFrame);
    const run=()=>{
      const source=labDocument()?.source??"";
      const root=labDocument()?.root??null;
      const all=workNow(), own=labDocument()?.rel??null, wanted=all?.main??own;
      if(root!==numbersOf||wanted!==numbersRel){numbersOf=root;numbersRel=wanted;numbersOwn=own;aux=null;auxFresh=false;void loadNumbers(false);}
      // Another file of the same paper: the numbers stay, only the labels of the other files are read again.
      else if(own!==numbersOwn){numbersOwn=own;void loadNumbers(auxFresh);}
      if(sourcesOf!==sourcesWanted())void loadSources();
      targets=applyNumbers(all&&own?workTargets(all,own,source):scanTargets(source).filter(t=>!t.foreign||mapped.some(({block})=>block.kind==="object"&&block.edit?.from===t.from)),aux);
      const state=numberState();
      setTargets(targets,blocks,source,aux,state);
      paintCites(blocks,aux?.cites??null,state);
      countMissing(blocks);
      // WORD-MAIN-001: references of the author's own naming show the number of the last compile, if there is one.
      const known=new Map(aux?.labels??[]);
      for(const el of blocks.querySelectorAll<HTMLElement>("[data-raw-ref]"))
        el.textContent=el.dataset.source!.startsWith("\\page")?el.dataset.rawRef!:known.get(el.dataset.rawRef!)??el.dataset.rawRef!;
      if(fresh())for(const {element,block} of mapped){
        const found=block.kind==="object"&&targets.find(t=>!t.rel&&t.from===block.edit?.from);
        if(found)paintNumber(element,found.number);
      }
      for(const {item,card} of shownParts){
        const found=item.run.block.kind==="object"&&targets.find(t=>t.rel===item.rel&&t.from===item.run.block.anchor.from);
        if(found)paintNumber(card,found.number);
      }
      // WORD-UNLOCK-002: the rows of align and gather of the author, numbered by their labels.
      paintRows(blocks,label=>known.get(label)??null,state);
      document.dispatchEvent(new CustomEvent("word-numbers",{detail:state}));
    };
    if(now)run();else refFrame=requestAnimationFrame(run);
  }
  // WORD-NUM-001: the numbers the template gave in the last finished compile. Nothing is counted here.
  let aux:AuxNumbers|null=null, auxFresh=false, numbersOf:string|null=null, numbersRel:string|null=null, numbersOwn:string|null=null, numbersTicket=0;
  const numberState=():NumberState=>!aux?.known?"none":auxFresh&&freshness.dataset.state==="current"?"current":"old";
  async function loadNumbers(compiled:boolean){
    const root=labDocument()?.root, ticket=++numbersTicket;
    if(!root||!numbersRel)return;
    try{
      const next=await invoke<AuxNumbers>("lab_numbers",{root,rel:numbersRel,own:numbersOwn});
      if(ticket!==numbersTicket||labDocument()?.root!==root)return;
      // After a compile that failed there is nothing to read: the numbers of the last good one stay.
      if(next.known){aux=next;auxFresh=compiled;}
      else aux=aux?.known?{...aux,elsewhere:next.elsewhere}:next;
    }catch{ if(ticket===numbersTicket&&!aux?.known)aux=null; }
    refreshRefs();
  }
  const pdfPane=document.getElementById("pdf-pane");
  if(pdfPane)new MutationObserver(()=>{
    if(pdfPane.getAttribute("aria-busy")==="true")auxFresh=false;
    else void loadNumbers(freshness.dataset.state==="current");
  }).observe(pdfPane,{attributes:true,attributeFilter:["aria-busy"]});
  new MutationObserver(()=>refreshRefs()).observe(freshness,{attributes:true,attributeFilter:["data-state"]});
  // WORD-CITE-001: the sources of the paper (.bib). What the paper uses is read from its own settings.
  let citing:CiteSetup=NO_SETUP, sourcesOf="", sourcesTicket=0;
  const sourcesWanted=()=>[labDocument()?.root??"",citing.numeric,...citing.files].join("|");
  async function loadSources(){
    const root=labDocument()?.root, how=citing, ticket=++sourcesTicket;
    sourcesOf=sourcesWanted();
    if(!root){forgetSources();formatting();return;}
    let files:SourceFile[]=[];
    if(how.files.length)try{files=await invoke<SourceFile[]>("lab_sources",{root,files:how.files});}
    catch(e){files=how.files.map(rel=>({rel,text:"",revision:"",problem:String(e)}));}
    if(ticket!==sourcesTicket)return;
    setSources(files,how,root);
    refreshRefs(true);formatting();
  }
  /** A citation is one source change and one undo step. */
  function insertCite(keys:string[],note_:string,at?:CiteClick):string|null {
    const index=at?[...editors].find(([,w])=>w.editor===at.editor)?.[0]:active??undefined;
    const word=index===undefined?undefined:editors.get(index);
    const ctx=fresh();
    let range=at?at.range():undefined;
    if(index===undefined||!word||!ctx||range===null)return "Stránka se mezitím změnila. Zkuste to znovu.";
    try{
      const cite:Cite={command:at?.cite.command??usualCommand([ctx.source,...otherTexts()].join("\n"),citeSetupNow().command),keys:keys.join(","),note:note_,tie:at?.cite.tie??false};
      if(!at){
        // After a word the citation is tied to it: a space before the caret becomes the non-breaking one.
        const {state}=word.editor, {from,to}=state.selection, before=state.doc.resolve(from).nodeBefore;
        const text=before?.isText?before.text!:"";
        if(text.endsWith(" ")&&text.trim()&&!before!.marks.length){range={from:from-1,to};cite.tie=true;}
        else cite.tie=!!before&&before.type!==wordSchema.nodes.hard_break&&!/[\s\u00a0([{„‚“"'\u2013\u2014/-]$/u.test(text);
      }else if(at.cite.keys.split(",").map(k=>k.trim()).join()===cite.keys)cite.keys=at.cite.keys;
      const {source,pos}=word.withAtom(wordSchema.nodes.cite.create(cite),range);
      caretTo={index,pos};
      if(!applyHybridEdit(ctx,blockEdit(ctx.source,mapped[index].block,source).edit)){caretTo=null;return null;}
      note.textContent="Citace vložena. Zpět vrátí Ctrl+Z.";
      return null;
    }catch(e){caretTo=null;return String(e instanceof Error?e.message:e);}
  }
  initWordSources({blocks,root:()=>labDocument()?.root??null,editing:()=>labDocument()?.rel??null,note:message=>{note.textContent=message;},reload:loadSources,
    cited:()=>new Set([labDocument()?.source??"",...otherTexts()].flatMap(text=>[...scanCites(stripComments(text))])),
    open:at=>{
      if(!at&&!current()){note.textContent="Klikněte nejdříve do textu, kam má citace přijít.";return;}
      const where=labDocument(), same=()=>labDocument()?.root===where?.root&&labDocument()?.rel===where?.rel;
      void loadSources().then(()=>{
        if(!same())return;
        const problem=citeProblem();
        if(problem){note.textContent=problem;return;}
        const keys=at?citeKeys(at.cite.keys)??[]:[];
        sourcesDialog({keys,note:at?.cite.note??"",search:"",command:at?.cite.command??usualCommand([labDocument()?.source??"",...otherTexts()].join("\n"),citeSetupNow().command)},{changing:!!at,done:(next,text)=>same()?insertCite(next,text,at):"Mezitím jste otevřeli jiný dokument."});
      });
    }});
  /** The reference right next to the caret. */
  function refNear():string|null {
    const $head=current()?.editor.state.selection.$head;
    const node=[$head?.nodeBefore,$head?.nodeAfter].find(n=>n?.type===wordSchema.nodes.ref);
    return node?node.attrs.id as string:null;
  }
  function goTo(id:string){
    refreshRefs(true);
    const found=targets.find(t=>t.id===id);
    if(found?.rel){void activate({rel:found.rel,from:found.from});return;}
    const shown=found&&fresh()?showSource(found.from):null;
    if(!shown){
      note.textContent=aux?.elsewhere.includes(id)?"Cíl odkazu je v jiném souboru práce.":otherLabels(labDocument()?.source??"").includes(id)?
        "Cíl odkazu je v chráněném LaTeXu.":"Cíl odkazu chybí. Změňte odkaz, nebo ho odstraňte.";
      return;
    }
    shown.classList.add("lab-flash");
    setTimeout(()=>shown.classList.remove("lab-flash"),1600);
  }
  /** The reference and, when needed, the label of its target are one source change and one undo step. */
  /** In a paper: only what the page shows as a heading or an object, and no heading that its author labelled on the next line. */
  const usable=(t:Target,source:string)=>!rules||!!t.rel||
    (isPaperTarget(mapped.map(m=>m.block),t.from)&&(!!t.id||!/^\s*\\label\s*\{/u.test(source.slice(t.from+t.line.length))));
  function insertRef(choice:Target,form:RefForm,at?:RefClick):string|null {
    const index=at?[...editors].find(([,w])=>w.editor===at.editor)?.[0]:active??undefined;
    const word=index===undefined?undefined:editors.get(index), span=index===undefined?null:mapped[index]?.block.edit;
    const ctx=fresh(), range=at?at.range():undefined;
    if(index===undefined||!word||!span||!ctx||range===null)return "Stránka se mezitím změnila. Zkuste to znovu.";
    const found=choice.rel?workNow()?.items.some(i=>i.rel===choice.rel)?choice:undefined:scanTargets(ctx.source).find(t=>t.from===choice.from&&t.line===choice.line);
    if(!found||!usable(found,ctx.source))return "Cíl se mezitím změnil. Zkuste to znovu.";
    if(found.rel&&!found.id){void labelElsewhere(found,form,at);return null;}
    try{
      const id=found.id??newLabel(found,ctx.source,aux?.elsewhere);
      const inside=!found.id&&found.kind==="heading"&&word.structural&&found.from>=span.from&&found.from<span.to;
      const own=index===undefined?null:spelled(mapped[index].block);
      const nth=inside&&own?headingsBefore(own,found.from):inside?scanTargets(ctx.source).filter(t=>t.kind==="heading"&&t.from>=span.from&&t.from<found.from).length:0;
      const {source,pos}=word.withAtom(wordSchema.nodes.ref.create({id,form}),range,inside?{nth,label:id}:undefined);
      const edits:SourceEdit[]=[blockEdit(ctx.source,mapped[index].block,source).edit];
      if(!found.id&&!inside)edits.push(inlinePatch(found.from,found.line,withLabel(found,id)));
      caretTo={index,pos};
      if(!applyHybridEdits(ctx,edits)){caretTo=null;return null;}
      note.textContent="Odkaz vložen. Zpět vrátí Ctrl+Z.";
      return null;
    }catch(e){caretTo=null;return String(e instanceof Error?e.message:e);}
  }
  /** WORD-FILES-002: the target is in another file and has no label yet. That file gets the label first (one line,
   *  checked against the disk), then the reference is put here. Undo takes back the reference, the label stays. */
  async function labelElsewhere(found:Target,form:RefForm,at?:RefClick){
    const all=workNow(), ctx=fresh();
    if(!all||!ctx||!found.rel)return;
    if(found.rel===sideFile){note.textContent="Soubor "+found.rel+" je otevřený vedle. Zavřete ho a zkuste to znovu.";return;}
    try{
      const id=newLabel(found,[...all.texts.values()].join("\n"),aux?.elsewhere);
      note.textContent="Přidávám značku do souboru "+found.rel+"…";
      const text=all.texts.get(found.rel)??"", index=text.slice(0,found.from).split("\n").length-1;
      await invoke("lab_label",{root:ctx.root,rel:found.rel,index,line:found.line,labelled:withLabel(found,id)});
      const message=fresh()===ctx?insertRef({...found,id},form,at):"Stránka se mezitím změnila. Značka je v souboru, odkaz vložte znovu.";
      note.textContent=message??"Odkaz vložen, cíl v souboru "+found.rel+" dostal značku. Zpět vrátí odkaz, značka zůstane.";
    }catch(e){note.textContent=String(e instanceof Error?e.message:e);}
    // The other file changed: the page and the list of targets are read again.
    schedule(true);
  }
  function openRefDialog(at?:RefClick){
    const word=at?[...editors.values()].find(w=>w.editor===at.editor):current();
    if(!word){note.textContent="Klikněte nejdříve do textu, kam má odkaz přijít.";return;}
    refreshRefs(true);
    const {state}=word.editor, $from=state.doc.resolve(at?.range()?.from??state.selection.from);
    const before=$from.parent.textBetween(0,$from.parentOffset," ",leaf=>
      leaf.type===wordSchema.nodes.ref?shownRef(leaf.attrs.id,leaf.attrs.form):leaf.type===wordSchema.nodes.cite?(leaf.attrs.tie?" ":"")+citeLabel(leaf.attrs as Cite):leaf.type===wordSchema.nodes.math?"…":leaf.isText?"":" ");
    const ctx=fresh();
    refDialog(ctx?targets.filter(t=>usable(t,ctx.source)):targets,{before,current:at?{id:at.id,form:at.form}:null},(choice,form)=>insertRef(choice,form,at));
  }
  initWordRefs({blocks,open:openRefDialog,goTo,near:refNear,scrollTo:el=>{
    panel.scrollTop+=el.getBoundingClientRect().top-panel.getBoundingClientRect().top-panel.clientHeight*0.4;
  }});
  // Footnotes are numbered in text order and listed at the bottom of the page, like Word's print layout.
  const footList=document.querySelector<HTMLOListElement>("#lab-footnotes")!;
  let footFrame=0;
  function listFootnotes(){
    cancelAnimationFrame(footFrame);
    footFrame=requestAnimationFrame(()=>{
      const marks=Array.from(blocks.querySelectorAll<HTMLElement>("sup.lab-fn"));
      footList.replaceChildren(...marks.map(mark=>Object.assign(document.createElement("li"),{textContent:mark.dataset.text??""})));
      footList.hidden=!marks.length;
    });
  }
  new MutationObserver(listFootnotes).observe(blocks,{childList:true,subtree:true,attributes:true,attributeFilter:["data-text"]});
  for(const id of ["word-paste","word-cut","word-copy","word-break","word-find-next"])
    button(id).onmousedown=e=>e.preventDefault();
  button("word-break").onclick=()=>{current()?.lineBreak();formatting();};
  // Cut and copy go through the editor's own clipboard handlers, so a cut is one undo step like Ctrl+X.
  for(const [id,command] of [["word-cut","cut"],["word-copy","copy"]] as const)
    button(id).onclick=()=>{
      const word=current();if(!word)return;
      word.editor.focus();
      if(!document.execCommand(command))note.textContent="Schránku se nepodařilo použít. Zkuste Ctrl+"+(command==="cut"?"X.":"C.");
      formatting();
    };
  // Paste button: WebView2 gives scripts only the plain text (through the clipboard plugin); reading
  // text/html from a button would need a new dependency, so formatted paste from Word stays on Ctrl+V.
  button("word-paste").onclick=async()=>{
    const word=current();if(!word)return;
    const plain=await readText().catch(()=>"");
    if(!plain){note.textContent="Schránka neobsahuje text.";return;}
    word.paste(plain,null);
    note.textContent="Vloženo jako text. Formátování z Wordu nebo webu zachová Ctrl+V.";
    formatting();
  };
  // Find: searches the editable text of all blocks in document order; protected blocks are not searched.
  const findInput=document.querySelector<HTMLInputElement>("#word-find")!;
  const findCount=document.getElementById("word-find-count")!;
  type Hit=FindMatch&{word:WordBlock|null;part:PartCard|null};
  let found:Hit[]=[], foundAt=-1;
  function runFind(step:boolean){
    const query=findInput.value;
    const own=[...editors.entries()].map(([index,word])=>({at:mapped[index].element,word,part:null as PartCard|null,doc:word.editor.state.doc}));
    const others=shownParts.filter(p=>p.view).map(part=>({at:part.card,word:null as WordBlock|null,part:part as PartCard|null,doc:part.view!.state.doc}));
    const ordered=[...own,...others].sort((a,b)=>a.at.compareDocumentPosition(b.at)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1);
    found=query?ordered.flatMap(({word,part,doc})=>findMatches(doc,query).map(m=>({...m,word,part}))):[];
    if(!found.length){foundAt=-1;findCount.textContent=query?"Nenalezeno":"";return;}
    foundAt=step?(foundAt+1)%found.length:0;
    const hit=found[foundAt], shown=hit.word?.editor??hit.part!.view!;
    if(hit.word)shown.dispatch(shown.state.tr.setSelection(TextSelection.create(shown.state.doc,hit.from,hit.to)).scrollIntoView());
    // The cursor stays in the search box (Enter = next match), so the match is highlighted, not focused.
    highlight(shown,hit);
    findCount.textContent=`${foundAt+1} z ${found.length}`;
    formatting();
  }
  type Highlights={set(name:string,value:unknown):void;delete(name:string):void};
  const highlights=(globalThis.CSS as unknown as {highlights?:Highlights}|undefined)?.highlights;
  const HighlightType=(globalThis as unknown as {Highlight?:new(...r:Range[])=>unknown}).Highlight;
  function highlight(shown:WordView|null,hit?:FindMatch){
    if(!highlights||!HighlightType)return;
    if(!shown||!hit){highlights.delete("lab-find");return;}
    const a=shown.domAtPos(hit.from), b=shown.domAtPos(hit.to);
    const range=document.createRange();range.setStart(a.node,a.offset);range.setEnd(b.node,b.offset);
    highlights.set("lab-find",new HighlightType(range));
    // Keep the match below the sticky ribbon.
    const box=range.getBoundingClientRect(), area=panel.getBoundingClientRect(), top=toolbar.getBoundingClientRect().bottom;
    if(box.top<top+8||box.bottom>area.bottom-20)panel.scrollTop+=box.top-top-(area.bottom-top)*0.35;
  }
  findInput.oninput=()=>{foundAt=-1;findCount.textContent="";highlight(null);};
  findInput.onkeydown=e=>{
    if(e.key==="Enter"){e.preventDefault();runFind(foundAt>=0);}
    // Escape returns to the text with the match selected, like closing the find box in Word.
    if(e.key==="Escape"&&foundAt>=0){
      e.preventDefault();highlight(null);
      const hit=found[foundAt], word=hit.word;
      if(hit.part)void activate({rel:hit.part.item.rel,index:hit.part.item.index,text:hit.part.item.run.block.text,pos:hit.from,to:hit.to,top:hit.part.card.getBoundingClientRect().top});
      if(!word||![...editors.values()].includes(word))return;
      word.editor.focus();
      word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.create(word.editor.state.doc,hit.from,hit.to)));
      formatting();
    }
  };
  findInput.onblur=()=>setTimeout(()=>{if(document.activeElement!==findInput)highlight(null);},0);
  button("word-find-next").onclick=()=>{runFind(foundAt>=0);findInput.focus();};
  document.addEventListener("keydown",e=>{
    if(mode==="latex"||!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=="f"||e.shiftKey||e.altKey)return;
    e.preventDefault();e.stopPropagation();findInput.focus();findInput.select();
  },true);
  toolbar.querySelector<HTMLButtonElement>("#word-undo")!.onclick=()=>undo(view);
  toolbar.querySelector<HTMLButtonElement>("#word-redo")!.onclick=()=>redo(view);
  // WORD-HINT-001: a project Word mode does not open gets an explanation and the way back to LaTeX,
  // and the mode buttons say it (title, dimmed) as soon as the project is opened.
  const refusalBox=document.getElementById("lab-refusal")!;
  function markModes(why:Refusal|null){
    for(const b of buttons)if(b.dataset.mode!=="latex"){
      b.classList.toggle("lab-mode-no",!!why);
      if(why)b.title=why.short;else b.removeAttribute("title");
    }
  }
  function showError(e:unknown){
    const text=String(e instanceof Error?e.message:e), why=wordRefusal(text);
    refusalBox.hidden=!why;
    if(!why){note.textContent=text;return;}
    note.textContent="";
    document.getElementById("lab-refusal-title")!.textContent=why.title;
    document.getElementById("lab-refusal-text")!.textContent=why.text;
    markModes(why);
  }
  button("lab-refusal-latex").onclick=()=>switchMode("latex");
  let supportAsk=0;
  document.addEventListener("project-root",event=>{
    const root=(event as CustomEvent<string|null>).detail, ask=++supportAsk;
    markModes(null);
    if(root)invoke("lab_word_support",{root}).catch(e=>{if(ask===supportAsk)markModes(wordRefusal(String(e)));});
  });
  function clear(){
    refusalBox.hidden=true;
    endPageSelect();
    if(png){URL.revokeObjectURL(png);png="";}
    paperNote.hidden=true;
    for(const word of editors.values()) word.editor.destroy();
    // Removing a focused table cell or caption fires blur; that is not an edit by the author.
    tearing=true;
    try{editors.clear();active=null;formatting();blocks.replaceChildren();mapped=[];shownParts=[];found=[];foundAt=-1;}finally{tearing=false;}
  }
  function selectFromSource() {
    if(!fresh()) return;
    const pos=view.state.selection.main.head;
    for(const entry of mapped) {
      entry.element.toggleAttribute("data-selected",pos>=entry.block.anchor.from&&pos<entry.block.anchor.to);
    }
  }
  function jump(ctx:HybridContext,anchor:Anchor){
    if(!isCurrent(ctx) || ctx.source.slice(anchor.from,anchor.to)!==anchor.expected) return;
    if(mode==="word") switchMode("hybrid");
    view.dispatch({selection:{anchor:anchor.from,head:anchor.to},
      effects:EditorView.scrollIntoView(anchor.from,{y:"center"})});
    view.focus();
  }
  function render(ctx:HybridContext, data:Projection) {
    // A place in the page that was drawn belongs to its file.
    const now=ctx.root+"\0"+ctx.rel, moved=drawn!==now, onPage=moved&&workRoot===ctx.root&&!!work?.items.some(i=>i.rel===ctx.rel);drawn=now;
    if(moved){focusAt=null;caretTo=null;target=null;}
    const field=!moved&&blocks.contains(document.activeElement)?document.activeElement!.closest(".lab-object[data-object]"):null;
    const cards=()=>[...blocks.querySelectorAll<HTMLElement>(".lab-object[data-object]")];
    const kept=field&&rememberField(field), keptAt=field?cards().indexOf(field as HTMLElement):-1;
    const keptOf=field?cards().map(c=>c.dataset.object).join():"";
    const focused=active===null?undefined:editors.get(active);
    const restore=!moved&&focused?.editor.hasFocus() ? {index:active!,selection:focused.editor.state.selection,doc:focused.editor.state.doc} : undefined;
    clear();
    setThesis(data.thesis);
    setPaper(!!data.paper);setImportedLists(!!data.paper);
    setup=data.setup??[];
    mainText=data.paper&&data.main?data.main.text.replace(/\r\n?/gu,"\n"):null;
    rules=data.paper?readRules(ctx.source,setup,mainText):null;
    citing=!data.paper?data.thesis?THESIS_SETUP:NO_SETUP:
      mainText===null?citeSetup(ctx.source,setup):citeSetup(mainText,[...setup.filter(t=>t!==data.main!.text),ctx.source]);
    workRoot=ctx.root;
    // WORD-UNLOCK-001: TeX looks for the pictures of the author from the folder of the main file.
    const mainRel=data.paper?(data.main?.rel??ctx.rel):null;
    paperMain=mainRel;
    mainDir=mainRel===null?null:mainRel.includes("/")?mainRel.slice(0,mainRel.lastIndexOf("/")):"";
    graphicPaths=data.paper?graphicsPathsOf(mainText??ctx.source):[];
    work=data.paper&&(data.main||data.files?.length)?assemble(data.main??{rel:ctx.rel,text:ctx.source},data.files??[],{rel:ctx.rel,text:ctx.source},rules!,setup):null;
    const own=work?work.papers.get(ctx.rel):data.paper?readPaper(ctx.source,setup):null;
    const paper=own&&{...own,...(work?workShare(work):{})};
    const items:WorkItem[]|null=work?work.items:paper?paper.runs.map((run,index)=>({rel:ctx.rel,index,run})):null;
    dropParts(new Set(work?.items.map(i=>i.rel).filter(rel=>rel!==ctx.rel)));
    if(data.paper&&!items!.some(i=>i.rel===ctx.rel)){
      // A file the paper reads, but not as a part of its text (settings), or one that cannot be read alone.
      const why=paper?.locked??"Tento soubor není část textu práce. Upravte ho v LaTeX režimu.", back=document.createElement("button");
      back.type="button";back.className="btn";back.textContent="Otevřít text práce";
      back.onclick=()=>void activate({rel:data.main!.rel});
      blocks.append(back);
      note.textContent=why;
      bookmark=undefined;goal=null;typedAhead="";catcher.blur();
      refreshRefs(true);
      return;
    }
    const rulesKey=rules?keyOf(rules):"";
    blocks.toggleAttribute("data-paper",!!paper);
    if(!paperNote.isConnected)document.getElementById("ws-numbers")?.after(paperNote);
    paperNote.hidden=!paper;
    if(paper){
      const share=paper.words?Math.floor(100*paper.editable/paper.words):0;
      paperNote.textContent=paper.locked?"Jen ke čtení":`Upravit jde ${share} % slov`;
      paperNote.title=paper.locked??"Zbytek je zamčený a v souboru zůstane beze změny. Upravit ho jde v LaTeX režimu.";
    }
    blocks.toggleAttribute("data-thesis",data.thesis);
    for(const child of styleButtons){
      const level=Number(child.dataset.style);
      if(level)child.title=`Nadpis ${level}`+(data.thesis?` (${["kapitola","oddíl","pododdíl"][level-1]})`:"");
    }
    png=URL.createObjectURL(new Blob([Uint8Array.from(data.png)],{type:"image/png"}));
    for(const item of items??structuralRuns(ctx.source,data.blocks).map((run,index):WorkItem=>({rel:ctx.rel,index,run}))){
      if(item.rel!==ctx.rel){
        if(item.child)continue;
        const part=partOf(item,rulesKey);
        part.item=item;
        shownParts.push(part);blocks.append(part.card);
        continue;
      }
      const {index,run:{block,model:group}}=item;
      const card=document.createElement("article");
      card.className="lab-object";card.dataset.kind=block.kind;
      if(block.kind==="opaque")card.title="Chráněný LaTeX · upravte ve zdroji";
      const body=document.createElement(block.kind==="heading"?"h3":block.kind==="opaque"?"pre":"p");
      body.textContent=block.text;
      if(block.kind==="image"){
        const image=document.createElement("img");image.src=png;image.alt="Ověřený obrázek ze zdroje";
        card.append(image);
        image.tabIndex=0;
        image.setAttribute("role","button");
        image.setAttribute("aria-label","Vybrat obrázek PNG");
        const selectImage=()=>{
          if(!captured||!fresh())return;
          active=null;target=null;formatting();
          view.dispatch({selection:{anchor:block.anchor.from}});
          selectFromSource();
          card.querySelector("button")?.focus({preventScroll:true});
        };
        image.onclick=selectImage;
        image.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();selectImage();}};
        const graphic=block.image===null?undefined:data.images[block.image];
        if(graphic?.trim) body.textContent="Zdroj obsahuje trim. Výsledný ořez ukazuje PDF.";
        else body.textContent="Obrázek PNG";
        if(block.image!==null){
          const edit=document.createElement("button");edit.type="button";edit.className="btn";
          edit.textContent="Oříznout";
          edit.onclick=()=>{if(fresh())document.dispatchEvent(new CustomEvent("lab-crop",{detail:block.image}));};
          card.append(edit);
        }
      }
      // WORD-INSERT-001: a table, figure or equation in the exact Insert-tab form is shown as the object.
      const object=block.kind==="object"&&block.edit?decodeObject(block.edit.expected):null;
      const foreign=!object&&block.kind==="object"&&block.edit&&rules?decodeForeign(block.edit.expected,rules):null;
      const model=block.kind==="object"?null:group??(block.edit ? decodeInline(block.edit.expected,block.kind==="text") : null);
      if(object){
        renderObject(card,object,{replace:line=>replaceObject(block,line),root:()=>captured?.root??null,
          note:message=>{note.textContent=message;}});
        card.addEventListener("focusin",()=>{active=null;target=block;formatting();});
      }else if(foreign){
        renderForeign(card,foreign,foreignHost(block));
        card.addEventListener("focusin",()=>{active=null;target=block;formatting();});
      }else if(block.kind==="object"){
        card.dataset.kind="opaque";card.title="Chráněný LaTeX · upravte ve zdroji";
        const pre=document.createElement("pre");pre.textContent=block.text;card.append(pre);
      }else if(block.edit&&model){
        const host=document.createElement("div");
        host.className=group?"lab-word-text lab-structural":block.kind==="heading"?"lab-word-heading":"lab-word-text";
        host.dataset.level=String(block.level);
        card.append(host);
        editors.set(index,mountWordBlock(host,model,group?"Text dokumentu":block.kind==="heading"?"Text nadpisu":"Text odstavce",
          !group&&block.kind==="text",(next,typing)=>{
            const before=fresh(), span=block.edit;
            if(!before||!span) throw Error("Zastaralý vizuální model. Počkejte na aktualizaci.");
            const {edit,paper:spelling}=blockEdit(before.source,block,next);
            if(!edit.expected&&!edit.insert){if(spelling)(block as PaperBlock).layout=spelling.layout;return;}
            syncing=true;
            try {
              if(!applyHybridEdit(before,edit,typing))throw Error("Změnu se nepodařilo použít ve zdroji.");
              captured=labDocument();
              const delta=edit.insert.length-edit.expected.length;
              for(const entry of mapped){
                const current=entry.block;
                if(current===block){
                  const from=spelling?.start??span.from, to=spelling?from+spelling.source.length:current.anchor.to+delta;
                  current.anchor={...current.anchor,from:spelling?from:current.anchor.from,to,expected:captured!.source.slice(spelling?from:current.anchor.from,to)};
                  current.edit={from,to:spelling?to:span.to+delta,expected:spelling?spelling.source:next};
                  if(spelling)(current as PaperBlock).layout=spelling.layout;
                }else if(current.anchor.from>=edit.to){
                  current.anchor={...current.anchor,from:current.anchor.from+delta,to:current.anchor.to+delta};
                  if(current.edit) current.edit={...current.edit,from:current.edit.from+delta,to:current.edit.to+delta};
                }
              }
              note.textContent="Změna je ve zdroji. Uložte ji přes Ctrl+S.";
            }finally{syncing=false;}
          },()=>{active=index;target=null;formatting();},message=>{note.textContent=message;},!!group));
      }else card.append(body);
      if(block.kind==="opaque"){
        // WORD-COMPILE-001: Word mode hides the LaTeX text of a protected block (comment, page break
        // line or a label). Clicking opens the exact place in Hybrid mode; the source is untouched.
        const look:{kind:string;label:string}=paper?{kind:"chip",label:""}:rawPresentation(block.text);
        card.dataset.word=look.kind;
        const chip=document.createElement("button");
        chip.type="button";
        chip.className=look.kind==="pagebreak"?"lab-word-pagebreak":"lab-word-chip";
        chip.textContent=look.kind==="pagebreak"?look.label:"⚙ "+look.label;
        chip.title=(look.kind==="pagebreak"?"Konec stránky":"Chráněný LaTeX: "+block.text.trim().slice(0,160))+" · kliknutím upravíte v Hybrid režimu";
        chip.onclick=()=>{const ctx=fresh();if(ctx)jump(ctx,block.anchor);};
        if(paper){
          const shown=paperLook(block);
          card.dataset.word=shown.kind==="hidden"?"comment":shown.kind;
          card.classList.add("lab-paper-"+shown.kind);
          paintChip(chip,shown,item.why);
          // START-001: the thesis settings and front pages open the Údaje práce form; Hybrid mode stays the way for anything else.
          if(detailsChip(chip,shown.label))chip.onclick=()=>{void editDocumentDetails({orElse:()=>{const ctx=fresh();if(ctx)jump(ctx,block.anchor);}});};
          // The text of the file it reads follows on the page.
          if(item.child)card.hidden=true;
        }
        card.append(chip);
      }
      const source=document.createElement("button");
      source.type="button";source.className="btn lab-source-link";source.textContent="Přejít na zdroj";
      source.onclick=()=>{const ctx=fresh();if(ctx)jump(ctx,block.anchor);};card.append(source);
      mapped.push({element:card,block});blocks.append(card);
    }
    if(target){
      // The page was drawn again: keep the same object as the insert place, or none if it is gone.
      const from=locate(target)?.at;
      target=from===undefined?null:mapped.find(({block})=>block.kind==="object"&&block.edit?.from===from)?.block??null;
      formatting();
    }
    note.textContent=failed||takeNote()||(paper?.locked??(paper?"Klikněte do textu. Šedé části jsou zamčené a v souboru se nemění.":"Klikněte do textu nebo nadpisu. Přesnou sazbu zobrazuje PDF."));
    failed="";
    // After an Insert-tab object: a new table gets the caret in its first cell, otherwise the text after it.
    const placed=focusAt;focusAt=null;
    const caret=caretTo;caretTo=null;
    const aim=goal?.rel===ctx.rel?goal:null;goal=null;
    refreshRefs(true);
    const at=placed===null?-1:mapped.findIndex(({block})=>block.anchor.from>=placed);
    if(aim)takeAim(aim);
    else if(at>=0){
      const cell=mapped[at].block.anchor.from===placed?mapped[at].element.querySelector<HTMLElement>(".lab-table th,.lab-table td"):null;
      const next=[...editors.keys()].sort((a,b)=>a-b).find(i=>i>at||(i===at&&!cell));
      if(cell){cell.focus();getSelection()?.selectAllChildren(cell);}
      else if(next!==undefined){
        const word=editors.get(next)!;
        word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.atStart(word.editor.state.doc)));
        word.editor.focus();
      }else if(mapped[at].block.kind==="object"){target=mapped[at].block;formatting();}
      (cell??mapped[at].element).scrollIntoView({block:"nearest"});
    }else if(kept&&cards().map(c=>c.dataset.object).join()===keptOf){
      restoreField(cards()[keptAt],kept);
    }else if(caret&&editors.has(caret.index)){
      const word=editors.get(caret.index)!, doc=word.editor.state.doc;
      word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.near(doc.resolve(Math.min(doc.content.size,caret.pos)))));
      word.editor.focus();
    }else if(bookmark&&(isCurrent(bookmark.ctx)||savedOnly(bookmark.ctx))&&bookmark.sourcePos===view.state.selection.main.head){
      const word=editors.get(bookmark.index);
      if(word){
        const doc=word.editor.state.doc;
        word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.between(doc.resolve(bookmark.anchor),doc.resolve(bookmark.head))));
        active=bookmark.index;formatting();panel.scrollTop=bookmark.scroll;
      }
    }else if(restore){
      const word=editors.get(restore.index);
      if(word){
        const end=word.editor.state.doc.content.size-1;
        const doc=word.editor.state.doc;
        // Undo changed the text: the caret moves with it (else it could land in the next paragraph).
        const start=restore.doc.content.findDiffStart(doc.content), diff=restore.doc.content.findDiffEnd(doc.content);
        const moved=(pos:number)=>{
          if(start===null||!diff||pos<=start)return pos;
          const overlap=Math.max(0,start-Math.min(diff.a,diff.b)), a=diff.a+overlap, b=diff.b+overlap;
          return pos>=a?pos+b-a:b;
        };
        const position=(pos:number)=>doc.resolve(Math.min(end,Math.max(1,moved(pos))));
        word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.between(
          position(restore.selection.anchor),position(restore.selection.head))));
        word.editor.focus();
      }
    }
    // Another file of the same page opened from the list of files or a tab: the page moves to its first part.
    else if(onPage)mapped.find(({element})=>!element.hidden)?.element.scrollIntoView({block:"start"});
    selectFromSource();
    bookmark=undefined;
    typeAhead();
    blocks.dataset.renders=String(Number(blocks.dataset.renders??0)+1);
  }
  // Another program may have changed a file of the paper that is not open.
  window.addEventListener("focus",async()=>{
    const ctx=captured&&workNow()&&fresh(), shown=work;
    if(!ctx||!shown)return;
    try{
      const data=await invoke<Projection>("lab_analyze",{context:request(ctx)});
      const same=(data.files??[]).every(f=>shown.texts.get(f.rel)===f.text.replace(/\r\n?/gu,"\n"));
      if(!same&&work===shown&&captured===ctx&&!switching)schedule(true);
    }catch{/* the next drawing says what is wrong */}
  });
  /** The file that was clicked is open now: the caret goes to the clicked place and the place stays where it was. */
  function takeAim(aim:Goal){
    if(aim.from!==undefined){
      const shown=showSource(aim.from);
      shown?.classList.add("lab-flash");
      setTimeout(()=>shown?.classList.remove("lab-flash"),1600);
      const index=mapped.findIndex(({block})=>block.anchor.from<=aim.from!&&block.anchor.to>=aim.from!), word=editors.get(index);
      const heading=shown&&word?.editor.dom.contains(shown)?word.editor.posAtDOM(shown,0):null;
      if(word&&heading!==null){
        word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.near(word.editor.state.doc.resolve(heading))));
        word.editor.focus();active=index;formatting();
      }
      return;
    }
    // The file may have changed on the disk since the page was drawn.
    const index=aim.index!==undefined&&(aim.text===undefined||mapped[aim.index]?.block.text===aim.text)?aim.index:mapped.findIndex(({block})=>block.text===aim.text);
    const entry=mapped[index];
    if(!entry){note.textContent="Soubor se mezitím změnil. Klikněte do textu znovu.";return;}
    const word=editors.get(index);
    if(word){
      const doc=word.editor.state.doc, near=(pos:number)=>doc.resolve(Math.max(0,Math.min(doc.content.size,pos)));
      word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.between(near(aim.pos??1),near(aim.to??aim.pos??1))));
      word.editor.focus();
      active=index;
    }else if(entry.block.kind==="object")target=entry.block;
    formatting();
    if(aim.top!==undefined)panel.scrollTop+=entry.element.getBoundingClientRect().top-aim.top;
  }
  function schedule(force=false){
    if(mode==="latex"||syncing||switching) return;
    if(!force && fresh()){selectFromSource();return;}
    clearTimeout(timer);
    const token=++ticket;
    captured=null;
    note.textContent="Načítám strukturu…";
    timer=window.setTimeout(async()=>{
      if(token!==ticket)return;
      let ctx=labDocument();
      if(!ctx){target=null;typedAhead="";clear();note.textContent="Otevřete soubor s textem práce.";return;}
      try{
        const data=await invoke<Projection>("lab_analyze",{context:request(ctx)});
        if(token!==ticket||mode==="latex")return;
        if(savedOnly(ctx))ctx=labDocument()!;
        if(!isCurrent(ctx)){schedule(true);return;}
        captured=ctx;
        render(ctx,data);
      }catch(e){if(token===ticket){typedAhead="";goal=null;catcher.blur();clear();showError(e);}}
    },90);
  }
  function switchMode(next:Mode){
    if(next===mode)return;
    const current=active===null?undefined:editors.get(active);
    if(current&&fresh()&&captured){
      const {anchor,head}=current.editor.state.selection;
      bookmark={ctx:captured,index:active!,anchor,head,scroll:panel.scrollTop,sourcePos:view.state.selection.main.head};
    }
    mode=next;
    status();
    document.documentElement.dataset.labMode=next;
    // WORD-SHELL-001: the Word window chrome (title bar, status bar, Backstage) follows the mode.
    document.dispatchEvent(new CustomEvent("lab-mode",{detail:next}));
    panel.hidden=next==="latex";
    for(const button of buttons)button.setAttribute("aria-pressed",String(button.dataset.mode===next));
    document.querySelector<HTMLDialogElement>("#hybrid-dialog[open]")?.close();
    if(next==="latex"){goal=null;ticket++;clearTimeout(timer);captured=null;target=null;typedAhead="";clear();dropParts(new Set());}
    else if(fresh()){bookmark=undefined;sourcesOf="";refreshRefs();selectFromSource();}
    else schedule(true);
    view.requestMeasure();
  }
  for(const button of buttons)button.onclick=()=>switchMode(button.dataset.mode as Mode);
  // A thesis the wizard just made opens in Word mode, once the host says Word mode may open it (same check as the buttons).
  document.addEventListener("lab-open-word",event=>{
    const root=(event as CustomEvent<string>).detail, ask=supportAsk;
    invoke("lab_word_support",{root}).then(()=>{if(ask===supportAsk&&mode==="latex")switchMode("word");},()=>{});
  });
  // WORD-SHELL-001: in Word mode the side panel is Word's Navigation pane (headings only).
  // The previous panel, file/structure choice and heading text come back when leaving Word mode.
  let navRestore:{tab:string|null;structure:boolean;name:string}|null=null;
  document.addEventListener("lab-mode",event=>{
    const next=(event as CustomEvent<Mode>).detail;
    const filesPanel=document.getElementById("files-panel")!, name=document.getElementById("side-name")!;
    if(next==="word"&&!navRestore){
      const open=document.querySelector<HTMLElement>(".side-rail [role=tab][aria-selected=true]");
      navRestore={tab:open?.id??null,structure:filesPanel.classList.contains("structure-only"),name:name.textContent??""};
      if(open?.id!=="tab-files")button("tab-files").click();
      button("ux-outline").click();
      name.textContent="Navigace";
    }else if(next!=="word"&&navRestore){
      const {tab,structure,name:old}=navRestore;navRestore=null;
      if(!structure)button("ux-files").click();
      if(tab&&tab!=="tab-files")button(tab).click();
      name.textContent=old;
    }
  });
  // WORD-COMPILE-001: the full-window PDF covers the text. Saving before the compile may re-render the
  // blocks, so the caret is kept as (block, position) and put back when "Zpět k úpravám" closes the view.
  let viewMark:{index:number|null;anchor:number;head:number;scroll:number}|null=null;
  document.addEventListener("word-view",event=>{
    if((event as CustomEvent<boolean>).detail){
      const word=current();
      viewMark={index:word?active:null,anchor:word?.editor.state.selection.anchor??0,head:word?.editor.state.selection.head??0,scroll:panel.scrollTop};
      return;
    }
    const mark=viewMark;viewMark=null;
    if(!mark)return;
    panel.scrollTop=mark.scroll;
    const word=mark.index===null?undefined:editors.get(mark.index);
    if(!word)return;
    const doc=word.editor.state.doc, at=(pos:number)=>doc.resolve(Math.min(doc.content.size,Math.max(0,pos)));
    word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.between(at(mark.anchor),at(mark.head))));
    word.editor.focus();
    panel.scrollTop=mark.scroll;
    active=mark.index;formatting();
  });
  document.addEventListener("hybrid-buffer",()=>{formatting();schedule();if(mode!=="latex")refreshRefs();});
  changeListeners.push(()=>schedule());
}


