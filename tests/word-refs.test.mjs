import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeObject,decodeObject,newTable} from '../src/word-objects.ts';
import {decodeInline,encodeInline,wordSchema} from '../src/word-syntax.ts';
import {refAt,refSource,refText,splitLabel} from '../src/word-labels.ts';
import {freeLabel,labelPlace,scanTargets,newLabel,withLabel} from '../src/word-targets.ts';
import {structuralRuns,encodeGroup} from '../src/word-structure.ts';

// WORD-REF-001: exact LaTeX of labels and references; '@' stands for a backslash.
const L=s=>s.replaceAll('@',String.fromCharCode(92));
const TABLE=encodeObject({...newTable(2,2,true),caption:'Výsledky měření'});
const FIG=encodeObject({type:'figure',file:'a.png',width:'0.5',caption:'Mřížka',placement:'htbp'});
const EQ=L('@begin{equation} E = mc^2 @end{equation}');

test('labels on objects round trip and stay in their place',()=>{
  for(const [line,id,tail] of [[TABLE,'tab:vysledky','@end{table}'],[FIG,'obr:a-2','@end{figure}'],[EQ,'rov:1','@end{equation}']]){
    const with_=line.replace(L(tail),L('@label{'+id+'}'+tail));
    const object=decodeObject(with_);
    assert.equal(object?.label,id);
    assert.equal(encodeObject(object),with_);
    assert.deepEqual({...object,label:undefined},{...decodeObject(line),label:undefined});
    assert.ok(!('label' in decodeObject(line)));
    for(const bad of ['xyz:1','tab:A','tab:','tab:a b'].filter(b=>b!==id))
      assert.equal(decodeObject(line.replace(L(tail),L('@label{'+bad+'}'+tail))),null,bad);
  }
  assert.equal(decodeObject(L('@[x@label{rov:1}@]')),null);
  assert.equal(decodeObject(L('@begin{equation}@label{rov:1}@end{equation}')),null);
  // An equation that is no longer numbered has no label.
  assert.equal(encodeObject({type:'equation',tex:'x',numbered:false,label:'rov:1'}),L('@[x@]'));
  assert.throws(()=>encodeObject({...decodeObject(TABLE),label:'obr:x'}));
  assert.deepEqual(splitLabel(L('@section{A}@label{kap:a}'),'kap',''),{base:L('@section{A}'),id:'kap:a'});
});

test('references inside a paragraph',()=>{
  const ok=['Viz tabulka~@ref{tab:a}.','Tabulka~@ref{tab:a} a obrázek~@ref{obr:b-2}','rovnice~(@ref{rov:1}) a (@ref{rov:1})',
    'v tabulce @ref{tab:a} (@ref{tab:a}) ((@ref{rov:1}))','kapitola~@ref{kap:uvod}','@ref{kap:uvod}','a @textbf{b} @ref{tab:a}@newline c'].map(L);
  for(const s of ok){const doc=decodeInline(s,true);assert.ok(doc,s);assert.equal(encodeInline(doc,true),s);}
  const bad=['@ref{x}','@ref{tab:}','@ref{tab:A}','@ref{tab:a','@ref{rov:1}','(@ref{rov:1}','tabulka~@ref{obr:a}','tabulka~(@ref{tab:a})',
    'tabulka~5','rovnice~@ref{rov:1}','@textbf{@ref{tab:a}}','@eqref{rov:1}','@label{tab:a}','@ref{tab:@input{x}}'].map(L);
  for(const s of bad)assert.equal(decodeInline(s,true),null,s);
  assert.equal(decodeInline(L('Viz @ref{tab:a}'),false,false),null,'not in headings');
  const kinds=[];decodeInline(L('((@ref{rov:1})) x'),true).firstChild.forEach(n=>kinds.push(n.isText?n.text:n.type.name));
  assert.deepEqual(kinds,['(','ref',') x']);
  // A typed ~ stays text.
  assert.equal(encodeInline(wordSchema.node('doc',null,[wordSchema.node('paragraph',null,[wordSchema.text('tabulka~5')])])),L('tabulka@textasciitilde{}5'));
  for(const id of ['tab:a','obr:a','rov:1','kap:a'])for(const form of ['lower','upper','number'])
    assert.deepEqual(refAt(refSource(id,form),0),{id,form,length:refSource(id,form).length});
  assert.throws(()=>refSource(L('tab:@input'),'number'));
  assert.equal(refText('rov:1','lower','3'),'rovnice (3)');
  assert.equal(refText('tab:a','number',null),'chybí cíl');
});

const DOC=['﻿% komentář '+TABLE,L('@section{Úvod}@label{kap:uvod}'),'',L('Text @ref{kap:uvod}.'),'',L('@subsection{Postup @& cíl}'),'',TABLE,'',
  '  '+FIG,L('@[x@]'),EQ,L('@section{Závěr}'),TABLE].join('\n');
