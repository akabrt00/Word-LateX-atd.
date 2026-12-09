// WORD-UNLOCK-002: formulas in cells, rows and columns of tables the author wrote, rows of align and gather.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decodeForeign,foreignCellMathOk,foreignColumnAdd,foreignColumnDelete,foreignRowAdd,foreignRowDelete,mathRows,replacePlace} from '../src/word-foreign.ts';
import {objectEdit,readPaper,readRules} from '../src/word-paper.ts';
import {setThesis} from '../src/word-headings.ts';
import {setPaper} from '../src/word-syntax.ts';
import {setImportedLists} from '../src/word-lists.ts';

const B=String.fromCharCode(92), L=s=>s.replaceAll('@',B); // '@' stands for a backslash
const CHAPTER=readFileSync(new URL('./fixtures/overleaf-kapitola.tex',import.meta.url),'utf8');
const paper=run=>{setThesis(true);setPaper(true);setImportedLists(true);try{return run();}finally{setThesis(false);setPaper(false);setImportedLists(false);}};
const SOURCE='\\documentclass{report}\n\\usepackage{booktabs,tabularx,amsmath}\n\\begin{document}\n'+CHAPTER+'\n\\end{document}\n';
const blockOf=(start,end)=>{const a=CHAPTER.indexOf(start);return CHAPTER.slice(a,CHAPTER.indexOf(end,a)+end.length);};
const BOOKTABS=blockOf(L('@begin{table}[htbp]'),L('@end{table}'));
const TABULARX=blockOf(L('@begin{table}[h]'),L('@end{table}'));
const BARE=blockOf(L('@begin{tabular}{ll}'),L('@end{tabular}'));
const texts=src=>decodeForeign(src).rows.map(r=>r.map(c=>c.math!==undefined?'$'+c.math+'$':c.text));

test('a cell with one formula is drawn and edited as a formula; mixed cells stay locked',()=>{
  const t=decodeForeign(BOOKTABS), cell=t.rows[2][2];
  assert.equal(cell.math,L('20 @pm 1'));
  assert.equal(BOOKTABS.slice(cell.from,cell.to),L('$20 @pm 1$'));
  const next=replacePlace(BOOKTABS,cell,L('$20 @pm 2$'));
  assert.equal(next,BOOKTABS.replace(L('$20 @pm 1$'),()=>L('$20 @pm 2$')));
  // Only a formula may be written there: text, a second formula or a command that ends the block are refused.
  for(const bad of ['20','$a$ a $b$',L('$x@end{table}$'),'$$','$a',L('$a$ @@')])assert.equal(replacePlace(BOOKTABS,cell,L(bad)),null,bad);
  // Text with a formula inside is not one formula.
  const mixed=L('@begin{tabular}{ll}\nA & cca $x$ m @@\n@end{tabular}');
  assert.equal(decodeForeign(mixed).rows[0][1].math,undefined);
  assert.equal(decodeForeign(mixed).rows[0][1].text,null);
});

test('rows: a new row is written like its neighbour, below a header after its rule; delete removes the row and its rule',()=>{
  // booktabs: below the header is after \midrule; the new row has as many cells as the row.
  assert.equal(foreignRowAdd(BOOKTABS,0,true).source,BOOKTABS.replace(L('    @midrule\n'),()=>L('    @midrule\n    &  & @@\n')));
  assert.equal(foreignRowAdd(BOOKTABS,4,true).source,BOOKTABS.replace(L('    C &  & 30 @@\n'),()=>L('    C &  & 30 @@\n    &  & @@\n')));
  assert.deepEqual(foreignRowAdd(BOOKTABS,4,true).focus,{row:5,column:0});
  assert.equal(foreignRowDelete(BOOKTABS,1).source,BOOKTABS.replace(L('    A & 1,25 & 10 @@\n'),''));
  // A row with a comment after its \\ goes with its comment.
  assert.equal(foreignRowDelete(BOOKTABS,2).source,BOOKTABS.replace(L('    B & 2,50 & $20 @pm 1$ @@ % druhý vzorek\n'),''));
  // tabularx with \hline after every row: the new row has its \hline too.
  assert.equal(foreignRowAdd(TABULARX,0,false).source,TABULARX.replace(L('Vlastnost &'),()=>L('& @@ @hline\nVlastnost &')));
  assert.equal(foreignRowDelete(TABULARX,1).source,TABULARX.replace(L('Hmotnost & 3 kg @@ @hline\n'),''));
  // The last row without \\ gets one when a row comes below it.
  const open=L('@begin{tabular}{ll}\na & b @@\nc & d\n@end{tabular}');
  assert.equal(foreignRowAdd(open,1,true).source,L('@begin{tabular}{ll}\na & b @@\nc & d @@\n&\n@end{tabular}'));
  assert.equal(foreignRowDelete(open,1).source,L('@begin{tabular}{ll}\na & b @@\n@end{tabular}'));
  // The only row of a table is not deleted.
  assert.equal(foreignRowDelete(L('@begin{tabular}{ll}\na & b @@\n@end{tabular}'),0),null);
});

