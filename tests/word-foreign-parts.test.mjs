// WORD-UNLOCK-003: figures of more pictures (subfigure, minipage), tables in \resizebox and adjustbox, longtable, subequations.
import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeForeign,foreignColumnAdd,foreignRowAdd,foreignRowDelete,foreignWithLabel,replacePlace,scanForeign} from '../src/word-foreign.ts';
import {readPaper} from '../src/word-paper.ts';
import {setThesis} from '../src/word-headings.ts';
import {setPaper} from '../src/word-syntax.ts';
import {setImportedLists} from '../src/word-lists.ts';

const B=String.fromCharCode(92), L=s=>s.replaceAll('@',B); // '@' stands for a backslash
const paper=run=>{setThesis(true);setPaper(true);setImportedLists(true);try{return run();}finally{setThesis(false);setPaper(false);setImportedLists(false);}};
const wrap=body=>L('@documentclass{report}\n@usepackage{graphicx,subcaption,longtable,booktabs,amsmath}\n@begin{document}\n')+body+L('\n@end{document}\n');

const SUB=L(`@begin{figure}[htbp]
  @centering
  @begin{subfigure}[b]{0.45@textwidth}
    @centering
    @includegraphics[width=@textwidth]{obrazky/a.png}
    @caption{Před úpravou}
    @label{fig:a}
  @end{subfigure}
  @hfill
  @begin{subfigure}[b]{0.45@textwidth}
    @includegraphics[width=@textwidth]{obrazky/b}
    @caption{Po úpravě @cite{x}}@label{fig:b}
  @end{subfigure}
  @caption{Srovnání vzorků}
  @label{fig:srovnani}
@end{figure}`);
const MINI=L(`@begin{figure}[h]
@centering
@begin{minipage}{0.48@textwidth}
@centering
@includegraphics[width=@linewidth]{graf1.pdf}
@caption{Napětí}@label{fig:u}
@end{minipage}%
@hfill
@begin{minipage}[t]{0.48@textwidth}
@includegraphics[width=@linewidth]{graf2.pdf}
@caption{Proud}
@end{minipage}
@end{figure}`);

test('a figure of two subfigures: each picture and caption is its own place, the caption of all too',()=>{
  const f=decodeForeign(SUB);
  assert.equal(f.type,'figure');
  assert.equal(f.file,null);
  assert.equal(f.label,'fig:srovnani');
  assert.deepEqual(f.parts.map(p=>[p.env,p.path,p.pathOk,p.label,SUB.slice(p.caption.from,p.caption.to)]),
    [['subfigure','obrazky/a.png',true,'fig:a','Před úpravou'],['subfigure','obrazky/b',true,'fig:b',L('Po úpravě @cite{x}')]]);
  assert.equal(SUB.slice(f.caption.from,f.caption.to),'Srovnání vzorků');
  // Each place changes alone.
  assert.equal(replacePlace(SUB,f.parts[0].caption,'Před úpravou vzorku'),SUB.replace('{Před úpravou}','{Před úpravou vzorku}'));
  assert.equal(replacePlace(SUB,f.parts[1].file,'obrazky/c.png'),SUB.replace('{obrazky/b}','{obrazky/c.png}'));
  assert.equal(replacePlace(SUB,f.caption,'Srovnání'),SUB.replace('{Srovnání vzorků}','{Srovnání}'));
  // A caption that would end the part, add a label or a second caption is refused.
  for(const bad of [L('x}@end{subfigure}@begin{subfigure}{1cm}'),L('x@label{fig:z}'),L('x}@caption{y'),'',L('a @end{figure}')])
    assert.equal(replacePlace(SUB,f.parts[0].caption,bad),null,bad);
  assert.equal(replacePlace(SUB,f.parts[0].file,'../tajne.png'),null);
});

