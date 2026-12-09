import { Mark, Schema, type MarkType, type Node } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import { refAt, refSource, type RefForm } from "./word-labels.ts";
import { citeAt, citeSource, type Cite } from "./word-cite.ts";
import { decodePlain, footnoteSource, inlineMathSource, mathOk } from "./word-objects.ts";
import { optionsInfo, reviewOptionsOk, shownNote } from "./word-review.ts";

export const wordSchema=new Schema({
  nodes:{
    doc:{content:"(paragraph|heading|bullet_list|ordered_list)+"},
    paragraph:{content:"inline*",toDOM:()=>["p",0],parseDOM:[{tag:"p"}]},
    // `label` (kap:…) is what a reference points to; it stays with the heading when the text is edited.
    // WORD-MAIN-001: `open` is what stands before the title ("*" or "[short]"), `tail` a label of any name after it.
    heading:{content:"(text|raw)*",attrs:{level:{default:1},label:{default:null},open:{default:""},tail:{default:""}},toDOM:node=>["h"+node.attrs.level,0]},
    // Lists hold one paragraph per item plus optional nested lists, exactly what \item can express here.
    // WORD-MAIN-001: `env` and `open` keep the name and the options of an imported list, `label` is \item[label].
    bullet_list:{content:"list_item+",attrs:{env:{default:null},open:{default:""}},toDOM:node=>["ul",node.attrs.env?{class:"lab-list-"+node.attrs.env}:{},0]},
    ordered_list:{content:"list_item+",attrs:{env:{default:null},open:{default:""}},toDOM:()=>["ol",0]},
    list_item:{content:"paragraph (bullet_list|ordered_list)*",attrs:{label:{default:null}},defining:true,
      toDOM:node=>["li",node.attrs.label===null?{}:{class:"lab-labelled","data-label":rawLabel(node.attrs.label.slice(1,-1))},0]},
    // WORD-MAIN-001: LaTeX the editor does not know, kept exactly as written; it can only be kept or removed whole.
    raw:{inline:true,group:"inline",atom:true,attrs:{source:{}},
      toDOM:node=>["span",{class:"lab-raw",title:"LaTeX: "+node.attrs.source},rawLabel(node.attrs.source)]},
    text:{group:"inline"},
    // Shift+Enter: \newline inside the same paragraph or list item; headings do not accept it.
    hard_break:{inline:true,group:"inline",selectable:false,marks:"",toDOM:()=>["br"],parseDOM:[{tag:"br"}]},
    // WORD-INSERT-001: atoms written as footnote{plain text} and $maths$; never inside formats or headings.
    footnote:{inline:true,group:"inline",atom:true,marks:"",attrs:{text:{default:""}},
      toDOM:node=>["sup",{class:"lab-fn",title:"Poznámka pod čarou: "+node.attrs.text}]},
    math:{inline:true,group:"inline",atom:true,marks:"",attrs:{tex:{default:""}},
      toDOM:node=>["span",{class:"lab-math","data-tex":node.attrs.tex},node.attrs.tex]},
    // WORD-REF-001: a cross-reference; the number is looked up when the page is drawn.
    ref:{inline:true,group:"inline",atom:true,marks:"",attrs:{id:{},form:{default:"number"}},
      toDOM:node=>["span",{class:"lab-ref","data-ref":node.attrs.id},node.attrs.id]},
    // WORD-CITE-001: a citation; the number is the one of the last compile.
    cite:{inline:true,group:"inline",atom:true,marks:"",attrs:{command:{default:"cite"},keys:{},note:{default:""},tie:{default:false}},
      toDOM:node=>["span",{class:"lab-cite"},"["+node.attrs.keys+"]"]},
  },
  marks:{
    // `inner` records \textit{\textbf{…}} so that the original nesting order survives an edit.
    bold:{attrs:{inner:{default:false}},toDOM:()=>["strong",0],parseDOM:[{tag:"strong"}]},
    italic:{attrs:{command:{default:"textit"}},toDOM:()=>["em",0],parseDOM:[{tag:"em"}]},
    // WORD-RIBBON-001 (karta Domů): one LaTeX text command each; superscript and subscript exclude each other.
    smallcaps:{toDOM:()=>["span",{class:"lab-sc"},0]},
    mono:{toDOM:()=>["code",0]},
    underline:{toDOM:()=>["u",0]},
    sup:{excludes:"sup sub",toDOM:()=>["sup",0]},
    sub:{excludes:"sup sub",toDOM:()=>["sub",0]},
    // WORD-REV-001: \added[options]{…} and \highlight[options]{…} of the `changes` package; `options` is kept exactly.
    added:{attrs:{options:{default:""}},excludes:"added highlight",
      toDOM:mark=>["ins",{class:"lab-rev lab-rev-added",title:"Přidáno"+who(mark.attrs.options)},0]},
    highlight:{attrs:{options:{default:""}},excludes:"added highlight",inclusive:false,
      toDOM:mark=>["mark",{class:"lab-rev lab-rev-note",title:"Komentář"+who(mark.attrs.options)+": "+shownNote(optionsInfo(mark.attrs.options).note)},0]},
  }
});
function who(options:string){const id=optionsInfo(options).id;return id?` (${id})`:"";}
/** In an imported paper a non-breaking space is `~`, as its author wrote it. */
let paper=false;
export const setPaper=(on:boolean)=>{paper=on;};
export const inPaper=()=>paper;
const KNOWN:Record<string,string>={LaTeX:"LaTeX",TeX:"TeX",XeLaTeX:"XeLaTeX",ldots:"…",dots:"…",quad:" ",qquad:" ",ThesisStart:"Titulní list a prohlášení",
  tableofcontents:"Obsah",clearpage:"Konec stránky",newpage:"Konec stránky",listoffigures:"Seznam obrázků",listoftables:"Seznam tabulek",
  printbibliography:"Seznam literatury",printindex:"Rejstřík"};
