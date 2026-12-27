import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as objects from '../src/word-objects.ts';
import {encodeObject,decodeObject,newTable} from '../src/word-objects.ts';
import {alignAt,alignHere,boldAt,cellAlignAt,insertColumn,insertRow,mergeRight,removeColumn,removeRow,setAlign,spanAt,splitCell,toggleBold,toggleHeader} from '../src/word-table.ts';

// WORD-TABLE-001: alignment and bold cells; '@' stands for a backslash.
const L=s=>s.replaceAll('@',String.fromCharCode(92));
const line=(spec,body)=>L('@begin{table}[htbp]@centering@begin{tabular}{'+spec+'}@hline'+body+'@end{tabular}@caption{P}@end{table}');
const row=(...cells)=>' '+cells.join(' & ')+' @@ @hline';
const same=t=>{const l=encodeObject(t);assert.deepEqual(decodeObject(l),t);return l;};

test('alignment and bold cells round trip',()=>{
  for(const l of [line('|c|r|l|',row('1','2','3')),line('|l|l|',row('@textbf{A}','B')+row('A','@textbf{B}')),
    line('|r|',row('@textbf{A}')+row('@textbf{B @&}'))]){
    const t=decodeObject(l);assert.ok(t,l);assert.equal(encodeObject(t),l);
  }
  for(const l of [line('|c|p|',row('1','2')),line('|cc|',row('1','2')),line('|c|c',row('1','2')),line('|l|',row('x@textbf{A}')),
    line('|l|',row('@textbf{A}x')),line('|l|',row('@textbf{@textbf{A}}')),line('|l|',row('a')+row('@textbf{}'))])
    assert.equal(decodeObject(l),null,l);
  const t=decodeObject(line('|c|l|',row('@textbf{A}','@textbf{B}')+row('1','@textbf{2}')));
  assert.equal(t.header,true);
  assert.deepEqual(t.align,['c','l']);
  assert.deepEqual(t.bold,[[false,false],[false,true]]);
});

test('default tables have no new keys and the same line as before',()=>{
  const t=newTable(2,2,true), l=encodeObject(t);
  assert.deepEqual(Object.keys(decodeObject(l)).sort(),['caption','header','placement','rows','type']);
  assert.ok(l.includes(L('@begin{tabular}{|l|l|}')));
  assert.equal(encodeObject(setAlign(setAlign(t,1,'r'),1,'l')),l);
  const x={...t,rows:[['A','B'],['1','2']]};
  assert.deepEqual(toggleBold(toggleBold(x,1,0),1,0),x);
});

test('rows and columns are added and removed at the caret',()=>{
  let t={...newTable(3,2,true),rows:[['A','B'],['1','2'],['3','4']]};
  t=toggleBold(setAlign(t,1,'r'),2,1);
  same(t);
  const r=insertRow(t,2);
  assert.deepEqual(r.rows,[['A','B'],['1','2'],['',''],['3','4']]);
  assert.equal(boldAt(r,3,1),true);assert.equal(boldAt(r,2,1),false);same(r);
  assert.deepEqual(insertRow(t,0).rows[0],['A','B'],'never above the header');
  const c=insertColumn(t,1);
  assert.deepEqual(c.rows,[['A','Sloupec 3','B'],['1','','2'],['3','','4']]);
  assert.deepEqual([0,1,2].map(i=>alignAt(c,i)),['l','l','r']);assert.equal(boldAt(c,2,2),true);same(c);
  assert.deepEqual(insertColumn(t,2).align,['l','r','r']);
  assert.deepEqual(removeColumn(c,1),t);
  assert.deepEqual(removeRow(r,2),t);
  const noHead=removeRow(t,0);
  assert.equal(noHead.header,false);assert.deepEqual(noHead.rows[0],['1','2']);assert.equal(boldAt(noHead,1,1),true);same(noHead);
  assert.equal(removeColumn(t,1).align,undefined);assert.equal(removeColumn(t,1).bold,undefined);
  const one={...newTable(1,1,false),rows:[['x']]};
  assert.equal(removeRow(one,0),one);assert.equal(removeColumn(one,0),one);
});