test('two minipages with captions of their own (two numbered figures in one float)',()=>{
  const f=decodeForeign(MINI);
  assert.deepEqual(f.parts.map(p=>[p.env,p.path,p.label,MINI.slice(p.caption.from,p.caption.to)]),[['minipage','graf1.pdf','fig:u','Napětí'],['minipage','graf2.pdf',null,'Proud']]);
  assert.equal(f.caption,null);
  assert.equal(replacePlace(MINI,f.parts[1].caption,'Proud I'),MINI.replace('{Proud}','{Proud I}'));
});

test('figures of parts that stay locked: unknown layouts are not guessed',()=>{
  const locked=[
    // a picture beside the parts
    L('@begin{figure}@includegraphics{a}@begin{subfigure}{1cm}@includegraphics{b}@end{subfigure}@end{figure}'),
    // two pictures in one part, a part without a picture, a part in a part
    L('@begin{figure}@begin{subfigure}{1cm}@includegraphics{a}@includegraphics{b}@end{subfigure}@end{figure}'),
    L('@begin{figure}@begin{subfigure}{1cm}@caption{x}@end{subfigure}@end{figure}'),
    L('@begin{figure}@begin{minipage}{1cm}@begin{subfigure}{1cm}@includegraphics{a}@end{subfigure}@end{minipage}@end{figure}'),
    // a table in a minipage, the old subfigure package and subfloat
    L('@begin{figure}@begin{minipage}{1cm}@begin{tabular}{l}a@end{tabular}@end{minipage}@end{figure}'),
    L('@begin{figure}@subfigure[A]{@includegraphics{a}}@end{figure}'),
    L('@begin{figure}@subfloat[A]{@includegraphics{a}}@end{figure}'),
    // two captions in one part, two labels of the figure
    L('@begin{figure}@begin{subfigure}{1cm}@includegraphics{a}@caption{x}@caption{y}@end{subfigure}@end{figure}'),
    L('@begin{figure}@begin{subfigure}{1cm}@includegraphics{a}@end{subfigure}@label{a}@label{b}@end{figure}'),
  ];
  for(const s of locked)assert.equal(decodeForeign(s),null,s);
});

test('a table scaled by \\resizebox, \\scalebox or adjustbox: cells, rows and columns as in any table',()=>{
  const T=L(`@begin{table}[h]
  @centering
  @caption{Velká tabulka}
  @label{tab:velka}
  @resizebox{@textwidth}{!}{%
  @begin{tabular}{lcr}
    @toprule
    A & B & C @@
    @midrule
    1 & 2 & 3 @@
    @bottomrule
  @end{tabular}}
@end{table}`);
  const t=decodeForeign(T);
  assert.equal(t.type,'table');
  assert.equal(t.label,'tab:velka');
  assert.deepEqual(t.rows.map(r=>r.map(c=>c.text)),[['A','B','C'],['1','2','3']]);
  assert.equal(replacePlace(T,t.rows[1][1],'20'),T.replace('1 & 2 & 3','1 & 20 & 3'));
  assert.ok(foreignRowAdd(T,1,true).source.includes(L('    1 & 2 & 3 @@\n    &  & @@\n')));
  assert.ok(foreignColumnAdd(T,3).source.includes('{lcrr}'));
  const S=L('@begin{table}@centering@scalebox{0.8}{@begin{tabular}{ll}a & b @@@end{tabular}}@caption{S}@end{table}');
  assert.deepEqual(decodeForeign(S).rows.map(r=>r.map(c=>c.text)),[['a','b']]);
  const A=L('@begin{table}@caption{A}@begin{adjustbox}{max width=@textwidth}\n@begin{tabular}{ll}a & b @@@end{tabular}\n@end{adjustbox}@end{table}');
  assert.deepEqual(decodeForeign(A).rows.map(r=>r.map(c=>c.text)),[['a','b']]);
  const C=L('@begin{table}@caption{C}@adjustbox{width=@textwidth}{@begin{tabular}{ll}a & b @@@end{tabular}}@end{table}');
  assert.equal(decodeForeign(C).rows.length,1);
  // Something else in the box than the grid: locked.
  assert.equal(decodeForeign(L('@begin{table}@resizebox{@textwidth}{!}{x @begin{tabular}{l}a@end{tabular}}@end{table}')),null);
  assert.equal(decodeForeign(L('@begin{table}@resizebox{@textwidth}{!}{@begin{tabular}{l}a@end{tabular}@begin{tabular}{l}b@end{tabular}}@end{table}')),null);
});

