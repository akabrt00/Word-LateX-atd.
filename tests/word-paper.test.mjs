// WORD-MAIN-001: a paper in its main file (a ZIP from Overleaf) in Word mode.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {EditorState,TextSelection} from 'prosemirror-state';
import {applyTransaction} from '../src/document-core.ts';
import {headingsBefore,isPaperTarget,paperEdit,paperLook,paperPatch,readPaper,readRules} from '../src/word-paper.ts';
import {encodeGroup} from '../src/word-structure.ts';
import {setThesis} from '../src/word-headings.ts';
import {rawLabel,setPaper,wordSchema} from '../src/word-syntax.ts';
import {newLabel,scanTargets} from '../src/word-targets.ts';
import {joinBackward,outdent,setImportedLists,listTransaction,splitItem} from '../src/word-lists.ts';

const MANUAL=new URL('../../../../../sources/satrapa-original/rozbaleno/manual-tulthesis.tex',import.meta.url);
const paper=run=>{setThesis(true);setPaper(true);setImportedLists(true);try{return run();}finally{setThesis(false);setPaper(false);setImportedLists(false);}};
const wrap=(body,preamble='')=>'\\documentclass[FM,BP]{tulthesis}\n'+preamble+'\\begin{document}\n'+body+'\n\\end{document}\n';
const read=(body,preamble)=>{const source=wrap(body,preamble);return {source,...readPaper(source,[])};};
const texts=p=>p.runs.filter(r=>r.model);
const kinds=p=>p.runs.slice(1,-1).map(r=>r.model?'text':r.block.look??r.block.kind);
/** Every block fits its place in the source; together with the gaps the blocks are the whole file. */
function exact(source,p){
  let at=0;
  for(const {block,model} of p.runs){
    assert.ok(block.anchor.from>=at);
    assert.match(source.slice(at,block.anchor.from),/^(?:\s|\ufeff|%[^\n]*\n)*$/u,'only white space and comments between blocks');
    assert.equal(source.slice(block.anchor.from,block.anchor.to),block.anchor.expected);
    if(model){
      assert.equal(block.layout.pieces.join(''),block.anchor.expected);
      assert.equal(encodeGroup(model),block.layout.n);
    }
    at=block.anchor.to;
  }
}
/** Applies one editor change to the n-th text; returns the new source. */
function edit(source,p,n,change){
  const {block,model}=texts(p)[n];
  const state=EditorState.create({doc:model});
  const next=state.apply(change(state));
  const patch=paperPatch(block,encodeGroup(next.doc),readRules(source,[]));
  return {source:applyTransaction(source,{base:source,edits:[patch]}),patch,doc:next.doc};
}
const find=(doc,text)=>{let at=-1;doc.descendants((n,pos)=>{if(at<0&&n.isText&&n.text.includes(text))at=pos+n.text.indexOf(text);});assert.ok(at>=0,text);return at;};
const replace=(old,text)=>state=>{const at=find(state.doc,old);return text?state.tr.insertText(text,at,at+old.length):state.tr.delete(at,at+old.length);};

test('a wrapped paragraph is one paragraph and an edit changes only its word',()=>paper(()=>{
  const body='První řádek v~textu\n  a druhý řádek % poznámka\npokračuje \\emph{kurzívou přes\nřádek} dál.\n% celý komentář\nKonec.';
  const p=read(body);exact(p.source,p);
  assert.deepEqual(kinds(p),['text']);
  assert.equal(texts(p)[0].model.firstChild.textContent,'První řádek v\u00a0textu a druhý řádek pokračuje kurzívou přes řádek dál. Konec.');
  const out=edit(p.source,p,0,replace('druhý','třetí'));
  assert.equal(out.source,p.source.replace('druhý','třetí'));
  // Back to the old word: byte for byte the first file.
  const again=readPaper(out.source,[]);
  assert.equal(edit(out.source,again,0,replace('třetí','druhý')).source,p.source);
  assert.equal(edit(p.source,p,0,replace('kurzívou','písmem')).source,p.source.replace('kurzívou','písmem'));
}));