test('bold and header',()=>{
  const t={...newTable(2,2,true),rows:[['A','B'],['1','']]};
  assert.equal(toggleBold(t,0,0),t,'the header is always bold');
  assert.equal(toggleBold(t,1,1),t,'nothing to make bold');
  assert.equal(boldAt(t,0,1),true);
  const plain=toggleHeader(toggleBold(t,1,0));
  assert.equal(plain.header,false);assert.equal(boldAt(plain,0,0),false);assert.equal(boldAt(plain,1,0),true);same(plain);
  // A first row made bold cell by cell is the header.
  const all=toggleBold(toggleBold(plain,0,0),0,1);
  assert.equal(decodeObject(encodeObject(all)).header,true);
  assert.deepEqual(toggleHeader({...newTable(1,2,false)}).rows,[['Sloupec 1','Sloupec 2']]);
  // Emptied bold cell: no \textbf{} is written.
  const gone={...plain,rows:[['A','B'],['','']]};
  assert.ok(!encodeObject(gone).includes('textbf'));
  assert.throws(()=>encodeObject({...t,align:['l']}));
  // The label stays with the table.
  assert.equal(insertRow({...t,label:'tab:a'},1).label,'tab:a');
});

// WORD-TABLE-002: merged cells, the alignment of one merged cell, rows and columns around them.
test('merged cells round trip and only the exact form is read',()=>{
  for(const l of [line('|l|l|l|',row('@multicolumn{2}{|c|}{A}','B')+row('1','2','3')),line('|l|c|',row('x','@multicolumn{1}{r|}{y}')),
    line('|l|l|',row('@multicolumn{2}{|l|}{@textbf{A}}')+row('1','2')),line('|c|c|',row('@multicolumn{2}{|c|}{@textbf{Hlava}}')+row('1','2'))]){
    const t=decodeObject(l);assert.ok(t,l);assert.equal(encodeObject(t),l);
  }
  for(const l of [line('|l|l|',row('@multicolumn{2}{c|}{A}')),line('|l|l|',row('x','@multicolumn{1}{|c|}{y}')),
    line('|l|l|',row('@multicolumn{3}{|c|}{A}')),line('|l|l|',row('@multicolumn{2}{|c|}{A}','B')),line('|l|l|',row('@multicolumn{1}{|l|}{A}','B')),
    line('|l|l|',row('@multicolumn{0}{|c|}{A}','B','C')),line('|l|l|',row('@multicolumn{2}{|c|}{@input{x}}')),line('|l|l|',row('@multicolumn{2}{|p|}{A}'))])
    assert.equal(decodeObject(l),null,l);
  const t=decodeObject(line('|l|l|l|',row('@multicolumn{2}{|c|}{A}','B')+row('1','2','3')));
  assert.deepEqual(t.span,[[2,0,1],[1,1,1]]);assert.deepEqual(t.cellAlign,[[ 'c',null,null],[null,null,null]]);assert.deepEqual(t.rows[0],['A','','B']);
  // A header with a merged cell is still a header; a bold title over the whole row is not.
  assert.equal(decodeObject(line('|c|c|c|',row('@multicolumn{2}{|c|}{@textbf{Hlava}}','@textbf{C}')+row('1','2','3'))).header,true);
  const title=decodeObject(line('|c|c|',row('@multicolumn{2}{|c|}{@textbf{Hlava}}')+row('1','2')));
  assert.equal(title.header,false);assert.deepEqual(title.bold[0],[true,false]);
});
test('merging, splitting and the alignment buttons',()=>{
  const t=decodeObject(line('|l|r|l|',row('a','b','c')+row('1','2','3')));
  const m=mergeRight(t,0,0);
  assert.deepEqual(m.rows[0],['a b','','c']);assert.deepEqual(m.span[0],[2,0,1]);
  assert.equal(spanAt(m,0,1),2);assert.equal(cellAlignAt(m,0,1),'l');same(m);
  const mm=mergeRight(m,0,1);assert.deepEqual(mm.span[0],[3,0,0]);assert.deepEqual(mm.rows[0],['a b c','','']);same(mm);
  assert.equal(mergeRight(mm,0,2),mm);
  // In a merged cell the buttons align that cell; elsewhere the column.
  const c=alignHere(m,0,1,'c');assert.deepEqual(c.cellAlign[0],['c',null,null]);assert.deepEqual(c.align,t.align);
  assert.equal(encodeObject(alignHere(c,0,0,'l')),encodeObject(m));
  assert.deepEqual(alignHere(m,1,1,'c').align,['l','c','l']);
  // Split: the text stays in the first cell, its own alignment too.
  const s=splitCell(c,0,1);assert.deepEqual(s.rows[0],['a b','','c']);assert.equal(s.span,undefined);assert.deepEqual(s.cellAlign[0],['c',null,null]);same(s);
  assert.equal(encodeObject(splitCell(m,0,0)),encodeObject({...t,rows:[['a b','','c'],t.rows[1]]}));
  assert.equal(splitCell(t,0,0),t);
});
test('rows above and below, columns left and right of merged cells',()=>{
  const m=mergeRight(decodeObject(line('|l|r|l|',row('a','b','c')+row('1','2','3'))),0,0);
  const above=insertRow(m,0), below=insertRow(m,1);
  assert.deepEqual(above.rows.map(r=>r.join('|')),['||','a b||c','1|2|3']);assert.deepEqual(above.span[1],[2,0,1]);same(above);
  assert.deepEqual(below.rows.map(r=>r.join('|')),['a b||c','||','1|2|3']);same(below);
  // A column inside the merged cell widens it; one beside it does not.
  const inside=insertColumn(m,1);assert.deepEqual(inside.span,[[3,0,0,1],[1,1,1,1]]);assert.deepEqual(inside.rows[0],['a b','','','c']);same(inside);
  const left=insertColumn(m,0);assert.deepEqual(left.span[0],[1,2,0,1]);same(left);
  const right=insertColumn(m,3);assert.deepEqual(right.span[0],[2,0,1,1]);same(right);
  // Removing a column of a merged cell makes it narrower and keeps its text; removing its first column too.
  assert.deepEqual(removeColumn(m,1).rows,[['a b','c'],['1','3']]);assert.equal(removeColumn(m,1).span,undefined);
  const first=removeColumn(m,0);assert.deepEqual(first.rows,[['a b','c'],['2','3']]);assert.deepEqual(first.cellAlign?.[0],['l',null]);same(first);
  assert.deepEqual(removeColumn(insertColumn(m,1),1),m);
  // Bold and header work on the first cell of a merged cell.
  const b=toggleBold(m,0,1);assert.equal(boldAt(b,0,0),true);assert.equal(boldAt(b,0,1),true);same(b);
  const h=toggleHeader(m);assert.equal(h.header,true);assert.deepEqual(h.rows[0],['a b','','c']);same(h);
});

