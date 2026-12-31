import { invoke } from "@tauri-apps/api/core";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import { changeListeners } from "./core";
import { view } from "./editor";
import { afterSelection, fullyMarked, listAt, mountWordBlock, mountWordView, setOtherSources, setRibbonRoom, setWordTracker, UNTRACKED_NOTE, wordTracking, type FormatKind, type ListKind, type WordBlock } from "./word-edit";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { findMatches, type FindMatch } from "./word-find";
import { initWordSpell } from "./word-spell-ui";
import { blockLanguages } from "./word-spell";
import { spellPrefs } from "./spell";
import { decodeInline, inlinePatch, setPaper, wordSchema } from "./word-syntax";
import { setUnits } from "./tex-units";
import { setCode } from "./tex-code";
import { setImportedLists, setSlides } from "./word-lists";
import { childAt, headingsBefore, isPaperTarget, NO_REVIEW, objectEdit, paperEdit, paperLook, readPaper, readRules, type PaperBlock, type PaperEdit } from "./word-paper";
import { addBody, addSlide, deleteSlide, duplicateSlide, moveSlide, slidesOf, type Slide, type SlideEdit } from "./word-slides";
import { isSlideHeading, NO_REFS_IN_SLIDES, NO_SLIDE_EDIT_TRACKED, NO_TRACKING_IN_SLIDES, SLIDE_DONE, slideCards, slideClasses, slideFocus, slideName,
  SLIDES_INTRO, SLIDES_NOTE, slideTools, type SlideCard, type SlideTool } from "./slides-ui";
