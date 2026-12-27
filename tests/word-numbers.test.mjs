import test from 'node:test';
import assert from 'node:assert/strict';
import {applyNumbers,captionKey,otherLabels,referenceNumbers} from '../src/word-numbers.ts';
import {scanTargets} from '../src/word-targets.ts';
import {setThesis} from '../src/word-headings.ts';

const L=s=>s.replaceAll('@',String.fromCharCode(92)); // '@' stands for a backslash
const table=(caption,label='')=>L('@begin{table}[htbp]@centering@begin{tabular}{|l|}@hline A @@ @hline@end{tabular}@caption{'+caption+'}'+(label&&'@label{'+label+'}')+'@end{table}');
const aux=(labels=[],captions=[],elsewhere=[])=>({known:true,labels,captions:captions.map(([a,b,c])=>[a,L(b),c]),elsewhere});
const numbers=(source,a)=>applyNumbers(scanTargets(source),a).map(t=>t.number);

test('nothing is counted: without a compile every number is a question mark',()=>{
  const source=[table('A','tab:a'),table('B'),L('@section{X}')].join('\n\n');
  assert.deepEqual(numbers(source,null),['?','?','?']);
  assert.deepEqual(numbers(source,{...aux(),known:false}),['?','?','?']);
});

test('numbers come from the label, otherwise from a caption that is there once',()=>{
  const source=[table('A','tab:a'),table('50 @% b'),table('Stejný'),table('Stejný'),table('Nový')].join('\n\n');
  const a=aux([['tab:a','2.1']],[['table','@ignorespaces @xpg@aux {}{czech}@ignorespaces A','9.9'],
    ['table','@ignorespaces @xpg@aux {}{czech}@ignorespaces 50 @% b','2.2'],['table','@ignorespaces Stejný','2.3'],['table','@ignorespaces Stejný','2.4']]);
  // '@' inside xpg@aux is a real backslash here, so spell the polyglossia helper exactly.
  a.captions=a.captions.map(([k,t,n])=>[k,t.replace(L('xpg@aux'),'xpg@aux'),n]);
  assert.deepEqual(numbers(source,a),['2.1','2.2','?','?','?']);
});

test('a caption typed twice is not guessed even when the compile knew only one',()=>{
  const a=aux([],[['table','A','1.1']]);
  assert.deepEqual(numbers(table('A'),a),['1.1']);
  assert.deepEqual(numbers([table('A'),table('A')].join('\n\n'),a),['?','?']);
});

test('a label the last compile did not know falls back to the caption; a changed label list is not trusted',()=>{
  assert.deepEqual(numbers(table('A','tab:novy'),aux([],[['table','A','1.1']])),['1.1']);
  assert.deepEqual(numbers(table('A','tab:a'),aux([['tab:a','1'],['tab:a','2']])),['?']);
});

test('headings and equations',()=>{
  setThesis(true);
  try{
    const source=L('@chapter{Úvod}\n\n@section{Cíl @textbf{práce}}\n\n@begin{equation}x@end{equation}\n\n@begin{equation}y@label{rov:1}@end{equation}');
    const a=aux([['rov:1','1.2']],[['chapter','Úvod','1'],['section','Cíl @textbf {práce}','1.1']]);
    assert.deepEqual(numbers(source,a),['1','1.1','?','1.2']);
  }finally{setThesis(false);}
});

test('spacing and helpers do not matter, the text does',()=>{
  assert.equal(captionKey(L('@ignorespaces  A @textbackslash {} B')),captionKey(L('A @textbackslash{} B')));
  assert.equal(captionKey(L('@protect @textbf {x}')),captionKey(L('@textbf{x}')));
  // WORD-WYSIWYG-001: biblatex writes a mark of its own before a citation in a caption.
  assert.equal(captionKey(String.raw`Data z~\blx@tocontentsinit {0}\autocite {novak2020}`),captionKey(L('Data z~@autocite{novak2020}')));
  assert.notEqual(captionKey(L('@protected')),'ed');
  assert.notEqual(captionKey('A'),captionKey('a'));
});

test('a reference is missing only when its target is nowhere',()=>{
  const source=table('A','tab:a')+L('\n\n@foo@label{tab:chranena}\n% @label{tab:poznamka}');
  const a=aux([['tab:a','1.1'],['tab:b','3.1'],['tab:smazana','1.2'],['tab:chranena','1.3']],[],['tab:b','kap:c']);
  const map=referenceNumbers(applyNumbers(scanTargets(source),a),source,a);
  assert.equal(map.get('tab:a'),'1.1');
  assert.equal(map.get('tab:b'),'3.1');      // in another file
  assert.equal(map.get('kap:c'),'?');        // in another file, not compiled yet
  assert.equal(map.get('tab:chranena'),'1.3');
  assert.equal(map.has('tab:smazana'),false); // main.aux still knows it, but it was deleted
  assert.equal(map.has('tab:poznamka'),false);
  assert.deepEqual(otherLabels(L('@label{fig:x}@label{tab:a}')),['tab:a']);
});
// ---- after the critic's round
test('a label written before its caption has the number of the section, the caption its own',()=>{
  const float=(id,caption)=>L('@begin{figure}@centering@label{'+id+'}@includegraphics{a}@caption{'+caption+'}@end{figure}'), source=[float('p1','A'),float('p2','B'),float('p3','C'),float('p4','C')].join('\n\n');
  // Read from the .aux of a semester paper: the name of the place stays the one of the figure above.
  const a={...aux([['p1','5'],['p2','5'],['p3','5'],['p4','5']],[['figure','A','1'],['figure','B','2'],['figure','C','3'],['figure','C','4']]),places:[['p1','3','section.5'],['p2','3','figure.1'],['p3','3','figure.2'],['p4','3','figure.3']]};
  const targets=applyNumbers(scanTargets(source),a);
  assert.deepEqual(targets.map(t=>t.number),['1','2','?','?'],'two of the same caption are not guessed');
  assert.deepEqual([...referenceNumbers(targets,source,a).values()],['5','5','5','5'],'a reference shows what the PDF prints');
  assert.deepEqual(applyNumbers(scanTargets(source),{...a,floats:new Set()}).map(t=>t.number),['1','2','?','?'],'the look of the PDF knows whose the labels are');
  assert.deepEqual(applyNumbers(scanTargets(source),{...a,places:[['p1','3','figure.caption.7'],['p2','3','figure.5']]}).map(t=>t.number),['5','2','5','5'],'the caption package calls the place by the caption, and then the label is trusted');
});