test('columns: a new column copies the type of its neighbour; merged cells over it keep the table as it is',()=>{
  const left=foreignColumnAdd(TABULARX,0).source;
  assert.equal(left,TABULARX.replace('{|X|X|}','{|X|X|X|}').replace(L('Vlastnost &'),'& Vlastnost &').replace('Hmotnost &','& Hmotnost &'));
  assert.deepEqual(texts(left),[['','Vlastnost','Hodnota 50 %'],['','Hmotnost','3 kg']]);
  const right=foreignColumnAdd(BARE,2).source;
  assert.equal(right,L('@begin{tabular}{lll}\nJméno & Hodnota & @@\nx & 1 & @@\n@end{tabular}'));
  assert.equal(foreignColumnDelete(TABULARX,0).source,TABULARX.replace('{|X|X|}','{|X|}').replace(L('Vlastnost & '),'').replace('Hmotnost & ',''));
  assert.deepEqual(texts(foreignColumnDelete(BARE,1).source),[['Jméno'],['x']]);
  // \multicolumn{2} over columns 0 and 1: no column between them, none of them deleted; after them it works.
  assert.equal(foreignColumnAdd(BOOKTABS,1),null);
  assert.equal(foreignColumnDelete(BOOKTABS,0),null);
  assert.equal(foreignColumnDelete(BOOKTABS,1),null);
  const end=foreignColumnAdd(BOOKTABS,3).source;
  assert.ok(end.includes('{@{}lcrr@{}}')&&end.includes(L('@multicolumn{2}{c}{Průměr} & 15 & @@')),end);
  assert.ok(foreignColumnDelete(BOOKTABS,2).source.includes(L('@multicolumn{2}{c}{Průměr} @@')));
  // Rules with column numbers, unknown column types and short rows: refused.
  assert.equal(foreignColumnAdd(L('@begin{tabular}{ll}\na & b @@ @cline{1-2}\nc & d\n@end{tabular}'),1),null);
  assert.equal(foreignColumnAdd(L('@begin{tabular}{lS}\na & b @@\n@end{tabular}'),1),null);
  assert.equal(foreignColumnAdd(L('@begin{tabular}{*{2}{l}}\na & b @@\n@end{tabular}'),1),null);
  assert.equal(foreignColumnAdd(L('@begin{tabular}{lll}\na & b @@\nc & d & e @@\n@end{tabular}'),1),null);
  // p{width} with >{…} is copied whole.
  assert.ok(foreignColumnAdd(L('@begin{tabular}{>{@bfseries}p{2cm}|l}\na & b @@\n@end{tabular}'),0).source.startsWith(L('@begin{tabular}{>{@bfseries}p{2cm}|>{@bfseries}p{2cm}|l}')));
});

test('a change of rows or columns is one edit of the block, checked against the whole file',()=>paper(()=>{
  const p=readPaper(SOURCE,[]), rules=readRules(SOURCE,[]);
  const block=p.runs.map(r=>r.block).find(b=>b.kind==='object'&&b.text===BOOKTABS);
  assert.ok(block);
  const next=foreignRowAdd(BOOKTABS,1,false,rules).source, edit=objectEdit(SOURCE,[],block,next);
  const applied=SOURCE.slice(0,edit.from)+edit.insert+SOURCE.slice(edit.to);
  assert.equal(applied,SOURCE.replace(BOOKTABS,()=>next));
}));

test('random rows and columns: every result is the same table with only the expected cells new or gone',()=>{
  let seed=7;const rnd=n=>{seed=(seed*1103515245+12345)%2147483648;return seed%n;};
  let done=0;
  for(const start of [BOOKTABS,TABULARX,BARE]){
    for(let run=0;run<40;run++){
      let s=start;
      for(let k=0;k<8;k++){
        const t=decodeForeign(s), r=rnd(t.rows.length), width=Math.max(...t.rows.map(row=>row.reduce((n,c)=>n+c.span,0)));
        const op=[()=>foreignRowAdd(s,r,!!rnd(2)),()=>foreignRowDelete(s,r),()=>foreignColumnAdd(s,rnd(width+1)),()=>foreignColumnDelete(s,rnd(width))][rnd(4)];
        const e=op();
        if(!e)continue;
        done++;
        // Text typed into a new cell goes there and only there.
        const after=decodeForeign(e.source);
        assert.ok(after&&after.type==='table',e.source);
        const cell=after.rows[e.focus.row]?.find((_,i,row)=>row.slice(0,i).reduce((n,x)=>n+x.span,0)===e.focus.column);
        assert.ok(cell,JSON.stringify(e.focus)+'\n'+e.source);
        if(cell.text!==null){const typed=replacePlace(e.source,cell,'Nový');assert.ok(typed,e.source);s=typed;}
        else s=e.source;
      }
    }
  }
  assert.ok(done>300,String(done));
});

