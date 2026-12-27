// WORD-FILES-001: a paper in more files shown as one page; every file keeps its own bytes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState} from 'prosemirror-state';
import {applyTransaction} from '../src/document-core.ts';
import {assemble,share,workTargets} from '../src/word-files.ts';
import {paperEdit,readPaper,readRules} from '../src/word-paper.ts';
import {encodeGroup} from '../src/word-structure.ts';
import {setThesis} from '../src/word-headings.ts';
import {setPaper} from '../src/word-syntax.ts';
import {setImportedLists} from '../src/word-lists.ts';

const paper=run=>()=>{setThesis(true);setPaper(true);setImportedLists(true);try{return run();}finally{setThesis(false);setPaper(false);setImportedLists(false);}};
const main=body=>'\\documentclass[FM,BP]{tulthesis}\n\\begin{document}\n'+body+'\n\\end{document}\n';
const file=(rel,text,problem=null)=>({rel,text,problem});
/** Builds the page the way the window does. */
function build(body,files,open='main.tex',preamble=null){
  const text=preamble===null?main(body):preamble+body, all=[...files];
  const source=open==='main.tex'?text:files.find(f=>f.rel===open).text.replace(/\r\n?/gu,'\n');
  const setup=files.filter(f=>f.rel!==open).map(f=>f.text);
  const rules=readRules(source,setup,open==='main.tex'?null:text);
  return {text,source,rules,setup,work:assemble({rel:'main.tex',text},all,{rel:open,text:source},rules,setup)};
}
const shown=w=>w.items.filter(i=>i.run.model).map(i=>i.rel+': '+i.run.model.textContent);
const why=w=>w.items.filter(i=>i.why).map(i=>i.run.block.text.trim()+' – '+i.why);

test('chapters stand on the page where the paper reads them',paper(()=>{
  const {work}=build('Úvod.\n\n\\input{kap/prvni}\n\n\\include{./kap/druha}\n\nZávěr.',[
    file('kap/prvni.tex','\\chapter{Jedna}\n\nText jedna.\n\n\\input{kap/vnorena.tex}\n\nKonec jedna.\n'),
    file('kap/vnorena.tex','Vnořený text.\n'),
    file('kap/druha.tex','\\chapter{Dva}\n\nText dva.\n')]);
  assert.deepEqual(shown(work).map(t=>t.split(':')[0]).filter((r,i,a)=>r!==a[i-1]),
    ['main.tex','kap/prvni.tex','kap/vnorena.tex','kap/prvni.tex','kap/druha.tex','main.tex']);
  assert.deepEqual(why(work),[]);
  assert.equal(work.items.filter(i=>i.child).length,3);
  assert.ok(share(work).words>10&&share(work).editable<=share(work).words);
}));

test('the page is the same whichever file is open',paper(()=>{
  const files=[file('a.tex','\\section{A}\n\nText \\zk{x} a.\n'),file('b.tex','\\newcommand{\\zk}[1]{#1}\n\nText b s \\textbf{tučným}.\n')];
  const pages=['main.tex','a.tex','b.tex'].map(open=>build('Začátek.\n\n\\input{a}\n\n\\input{b}',files,open).work);
  for(const w of pages){
    assert.deepEqual(shown(w),shown(pages[0]));
    assert.deepEqual(w.items.map(i=>[i.rel,i.index,i.run.block.anchor]),pages[0].items.map(i=>[i.rel,i.index,i.run.block.anchor]));
  }
}));

test('a file that cannot be edited safely stays one locked line',paper(()=>{
  const {work}=build('\\input{dvakrat}\n\n\\input{dvakrat}\n\n\\input{chybi}\n\n\\input{pulka}\n\n\\input{prazdny}\n\n\\input{velky}\n\n\\input{dobry}',[
    file('dvakrat.tex','Text.\n'),file('pulka.tex','\\begin{itemize}\n\\item x\n'),file('prazdny.tex',' \n% nic\n'),
    file('velky.tex','Text.\n','Soubor je větší než 128 KB.'),file('dobry.tex','Dobrý text.\n')]);
  assert.deepEqual(shown(work),['dobry.tex: Dobrý text.']);
  assert.equal(why(work).length,6,why(work).join('\n'));
  assert.match(why(work).join('\n'),/chybi\} – Soubor v projektu není\.[\s\S]*velky\} – Soubor je větší/u);
}));