/** What a piece of unknown LaTeX looks like on the page. */
export function rawLabel(source:string):string {
  const name=/^\\([A-Za-z@]+)\*?/u.exec(source);
  if(!name){
    if(source==="\\ ")return "␣";
    if(source.startsWith("\\")&&source.length<=2)return "·";
    return plainText(source)||source;
  }
  if(KNOWN[name[1]])return KNOWN[name[1]];
  const rest=source.slice(name[0].length);
  if(/^(?:label|index)$/u.test(name[1]))return "⌖";
  if(/cite/u.test(name[1]))return "["+(/\{([^{}]*)\}/u.exec(rest)?.[1]??"")+"]";
  if(name[1]==="href")return plainText(rest.slice(rest.indexOf("}{")+1))||"odkaz";
  if(name[1]==="uv"||name[1]==="enquote")return "„"+plainText(rest)+"“";
  return plainText(rest.replace(/^\[[^\]]*\](?=\{)/u,""))||name[1];
}
/** Text without commands and braces, only for showing. */
export function plainText(source:string):string {
  return source.replace(/(^|[^\\])%[^\n]*/gu,"$1").replace(/\\(?:textbackslash|textasciitilde|textasciicircum)(?:\{\}|\s*)/gu,m=>String.fromCharCode(m.includes("back")?0xe05c:m.includes("tilde")?0xe07e:0xe05e))
    .replace(/\\(?:begin|end)\{[^{}]*\}(?:\[[^\]]*\])?/gu," ").replace(/\\(LaTeX|TeX)\b/gu,"$1")
    .replace(/\\([{}#%&$_])/gu,(_,c)=>String.fromCharCode(0xe000+c.charCodeAt(0)))
    .replace(/\\[A-Za-z@]+\*?(?=\{\}|[^A-Za-z@]|$)/gu," ").replace(/\\[^A-Za-z]/gu," ").replace(/[{}]/gu,"").replace(/~/gu," ")
    .replace(/[\ue000-\ue0ff]/gu,c=>String.fromCharCode(c.charCodeAt(0)-0xe000)).replace(/\s+/gu," ").trim();
}
const pairs=[
  ["\\textbackslash{}","\\"],["\\textasciicircum{}","^"],["\\textasciitilde{}","~"],
  ["\\space{}"," "],["\\{","{"],["\\}","}"],["\\#","#"],["\\%","%"],
  ["\\&","&"],["\\$","$"],["\\_","_"],
] as const;
const controls=/[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/u;
const special=new Set(pairs.filter(([,char])=>char!==" ").map(([,char])=>char as string));
const escapes=new Map<string,string>(pairs.map(([token,char])=>[char,token]));
export const NEWLINE="\\newline";

/** LaTeX command per mark, in canonical nesting order (outermost first). */
export const MARK_COMMANDS={bold:"textbf",italic:"textit",smallcaps:"textsc",mono:"texttt",underline:"underline",
  sup:"textsuperscript",sub:"textsubscript"} as const;
export type MarkName=keyof typeof MARK_COMMANDS;
// WORD-REV-001: a comment or an addition is always the outermost command around its text.
const RANK:Record<string,number>={highlight:-2,added:-1,bold:0,italic:1,smallcaps:2,mono:3,underline:4,sup:5,sub:5};
const REVIEW=new Set(["added","highlight"]);
export const isReviewMark=(mark:Mark)=>REVIEW.has(mark.type.name);
const BY_COMMAND:Record<string,string>={textbf:"bold",textit:"italic",emph:"italic",textsc:"smallcaps",texttt:"mono",
  underline:"underline",textsuperscript:"sup",textsubscript:"sub"};
export const familyOf=(command:string)=>RANK[BY_COMMAND[command]];
export const markOf=(command:string,stack:readonly Mark[])=>{
  const type=wordSchema.marks[BY_COMMAND[command]];
  return type===wordSchema.marks.bold?type.create({inner:hasItalic(stack)}):type===wordSchema.marks.italic?type.create({command}):type.create();
};
export const isMark=(command:string)=>command in BY_COMMAND;
const OPEN=/^\\(textbf|textit|emph|textsc|texttt|underline|textsuperscript|textsubscript)\{/u;
/** At most this many formats on the same text; mirrored by MAX_MARKS in hybrid_lab.rs. */
export const MAX_MARKS=4;
type Run={kind:"text";text:string;marks:Mark[]}|{kind:"break"}|{kind:"raw";text:string;marks?:Mark[]};
type Piece={text:string;marks:Mark[];all:Mark[]};
const command=(mark:Mark)=>isReviewMark(mark)?mark.type.name+mark.attrs.options:
  mark.type===wordSchema.marks.italic?mark.attrs.command as string:MARK_COMMANDS[mark.type.name as MarkName];
const hasItalic=(marks:readonly Mark[])=>marks.some(m=>m.type===wordSchema.marks.italic);
// Grouping key: bold's `inner` only matters while italic is present on the same text.
const key=(mark:Mark,all:Mark[])=>mark.type===wordSchema.marks.bold?
  (mark.attrs.inner&&hasItalic(all)?"b<":"b"):mark.type===wordSchema.marks.italic?"i:"+mark.attrs.command:
  isReviewMark(mark)?mark.type.name+":"+mark.attrs.options:mark.type.name;
function outermost(marks:Mark[],all:Mark[]) {
  const sorted=[...marks].sort((a,b)=>RANK[a.type.name]-RANK[b.type.name]);
  // \textit{\textbf{…}}: an existing inner bold keeps the italic command outside.
  if(sorted[0].type===wordSchema.marks.bold&&sorted[0].attrs.inner&&sorted[1]?.type===wordSchema.marks.italic)return sorted[1];
  return sorted[0];
}

function emitGroup(runs:Piece[]):string {
  let out="", i=0;
  while(i<runs.length){
    const {marks,all}=runs[i];
    if(!marks.length){out+=runs[i].text;i++;continue;}
    const outer=outermost(marks,all);
    const id=key(outer,all);
    let j=i;
    while(j<runs.length&&runs[j].marks.some(m=>m.type===outer.type&&key(m,runs[j].all)===id))j++;
    const inner=runs.slice(i,j).map(r=>({...r,marks:r.marks.filter(m=>m.type!==outer.type)}));
    out+=`\\${command(outer)}{${emitGroup(inner)}}`;
    i=j;
  }
  return out;
}

export function encodeInline(doc:Node,emptyBody=false) {
  if(doc.childCount!==1 || doc.firstChild?.type!==wordSchema.nodes.paragraph) throw Error("Úprava musí zůstat v jednom bloku.");
  const block=doc.firstChild;
  if(!block.content.size) return emptyBody?"\\mbox{}":"";
  const runs:Run[]=[];
  block.forEach(node=>{
    if(node.type===wordSchema.nodes.hard_break){runs.push({kind:"break"});return;}
    if(node.type===wordSchema.nodes.footnote){runs.push({kind:"raw",text:footnoteSource(node.attrs.text)});return;}
    if(node.type===wordSchema.nodes.ref){runs.push({kind:"raw",text:refSource(node.attrs.id,node.attrs.form as RefForm)});return;}
    if(node.type===wordSchema.nodes.cite){runs.push({kind:"raw",text:citeSource(node.attrs as Cite)});return;}
    if(node.type===wordSchema.nodes.math){runs.push({kind:"raw",text:inlineMathSource(node.attrs.tex)});return;}
    const raw=node.type===wordSchema.nodes.raw;
    if(!raw&&(!node.isText||!node.text)) throw Error("Nepodporované formátování.");
    for(const mark of node.marks){
      if(isReviewMark(mark)){
        if(!paper||!reviewOptionsOk(mark.attrs.options))throw Error("Nepodporované formátování.");
        continue;
      }
      if(!(mark.type.name in MARK_COMMANDS)||mark.type===wordSchema.marks.italic&&!["textit","emph"].includes(mark.attrs.command))
        throw Error("Nepodporované formátování.");
    }
    if(node.marks.length>MAX_MARKS)throw Error(`Text může mít nejvýše ${MAX_MARKS} formáty najednou.`);
    if(raw)runs.push({kind:"raw",text:node.attrs.source,marks:[...node.marks]});
    else runs.push({kind:"text",text:node.text!,marks:[...node.marks]});
  });
  if(runs[0].kind==="break") throw Error("Zalomení řádku nemůže být na začátku odstavce.");
  let result="";
  let line:Piece[]=[];
  const flush=()=>{result+=emitGroup(line);line=[];};
  runs.forEach((run,index)=>{
    if(run.kind==="break"){
      flush();
      result+=index===runs.length-1?NEWLINE:NEWLINE+" ";
      return;
    }
    if(run.kind==="raw"){
      const marks=run.marks??[], next=runs[index+1];
      // A command must not swallow what is typed right after it.
      const follows=next&&next.kind!=="break"&&Mark.sameSet(marks,next.marks??[])?next.text[0]??"":"";
      const word=/\\[A-Za-z@]+\*? ?$/u.test(run.text);
      if(paper&&marks.length&&/\n[ \t]*\n|\\begin\{|\\(?:verb|Verb|lstinline|mint|mintinline)(?![A-Za-z@])/u.test(run.text))
        throw Error("Zamčenou část s ukázkou kódu nebo s více odstavci nejde formátovat.");
      const guard=paper&&run.marks&&((word&&run.text.endsWith(" ")&&/[[*]/u.test(follows))||(word&&(/[A-Za-z@*]/u.test(follows)&&!run.text.endsWith(" ")||follows===" "))||
        (/^\\[A-Za-z@]/u.test(run.text)&&!run.text.endsWith(" ")&&(follows==="["||(follows==="{"&&next!.kind==="raw"))));
      line.push({text:guard?run.text+"{}":run.text,marks,all:marks});return;
    }
    const chars=Array.from(run.text);
    let text="";
    chars.forEach((c,at)=>{
      if(controls.test(c) || (c.length===1 && /[\ud800-\udfff]/u.test(c))) throw Error("Vložte platný text bez řídicích znaků.");
      // A space at a line edge would vanish in TeX, so it is written as \space{}.
      const first=at===0&&(index===0||runs[index-1].kind==="break");
      const last=at===chars.length-1&&(index===runs.length-1);
      text+=paper&&c==="\u00a0"?"~":special.has(c)||(c===" "&&(first||last))?escapes.get(c)!:c;
    });
    line.push({text,marks:run.marks,all:run.marks});
  });
  flush();
  return result;
}

/** Decodes exactly the subset encodeInline writes; anything else stays protected (null). */
export function decodeInline(source:string,emptyBody=false,breaks=true):Node|null {
  if(emptyBody&&source==="\\mbox{}") return wordSchema.node("doc",null,[wordSchema.node("paragraph")]);
  const nodes:Node[]=[];
  let index=0, run="";
  const stack:Mark[]=[];
  const flush=()=>{if(run)nodes.push(wordSchema.text(run,stack.length?[...stack]:undefined));run="";};
  const opened:number[]=[];
  while(index<source.length){
    const token=pairs.find(([key])=>source.startsWith(key,index));
    if(token){run+=token[1];index+=token[0].length;continue;}
    const c=String.fromCodePoint(source.codePointAt(index)!);
    if(source.startsWith(NEWLINE,index)){
      const after=source[index+NEWLINE.length];
      if(!breaks||stack.length||(after!==undefined&&after!==" "))return null;
      flush();
      nodes.push(wordSchema.nodes.hard_break.create());
      index+=NEWLINE.length+(after===" "?1:0);
      continue;
    }
    // WORD-INSERT-001 atoms: only at the top level of a paragraph (not inside formats, not in headings).
    if(source.startsWith("\\footnote{",index)){
      if(!breaks||stack.length)return null;
      const end=plainEnd(source,index+10);
      const text=end<0?null:decodePlain(source.slice(index+10,end));
      if(!text||!text.trim())return null;
      flush();nodes.push(wordSchema.nodes.footnote.create({text}));index=end+1;continue;
    }
    // WORD-REF-001: "tabulka~ref{…}" and the like, under the same rule as the other atoms.
    const ref=refAt(source,index);
    if(ref){
      if(!breaks||stack.length)return null;
      flush();nodes.push(wordSchema.nodes.ref.create({id:ref.id,form:ref.form}));index+=ref.length;continue;
    }
    // WORD-CITE-001: "~cite[note]{keys}", under the same rule.
    const cite=citeAt(source,index);
    if(cite){
      if(!breaks||stack.length)return null;
      const {length,...attrs}=cite;
      flush();nodes.push(wordSchema.nodes.cite.create(attrs));index+=length;continue;
    }
    if(c==="$"){
      const end=source.indexOf("$",index+1);
      const tex=end<0?"":source.slice(index+1,end);
      if(!breaks||stack.length||!mathOk(tex))return null;
      flush();nodes.push(wordSchema.nodes.math.create({tex}));index=end+1;continue;
    }
    if(c==="\\") {
      const match=OPEN.exec(source.slice(index));
      if(!match||stack.length>=MAX_MARKS)return null;
      const type=wordSchema.marks[BY_COMMAND[match[1]]];
      // Each format once; superscript and subscript share a rank and exclude each other.
      if(stack.some(m=>RANK[m.type.name]===RANK[type.name]))return null;
      flush();
      stack.push(type===wordSchema.marks.bold?type.create({inner:hasItalic(stack)}):
        type===wordSchema.marks.italic?type.create({command:match[1]}):type.create());
      opened.push(nodes.length);
      index+=match[0].length;
      continue;
    }
    if(c==="}"&&stack.length){
      flush();
      if(opened.pop()===nodes.length)return null;
      stack.pop();index++;continue;
    }
    if(special.has(c)||controls.test(c))return null;
    run+=c;index+=c.length;
  }
  if(stack.length)return null;
  flush();
  try{
    const doc=wordSchema.node("doc",null,[wordSchema.node("paragraph",null,nodes)]);
    return encodeInline(doc,emptyBody)===source?doc:null;
  }catch{return null;}
}

/** Index of the closing brace of plain text starting at `from` (escaped braces are skipped), or -1. */
export function plainEnd(source:string,from:number) {
  for(let at=from;at<source.length;){
    const token=pairs.find(([key])=>key!=="\\space{}"&&source.startsWith(key,at));
    if(token){at+=token[0].length;continue;}
    if(source[at]==="}")return at;
    if(source[at]==="\\"||source[at]==="{")return -1;
    at++;
  }
  return -1;
}

export function inlinePatch(from:number,before:string,after:string) {
  const left=[...before],right=[...after];
  let start=0,end=left.length,other=right.length;
  while(start<end&&start<other&&left[start]===right[start])start++;
  while(end>start&&other>start&&left[end-1]===right[other-1]){end--;other--;}
  const at=from+left.slice(0,start).join("").length;
  const expected=left.slice(start,end).join("");
  return {from:at,to:at+expected.length,expected,insert:right.slice(start,other).join("")};
}

/** True when every character of a non-empty selection carries the mark; drives toggling and the toolbar state. */
export function fullyMarked(state:EditorState, type:MarkType) {
  const {from,to,empty,$from}=state.selection;
  if(empty)return !!type.isInSet(state.storedMarks??$from.marks());
  let text=false, all=true;
  state.doc.nodesBetween(from,to,node=>{
    if(node.isText){text=true;if(!type.isInSet(node.marks))all=false;}
  });
  return text&&all;
}
