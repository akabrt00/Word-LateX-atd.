// AUDIT-001: what is moved, styled, split or inserted in the text never silently loses a part of the source.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState,NodeSelection,TextSelection} from 'prosemirror-state';
import {paperEdit,readPaper,readRules} from '../src/word-paper.ts';
import {encodeGroup,headingProblem} from '../src/word-structure.ts';
import {setThesis} from '../src/word-headings.ts';
import {setPaper,wordSchema as S} from '../src/word-syntax.ts';
import {listTransaction,setImportedLists,splitItem} from '../src/word-lists.ts';
import {headingSlice,keepEdgeSpaces,ownSlice,richPaste,withoutLabels} from '../src/word-paste.ts';
import {afterSelection,insertAtomTr} from '../src/word-edit-ops.ts';
import {acceptAllEdits} from '../src/word-review.ts';
import {resolveAll} from '../src/trackmarkup.ts';
import {trackTr} from '../src/word-track.ts';

const paper=run=>()=>{setThesis(true);setPaper(true);setImportedLists(true);try{return run();}finally{setThesis(false);setPaper(false);setImportedLists(false);}};
const HEAD='\\documentclass[FM,BP]{tulthesis}\n\\begin{document}\n', TAIL='\n\\end{document}\n';
const find=(doc,text,offset=0)=>{let at=-1;doc.descendants((n,pos)=>{if(at<0&&n.isText&&n.text.includes(text))at=pos+n.text.indexOf(text)+offset;});assert.ok(at>=0,text);return at;};
const open=body=>EditorState.create({doc:readPaper(HEAD+body+TAIL,[]).runs.find(r=>r.model).model});
const select=(s,from,to=from)=>s.apply(s.tr.setSelection(TextSelection.create(s.doc,from,to)));
/** One editor change written into the file through the checked edit; returns the new body. */
function write(body,change){
  const file=HEAD+body+TAIL, {block,model}=readPaper(file,[]).runs.find(r=>r.model);
  const state=EditorState.create({doc:model}), next=state.apply(change(state));
  const edit=paperEdit(file,[],block,encodeGroup(next.doc),readRules(file,[]));
  return (file.slice(0,edit.from)+edit.insert+file.slice(edit.to)).slice(HEAD.length,-TAIL.length);
}
/** Selects a…b (texts), copies or cuts it, and pastes it before `where`. */
function move(body,range,where,cut=true){
  let slice;
  const rest=write(body,s=>{const [a,b]=range(s.doc);const t=select(s,a,b);slice=ownSlice(t.selection.content());return cut?t.tr.deleteSelection():t.tr;});
  return write(rest,s=>select(s,where(s.doc)).tr.replaceSelection(withoutLabels(slice,id=>rest.includes(`\\label{${id}}`))));
}

test('a moved sentence keeps its comment, tracked insertion, \\emph and the space of a word',paper(()=>{
  const body='Text \\added[id=AB]{nový text} dál \\highlight[id=AB, comment={Ověřit}]{číslo 5} a \\emph{důraz}. Konec.\n\nJinam.';
  assert.equal(move(body,d=>[find(d,'Text '),find(d,' Konec')],d=>find(d,'Jinam')),
    '\\space{}Konec.\n\nText \\added[id=AB]{nový text} dál \\highlight[id=AB, comment={Ověřit}]{číslo 5} a \\emph{důraz}.Jinam.');
  assert.equal(move('jedna dva tri ctyri.',d=>[find(d,'dva'),find(d,'tri')],d=>find(d,'ctyri')),'jedna tri dva ctyri.');
}));

test('a moved list keeps its labels, environment and nesting, also from the middle of it',paper(()=>{
  const list='\\begin{description}\n\\item[Pojem] význam\n\\item[Druhý] význam dva\n\\end{description}';
  const out=move('Úvod.\n\n'+list+'\n\nKonec.',d=>[find(d,'význam'),find(d,'význam dva',10)],d=>find(d,'Konec',6));
  assert.match(out,/Konec\.\n\n\\begin\{description\}\n\s*\\item\[Pojem\] význam\n\s*\\item\[Druhý\] význam dva\n\\end\{description\}$/u);
  // Text inside one item is text, not a list.
  const s=open(list);
  const one=ownSlice(select(s,find(s.doc,'význam'),find(s.doc,'význam',6)).selection.content());
  assert.equal(one.content.childCount,1);
  assert.equal(one.content.firstChild.type,S.nodes.paragraph);
  // A selection that starts in a nested list: the text of that item leads the copy.
  const t=open('\\begin{itemize}\n\\item A\n\\begin{enumerate}\n\\item B\n\\end{enumerate}\n\\item C\n\\end{itemize}');
  const part=ownSlice(select(t,find(t.doc,'B'),find(t.doc,'C',1)).selection.content());
  part.content.check?.();part.content.forEach(n=>n.check());
  assert.equal(part.content.textBetween(0,part.content.size,'|'),'B|C');
  // From the text of an item into its nested list: still a valid list with both levels.
  const deep=ownSlice(select(t,find(t.doc,'A'),find(t.doc,'B',1)).selection.content());
  deep.content.forEach(n=>n.check());
  assert.equal(encodeGroup(S.node('doc',null,deep.content)),'\\begin{itemize}\n    \\item A\n    \\begin{enumerate}\n        \\item B\n    \\end{enumerate}\n\\end{itemize}');
  // Text inside a nested item alone is text too.
  const inner=ownSlice(select(t,find(t.doc,'B'),find(t.doc,'B',1)).selection.content());
  assert.equal(inner.content.firstChild.type,S.nodes.paragraph);
}));

