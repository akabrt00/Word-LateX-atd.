import { Fragment, Slice, type Node } from "prosemirror-model";
import { encodeInline, decodeInline, wordSchema } from "./word-syntax.ts";
import type { ProjectedObject } from "./hybrid-transaction";
import { labelSource, splitLabel } from "./word-labels.ts";
import { decodeList, encodeList, isList } from "./word-lists.ts";
import { headingCommands } from "./word-headings.ts";

const encoded=new WeakMap<Node,string>();
/** WORD-SPEED-001: the same text as one piece of memory of its own. A text put together letter by letter is walked letter by
 *  letter every time it is joined, which for a chapter took longer than everything else here; and a part cut out of a file
 *  holds the whole file and is slower to go through. join() is what really writes a new text. */
export const solid=(text:string)=>text.length<2?text:[text.slice(0,1),text.slice(1)].join("");

export function encodeGroup(doc:Node) {
  const parts:string[]=[];
  doc.forEach(block=>{
    let text=encoded.get(block);
    if(text===undefined){
      if(isList(block)){text=solid(encodeList(block));encoded.set(block,text);parts.push(text);return;}
      if(block.type!==wordSchema.nodes.paragraph&&block.type!==wordSchema.nodes.heading) throw Error("Neznámý typ bloku.");
      if(block.type===wordSchema.nodes.heading)block.forEach(n=>{if(!n.isText&&n.type!==wordSchema.nodes.raw)throw Error("Nadpis nepřijímá zalomení řádku.");});
      const inline=wordSchema.node("doc",null,[wordSchema.node("paragraph",null,block.content)]);
      const heading=block.type===wordSchema.nodes.heading;
      const command=headingCommands()[block.attrs.level-1];
      if(heading&&!command)throw Error("Neplatná úroveň nadpisu.");
      const body=encodeInline(inline,!heading);
      text=heading?`\\${command}${block.attrs.open}{${body}}${block.attrs.label?labelSource(block.attrs.label,"kap"):""}${block.attrs.tail}`:body;
      text=solid(text);
      encoded.set(block,text);
    }
    parts.push(text);
  });
  return parts.join("\n\n");
}

/** LaTeX that breaks a heading, which is written to the contents and the bookmarks as well: a note with more than plain text is such a raw piece. */
const FRAGILE=/\\(?:footnote(?:mark|text)?|verb\*?|marginpar|url|nolinkurl|begin)(?![A-Za-z@])/u;
/** Why this paragraph cannot be a heading, or null: a heading would silently lose everything but text and raw LaTeX. */
export function headingProblem(block:Node):string|null {
  let breaks=false, objects=false;
  block.forEach(n=>{if(n.type===wordSchema.nodes.hard_break)breaks=true;else if(!n.isText&&(n.type!==wordSchema.nodes.raw||FRAGILE.test(n.attrs.source as string)))objects=true;});
  return objects?"Nadpis nepřijímá citaci, odkaz, vzorec ani poznámku. Nejprve je z odstavce odstraňte.":
    breaks?"Nadpis nepřijímá zalomení řádku. Nejprve ho odstraňte.":null;
}

export function asGroupNode(block:ProjectedObject) {
  // WORD-INSERT-001: tables, figures and equations are objects of their own, never text.
  if(!block.edit||block.kind==="object")return null;
  if(block.kind==="list"){
    const list=decodeList(block.edit.expected);
    return list&&encodeList(list)===block.anchor.expected?list:null;
  }
  const inline=decodeInline(block.edit.expected,block.kind==="text",block.kind!=="heading");
  if(!inline)return null;
  const node=block.kind==="heading"?
    wordSchema.nodes.heading.create({level:block.level,label:splitLabel(block.anchor.expected,"kap","").id},inline.firstChild!.content):inline.firstChild!;
  const source=encodeGroup(wordSchema.node("doc",null,[node]));
  return source===block.anchor.expected?node:null;
}

/** Microsoft Word puts one line ending between paragraphs in text/plain; its text/html says so. */
export function isWordClipboard(html:string|undefined|null) {
  return !!html&&/urn:schemas-microsoft-com:office:word|ProgId\s+content=["']?Word\.Document|class=["']?Mso/iu.test(html);
}
export function splitPlainPaste(text:string, lineIsParagraph=false):string[] {
  // A copied paragraph mark at the end is not text; a Word line break (U+000B) is a space.
  const normal=text.replace(/\r\n|[\r\u2028\u2029]/gu,"\n").replace(/\n+$/u,"");
  return normal.split(lineIsParagraph?/\n(?:[ \t]*\n)*/u:/\n[ \t]*\n/u)
    .map(part=>part.replace(/[\n\t\u000b]/gu," "));
}
export function plainSlice(text:string, lineIsParagraph=false) {
  const paragraphs=splitPlainPaste(text,lineIsParagraph).map(part=>wordSchema.nodes.paragraph.create(null,
    part?wordSchema.text(part):undefined));
  return new Slice(Fragment.fromArray(paragraphs),1,1);
}

/**
 * Rust projects one block per source line. Consecutive list lines joined by single line endings become one list
 * block; a list that is not in the canonical form stays protected and is shown as source.
 */
export function joinListLines(source:string, input:ProjectedObject[]):ProjectedObject[] {
  const out:ProjectedObject[]=[];
  for(let i=0;i<input.length;i++){
    if(input[i].kind!=="list"){out.push(input[i]);continue;}
    let j=i;
    while(j+1<input.length&&input[j+1].kind==="list"&&source.slice(input[j].anchor.to,input[j+1].anchor.from)==="\n")j++;
    const from=input[i].anchor.from, to=input[j].anchor.to;
    const span={from,to,expected:source.slice(from,to)};
    const trusted=input.slice(i,j+1).every(b=>b.edit);
    const ok=trusted&&decodeList(span.expected);
    out.push({kind:ok?"list":"opaque",anchor:span,text:span.expected,image:null,edit:ok?span:null,level:0});
    i=j;
  }
  return out;
}

export function structuralRuns(source:string, projected:ProjectedObject[]) {
  const blocks=joinListLines(source,projected);
  const runs:{block:ProjectedObject;model:Node|null}[]=[];
  let start=0, nodes:Node[]=[];
  function flush() {
    if(!nodes.length)return;
    const first=blocks[start], last=blocks[start+nodes.length-1];
    const from=first.anchor.from, to=last.anchor.to;
    const span={from,to,expected:source.slice(from,to)};
    runs.push({block:{...first,anchor:span,edit:span},model:wordSchema.node("doc",null,nodes)});
    nodes=[];
  }
  for(let i=0;i<blocks.length;i++){
    const block=blocks[i], previous=blocks[i-1], next=blocks[i+1];
    const before=previous?source.slice(previous.anchor.to,block.anchor.from):null;
    const after=next?source.slice(block.anchor.to,next.anchor.from):null;
    // A single source line ending may be a space in TeX, including around opaque constructs.
    const node=before==="\n"||after==="\n"?null:asGroupNode(block);
    if(!node){
      flush();
      runs.push({block,model:null});
      continue;
    }
    if(before!=="\n\n")flush();
    if(!nodes.length)start=i;
    nodes.push(node);
  }
  flush();
  return runs;
}