test('files that read each other do not loop',paper(()=>{
  const {work}=build('\\input{a}',[file('a.tex','Text a.\n\n\\input{b}\n'),file('b.tex','Text b.\n\n\\input{a}\n')]);
  assert.ok(shown(work).length<=2);
  const self=build('\\input{a}',[file('a.tex','Text a.\n\n\\input{a}\n')]).work;
  assert.ok(shown(self).length<=1);
}));

test('a comment does not read a file and a name in other letters still counts',paper(()=>{
  const {work}=build('% \\input{a}\n\n\\input{a}',[file('a.tex','Text.\n')]);
  assert.deepEqual(shown(work),['a.tex: Text.']);
  assert.deepEqual(shown(build('\\input{a}\n\n\\input{A}',[file('a.tex','Text.\n')]).work),[]);
}));

test('a file in the middle of a paragraph stays locked',paper(()=>{
  const {work}=build('Text před \\input{a} a po.\n\nJiný.',[file('a.tex','uvnitř')]);
  assert.deepEqual(shown(work).filter(t=>t.startsWith('a.tex')),[]);
}));

for(const [name,bytes] of [['LF','Prvni.\n\nDruhy text.  \n% poznamka\nTreti.\n'],['CRLF','Prvni.\r\n\r\nDruhy text.  \r\n% poznamka\r\nTreti.\r\n'],['BOM','\ufeffPrvni.\n\nDruhy text.\n']])
  test('editing a chapter changes only the edited place: '+name,paper(()=>{
    const files=[file('a.tex',bytes),file('b.tex','Jiny.\n')];
    const {work,source,setup,rules,text}=build('Uvod.\n\n\\input{a}\n\n\\input{b}',files,'a.tex');
    const own=work.items.filter(i=>i.rel==='a.tex'&&i.run.model);
    assert.ok(own.length>0);
    const {block,model}=own[0].run, state=EditorState.create({doc:model});
    const next=state.apply(state.tr.insertText('X',1)).doc;
    const edit=paperEdit(source,setup,block,encodeGroup(next),rules,false,text);
    const out=applyTransaction(source,{base:source,edits:[edit]});
    assert.equal(out,source.replace('Prvni','XPrvni'));
    assert.equal(work.texts.get('b.tex'),'Jiny.\n');
  }));

test('a chapter may not take an edit that would break the paper',paper(()=>{
  const {work,source,setup,rules,text}=build('\\input{a}',[file('a.tex','Text.\n')],'a.tex');
  const {block}=work.items.find(i=>i.rel==='a.tex').run;
  for(const bad of ['\\end{document}','Text } x','\\endinput'])
    assert.throws(()=>paperEdit(source,setup,block,bad,rules,false,text),bad);
}));

test('references offer labelled places of the other files in the order of the page',paper(()=>{
  const files=[file('a.tex','\\section{A}\\label{kap:a}\n\nText.\n\n\\section{Bez}\n'),file('b.tex','\\section{B}\\label{kap:b}\n')];
  const body='\\input{a}\n\n\\section{M}\\label{kap:m}\n\n\\input{b}';
  for(const open of ['main.tex','a.tex','b.tex']){
    const {work,source}=build(body,files,open), targets=workTargets(work,open,source);
    assert.deepEqual(targets.filter(t=>t.id).map(t=>t.id),['kap:a','kap:m','kap:b']);
    for(const t of targets.filter(t=>t.id))assert.equal(t.rel??open,{'kap:a':'a.tex','kap:m':'main.tex','kap:b':'b.tex'}[t.id]);
    assert.deepEqual(targets.filter(t=>!t.id).map(t=>[t.title,t.rel??open]),[['Bez','a.tex']]);
    assert.deepEqual(workTargets(work,open,source),targets);
  }
}));

