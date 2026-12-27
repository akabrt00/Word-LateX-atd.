// The table and equation editors of LaTeX mode: what they may write back into the source.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as tables from '../src/table-source.ts';
import * as equations from '../src/equation-source.ts';
const {parseTable,writeTable,specColumns,changeAlign}=tables, {mathBodyAt}=equations;
const tabular=(body,spec='ll',env='tabular')=>`\\begin{${env}}{${spec}}\n${body}\n\\end{${env}}`;
const refused=(source,why)=>{assert.equal(parseTable(source),null,source);assert.match(tables.tableProblem(source)??'',why);};

test('a table with a nested environment in a cell is refused (tablesgenerator.com)',()=>{
  refused(tabular('Velicina & \\begin{tabular}[c]{@{}c@{}}Teplota\\\\ (C)\\end{tabular} \\\\ \\hline'),/nested/u);
  refused(tabular('a & \\begin{itemize}\\item x\\end{itemize} \\\\'),/nested/u);
  // The inner table itself can be edited, and so can an ordinary one.
  assert.equal(parseTable('\\begin{tabular}[c]{@{}c@{}}Teplota\\\\ (C)\\end{tabular}').rows.length,2);
  assert.equal(tables.tableProblem(tabular('a & b \\\\')),null);
});

test('a table with a comment is refused, \\% is an ordinary character',()=>{
  for(const body of ['a & b \\\\ % poznamka\nc & d \\\\','a % jednotky doplnit\n& b \\\\','a & b \\\\\n% konec\n\\hline','a & b \\\\% hned za koncem\nc & d \\\\'])refused(tabular(body),/comment/u);
  const plain='\\begin{tabular}{ll}\n  50 \\% & b \\\\\n\\end{tabular}';
  assert.equal(writeTable(parseTable(plain)),plain);
});

test('a longtable with a caption or repeated heads is refused, a plain one is not',()=>{
  refused(tabular('\\caption{Mereni}\\label{tab:m}\\\\\na & b \\\\','ll','longtable'),/caption/u);
  refused(tabular('a & b \\\\ \\endhead\nc & d \\\\','ll','longtable'),/caption/u);
  assert.equal(parseTable(tabular('a & b \\\\\nc & d \\\\','ll','longtable')).rows.length,2);
});

test('removing a column cuts exactly its token from the column spec',()=>{
  const cases=[['lp{3cm}',1,'l'],['lp{3cm}',0,'p{3cm}'],['lXX',1,'lX'],['l|c|r',1,'l|r'],['|l|c|r|',0,'|c|r|'],['|l|c|r|',2,'|l|c|'],['l|c',1,'l'],['l|c',0,'c'],['lc|r',1,'l|r'],
    ['l||c||r',1,'l||r'],['@{}lcr@{}',0,'@{}cr@{}'],['@{}lcr@{}',2,'@{}lc@{}'],['lS[table-format=1.2]',1,'l'],['lS[table-format=1.2]',0,'S[table-format=1.2]'],
    ['l>{\\bfseries}c<{x}r',1,'lr'],['lw{c}{2cm}r',1,'lr'],['l c r',1,'lr'],['l | c | r',1,'l|r'],['*{3}{c}',1,null],['l*{3}{c}',0,'*{3}{c}'],['ll',5,'ll']];
  for(const [spec,column,want] of cases)assert.equal(tables.removeSpecColumn(spec,column),want,`${spec} − ${column}`);
});

test('columns are counted and aligned by their tokens',()=>{
  assert.deepEqual(specColumns('@{}lp{3cm}|S[table-format=1.2]w{c}{2cm}*{2}{r}'),['l','p{3cm}','S[table-format=1.2]','w{c}{2cm}','r','r']);
  assert.equal(changeAlign('l|c|r',1,'r'),'l|r|r');
  // Letters in an option of a column are not columns.
  assert.equal(changeAlign('S[table-format=1.2]l',1,'c'),'S[table-format=1.2]c');
  assert.equal(changeAlign('p{3cm}l',0,'c'),'p{3cm}l');
});

test('a label or \\nonumber of one row of align never moves to another row',()=>{
  const at=(tex,find='=')=>mathBodyAt(tex,tex.indexOf(find)+1);
  const align=(body,env='align')=>`\\begin{${env}}\n  ${body}\n\\end{${env}}`;
  assert.equal(equations.rowsKeepTheirOwn(at(align('a &= b \\label{eq:prvni} \\\\\n  c &= d'))),true);
  assert.equal(equations.rowsKeepTheirOwn(at(align('a &= b \\nonumber \\\\\n  c &= d'))),true);
  assert.equal(equations.rowsKeepTheirOwn(at(align('a = b \\label{eq:a} \\\\\n  c = d','gather*'))),true);
  assert.equal(equations.rowsKeepTheirOwn(at(align('a &= b \\\\\n  c &= d'))),false);
  assert.equal(equations.rowsKeepTheirOwn(at(align('a &= b \\label{eq:a}'))),false);
  // The rows of a matrix are not rows of the formula; one number of multline or equation is safe.
  assert.equal(equations.rowsKeepTheirOwn(at(align('a &= \\begin{pmatrix} 1 \\\\ 2 \\end{pmatrix} \\label{eq:a}'))),false);
  assert.equal(equations.rowsKeepTheirOwn(at(align('a = b \\\\ c \\label{eq:a}','multline'))),false);
  assert.equal(equations.rowsKeepTheirOwn(at(align('a = b \\label{eq:a}','equation'))),false);
});

test('a row break with a space, \\\\[6pt], is not the start of display maths',()=>{
  const doc='\\begin{tabular}{ll}\nA & B \\\\[2pt]\nC & D\n\\end{tabular}\n\nText odstavce.\n\n\\[ x = 1 \\]\n';
  const inside=mathBodyAt(doc,doc.indexOf('x = 1')+1);
  assert.equal(inside?.body,'x = 1');assert.equal(doc.slice(inside.from,inside.to),' x = 1 ');
  assert.equal(mathBodyAt(doc,doc.indexOf('odstavce')),null);
  assert.equal(mathBodyAt('a \\\\[2pt] b',6),null);
  assert.equal(mathBodyAt('x \\\\(a\\\\) \\(y\\)',4),null);
  // After a row break a real formula still opens one.
  assert.equal(mathBodyAt('text \\\\\\[ y \\]',11)?.body,'y');
  // An unclosed \[ does not swallow the paragraphs up to the next formula.
  const open='\\[ a\n\ntext\n\n\\[ b \\]';
  assert.equal(mathBodyAt(open,open.indexOf('b'))?.body,'b');assert.equal(mathBodyAt(open,open.indexOf('text')),null);
  const dollars='$$ a\n\ntext $$ b $$';
  assert.equal(mathBodyAt(dollars,dollars.indexOf('b'))?.body,'b');assert.equal(mathBodyAt(dollars,dollars.indexOf('text')),null);
});