test('removing a whole line never makes a new paragraph and never loses a comment',()=>paper(()=>{
  const p=read('aaa\nbbb\nccc % pozn\nddd\n% dvě\neee');
  for(const word of ['bbb','ccc','ddd',' ddd','ccc ','bbb ccc ddd']){
    const {source}=edit(p.source,p,0,replace(word,''));
    const after=readPaper(source,[]);
    assert.equal(texts(after).length,1,word);
    assert.equal(texts(after)[0].model.childCount,1,word+'\n'+source);
    for(const c of ['% pozn','% dvě'])assert.ok(source.includes(c),word+' '+c);
  }
}));

test('typing at the end of a paragraph never goes into a comment',()=>paper(()=>{
  const p=read('Věta. % poznámka\n\nDalší.');
  assert.deepEqual(texts(p).map(t=>t.model.childCount),[2]);
  const {source}=edit(p.source,p,0,replace('Věta.','Věta. Nová'));
  assert.equal(source,p.source.replace('Věta.','Věta. Nová'));
}));

test('unknown commands stay exactly as they are and text around them can be edited',()=>paper(()=>{
  const body='Balík \\prikaz{TULtitle}\\argument{\\{\\emph{x}\\}} a \\LaTeX\\ umí \\LaTeX u i \\uv{uvozovky}~\\cite{a,b} na str.~\\pageref{volby}.';
  const p=read(body,'\\newcommand{\\argument}[1]{#1}\n\\newcommand{\\prikaz}[1]{#1}\n');exact(p.source,p);
  const raws=[];texts(p)[0].model.descendants(n=>{if(n.type===wordSchema.nodes.raw)raws.push(n.attrs.source);});
  assert.deepEqual(raws,['\\prikaz{TULtitle}','\\argument{\\{\\emph{x}\\}}','\\LaTeX','\\ ','\\LaTeX ','\\uv{uvozovky}','\\pageref{volby}']);
  assert.equal(edit(p.source,p,0,replace('Balík','Knihovna')).source,p.source.replace('Balík','Knihovna'));
  assert.equal(rawLabel('\\uv{uvozovky}'),'„uvozovky“');
  assert.equal(rawLabel('\\argument{tulthesis}'),'tulthesis');
  assert.equal(rawLabel('\\cite{a,b}'),'[a,b]');
}));

test('a command never swallows what is typed right after it',()=>paper(()=>{
  const p=read('Systém \\LaTeX.');
  const type=text=>edit(p.source,p,0,state=>{const at=find(state.doc,'.');return state.tr.insertText(text,at,at);}).source;
  assert.ok(type('abc').includes('\\LaTeX{}abc.'));
  assert.ok(type(' abc').includes('\\LaTeX{} abc.'));
  assert.ok(type('[x]').includes('\\LaTeX{}[x].'));
  assert.ok(type(', a').includes('\\LaTeX, a.'));
}));

test('a paragraph that is not understood locks only itself',()=>paper(()=>{
  const p=read('Dobrý text.\n\nŠpatný & znak.\n\n\\verb|%| a text.\n\n{\\bf Skupina} je v pořádku.\n\nDalší \\begin{tabular}{l} x \\end{tabular} text.\n\nKonec.');
  exact(p.source,p);
  assert.deepEqual(kinds(p),['text','opaque','opaque','text','opaque','text']);
  for(const bad of ['\\def\\x{y} text','text \\ifodd1 a\\fi','$$x$$','a\\\\b','text ^^41','\\kern3pt text','\\input{kapitola}','a_b','#1','\\catcodeX{','50 % konec'.replace('% ','\\%\\')])
    assert.equal(texts(read('Před.\n\n'+bad+'\n\nPo.')).map(t=>t.model.textContent).join('|').includes(bad),false,bad);
}));

test('braces, conditions and arguments over more paragraphs stay together',()=>paper(()=>{
  const p=read('Text.\n\n\\vlastni{první\n\ndruhý odstavec}\n\n\\iffalse\n\nskryté\n\n\\fi\n\nKonec.');
  exact(p.source,p);
  assert.deepEqual(kinds(p),['text','opaque','opaque','text']);
}));