test('targets are read in text order, without numbers of their own',()=>{
  const t=scanTargets(DOC);
  assert.deepEqual(t.map(x=>[x.kind,x.number,x.id,x.title]),[['heading','?','kap:uvod','Úvod'],['heading','?',null,'Postup & cíl'],
    ['table','?',null,'Výsledky měření'],['figure','?',null,'Mřížka'],['equation','?',null,'E = mc^2'],['heading','?',null,'Závěr'],['table','?',null,'Výsledky měření']]);
  for(const x of t)assert.equal(DOC.slice(x.from,x.from+x.line.length),x.line);
  assert.deepEqual(t.map(x=>newLabel(x,DOC)),['kap:uvod-2','kap:postup-cil','tab:vysledky-mereni','obr:mrizka','rov:1','kap:zaver','tab:vysledky-mereni']);
  assert.equal(newLabel(t[2],DOC+L('@label{tab:vysledky-mereni}@label{tab:vysledky-mereni-2}')),'tab:vysledky-mereni-3');
  assert.equal(newLabel({...t[2],title:'Popisek tabulky'},L('@label{tab:1}')),'tab:2');
  assert.equal(newLabel({...t[2],title:'实验'},''),'tab:1');
  // Adding the label changes nothing else and the target is found again.
  for(const x of t.filter(x=>!x.id)){
    const id=newLabel(x,DOC), next=DOC.slice(0,x.from)+withLabel(x,id)+DOC.slice(x.from+x.line.length);
    assert.equal(next.replace(L('@label{'+id+'}'),''),DOC);
    assert.equal(scanTargets(next).find(y=>y.id===id)?.title,x.title);
  }
  // A long name is cut and stays valid.
  const long={...t[0],id:null,title:'Velmi dlouhý název kapitoly o měření a přesnosti'};
  assert.ok(newLabel(long,'').length<=44);
  assert.doesNotThrow(()=>withLabel({...long,line:L('@section{x}')},newLabel(long,'')));
});

test('a labelled heading stays in its paragraph group and keeps the label',()=>{
  const source=L('@section{Úvod}@label{kap:uvod}\n\nText.\n\n@section{Dál}');
  const span=(s,from=source.indexOf(s))=>({from,to:from+s.length,expected:s});
  const head=L('@section{Úvod}@label{kap:uvod}'), last=L('@section{Dál}');
  const blocks=[{kind:'heading',anchor:span(head),text:'Úvod',image:null,edit:span('Úvod',9),level:1},
    {kind:'text',anchor:span('Text.'),text:'Text.',image:null,edit:span('Text.'),level:0},
    {kind:'heading',anchor:span(last),text:'Dál',image:null,edit:span('Dál',source.indexOf('Dál')),level:1}];
  const runs=structuralRuns(source,blocks);
  assert.equal(runs.length,1);
  assert.equal(encodeGroup(runs[0].model),source);
  assert.equal(runs[0].model.firstChild.attrs.label,'kap:uvod');
  assert.equal(runs[0].model.lastChild.attrs.label,null);
});

test('a second heading of the same text in another file gets another label (AUDIT-001)',()=>{
  const a='\\section{Úvod}\n', b='\\section{Úvod}\\label{kap:uvod}\n';
  const target=scanTargets(a)[0];
  // The labels of the other files read at the last compile do not have the new one yet.
  assert.equal(freeLabel(target,[a,b],[]),'kap:uvod-2');
  assert.equal(freeLabel(target,[a],['kap:uvod']),'kap:uvod-2');
  assert.equal(freeLabel(target,[a],undefined),'kap:uvod');
  const eq='\\begin{equation}a = b\\end{equation}';
  assert.equal(freeLabel(scanTargets(eq)[0],[eq,'\\begin{equation}c\\label{rov:1}\\end{equation}'],[]),'rov:2');
});

test('a label under its heading leads to the heading, any other one to its own place',()=>{
  const s=L('@chapter{Úvod}\n@label{kap:uvod}\n\nText.\n\n% @label{kap:stara}\n@section[Kr.]{Výsledky @textbf{měření}} % pozn.\n  @label{kap:vysledky}\n\nVěta @label{misto} dál.\n@begin{align} a@label{r:1} @end{align}\n');
  assert.equal(labelPlace(s,'kap:uvod'),0);
  assert.equal(labelPlace(s,'kap:vysledky'),s.indexOf(L('@section')));
  assert.equal(labelPlace(s,'misto'),s.indexOf(L('@label{misto}')));
  assert.equal(labelPlace(s,'r:1'),s.indexOf(L('@label{r:1}')));
  assert.equal(labelPlace(s,'kap:stara'),null);
  assert.equal(labelPlace(s,'neni'),null);
});
