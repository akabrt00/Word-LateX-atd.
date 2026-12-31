import { DOMSerializer, Mark, Schema, type MarkType, type Node } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import { refAt, refSource, type RefForm } from "./word-labels.ts";
import { citeAt, citeSource, type Cite } from "./word-cite.ts";
import { decodePlain, footnoteSource, inlineMathSource, mathOk } from "./word-objects.ts";
import { optionsInfo, reviewOptionsOk, shownNote } from "./word-review.ts";
import { overlayLabel } from "./word-overlay.ts";
import { unitsAt, unitsLabel } from "./tex-units.ts";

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
      // WORD-SLIDES-001: an item of a slide that shows up step by step (<2->) says when, in words.
      toDOM:node=>["li",node.attrs.label===null?{}:overlayLabel(node.attrs.label)?{class:"lab-labelled lab-overlay","data-label":overlayLabel(node.attrs.label)!,title:"Tato odrážka se na snímku ukáže postupně, až po kliknutí. Změnit to jde v LaTeX režimu."}:
        {class:"lab-labelled","data-label":rawLabel(node.attrs.label.slice(1,-1))},0]},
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
/** Letters just being composed can be cut out of the page's tree and read as plain HTML at the next step (ProseMirror, protectLocalComposition).
 *  So the element itself knows its mark: a dead key inside \highlight took its comment from the source, \texttt or \emph became plain or another. */
type Kept=HTMLElement&{labMark?:Mark};
for(const type of Object.values(wordSchema.marks)){
  const {spec}=type, draw=spec.toDOM!;
  spec.toDOM=(mark,inline)=>{const {dom,contentDOM}=DOMSerializer.renderSpec(document,draw(mark,inline)), kept=dom as Kept;kept.labMark=mark;return {dom:kept,contentDOM};};
  spec.parseDOM=[{tag:"*",getAttrs:dom=>{const mark=(dom as Kept).labMark;return mark?.type===type?mark.attrs:false;}},...(spec.parseDOM??[])];
}
function who(options:string){const id=optionsInfo(options).id;return id?` (${id})`:"";}
/** In an imported paper a non-breaking space is `~`, as its author wrote it. */
let paper=false;
export const setPaper=(on:boolean)=>{paper=on;};
export const inPaper=()=>paper;
const KNOWN:Record<string,string>={__proto__:null!,LaTeX:"LaTeX",TeX:"TeX",XeLaTeX:"XeLaTeX",LaTeXe:"LaTeX2ε",BibTeX:"BibTeX",XeTeX:"XeTeX",LuaTeX:"LuaTeX",LuaLaTeX:"LuaLaTeX",pdfLaTeX:"pdfLaTeX",ldots:"…",dots:"…",quad:" ",qquad:" ",ThesisStart:"Titulní list a prohlášení",
  tableofcontents:"Obsah",clearpage:"Konec stránky",newpage:"Konec stránky",listoffigures:"Seznam obrázků",listoftables:"Seznam tabulek",
  printbibliography:"Seznam literatury",printindex:"Rejstřík"};
/** Commands for one sign. What is not here and prints nothing readable is shown as it is written, never as a word. */
const SIGNS:Record<string,string>={__proto__:null!,ldots:"…",dots:"…",textdegree:"°",texteuro:"€",euro:"€",texttimes:"×",textpm:"±",textmu:"µ",textohm:"Ω",S:"§",textsection:"§",P:"¶",copyright:"©",textcopyright:"©",textregistered:"®",texttrademark:"™",
  textbullet:"•",textendash:"–",textemdash:"—",textellipsis:"…",textquotedblleft:"“",textquotedblright:"”",textquoteleft:"‘",textquoteright:"’",quotedblbase:"„",quotesinglbase:"‚",guillemotleft:"«",guillemotright:"»",
  glqq:"„",grqq:"“",glq:"‚",grq:"‘",flqq:"«",frqq:"»",clqq:"„",crqq:"“",pounds:"£",textsterling:"£",textdollar:"$",textperthousand:"‰",textonehalf:"½",textonequarter:"¼",textthreequarters:"¾",textunderscore:"_",textbar:"|",
  textless:"<",textgreater:">",slash:"/",textvisiblespace:"␣",textbackslash:"\\",textasciitilde:"~",textasciicircum:"^",dag:"†",ddag:"‡",ss:"ß",ae:"æ",AE:"Æ",oe:"œ",OE:"Œ",o:"ø",O:"Ø",l:"ł",L:"Ł",aa:"å",AA:"Å",i:"ı",
  thinspace:"\u202f",enspace:"\u2002",hfill:"\u2003",hfil:"\u2003",hspace:"\u2003",dotfill:" … ",hrulefill:" ___ "};