test('a file that changes how LaTeX is read is only shown',()=>paper(()=>{
  for(const line of ['\\catcode`\\~=12','\\MakeShortVerb{\\|}','\\MakeOuterQuote{"}','\\input nastaveni']){
    const p=read('Text.',line+'\n');
    assert.ok(p.locked,line);assert.equal(texts(p).length,0);
  }
  assert.ok(readPaper(wrap('Text.'),['\\catcode`\\|=13']).locked);
  // The same word in a comment or in an example is harmless.
  assert.equal(read('Text.\n\n\\begin{verbatim}\n\\catcode\n\\end{document}\n\\end{verbatim}\n\nKonec.','% \\catcode\n').locked,null);
}));

test('a command redefined by the author is not trusted',()=>paper(()=>{
  const p=read('Text \\textbf{tučně} dál.\n\n\\section{Oddíl}\n\n\\begin{itemize}\n\\item a\n\\end{itemize}',
    '\\renewcommand{\\textbf}[1]{#1}\n\\renewcommand{\\section}[1]{#1}\n\\let\\olditem\\item\n\\renewcommand{\\item}{\\olditem}\n');
  assert.deepEqual(kinds(p),['text','opaque','opaque']);
  assert.equal(texts(p)[0].model.firstChild.child(1).type.name,'raw');
  // A macro whose end is not a brace, or one that still waits for its argument.
  assert.deepEqual(kinds(read('A \\kon text; dál.','\\def\\kon#1;{#1}\n')),['opaque']);
  assert.deepEqual(kinds(read('A \\dva{x} text.','\\newcommand{\\dva}[2]{#1#2}\n')),['opaque']);
  assert.deepEqual(kinds(read('\\begin{itemize}\n\\item a\n\\end{itemize}','\\renewenvironment{itemize}{}{}\n')),['opaque']);
}));

test('headings keep stars, short titles and labels of any name',()=>paper(()=>{
  const body='\\chapter{Volby}\\label{volby}\nText hned pod nadpisem.\n\n\\section*{Závěr}\n\n\\section[Krátce]{Dlouhý \\LaTeX\\ nadpis}\\label{kap:dl}\n\nKonec.';
  const p=read(body);exact(p.source,p);
  assert.deepEqual(kinds(p),['text']);
  const h=[];texts(p)[0].model.forEach(n=>{if(n.type.name==='heading')h.push([n.attrs.open,n.attrs.label,n.attrs.tail]);});
  assert.deepEqual(h,[['',null,'\\label{volby}'],['*',null,''],['[Krátce]','kap:dl','']]);
  assert.equal(edit(p.source,p,0,replace('Volby','Možnosti')).source,p.source.replace('Volby','Možnosti'));
  assert.equal(headingsBefore(texts(p)[0].block,p.source.indexOf('\\section[')),2);
}));

test('lists: labels, options, wrapped items, nesting, and one unknown item locks only itself',()=>paper(()=>{
  const body='\\begin{description}\n\n\\item[\\prikaz{X}] popis\npřes řádek\n\n\\item[Dva] & nejde\n\n\\item[Tři] první odstavec\n\ndruhý odstavec\n\\end{description}\n\n'+
    '\\begin{itemize}[nosep]\n  \\item jedna % pozn\n  \\begin{enumerate}\n    \\item vnořená\n  \\end{enumerate}\n  \\item dvě\n\\end{itemize}';
  const p=read(body);exact(p.source,p);
  assert.deepEqual(kinds(p),['text']);
  const doc=texts(p)[0].model;
  assert.deepEqual([doc.child(0).childCount,doc.child(1).attrs.open,doc.child(1).childCount],[3,'[nosep]',2]);
  assert.equal(doc.child(0).child(1).firstChild.firstChild.type.name,'raw');
  for(const [a,b] of [['popis','výklad'],['vnořená','hlubší'],['první','prvý'],['dvě','tři']])
    assert.equal(edit(p.source,p,0,replace(a,b)).source,p.source.replace(a,b),a);
  // Enter in an item adds an item and leaves everything else.
  const split=edit(p.source,p,0,state=>{
    const at=find(state.doc,'dvě')+2, s=state.apply(state.tr.setSelection(TextSelection.create(state.doc,at)));
    const tr=listTransaction(s,splitItem(s));assert.notEqual(typeof tr,'string');return tr;
  });
  assert.equal(split.source,p.source.replace('dvě','dv\n    \\item ě'));
  // A labelled item does not lose its label.
  const state=EditorState.create({doc});
  const s=state.apply(state.tr.setSelection(TextSelection.create(doc,find(doc,'popis'))));
  assert.match(listTransaction(s,outdent),/popisek/u);
}));