const LONG=L(`@begin{longtable}{|l|r|}
@caption{Dlouhá tabulka}@label{tab:dlouha} @@
@hline
Veličina & Hodnota @@ @hline
@endfirsthead
@hline
Veličina & Hodnota @@ @hline
@endhead
@hline
@endfoot
Napětí & 230 V @@
Proud & 2 A @@
@end{longtable}`);

test('longtable: the caption row is the caption, the rows of the head are rows, the marks are not cells',()=>{
  const t=decodeForeign(LONG);
  assert.equal(t.env,'longtable');
  assert.equal(t.label,'tab:dlouha');
  assert.equal(LONG.slice(t.caption.from,t.caption.to),'Dlouhá tabulka');
  assert.deepEqual(t.rows.map(r=>r.map(c=>c.text)),[['Veličina','Hodnota'],['Veličina','Hodnota'],['Napětí','230 V'],['Proud','2 A']]);
  assert.equal(replacePlace(LONG,t.rows[2][1],'231 V'),LONG.replace('230 V','231 V'));
  assert.equal(replacePlace(LONG,t.caption,'Dlouhá tabulka hodnot'),LONG.replace('{Dlouhá tabulka}','{Dlouhá tabulka hodnot}'));
  // The head repeats on every page: rows and columns there are changed in LaTeX only.
  assert.equal(foreignRowAdd(LONG,2,true),null);
  assert.equal(foreignColumnAdd(LONG,1),null);
  // A longtable without head marks: rows change like in any table, after the caption row.
  const plain=L('@begin{longtable}{ll}\n@caption{P} @@\na & b @@\nc & d @@\n@end{longtable}');
  assert.equal(foreignRowAdd(plain,0,false).source,plain.replace(L('a & b @@'),L('& @@\na & b @@')));
  assert.equal(foreignRowDelete(plain,1).source,plain.replace(L('c & d @@\n'),''));
  // A caption row with something else in it, two caption rows, \caption*: locked.
  for(const s of [L('@begin{longtable}{l}\n@caption{A} x @@\na @@\n@end{longtable}'),L('@begin{longtable}{l}\n@caption{A}@@\n@caption{B}@@\na @@\n@end{longtable}'),L('@begin{longtable}{l}\n@caption*{A}@@\na @@\n@end{longtable}')])
    assert.equal(decodeForeign(s),null,s);
  // A longtable is a target of a reference like a table.
  assert.deepEqual(scanForeign(wrap(LONG)).map(f=>[f.object.type,f.object.label]),[['table','tab:dlouha']]);
});

test('subequations: the formula inside is edited, its own label and the group stay',()=>{
  const S=L(`@begin{subequations}@label{eq:obe}
@begin{align}
  P &= U I @label{eq:p} @@
  W &= P t @label{eq:w}
@end{align}
@end{subequations}`);
  const e=decodeForeign(S);
  assert.equal(e.type,'equation');
  assert.equal(e.env,'align');
  assert.equal(replacePlace(S,e.math,L('P &= U I @label{eq:p} @@\n  W &= P @cdot t @label{eq:w}')),S.replace('W &= P t','W &= P @cdot t'.replace('@',B)));
  // Labels of rows do not disappear; a formula that ends the group is refused.
  assert.equal(replacePlace(S,e.math,'P &= U I'),null);
  assert.equal(replacePlace(S,e.math,L('a @end{align}@end{subequations} b')),null);
  // A second formula or text in the group: locked. No label is added into it (the offer is for equation only).
  assert.equal(decodeForeign(L('@begin{subequations}@begin{align}a@end{align}@begin{align}b@end{align}@end{subequations}')),null);
  assert.equal(decodeForeign(L('@begin{subequations}text@begin{align}a@end{align}@end{subequations}')),null);
  assert.throws(()=>foreignWithLabel(L('@begin{subequations}@begin{equation}a@end{equation}@end{subequations}'),'eq:x','rov'));
});

