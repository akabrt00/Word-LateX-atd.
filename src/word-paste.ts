import { Fragment, Slice, type Node } from "prosemirror-model";
import { isReviewMark, MAX_MARKS, wordSchema } from "./word-syntax.ts";
import { MAX_DEPTH, flatten, isList, rebuild, type Unit } from "./word-lists.ts";
import { headingProblem } from "./word-structure.ts";
import { reviewAtom } from "./word-review.ts";

/** The part of a DOM node that the converter reads; a parsed document from DOMParser satisfies it. */
export type DomLike = {
  nodeType:number; nodeName:string; nodeValue:string|null;
  childNodes:ArrayLike<DomLike>; getAttribute?(name:string):string|null;
};
export type RichPaste = { blocks:Node[]; simplified:string[] };

/** Clipboard HTML above these limits is not interpreted; the paste falls back to plain text. */
export const LIMITS={html:2_000_000,nodes:50_000,depth:200};

type Style = { bold:boolean; italic:boolean; boldInner:boolean; smallcaps:boolean; mono:boolean; underline:boolean; script:""|"sup"|"sub" };
const PLAIN:Style={bold:false,italic:false,boldInner:false,smallcaps:false,mono:false,underline:false,script:""};
const sameStyle=(a:Style,b:Style)=>a.bold===b.bold&&a.italic===b.italic&&a.boldInner===b.boldInner&&
  a.smallcaps===b.smallcaps&&a.mono===b.mono&&a.underline===b.underline&&a.script===b.script;
type Run = (Style & { kind:"text"; text:string }) | { kind:"break" };
type ListInfo = { key:string; root:string; depth:number; ordered:boolean };

const BLOCK=new Set(["P","DIV","LI","DT","DD","TR","TD","TH","TABLE","THEAD","TBODY","TFOOT","UL","OL","DL",
  "BLOCKQUOTE","PRE","ADDRESS","SECTION","ARTICLE","HEADER","FOOTER","MAIN","NAV","ASIDE","FIGURE","FIGCAPTION",
  "CAPTION","BODY","HTML","H1","H2","H3","H4","H5","H6","HR"]);
const SKIP=new Set(["HEAD","STYLE","SCRIPT","TITLE","META","LINK","TEMPLATE","NOSCRIPT","SVG","MATH","OBJECT",
  "IFRAME","CANVAS","VIDEO","AUDIO","SELECT","BUTTON","INPUT","TEXTAREA","XML"]);
// Characters the LaTeX projection rejects or that carry no visible text in Word output.
const INVISIBLE=/[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200d\u2060\ufeff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/gu;
const SPACE=/[ \t\n\r\f\u000b\u2028\u2029]+/gu;
const NUMBERED=/^(\d+|[a-z]|[ivxlcdm]+)[.)]$/iu;