test('abstract, keywords and acknowledgement are text; their frame is not',()=>paper(()=>{
  const p=read('\\ThesisStart{male}\n\n\\begin{abstractCZ}\nAbstrakt práce\nna dva řádky.\n\\end{abstractCZ}\n\n\\tableofcontents\n\n\\begin{abbrList}\nTUL & x \\\\\n\\end{abbrList}');
  exact(p.source,p);
  assert.deepEqual(kinds(p),['opaque','env:Abstrakt','text','end','opaque','opaque']);
  assert.deepEqual(p.runs.filter(r=>!r.model).map(r=>paperLook(r.block).label),
    ['Nastavení práce','Titulní list a prohlášení (vytváří šablona)','Abstrakt','','Obsah','Seznam zkratek','']);
  assert.equal(edit(p.source,p,0,replace('práce','knihy')).source,p.source.replace('Abstrakt práce','Abstrakt knihy'));
}));

test('a new paragraph, a joined paragraph and a typed special character are ordinary LaTeX',()=>paper(()=>{
  const p=read('První věta.\nDruhá věta.\n\n\n\nTřetí.');
  const split=edit(p.source,p,0,state=>state.tr.split(find(state.doc,' Druhá')+1));
  assert.deepEqual(texts(readPaper(split.source,[]))[0].model.childCount,3);
  const join=edit(p.source,p,0,state=>state.tr.join(state.doc.firstChild.nodeSize));
  assert.deepEqual(texts(readPaper(join.source,[]))[0].model.childCount,1);
  assert.ok(edit(p.source,p,0,replace('Třetí','50 % & #1_a~b{}')).source.includes('50 \\% \\& \\#1\\_a\\textasciitilde{}b\\{\\}.'));
  assert.ok(edit(p.source,p,0,replace('Třetí','v\u00a0lese')).source.includes('v~lese.'));
}));

test('an edit that would not read back the same is refused',()=>paper(()=>{
  const p=read('Text.');
  assert.throws(()=>paperPatch(texts(p)[0].block,'Text. \\input{x}',readRules(p.source,[])),/bezpečně/u);
  assert.throws(()=>paperPatch(texts(p)[0].block,'Text.\n\n\\begin{verbatim}',readRules(p.source,[])),/bezpečně/u);
}));

test('the original TUL template: nothing is lost, and random edits read back exactly',{skip:!existsSync(MANUAL)},()=>paper(()=>{
  const source=readFileSync(MANUAL,'utf8').replace(/\r\n/gu,'\n');
  const p=readPaper(source,[]);exact(source,p);
  assert.equal(p.locked,null);
  assert.ok(p.editable/p.words>0.75,`${p.editable}/${p.words}`);
  let seed=7;const rnd=n=>{seed=(seed*1103515245+12345)%2147483648;return seed%n;};
  const rules=readRules(source,[]), pool=['slovo',' dvě slova','.','č','%','[',' ','a_b','\u00a0'];
  let done=0, refused=0;
  const list=texts(p);
  for(let i=0;i<900;i++){
    const {block,model}=list[rnd(list.length)];
    const state=EditorState.create({doc:model});
    const spots=[];model.descendants((n,pos)=>{if(n.isText)spots.push([pos,n.text.length]);});
    const [pos,len]=spots[rnd(spots.length)], a=pos+rnd(len+1), b=Math.min(pos+len,a+rnd(12));
    const tr=rnd(3)?state.tr.insertText(pool[rnd(pool.length)],a,b):a<b?state.tr.delete(a,b):state.tr.insertText('x',a);
    const next=encodeGroup(state.apply(tr).doc);
    let patch;
    try{patch=paperPatch(block,next,rules);}catch(e){assert.match(String(e),/bezpečně/u);refused++;continue;}
    const out=applyTransaction(source,{base:source,edits:[patch]});
    // Only this block changed; everything before and after it is the same.
    assert.equal(out.slice(0,block.anchor.from),source.slice(0,block.anchor.from));
    assert.ok(out.endsWith(source.slice(block.anchor.to)));
    const after=readPaper(out,[]);exact(out,after);
    // Every protected part of the file is still there, in the same order.
    const locked=q=>q.runs.filter(r=>!r.model).map(r=>r.block.text);
    if(out!==source&&locked(after).length===locked(p).length)assert.deepEqual(locked(after),locked(p));
    // Taking the change back gives the first file.
    const back=applyTransaction(out,{base:out,edits:[{from:patch.from,to:patch.from+patch.insert.length,expected:patch.insert,insert:patch.expected}]});
    assert.equal(back,source);
    done++;
  }
  assert.ok(done>800,`done ${done}, refused ${refused}`);
}));