test('a copy never defines a label again; cut text takes its label along',paper(()=>{
  const body='Úvod.\n\n\\section{Měření}\\label{kap:mereni}\nText \\cite{a} konec\\label{odst}.\n\n\\subsection{Dál}\n\\label{sec:dal}\nX.';
  const range=d=>[find(d,'Úvod.',5),find(d,'X.')];
  const out=move(body,range,d=>find(d,'X.',2),false);
  for(const id of ['kap:mereni','odst','sec:dal'])assert.equal(out.split(`\\label{${id}}`).length,2,id);
  assert.equal(out.split('\\section{Měření}').length,3);
  assert.equal(out.split('\\cite{a}').length,3);
  const s=open(body), slice=ownSlice(select(s,...range(s.doc)).selection.content());
  const kept=withoutLabels(slice,()=>false);
  assert.ok(kept.content.eq(slice.content));
}));

test('copied text goes into a heading as text; objects and more paragraphs do not',paper(()=>{
  const s=open('Slovo \\highlight[id=A, comment={x}]{jedno}\\newline dvě \\cite{a}.\n\nDruhý.');
  const cut=(a,b)=>ownSlice(select(s,a,b).selection.content());
  const slice=headingSlice(cut(1,find(s.doc,'dvě',3)));
  assert.equal(slice.content.firstChild.textContent,'Slovo jedno dvě');
  assert.equal(slice.content.firstChild.childCount,1);
  assert.equal(headingSlice(cut(1,find(s.doc,'Druhý')-3)),null);
  assert.equal(headingSlice(cut(1,find(s.doc,'Druhý',2))),null);
  // A tracked deletion and a comment do not go into a title; of a replacement only its new text does.
  const rev=open('A \\deleted[id=X]{pryč} b \\comment[id=X]{pozn} c \\replaced[id=X]{nové}{staré} d.');
  const title=headingSlice(ownSlice(select(rev,1,rev.doc.content.size-1).selection.content())).content.firstChild;
  const parts=[];title.forEach(n=>parts.push(n.isText?n.text:n.attrs.source));
  assert.deepEqual(parts,['A  b  c ','nové',' d.']);
  // One selected piece of LaTeX alone.
  const r=open('A \\LaTeX{} b.');let at=-1;r.doc.descendants((n,pos)=>{if(n.type===S.nodes.raw)at=pos;});
  const own=ownSlice(NodeSelection.create(r.doc,at).content());
  assert.equal(own.content.firstChild.firstChild.attrs.source,'\\LaTeX{}');
}));

test('one paragraph from HTML gets back the space at its edge that only the plain text has',()=>{
  const p=t=>S.nodes.paragraph.create(null,S.text(t));
  assert.equal(keepEdgeSpaces(p('dva'),'dva ').textContent,'dva ');
  assert.equal(keepEdgeSpaces(p('dva'),'\tdva').textContent,' dva');
  assert.equal(keepEdgeSpaces(p('Odstavec z Wordu.'),'Odstavec z Wordu.\r\n').textContent,'Odstavec z Wordu.');
});

test('a tracked insertion in clipboard HTML is not underlined, and what is lost is named',()=>{
  const el=(name,attrs,...childNodes)=>({nodeType:1,nodeName:name,nodeValue:null,childNodes,getAttribute:n=>attrs[n]??null});
  const text=v=>({nodeType:3,nodeName:'#text',nodeValue:v,childNodes:[]});
  const rich=richPaste(el('P',{},text('a '),el('INS',{class:'lab-rev lab-rev-added'},text('b')),el('INS',{},text(' c'))));
  assert.equal(encodeGroup(S.node('doc',null,rich.blocks)),'a b\\underline{ c}');
  assert.deepEqual(rich.simplified,['komentáře a sledované změny jako prostý text']);
});

test('a paragraph with anything a heading cannot hold is not made a heading',paper(()=>{
  for(const [body,why] of [['Viz \\cite{a} dál.',/citaci/u],['Viz $x$ dál.',/vzorec/u],['Text\\footnote{Pozn.} dál.',/poznámku/u],['Viz kapitola~\\ref{kap:a}.',/odkaz/u],['První\\newline druhý řádek.',/zalomení/u]])
    assert.match(headingProblem(open(body).doc.firstChild),why,body);
  assert.equal(headingProblem(open('Jen \\textbf{text} a \\LaTeX{} zde.').doc.firstChild),null);
}));