test('review: tables stay readable after every change of merged cells',()=>{
  const base=decodeObject(line('|l|l|l|',row('a','b','c')+row('1','2','3')));
  // An own alignment that became the one of its column (item 2 of the review).
  let t=alignHere(mergeRight(base,1,0),1,0,'r');t=setAlign(t,0,'r');
  const r=removeColumn(t,1);assert.ok(decodeObject(encodeObject(r)),encodeObject(r));assert.equal(r.cellAlign,undefined);
  // A merged header cell can be split; the freed cells get header names.
  const h=mergeRight(toggleHeader(base),0,0);assert.equal(h.header,true);
  const s=splitCell(h,0,0);assert.deepEqual(s.rows[0],['a b','Sloupec 2','c']);same(s);
  // A header merged over the whole row becomes a bold title, and the title is split when the header comes back.
  const all=mergeRight(h,0,0);assert.equal(all.header,false);assert.equal(boldAt(all,0,0),true);same(all);
  const back=toggleHeader(all);assert.equal(back.header,true);assert.equal(back.span,undefined);same(back);
  // Random chains of changes always give a line that is read back the same.
  let seed=7;const rnd=n=>{seed=(seed*1103515245+12345)%2147483648;return seed%n;};
  const ops=[(t,r,c)=>mergeRight(t,r,c),(t,r,c)=>splitCell(t,r,c),(t,r,c)=>alignHere(t,r,c,'lcr'[rnd(3)]),(t,r)=>insertRow(t,r),(t,r,c)=>insertColumn(t,c),
    (t,r)=>removeRow(t,r),(t,r,c)=>removeColumn(t,c),(t,r,c)=>toggleBold(t,r,c),t=>toggleHeader(t),(t,r,c)=>setAlign(t,c,'lcr'[rnd(3)])];
  for(let k=0;k<3000;k++){
    let t=base;
    for(let i=0;i<10;i++){
      const r=rnd(t.rows.length),c=rnd(t.rows[0].length);
      t=ops[rnd(ops.length)](t,r,c);
      const l=encodeObject(t);assert.equal(encodeObject(decodeObject(l)),l,l);
    }
  }
});