test('a reference can point only to what the page shows, never to code, a comment or a definition',()=>paper(()=>{
  const body='\\section{Text}\n\nOdstavec.\n\n\\begin{verbatim}\n\\section{Ukazka}\n\\end{verbatim}\n\n\\begin{comment}\n\\section{Skryta}\n\\end{comment}\n\n'+
    '\\begin{itemize}\n\\item polozka\n\\begin{verbatim}\n\n\\section{V polozce}\n\n\\end{verbatim}\n\\end{itemize}\n\n\\section{Druha}\n\nKonec.';
  const p=read(body,'\\newcommand{\\x}{%\n\\section{Makro}\n}\n');
  const blocks=p.runs.map(r=>r.block);
  const titles=scanTargets(p.source).filter(t=>isPaperTarget(blocks,t.from)).map(t=>t.title);
  assert.deepEqual(titles,['Text','Druha']);
  assert.ok(scanTargets(p.source).length>2);
}));
test('a new label avoids the labels of the other files',()=>{
  const target={kind:'heading',id:null,number:'?',title:'Úvod',from:0,line:'\\section{Úvod}',list:'section',tex:'Úvod'};
  assert.equal(newLabel(target,''),'kap:uvod');
  assert.equal(newLabel(target,'',['kap:uvod']),'kap:uvod-2');
});
test('removing the paragraph between two different lists keeps both lists',()=>paper(()=>{
  const p=read('\\begin{itemize}\n\\item Jedna\n\\end{itemize}\n\nMezi.\n\n\\begin{description}[style=nextline]\n\\item[Pojem] Popis\n\\end{description}');
  const out=edit(p.source,p,0,state=>{
    const at=find(state.doc,'Mezi.');
    const tr=listTransaction(state.apply(state.tr.setSelection(TextSelection.create(state.doc,at))),joinBackward);
    assert.notEqual(typeof tr,'string');
    return tr;
  });
  assert.match(out.source,/\\begin\{description\}\[style=nextline\]\n\\item\[Pojem\] Popis\n\\end\{description\}/u);
}));

// Findings of an independent check on other theses (3 December 2026).
const save=(source,p,n,change)=>{
  const {block,model}=texts(p)[n], state=EditorState.create({doc:model}), setup=[];
  const next=encodeGroup(state.apply(change(state)).doc);
  return applyTransaction(source,{base:source,edits:[paperEdit(source,setup,block,next,readRules(source,setup))]});
};
const visible=p=>texts(p).map(r=>r.model.textContent).join('|');
const after=text=>state=>{const at=find(state.doc,text)+text.length;
  return state.doc.resolve(at).depth===1?state.tr.insert(at+1,wordSchema.nodes.paragraph.create(null,wordSchema.text('Nový.'))):state.tr.insertText(' Nový.',at);};
