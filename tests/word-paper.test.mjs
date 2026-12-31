// WORD-MAIN-001: a paper in its main file (a ZIP from Overleaf) in Word mode.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {EditorState,TextSelection} from 'prosemirror-state';
import {applyTransaction} from '../src/document-core.ts';
import {childAt,headingsBefore,isPaperTarget,paperEdit,paperLook,paperPatch,readPaper,readRules} from '../src/word-paper.ts';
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

const FORMULAS='\\begin{itemize}\n  \\item první\n  \\item druhá položka,\n    ve které je vzorec\n  \\[ a_1 = \\frac{b}{c} \\]\n  kde \\textbf{b} je $x$ a konec\n\n  další odstavec % pozn\n  $$ f = 3\\,\\% $$\n  \\item třetí\n  \\begin{equation*}\n    d = e\n  \\end{equation*}\n\\end{itemize}';
const shape=item=>{const out=[];item.firstChild.forEach(n=>out.push(n.isText?n.text:n.type.name==='raw'?n.attrs.source:n.type.name));return out;};
/** Writes as the page does: the text on it and the spelling of the file go on from one key to the next, the file is not read again. */
function live(source,n=0){
  let {block,model}=texts(readPaper(source,[]))[n],state=EditorState.create({doc:model});block={...block,edit:{...block.edit}};
  return {get source(){return source;},get doc(){return state.doc;},at(pos){state=state.apply(state.tr.setSelection(TextSelection.create(state.doc,pos)));return this;},
    do(change){
      const next=state.apply(change(state)),patch=paperEdit(source,[],block,encodeGroup(next.doc),readRules(source,[]));
      source=applyTransaction(source,{base:source,edits:[patch]});state=next;
      block={...block,edit:{from:patch.start,to:patch.start+patch.source.length,expected:patch.source},layout:patch.layout};return this;
    },
    type(text){for(const c of text)this.do(s=>s.tr.insertText(c));return this;},
    back(count){for(let i=0;i<count;i++)this.do(s=>s.tr.delete(s.selection.from-1,s.selection.from));return this;}};
}
test('a formula on lines of its own inside an item is one protected piece, the text around it stays text',()=>paper(()=>{
  const p=read(FORMULAS);exact(p.source,p);
  const list=texts(p)[0].model.firstChild;
  assert.deepEqual(shape(list.child(1)),['druhá položka, ve které je vzorec','\\[ a_1 = \\frac{b}{c} \\]','kde ','b',' je ','math',' a konec','\n\n','další odstavec','$$ f = 3\\,\\% $$']);
  assert.deepEqual(shape(list.child(2)),['třetí','\\begin{equation*}\n    d = e\n  \\end{equation*}']);
  // An edit beside the formula changes only its word; the formula and the lines of the source stay.
  for(const [a,b] of [['konec','závěr'],['vzorec','výraz'],['další','jiný'],['odstavec','text'],['třetí','poslední']])
    assert.equal(edit(p.source,p,0,replace(a,b)).source,p.source.replace(a,b),a);
  // With a comment in it, a \\tag or a \\\\ of the text the item is locked as before.
  const one=text=>shape(texts(read('\\begin{itemize}\n  \\item '+text+'\n\\end{itemize}'))[0].model.firstChild.firstChild);
  for(const other of ['x \\begin{equation} a \\tag{1} \\end{equation} y','x \\[ a % b\n \\] y','x \\[ a \\\\% b \\]\n y','x \\\\[2mm] y \\] z'])assert.deepEqual(one(other),[other]);
  assert.deepEqual(one('x \\begin{equation} a \\label{eq:a} \\end{equation} y'),['x','\\begin{equation} a \\label{eq:a} \\end{equation}','y']);
  assert.deepEqual(one('x% pozn\n\\[ a \\]\\[ b \\]y'),['x','\\[ a \\]','\\[ b \\]','y']);
}));
test('a figure or a table inside an item is a piece of its own, the text behind it stays text',()=>paper(()=>{
  const F='\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=.5\\textwidth]{obr/foto.png}\n  \\caption{Upnutí \\emph{vzorku}}\n  \\label{fig:a}\n  \\end{figure}';
  const p=read('\\begin{enumerate}\n  \\item první\n  '+F+'\n  text za ním\n\n  '+F.replaceAll('figure','table')+'\n\n  další odstavec\n  \\item druhá\n\n  '+F+'\n\\end{enumerate}');exact(p.source,p);
  const list=texts(p)[0].model.firstChild;
  assert.deepEqual(shape(list.child(0)),['první',F,'text za ním','\n\n',F.replaceAll('figure','table'),'\n\n','další odstavec']);
  assert.deepEqual(shape(list.child(1)),['druhá','\n\n',F]);
  for(const [a,b] of [['první','prvá'],['za ním','za tím'],['další','jiný'],['druhá','poslední']])assert.equal(edit(p.source,p,0,replace(a,b)).source,p.source.replace(a,b),a);
  const at=find(texts(p)[0].model,'text za');
  assert.equal(live(p.source).at(at).type('a ').back(2).source.replace(/\s+/gu,' '),p.source.replace(/\s+/gu,' '));
  // A comment inside: locked as before.
  const locked=F.replace('\\centering','\\centering % na střed');
  assert.deepEqual(shape(texts(read('\\begin{itemize}\n  \\item x\n  '+locked+'\n  y\n\\end{itemize}'))[0].model.firstChild.firstChild).length,2);
}));
test('a table without a float in a paragraph of its own is a piece of an item, the text around it stays text',()=>paper(()=>{
  const T='\\begin{tabular}{lr}\n  \\toprule\n  Vzorek & Hodnota \\\\\n  A & 1{,}5\\,\\% \\\\\n  \\bottomrule\n  \\end{tabular}', C='\\begin{center}\n  \\small\n  '+T+'\n  \\end{center}';
  const p=read('\\begin{itemize}\n  \\item první:\n\n  '+T+'\n\n  text pod ní\n  \\item druhá:\n  '+C+'\n  za ní\n  \\item třetí:\n\n  '+C+'\n\\end{itemize}');exact(p.source,p);
  const list=texts(p)[0].model.firstChild;
  assert.deepEqual(shape(list.child(0)),['první:','\n\n',T,'\n\n','text pod ní']);
  assert.deepEqual(shape(list.child(1)),['druhá:',C,'za ní']);
  assert.deepEqual(shape(list.child(2)),['třetí:','\n\n',C]);
  for(const [a,b] of [['první','prvá'],['pod ní','pod tabulkou'],['druhá','jiná'],['za ní','potom'],['třetí','poslední']])assert.equal(edit(p.source,p,0,replace(a,b)).source,p.source.replace(a,b),a);
  const at=find(texts(p)[0].model,'text pod');
  assert.equal(live(p.source).at(at).type('a ').back(2).source.replace(/\s+/gu,' '),p.source.replace(/\s+/gu,' '));
  // In a line of the text, or in a center with something else, it is what it was.
  const one=text=>{const q=read('\\begin{itemize}\n  \\item '+text+'\n\\end{itemize}');exact(q.source,q);return shape(texts(q)[0].model.firstChild.firstChild);};
  for(const other of ['vedle '+T+' dál','slovo\n  '+T+'\n  dál'])assert.ok(!one(other).includes('\n\n')&&!one(other).some(x=>x===C),other);
  const W='\\begin{center}\n  Nadpis '+T+'\n  \\end{center}';
  assert.ok(!one('x\n  '+W+'\n  y').includes(W));
}));
test('what is written beside a table of an item is a paragraph of its own, also when the item begins with the table',()=>paper(()=>{
  const T='\\begin{tabular}{lr}\n  A & 1 \\\\\n  \\end{tabular}', ONE='\\begin{tabular}{ll}a & b\\\\c & d\\end{tabular}', blank=()=>wordSchema.nodes.raw.create({source:'\n\n'});
  const one=text=>{const q=read('\\begin{itemize}\n  \\item '+text+'\n\\end{itemize}');exact(q.source,q);return shape(texts(q)[0].model.firstChild.firstChild);};
  for(const t of [T,ONE]){
    assert.deepEqual(one(t),[t]);assert.deepEqual(one(t+'\n\n  pod ní'),[t,'\n\n','pod ní']);
    // Followed by words in the same paragraph it stays locked.
    assert.ok(!one(t+' a slova\n\n  dál').includes('\n\n'));
    for(const text of ['nad ní\n\n  '+t+'\n\n  pod ní','nad ní\n\n  '+t,t,t+'\n\n  pod ní']){
      const source=read('\\begin{itemize}\n  \\item '+text+'\n\\end{itemize}').source,l=live(source);let at=-1;l.doc.descendants((n,pos)=>{if(n.attrs.source===t)at=pos;});
      l.do(s=>s.tr.insert(at+1,[blank(),wordSchema.text('X')]));assert.ok(l.source.replace(/\s+/gu,' ').includes((t+' X').replace(/\s+/gu,' '))&&/\\end\{tabular\}\n[ \t]*\n\s*X\n/u.test(l.source),l.source);
      const u=live(source).do(s=>s.tr.insert(at,[wordSchema.text('X'),blank()]));assert.ok(u.source.includes(t)&&/X\n[ \t]*\n\s*\\begin\{tabular\}/u.test(u.source),u.source);
    }
  }
}));
test('formulas with an escaped percent sign are formulas in an item too',()=>paper(()=>{
  for(const f of ['\\[ \\eta = 100\\,\\% \\]','$$ \\eta = 100\\,\\% $$','\\begin{equation} \\eta = 100\\,\\% \\end{equation}'])
    assert.deepEqual(shape(texts(read('\\begin{itemize}\n  \\item účinnost\n  '+f+'\n  konec\n\\end{itemize}'))[0].model.firstChild.firstChild),['účinnost',f,'konec']);
}));
test('align and gather inside an item are pieces of their own too, with their labels and \\nonumber',()=>paper(()=>{
  const A='\\begin{align}\n    a &= b \\label{eq:a} \\\\\n    c &= 100\\,\\% \\nonumber\n  \\end{align}',G='\\begin{gather*} d = e \\\\[2mm] f = g \\end{gather*}';
  const p=read('\\begin{itemize}\n  \\item první vzorce\n  '+A+'\n  kde platí $b$ a konec\n\n  další\n  '+G+'\n  \\item třetí\n\\end{itemize}');exact(p.source,p);
  const list=texts(p)[0].model.firstChild;
  assert.deepEqual(shape(list.child(0)),['první vzorce',A,'kde platí ','math',' a konec','\n\n','další',G]);
  for(const [a,b] of [['vzorce','rovnice'],['kde','pokud'],['konec','závěr'],['další','jiný'],['třetí','poslední']])assert.equal(edit(p.source,p,0,replace(a,b)).source,p.source.replace(a,b),a);
  const kde=find(list.parent??texts(p)[0].model,'kde'),l=live(p.source).at(kde).type('ab ');
  assert.equal(l.source.replace(/\s+/gu,' '),p.source.replace('kde','ab kde').replace(/\s+/gu,' '));assert.ok(l.source.includes(A)&&l.source.includes(G));
  // What the page cannot number or read stays locked as before.
  const one=text=>shape(texts(read('\\begin{itemize}\n  \\item '+text+'\n\\end{itemize}'))[0].model.firstChild.firstChild);
  for(const other of ['x \\begin{align} a \\tag{1} \\end{align} y','x \\begin{align} a % b\n \\end{align} y','x \\begin{equation} a \\nonumber \\end{equation} y','x \\begin{align*} a \\label{eq:b} \\end{align*} y'])assert.deepEqual(one(other),[other]);
}));
test('letters and spaces typed one by one beside a formula of an item stay in the text',()=>paper(()=>{
  const source=read(FORMULAS).source;
  for(const [word,end] of [['vzorec',true],['kde',false],['odstavec',true],['další',false],['třetí',true]]){
    const doc=texts(readPaper(source,[]))[0].model,at=find(doc,word)+(end?word.length:0);
    // Behind the word, or before it (the first letter behind a formula).
    const l=live(source).at(at).type(end?' a b':'a b '),plain=x=>x.replace(/\s+/gu,' ');
    assert.equal(plain(l.source),plain(source).replace(word,end?word+' a b':'a b '+word),word);
    // One space at a time also back again: nothing is refused and nothing is left behind.
    l.back(4);assert.equal(plain(l.source),plain(source),word+' back');
    assert.deepEqual(shape(texts(readPaper(l.source,[]))[0].model.firstChild.child(1)),shape(doc.firstChild.child(1)));
  }
  // A space alone is not lost either: it is written so that LaTeX and the next reading keep it.
  assert.match(live(source).at(find(texts(readPaper(source,[]))[0].model,'vzorec')+6).type(' ').source,/vzorec\\space\{\}\n {2}\\\[/u);
}));
test('a text behind a formula of an item can go away and come back; no empty line stays',()=>paper(()=>{
  const source=read(FORMULAS).source,doc=texts(readPaper(source,[]))[0].model,from=find(doc,'kde'),to=find(doc,' a konec')+8;
  const l=live(source).do(s=>s.tr.delete(from,to));
  assert.match(l.source,/\\frac\{b\}\{c\} \\\]\n[ \t]*\n {2}další odstavec/u);
  const t=live(read('\\begin{itemize}\n  \\item a\n  \\[ b \\]\n  c\n  \\item d\n\\end{itemize}').source),at=find(t.doc,'c');
  t.do(s=>s.tr.delete(at,at+1));
  assert.match(t.source,/\\\[ b \\\]\n {2}\\item d/u);
  t.at(at).type('e f');
  assert.match(t.source,/\\\[ b \\\]\ne f\n {2}\\item d/u);
  // The same with the last paragraph of an item: emptied it has no blank line in the file, written again it gets it back.
  const u=live(read('\\begin{itemize}\n  \\item a\n\n  b\n  \\item d\n\\end{itemize}').source),b=find(u.doc,'b');
  u.do(s=>s.tr.delete(b,b+1));
  assert.match(u.source,/\\item a\n {2}\\item d/u);
  assert.match(u.at(b).type('c').source,/\\item a\n\s*\n *c\n {2}\\item d/u);
}));
test('a format over a formula of an item ends before it and begins again behind it',()=>paper(()=>{
  const p=read('\\begin{itemize}\n  \\item první\n  \\[ a = b \\]\n  druhý\n\n  třetí\n\\end{itemize}');
  for(const [name,command] of [['bold','textbf'],['italic','textit'],['smallcaps','textsc'],['mono','texttt'],['underline','underline'],['sup','textsuperscript'],['sub','textsubscript']]){
    const l=live(p.source).do(s=>s.tr.addMark(0,s.doc.content.size,wordSchema.marks[name].create()));
    assert.match(l.source,new RegExp('\\\\item \\\\'+command+'\\{první\\}\\s+\\\\\\[ a = b \\\\\\]\\s+\\\\'+command+'\\{druhý\\}\\n\\n\\s*\\\\'+command+'\\{třetí\\}\\n','u'));
    // Off again: byte for byte the first file.
    assert.equal(l.do(s=>s.tr.removeMark(0,s.doc.content.size,wordSchema.marks[name])).source,p.source);
  }
  // A comment or a tracked change does not reach over a formula in the source either.
  const n=live(p.source).do(s=>s.tr.addMark(0,s.doc.content.size,wordSchema.marks.added.create({options:'[id=AB]'})));
  assert.match(n.source,/\\added\[id=AB\]\{první\}\s+\\\[ a = b \\\]\s+\\added\[id=AB\]\{druhý\}\n\n\s*\\added/u);
}));
test('whatever is typed or removed around the formulas and blank lines of an item, the file says what the page shows',()=>paper(()=>{
  const p=read(FORMULAS),{block,model}=texts(p)[0],rules=readRules(p.source,[]),refused=[];
  const spots=[];model.descendants((n,pos)=>{if(n.isInline)for(let i=0;i<=n.nodeSize;i++)if(!spots.includes(pos+i))spots.push(pos+i);});
  const end=(s,at,by)=>Math.min(at+by,s.doc.resolve(at).end()),changes={X:(s,at)=>s.tr.insertText('X',at),space:(s,at)=>s.tr.insertText(' ',at),'[':(s,at)=>s.tr.insertText('[',at),del1:(s,at)=>s.tr.delete(at,end(s,at,1)),del6:(s,at)=>s.tr.delete(at,end(s,at,6)),del40:(s,at)=>s.tr.delete(at,end(s,at,40)),
    bold:(s,at)=>s.tr.addMark(at,end(s,at,25),wordSchema.marks.bold.create()),blank:(s,at)=>s.tr.insert(at,wordSchema.nodes.raw.create({source:'\n\n'}))};
  for(const at of spots)for(const [name,change] of Object.entries(changes)){
    const next=change(EditorState.create({doc:model}),at).doc;let patch;
    try{patch=paperPatch(block,encodeGroup(next),rules);}catch(e){refused.push(name+'@'+at+' '+String(e));continue;}
    const out=applyTransaction(p.source,{base:p.source,edits:[patch]}),again=texts(readPaper(out,[]));
    assert.equal(again.length,1,out);assert.equal(again[0].model.firstChild.childCount,3,out);
    // Read again it is the text of the page; only what cannot be seen (an empty paragraph at an edge) may be gone.
    const once=doc=>encodeGroup(doc).replace(/ +/gu,' ');
    assert.equal(once(again[0].model),once(next),name+'@'+at+'\n'+out);
    const formulas=doc=>{const all=[];doc.descendants(n=>{if(n.type.name==='raw'&&n.attrs.source!=='\n\n'&&n.attrs.source!=='{}')all.push(n.attrs.source);});return all;};
    assert.deepEqual(formulas(again[0].model),formulas(next),name+'@'+at);
    assert.ok(!out.includes('% pozn')===!p.source.includes('% pozn'),'the comment stays');
  }
  assert.deepEqual(refused,[]);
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

test('a main file without its text says what is missing in it, not that it changes the rules',()=>paper(()=>{
  const head='\\documentclass{article}\n\\usepackage{graphicx}\n',why=source=>{const p=readPaper(source,[]);assert.equal(texts(p).length,0);assert.equal(p.runs.map(r=>r.block.text).join(''),source.replace('\ufeff','').trim());return p.locked;};
  for(const empty of ['','\n \n','\ufeff'])assert.match(why(empty),/^Soubor zatím nemá text práce, je prázdný\./);
  for(const source of [head,'% poznámka',head+'% \\begin{document}\nText.\n',head+'Text.\n\\end{document}\n'])assert.match(why(source),/^Soubor zatím nemá text práce: chybí v něm řádek \\begin\{document\}/,source);
  for(const source of [head+'\\begin{document}\nText.\n',head+'\\begin{document}\nText. % \\end{document}\n'])assert.match(why(source),/^V souboru chybí řádek \\end\{document\}/,source);
  // When something is there and only written in another way, nothing is claimed to be missing; a real change of the rules is said first.
  for(const source of [head+'\\begin {document}\nText.\n\\end{document}\n',head+'\\begin{document}\nText.\n\\end {document}\n',head+'\\catcode`\\~=12\n'])assert.match(why(source),/^Soubor mění pravidla zápisu LaTeXu\./,source);
  assert.equal(readPaper(wrap('Text.'),[]).locked,null);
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

test('childAt finds the paragraph of a source place, also behind a comment and with CRLF-free wrapped lines (WORD-CHECK-001)',()=>paper(()=>{
  const body='\\chapter{Závěr}\n% TODO: nahraďte pokyn.\nShrňte splnění\ncíle.\n\n% Poznámka autora.\nDruhý odstavec~\\ref{fig:x}.\n\n\\begin{itemize}\n  \\item první\n  \\item druhá\n\\end{itemize}\n\nKonec.';
  const p=read(body);exact(p.source,p);
  const [{block,model}]=texts(p);
  assert.equal(texts(p).length,1,'one block');
  const at=text=>{const from=p.source.indexOf(text);assert.ok(from>=0,text);return model.child(childAt(block,model,from)).textContent;};
  assert.equal(at('Závěr'),'Závěr');
  assert.equal(at('% TODO'),'Shrňte splnění cíle.','a comment belongs to the text after it');
  assert.equal(at('Shrňte'),'Shrňte splnění cíle.');
  assert.equal(at('cíle.'),'Shrňte splnění cíle.');
  assert.match(at('% Poznámka autora'),/^Druhý odstavec/u);
  assert.match(at('fig:x'),/^Druhý odstavec/u);
  assert.equal(at('druhá'),'prvnídruhá');
  assert.equal(at('Konec.'),'Konec.');
  // Every place of the block has a child, in order.
  let last=0;for(let i=block.edit.from;i<=block.edit.to;i++){const c=childAt(block,model,i);assert.ok(c>=last&&c<model.childCount,`${i}: ${c}`);last=c;}
  // The page was edited and the block is not read again yet: it cannot be told.
  assert.equal(childAt(block,edit(p.source,p,0,replace('Závěr','Shrnutí')).doc,block.edit.from),null);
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
  let p=read('\\begin{itemize}\n\\item prvni\n\n\\begin{quote}\ndruhy odstavec\n\\end{quote}\n\\item dalsi\n\\end{itemize}');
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

test('the title page of a semester paper is not the beginning of the paragraph right under it',()=>paper(()=>{
  for(const [body,...want] of [['\\TitulniStrana\nPrvni text prace\nna dva radky.\n\nDruhy.','\\TitulniStrana','Prvni text prace\nna dva radky.\n\nDruhy.'],['\\TitulniStrana % titulka\n\\textbf{Tucny} text.','\\TitulniStrana','\\textbf{Tucny} text.'],
    ['\\TitulniStrana\n% obsah\n\\tableofcontents\n\\newpage\n\nText.','\\TitulniStrana\n% obsah\n\\tableofcontents\n\\newpage','Text.'],['\\TitulniStrana\n\nText.','\\TitulniStrana','Text.']]){
    // The style of the paper defines the command, that is no reason to leave it in the text.
    const source=wrap(body),p={source,...readPaper(source,['\\newcommand{\\TitulniStrana}{\\begin{titlepage}x\\end{titlepage}}'])};exact(p.source,p);
    const own=p.runs.slice(1,-1);
    assert.deepEqual(own.map(r=>p.source.slice(r.block.anchor.from,r.block.anchor.to)),want);
    assert.equal(own[0].model,null);assert.ok(own[1].model);
  }
  const p=read('\\TitulniStrana\nPrvni text prace.');assert.equal(edit(p.source,p,0,replace('Prvni','Druhy')).source,p.source.replace('Prvni','Druhy'));
}));