test('a main file whose text changed keeps other files where they are',paper(()=>{
  const files=[file('a.tex','Text a.\n')];
  const one=build('\\input{a}',files).work, two=build('Nový.\n\n\\input{a}',files).work;
  assert.deepEqual(one.items.filter(i=>i.rel==='a.tex').map(i=>i.run.block),two.items.filter(i=>i.rel==='a.tex').map(i=>i.run.block));
}));

test('a large paper is put together fast enough',paper(()=>{
  const chapter=n=>'\\chapter{K'+n+'}\\label{k'+n+'}\n\n'+Array.from({length:250},(_,i)=>`Odstavec ${i} s \\textbf{tučným} a \\emph{jiným} textem, odkaz~\\ref{k1}. `.repeat(3)).join('\n\n')+'\n';
  const files=Array.from({length:8},(_,n)=>file('k'+n+'.tex',chapter(n)));
  const at=performance.now();
  const {work,source}=build(files.map(f=>'\\input{'+f.rel.slice(0,-4)+'}').join('\n'),files,'k3.tex');
  const built=performance.now();
  workTargets(work,'k3.tex',source);
  const first=performance.now();
  workTargets(work,'k3.tex',source);
  console.log('    build',Math.round(built-at),'ms, targets',Math.round(first-built),'ms, again',Math.round(performance.now()-first),'ms, KB',Math.round(files.reduce((n,f)=>n+f.text.length,0)/1024));
  assert.equal(new Set(work.items.map(i=>i.rel)).size,9);
  assert.ok(built-at<15000);
}));

// Findings of the review.
const only=(text,body='\\input{a}')=>build(body,[file('a.tex',text)]).work;
test('a line break with a length does not close a chapter, a stray end does',paper(()=>{
  assert.equal(shown(only('Text.\n\n\\begin{tabular}{l}\na\\\\[2mm]\nb\n\\end{tabular}\n')).length,1);
  assert.deepEqual(shown(only('Text b\\\\[2pt] c\\]\n')),[]);
}));
for(const [name,text] of [['fi before if','Text.\n\n\\fi\n\nX.\n\n\\iffalse\n'],['endgroup first','\\endgroup\n\nText.\n\n\\begingroup\n'],['endinput behind text','Konec \\endinput\nDalší text.\n'],['two hats','Text ^^41.\n']])
  test('a chapter is closed: '+name,paper(()=>{
    const work=only(text,'Hlavní.\n\n\\input{a}');
    assert.deepEqual(shown(work),['main.tex: Hlavní.']);
    assert.deepEqual(shown(build('Hlavní.\n\n\\input{a}',[file('a.tex',text)],'a.tex').work),['main.tex: Hlavní.']);
  }));
test('lines that end a paragraph may stand next to a chapter',paper(()=>{
  const files=[file('a.tex','Text a.\n'),file('b.tex','Text b.\n')];
  for(const body of ['\\input{a}\n\\newpage\n\\input{b}','\\tableofcontents\n\\input{a}\n\\input{b}\n\\printbibliography','\\include{a}\n\\clearpage % konec\n\\input{b}'])
    assert.deepEqual(shown(build(body,files).work),['a.tex: Text a.','b.tex: Text b.'],body);
  assert.deepEqual(shown(build('Před.\n\\include{a}\nPo.',files).work),['main.tex: Před.','a.tex: Text a.','main.tex: Po.']);
  assert.deepEqual(shown(build('Před.\n\\input{a}\nPo.',files).work).filter(t=>t.startsWith('a')),[]);
}));
test('two definitions of one command are read the same from every file',paper(()=>{
  const files=[file('a.tex','\\newcommand{\\zk}[1]{#1}\n\nA \\zk{x}{y} a.\n'),file('b.tex','\\renewcommand{\\zk}[2]{#1#2}\n\nB \\zk{x}{y} b.\n')];
  const pages=['main.tex','a.tex','b.tex'].map(open=>shown(build('\\input{a}\n\n\\input{b}',files,open).work));
  assert.deepEqual(pages[1],pages[0]);assert.deepEqual(pages[2],pages[0]);
}));
test('two spellings of a name are one file; code and unbraced names are counted right',paper(()=>{
  assert.deepEqual(shown(build('\\input{kap/a}\n\n\\input{kap/./a}',[file('kap/a.tex','Text.\n')]).work),[]);
  assert.deepEqual(shown(build('\\input{a}\n\n\\begin{verbatim}\n\\input{a}\n\\end{verbatim}',[file('a.tex','Text.\n')]).work),['a.tex: Text.']);
  assert.deepEqual(shown(build('\\input{a}\n\n\\input a\n',[file('a.tex','Text.\n')]).work).filter(t=>t.startsWith('a')),[]);
  assert.deepEqual(shown(build('\\input{b}\n\n\\input{c}',[file('a.tex','Text.\n'),file('b.tex','\\input{a}\n'),file('c.tex','\\input{a}\n')]).work),[]);
}));
test('kept readings never show an old text',paper(()=>{
  const one=only('Starý.\n'), two=only('Nový.\n'), three=only('Starý.\n');
  assert.deepEqual([one,two,three].map(shown),[['a.tex: Starý.'],['a.tex: Nový.'],['a.tex: Starý.']]);
}));