test('hidden and code text is never editable',()=>paper(()=>{
  for(const [body,preamble] of [
    ['\\ifnum1=0\n\nSkryty.\n\n\\fi'],['\\ifdefined\\x\n\nSkryty.\n\n\\fi'],['\\ifdefinitivni\n\nSkryty.\n\n\\fi','\\newif\\ifdefinitivni\n'],
    ['\\begin{itemize}\n\\item a\n\\iffalse\n\\item Skryty\n\\fi\n\\item d\n\\end{itemize}'],
    ['Text.\n\\end{document}\n\nSkryty.\n\n% \\end{document}'],['Text.\n\n\\endinput\n\nSkryty.'],
    ['\\mint{python}|Skryty = 1|'],['\\url|Skryty_1|'],['$a \\text{ pro $Skryty$ a}$'],
    ['\\begin{acknowledgement}\nSkryty.\n\\end{acknowledgement}','\\excludecomment{acknowledgement}\n'],
    ['\\begin{quote}\nSkryty.\n\\end{quote}','\\RenewEnviron{quote}{}\n'],['\\begin{py}\nSkryty = 1\n\\end{py}','\\lstnewenvironment{py}{}{}\n'],
  ]){
    const p=read(body,preamble);exact(p.source,p);
    assert.ok(!visible(p).includes('Skryty'),body+' -> '+visible(p));
  }
  for(const preamble of ['\\RenewDocumentCommand{\\textbf}{O{red} m}{}','\\DeclareTextFontCommand{\\textbf}{\\x}','\\csdef{textbf}{}','\\makeatletter\\@namedef{textbf}{}',
    '\\LetLtxMacro\\textbf\\emph','\\expandafter\\def\\csname textbf\\endcsname{}','% \\begin{verbatim}\n\\renewcommand{\\textbf}[1]{}\n% \\end{verbatim}'])
    assert.ok(!visible(read('a \\textbf{Skryty} b',preamble+'\n')).includes('Skryty'),preamble);
}));
test('a web address, code and brackets do not lock the rest of the paper',()=>paper(()=>{
  for(const first of ['Viz \\url{https://x.cz/a%20b}.','Viz \\href{https://x.cz/a%20b}{web}.','Kod \\lstinline|{| zde.','Kod \\verb|\\begin{figure}| zde.','Pozn\\footnote{viz \\url{a%20b}}.']){
    const p=read(first+'\n\nDalsi text.\n\n\\section{Nadpis}\n\nKonec.');exact(p.source,p);
    assert.match(visible(p),/Dalsi text\..*Konec\./u,first);
  }
  assert.match(visible(read('Viz \\url{https://x.cz/a%20b} tady.')),/tady/u);
  assert.match(visible(read('Text \\todo{x} a \\todo[red]{y} dal.','\\newcommand{\\todo}[2][red]{#2}\n')),/dal/u);
  assert.match(visible(read('Text.','\\newunicodechar{→}{x}\n  ')),/Text/u);
  assert.match(visible(read('\\begin{itemize}\n\\item\\textbf{Tucne} dal\n\\item Druha\n\\end{itemize}')),/Tucne dal.*Druha/u);
}));
test('a new paragraph is parted from what follows, also without a blank line in the file',()=>paper(()=>{
  let p=read('\\section{Metody}\nFirma \\\\ text.');
  let out=save(p.source,p,0,after('Metody'));
  assert.match(out,/\\section\{Metody\}\n\nNový\.\n\nFirma/u);
  assert.match(visible(readPaper(out,[])),/Nový\./u);
  p=read('Text.\n\\section{A}\n\nKonec.');
  out=save(p.source,p,0,after('Text.'));
  assert.match(out,/Text\.\n\nNový\.\n\n\\section\{A\}/u);
  // Ordinary writing next to them changes no other line.
  assert.equal(save(p.source,p,0,state=>state.tr.insertText(' Dalsi',find(state.doc,'Text.')+5)),p.source.replace('Text.','Text. Dalsi'));
  p=read('\\section{A}\nText \\\\ zamceny.\n\n\\begin{itemize}\n\\item Jedna\n\\end{itemize}\nFirma \\\\ konec.');
  for(const n of [0,1])try{
    const done=readPaper(save(p.source,p,n,after(n?'Jedna':'A')),[]);
    assert.match(visible(done),/Nový\./u);
  }catch(e){assert.match(String(e),/bezpečně/u);}
}));
test('formats and letters never break a protected piece',()=>paper(()=>{
  let p=read('\\begin{itemize}\n\\item prvni\n\ndruhy odstavec\n\\item dalsi\n\\end{itemize}');
  assert.throws(()=>save(p.source,p,0,state=>state.tr.addMark(0,state.doc.content.size,wordSchema.marks.bold.create())),/nejde formátovat/u);
  for(const command of ['\\footnotemark','\\linebreak']){
    p=read(`Slovo ${command} dalsi`);
    let out=null;try{out=save(p.source,p,0,state=>state.tr.insertText('[viz] ',find(state.doc,'dalsi')));}catch(e){assert.match(String(e),/bezpečně/u);}
    if(out)assert.ok(!/\\(?:footnotemark|linebreak) *\[/u.test(out),out);
  }
  p=read('Viz \\cite{a}.');
  assert.match(save(p.source,p,0,replace('Viz ','')),/\n\\cite\{a\}\./u);
}));
test('a big paper is read quickly',()=>paper(()=>{
  const line='Věta s textem práce, která má docela obyčejná slova. ';
  for(const body of ['Viz \\url{https://x.cz/a%20b}.\n\n'+(line.repeat(5)+'\n\n').repeat(420),'\\iffalse\n\n'+'slovo\n\n'.repeat(17000),'Kod \\lstinline|{| a.\n\n'.repeat(5000),'\\foo['.repeat(20000)]){
    const start=performance.now();read(body);
    const ms=performance.now()-start;
    assert.ok(ms<1500,body.slice(0,20)+' '+Math.round(ms)+' ms');
  }
}));

test('text behind a false end stays visible and a hidden condition locks the paper',()=>paper(()=>{
  for(const body of ['A.\n\n\\begin{BVerbatim}\n\\end{document}\n\\end{BVerbatim}\n\nText B.','A.\n\n\\iffalse\n\\end{document}\n\\fi\n\nText B.','A.\n\n\\begin{vlastni}\n\\end{document}\n\\end{vlastni}\n\nText B.','A \\verb,{, b.\n\nText B.',
    'A.\n\n\\path[draw] (0,0) node {\\begin{tabular}[c]{l}x\\end{tabular}};\n\nText B.','A \\iflanguage{czech}{a}{b}.\n\nText B.\n\n\\iftrue x\\fi']){
    const p=read(body);exact(p.source,p);
    const shown=p.runs.filter(r=>r.model||paperLook(r.block).kind!=='hidden').map(r=>r.model?.textContent??r.block.text).join('|');
    assert.match(shown,/Text B\./u,body);
  }
  for(const preamble of ['\\let\\skryj\\iffalse','\\newcommand{\\skryj}{\\iffalse}','\\def\\skryj{\\iffalse}'])
    assert.ok(read('\\skryj\n\nSkryty.\n\n\\fi',preamble+'\n').locked,preamble);
  assert.ok(!read('Text.','\\newcommand{\\x}{\\ifmmode a\\else b\\fi}\n').locked);
}));
test('letters typed beside code in a list are refused, not locked later',()=>paper(()=>{
  const p=read('\\begin{itemize}\n\\item kod \\verb|a&b| zde\n\\item Druha\n\\end{itemize}');
  const out=save(p.source,p,0,replace('Druha','Druhá'));
  assert.equal(out,p.source.replace('Druha','Druhá'));
  const {model}=texts(p)[0];let raw=-1;model.descendants((n,pos)=>{if(n.type===wordSchema.nodes.raw&&raw<0)raw=pos;});
  for(const [at,text] of [[raw,'Novy '],[raw+1,' 50 %']])assert.throws(()=>save(p.source,p,0,state=>state.tr.insertText(text,at)),/bezpečně/u);
  const q=read('\\noindent Text vety.\n\nDal.');
  assert.match(save(q.source,q,0,state=>state.tr.split(find(state.doc,'Text vety.'))),/Text vety\./u);
  const r=read('Viz \\cite{a}.\n\nDal.');
  assert.match(save(r.source,r,0,state=>state.tr.delete(1,5)),/\n\\cite\{a\}\.\n\nDal/u);
}));