/** Commands that print nothing where they stand: marks, sizes and styles of the letters, settings. The number says how many arguments they have. */
const SILENT:Record<string,number>=Object.assign(Object.create(null),Object.fromEntries(([["label index glsadd nocite pagestyle thispagestyle pagenumbering bibliographystyle citestyle vspace color pagecolor selectlanguage enlargethispage sisetup hypersetup captionsetup setstretch linespread fontfamily fontseries fontshape stepcounter refstepcounter markright phantom hphantom vphantom",1],
  ["addtocontents setcounter addtocounter setlength addtolength fontsize markboth",2],["addcontentsline",3],
  ["tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge rm sf tt bf it sl sc em normalfont rmfamily sffamily ttfamily bfseries mdseries itshape slshape scshape upshape boldmath unboldmath selectfont bigskip medskip smallskip vfill vfil noindent indent centering raggedright raggedleft phantomsection protect relax nobreak allowbreak linebreak nolinebreak pagebreak nopagebreak sloppy fussy leavevmode strut null ignorespaces unskip citereset frenchspacing nonfrenchspacing",0]] as const)
  .flatMap(([names,count])=>names.split(" ").map(name=>[name,count]))));
/** Behind the command: its options in brackets and as many arguments as asked, or null when they are not there. */
function argsAt(source:string,at:number,count:number):{options:string[];args:string[];end:number}|null {
  const options:string[]=[],args:string[]=[];
  for(;;){
    const from=/^\s*/u.exec(source.slice(at))![0].length+at, open=source[from];
    if(open!=="{"&&open!=="["||args.length>=count||open==="["&&args.length)break;
    let depth=0,i=from;
    for(;i<source.length;i++){
      if(source[i]==="\\"){i++;continue;}
      if(source[i]==="{")depth++;else if(source[i]==="}"&&--depth===0&&open==="{"||source[i]==="]"&&!depth&&open==="[")break;
    }
    if(i>=source.length)return null;
    (open==="{"?args:options).push(source.slice(from+1,i));at=i+1;
  }
  return args.length===count?{options,args,end:at}:null;
}
const note=(text:string)=>plainText(text).replace(/---/gu,"—").replace(/--/gu,"–");
/** `[srov. key, 12–18]`: a citation with its notes; \parencites and the like have more of them behind each other. */
function citeAll(source:string,name:string,at:number):{text:string;end:number}|null {
  const out:string[]=[];
  for(;;){
    const one=argsAt(source,at,1);
    if(!one)break;
    const [pre,post]=one.options.length>1?one.options:["",one.options[0]??""];
    out.push((pre.trim()?note(pre)+" ":"")+one.args[0].trim()+(post.trim()?", "+note(post):""));at=one.end;
    if(!name.endsWith("cites"))break;
  }
  return out.length?{text:"["+out.join("; ")+"]",end:at}:null;
}
/** What a command at `at` shows when that is known here, and where it ends; null leaves it to the rules for unknown commands. */
function shownAt(source:string,at:number):{text:string;end:number}|null {
  const name=/^\\([A-Za-z@]+)\*?/u.exec(source.slice(at,at+60));
  if(!name)return source.startsWith("\\,",at)?{text:"\u202f",end:at+2}:null;
  const word=name[1], end=at+name[0].length;
  if(word in SILENT){const args=argsAt(source,end,SILENT[word]);return {text:"",end:args?args.end:end};}
  if(word==="hspace"){const args=argsAt(source,end,1);return args&&{text:SIGNS.hspace,end:args.end};}
  // TeX takes the spaces behind the name of a command.
  if(word in SIGNS)return {text:SIGNS[word],end:end+/^(?:\{\}|\s*)/u.exec(source.slice(end))![0].length};
  if(/cite/u.test(word))return citeAll(source,word,end);
  if(/^(?:verb|Verb|lstinline)$/u.test(word)){
    const code=/^(?:\[[^\]]*\])?(?:\{([^{}]*)\}|([^\s\w{])(.*?)\2)/u.exec(source.slice(end));
    return code&&{text:code[1]??code[3],end:end+code[0].length};
  }
  // A tracked change: its text, both of them for \\replaced as in the PDF, never who made it (the options).
  if(/^(?:added|deleted|replaced|highlight)$/u.test(word)){
    const change=argsAt(source,end,word==="replaced"?2:1);
    return change&&{end:change.end,text:change.args.map(a=>(/^\s/u.test(a)?" ":"")+plainText(a)+(/\S\s+$/u.test(a)?" ":"")).join("")};
  }
  const args=/^(?:url|nolinkurl|uv|enquote)$/u.test(word)?argsAt(source,end,1):word==="href"?argsAt(source,end,2):null;
  if(!args)return null;
  return {end:args.end,text:word==="href"?plainText(args.args[1]):word==="uv"?"„"+plainText(args.args[0])+"“":
    word==="enquote"?"„"+plainText(args.args[0]).replace(/„([^„“]*)“/gu,"‚$1‘")+"“":args.args[0].replace(/\\([#%&_~{}])/gu,"$1").trim()};
}
/** The mark of a piece that prints nothing. */
export const NOTHING="⌖";
/** WORD-WYSIWYG-001: whether a locked piece has more in it than a line of text can say: a formula on lines of its own, an environment, the items
 *  of a list, a picture. Without its commands such a formula would read as another one. */
export const isStructured=(source:string)=>/\$\$|\\(?:\[|begin\s*\{|(?:item|includegraphics)(?![A-Za-z@]))/u.test(source.replace(/\\\\/gu,""));
const PARTS:[RegExp,string][]=[[/\\begin\{(?:verbatim|lstlisting|minted|Verbatim|alltt)\*?\}[^]*?\\end\{(?:verbatim|lstlisting|minted|Verbatim|alltt)\*?\}/gu,"[ukázka kódu]"],
  [/\\begin\{((?:long)?table\*?|tabular[xy]?\*?)\}[^]*?\\end\{\1\}/gu,"[tabulka]"],[/\\begin\{(tikzpicture)\}[^]*?\\end\{\1\}/gu,"[obrázek]"],
  [/\\begin\{((?:equation|align|gather|multline|eqnarray|flalign|alignat|displaymath|math)\*?)\}[^]*?\\end\{\1\}|\\\[[^]*?\\\]|\$\$[^]*?\$\$|\\\([^]*?\\\)|(?<!\\)\$[^$]*\$/gu,"[vzorec]"]];
/** A formula without a command reads as it is written. */
function plainFormula(source:string):string|null {
  const body=source.replace(/^\\begin\{[^}]*\}|\\end\{[^}]*\}$|^(?:\\[[(]|\$\$?)|(?:\\[\])]|\$\$?)$|\\label\{[^{}]*\}/gu,"");
  return /[\\^_&{}]/u.test(body)?null:body.replace(/\s+/gu," ").trim();
}
/** Such a piece in words: its text, and the names of what is not a text. */
function structured(source:string):string {
  let text=source.replace(/(^|[^\\])%[^\n]*/gu,"$1").replace(/\\includegraphics\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}/gu,(_,path)=>` [obrázek ${path.trim().split("/").pop()}] `);
  for(const [part,name] of PARTS)text=text.replace(part,m=>` ${name==="[vzorec]"?plainFormula(m)??name:name} `);
  return plainText(text.replace(/\\item(?![A-Za-z@])\s*/gu," • "));
}
const FLOAT=/^\s*\\begin\{((?:sideways|wrap)?(figure|table))(\*?)\}(?:\s*\[([^\]]*)\])?([^]*)\\end\{\1\3\}\s*$/u;
/** A figure or a table that is a piece of a text (in an item of a list): its name with the caption, and its picture when it has just one.
 *  `here`: the command of the picture, when the author keeps it between the lines ([H], [h]) and nothing else is in it. */
export function floatIn(source:string):{label:string;path:string|null;here:string|null}|null {
  const found=source.includes("\\begin")?FLOAT.exec(source):null;
  if(!found)return null;
  const body=found[5].replace(/(^|[^\\])%[^\n]*/gu,"$1"), own=body.replace(/\\begin\{(subfigure|subtable|minipage)\}[^]*?\\end\{\1\}/gu," "), at=/\\caption\*?(?=\s*[[{])/u.exec(own.includes("\\caption")?own:body);
  const args=at&&argsAt(at.input,at.index+at[0].length,1), text=plainText(args?.args[0]??"").trim(), pictures=[...body.matchAll(/\\includegraphics\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/gu)], files=pictures.map(m=>m[1].trim());
  const rest=(args?own.slice(0,at!.index)+own.slice(args.end):own).replace(pictures[0]?.[0]??"","").replace(/\\(?:centering(?![A-Za-z@])|label\s*\{[^{}]*\})/gu,"").trim();
  const here=found[1]==="figure"&&files.length===1&&own===body&&!rest&&/^[!hH]+$/u.test(found[4]??"")&&(!at||at.index>pictures[0].index!)?pictures[0][0]:null;
  return {label:(found[2]==="table"?"Tabulka":"Obrázek")+(text?": "+text:found[2]==="figure"&&files.length===1?" "+files[0].split("/").pop():""),path:files.length===1?files[0]:null,here};
}
/** What a piece of unknown LaTeX looks like on the page. */
export function rawLabel(source:string):string {
  const float=floatIn(source);
  if(float)return float.label;
  if(isStructured(source)){
    const picture=/^\s*\\includegraphics\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}\s*$/u.exec(source);
    return picture?"Obrázek "+picture[1].trim().split("/").pop():structured(source)||source;
  }
  const name=/^\\([A-Za-z@]+)\*?/u.exec(source);
  if(!name){
    if(source==="\\ ")return "␣";
    if(source.startsWith("\\")&&source.length<=2)return "·";
    return plainText(source)||source;
  }
  // A value of siunitx: with its unit, or as it is written when what the PDF prints is not certain.
  const units=unitsLabel(source);
  if(units!==null)return units;
  if(KNOWN[name[1]])return KNOWN[name[1]];
  const rest=source.slice(name[0].length);
  if(name[1] in SILENT)return NOTHING;
  const own=shownAt(source,0);
  if(own&&!source.slice(own.end).trim())return own.text||(name[1]==="href"?"odkaz":own.text);
  return plainText(rest.replace(/^\[[^\]]*\](?=\{)/u,""))||name[0];
}
const INSIDE=/\\(?:[A-Za-z@]|,)/u;
/** Text without commands and braces, only for showing. */
export function plainText(source:string):string {
  if(!INSIDE.test(source))return bareText(source);
  // What these commands print goes in at the end: its signs are no LaTeX any more.
  // Of \multirow only its text is printed.
  const text=source.replace(/\\multirow\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}\s*(?:\[[^\]]*\]\s*)?(?:\{[^{}]*\}|\*|=)\s*(?:\[[^\]]*\]\s*)?(?=\{)/gu,"").replace(/\\(?:url|nolinkurl|href)\s*\{[^{}]*\}|(^|[^\\])%[^\n]*/gu,(all,before)=>before??all), kept:string[]=[];
  let out="",from=0;
  for(let at=0;at<text.length;at++){
    if(text[at]!=="\\")continue;
    const units=unitsAt(text,at), found=units??shownAt(text,at);
    if(!found||found.end<=at){at++;continue;}
    // A group without content keeps the letters behind it apart from a command before it.
    out+=text.slice(from,at)+(found.text?"\ue200"+kept.length+"\ue201":"{}");if(found.text)kept.push(found.text);
    from=found.end;at=from-1;
  }
  return bareText(out+text.slice(from)).replace(/\ue200(\d+)\ue201/gu,(_,i)=>kept[Number(i)]).trim();
}
/** What stands in a cell of a table that is only shown: its formulas, its formats and the rest as the PDF prints it. */
export type CellPiece={kind:"text"|"math"|"mono"|"bold"|"italic"|"smallcaps"|"underline"|"sup"|"sub"|"note"|"mark";text:string;no?:string};
/** A note in a cell is only its number there: `note` with its LaTeX, `mark` without a text. `no`: a number the author gave it. */
const FOOT=/^\\footnote(mark)?(?![A-Za-z@])\s*(?:\[([^\[\]]*)\]\s*)?/u;
export function cellPieces(raw:string):CellPiece[] {
  const out:CellPiece[]=[];
  const text=(part:string)=>{
    const shown=note(part);
    if(shown||/^\s+$/u.test(part))out.push({kind:"text",text:(/^[{}]*\s/u.test(part)&&out.length?" ":"")+shown+(shown&&/\s[{}]*$/u.test(part)?" ":"")});
  };
  let from=0;
  for(let at=0;at<raw.length;at++){
    if(raw[at]==="$"){
      const end=raw.indexOf("$",at+1);
      if(end<0)break;
      if(at>from)text(raw.slice(from,at));
      out.push({kind:"math",text:raw.slice(at+1,end)});from=end+1;at=end;continue;
    }
    if(raw[at]!=="\\")continue;
    const foot=FOOT.exec(raw.slice(at)), body=foot&&!foot[1]?argsAt(raw,at+foot[0].length,1):null;
    if(foot&&(foot[1]||body)){
      if(at>from)text(raw.slice(from,at));
      out.push({kind:body?"note":"mark",text:body?body.args[0]:"",...foot[2]===undefined?{}:{no:foot[2].trim()}});
      from=body?body.end:at+foot[0].length;at=from-1;continue;
    }
    const format=OPEN.exec(raw.slice(at)), one=format&&argsAt(raw,at+format[0].length-1,1);
    // A format with a formula or a note in it is shown without the format.
    if(!format||!one||/\$|\\footnote/u.test(one.args[0])){at++;continue;}
    if(at>from)text(raw.slice(from,at));
    const kind=BY_COMMAND[format[1]] as CellPiece["kind"];
    out.push({kind,text:kind==="mono"?plainText(one.args[0]):note(one.args[0])});from=one.end;at=from-1;
  }
  if(from<raw.length)text(raw.slice(from));
  const last=out[out.length-1];
  if(last?.kind==="text"){last.text=last.text.trimEnd();if(!last.text)out.pop();}
  return out;
}
/** The same without the signs, values and citations above; words are counted from it. */
export function bareText(source:string):string {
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
/** WORD-WYSIWYG-001: the pieces of an item that stand between its lines: the blank line before its next paragraph, and a formula on lines of
 *  its own. The line ends beside a formula are no part of it (encodeInline writes them), so no letter or space typed there gets lost in it. */
export const BLANK_LINE="\n\n";
const DISPLAY=/^(?:\\\[[^]*\\\]|\$\$[^]*\$\$|\\begin\{(displaymath|(?:equation|align|gather|figure|table)\*?)\}[^]*\\end\{\1\}|\\begin\{center\}\s*(?:\\[A-Za-z]+\s*)?\\begin\{(tabular[*x]?)\}[^]*\\end\{\2\}\s*\\end\{center\})$/u;
export const isDisplayed=(source:string)=>DISPLAY.test(source);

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
type Run={kind:"text";text:string;marks:Mark[]}|{kind:"break"}|{kind:"blank"}|{kind:"formula";text:string}|{kind:"raw";text:string;marks?:Mark[]};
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
    // A format stops before a comment or an addition and goes on inside it: inside a format they could not be edited.
    while(j<runs.length&&(isReviewMark(outer)||!runs[j].marks.some(isReviewMark))&&runs[j].marks.some(m=>m.type===outer.type&&key(m,runs[j].all)===id))j++;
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
    // No format or comment reaches over them: each ends before and begins again behind.
    if(raw&&(node.attrs.source===BLANK_LINE||isDisplayed(node.attrs.source))){runs.push(node.attrs.source===BLANK_LINE?{kind:"blank"}:{kind:"formula",text:node.attrs.source});return;}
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
  // A blank line parts two texts of an item; at its edge or behind another one there is nothing to part yet.
  for(let i=runs.length-1;i>=0;i--)if(runs[i].kind==="blank"&&(!i||i===runs.length-1||runs[i+1].kind==="blank"))runs.splice(i,1);
  if(!runs.length)return emptyBody?"\\mbox{}":"";
  let result="";
  let line:Piece[]=[];
  const flush=()=>{result+=emitGroup(line);line=[];};
  /** Whether the text ends beside the run `i`: at the edge, at a formula or at a blank line. */
  const edge=(i:number)=>!runs[i]||runs[i].kind==="formula"||runs[i].kind==="blank";
  runs.forEach((run,index)=>{
    if(run.kind==="break"){
      if(edge(index-1))throw Error("Zalomení řádku nemůže být na začátku odstavce.");
      flush();
      result+=edge(index+1)?NEWLINE:NEWLINE+" ";
      return;
    }
    if(run.kind==="blank"){flush();result+=BLANK_LINE;return;}
    if(run.kind==="formula"){
      flush();
      const before=runs[index-1]?.kind, next=runs[index+1]?.kind;
      result+=(before&&before!=="blank"&&before!=="formula"?"\n":"")+run.text+(next&&next!=="blank"?"\n":"");return;
    }
    if(run.kind==="raw"){
      const marks=run.marks??[], next=runs[index+1];
      // A command must not swallow what is typed right after it.
      const follows=next&&next.kind!=="break"&&next.kind!=="formula"&&next.kind!=="blank"&&Mark.sameSet(marks,next.marks??[])?next.text[0]??"":"";
      const word=/\\[A-Za-z@]+\*? ?$/u.test(run.text);
      if(paper&&marks.length&&/\n[ \t]*\n|\\begin\{|\\(?:verb|Verb|lstinline|mint|mintinline)(?![A-Za-z@])/u.test(run.text))
        throw Error("Zamčenou část s ukázkou kódu nebo s více odstavci nejde formátovat.");
      const guard=paper&&run.marks&&!run.text.endsWith("{}")&&((word&&run.text.endsWith(" ")&&/[[*]/u.test(follows))||(word&&(/[A-Za-z@*]/u.test(follows)&&!run.text.endsWith(" ")||follows===" "))||
        (/^\\[A-Za-z@]/u.test(run.text)&&!run.text.endsWith(" ")&&(follows==="["||(follows==="{"&&next!.kind==="raw"))));
      line.push({text:guard?run.text+"{}":run.text,marks,all:marks});return;
    }
    const chars=Array.from(run.text);
    let text="";
    chars.forEach((c,at)=>{
      if(controls.test(c) || (c.length===1 && /[\ud800-\udfff]/u.test(c))) throw Error("Vložte platný text bez řídicích znaků.");
      // A space at a line edge would vanish in TeX, so it is written as \space{}.
      const first=at===0&&(edge(index-1)||runs[index-1].kind==="break");
      const last=at===chars.length-1&&edge(index+1);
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

const split=(s:string,at:number)=>at>0&&(s.charCodeAt(at)&0xfc00)===0xdc00&&(s.charCodeAt(at-1)&0xfc00)===0xd800;
export function inlinePatch(from:number,before:string,after:string) {
  let start=0,end=before.length,other=after.length;
  while(start<end&&start<other&&before.charCodeAt(start)===after.charCodeAt(start))start++;
  // Never between the two halves of one character (a surrogate pair) of either text.
  if(split(before,start)||split(after,start))start--;
  while(end>start&&other>start&&before.charCodeAt(end-1)===after.charCodeAt(other-1)){end--;other--;}
  if(split(before,end)||split(after,other)){end++;other++;}
  return {from:from+start,to:from+end,expected:before.slice(start,end),insert:after.slice(start,other)};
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