// WORD-FILES-002: \subfile and \import, labels for targets in other files.
const SUB='\\documentclass[../main.tex]{subfiles}\n\\begin{document}\n';
test('a chapter read by \\subfile shows its body only',paper(()=>{
  const files=[file('kap/a.tex',SUB+'\\chapter{A}\n\nText a.\n\\end{document}\n')];
  const {work}=build('\\subfile{kap/a}',files);
  assert.deepEqual(shown(work),['kap/a.tex: AText a.']);
  const kinds=work.items.filter(i=>i.rel==='kap/a.tex').map(i=>i.run.model?'text':i.run.block.look??i.run.block.kind);
  assert.deepEqual(kinds,['Nastavení kapitoly','text','end']);
  // Opened itself, the page is the same.
  assert.deepEqual(shown(build('\\subfile{kap/a}',files,'kap/a.tex').work),shown(work));
}));
test('a subfile without its body or with text outside stays closed',paper(()=>{
  assert.deepEqual(shown(build('\\subfile{a}',[file('a.tex','\\documentclass[main]{subfiles}\nText.\n')]).work),[]);
  assert.deepEqual(shown(build('\\subfile{a}',[file('a.tex',SUB+'\\begin{itemize}\n\\end{document}\n')]).work),[]);
}));
test('\\import and \\subimport read from their folder, and so does \\input inside',paper(()=>{
  const files=[file('kap/a.tex','Text a.\n\n\\input{b}\n'),file('kap/b.tex','Text b.\n'),file('kap/c/d.tex','Text d.\n'),file('kap/e.tex','Text e.\n\n\\subimport{c/}{d}\n')];
  assert.deepEqual(shown(build('\\import{kap/}{a}',files).work),['kap/a.tex: Text a.','kap/b.tex: Text b.']);
  assert.deepEqual(shown(build('\\import{kap/}{e}',files).work),['kap/e.tex: Text e.','kap/c/d.tex: Text d.']);
  // The same name next to the main file too: which one TeX reads is not certain, so it stays closed.
  const both=build('\\import{kap/}{a}',[...files,file('b.tex','Jiný b.\n')]).work;
  assert.deepEqual(shown(both),['kap/a.tex: Text a.']);
  assert.match(why(both).join(),/Není jisté/u);
}));
test('a subfile reads \\input next to itself; a name that leaves the project is never read',paper(()=>{
  const files=[file('kap/a.tex',SUB+'Text a.\n\n\\input{b}\n\\end{document}\n'),file('kap/b.tex','Text b.\n')];
  assert.deepEqual(shown(build('\\subfile{kap/a}',files).work),['kap/a.tex: Text a.','kap/b.tex: Text b.']);
  for(const line of ['\\import{../}{a}','\\input{../a}','\\subfile{C:/a}','\\import{/x/}{a}'])
    assert.deepEqual(shown(build(line,[file('a.tex','Text.\n')]).work).filter(t=>t.startsWith('a')),[],line);
}));
test('a heading of another file without a label can be chosen; one labelled on the next line cannot',paper(()=>{
  const files=[file('a.tex','\\section{Bez}\n\nText.\n\n\\section{Pod}\n\\label{kap:pod}\n\nText.\n')];
  const {work,source}=build('\\input{a}',files);
  const titles=workTargets(work,'main.tex',source).map(t=>[t.title,t.id,t.rel]);
  assert.deepEqual(titles,[['Bez',null,'a.tex']]);
}));

