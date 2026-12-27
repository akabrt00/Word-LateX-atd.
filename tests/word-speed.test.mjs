// WORD-SPEED-001: what was read once is not read again. Whatever the page and an edit get from the kept readings has to be
// exactly what a full reading gives: every case runs first with everything kept from the cases before it (other files,
// definitions and settings with the same texts), then again after forgetReadings(), and both results are compared whole.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {setFlagsFromString} from 'node:v8';
import {runInNewContext} from 'node:vm';
import {forgetReadings,movePieces,paperEdit,paperPatch,readField,readPaper,readRules} from '../src/word-paper.ts';
import {setImportedLists,setSlides} from '../src/word-lists.ts';
import {setThesis} from '../src/word-headings.ts';
import {inlinePatch,setPaper} from '../src/word-syntax.ts';

/** One file of a template of the wizard, read straight from its archive. */
function template(archive,wanted) {
  const buf=readFileSync(new URL('../resources/templates/'+archive,import.meta.url));
  let end=buf.length-22;while(buf.readUInt32LE(end)!==0x06054b50)end--;
  for(let i=0,at=buf.readUInt32LE(end+16);i<buf.readUInt16LE(end+10);i++){
    const method=buf.readUInt16LE(at+10),size=buf.readUInt32LE(at+20),name=buf.toString('utf8',at+46,at+46+buf.readUInt16LE(at+28)),local=buf.readUInt32LE(at+42);
    const start=local+30+buf.readUInt16LE(local+26)+buf.readUInt16LE(local+28),data=buf.subarray(start,start+size);
    if(name===wanted)return (method===8?inflateRawSync(data):data).toString('utf8').replace(/\r\n?/gu,'\n');
    at+=46+buf.readUInt16LE(at+28)+buf.readUInt16LE(at+30)+buf.readUInt16LE(at+32);
  }
  throw Error(wanted);
}
let seed=1;
const rnd=()=>{seed=(seed+0x6D2B79F5)|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
const int=n=>Math.floor(rnd()*n), pick=a=>a[int(a.length)];
const settings=({paper=true,thesis=false,lists=true,slides=false}={})=>{setPaper(paper);setThesis(thesis);setImportedLists(lists);setSlides(slides);};
const off=()=>{settings({paper:false,lists:false});forgetReadings();};
const said=run=>{try{return run();}catch(e){return 'refused: '+e.message;}};
const shown=paper=>[paper.locked,paper.words,paper.editable,paper.runs.map(r=>[r.block,r.model?.toJSON()??null])];
const rulesOf=r=>[r.locked,r.slides,...[r.redefined,r.denied,r.arity,r.environments,r.verbatim].map(x=>[...x])];
/** One case as text. `edits` are made up in the first run (from the texts that are there) and repeated in the second. */
function result(c) {
  settings(c.set);
  const rules=readRules(c.file,c.setup,c.main), paper=readPaper(c.file,c.setup,c.main), blocks=paper.runs.filter(r=>r.model).map(r=>r.block);
  c.edits??=Array.from({length:blocks.length?c.tries:0},()=>{
    const run=int(blocks.length),n=blocks[run].layout.n,at=int(n.length+1);
    return {run,next:n.slice(0,at)+pick(TYPED)+n.slice(at+int(3))};
  });
  const edits=c.edits.map(e=>said(()=>paperEdit(c.file,c.setup,blocks[e.run],e.next,rules,false,c.main)));
  const field=c.field&&said(()=>{const f=readField(c.field,0,c.field.length,rules);return f&&[f.n,f.pieces,f.nodes.map(n=>n.toJSON())];});
  return JSON.stringify([rulesOf(rules),shown(paper),edits,field]);
}
function compare(cases) {
  try{
    forgetReadings();
    const kept=cases.map(result);
    cases.forEach((c,i)=>{forgetReadings();const full=result(c);if(full!==kept[i])assert.fail('kept reading differs:\n'+JSON.stringify(c)+'\n'+kept[i].slice(0,3000)+'\n'+full.slice(0,3000));});
    return kept;
  }finally{off();}
}

const DEFINITIONS=['\\newcommand{\\pojem}[1]{#1}','\\newcommand{\\pojem}[2]{#1#2}','\\renewcommand{\\textbf}[1]{#1}','\\renewcommand{\\ref}[1]{?}','\\renewcommand{\\cite}[1]{?}','\\let\\pojem\\relax',
  '\\renewcommand{\\footnote}[1]{}','\\lstnewenvironment{kod}{}{}','\\newenvironment{kod}{}{}','\\newenvironment{figure}{}{}','\\renewcommand{\\newline}{}','\\renewcommand{\\item}{}','\\renewcommand{\\section}{}'];
const TEXTS=['Text \\pojem{a} dál','Text \\pojem{a}{b}','\\textbf{tuč} a','a % pozn\nb','a \\% b','Viz \\ref{fig:a} zde','x \\cite{k} y','a\\newline b','a \\newline','Pozn.\\footnote{x} a','\\url{a%b} c','\\verb|{| z','\\added{nové} x',
  '\\alert<2>{x} y','\\alert <2> y','<2-> x','[x] y','a~b','A','$x$','\\LaTeX','\\LaTeX a','a\\','\\emph{a \\textbf{b}} c','a\u00a0b','😀 b','a_b','\\space{} a','{\\bf x','\\foo[1]','\\foo['];
const OBJECTS=['\\begin{figure}[ht]\n\\centering\n\\includegraphics{a.png}\n\\caption{A \\pojem{a} b}\n\\end{figure}','\\begin{equation}\nx=1\n\\end{equation}','\\begin{kod}\na % { x\n\\end{kod}','\\begin{verbatim}\n\\item % {\n\\end{verbatim}'];
const PLACES=[t=>t,t=>t,t=>t+' %c',t=>'%c\n'+t,t=>'\\section{'+t+'}',t=>'\\chapter{'+t+'} % c',t=>'\\begin{itemize}\n\\item '+t+'\n\\item '+pick(TEXTS)+'\n\\end{itemize}',
  t=>'\\begin{enumerate}\n\\item[x] '+t+'\n\\begin{itemize}\n\\item '+t+'\n\\end{itemize}\n\\end{enumerate}',t=>'\\begin{quote}\n'+t+'\n\\end{quote}',t=>'\\begin{frame}{'+t+'}\n'+pick(TEXTS)+'\n\\end{frame}'];
const TYPED=['a','ř',' ','\\','%','{','}','$','<','[','\n\n','','\\textbf{x}','\\pojem{x}'];
const body=()=>Array.from({length:1+int(6)},()=>rnd()<.15?pick(OBJECTS):pick(PLACES)(pick(TEXTS))).join(pick(['\n\n','\n\n','\n']));

test('the same texts under other definitions, settings and places are never mixed up',()=>{
  seed=7;
  const setups=[[],['\\newcommand{\\pojem}[1]{#1}'],['\\begin{kod}\n\\def\\cite{}\n\\end{kod}'],['\\lstnewenvironment{kod}{}{}']];
  const kept=compare(Array.from({length:2500},()=>{
    const slides=rnd()<.3, whole='\\documentclass{'+(slides?'tulpresentation':'tulthesis')+'}\n'+Array.from({length:int(3)},()=>pick(DEFINITIONS)+'\n').join('')+'\\begin{document}\n'+body()+'\n\\end{document}\n';
    const chapter=rnd()<.15;
    return {set:{paper:rnd()<.93,thesis:rnd()<.5,lists:rnd()<.9,slides},file:chapter?body():whole,main:chapter?whole:null,setup:pick(setups),tries:2,field:pick(TEXTS)};
  }));
  // The cases say something: the texts are read, and edits of them are both written and refused.
  assert.ok(kept.filter(k=>k.includes('"insert"')).length>400);
  assert.ok(kept.filter(k=>k.includes('refused: ')).length>400);
});

test('typing in the templates letter by letter, in two files in turn, with steps back, reads the same',()=>{
  seed=11;
  const files=[{set:{thesis:true},file:template('thesis-tul.zip','main.tex')},{set:{slides:true},file:template('presentation-tul.zip','manual-tulpresentaion.tex')},{set:{},file:template('semester-tul.zip','semestralni-prace.tex')}];
  files.push({...files[2],file:files[2].file.replace(/\n/gu,'\r\n')});
  const words=['\\textbf{a} b','% x\n','\\begin{verbatim}\n%{\n\\end{verbatim}','\\verb|{|','$x_1$ <2> [a]','\\footnote{a}','\n\nNový','\\newcommand{\\emph}[1]{#1}','{\\bf x}'], cases=[];
  for(let turn=0;turn<20;turn++){
    const f=files[turn%4<2?0:1+turn%3], before=f.file, start=f.file.indexOf('\\begin{document}');
    let at=rnd()<.2?start:start+17+int(f.file.length-start-17);
    for(const c of pick(words)){f.file=f.file.slice(0,at)+c+f.file.slice(at);at++;cases.push({set:f.set,file:f.file,main:null,setup:[],tries:1});}
    if(rnd()<.6){f.file=before;cases.push({set:f.set,file:before,main:null,setup:[],tries:1});}
  }
  compare(cases);
});

test('a paper with many definitions of its own still keeps what was read',()=>{
  try{
    settings({thesis:true});forgetReadings();
    const letters=[...'abcdefghijklmnop'], own=letters.flatMap(a=>letters.map(b=>`\\newcommand{\\prikaz${a}${b}}[1]{#1}`)).join('\n');
    const file='\\documentclass{tulthesis}\n'+own+'\n\\begin{document}\n'+Array.from({length:400},(_,i)=>`Odstavec ${i} s \\prikazab{textem} práce.`).join('\n\n')+'\n\\end{document}\n';
    const read=text=>readPaper(text,[]).runs.find(r=>r.model).model, first=read(file), second=read(file.replace('Odstavec 7 ','Odstavec 7x '));
    assert.equal(first.childCount,400);
    // The very same paragraphs, not equal ones: only the changed one was read again.
    for(let i=0;i<400;i++)assert.equal(first.child(i)===second.child(i),i!==7,'paragraph '+i);
  }finally{off();}
});

test('what is kept does not hold the whole file of every letter typed',()=>{
  setFlagsFromString('--expose_gc');
  const gc=runInNewContext('gc'), held=()=>{gc();return process.memoryUsage().heapUsed/1048576;};
  try{
    settings({thesis:true});forgetReadings();
    // About 0.5 MB in memory for one copy of the file; 150 copies would be 75 MB.
    const filler=('% '+'řádek poznámky '.repeat(330)+'\n').repeat(50), table='\\begin{table}[ht]\n\\caption{T}\n\\begin{tabular}{ll}\nXX & b \\\\\n\\end{tabular}\n\\end{table}';
    const file=(text,cell)=>'\\documentclass{tulthesis}\n\\begin{document}\n'+filler+'\nText '+text+' dál.\n\n'+table.replace('XX',cell)+'\n\\end{document}\n';
    readPaper(file('a','a'),[]);
    const before=held();
    for(let i=0;i<150;i++)readPaper(file('a'+i,'b'+i),[]);
    const grew=held()-before;
    assert.ok(grew<20,grew.toFixed(0)+' MB');
  }finally{off();}
});

test('a change is never cut through one character and stays the smallest one',()=>{
  assert.deepEqual(inlinePatch(5,'a😀b','a😁b'),{from:6,to:8,expected:'😀',insert:'😁'});
  assert.deepEqual(inlinePatch(0,'😀','😀😀'),{from:2,to:2,expected:'',insert:'😀'});
  assert.deepEqual(inlinePatch(0,'x𝒜','x𐒜'),{from:1,to:3,expected:'𝒜',insert:'𐒜'});
  assert.deepEqual(inlinePatch(3,'stejné','stejné'),{from:9,to:9,expected:'',insert:''});
  const layout={n:'a b c',pieces:['a',' % x\n ','b',' ','c']}, next=movePieces(layout,'a b dc');
  assert.equal(next.join(''),'a % x\n b dc');
  assert.deepEqual(layout.pieces,['a',' % x\n ','b',' ','c']);
});

test('the text of an edit is the text of its pieces, also when a whole line is taken out',()=>{
  try{
    settings({thesis:true});forgetReadings();
    const file='\\documentclass{tulthesis}\n\\begin{document}\naaa\nbbb\nccc % pozn\n  ddd\neee\n\\end{document}\n', rules=readRules(file,[]);
    for(const word of ['bbb','ddd','bbb ccc','aaa ']){
      const {block}=readPaper(file,[]).runs.find(r=>r.model), next=block.layout.n.replace(word,''), edit=paperEdit(file,[],block,next,rules);
      for(const e of [edit,paperPatch(block,next,rules)])assert.equal(e.source,e.layout.pieces.join(''),word);
      assert.equal(readPaper(file.slice(0,edit.from)+edit.insert+file.slice(edit.to),[]).runs.filter(r=>r.model).length,1,word);
    }
  }finally{off();}
});