test('Enter beside a line break in an item starts a new item without the break',()=>{
  const item=S.nodes.list_item.create(null,[S.nodes.paragraph.create(null,[S.text('a'),S.nodes.hard_break.create(),S.text('b')])]);
  const doc=S.node('doc',null,[S.nodes.bullet_list.create(null,[item])]);
  for(const pos of [4,5]){
    const s=select(EditorState.create({doc}),pos);
    assert.equal(encodeGroup(listTransaction(s,splitItem(s)).doc),'\\begin{itemize}\n    \\item a\n    \\item b\n\\end{itemize}');
  }
});

test('a footnote stands behind the selected words, a formula takes their place',()=>{
  const doc=S.node('doc',null,[S.node('paragraph',null,[S.text('Pevnost nanovláken je vysoká.')])]);
  const fn=S.nodes.footnote.create({text:'Pozn.'}), at=find(doc,'nanovláken');
  // With and without the space that a double click selects too.
  for(const end of [at+10,at+11]){
    const s=select(EditorState.create({doc}),at,end), next=s.apply(insertAtomTr(s,fn));
    assert.equal(encodeGroup(next.doc),'Pevnost nanovláken\\footnote{Pozn.} je vysoká.');
    assert.equal(next.selection.head,at+11);
    assert.equal(afterSelection(s),at+10);
  }
  const s=select(EditorState.create({doc}),at,at+10);
  assert.equal(encodeGroup(s.apply(insertAtomTr(s,S.nodes.math.create({tex:'x'}))).doc),'Pevnost $x$ je vysoká.');
  const caret=select(EditorState.create({doc}),find(doc,'nanovláken'));
  assert.equal(encodeGroup(caret.apply(insertAtomTr(caret,fn)).doc),'Pevnost \\footnote{Pozn.}nanovláken je vysoká.');
});

test('accepting or rejecting changes never glues text to a command',()=>{
  const all=(text,accept)=>{let out=text;for(const e of acceptAllEdits(text).reverse())out=out.slice(0,e.from)+e.insert+out.slice(e.to);if(accept)assert.equal(resolveAll(text,true),out);return out;};
  for(const [before,after] of [
    ['1, 2, \\ldots\\deleted[id=AK]{,\\space{}}n jsou','1, 2, \\ldots{}n jsou'],
    ['Použil jsem \\LaTeX\\added[id=AK]{ový systém}, který','Použil jsem \\LaTeX{}ový systém, který'],
    ['\\LaTeX\\deleted{a}\\added{b}c','\\LaTeX{}bc'],
    ['x \\added{\\LaTeX}y','x \\LaTeX{}y'],
    ['\\LaTeX\\deleted{,} n','\\LaTeX{} n'],
    ['a \\deleted{x}b','a b'],
    ['řádek\\\\text\\deleted{x}b','řádek\\\\textb'],
    ['\\textbf{\\ldots\\deleted{x}}y','\\textbf{\\ldots}y'],
  ])assert.equal(all(before,true),after);
  assert.equal(resolveAll('\\LaTeX\\added{,}ový',false),'\\LaTeX{}ový');
  assert.equal(resolveAll('\\LaTeX\\comment{k}ový',true),'\\LaTeX{}ový');
});

test('tracking refuses to delete a footnote or a citation the page shows as LaTeX',paper(()=>{
  const erase=body=>{
    const s=open(body);let at=-1;s.doc.descendants((n,pos)=>{if(n.type===S.nodes.raw)at=pos;});assert.ok(at>=0,body);
    const t=select(s,at+1);return trackTr(t,t.tr.delete(at,at+1),'AK');
  };
  for(const raw of ['\\footnote{Viz \\textbf{x}.}','\\uv{\\cite{a}}','\\label{x}','\\eqref{x}'])assert.throws(()=>erase(`Text${raw} dál.`),/Citaci, odkaz, poznámku/u,raw);
  for(const raw of ['\\SI{5}{\\volt}','\\ldots'])assert.ok(encodeGroup(erase(`Text ${raw}, dál.`).doc).includes(`\\deleted[id=AK]{${raw}}`),raw);
}));

test('a note with more than plain text and an address break a heading, so it is not made of them',paper(()=>{
  // Every one of them was compiled in \chapter and \section of the templates: the contents or the whole paper breaks.
  for(const body of ['Měřeno\\footnote{v~akreditované laboratoři} v zimě.','Text\\footnotemark{} dál.','Viz \\url{https://www.tul.cz/a_b}.'])
    assert.match(headingProblem(open(body).doc.firstChild)??'',/poznámku/u,body);
  for(const body of ['Text \\textcolor{red}{x} dál.','Voda \\textsubscript{2} zde.'])assert.equal(headingProblem(open(body).doc.firstChild),null,body);
}));