// WORD-FILES-002 review: where TeX really looks.
test('a subfile read from a chapter is found next to the main file',paper(()=>{
  const files=[file('kap/uvod.tex','Úvod.\n\n\\subfile{a}\n'),file('a.tex',SUB+'Text a.\n\\end{document}\n')];
  assert.deepEqual(shown(build('\\input{kap/uvod}',files).work),['kap/uvod.tex: Úvod.','a.tex: Text a.']);
  // A file of the same name next to the chapter is not the one TeX reads.
  assert.deepEqual(shown(build('\\input{kap/uvod}',[...files,file('kap/a.tex',SUB+'Jiný.\n\\end{document}\n')]).work),['kap/uvod.tex: Úvod.','a.tex: Text a.']);
}));
test('nested subimports go deeper; inside an import an input may mean two files',paper(()=>{
  const files=[file('kap/x.tex','Text x.\n\n\\subimport{c/}{d}\n'),file('kap/c/d.tex','Text d.\n\n\\subimport{e/}{f}\n'),file('kap/c/e/f.tex','Text f.\n')];
  assert.deepEqual(shown(build('\\import{kap/}{x}',files).work),['kap/x.tex: Text x.','kap/c/d.tex: Text d.','kap/c/e/f.tex: Text f.']);
  const two=build('\\import{kap/}{y}',[file('kap/y.tex','Text y.\n\n\\input{z}\n'),file('kap/z.tex','Z1.\n'),file('z.tex','Z2.\n')]).work;
  assert.deepEqual(shown(two),['kap/y.tex: Text y.']);
  assert.match(why(two).join(),/Není jisté/u);
}));
test('the same name in two folders, each read once, can be edited in both',paper(()=>{
  const files=[file('kap1/text.tex','Jedna.\n'),file('kap2/text.tex','Dva.\n')];
  assert.deepEqual(shown(build('\\input{kap1/text}\n\n\\input{kap2/text}',files).work),['kap1/text.tex: Jedna.','kap2/text.tex: Dva.']);
  // One of them read twice closes only that one.
  assert.deepEqual(shown(build('\\input{kap1/text}\n\n\\input{kap2/text}\n\n\\input{kap2/text}',files).work),['kap1/text.tex: Jedna.']);
}));
test('a redefined input reads nothing',paper(()=>{
  const pre='\\documentclass[FM,BP]{tulthesis}\n\\renewcommand{\\input}[1]{}\n\\begin{document}\n';
  const work=build('\\input{a}\n\\end{document}\n',[file('a.tex','Text.\n')],'main.tex',pre).work;
  assert.deepEqual(shown(work).filter(t=>t.startsWith('a')),[]);
}));

test('a file read before the class of the paper changed is read again with its headings',paper(()=>{
  // Review 2026-12-24: the kept readings did not know the heading mode, so after article → tulthesis (or the other way)
  // the chapters of the files that are not open stayed locked until their own text changed.
  const files=[file('kap/zmena-tridy.tex','\\chapter{Úvod}\n\nText.\n\n\\section{Cíl}\n\nDalší.\n')];
  const levels=()=>build('\\input{kap/zmena-tridy}',files).work.items.filter(i=>i.rel==='kap/zmena-tridy.tex')
    .map(i=>i.run.model?[...Array(i.run.model.childCount).keys()].map(n=>i.run.model.child(n)).map(n=>n.type.name+(n.attrs.level??'')).join():'locked').join('|');
  const thesis=levels();
  assert.match(thesis,/^heading1/u);
  setThesis(false);
  const article=levels();
  assert.notEqual(article,thesis);
  setThesis(true);
  assert.equal(levels(),thesis);
}));