function css(style:string, name:string) {
  const match=new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`,"iu").exec(style);
  return match?match[1].trim().toLowerCase():null;
}

/**
 * Converts clipboard HTML (Microsoft Word, Edge) into blocks the LaTeX projection can encode: paragraphs,
 * headings 1–3, bold, italic, small caps, monospace, underline, superscript and subscript (also combined), line breaks and bullet or numbered lists up to three levels.
 * Everything else becomes plain text and is named in `simplified`. Only the given DOM is read: nothing is
 * executed, loaded or inserted into the page.
 */
export function richPaste(root:DomLike):RichPaste|null {
  const blocks:{level:number;runs:Run[];list:ListInfo|null}[]=[];
  const simplified=new Set<string>();
  let runs:Run[]=[], level=0, item:ListInfo|null=null, visited=0, lists=0;
  const finish=()=>{
    if(runs.some(run=>run.kind==="text"&&run.text.replace(/[ \u00a0]/gu,"")))blocks.push({level,runs,list:item});
    runs=[];
  };
  const text=(value:string,style:Style)=>{
    const clean=value.replace(INVISIBLE,"").replace(SPACE," ");
    if(clean)runs.push({...style,kind:"text",text:clean});
  };
  const walk=(node:DomLike,style:Style,heading:number,stack:ListInfo[],depth:number)=>{
    if(++visited>LIMITS.nodes||depth>LIMITS.depth)throw Error("Obsah schránky je příliš rozsáhlý.");
    if(node.nodeType===3){text(node.nodeValue??"",style);return;}
    if(node.nodeType!==1&&node.nodeType!==9&&node.nodeType!==11)return;
    const tag=node.nodeName.toUpperCase();
    if(SKIP.has(tag)||tag.includes(":")&&tag!=="O:P")return;
    const attr=(name:string)=>node.getAttribute?.(name)??"";
    if(/(?:^| )lab-(?:raw|fn|math|ref|cite)(?: |$)/u.test(attr("class")))simplified.add("citace, odkazy, vzorce a štítky jako prostý text");
    const review=/(?:^| )lab-rev(?: |$)/u.test(attr("class"));
    if(review)simplified.add("komentáře a sledované změny jako prostý text");
    if(/(?:^| )lab-labelled(?: |$)/u.test(attr("class")))simplified.add("popisky položek seznamu");
    const inline=attr("style");
    if(css(inline,"display")==="none"||css(inline,"mso-hide")==="all"||css(inline,"visibility")==="hidden")return;
    if(tag==="IMG"){simplified.add("obrázky");return;}
    if(tag==="BR"){
      if(heading){text(" ",style);simplified.add("zalomení řádku v nadpisu jako mezera");}
      else runs.push({kind:"break"});
      return;
    }
    const next={...style};
    const bold=()=>{if(!next.bold)next.boldInner=next.italic;next.bold=true;};
    if(tag==="B"||tag==="STRONG")bold();
    if(tag==="I"||tag==="EM"||tag==="CITE"||tag==="DFN"||tag==="VAR")next.italic=true;
    const weight=css(inline,"font-weight");
    if(weight){
      if(/^(bold|bolder|[6-9]00)$/u.test(weight))bold();
      else if(/^(normal|lighter|[1-5]00)$/u.test(weight))next.bold=false;
    }
    const slant=css(inline,"font-style");
    if(slant)next.italic=slant==="italic"||slant==="oblique"?true:slant==="normal"?false:next.italic;
    // Formats of the Home tab: Word writes them as inline CSS, web pages mostly as tags.
    if(tag==="U"||tag==="INS"&&!review)next.underline=true;
    const decoration=css(inline,"text-decoration")??css(inline,"text-decoration-line");
    if(decoration)next.underline=decoration.includes("underline")?true:decoration==="none"?false:next.underline;
    if(css(inline,"text-underline")==="single")next.underline=true;
    if(tag==="SUP")next.script="sup";
    if(tag==="SUB")next.script="sub";
    const align=css(inline,"vertical-align");
    if(align==="super")next.script="sup";else if(align==="sub")next.script="sub";else if(align==="baseline")next.script="";
    const variant=css(inline,"font-variant")??css(inline,"font-variant-caps");
    if(variant)next.smallcaps=variant.includes("small-caps");
    if(tag==="CODE"||tag==="KBD"||tag==="SAMP"||tag==="TT")next.mono=true;
    const family=css(inline,"font-family");
    if(family&&/courier|consolas|monospace|menlo|lucida console/u.test(family))next.mono=true;
    if(css(inline,"text-decoration")?.includes("line-through")||tag==="S"||tag==="STRIKE"||tag==="DEL")simplified.add("přeškrtnutí");
    // Word writes the list number or bullet glyph into a span marked mso-list:Ignore.
    if(css(inline,"mso-list")==="ignore"){
      const marker=textOf(node).replace(INVISIBLE,"").replace(/[\s\u00a0]+/gu,"");
      if(item)item.ordered=NUMBERED.test(marker);
      return;
    }
    const headingTag=/^H([1-6])$/u.exec(tag);
    const block=BLOCK.has(tag);
    let ownHeading=heading, ownStack=stack;
    const outerItem=item;
    if(block){
      finish();
      if(headingTag){
        const n=Number(headingTag[1]);
        if(n>3)simplified.add("nadpisy nižší než 3. úrovně jako odstavce");
        ownHeading=n<=3?n:0;
      }
      level=ownHeading;
      if(tag==="UL"||tag==="OL"){const key=`h${lists++}`;ownStack=[...stack,{key,root:stack[0]?.root??key,depth:stack.length,ordered:tag==="OL"}];}
      if(tag==="LI"){
        const list=stack[stack.length-1];
        item=list?{...list}:null;
      }
      // Word list paragraph: mso-list:l3 level2 lfo4. The marker span decides bullet or number.
      const word=/l(\d+)\s+level(\d+)\s+lfo(\d+)/iu.exec(css(inline,"mso-list")??"");
      if(word&&tag==="P")item={key:`w${word[3]}`,root:`w${word[3]}`,depth:Number(word[2])-1,ordered:false};
      if(tag==="TD"||tag==="TH")simplified.add("tabulky jako odstavce");
    }
    for(const child of Array.from(node.childNodes))walk(child,next,ownHeading,ownStack,depth+1);
    if(block){finish();level=heading;item=outerItem;}
  };
  walk(root,{...PLAIN},0,[],0);
  finish();
  if(!blocks.length)return null;
  const units:Unit[]=[];
  let types:("bullet_list"|"ordered_list")[]=[], group=-1, lastKey="";
  blocks.forEach(({level,runs,list},index)=>{
    const content=inlineContent(runs,simplified);
    if(!list){
      units.push({block:level?wordSchema.nodes.heading.create({level},content):wordSchema.nodes.paragraph.create(null,content),depth:-1,types:[],group:index});
      group=-1;lastKey="";
      return;
    }
    if(level)simplified.add("nadpis v seznamu jako položka");
    let depth=list.depth;
    if(depth>=MAX_DEPTH){simplified.add(`seznam hlouběji než ${MAX_DEPTH} úrovně zploštěn`);depth=MAX_DEPTH-1;}
    // A new top-level <ul>/<ol>, or another Word list (lfo), starts a separate list.
    if(group<0||list.root!==lastKey){group=index;types=[];}
    lastKey=list.root;
    types=types.slice(0,depth);
    while(types.length<depth)types.push(types[types.length-1]??"bullet_list");
    types.push(list.ordered?"ordered_list":"bullet_list");
    units.push({block:wordSchema.nodes.paragraph.create(null,content),depth,types:[...types],group});
  });
  return {blocks:rebuild(units),simplified:[...simplified]};
}

/** Collapses spaces like an HTML renderer, trims block edges and the spaces around line breaks. */
function inlineContent(runs:Run[],simplified:Set<string>):Node[] {
  const out:Run[]=[];
  let space=true;
  for(const run of runs){
    if(run.kind==="break"){
      const last=out[out.length-1];
      if(last?.kind==="text")last.text=last.text.replace(/ +$/u,"");
      if(last&&last.kind!=="break")out.push(run);
      else if(last?.kind==="break")simplified.add("opakované zalomení řádku sloučeno");
      space=true;
      continue;
    }
    let value="";
    for(const c of run.text){
      if(c===" "){if(!space)value+=c;space=true;}
      else{value+=c;space=false;}
    }
    if(!value)continue;
    const last=out[out.length-1];
    if(last?.kind==="text"&&sameStyle(last,run))last.text+=value;
    else out.push({...run,text:value});
  }
  while(out[out.length-1]?.kind==="break")out.pop();
  const lastRun=out[out.length-1];
  if(lastRun?.kind==="text")lastRun.text=lastRun.text.replace(/[ \u00a0]+$/u,"");
  const first=out[0];
  if(first?.kind==="text")first.text=first.text.replace(/^[ \u00a0]+/u,"");
  return out.filter(run=>run.kind==="break"||run.text).map(run=>{
    if(run.kind==="break")return wordSchema.nodes.hard_break.create();
    const marks=[];
    if(run.bold)marks.push(wordSchema.marks.bold.create({inner:run.boldInner&&run.italic}));
    if(run.italic)marks.push(wordSchema.marks.italic.create());
    if(run.smallcaps)marks.push(wordSchema.marks.smallcaps.create());
    if(run.mono)marks.push(wordSchema.marks.mono.create());
    if(run.underline)marks.push(wordSchema.marks.underline.create());
    if(run.script)marks.push(wordSchema.marks[run.script].create());
    if(marks.length>MAX_MARKS){simplified.add(`více než ${MAX_MARKS} formáty na jednom textu`);marks.length=MAX_MARKS;}
    return wordSchema.text(run.text,marks);
  });
}

function textOf(node:DomLike):string {
  if(node.nodeType===3)return node.nodeValue??"";
  return Array.from(node.childNodes).map(textOf).join("");
}

/**
 * Slice for ProseMirror. A single paragraph or heading is pasted as inline content of the block at the cursor.
 * Headings and lists at either edge stay closed, so they keep their kind instead of merging into the paragraph.
 */
export function richSlice(blocks:Node[]) {
  if(blocks.length===1&&!isList(blocks[0]))
    return new Slice(Fragment.from(wordSchema.nodes.paragraph.create(null,blocks[0].content)),1,1);
  const open=(node:Node)=>node.type===wordSchema.nodes.paragraph?1:0;
  return new Slice(Fragment.fromArray(blocks),open(blocks[0]),open(blocks[blocks.length-1]));
}

/** One pasted paragraph is a part of a sentence: the space at its edge, which HTML gives up, is in the plain text. */
export function keepEdgeSpaces(block:Node,plain:string):Node {
  const nodes:Node[]=[];block.forEach(n=>{nodes.push(n);});
  if(!nodes.length)return block;
  if(/^[ \t]/u.test(plain))nodes.unshift(wordSchema.text(" ",nodes[0].marks));
  if(/[ \t]$/u.test(plain))nodes.push(wordSchema.text(" ",nodes[nodes.length-1].marks));
  return block.type.create(block.attrs,nodes);
}

/**
 * What was copied in this editor, ready to be pasted exactly: with its comments, tracked changes, item labels and
 * spaces, which HTML cannot carry. Lists and headings are closed like in richSlice, so they keep their kind.
 */
export function ownSlice(slice:Slice):Slice {
  let {content,openStart,openEnd}=slice;
  if(content.firstChild?.isInline)return new Slice(Fragment.from(wordSchema.nodes.paragraph.create(null,content)),1,1);
  // A selection inside one item is its text, not a list.
  while(openStart>2&&openEnd>2&&content.childCount===1&&isList(content.firstChild)&&content.firstChild!.childCount===1&&content.firstChild!.firstChild!.childCount===1){
    content=content.firstChild!.firstChild!.content;openStart-=2;openEnd-=2;
  }
  return content.size?richSlice(rebuild(flatten(content))):Slice.empty;
}
/** A copy must not define a label again: labels that the paper still has are left out, those of a cut text stay. */
export function withoutLabels(slice:Slice,exists:(id:string)=>boolean):Slice {
  const again=(source:string)=>{const id=/^\s*\\label\{([^{}]+)\}$/u.exec(source)?.[1];return !!id&&exists(id);};
  const clean=(content:Fragment):Fragment=>{
    const out:Node[]=[];
    content.forEach(node=>{
      if(node.type===wordSchema.nodes.raw&&again(node.attrs.source))return;
      const {label,tail}=node.attrs;
      const attrs=node.type!==wordSchema.nodes.heading?node.attrs:
        {...node.attrs,label:label&&exists(label)?null:label,tail:tail&&again(tail)?"":tail};
      out.push(node.isLeaf?node:node.type.create(attrs,clean(node.content),node.marks));
    });
    return Fragment.from(out);
  };
  return new Slice(clean(slice.content),slice.openStart,slice.openEnd);
}
/** The copied text for a heading (without comments; line breaks are spaces), or null when it is more than text. */
export function headingSlice(slice:Slice):Slice|null {
  const block=slice.content.firstChild;
  if(slice.content.childCount!==1||!block?.isTextblock)return null;
  const nodes:Node[]=[];
  block.forEach(n=>{
    // A deletion or a comment is not a part of the title; of a replacement only the new text stays.
    const review=n.type===wordSchema.nodes.raw?reviewAtom(n.attrs.source):null;
    if(review){if(review.kind==="replaced"&&review.body.trim())nodes.push(wordSchema.nodes.raw.create({source:review.body}));return;}
    nodes.push(n.type===wordSchema.nodes.hard_break?wordSchema.text(" "):n.mark(n.marks.filter(m=>!isReviewMark(m))));
  });
  const text=wordSchema.nodes.paragraph.create(null,nodes);
  return headingProblem(text)?null:new Slice(Fragment.from(text),1,1);
}

/** Heading levels may only be added by a paste, never removed or changed. */
export function keepsHeadings(before:number[],after:number[]) {
  let i=0;
  for(const level of after)if(level===before[i])i++;
  return i===before.length;
}