test('rows of align and gather: label, number and the maths of every row',()=>{
  assert.deepEqual(mathRows(L('P &= U I @label{eq:vykon} @@\n  &= R I^2 @nonumber')),[
    {tex:'P &= U I',label:'eq:vykon',numbered:true},{tex:'&= R I^2',label:null,numbered:false}]);
  // \\ inside an inner environment or a group is not a row; \\[2pt] is.
  assert.equal(mathRows(L('f &= @begin{cases} 1 @@ 0 @end{cases} @@[2pt] g &= {a @@ b}')).length,2);
  assert.equal(mathRows(L('a = b @@ ')).length,1);
});

test('review WORD-UNLOCK-002: table commands, row commands, merged rows, comments and rules',()=>{
  const t=L('@begin{tabular}{ll}\nA & $x$ @@\nc & d @@\n@end{tabular}'), cell=decodeForeign(t).rows[0][1];
  assert.equal(cell.math,'x');
  for(const bad of ['a@cr b','a@hline','@noalign{x}','@omit x','a@span b','a@crcr','@cline{1-2}','@multicolumn{2}{c}{x}','@vspace{1em}','a@newline b'])
    assert.equal(replacePlace(t,cell,'$'+L(bad)+'$'),null,bad);
  assert.equal(foreignCellMathOk(L('@frac{a}{b}')),true);
  // Commands that must start a row, and cells over more rows: no column or row change.
  for(const body of ['a & b @@\n@noalign{@smallskip}\nc & d @@','@rowcolor{gray} a & b @@\nc & d @@','a & b @@ @specialrule{1pt}{2pt}{2pt}\nc & d @@',
    'a & b @@ @hhline{|=|=|}\nc & d @@','@multirow{2}{*}{X} & a @@\n & b @@\nc & d @@']){
    const src=L('@begin{tabular}{ll}\n'+body+'\n@end{tabular}');
    assert.equal(foreignColumnAdd(src,0),null,body);assert.equal(foreignColumnDelete(src,0),null,body);
    if(body.includes('multirow')){assert.equal(foreignRowDelete(src,1),null);assert.equal(foreignRowAdd(src,0,true),null);}
  }
  // The last row without \: its comment and line end stay; a row over two lines leaves no empty line.
  assert.equal(foreignColumnDelete(L('@begin{tabular}{ll}\na & b @@\nc & d % note\n@end{tabular}'),1).source,L('@begin{tabular}{l}\na @@\nc % note\n@end{tabular}'));
  assert.equal(foreignColumnDelete(L('@begin{tabular}{ll}\n  a &\n    b @@\n@end{tabular}'),0).source,L('@begin{tabular}{l}\n  b @@\n@end{tabular}'));
  // A row between two rules on its line: it goes with its own rule, no double line.
  assert.equal(foreignRowDelete(L('@begin{tabular}{ll}\n@hline a & b @@ @hline\nc & d @@\n@end{tabular}'),0).source,L('@begin{tabular}{ll}\n@hline\nc & d @@\n@end{tabular}'));
  // amsmath: [x,y] after "\ " is maths, "\*" is no maths.
  assert.deepEqual(mathRows(L('a &= b @@ [x,y] &= c')).map(r=>r.tex),['a &= b','[x,y] &= c']);
  assert.deepEqual(mathRows(L('a @@* b')).map(r=>r.tex),['a','b']);
});

test('text typed into an empty cell is spaced from its & as authors write it',()=>{
  const src=L('@begin{tabular}{lll}\na & b & c @@\n&& @@\n@end{tabular}'), row=decodeForeign(src).rows[1];
  assert.equal(replacePlace(src,row[0],'D'),L('@begin{tabular}{lll}\na & b & c @@\nD && @@\n@end{tabular}'));
  assert.equal(replacePlace(src,row[1],'E'),L('@begin{tabular}{lll}\na & b & c @@\n& E & @@\n@end{tabular}'));
  const added=foreignRowAdd(BOOKTABS,1,true).source, cell=decodeForeign(added).rows[2][0];
  assert.ok(replacePlace(added,cell,'D').includes(L('    D &  & @@')));
});
