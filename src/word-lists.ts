import { Fragment, type Attrs, type Node, type NodeType } from "prosemirror-model";
import { TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import { decodeInline, encodeInline, inPaper, wordSchema } from "./word-syntax.ts";

/** itemize and enumerate nest at most four levels in standard LaTeX; the editor stays well inside that. */
export const MAX_DEPTH=3;
const INDENT="    ";
/** Imported lists: an item that starts with "[" without a label must not become one. */
const ENV={bullet_list:"itemize",ordered_list:"enumerate"} as const;
type ListName=keyof typeof ENV;
let imported=false, slides=false;
export const setImportedLists=(on:boolean)=>{imported=on;};
/** WORD-SLIDES-001: a presentation, where beamer reads "<…>" at the start of an item (and "[…]" after a spec) as its own syntax. */
export const setSlides=(on:boolean)=>{slides=on;};
export const isSlides=()=>slides;
/** WORD-SLIDES-001: the label <2-> of an item on a slide in words (word-overlay.ts, shared with the schema). */
export { overlayLabel } from "./word-overlay.ts";
/** Whether an item starts with something beamer would read as a part of \item: it is written behind "{}". */
const guarded=(text:string,label:string)=>(!label&&text.startsWith("[")&&imported)||(slides&&(text.startsWith("<")||(text.startsWith("[")&&label.startsWith("<"))));
export const isList=(node:Node|null|undefined)=>!!node&&(node.type===wordSchema.nodes.bullet_list||node.type===wordSchema.nodes.ordered_list);

/** WORD-SPEED-001: the text of an item that did not change is not written again for every letter typed in the list. */
const written=new WeakMap<Node,{paper:boolean;text:string}>();
function itemText(paragraph:Node):string {
  const known=written.get(paragraph), paper=inPaper();
  if(known?.paper===paper)return known.text;
  const text=encodeInline(wordSchema.node("doc",null,[paragraph]));
  written.set(paragraph,{paper,text});
  return text;
}
/** Canonical source of a list: four spaces per level, one \item per line, nested environments at item indentation. */
export function encodeList(list:Node,depth=0):string {
  if(depth>=MAX_DEPTH) throw Error(`Seznam může mít nejvýš ${MAX_DEPTH} úrovně.`);
  const env=(list.attrs.env as string|null)??ENV[list.type.name as ListName];
  if(!env) throw Error("Neznámý typ seznamu.");
  const pad=INDENT.repeat(depth), inner=pad+INDENT;
  const lines=[`${pad}\\begin{${env}}${list.attrs.open}`];
  list.forEach(item=>{
    const text=itemText(item.firstChild!);
    const label=(item.attrs.label as string|null)??"";
    lines.push(text?`${inner}\\item${label} ${guarded(text,label)?"{}":""}${text}`:`${inner}\\item${label}`);
    for(let i=1;i<item.childCount;i++)lines.push(encodeList(item.child(i),depth+1));
  });
  lines.push(`${pad}\\end{${env}}`);
  return lines.join("\n");
}

/** Parses only the canonical form; any other spelling of a list is left as protected source. */
export function decodeList(source:string):Node|null {
  const lines=source.split("\n");
  let at=0;
  function list(depth:number):Node|null {
    if(depth>=MAX_DEPTH)return null;
    const pad=INDENT.repeat(depth);
    const open=/^\\begin\{(itemize|enumerate)\}$/u.exec(lines[at]?.startsWith(pad)?lines[at].slice(pad.length):"");
    if(!open)return null;
    at++;
    const items:Node[]=[];
    const inner=pad+INDENT;
    while(at<lines.length&&lines[at]!==`${pad}\\end{${open[1]}}`){
      const line=lines[at];
      if(!line.startsWith(inner+"\\item"))return null;
      const rest=line.slice(inner.length+5);
      if(rest&&!rest.startsWith(" "))return null;
      const text=rest.slice(1);
      const inline=text?decodeInline(text):wordSchema.node("doc",null,[wordSchema.node("paragraph")]);
      if(!inline||(rest===" "))return null;
      at++;
      const children:Node[]=[inline.firstChild!];
      while(at<lines.length&&lines[at].startsWith(inner+"\\begin{")){
        const nested=list(depth+1);
        if(!nested)return null;
        children.push(nested);
      }
      items.push(wordSchema.nodes.list_item.create(null,children));
    }
    if(at>=lines.length||!items.length)return null;
    at++;
    return (open[1]==="itemize"?wordSchema.nodes.bullet_list:wordSchema.nodes.ordered_list).create(null,items);
  }
  try{
    const node=list(0);
    return node&&at===lines.length&&encodeList(node)===source?node:null;
  }catch{return null;}
}

/*
 * List editing works on a flat view of the structural group: each top-level paragraph or heading is one unit,
 * each list item is one unit with its depth and the list type of every enclosing level. Commands edit units and
 * rebuild the group in one transaction, so every command is one undo step and is encoded as one source patch.
 */
export type Unit = { block:Node; depth:number; types:ListName[]; group:number; opens?:(Attrs|null)[]; label?:string|null };

export function flatten(doc:Node|Fragment):Unit[] {
  const units:Unit[]=[];
  doc.forEach((child,_offset,index)=>{
    if(!isList(child)){units.push({block:child,depth:-1,types:[],group:index});return;}
    const walk=(list:Node,depth:number,types:ListName[],opens:(Attrs|null)[])=>{
      list.forEach(item=>{
        const own=[...types,list.type.name as ListName], kept=[...opens,list.attrs];
        // In a copied part of a list the first item may begin with its nested list.
        const text=isList(item.firstChild)?0:1;
        if(text)units.push({block:item.firstChild!,depth,types:own,group:index,opens:kept,label:item.attrs.label});
        for(let i=text;i<item.childCount;i++)walk(item.child(i),depth+1,own,kept);
      });
    };
    walk(child,0,[],[]);
  });
  return units;
}

/** Keeps depths reachable (an item is at most one level below its predecessor). */
function normalize(units:Unit[]) {
  let previous=-1, group=NaN;
  for(const unit of units){
    if(unit.depth<0){previous=-1;continue;}
    if(unit.group!==group){previous=-1;group=unit.group;}
    if(unit.depth>previous+1){
      const drop=unit.depth-(previous+1);
      unit.depth-=drop;unit.types=unit.types.slice(drop);unit.opens=unit.opens?.slice(drop);
    }
    previous=unit.depth;
  }
}

export function rebuild(units:Unit[]):Node[] {
  normalize(units);
  const out:Node[]=[];
  let i=0;
  const build=(depth:number):Node=>{
    const first=units[i];
    const type=wordSchema.nodes[first.types[depth]] as NodeType;
    const group=first.group;
    const items:Node[]=[];
    while(i<units.length&&units[i].depth>=depth&&units[i].group===group){
      const unit=units[i];
      if(unit.depth===depth&&items.length&&unit.types[depth]!==first.types[depth])break;
      if(unit.depth>depth)throw Error("Neplatná struktura seznamu.");
      i++;
      const children:Node[]=[unit.block];
      while(i<units.length&&units[i].depth>depth&&units[i].group===group)children.push(build(depth+1));
      items.push(wordSchema.nodes.list_item.create({label:unit.label??null},children));
    }
    return type.create(first.opens?.[depth]??null,items);
  };
  while(i<units.length){
    if(units[i].depth<0){out.push(units[i].block);i++;continue;}
    out.push(build(0));
  }
  return out;
}

/** Position of the textblock that belongs to each unit, in document order. */
function textblockStarts(doc:Node) {
  const starts:number[]=[];
  doc.descendants((node,pos)=>{if(node.isTextblock){starts.push(pos+1);return false;}return true;});
  return starts;
}
function locate(state:EditorState,pos:number) {
  const starts=textblockStarts(state.doc);
  let unit=0;
  for(let i=0;i<starts.length;i++)if(starts[i]<=pos)unit=i;
  return {unit,offset:pos-starts[unit]};
}

export type ListEdit = (units:Unit[],from:number,to:number,cursor:{unit:number;offset:number})=>
  {units:Unit[];cursor:{unit:number;offset:number};head?:{unit:number;offset:number}}|string;

/** Runs a unit edit and returns a transaction, or an error message for the status line. */
export function listTransaction(state:EditorState,edit:ListEdit):Transaction|string {
  const units=flatten(state.doc).map(u=>({...u,types:[...u.types],opens:[...(u.opens??[])]}));
  const labels=units.filter(u=>u.label).length;
  const a=locate(state,state.selection.from), b=locate(state,state.selection.to);
  const head=locate(state,state.selection.head);
  const result=edit(units,a.unit,b.unit,head);
  if(typeof result==="string")return result;
  if(result.units.filter(u=>u.label&&u.depth>=0).length<labels)
    return units.some(u=>u.label?.startsWith("<"))?"Položka se na snímku ukazuje postupně. Upravte ji v LaTeX režimu.":"Položka má popisek. Upravte ji v LaTeX režimu.";
  const nodes=rebuild(result.units);
  for(const node of nodes)if(isList(node))encodeList(node);
  const tr=state.tr.replaceWith(0,state.doc.content.size,Fragment.fromArray(nodes));
  const starts=textblockStarts(tr.doc);
  const place=(c:{unit:number;offset:number})=>{
    const start=starts[Math.min(c.unit,starts.length-1)];
    const block=tr.doc.resolve(start).parent;
    return start+Math.max(0,Math.min(c.offset,block.content.size));
  };
  const cursor=place(result.cursor);
  tr.setSelection(TextSelection.create(tr.doc,result.head?place(result.head):cursor,cursor));
  return tr.setMeta("labFormat",true);
}

let fresh=1e6;
const sameList=(units:Unit[],index:number,depth:number)=>{
  // Items of the list at `depth` that contains units[index]: siblings until a shallower item or another group.
  const group=units[index].group;
  let start=index, end=index;
  while(start>0&&units[start-1].group===group&&units[start-1].depth>=depth)start--;
  while(end+1<units.length&&units[end+1].group===group&&units[end+1].depth>=depth)end++;
  return {start,end};
};

/** Bullets or numbering: wraps paragraphs, switches the type, or turns a list of that type back into paragraphs. */
export function toggleList(name:ListName):ListEdit {
  return (units,from,to,cursor)=>{
    const selected=units.slice(from,to+1);
    if(selected.some(u=>u.depth<0&&u.block.type!==wordSchema.nodes.paragraph))return "Seznam lze vytvořit jen z běžných odstavců.";
    if(selected.every(u=>u.depth>=0&&u.types[u.depth]===name)){
      for(let i=from;i<=to;i++){units[i].depth=-1;units[i].types=[];units[i].opens=[];}
      return {units,cursor:{...cursor},head:undefined};
    }
    const group=fresh++;
    for(let i=from;i<=to;i++){
      const unit=units[i];
      if(unit.depth<0){unit.depth=0;unit.types=[name];unit.opens=[];unit.group=group;continue;}
      const {start,end}=sameList(units,i,unit.depth);
      for(let k=start;k<=end;k++)if(units[k].depth>=unit.depth){units[k].types[unit.depth]=name;if(units[k].opens)units[k].opens![unit.depth]=null;}
    }
    return {units,cursor:{...cursor}};
  };
}

/** Tab: nest the selected items (with their sub-items) under the previous item. */
export const indent:ListEdit=(units,from,to,cursor)=>{
  if(units.slice(from,to+1).some(u=>u.depth<0))return "Úroveň lze měnit jen u položek seznamu.";
  const before=units[from-1];
  if(!before||before.depth<units[from].depth||before.group!==units[from].group)return "První položku seznamu nelze odsadit.";
  let end=to;
  while(end+1<units.length&&units[end+1].group===units[to].group&&units[end+1].depth>units[to].depth)end++;
  for(let i=from;i<=end;i++){
    const unit=units[i];
    if(unit.depth+1>=MAX_DEPTH)return `Seznam může mít nejvýš ${MAX_DEPTH} úrovně.`;
  }
  const d=units[from].depth;
  // Join an existing sub-list of the previous item, otherwise start one of the same type.
  const nestedType=before.depth>d?before.types[d+1]:units[from].types[d];
  for(let i=from;i<=end;i++){
    const unit=units[i];
    unit.types.splice(d+1,0,nestedType);unit.opens?.splice(d+1,0,before.depth>d?before.opens?.[d+1]??null:null);
    unit.depth++;
  }
  return {units,cursor:{...cursor}};
};

/** Shift+Tab: one level up; a top-level item becomes a paragraph. */
export const outdent:ListEdit=(units,from,to,cursor)=>{
  if(units.slice(from,to+1).some(u=>u.depth<0))return "Úroveň lze měnit jen u položek seznamu.";
  let end=to;
  while(end+1<units.length&&units[end+1].group===units[to].group&&units[end+1].depth>units[to].depth)end++;
  // Each moved item drops its own level; sub-items drop the level of the item they move with.
  let root=0;
  for(let i=from;i<=end;i++){
    const unit=units[i];
    if(i<=to)root=unit.depth;
    if(unit.depth===0){unit.depth=-1;unit.types=[];unit.opens=[];continue;}
    unit.types.splice(root,1);unit.opens?.splice(root,1);
    unit.depth--;
  }
  return {units,cursor:{...cursor}};
};

/** Enter in an item: split it, or leave the list (one level) from an empty item. */
export function splitItem(state:EditorState):ListEdit {
  return (units,from,_to,cursor)=>{
    const unit=units[from];
    if(unit.depth<0)return "Nejde o položku seznamu.";
    if(!unit.block.content.size)return outdent(units,from,from,cursor);
    const {from:a,to:b}=state.selection;
    const start=locateStart(state,a);
    let left=unit.block.content.cut(0,a-start), right=unit.block.content.cut(b-start);
    // A line break next to the caret is replaced by the new item; no item may start with one.
    if(left.lastChild?.type===wordSchema.nodes.hard_break)left=left.cut(0,left.size-1);
    if(right.firstChild?.type===wordSchema.nodes.hard_break)right=right.cut(1);
    unit.block=wordSchema.nodes.paragraph.create(null,left);
    units.splice(from+1,0,{block:wordSchema.nodes.paragraph.create(null,right),depth:unit.depth,types:[...unit.types],group:unit.group,opens:[...(unit.opens??[])],label:null});
    return {units,cursor:{unit:from+1,offset:0}};
  };
}
function locateStart(state:EditorState,pos:number) {
  const $pos=state.doc.resolve(pos);
  return $pos.start();
}

/** Backspace at the start of a block next to a list: lift the item, or join the paragraph into the item before. */
export const joinBackward:ListEdit=(units,from,_to,cursor)=>{
  const unit=units[from];
  if(unit.depth>=0)return outdent(units,from,from,cursor);
  const before=units[from-1];
  if(!before||before.depth<0||unit.block.type!==wordSchema.nodes.paragraph)return "Na této hranici nelze spojit odstavce.";
  const offset=before.block.content.size;
  before.block=wordSchema.nodes.paragraph.create(null,before.block.content.append(unit.block.content));
  units.splice(from,1);
  // Two lists of one kind that are now adjacent become one, as in Word.
  const after=units[from];
  const kind=(u:Unit)=>JSON.stringify([u.types[0],u.opens?.[0]?.env??null,u.opens?.[0]?.open??""]);
  if(after&&after.depth>=0&&kind(after)===kind(before)){
    for(let i=from;i<units.length&&units[i].group===after.group;i++)units[i].group=before.group;
  }
  return {units,cursor:{unit:from-1,offset}};
};

/** Delete at the end of a block: pull the next item or paragraph into it. */
export const joinForward:ListEdit=(units,from,_to)=>{
  const unit=units[from], next=units[from+1];
  if(!next||next.block.type!==wordSchema.nodes.paragraph||unit.block.type!==wordSchema.nodes.paragraph||(unit.depth<0&&next.depth<0))
    return "Na této hranici nelze spojit odstavce.";
  const offset=unit.block.content.size;
  unit.block=wordSchema.nodes.paragraph.create(null,unit.block.content.append(next.block.content));
  units.splice(from+1,1);
  return {units,cursor:{unit:from,offset}};
};

/** The list type around the cursor, for the toolbar. */
export function listAt(state:EditorState):ListName|null {
  const $head=state.selection.$head;
  for(let d=$head.depth;d>0;d--){
    const node=$head.node(d);
    if(isList(node))return node.type.name as ListName;
  }
  return null;
}