test('one cell that cannot be written gives back only its own text, everything else typed stays (AUDIT-001)',()=>{
  const before=newTable(3,3,true), typed={...before,rows:[['','Napětí','Proud'],['A','12,5','13,1'],['B','14','15']]};
  assert.throws(()=>encodeObject(typed));
  const {table,fixed}=objects.repairTable(typed,before);
  assert.deepEqual(table.rows,[['Sloupec 1','Napětí','Proud'],['A','12,5','13,1'],['B','14','15']]);
  assert.deepEqual(fixed.map(f=>[f.row,f.column]),[[0,0]]);
  assert.equal(decodeObject(encodeObject(table)).rows[1][1],'12,5');
  assert.match(objects.repairNote(fixed),/záhlaví.*Sloupec 1/u);
  // The header cell had a text of its own; without one it gets the name of a new column.
  assert.equal(objects.repairTable(typed,{...before,rows:[['Vzorek','b','c'],...before.rows.slice(1)]}).table.rows[0][0],'Vzorek');
  assert.equal(objects.repairTable(typed,{...before,rows:[['','b','c'],...before.rows.slice(1)]}).table.rows[0][0],'Sloupec 1');
});
test('a cell that is too long is given back alone; a good table is left as it is',()=>{
  const before={...newTable(2,2,true),rows:[['a','b'],['staré','']]};
  const {table,fixed}=objects.repairTable({...before,rows:[['a','b'],['x'.repeat(1200),'nové']]},before);
  assert.deepEqual(table.rows,[['a','b'],['staré','nové']]);
  assert.deepEqual(fixed.map(f=>[f.row,f.column]),[[1,0]]);
  assert.match(objects.repairNote(fixed),/příliš dlouhý.*2, 1/u);
  assert.equal(decodeObject(encodeObject(table)).rows[1][1],'nové');
  assert.equal(objects.repairTable(before,before).table,before);
  // An empty cell under a merged header cell is not a mistake; neither is an empty cell without a header.
  const merged=mergeRight({...before,rows:[['a','b'],['1','2']]},0,0), three=insertColumn(before,2), joined=mergeRight(three,0,0);
  assert.equal(objects.repairTable(joined,joined).fixed.length,0);
  assert.equal(merged.header,false);
  assert.equal(objects.repairTable({...before,header:false,rows:[['',''],['','']]},before).fixed.length,0);
  // The caption typed so far goes along when it can be written.
  assert.equal(objects.repairTable({...before,caption:''},before).table.caption,before.caption);
  assert.equal(objects.repairTable({...before,caption:'Nový'},before).table.caption,'Nový');
});
test('Tab in the last cell of a full table changes no cell: the check comes before the typed cells are repaired',()=>{
  const text=readFileSync(new URL('../src/word-insert.ts',import.meta.url),'utf8'), tab=text.indexOf('Tab in the last cell adds a row');
  const full=text.indexOf('cells.length >= MAX_ROWS',tab), read=text.indexOf('const t = read();',tab);
  assert.ok(tab>0&&full>tab&&full<read,'the full table is checked first');
  // A repaired cell is only reported when the page is drawn again, never by a quiet write.
  assert.match(text,/host\.note\(repairNote\(back\), done && !quiet\)/u);
});