test('in the paper the new objects are objects, not locked blocks',()=>paper(()=>{
  const p=readPaper(wrap([SUB,MINI,LONG].join('\n\n')),[]);
  const kinds=p.runs.filter(r=>r.block.kind==='object').map(r=>decodeForeign(r.block.text)?.type);
  assert.deepEqual(kinds,['figure','figure','table']);
}));

test('review WORD-UNLOCK-003: a second grid, \\kill, a label before the caption, inherited names, a wrapped caption row',()=>{
  // 1. Two tables in one float, scaled or in braces: never shown as one.
  for(const bad of [
    '@begin{table}@caption{A}@resizebox{@textwidth}{!}{@begin{tabular}{l}a@end{tabular}}@resizebox{@textwidth}{!}{@begin{tabular}{l}b@end{tabular}}@end{table}',
    '@begin{table}@caption{A}@begin{tabular}{l}a@end{tabular}{@small@begin{tabular}{l}b@end{tabular}}@end{table}',
    '@begin{table}@caption{A}{@small@begin{tabular}{l}b@end{tabular}}@resizebox{@textwidth}{!}{@begin{tabular}{l}a@end{tabular}}@end{table}',
  ])assert.equal(decodeForeign(L(bad)),null,bad);
  assert.equal(decodeForeign(L('@begin{table}@caption{A}@begin{center}@resizebox{@textwidth}{!}{@begin{tabular}{l}a@end{tabular}}@end{center}@end{table}')).type,'table');
  // 2. A longtable with \kill stays locked.
  assert.equal(decodeForeign(L('@begin{longtable}{ll}\nLong text @kill\na & b @@\nc & d @@\n@end{longtable}')),null);
  // 4. Beside parts, a label of the figure only after its caption.
  const part=L('@begin{subfigure}{.4@textwidth}@includegraphics{a}@caption{A}@end{subfigure}');
  assert.equal(decodeForeign(L('@begin{figure}')+part+L('@label{fig:x}@caption{M}@end{figure}')),null);
  assert.equal(decodeForeign(L('@begin{figure}')+part+L('@label{fig:x}@end{figure}')),null);
  assert.equal(decodeForeign(L('@begin{figure}')+part+L('@caption{M}@label{fig:x}@end{figure}')).label,'fig:x');
  // 6. Names of JavaScript objects are not environments of maths.
  for(const name of ['toString','constructor','hasOwnProperty'])assert.equal(decodeForeign(L(`@begin{${name}}x+1@end{${name}}`)),null,name);
  assert.equal(decodeForeign(L('@begin{subequations}@begin{toString}x@end{toString}@end{subequations}')),null);
  // 7. A caption inside \multicolumn is not the caption row.
  assert.equal(decodeForeign(L('@begin{longtable}{ll}\n@multicolumn{2}{c}{@caption{X}}@@\na & b @@\n@end{longtable}'))?.caption??null,null);
});

test('review WORD-UNLOCK-003: subequations is one target at its start, by its label only',()=>{
  const src=wrap(L('@begin{subequations}@label{eq:g}\n@begin{equation}a=b@label{eq:a}@end{equation}\n@end{subequations}\n\n@begin{subequations}\n@begin{equation}c=d@end{equation}\n@end{subequations}'));
  const found=scanForeign(src).filter(f=>f.object.type==='equation');
  assert.deepEqual(found.map(f=>src.slice(f.from,f.from+19)),[L('@begin{subequations}'),L('@begin{subequations}')].map(s=>s.slice(0,19)));
  assert.deepEqual(found.map(f=>f.object.label),['eq:a',null]);
});
