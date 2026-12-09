import test from 'node:test';
import assert from 'node:assert/strict';
import {headingCommands,isThesis,setThesis} from '../src/word-headings.ts';
import {asGroupNode,encodeGroup} from '../src/word-structure.ts';
import {wordSchema} from '../src/word-syntax.ts';
import {scanTargets} from '../src/word-targets.ts';
import {rawPresentation} from '../src/word-raw.ts';

const L=s=>s.replaceAll('@',String.fromCharCode(92)); // '@' stands for a backslash
const inThesis=run=>{setThesis(true);try{run();}finally{setThesis(false);}};
const heading=(level,source,title)=>({kind:'heading',level,text:title,image:null,
  anchor:{from:0,to:source.length,expected:source},edit:{from:0,to:title.length,expected:title}});

test('a thesis starts with chapters, everything else with sections',()=>{
  assert.equal(isThesis(),false);
  assert.equal(headingCommands()[0],'section');
  inThesis(()=>assert.deepEqual([...headingCommands()],['chapter','section','subsection','subsubsection']));
});

test('chapter headings round trip byte for byte',()=>inThesis(()=>{
  for(const [level,source,title] of [
    [1,'@chapter{Úvod}@label{kap:uvod}','Úvod'],[2,'@section{A @& B}','A @& B'],
    [3,'@subsection{X}','X'],[4,'@subsubsection{Y}','Y']]){
    const node=asGroupNode(heading(level,L(source),L(title)));
    assert.ok(node,source);
    assert.equal(encodeGroup(wordSchema.node('doc',null,[node])),L(source));
  }
  // A level that does not fit its command stays protected.
  assert.equal(asGroupNode(heading(1,L('@section{A}'),'A')),null);
}));

test('outside a thesis a chapter is not a heading',()=>{
  assert.equal(asGroupNode(heading(1,L('@chapter{A}'),'A')),null);
  assert.deepEqual(scanTargets(L('@chapter{A}')),[]);
});

test('chapters can be the target of a reference',()=>inThesis(()=>{
  const found=scanTargets(L('@chapter{A}@label{kap:a}\n\n@section{B}\n\n@chapter{C}\n\n@section{D}\n\n@subsubsection{E}'));
  assert.deepEqual(found.map(t=>[t.list,t.title,t.id]),[['chapter','A','kap:a'],['section','B',null],['chapter','C',null],['section','D',null]]);
}));

test('a paragraph with a citation stays readable in Word mode',()=>{
  assert.deepEqual(rawPresentation(L('Podle zdroje~@autocite{satrapa-manual} platí.')),
    {kind:'chip',label:'Podle zdroje [satrapa-manual] platí.'});
  assert.equal(rawPresentation(L('@cite{a}')).label,'citace');
  assert.equal(rawPresentation(L('Podle @cite{a} @foo{x}')).label,'citace');
});