import { noteSlidesProject } from "./slides-guard";
import { decodeForeign } from "./word-foreign";
import { captionAt, closeCaptions, paintRows, rememberCaption, renderForeign, restoreCaption, type ForeignHost } from "./word-foreign-ui";
import { commitPendingFields, holdsTyped, pendingSoon } from "./word-pending";
import { encodeGroup, structuralRuns } from "./word-structure";
import { decodeObject } from "./word-objects";
import { initWordInsert, rememberField, renderObject, restoreField } from "./word-insert";
import { freeLabel, labelPlace, refNodes, scanTargets, withLabel, type Target } from "./word-targets";
import { countMissing, initWordRefs, paintNumber, setTargets, shownRef, refDialog } from "./word-refs";
import { citeLabel, citeProblem, citeSetupNow, forgetSources, initWordSources, paintCites, setSources, sourcesDialog, type SourceFile } from "./word-sources";
import { citeKeys, citeSetup, NO_SETUP, THESIS_SETUP, usualCommand, type Cite, type CiteSetup } from "./word-cite";
import { stripComments, scanCites } from "./texindex";
import { applyNumbers, otherLabels, type AuxNumbers, type NumberState } from "./word-numbers";
import { labelOk, type RefForm } from "./word-labels";
import type { CiteClick, RefClick } from "./word-edit";
import { Fragment, type Node as PMNode } from "prosemirror-model";
import { rawPresentation } from "./word-raw";
import { NodeSelection, TextSelection, Selection } from "prosemirror-state";
import { acceptAllEdits, changesSetup, graphicsSetup, preambleTexts, reviewId } from "./word-review";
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
import { resolveAll } from "./trackmarkup";
import type { EditorView as WordView } from "prosemirror-view";
import { setThesis } from "./word-headings";
import { isCurrent, savedOnly, request, applyHybridEdit, applyHybridEdits, type Anchor, type HybridContext, type Projection, type ProjectedObject } from "./hybrid-transaction";
import type { SourceEdit } from "./document-core";
import { openThesisCheck, type RevealDetail } from "./thesis-check-ui";
import { graphicsPathsOf } from "./thesis-check";
import { closePageLook, initPageLook, listedNote, lockedPictures, lookFigure, lookTable, mountPart, noteMarks, noteText, numberNotes, openPageLook, pageLookOn, paperNumbers, pageLookReason, uiZoom, pageLookWaits, pageLookZoom, pagePlaced, placePart, planPage, retryLook, setPageLook, setRawNumbers } from "./page-look";
import { holdPlace, initPageSheets, notesListed } from "./page-sheets";
import { settings, updateSettings } from "./settings";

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
  // In a wide window the panel of the check lies beside the page (thesis-check.css), so the page has less room.
  const beside=matchMedia("(min-width: 1240px)");
  const room=()=>panel.clientWidth-(mode==="word"&&beside.matches&&document.documentElement.hasAttribute("data-thesis-check")?448:24);
  const zoomPaper=()=>{
    const zoom=pageLookZoom(scale.value,room());
    if(paper.style.zoom!==zoom){paper.style.zoom=zoom;paper.style.setProperty("--tc-zoom",zoom);}
  };
  scale.onchange=()=>{
    zoomPaper();
    paper.classList.toggle("fixed-width",scale.value!=="fit");
    status();
  };
  // WORD-WYSIWYG-001: the page as in the PDF (page-look.ts). „Na šířku“ then scales the whole page with the window.
  const pdfLook=button("wz-pdf-look");
  initPageLook(paper,pdfLook,()=>{
    zoomPaper();
    listFootnotes();
    if(mode==="word")refreshRefs();
    if(mode!=="word"||!lookHint)return;
    if(note.textContent===lookHint.shown)note.textContent=lookHint.shown=lookHint.text+lookPart();
    else if(!pageLookOn()&&settings.pdfLook&&pageLookReason())note.textContent=lookNote();
  });
  initPageSheets(paper,panel);
  const lookNote=()=>"Vzhled jako PDF tu nejde ukázat: "+pageLookReason();
  /** The hint under a drawn page and what stands behind it about the look; null while the page says something else on its own. */
  let lookHint:{text:string;shown:string}|null=null;
  const lookPart=()=>!settings.pdfLook?"":pageLookReason()?" "+lookNote():pageLookWaits()?" Načítám písma z LaTeXu…":"";
  setPageLook(settings.pdfLook);
  document.addEventListener("pdf-look",e=>setPageLook((e as CustomEvent<boolean>).detail));
  pdfLook.onclick=()=>{
    updateSettings({pdfLook:!settings.pdfLook});
    note.textContent=settings.pdfLook?pageLookReason()?lookNote():"Stránka vypadá jako výsledné PDF.":"Stránka má základní vzhled. Výsledné PDF zůstává stejné.";
  };
  // The reader stays at the same text.
  const refit=()=>{if(pageLookOn()&&scale.value==="fit"&&paper.style.zoom!==pageLookZoom("fit",room())){const keep=holdPlace();zoomPaper();keep();}};
  new ResizeObserver(()=>requestAnimationFrame(refit)).observe(panel);
  new MutationObserver(refit).observe(document.documentElement,{attributes:true,attributeFilter:["data-thesis-check","data-lab-mode"]});
  // The ribbon lies over the top of the page: what the browser or an editor scrolls into view goes under it.
  new ResizeObserver(()=>{
    const over=toolbar.offsetHeight;
    if(!over)return;
    panel.style.setProperty("--ribbon",over+8+"px");setRibbonRoom(over);
  }).observe(toolbar);
  const split=document.querySelector<HTMLInputElement>("#ux-split")!;
  split.oninput=()=>{layout.style.setProperty("--ux-source",split.value+"%");view.requestMeasure();};
  button("ux-preview").onclick=()=>togglePane("preview");
  // WORD-DIFF-001: main.ts offers the versions; the marked-up PDF then opens over the window (word-compile.ts).
  button("wv-compare").onclick=()=>document.dispatchEvent(new CustomEvent("lab-compare"));
  // WORD-CHECK-001: the pre-submission check only reads; a click on a finding comes back through lab-reveal below.
  button("wv-check").onclick=()=>void openThesisCheck(button("wv-check"));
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
  // WORD-CHECK-001: a finding of the pre-submission check (thesis-check-ui.ts). Like lab-outline, but the place may be
  // one the page does not show; then the nearest text is shown. Outside LaTeX mode the event is always taken, so the
  // hidden source editor never gets the caret from it; detail.shown tells the panel what happened.
  document.addEventListener("lab-reveal",event=>{
    const detail=(event as CustomEvent<RevealDetail>).detail;
    if(mode==="latex")return;
    event.preventDefault();
    detail.shown="busy";
    if(switching||!captured||!fresh())return;
    detail.shown="none";
    const all=workNow();
    if(captured.rel!==detail.file){
      const other=all?.texts.get(detail.file);
      if(typeof other!=="string"||!all!.items.some(i=>i.rel===detail.file))return;
      const lines=other.split("\n"), line=Math.max(1,Math.min(detail.line,lines.length));
      let from=0;
      for(let i=0;i<line-1;i++)from+=lines[i].length+1;
      void activate({rel:detail.file,from:from+Math.max(0,Math.min(detail.col,lines[line-1].length)),near:true,back:document.activeElement});
      detail.shown="file";
      return;
    }
    if(detail.line<1||detail.line>view.state.doc.lines)return;
    const at=view.state.doc.line(detail.line), from=Math.min(at.from+Math.max(0,detail.col),at.to);
    const exact=mapped.some(({element,block})=>block.anchor.from<=from&&block.anchor.to>=from&&visible(element));
    const shown=showSource(from,true);
    if(!shown)return;
    flash(shown);
    detail.shown=exact?"exact":"near";
  });
  /** Word mode draws a block that is only a comment, but does not show it. */
  const visible=(element:HTMLElement)=>element.getClientRects().length>0;
  let flashTimer=0, unflash=()=>{};
  /** Shows for a moment where a jump led. A paragraph belongs to its editor, which takes a class of ours away at once:
   *  it gets a frame laid over it (word-refs.css). */
  function flash(shown:Element|null){
    clearTimeout(flashTimer);unflash();unflash=()=>{};
    if(!shown)return;
    const card=shown.closest<HTMLElement>(".lab-object");
    if(card&&shown.closest(".ProseMirror")){
      const frame=document.createElement("div"), box=card.getBoundingClientRect(), r=shown.getBoundingClientRect(), zoom=box.width/card.offsetWidth||1;
      frame.className="lab-flash lab-flash-frame";frame.setAttribute("aria-hidden","true");
      Object.assign(frame.style,{left:(r.left-box.left)/zoom+"px",top:(r.top-box.top)/zoom+"px",width:r.width/zoom+"px",height:r.height/zoom+"px"});
      card.append(frame);unflash=()=>frame.remove();
    }else{
      // As in the PDF, the card of the settings has no height and that of the front pages is as high as all of them: their label is framed.
      const at=shown===card&&card.matches(".lab-pdf :is(.pdf-hang,.pdf-pictured,.pdf-many)")&&card.querySelector(":scope>.lab-paper-chip")||shown;
      at.classList.add("lab-flash");unflash=()=>at.classList.remove("lab-flash");
    }
    flashTimer=window.setTimeout(()=>{unflash();unflash=()=>{};},1600);
  }
  /** How far under the top of the page something is, as scrollTop counts it: without the size of the interface, which the browser puts in every rectangle. */
  const below=(top:number)=>(top-panel.getBoundingClientRect().top)/uiZoom();
  /** Scrolls the page (and the source) to what starts at this source position. With `near`, a place the page does
   *  not show (a comment, the preamble) goes to the nearest text after it, or the end of the last text before it,
   *  and the paragraph itself is found: a block may be a whole chapter. */
  function showSource(from:number,near=false):Element|null {
    let entry=mapped.find(({element,block})=>block.anchor.from<=from&&block.anchor.to>=from&&(!near||visible(element)));
    if(!entry&&near){
      const seen=mapped.filter(({element})=>visible(element));
      entry=seen.find(({block})=>block.anchor.from>=from)??seen[seen.length-1];
      if(entry)from=entry.block.anchor.from>=from?entry.block.anchor.from:entry.block.anchor.to;
    }
    if(!entry||!captured)return null;
    const prior=captured.source.slice(entry.block.anchor.from,from);
    const ordinal=(prior.match(/^\\(?:chapter|(?:sub)*section)[*[{]/gm)||[]).length;
    const shown=(near?paragraphAt(entry,from):null)??entry.element.querySelectorAll("h1,h2,h3,h4")[ordinal]??entry.element;
    view.dispatch({selection:{anchor:from},effects:EditorView.scrollIntoView(from,{y:"center"})});
    // The ribbon stays over the top of the page: the place goes under it, also when the ribbon is tall.
    panel.scrollTop+=below(shown.getBoundingClientRect().top)-Math.max(panel.clientHeight*0.28,toolbar.offsetHeight+24);
    selectFromSource();
    return shown;
  }
  /** After undo or redo what changed is seen, and the caret goes there when it was in the text (`before`: the texts of the page until now). */
  function showChange(at:number,before:Map<number,PMNode>|null){
    let index=mapped.findIndex(({element,block})=>block.anchor.from<=at&&block.anchor.to>=at&&visible(element));
    if(index<0)index=mapped.findIndex(({element,block})=>block.anchor.from>=at&&visible(element));
    if(index<0)return;
    const entry=mapped[index], word=editors.get(index);
    let seen:{top:number;bottom:number}|null=null;
    if(word&&before){
      const doc=word.editor.state.doc, old=before.size===editors.size?before.get(index):undefined;
      const start=old?.content.findDiffStart(doc.content)??null, to=start===null?null:Math.max(start,old!.content.findDiffEnd(doc.content)?.b??start);
      const now=word.editor.state.selection;
      // The selection that was redrawn at the change stays; a caret elsewhere comes to it.
      if(active!==index||start===null||now.from>to!||now.to<start){
        const child=to===null?childAt(entry.block as PaperBlock,doc,at):null;
        let pos=to??1;
        if(child!==null){pos=1;for(let i=0;i<child;i++)pos+=doc.child(i).nodeSize;}
        word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.near(doc.resolve(Math.min(pos,doc.content.size)))));
        word.editor.focus();active=index;target=null;formatting();
      }
      seen=word.editor.coordsAtPos(word.editor.state.selection.head);
    }
    if(!seen){const box=(paragraphAt(entry,at)??entry.element).getBoundingClientRect();seen={top:box.top,bottom:Math.min(box.bottom,box.top+40)};}
    const over=toolbar.offsetHeight, top=below(seen.top);
    if(top<over||seen.bottom>panel.getBoundingClientRect().bottom)panel.scrollTop+=top-Math.max(panel.clientHeight*0.28,over+24);
  }
  /** The paragraph, heading or list of a block that holds a place of the source, or null when it cannot be told. */
  function paragraphAt(entry:{block:ProjectedObject},from:number):Element|null {
    const editor=editors.get(mapped.findIndex(m=>m.block===entry.block))?.editor;
    if(!editor)return null;
    const doc=editor.state.doc, child=childAt(entry.block as PaperBlock,doc,from);
    if(child===null)return null;
    let pos=0;
    for(let i=0;i<child;i++)pos+=doc.child(i).nodeSize;
    const dom=editor.nodeDOM(pos);
    return dom instanceof HTMLElement&&visible(dom)?dom:null;
  }
  // The table, figure or equation with the caret (a cell, a caption): the Insert tab puts new objects after it.
  let target:ProjectedObject|null=null;
  /** The caption with the caret. It has an editor of its own, which is not in `editors`. */
  let captionIn:Element|null=null;
  const captionNow=()=>active===null&&target?captionAt(captionIn):null;
  /** The captured document if it still fits the source. A save of the same text only moves the disk revision:
   *  the page is not drawn again, so the caret, the selection and fast typing survive it. */
  function fresh():HybridContext|null{
    if(captured&&savedOnly(captured))captured=labDocument();
    return captured&&isCurrent(captured)?captured:null;
  }
  // Letters typed while the page waits for a redraw (just after undo) are kept and put in afterwards.
  /** `instead`: a letter still being composed that the source has in front of the caret; what was typed ahead starts with it finished. */
  let typedAhead="", instead="";
  // WORD-MAIN-001: a paper in its main file (a ZIP from Overleaf). Its blocks keep the author's own spelling.
  let rules:ReturnType<typeof readRules>|null=null, setup:string[]=[];
  /** What the preamble of the paper reads: the package `changes` and its authors may stand there. */
  let preambled:string[]=[];
  const authorId=(name:string,main:string)=>reviewId(name,[main,...preambled].join("\n"));
  /** WORD-REV-001: the main file of the paper (where `changes` is loaded), or null outside a paper. */
  let paperMain:string|null=null;
  /** WORD-SLIDES-001: the open paper is a presentation. Its slides as the page shows them (slide buttons find theirs again by
   *  `from` in the current source), and where the caret goes after a slide change once the page is drawn again. */
  let slidesOn=false, slideList:Slide[]=[], slideAim:{pos:number;select:boolean;top:number}|null=null;
  const slidesIntro=document.createElement("div");
  slidesIntro.id="lab-slides-intro";slidesIntro.className="lab-slides-intro";slidesIntro.hidden=true;slidesIntro.setAttribute("role","note");
  const introText=document.createElement("p");introText.textContent=SLIDES_INTRO;
  const addLast=document.createElement("button");
  addLast.type="button";addLast.className="lab-slide-tool";addLast.id="lab-slide-add-last";addLast.textContent="+ Nový snímek na konec";
  addLast.title="Vložit nový snímek za poslední snímek";
  addLast.onclick=()=>slideAction("add",slideList.length?slideList[slideList.length-1].from:null);
  slidesIntro.append(introText,addLast);
  blocks.before(slidesIntro);
  const trackTitle=button("wv-track").title;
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
  type Goal={rel:string;index?:number;pos?:number;to?:number;from?:number;top?:number;text?:string;near?:boolean;back?:Element|null};
  let goal:Goal|null=null;
  type PartCard={item:WorkItem;card:HTMLElement;view:WordView|null};
  let parts=new Map<string,{root:string;rules:string;text:string;cards:Map<number,PartCard>}>(), shownParts:PartCard[]=[];
  const workNow=()=>{const now=labDocument();return work&&now&&now.root===workRoot&&work.papers.has(now.rel)?work:null;};
  const otherTexts=()=>{const now=labDocument(), all=workNow();return all?[...all.texts].filter(([rel])=>rel!==now!.rel&&all.papers.has(rel)).map(([,text])=>text):[];};
  setOtherSources(otherTexts);
  async function activate(next:Goal){
    if(switching||mode==="latex")return;
    commitPendingFields(); // what waits in the text that is left belongs there, not to the new place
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
      if(foreign.type==="table")lookTable(card,foreign,block.text);
      else if(foreign.type==="figure")lookFigure(card,foreign,block.text);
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
    // WORD-SLIDES-001: the title slide of a presentation comes from its details (Údaje prezentace) too.
    const slides=label.startsWith("Titulní snímek")||label==="Nastavení prezentace";
    if(label!=="Nastavení práce"&&!label.startsWith("Titulní list a prohlášení")&&!label.startsWith("Zadání a prohlášení")&&!slides)return false;
    chip.title=slides?"Kliknutím upravíte údaje prezentace: název, autory, pracoviště a datum":"Kliknutím upravíte údaje práce: název, autora, vedoucího, fakultu a PDF zadání";
    chip.classList.add("lab-paper-details");
    return true;
  }
  function paintChip(chip:HTMLButtonElement,look:ReturnType<typeof paperLook>,why?:string){
    chip.type="button";
    chip.className="lab-paper-chip";
    chip.replaceChildren(...(look.kind==="title"?[look.label]:["🔒 "+look.label]));
    const below=why??look.text;
    if(below){
      const text=document.createElement("span");text.className="lab-paper-text"+(!why&&look.code?" lab-paper-code":"");text.textContent=below;chip.append(text);
    }
    // A drawing takes about the place it has in the PDF (only with the look of the PDF, hybrid-lab.css).
    if(look.height&&!why){chip.classList.add("lab-paper-drawing");chip.style.setProperty("--drawing",`calc(${look.height}*96px/72.27)`);}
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
  let dragged=false, pressed:{x:number;y:number;card:Element|null;node:Node;offset:number}|null=null, pageSelect:{cells:[HTMLElement,string][];back?:WordBlock}|null=null;
  const cardAt=(node:Node|null)=>(node instanceof Element?node:node?.parentElement)?.closest("#lab-blocks>.lab-object")??null;
  const pointAt=(x:number,y:number)=>{
    const p=document.caretPositionFromPoint?.(x,y);
    if(p)return {node:p.offsetNode,offset:p.offset};
    const r=document.caretRangeFromPoint?.(x,y);
    return r?{node:r.startContainer,offset:r.startOffset}:null;
  };
  const fileOf=(card:Element|null)=>card instanceof HTMLElement?card.dataset.file??labDocument()?.rel:null;
  /** `back`: the text Ctrl+A was pressed in, the caret returns there. */
  function startPageSelect(back?:WordBlock){
    for(const word of editors.values())word.editor.setProps({editable:()=>false});
    // Every other editable place (cells of tables, plaintext-only ones too), with the value it had.
    const cells:[HTMLElement,string][]=[...blocks.querySelectorAll<HTMLElement>("[contenteditable]:not([contenteditable=false])")].map(cell=>[cell,cell.contentEditable]);
    for(const [cell] of cells)cell.contentEditable="false";
    pageSelect={cells,back};blocks.dataset.pageSelect="";
  }
  /** `outside`: a click or a key of something beside the page ends it; the focus stays there, or the key would be written in the paper. */
  function endPageSelect(collapse=false,outside=false){
    if(!pageSelect)return;
    if(collapse){const s=getSelection();if(outside){if(blocks.contains(s?.focusNode??null))s!.removeAllRanges();}else if(s?.focusNode)s.collapse(s.focusNode,s.focusOffset);}
    for(const word of editors.values())word.editor.setProps({editable:()=>true});
    for(const [cell,value] of pageSelect.cells)if(cell.isConnected)cell.contentEditable=value;
    const {back}=pageSelect;
    pageSelect=null;delete blocks.dataset.pageSelect;
    if(collapse&&back?.editor.dom.isConnected){const {state}=back.editor;back.editor.dispatch(state.tr.setSelection(TextSelection.near(state.selection.$head,-1)));if(!outside)back.editor.focus();}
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
  const NOTE_MARKS="sup.lab-fn,.lab-raw.pdf-foot";
  /** The number of every footnote mark as the page shows it (the counter lab-fn in word-insert.css and page-look.css). */
  function noteNumbers(){
    const page=blocks.closest<HTMLElement>(".lab-page"), look=!!page?.classList.contains("lab-pdf"), numbers=new Map<HTMLElement,string>();
    let n=0;
    for(const el of blocks.querySelectorAll<HTMLElement>(NOTE_MARKS+",.ProseMirror h1")){
      if(el.tagName==="H1"){if(look&&page!.dataset.look==="thesis")n=0;continue;}
      const no=look?el.dataset.no:undefined;
      if(no===undefined)n++;
      numbers.set(el,look&&el.hasAttribute("data-unsure")?"?":no??String(n));
    }
    return numbers;
  }
  blocks.addEventListener("copy",e=>{
    if(!pageSelect)return;
    e.preventDefault();e.stopPropagation();
    // Only the text of the paper: buttons of the page (Přejít na zdroj, locked places) are left out.
    const s=getSelection(), box=document.createElement("div"), numbers=noteNumbers(), listed=noteMarks(blocks), notes:string[]=[];
    for(let i=0;s&&i<s.rangeCount;i++){
      const range=s.getRangeAt(i), part=range.cloneContents(), taken=[...numbers].filter(([mark])=>range.intersectsNode(mark));
      // The number of a footnote is drawn by CSS and its text stands under the page: the copy has both as texts.
      part.querySelectorAll(NOTE_MARKS).forEach((mark,k)=>{mark.textContent=taken[k]?.[1]??"";});
      listed.forEach((mark,k)=>{
        const li=footList.children[k];
        if(li instanceof HTMLElement&&range.intersectsNode(mark))notes.push((li.dataset.number??k+1)+" "+(listedNote(li)??"").replace(/[^\S\u00a0]+/gu," ").trim());
      });
      box.append(part);
    }
    box.querySelectorAll("button,[role=button],[aria-hidden=true]").forEach(b=>b.remove());
    box.style.cssText="position:fixed;left:-99999px;top:0;white-space:pre-wrap";document.body.append(box);
    const text=box.innerText;box.remove();
    e.clipboardData?.setData("text/plain",[text.replace(/[ \t]+\n/gu,"\n").replace(/\n{3,}/gu,"\n\n").trim(),notes.join("\n")].filter(Boolean).join("\n\n"));
    note.textContent="Zkopírováno.";
  },true);
  const onlyCopy=()=>pageSelect?.back?"Celou práci jde takhle jen zkopírovat (Ctrl+C). Smazat nebo přepsat ji jde po částech.":"Výběr přes více souborů jde jen zkopírovat (Ctrl+C). Upravit jde text v jednom souboru.";
  const selectPage=()=>getSelection()?.setBaseAndExtent(blocks,0,blocks,blocks.childNodes.length);
  document.addEventListener("keydown",e=>{
    if(!pageSelect)return;
    // Typing in a field of a dialog or of the toolbar ends the selection and goes on as usual.
    if(!(e.target instanceof Node)||!(blocks.contains(e.target)||e.target===document.body||e.target===document.documentElement)){endPageSelect(true,true);return;}
    const command=e.ctrlKey||e.metaKey, key=e.key.toLowerCase();
    if(command&&!e.altKey&&!e.shiftKey&&key==="a"){e.preventDefault();e.stopPropagation();selectPage();return;}
    if(command&&["c","insert"].includes(key)||["Control","Meta","Shift","Alt","AltGraph"].includes(e.key))return;
    const typed=!command&&!e.altKey&&(e.key.length===1||["Backspace","Delete","Enter","Tab","Dead"].includes(e.key));
    if(typed||command&&!e.altKey&&["x","v"].includes(key)||e.shiftKey&&!command&&["Delete","Insert"].includes(e.key)){
      e.preventDefault();e.stopPropagation();
      note.textContent=onlyCopy();
      return;
    }
    // Arrows and other shortcuts: the selection ends at the place where the mouse left it.
    endPageSelect(true);
  },true);
  // Buttons of the toolbar would change one file only; while the selection is there they wait.
  document.addEventListener("click",e=>{
    if(!pageSelect||!(e.target instanceof Element)||blocks.contains(e.target))return;
    const waits=e.target.closest("button,[role=button],[role=menuitem],select"), said=onlyCopy();
    // The click took the focus out of the page, so the selection of the whole paper ends; only Kopírovat leaves it for the Ctrl+C it asks for.
    const ends=!!pageSelect.back&&waits?.id!=="word-copy";
    if(ends)endPageSelect(true,true);
    if(!waits)return;
    e.preventDefault();e.stopImmediatePropagation();
    note.textContent=said+(ends?" Výběr je teď zrušený, tlačítka zase fungují.":"");
  },true);
  // Ctrl+A takes one text, up to the next picture, table or locked part: whoever knows Word would think it was the whole paper.
  // Pressed again it takes the whole paper, only to be copied: no single key may overwrite all of somebody's work.
  const takesText=(e:KeyboardEvent)=>{
    const text=e.target instanceof Element&&!pageSelect?e.target.closest<HTMLElement>(".ProseMirror"):null, card=text&&!text.closest(".lab-cap-rich")?text.closest(".lab-object"):null;
    if(!card||!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||e.key.toLowerCase()!=="a")return null;
    return [...blocks.querySelectorAll<HTMLElement>(".lab-object")].some(c=>c!==card&&c.offsetHeight>0&&!c.contains(card)&&!card.contains(c))?text:null;
  };
  // An empty text has nothing to select, so there the first Ctrl+A is remembered; writing or leaving the text forgets it.
  let asked:PMNode|null=null;
  const wordOf=(text:HTMLElement|null)=>text&&[...editors.values()].find(w=>w.editor.dom===text);
  blocks.addEventListener("focusout",()=>{asked=null;});
  blocks.addEventListener("keydown",e=>{
    const word=wordOf(takesText(e));
    if(!word)return;
    const {selection,doc}=word.editor.state;
    if(selection.empty&&asked!==doc||selection.from>Selection.atStart(doc).from||selection.to<Selection.atEnd(doc).to)return;
    e.preventDefault();e.stopPropagation();
    startPageSelect(word);selectPage();
    note.textContent="Vybraná je celá práce. Zkopírujete ji klávesami Ctrl+C, šipkou výběr zrušíte.";
  },true);
  blocks.addEventListener("keydown",e=>{
    const text=takesText(e);
    if(!text)return;
    asked=wordOf(text)?.editor.state.doc??null;
    note.textContent="Vybrán je jen text po nejbližší obrázek, tabulku nebo zamčenou část. Celou práci vyberete ke zkopírování, když stisknete Ctrl+A ještě jednou.";
  });
  for(const type of ["paste","cut","beforeinput"])document.addEventListener(type,e=>{
    if(!pageSelect||e.target instanceof Node&&!blocks.contains(e.target)&&e.target!==document.body)return;
    e.preventDefault();e.stopImmediatePropagation();
    note.textContent=onlyCopy();
  },true);
  const paperNote=document.createElement("span");
  paperNote.id="lab-paper-share";paperNote.hidden=true;
  const catcher=document.createElement("textarea");
  catcher.id="lab-catcher";catcher.tabIndex=-1;catcher.setAttribute("aria-hidden","true");
  blocks.after(catcher);
  const early=(e:InputEvent)=>{
    if(captured||mode==="latex"||!(e.target===catcher||(e.target as Element).closest?.(".ProseMirror")))return;
    if(active!==null)editors.get(active)?.settle(true); // letters composed just before this one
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
  /** Letters are just being composed (a dead key, an IME) in a text, a cell or a caption of the page. Drawn again now, the page would
   *  take them away in the middle: the last letters got lost, or the first ones stayed beside them. */
  let composing=false;
  for(const type of ["compositionstart","compositionend","keydown"])blocks.addEventListener(type,e=>{if(type!=="keydown"||!(e as KeyboardEvent).isComposing)composing=type==="compositionstart";},true);
  const composes=()=>composing&&blocks.contains(document.activeElement);
  function typeAhead(){
    const text=typedAhead.replace(/[\p{Cc}\u2028\u2029]+/gu," ");typedAhead="";
    if(document.activeElement===catcher)catcher.blur();
    const word=current(), before=word?.editor.state.doc, had=instead;instead="";
    if(!text&&!had)return;
    // The letter in the middle of which the page was drawn again: the unfinished one before the caret is a part of it.
    if(word&&had){
      const {state}=word.editor, {head,empty,$head}=state.selection;
      if(empty&&$head.parentOffset>=had.length&&state.doc.textBetween(head-had.length,head)===had)word.editor.dispatch(state.tr.setSelection(TextSelection.create(state.doc,head-had.length,head)));
      else if(!text)return;
    }
    word?.insertText(text);
    if(text&&(!word||word.editor.state.doc===before))note.textContent="Text „"+text+"“ se nepodařilo vložit. Napište ho prosím znovu.";
  }
  /** Where the last undo or redo changed the text, until the page is drawn again. */
  let undone:number|null=null;
  let bookmark:{ctx:HybridContext,index:number,anchor:number,head:number,scroll:number,sourcePos:number}|undefined;
  /** The toolbar for the caret. `drawn`: the page was only drawn, nobody is in the text yet, so tracking prepares nothing. */
  function formatting(drawn=false) {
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
    // WORD-SLIDES-001: the title of a slide is one line like a heading; a slide has no heading styles and no page breaks.
    const slideTitle=slidesOn&&!!word&&!word.structural;
    for(const child of styleButtons){
      child.disabled=!word?.structural||slidesOn;
      child.setAttribute("aria-pressed",String(!!word&&Number(child.dataset.style)===level));
    }
    // Clipboard group: paste needs a cursor, cut and copy a selection.
    button("word-paste").disabled=!state;
    button("word-cut").disabled=button("word-copy").disabled=!state||state.selection.empty;
    button("word-break").disabled=!state||block?.type.name==="heading"||slideTitle;
    // WORD-INSERT-001: the Insert tab works at the caret; footnotes and formulas never go into a heading.
    for(const id of ["wi-pagebreak","wi-table","wi-figure","wi-equation"])button(id).disabled=!state&&!target||slideTitle;
    if(slidesOn)button("wi-pagebreak").disabled=true;
    button("wi-symbol").disabled=!state;
    button("wi-footnote").disabled=!state||block?.type.name==="heading"||(!word?.structural&&mapped[active??-1]?.block.kind==="heading")||slideTitle;
    // Beamer gives captions no numbers: a presentation gets no cross-references.
    button("wr-link").disabled=button("wi-footnote").disabled||slidesOn;
    button("wr-goto").disabled=!refNear();
    const cite=citeProblem();
    button("wc-sources").disabled=!!cite;
    button("wc-cite").disabled=!!cite||button("wi-footnote").disabled;
    button("wc-cite").title=cite??"Vložit citaci zdroje k místu s kurzorem · \\cite";
    button("wc-sources").title=cite??"Přidat a upravit zdroje práce";
    // WORD-REV-001: comments and changes, only in a paper (a ZIP or a thesis made in the Lab).
    const found=rules&&(state||captionNow())?reviewAt(state??captionNow()!.editor.state):null;
    // WORD-SLIDES-001: a comment or a tracked change inside a slide breaks the compile; a presentation has neither.
    button("wv-comment").disabled=!rules||button("wi-footnote").disabled||slidesOn;
    button("wv-comment").title=slidesOn?NO_REVIEW:rules?"Komentář k vybranému textu, bez výběru u kurzoru · \\highlight, \\comment (balíček changes)":
      "Komentáře jdou psát v práci vložené ze ZIPu nebo založené v Labu.";
    button("wv-next").disabled=!rules||!blocks.querySelector(".lab-rev");
    button("wv-resolve").disabled=!(found&&(found.kind==="comment"||found.kind==="highlight"));
    button("wv-accept").disabled=button("wv-reject").disabled=!(found&&(found.kind==="added"||found.kind==="deleted"||found.kind==="replaced"));
    button("wv-accept-all").disabled=!rules||!/\\(?:added|deleted|replaced)(?![A-Za-z@])/u.test(captured?.source??"");
    // WORD-REV-002: the switch shows the project's setting; tracking itself follows it in every block.
    button("wv-track").setAttribute("aria-pressed",String(trackPrefs.on));
    // In a presentation the switch only turns tracking off (it may be on from LaTeX mode).
    button("wv-track").disabled=slidesOn?!trackPrefs.on:!rules||paperMain===null;
    button("wv-track").title=slidesOn?NO_TRACKING_IN_SLIDES:trackTitle;
    syncTracker(drawn);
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
    if(slidesOn)return NO_REVIEW;
    if(!rules||paperMain===null)return "Komentáře jdou psát v práci vložené ze ZIPu nebo založené v Labu.";
    const word=editors.get(index)!;
    let id=reviewId(name);
    try{commentTr(word.editor.state,id,text);}catch(e){return problem(e);}
    const edits:SourceEdit[]=[];
    let savedMain=false;
    try{
      if(paperMain===ctx.rel){
        id=authorId(name,ctx.source);
        const setup=changesSetup(ctx.source,id,name,preambled);
        if(setup)edits.push(setup);
      }else{
        if(paperMain===sideFile)return "Hlavní soubor práce "+paperMain+" je otevřený vedle. Zavřete ho a zkuste to znovu.";
        const main=await invoke<{content:string;revision:string}>("read_document",{root:ctx.root,rel:paperMain});
        id=authorId(name,main.content);
        const setup=changesSetup(main.content,id,name,preambled);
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
    // A caption is an editor of its own: what stands in it is resolved there, never in the text the caret was in before.
    const cap=captionNow(), editor=cap?.editor??current()?.editor;
    const found=editor?reviewAt(editor.state):null;
    const isComment=found?.kind==="comment"||found?.kind==="highlight";
    if(!editor||!found||isComment!==comments)return comments?"U kurzoru není komentář.":"U kurzoru není sledovaná změna.";
    try{
      const tr=resolveReview(editor.state,found,accept), refused=cap?cap.settle(tr):(editor.dispatch(tr),null);
      if(refused!==null)return refused||note.textContent;
    }catch(e){return problem(e);}
    editor.focus();
    if(cap)nextNote="";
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
  /** What Další showed last: its editor (of a text or a caption) with its place there, and the selection it left. */
  let lastReview:{el:Element;editor?:WordView;pos:number;selection?:Selection}|null=null;
  function nextReview(){
    const all=[...blocks.querySelectorAll<HTMLElement>(".lab-rev")];
    if(!all.length){note.textContent="Na stránce nejsou komentáře ani změny.";return;}
    // While the caret stands where the last one left it, the one after that is next; otherwise the first one behind the selection.
    const last=lastReview, here=current()?.editor??captionNow()?.editor, sel=getSelection(), end=sel?.rangeCount?sel.getRangeAt(0):null, start=document.createRange();
    const stands=!!last&&(last.editor?last.editor===here&&!!last.selection?.eq(here.state.selection):!here);
    const shown=stands?all.findIndex(el=>el===last!.el||!!last!.editor?.dom.contains(el)&&last!.editor.posAtDOM(el,0)===last!.pos):-1;
    const found=all[shown>=0?(shown+1)%all.length:Math.max(0,all.findIndex(el=>{start.selectNode(el);return !end||start.compareBoundaryPoints(Range.END_TO_START,end)>=0;}))];
    lastReview={el:found,pos:-1};
    const entry=[...editors].find(([,w])=>w.editor.dom.contains(found)), editor=entry?.[1].editor??captionAt(found)?.editor;
    // Accept and Reject belong to what is shown now: the caret leaves the text shown before, also when this one is only to be read.
    active=null;target=null;captionIn=null;
    let only="";
    if(editor){
      const doc=editor.state.doc, pos=editor.posAtDOM(found,0);
      const atom=found.dataset.source!==undefined?doc.nodeAt(pos):null;
      const selection=atom?.type===wordSchema.nodes.raw?NodeSelection.create(doc,pos):TextSelection.near(doc.resolve(Math.min(pos,doc.content.size)));
      // The caret is in the caption before its selection moves: a click there would do the same.
      editor.focus();
      if(entry)active=entry[0];
      else{captionIn=found.closest(".lab-cap-rich");target=mapped.find(({element})=>element.contains(found))?.block??null;}
      editor.dispatch(editor.state.tr.setSelection(selection));
      lastReview={el:found,editor,pos,selection};
    }else{
      if(document.activeElement instanceof HTMLElement&&blocks.contains(document.activeElement))document.activeElement.blur();
      getSelection()?.removeAllRanges();
      const file=found.closest<HTMLElement>(".lab-part")?.dataset.file;
      only=file?` · Tato část je v souboru ${file}. Otevřete ho kliknutím do jejího textu, pak ji půjde přijmout nebo odmítnout.`:" · Tady se jen ukazuje. Přijmout nebo odmítnout ji jde v LaTeX režimu.";
    }
    // A change that goes on over the edge of a sheet is one tall frame for the browser: its first line goes to the middle of what is seen.
    found.scrollIntoView({block:"nearest",inline:"nearest"});
    const line=[...found.getClientRects()].find(r=>r.height>0)??found.getBoundingClientRect(), over=toolbar.offsetHeight;
    panel.scrollTop+=below(line.top)-Math.max(over+24,(over+panel.clientHeight-line.height/uiZoom())/2);
    // An animation, not a class: a changed attribute on a mark inside the editor is read back by ProseMirror and drops the mark.
    found.animate([{outline:"3px solid #f0b429",outlineOffset:"3px"},{outline:"3px solid #f0b429",outlineOffset:"3px",offset:.8},{outline:"3px solid transparent",outlineOffset:"3px"}],{duration:1600});
    note.textContent=(found.title||"Komentář nebo změna")+only;
    formatting();
  }
  // WORD-REV-002: tracked changes while writing. On and off is the project's "Sledovat změny" (the same setting as in
  // LaTeX mode); in Word mode the author's id comes from the main file of the paper, prepared as for a comment.
  type Author={root:string;main:string;id:string;name:string};
  // The last one stays known when Ctrl+Z takes its lines out of the preamble: Ctrl+Y may bring them back.
  let trackAuthor:Author|null=null, lastAuthor:Author|null=null, preparing=false, trackFailed="";
  // A message that must survive the redraw its own edit causes (the preamble of the open main file).
  let nextNote="";
  const takeNote=()=>{const text=nextNote;nextNote="";return text;};
  /** The lines added to the preamble draw the page anew: the caret stays at the same height of the window. */
  let caretHeld:(()=>void)|null=null;
  function holdCaret():(()=>void)|null{
    const at=active, top=()=>{const word=at===null?undefined:editors.get(at);return word?word.editor.coordsAtPos(word.editor.state.selection.head).top:null;}, was=top();
    return was===null?null:()=>{const now=top();if(now!==null&&Math.abs(now-was)>1)panel.scrollTop+=(now-was)/uiZoom();};
  }
  async function startTracking(name:string,auto=false):Promise<string|null>{
    const ctx=fresh();
    // Between an edit and its redraw the page is not ready: the automatic start just tries again later.
    if(auto&&!ctx)return null;
    if(!ctx||!rules||paperMain===null)return "Sledování změn jde zapnout v textu práce vložené ze ZIPu nebo založené v Labu.";
    const main=paperMain;
    let id:string, savedMain=false;
    try{
      if(main===ctx.rel){
        id=authorId(name,ctx.source);
        const setup=changesSetup(ctx.source,id,name,preambled);
        if(setup){
          const keep=holdCaret();
          if(!applyHybridEdits(ctx,[setup]))return "Balíček changes se nepodařilo doplnit.";
          caretHeld=keep;
        }
      }else{
        if(main===sideFile)return "Hlavní soubor práce "+main+" je otevřený vedle. Zavřete ho a zkuste to znovu.";
        const file=await invoke<{content:string;revision:string}>("read_document",{root:ctx.root,rel:main});
        id=authorId(name,file.content);
        const setup=changesSetup(file.content,id,name,preambled);
        if(setup){
          await invoke("save_document",{root:ctx.root,rel:main,content:file.content.slice(0,setup.from)+setup.insert+file.content.slice(setup.to),expectedRevision:file.revision});
          savedMain=true;
        }
      }
    }catch(e){return problem(e);}
    trackAuthor=lastAuthor={root:ctx.root,main,id,name};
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
  function syncTracker(drawn=false){
    if(mode==="latex"||!trackPrefs.on){setWordTracker(null);return;}
    if(!rules||paperMain===null){
      // The approved test copy: Word mode cannot track there, and it never writes untracked while tracking is on.
      // WORD-SLIDES-001: nor in a presentation, where a tracked change breaks the compile.
      const why=slidesOn?NO_TRACKING_IN_SLIDES:"Sledování změn tady funguje jen v LaTeX režimu. Přepněte do LaTeX režimu, nebo sledování vypněte.";
      setWordTracker({track:()=>{throw Error(why);},marks:()=>"refuse"});
      return;
    }
    const ctx=captured??labDocument();
    // Ctrl+Z may take the preamble lines back: then the author is prepared again before anything is tracked.
    if(trackAuthor&&ctx&&trackAuthor.main===ctx.rel&&ctx.root===trackAuthor.root){
      try{if(changesSetup(ctx.source,trackAuthor.id,trackAuthor.name,preambled))trackAuthor=null;}catch{trackAuthor=null;}
      if(!trackAuthor)trackPrefs.author=null;
    }
    const last=lastAuthor&&ctx&&lastAuthor.root===ctx.root&&lastAuthor.main===paperMain?lastAuthor:null;
    if(!trackAuthor&&last&&ctx!.rel===last.main){
      try{if(!changesSetup(ctx!.source,last.id,last.name,preambled)){trackAuthor=last;trackPrefs.author={id:last.id,name:last.name};}}catch{/* prepared below */}
    }
    if(trackAuthor&&ctx&&trackAuthor.root===ctx.root&&trackAuthor.main===paperMain){
      const id=trackAuthor.id;
      setWordTracker({track:(state,tr)=>trackTr(state,tr,id),marks:state=>trackedMarks(state,id)});
      return;
    }
    const name=profile.name.trim()||last?.name||"", key=(ctx?.root??"")+"|"+paperMain;
    // Until the author is ready nothing is written untracked.
    setWordTracker({track:()=>{throw Error(trackFailed===key?"Sledování změn se nepodařilo připravit. Vypněte ho a zapněte znovu (karta Revize).":
      name?"Připravuji sledování změn…":"Sledování změn je zapnuté, ale chybí jméno autora. Klikněte v kartě Revize na Sledovat změny.");},marks:()=>null});
    if(last&&ctx&&trackFailed!==key){
      // Ctrl+Z took its lines away: they are written again with the first change, so that Ctrl+Y can still bring everything back.
      setWordTracker({track:()=>{prepare();throw Error("Sledování změn se znovu připravuje. Napište to ještě jednou.");},marks:()=>null});
      return;
    }
    if(name&&ctx&&!drawn&&trackFailed!==key)prepare();
    function prepare(){
      if(preparing)return;
      preparing=true;
      // Not from inside a redraw (formatting() runs during one): the preamble edit comes after it.
      void new Promise(done=>setTimeout(done,0)).then(()=>startTracking(name,true)).then(message=>{if(message){trackFailed=key;note.textContent=message;}}).finally(()=>{preparing=false;formatting();});
    }
  }
  function trackOff(){
    document.dispatchEvent(new CustomEvent("word-track",{detail:false}));
    setWordTracker(null);trackFailed="";trackPrefs.author=null;lastAuthor=null;
    note.textContent="Sledování změn je vypnuté. Co je už označené, zůstává.";
    formatting();
  }
  initWordReview({comment:addComment,resolve:resolveHere,acceptAll:acceptAllHere,next:nextReview,
    note:message=>{note.textContent=message;},enabled:()=>!!rules&&active!==null,
    track:name=>startTracking(name),trackOff,tracking:()=>trackPrefs.on&&(!!trackAuthor||slidesOn)});
  // WORD-INSERT-001: a block object (table, figure, equation, page break) is one source line put at the caret.
  // In a paragraph group the paragraph is split there; otherwise the line follows the block. One undo step.
  let focusAt:number|null=null, tearing=false;
  /** A picture needs the package graphicx in the main file. Open here, the main file gets it in the same undo step;
   *  another one is read again and saved after the picture is in the text (checked revision). */
  const drawsPicture=(line:string)=>line.includes("\\includegraphics")&&!!rules&&!slidesOn&&paperMain!==null;
  const pictureSetup=(source:string,line:string)=>drawsPicture(line)&&paperMain===captured?.rel?graphicsSetup(source,setup):null;
  const pictureNote=(extra:SourceEdit|null)=>{if(extra)nextNote="Obrázek vložen, hlavní soubor dostal balíček graphicx. Zpět vrátí obojí (Ctrl+Z).";};
  async function pictureInMain(line:string,root:string,rel:string,others:string[]){
    const main=paperMain;
    if(!drawsPicture(line)||main===null||main===rel||!graphicsSetup(mainText??"",others))return;
    const say=(text:string)=>{nextNote=text;note.textContent=text;};
    try{
      if(main===sideFile)throw Error("je otevřený vedle");
      const file=await invoke<{content:string;revision:string}>("read_document",{root,rel:main}), extra=graphicsSetup(file.content,others);
      if(!extra)return;
      await invoke("save_document",{root,rel:main,content:file.content.slice(0,extra.from)+extra.insert+file.content.slice(extra.to),expectedRevision:file.revision});
      say(`Obrázek vložen, hlavní soubor ${main} dostal balíček graphicx. Zpět (Ctrl+Z) vrátí obrázek, balíček zůstane.`);
    }catch(e){say(`Obrázek je vložený, ale do hlavního souboru ${main} se nepodařilo doplnit \\usepackage{graphicx}: ${problem(e)}. Bez něj se práce nepřeloží.`);}
  }
  function objectsRefused(){
    if(!trackPrefs.on||mode==="latex")return false;
    note.textContent="Při sledování změn se tabulky, obrázky a rovnice nevkládají. Vypněte sledování (karta Revize), vložte je a sledování zapněte.";
    return true;
  }
  function insertBlock(line:string){
    if(objectsRefused())return false;
    if(slidesOn&&/^\\(?:newpage|clearpage|pagebreak)(?![A-Za-z@])/u.test(line)){note.textContent="Prezentace nemá stránky, konec stránky se do snímku nevkládá. Nový snímek přidá tlačítko + Nový snímek.";return false;}
    const root=captured?.root, rel=captured?.rel, others=setup;
    if(!putBlock(line))return false;
    if(root!==undefined&&rel!==undefined)void pictureInMain(line,root,rel,others);
    return true;
  }
  function putBlock(line:string){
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
      const extra=pictureSetup(captured.source,line);
      if(!applyHybridEdits(captured,extra?[extra,edit]:[edit]))return false;
      if(extra)start+=extra.insert.length;
      pictureNote(extra);
    }catch(e){note.textContent=String(e instanceof Error?e.message:e);return false;}
    focusAt=start;
    return true;
  }
  // ---- WORD-SLIDES-001: the slide buttons. Each is one narrow change of the source (word-slides.ts checks it against the
  // whole file) and one undo step; the slide is found again by where it starts in the current source. ----
  function slideAction(kind:SlideTool["id"],from:number|null){
    const ctx=fresh();
    if(!ctx||!slidesOn||!rules){note.textContent="Stránka se mezitím změnila. Zkuste to znovu.";return;}
    if(trackPrefs.on){note.textContent=NO_SLIDE_EDIT_TRACKED;return;}
    try{
      const slides=slidesOf(ctx.source,readPaper(ctx.source,setup,mainText).runs);
      const index=from===null?-1:slides.findIndex(x=>x.from===from);
      if(from!==null&&index<0)throw Error("Stránka se mezitím změnila. Zkuste to znovu.");
      const edit:SlideEdit=kind==="add"?addSlide(ctx.source,setup,index,mainText):kind==="copy"?duplicateSlide(ctx.source,setup,index,mainText):
        kind==="delete"?deleteSlide(ctx.source,setup,index,mainText):kind==="text"?addBody(ctx.source,setup,index,mainText):moveSlide(ctx.source,setup,index,kind==="up"?-1:1,mainText);
      const top=panel.scrollTop;
      if(!applyHybridEdit(ctx,{from:edit.from,to:edit.to,expected:edit.expected,insert:edit.insert},false)){note.textContent="Snímky zůstaly beze změny.";return;}
      // A deleted slide leaves the caret at the slide after it.
      slideAim={pos:edit.caret>=0?edit.caret:edit.from,select:kind==="add"||kind==="copy",top};
      note.textContent=nextNote=SLIDE_DONE[kind];
    }catch(e){note.textContent=problem(e);}
  }
  /** The buttons of a slide on its first card: ↑, ↓, Duplikovat, Smazat, + Nový snímek. */
  function slideHead(card:HTMLElement,index:number,raw:boolean):HTMLElement{
    const slide=slideList[index], head=document.createElement("div");
    head.className="lab-slide-head";
    const name=document.createElement("span");name.className="lab-slide-name";name.textContent=slideName(index,raw);
    const tools=document.createElement("span");tools.className="lab-slide-tools";
    tools.setAttribute("role","group");tools.setAttribute("aria-label","Úpravy snímku "+(index+1));
    for(const tool of slideTools(slideList,index)){
      const b=document.createElement("button");
      b.type="button";b.className="lab-slide-tool";b.dataset.slideTool=tool.id;
      b.textContent=tool.text;b.title=tool.title;b.setAttribute("aria-label",tool.label);b.disabled=tool.disabled;
      b.onclick=e=>{e.stopPropagation();slideAction(tool.id,slide.from);};
      tools.append(b);
    }
    head.append(name,tools);
    card.prepend(head);
    return head;
  }
  /** After a slide change: the caret in the title of the new, copied or moved slide (the new title selected, to be typed over). */
  function focusSlide(to:{pos:number;select:boolean;top:number}){
    panel.scrollTop=to.top;
    const found=slideFocus(mapped.map(({block},i)=>({from:block.anchor.from,editable:editors.has(i)})),to.pos);
    if(!found){mapped.find(({block})=>block.anchor.from>=to.pos)?.element.scrollIntoView({block:"nearest"});return;}
    const word=editors.get(found.index)!, doc=word.editor.state.doc;
    const selection=found.exact&&to.select?TextSelection.create(doc,1,Math.max(1,doc.content.size-1)):TextSelection.atStart(doc);
    word.editor.dispatch(word.editor.state.tr.setSelection(selection));
    word.editor.focus();
    active=found.index;target=null;formatting();
    // The head of the slide with its buttons, then the place with the caret.
    const at=mapped[found.index].element, head=found.index>0&&mapped[found.index-1].element.classList.contains("lab-slide-start")?mapped[found.index-1].element:null;
    head?.scrollIntoView({block:"nearest"});
    at.scrollIntoView({block:"nearest"});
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
    let extra:SourceEdit|null=null;
    try{
      const near=rules&&/^[ \t]*\n[ \t]*\S/u.test(found.ctx.source.slice(at))?"\n":"";
      extra=pictureSetup(found.ctx.source,line);
      const edit={from:at,to:at,expected:"",insert:"\n\n"+line+near};
      if(!applyHybridEdits(found.ctx,extra?[extra,edit]:[edit]))return false;
    }catch(e){note.textContent=String(e instanceof Error?e.message:e);return false;}
    pictureNote(extra);
    focusAt=at+2+(extra?.insert.length??0);
    return true;
  }
  /** After a change that the page shows already, what stands behind it only moves. */
  function moveAfter(block:ProjectedObject,edit:SourceEdit){
    const delta=edit.insert.length-edit.expected.length;
    for(const {block:other} of mapped)if(other!==block&&other.anchor.from>=edit.to){
      other.anchor={...other.anchor,from:other.anchor.from+delta,to:other.anchor.to+delta};
      if(other.edit)other.edit={...other.edit,from:other.edit.from+delta,to:other.edit.to+delta};
    }
    // The slide buttons find their slide by where it starts, and they are not drawn again either.
    for(const slide of slideList){
      if(slide.from>=edit.to)slide.from+=delta;
      if(slide.to>=edit.to)slide.to+=delta;
    }
  }
  /** An edit of an object. `quiet`: a cell or caption still being typed, so the page is not drawn again and the caret stays. */
  function applyObject(ctx:HybridContext,edit:SourceEdit,block:ProjectedObject,quiet:boolean){
    if(!quiet||ctx!==captured)return applyHybridEdit(ctx,edit,false);
    syncing=true;
    try{
      if(!applyHybridEdit(ctx,edit,false))return false;
      captured=labDocument();
      moveAfter(block,edit);
      return true;
    }finally{syncing=false;}
  }
  blocks.addEventListener("input",e=>{if(!(e.target as Element).closest(".ProseMirror"))pendingSoon();});
  /** Replaces (or with "" removes) an object's line; removing also drops one blank-line gap. */
  function replaceObject(block:ProjectedObject,line:string,quiet=false){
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
      if(applyObject(ctx,edit,block,quiet)){
        note.textContent=line?"Změna je ve zdroji. Uložte ji přes Ctrl+S.":"Objekt odstraněn. Zpět vrátí Ctrl+Z.";
        if(trackPrefs.on&&mode!=="latex")note.textContent=nextNote=UNTRACKED_NOTE;
        // The card stays until the page is drawn again; a further edit of it must find the new line.
        if(line)block.edit=block.anchor={from:at,to:at+line.length,expected:line};
        else if(target){target=null;formatting();}
        return true;
      }
    }catch(e){note.textContent=String(e instanceof Error?e.message:e);}
    return false;
  }
  /** WORD-UNLOCK-001: a figure, table or formula of the author with one place changed; the whole file is checked. */
  function replaceForeign(block:ProjectedObject,next:string,quiet=false){
    if(tearing)return false;
    const found=locate(block);
    if(!found){note.textContent="Zastaralý vizuální model. Počkejte na aktualizaci.";return false;}
    try{
      const span={from:found.at,to:found.at+found.old.length,expected:found.old};
      const edit=objectEdit(found.ctx.source,setup,{...block,anchor:span,edit:span} as PaperBlock,next,mainText);
      if(applyObject(found.ctx,edit,block,quiet)){
        note.textContent="Změna je ve zdroji. Uložte ji přes Ctrl+S.";
        // A caption writes its changes with tracking; a cell, a formula and a picture cannot.
        if(trackPrefs.on&&mode!=="latex"&&resolveAll(found.old,false)!==resolveAll(next,false))note.textContent=nextNote=UNTRACKED_NOTE;
        block.edit=block.anchor={from:found.at,to:found.at+next.length,expected:next};
        return true;
      }
    }catch(e){note.textContent=String(e instanceof Error?e.message:e);}
    return false;
  }
  const foreignHost=(block:ProjectedObject):ForeignHost=>({current:()=>block.edit!.expected,replace:(next,quiet)=>replaceForeign(block,next,quiet),rules:()=>rules!,
    root:()=>captured?.root??null,mainDir:()=>mainDir,graphicsPaths:()=>graphicPaths,note:message=>{note.textContent=message;},caret:()=>formatting()});
  lockedPictures.host=()=>({root:()=>captured?.root??null,mainDir:()=>mainDir,graphicsPaths:()=>graphicPaths});
  initWordInsert({current,inObject:()=>active===null&&!!target,refused:objectsRefused,insertBlock,note:message=>{note.textContent=message;},root:()=>captured?.root??null});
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
      const state=numberState();
      // With the look of the PDF the numbers of a text that was not compiled yet are counted from it.
      const shown=paperNumbers(aux,state);
      targets=applyNumbers(all&&own?workTargets(all,own,source):scanTargets(source).filter(t=>!t.foreign||mapped.some(({block})=>block.kind==="object"&&block.edit?.from===t.from)),shown);
      setTargets(targets,blocks,source,shown,state,shown!==aux);
      paintCites(blocks,shown?.cites??null,state,shown?.cites!==aux?.cites);
      countMissing(blocks);
      // WORD-MAIN-001: references of the author's own naming show the number of the last compile, if there is one.
      const known=new Map(shown?.labels??[]);
      setRawNumbers(known,shown?.captions,shown?.places);
      // The look of the PDF writes them itself, with the brackets of \eqref and the pages of \pageref.
      if(!pageLookOn())for(const el of blocks.querySelectorAll<HTMLElement>("[data-raw-ref]"))
{
        const text=el.dataset.source!.startsWith("\\page")?el.dataset.rawRef!:known.get(el.dataset.rawRef!)??el.dataset.rawRef!;
        if(el.textContent!==text)el.textContent=text;
      }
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
    if(compiled)retryLook();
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
        const {state}=word.editor, from=afterSelection(state), to=from, before=state.doc.resolve(from).nodeBefore;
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
    // Its author wrote \label on the line under the heading, or in a part that is only shown: the numbers know it, the list of targets does not.
    const place=found?null:labelPlace(labDocument()?.source??"",id);
    const shown=!fresh()?null:found?showSource(found.from):place===null?null:showSource(place,true);
    if(!shown&&!found&&place===null)for(const [rel,text] of work?.texts??[]){
      const from=rel===labDocument()?.rel?null:labelPlace(text,id);
      if(from!==null){void activate({rel,from});return;}
    }
    if(!shown){
      note.textContent=aux?.elsewhere.includes(id)?"Cíl odkazu je v jiném souboru práce.":otherLabels(labDocument()?.source??"").includes(id)?
        "Cíl odkazu je v chráněném LaTeXu.":"Cíl odkazu chybí. Změňte odkaz, nebo ho odstraňte.";
      return;
    }
    flash(shown);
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
      // The other files as they are now: a label another reference has just put there is not in the last compile yet.
      const others=[...(workNow()?.texts??[])].filter(([rel])=>rel!==ctx.rel).map(([,text])=>text);
      const id=found.id??freeLabel(found,[ctx.source,...others],aux?.elsewhere);
      if(!labelOk(id)&&!rules)return "Na tento cíl se odsud odkázat nedá. Odkaz vložte v LaTeX režimu.";
      const inside=!found.id&&found.kind==="heading"&&word.structural&&found.from>=span.from&&found.from<span.to;
      const own=index===undefined?null:spelled(mapped[index].block);
      const nth=inside&&own?headingsBefore(own,found.from):inside?scanTargets(ctx.source).filter(t=>t.kind==="heading"&&t.from>=span.from&&t.from<found.from).length:0;
      const {source,pos}=word.withAtom(Fragment.from(refNodes(id,found.kind,form)),range,inside?{nth,label:id}:undefined);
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
      const id=freeLabel(found,[ctx.source,...all.texts.values()],aux?.elsewhere);
      note.textContent="Přidávám značku do souboru "+found.rel+"…";
      const text=all.texts.get(found.rel)??"", index=text.slice(0,found.from).split("\n").length-1;
      await invoke("lab_label",{root:ctx.root,rel:found.rel,index,line:found.line,labelled:withLabel(found,id)});
      const message=fresh()===ctx?insertRef({...found,id},form,at):"Stránka se mezitím změnila. Značka je v souboru, odkaz vložte znovu.";
      note.textContent=message??"Odkaz vložen, cíl v souboru "+found.rel+" dostal značku. Zpět vrátí odkaz, značka zůstane.";
    }catch(e){note.textContent=String(e instanceof Error?e.message:e);}
    // The other file changed: the page, the list of targets and the labels of the other files are read again.
    schedule(true);
    void loadNumbers(auxFresh);
  }
  function openRefDialog(at?:RefClick){
    const word=at?[...editors.values()].find(w=>w.editor===at.editor):current();
    if(slidesOn&&!at){note.textContent=NO_REFS_IN_SLIDES;return;}
    if(!word){note.textContent="Klikněte nejdříve do textu, kam má odkaz přijít.";return;}
    refreshRefs(true);
    const {state}=word.editor, $from=state.doc.resolve(at?.range()?.from??afterSelection(state));
    const before=$from.parent.textBetween(0,$from.parentOffset," ",leaf=>
      leaf.type===wordSchema.nodes.ref?shownRef(leaf.attrs.id,leaf.attrs.form):leaf.type===wordSchema.nodes.cite?(leaf.attrs.tie?" ":"")+citeLabel(leaf.attrs as Cite):leaf.type===wordSchema.nodes.math?"…":leaf.isText?"":" ");
    const ctx=fresh();
    refDialog(ctx?targets.filter(t=>usable(t,ctx.source)):targets,{before,current:at?{id:at.id,form:at.form}:null},(choice,form)=>insertRef(choice,form,at));
  }
  initWordRefs({blocks,open:openRefDialog,goTo,near:refNear,scrollTo:el=>{
    panel.scrollTop+=below(el.getBoundingClientRect().top)-panel.clientHeight*0.4;
  }});
  // Footnotes are numbered in text order and listed at the bottom of the page, like Word's print layout.
  const footList=document.querySelector<HTMLOListElement>("#lab-footnotes")!;
  let footFrame=0;
  function listFootnotes(){
    cancelAnimationFrame(footFrame);
    footFrame=requestAnimationFrame(()=>{
      const marks=noteMarks(blocks), texts=marks.map(noteText);
      // The same notes stay as they are: on the sheets every one of them has its own place.
      if(texts.length!==footList.childElementCount||texts.some((text,i)=>listedNote(footList.children[i])!==text))
        footList.replaceChildren(...texts.map(text=>Object.assign(document.createElement("li"),{textContent:text})));
      footList.hidden=!marks.length;
      numberNotes(blocks,footList);
      notesListed();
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
    if(box.top<top+8||box.bottom>area.bottom-20)panel.scrollTop+=(box.top-top-(area.bottom-top)*0.35)/uiZoom();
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
  // WORD-SPELL-001: Czech spell check of the editable blocks in Word mode (word-spell-ui.ts). It only reads them;
  // a correction chosen in the right-click menu is one transaction of its block, like typing.
  initWordSpell({blocks,note:message=>{note.textContent=message;},active:()=>mode==="word"&&!pageSelect,
    enabled:()=>spellPrefs.on,tracking:wordTracking,
    targets:()=>{
      const langs=blockLanguages(mapped.map(({block})=>(block as PaperBlock).look));
      return [...editors].map(([index,word])=>({view:word.editor,lang:langs[index]??"cs"}));
    }});
  document.addEventListener("keydown",e=>{
    if(mode==="latex"||!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=="f"||e.shiftKey||e.altKey)return;
    e.preventDefault();e.stopPropagation();findInput.focus();findInput.select();
  },true);
  /** Nothing lies over the page (the finished PDF, the Backstage, a dialog): what changes in it can be seen. */
  const pageOnTop=()=>{const r=panel.getBoundingClientRect();return panel.contains(document.elementFromPoint(r.left+8,r.top+r.height/2));};
  // Nothing on the page has the caret (the only slide was deleted): Zpět and Znovu work from the keyboard all the same.
  document.addEventListener("keydown",e=>{
    if(mode==="latex"||switching||!blocks.childElementCount||e.defaultPrevented||e.target!==document.body||e.altKey||!(e.ctrlKey||e.metaKey)||document.querySelector("dialog[open]"))return;
    const key=e.key.toLowerCase();
    // Last: it measures the page, which typing must not pay for.
    if(key!=="z"&&key!=="y"||!pageOnTop())return;
    e.preventDefault();
    if(key==="y"||e.shiftKey)redo(view);else undo(view);
  });
  // The caret stays in the text, so the next letters and Ctrl+Z go there. Text of a cell or caption is written first: it is the last step.
  for(const [id,step] of [["word-undo",undo],["word-redo",redo]] as const){
    button(id).onmousedown=e=>e.preventDefault();
    button(id).onclick=()=>{commitPendingFields();step(view);};
  }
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
    refusalBox.hidden=true;closePageLook();
    slidesOn=false;slideList=[];slidesIntro.hidden=true;setSlides(false);blocks.removeAttribute("data-slides");
    endPageSelect();
    if(png){URL.revokeObjectURL(png);png="";}
    paperNote.hidden=true;
    for(const word of editors.values()) word.editor.destroy();
    // Removing a focused table cell or caption fires blur; that is not an edit by the author.
    tearing=true;
    try{closeCaptions(blocks);editors.clear();active=null;captionIn=null;formatting();blocks.replaceChildren();mapped=[];shownParts=[];found=[];foundAt=-1;}finally{tearing=false;}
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
    // Only the caret: with the whole block selected, the first letter typed would replace it.
    view.dispatch({selection:{anchor:anchor.from},
      effects:EditorView.scrollIntoView(anchor.from,{y:"center"})});
    view.focus();
  }
  function render(ctx:HybridContext, data:Projection) {
    // A place in the page that was drawn belongs to its file.
    const now=ctx.root+"\0"+ctx.rel, moved=drawn!==now, onPage=moved&&workRoot===ctx.root&&!!work?.items.some(i=>i.rel===ctx.rel);drawn=now;
    if(moved){focusAt=null;caretTo=null;target=null;slideAim=null;}
    const field=!moved&&blocks.contains(document.activeElement)?document.activeElement!.closest(".lab-object[data-object]"):null;
    const cards=()=>[...blocks.querySelectorAll<HTMLElement>(".lab-object[data-object]")];
    const kept=field&&rememberField(field), caption=field&&rememberCaption(field), keptAt=field?cards().indexOf(field as HTMLElement):-1;
    const keptOf=field?cards().map(c=>c.dataset.object).join():"";
    const focused=active===null?undefined:editors.get(active);
    const restore=!moved&&focused?.editor.hasFocus() ? {index:active!,selection:focused.editor.state.selection,doc:focused.editor.state.doc} : undefined;
    const back=moved?null:undone, before=back!==null&&restore?new Map([...editors].map(([i,w])=>[i,w.editor.state.doc] as const)):null;undone=null;
    clear();
    setThesis(data.thesis);
    setPaper(!!data.paper);setImportedLists(!!data.paper);
    setup=data.setup??[];
    mainText=data.paper&&data.main?data.main.text.replace(/\r\n?/gu,"\n"):null;
    preambled=data.paper?preambleTexts(mainText??ctx.source,[...data.files??[],{rel:ctx.rel,text:ctx.source}],setup):[];
    setUnits([mainText??ctx.source,...setup,...mainText===null?[]:[ctx.source]]);setCode([mainText??ctx.source,...setup,ctx.source]);
    rules=data.paper?readRules(ctx.source,setup,mainText):null;
    // WORD-SLIDES-001: a presentation. "<" at the start of an item is written behind {}; no comments, no tracking.
    slidesOn=!!rules?.slides;setSlides(slidesOn);
    citing=!data.paper?data.thesis?THESIS_SETUP:NO_SETUP:
      mainText===null?citeSetup(ctx.source,setup):citeSetup(mainText,[...setup.filter(t=>t!==data.main!.text),ctx.source]);
    workRoot=ctx.root;
    // WORD-UNLOCK-001: TeX looks for the pictures of the author from the folder of the main file.
    const mainRel=data.paper?(data.main?.rel??ctx.rel):null;
    paperMain=slidesOn?null:mainRel;
    mainDir=mainRel===null?null:mainRel.includes("/")?mainRel.slice(0,mainRel.lastIndexOf("/")):"";
    graphicPaths=mainRel===null?[]:graphicsPathsOf(mainRel,[...data.files??[],...data.main?[data.main]:[],{rel:ctx.rel,text:ctx.source}]);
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
      if(data.main)blocks.append(back); // the main file itself, when it is empty: there is no other text to open
      note.textContent=why;
      bookmark=undefined;goal=null;typedAhead=instead="";catcher.blur();
      refreshRefs(true);
      return;
    }
    // The pictures of a kept part are looked for again when \graphicspath changes.
    const rulesKey=rules?keyOf(rules)+graphicPaths.join("\0"):"";
    blocks.toggleAttribute("data-paper",!!paper);
    // WORD-SLIDES-001: the slides of the open file; each card of a slide gets its role (classes, the buttons on the first one).
    slideList=slidesOn&&own&&!own.locked?slidesOf(ctx.source,own.runs):[];
    const slideRoles:(SlideCard|null)[]=slideList.length?slideCards(own!.runs,slideList):[];
    blocks.toggleAttribute("data-slides",slidesOn&&!!paper&&!paper.locked);
    slidesIntro.hidden=!blocks.hasAttribute("data-slides");
    if(slidesOn)noteSlidesProject(ctx.root,true);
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
    const all=items??structuralRuns(ctx.source,data.blocks).map((run,index):WorkItem=>({rel:ctx.rel,index,run}));
    openPageLook(mainText??ctx.source,setup.includes(ctx.source)||mainText===null?setup:[...setup,ctx.source]);
    planPage(all,rel=>rel===ctx.rel?ctx.source:work?.texts.get(rel)??"",data.paper?rules:null);
    for(const [place,item] of all.entries()){
      if(item.rel!==ctx.rel){
        if(item.child)continue;
        mountPart(place);
        const part=partOf(item,rulesKey);
        part.item=item;
        shownParts.push(part);blocks.append(part.card);
        placePart(place,part.card,part.view);
        continue;
      }
      mountPart(place);
      const {index,run:{block,model:group}}=item;
      const card=document.createElement("article");
      card.className="lab-object";card.dataset.kind=block.kind;
      // WORD-SLIDES-001: a slide is drawn by classes on its consecutive cards (cardAt needs the cards right in #lab-blocks).
      const role=slideRoles[index]??null, titled=isSlideHeading(role);
      card.classList.add(...slideClasses(role));
      if(block.kind==="opaque"&&role?.role!=="start")card.title="Chráněný LaTeX · upravte ve zdroji";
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
        renderObject(card,object,{replace:(line,quiet)=>replaceObject(block,line,quiet),root:()=>captured?.root??null,
          note:(message,keep)=>{note.textContent=message;if(keep)nextNote=message;}});
        card.addEventListener("focusin",()=>{active=null;target=block;formatting();});
      }else if(foreign){
        renderForeign(card,foreign,foreignHost(block));
        if(foreign.type==="table")lookTable(card,foreign,block.edit!.expected);
        else if(foreign.type==="figure")lookFigure(card,foreign,block.edit!.expected);
        card.addEventListener("focusin",e=>{active=null;target=block;captionIn=(e.target as Element).closest(".lab-cap-rich");formatting();});
      }else if(block.kind==="object"){
        card.dataset.kind="opaque";card.title="Chráněný LaTeX · upravte ve zdroji";
        const pre=document.createElement("pre");pre.textContent=block.text;card.append(pre);
      }else if(block.edit&&model){
        const host=document.createElement("div");
        // WORD-SLIDES-001: the title of a slide behaves like a heading: one line, no Enter, no list, no line break.
        host.className=titled?"lab-word-heading lab-slide-heading":group?"lab-word-text lab-structural":block.kind==="heading"?"lab-word-heading":"lab-word-text";
        host.dataset.level=String(block.level);
        card.append(host);
        holdsTyped(host,pause=>editors.get(index)?.settle(pause));
        editors.set(index,mountWordBlock(host,model,titled?(role!.role==="title"?"Nadpis snímku":"Podnadpis snímku"):group?"Text dokumentu":block.kind==="heading"?"Text nadpisu":"Text odstavce",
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
              const from=spelling?.start??span.from, to=spelling?from+spelling.source.length:block.anchor.to+delta;
              block.anchor={...block.anchor,from:spelling?from:block.anchor.from,to,expected:captured!.source.slice(spelling?from:block.anchor.from,to)};
              block.edit={from,to:spelling?to:span.to+delta,expected:spelling?spelling.source:next};
              if(spelling)(block as PaperBlock).layout=spelling.layout;
              moveAfter(block,edit);
              note.textContent="Změna je ve zdroji. Uložte ji přes Ctrl+S.";
            }finally{syncing=false;}
          },()=>{active=index;target=null;formatting();},message=>{note.textContent=message;},!!group&&!titled,{ready:()=>!!fresh(),keep:(text,had)=>{instead=typedAhead?"":had;typedAhead+=text;}}));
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
          if(slidesOn&&shown.label==="Nastavení práce")shown.label="Nastavení prezentace";
          card.dataset.word=shown.kind==="hidden"?"comment":shown.kind;
          card.classList.add("lab-paper-"+shown.kind);
          paintChip(chip,shown,item.why);
          // START-001: the thesis settings and front pages open the Údaje práce form; Hybrid mode stays the way for anything else.
          if(detailsChip(chip,shown.label))chip.onclick=()=>{void editDocumentDetails({orElse:()=>{const ctx=fresh();if(ctx)jump(ctx,block.anchor);}});};
          // The text of the file it reads follows on the page.
          if(item.child)card.hidden=true;
        }
        // WORD-SLIDES-001: the start of a slide shows its name and buttons instead of a locked chip.
        if(role?.role!=="start")card.append(chip);
      }
      const head=role&&(role.role==="start"||role.role==="raw")?slideHead(card,role.slide,role.role==="raw"):null;
      const source=document.createElement("button");
      source.type="button";source.className="btn lab-source-link";source.textContent="Přejít na zdroj";
      source.onclick=()=>{const ctx=fresh();if(ctx)jump(ctx,block.anchor);};
      // In the header of a slide next to its name; at the card's corner it would lie over the slide buttons.
      if(head)head.firstElementChild!.after(source);else card.append(source);
      mapped.push({element:card,block});blocks.append(card);
      placePart(place,card,editors.get(index)?.editor??null);
    }
    if(target){
      // The page was drawn again: keep the same object as the insert place, or none if it is gone.
      const from=locate(target)?.at;
      target=from===undefined?null:mapped.find(({block})=>block.kind==="object"&&block.edit?.from===from)?.block??null;
    }
    // clear() set the toolbar for an empty page: the switches of the Revize tab follow the drawn one without a click.
    formatting(!target);
    const hint=paper?.locked??(paper?(slidesOn?SLIDES_NOTE:"Klikněte do textu. Šedé části jsou zamčené a v souboru se nemění."):"Klikněte do textu nebo nadpisu. Přesnou sazbu zobrazuje PDF.");
    lookHint=mode==="word"&&!slidesOn&&!paper?.locked?{text:hint,shown:hint+lookPart()}:null;
    note.textContent=failed||takeNote()||(lookHint?.shown??hint);
    failed="";
    // After an Insert-tab object: a new table gets the caret in its first cell, otherwise the text after it.
    const placed=focusAt;focusAt=null;
    const caret=caretTo;caretTo=null;
    const slideTo=slideAim;slideAim=null;
    const aim=goal?.rel===ctx.rel?goal:null;goal=null;
    refreshRefs(true);
    pagePlaced();
    const at=placed===null?-1:mapped.findIndex(({block})=>block.anchor.from>=placed);
    if(aim)takeAim(aim);
    else if(slideTo)focusSlide(slideTo);
    else if(at>=0){
      const cell=mapped[at].block.anchor.from===placed?mapped[at].element.querySelector<HTMLElement>(".lab-table th,.lab-table td"):null;
      const all=[...editors.keys()].sort((a,b)=>a-b), next=all.find(i=>i>at||(i===at&&!cell));
      // What is typed next would become a part of the heading under the picture or the formula, so the caret stays at the end of the text above it.
      const over=next!==undefined&&editors.get(next)!.editor.state.doc.firstChild?.type===wordSchema.nodes.heading?all.filter(i=>i<at&&editors.get(i)!.editor.state.doc.lastChild?.type!==wordSchema.nodes.heading).pop():undefined;
      if(cell){cell.focus();getSelection()?.selectAllChildren(cell);}
      else if(over!==undefined){
        const word=editors.get(over)!;
        word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.atEnd(word.editor.state.doc)));
        word.editor.focus();
      }
      else if(next!==undefined){
        const word=editors.get(next)!;
        word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.atStart(word.editor.state.doc)));
        word.editor.focus();
      }else if(mapped[at].block.kind==="object"){target=mapped[at].block;formatting();}
      (cell??mapped[at].element).scrollIntoView({block:"nearest"});
    }else if((kept||caption)&&cards().map(c=>c.dataset.object).join()===keptOf){
      if(kept)restoreField(cards()[keptAt],kept);
      if(caption)restoreCaption(cards()[keptAt],caption);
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
    if(back!==null&&!aim)showChange(back,before);
    if(caretHeld){
      // The browser moves the page on its own after the redraw, and the sheets are laid out once more: a while, or until the reader does something.
      const keep=caretHeld, until=performance.now()+700, stop=new AbortController();caretHeld=null;
      for(const kind of ["wheel","keydown","pointerdown"])window.addEventListener(kind,()=>stop.abort(),{capture:true,signal:stop.signal});
      const hold=()=>{if(stop.signal.aborted)return;keep();if(performance.now()<until)requestAnimationFrame(hold);else stop.abort();};
      hold();
    }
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
      const shown=showSource(aim.from,aim.near);
      flash(shown);
      // From the panel of the check: it keeps the focus, so the student can go on to the next finding.
      if(aim.near){if(aim.back instanceof HTMLElement&&aim.back.isConnected)aim.back.focus({preventScroll:true});return;}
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
    if(aim.top!==undefined)panel.scrollTop+=(entry.element.getBoundingClientRect().top-aim.top)/uiZoom();
  }
  function schedule(force=false){
    if(mode==="latex"||syncing||switching) return;
    if(!force && fresh()){selectFromSource();return;}
    clearTimeout(timer);
    const token=++ticket;
    if(composes()){timer=window.setTimeout(()=>schedule(force),60);return;}
    if(active!==null)editors.get(active)?.settle(true);
    captured=null;
    note.textContent="Načítám strukturu…";
    timer=window.setTimeout(async()=>{
      if(token!==ticket)return;
      let ctx=labDocument();
      if(!ctx){target=null;typedAhead=instead="";clear();note.textContent="Otevřete soubor s textem práce.";return;}
      try{
        const data=await invoke<Projection>("lab_analyze",{context:request(ctx)});
        if(token!==ticket||mode==="latex")return;
        if(savedOnly(ctx))ctx=labDocument()!;
        if(!isCurrent(ctx)||composes()){schedule(true);return;}
        if(active!==null)editors.get(active)?.settle(true);
        captured=ctx;
        render(ctx,data);
      }catch(e){if(token===ticket){typedAhead=instead="";goal=null;catcher.blur();clear();showError(e);}}
    },90);
  }
  function switchMode(next:Mode){
    if(next===mode)return;
    commitPendingFields();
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
    if(next==="latex"){goal=null;ticket++;clearTimeout(timer);captured=null;target=null;typedAhead=instead="";clear();dropParts(new Set());}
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
  let viewMark:{index:number|null;anchor:number;head:number;scroll:number;keep:()=>void}|null=null;
  document.addEventListener("word-view",event=>{
    if((event as CustomEvent<boolean>).detail){
      const word=current();
      viewMark={index:word?active:null,anchor:word?.editor.state.selection.anchor??0,head:word?.editor.state.selection.head??0,scroll:panel.scrollTop,keep:holdPlace()};
      return;
    }
    const mark=viewMark;viewMark=null;
    if(!mark)return;
    panel.scrollTop=mark.scroll;
    const word=mark.index===null?undefined:editors.get(mark.index);
    // The sheets above may have changed with the new PDF: the reader stays at the same text.
    if(!word){mark.keep();return;}
    const doc=word.editor.state.doc, at=(pos:number)=>doc.resolve(Math.min(doc.content.size,Math.max(0,pos)));
    word.editor.dispatch(word.editor.state.tr.setSelection(TextSelection.between(at(mark.anchor),at(mark.head))));
    word.editor.focus();
    panel.scrollTop=mark.scroll;mark.keep();
    active=mark.index;formatting();
  });
  document.addEventListener("hybrid-buffer",e=>{
    const update=(e as CustomEvent<ViewUpdate|null>).detail;
    if(update?.docChanged){
      undone=null;
      if(mode!=="latex"&&update.transactions.some(t=>t.isUserEvent("undo")||t.isUserEvent("redo")))update.changes.iterChangedRanges((_from,_to,from)=>{undone=from;});
    }
    formatting();schedule();if(mode!=="latex")refreshRefs();});
  changeListeners.push(()=>schedule());
}


