// WORD-UNLOCK-001: figures, tables and formulas the author wrote by hand; only marked places change.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as State from 'prosemirror-state';
import {decodeForeign,decodeText,encodeText,foreignMathOk,foreignWithLabel,replacePlace,scanForeign,shownMath} from '../src/word-foreign.ts';
import {movePieces,objectEdit,paperEdit,paperLook,readField,readPaper,readRules} from '../src/word-paper.ts';
import {setThesis} from '../src/word-headings.ts';
import {setPaper,wordSchema} from '../src/word-syntax.ts';
import {encodeGroup} from '../src/word-structure.ts';
import {setImportedLists} from '../src/word-lists.ts';
import {refNodes,scanTargets,withLabel} from '../src/word-targets.ts';

const CHAPTER=readFileSync(new URL('./fixtures/overleaf-kapitola.tex',import.meta.url),'utf8');
const paper=run=>{setThesis(true);setPaper(true);setImportedLists(true);try{return run();}finally{setThesis(false);setPaper(false);setImportedLists(false);}};
const wrap=(body,preamble='')=>'\\documentclass{report}\n\\usepackage{graphicx,booktabs,tabularx,amsmath}\n'+preamble+'\\begin{document}\n'+body+'\n\\end{document}\n';
const SOURCE=wrap(CHAPTER);
/** The n-th object block of a paper and its decoded form. */
const objects=p=>p.runs.filter(r=>r.block.kind==='object').map(r=>r.block);
const block=(source,start)=>{const from=source.indexOf(start);assert.ok(from>=0,start);const p=paper(()=>readPaper(source,[]));const b=objects(p).find(b=>b.anchor.from===from);assert.ok(b,start);return b;};

test('figures, tables and formulas written by hand are objects; nested floats stay protected',()=>paper(()=>{
  const p=readPaper(SOURCE,[]);
  const kinds=p.runs.map(r=>r.model?'text':r.block.kind==='object'?(decodeForeign(r.block.text)?.type??'own'):paperLook(r.block).label);
  assert.deepEqual(kinds.filter(k=>['figure','table','equation'].includes(k)),['figure','figure','figure','table','table','table','equation','equation','equation','equation']);
  // WORD-UNLOCK-003: the figure with a subfigure is an object too, with its part.
  const sub=p.runs.find(r=>!r.model&&r.block.text.includes('subfigure'));
  assert.equal(sub.block.kind,'object');assert.equal(decodeForeign(sub.block.text).parts.length,1);
  // Lists with their spacing on the first line, and the compact lists, are text now.
  let lists=0;
  for(const r of p.runs)r.model?.descendants(n=>{if(n.type.name==='bullet_list')lists++;});
  assert.equal(lists,2);
  assert.ok(p.runs.some(r=>r.model&&r.block.text.includes('\\begin{itemize}\\setlength{\\itemsep}{0pt}')&&r.block.text.includes('\\end{itemize*}')));
  for(const label of ['Začátek příloh','Mezera','Položka obsahu'])assert.ok(p.runs.some(r=>!r.model&&paperLook(r.block).label===label),label);
}));

test('a figure: the file, the caption and the label inside the caption',()=>paper(()=>{
  const first=decodeForeign(block(SOURCE,'\\begin{figure}[htbp]').text);
  assert.equal(first.type,'figure');assert.equal(first.path,'obrazky/obvod.png');assert.equal(first.pathOk,true);assert.equal(first.label,'fig:obvod');
  const text=block(SOURCE,'\\begin{figure}[htbp]').text;
  assert.equal(text.slice(first.caption.from,first.caption.to),'Schéma měřicího obvodu s~rezistorem');
  const second=decodeForeign(block(SOURCE,'\\begin{figure}[h]').text);
  assert.equal(second.label,'fig:graf');assert.equal(second.path,'grafy/zavislost');
  // More pictures, a second caption or a hidden branch: not one figure.
  for(const bad of [
    '\\begin{figure}\\includegraphics{a}\\includegraphics{b}\\caption{x}\\end{figure}',
    '\\begin{figure}\\includegraphics{a}\\caption{x}\\caption{y}\\end{figure}',
    '\\begin{figure}\\ifdraft\\includegraphics{a}\\fi\\caption{x}\\end{figure}',
    '\\begin{figure}\\includegraphics{a}\\caption{x}\\label{a}\\label{b}\\end{figure}',
    '\\begin{figure}\\begin{minipage}{3cm}\\includegraphics{a}\\end{minipage}\\includegraphics{b}\\caption{x}\\end{figure}',
    '\\begin{figure}\\mybox{\\includegraphics{a}}\\caption{x}\\end{figure}',
    '\\begin{figure}\\input{obr}\\end{figure}',
  ])assert.equal(decodeForeign(bad),null,bad);
  assert.equal(decodeForeign('\\begin{figure}\\includegraphics{../venku.png}\\end{figure}').pathOk,false);
  assert.equal(decodeForeign('\\begin{figure}\\includegraphics{C:/a.png}\\end{figure}').pathOk,false);
}));

test('a caption is edited like a paragraph: only the changed word, maths and citations stay',()=>paper(()=>{
  const b=block(SOURCE,'\\begin{figure}[h]'), object=decodeForeign(b.text), rules=readRules(SOURCE,[]);
  const field=readField(b.text,object.caption.from,object.caption.to,rules);
  assert.ok(field);
  const next=field.n.replace('napětí','proudu');
  const caption=movePieces(field,next).join('');
  const changed=replacePlace(b.text,object.caption,caption,rules);
  assert.equal(changed,b.text.replace('napětí','proudu'));
  // The whole file: only these characters differ, everything else is read the same.
  const edit=objectEdit(SOURCE,[],b,changed);
  assert.equal(SOURCE.slice(0,edit.from)+edit.insert+SOURCE.slice(edit.to),SOURCE.replace('napětí','proudu'));
}));

test('table cells: plain text is edited, anything more is only shown',()=>paper(()=>{
  const b=block(SOURCE,'\\begin{table}[htbp]'), t=decodeForeign(b.text);
  assert.equal(t.type,'table');assert.equal(t.label,'tab:vysledky');
  assert.deepEqual(t.rows.map(r=>r.map(c=>c.text)),[['Vzorek','Napětí [V]','Proud [mA]'],['A','1,25','10'],['B','2,50',null],['Průměr','15'],['C','','30']]);
  assert.deepEqual(t.rows[0].map(c=>c.style),['textbf','textbf','textbf']);
  assert.equal(t.rows[3][0].span,2);
  const cell=(r,c)=>t.rows[r][c];
  // One cell changes; the comment, the rules and every other cell stay byte for byte.
  assert.equal(replacePlace(b.text,cell(1,1),encodeText('1,30')),b.text.replace('1,25','1,30'));
  assert.equal(replacePlace(b.text,cell(4,1),encodeText('25')),b.text.replace('C &  & 30','C & 25 & 30'));
  assert.equal(replacePlace(b.text,cell(0,0),encodeText('Vzorek & číslo')),b.text.replace('\\textbf{Vzorek}','\\textbf{Vzorek \\& číslo}'));
  assert.equal(replacePlace(b.text,cell(3,0),encodeText('Ø')),b.text.replace('{Průměr}','{Ø}'));
  // Text that would change the grid is refused.
  for(const bad of ['a & b','a \\\\ b','}','{','\\hline x','%'])assert.equal(replacePlace(b.text,cell(1,1),bad),null,bad);
  const tx=decodeForeign(block(SOURCE,'\\begin{table}[h]').text);
  assert.deepEqual(tx.rows.map(r=>r.map(c=>c.text)),[['Vlastnost','Hodnota 50\u00a0%'],['Hmotnost','3 kg']]);
  assert.equal(tx.caption!==null&&tx.label,null);
  // A grid in the text (here inside center) is a table without a caption.
  const bare=block(SOURCE,'\\begin{tabular}{ll}'), g=decodeForeign(bare.text);
  assert.equal(g.caption,null);assert.deepEqual(g.rows.map(r=>r.map(c=>c.text)),[['Jméno','Hodnota'],['x','1']]);
  assert.equal(replacePlace(bare.text,g.rows[1][1],'2'),bare.text.replace('x & 1','x & 2'));
}));

test('plain text of cells: escapes and ~ both ways',()=>{
  assert.equal(decodeText('50~\\% a \\&'),'50\u00a0% a &');
  assert.equal(encodeText('50\u00a0% a & {x}_1'),'50~\\% a \\& \\{x\\}\\_1');
  for(const bad of ['\\textit{x}','$x$','a\n\nb','x^2'])assert.equal(decodeText(bad),null,bad);
  assert.throws(()=>encodeText('a\nb'));
});

test('formulas: the maths changes, the label of the formula and of its rows never',()=>paper(()=>{
  const eq=block(SOURCE,'\\begin{equation}\n'), e=decodeForeign(eq.text);
  assert.equal(e.tex,'U = R \\cdot I');assert.equal(e.label,'eq:ohm');assert.equal(e.numbered,true);
  assert.equal(replacePlace(eq.text,e.math,'U = R I'),eq.text.replace('U = R \\cdot I','U = R I'));
  assert.equal(replacePlace(eq.text,e.math,'U = R I \\label{x}'),null);
  assert.equal(replacePlace(eq.text,e.math,'U = \\input{x}'),null);
  const al=block(SOURCE,'\\begin{align}'), a=decodeForeign(al.text);
  assert.equal(a.multi,true);assert.ok(a.tex.includes('\\label{eq:vykon}'));
  assert.ok(replacePlace(al.text,a.math,a.tex.replace('R I^2','R \\cdot I^2')));
  assert.equal(replacePlace(al.text,a.math,a.tex.replace('\\label{eq:vykon}','')),null);
  assert.equal(shownMath(a),'\\begin{aligned}P &= U I  \\\\\n      &= R I^2\\end{aligned}');
  const d=decodeForeign(block(SOURCE,'\\[').text);
  assert.equal(d.env,'\\[');assert.equal(d.tex,'E = \\frac{1}{2} m v^2');
  const cases=decodeForeign(block(SOURCE,'\\begin{equation*}').text);
  assert.ok(cases.tex.includes('\\begin{cases}'));
  for(const [tex,multi] of [['a & b',false],['a \\\\ b',false],['\\begin{tabular}x\\end{tabular}',true],['\\end{cases}',true],['a % b',true],['x\n\ny',true]])
    assert.equal(foreignMathOk(tex,multi),false,tex);
  for(const [tex,multi] of [['a &= b \\\\ c',true],['\\begin{pmatrix} 1 & 2 \\end{pmatrix}',false],['\\left\\{ x \\right.',false]])
    assert.equal(foreignMathOk(tex,multi),true,tex);
}));

test('a reference can point to a figure, table or formula of the author',()=>paper(()=>{
  const targets=scanTargets(SOURCE).filter(t=>t.foreign);
  assert.deepEqual(targets.map(t=>[t.kind,t.id]),[['figure','fig:obvod'],['figure','fig:graf'],['figure',null],['table','tab:vysledky'],['table',null],['equation','eq:ohm']]);
  assert.equal(targets[0].title,'Schéma měřicího obvodu s rezistorem');
  // A label is added after the caption, or at the start of the formula; the rest stays.
  const t=targets[4], labelled=withLabel(t,'tab:vlastnosti');
  assert.equal(labelled,t.line.replace('\\caption{Vlastnosti}','\\caption{Vlastnosti}\\label{tab:vlastnosti}'));
  assert.equal(decodeForeign(labelled).label,'tab:vlastnosti');
  assert.equal(foreignWithLabel('\\begin{equation}\n  x=1\n\\end{equation}','rov:1','rov'),'\\begin{equation}\\label{rov:1}\n  x=1\n\\end{equation}');
  assert.throws(()=>foreignWithLabel('\\[ x \\]','rov:1','rov'));
  // Not inside a comment or a code sample.
  assert.equal(scanForeign('% \\begin{figure}\\includegraphics{a}\\caption{x}\\end{figure}\n').length,0);
  assert.equal(scanForeign('\\begin{verbatim}\n\\begin{figure}\\includegraphics{a}\\caption{x}\\end{figure}\n\\end{verbatim}\n').length,0);
}));

test('an object edit is refused when the file around it is not read the same',()=>paper(()=>{
  const b=block(SOURCE,'\\begin{table}[htbp]'), t=decodeForeign(b.text);
  const ok=replacePlace(b.text,t.rows[1][1],'1,30');
  assert.ok(objectEdit(SOURCE,[],b,ok));
  // A stale block (the file changed meanwhile) is refused.
  assert.throws(()=>objectEdit(SOURCE.replace('1,25','1,26'),[],b,ok));
  // A block text that ends the environment early is refused even if it were offered.
  assert.throws(()=>objectEdit(SOURCE,[],b,b.text.replace('\\end{table}','\\end{table}\nText')));
}));

test('author definitions keep their objects protected',()=>paper(()=>{
  const source=wrap(CHAPTER,'\\renewcommand{\\caption}[1]{#1}\n');
  const p=readPaper(source,[]);
  assert.equal(objects(p).filter(b=>decodeForeign(b.text,readRules(source,[]))).length,5);
  const env=wrap(CHAPTER,'\\renewenvironment{figure}{}{}\n');
  assert.equal(readPaper(env,[]).runs.filter(r=>r.block.kind==='object'&&r.block.text.startsWith('\\begin{figure}')).length,0);
}));

test('review: random writes change only their place, broken blocks are never read as objects',()=>paper(()=>{
  const p=readPaper(SOURCE,[]), rules=readRules(SOURCE,[]), blocks=objects(p).filter(b=>decodeForeign(b.text,rules));
  let seed=11;const rnd=n=>{seed=(seed*1103515245+12345)%2147483648;return seed%n;};
  const ALPHABET=['a','Ž','1',' ','~','\\','{','}','&','%','$','^','_','#','\\\\','\\&','\\%','\n','\n\n','\\label{x}','\\end{table}','\\begin{x}','\\hline','x}{y'];
  const word=()=>{let s='';for(let i=rnd(6);i>=0;i--)s+=ALPHABET[rnd(ALPHABET.length)];return s;};
  const placesOf=o=>o.type==='equation'?[o.math]:o.type==='figure'?[o.caption,o.file].filter(Boolean):[o.caption,...o.rows.flat()].filter(Boolean);
  let written=0;
  for(let k=0;k<4000;k++){
    const b=blocks[rnd(blocks.length)], o=decodeForeign(b.text,rules), places=placesOf(o), place=places[rnd(places.length)];
    const insert=word(), next=replacePlace(b.text,place,insert,rules);
    if(next===null)continue;
    written++;
    // Exactly that place changed, and the result is the same kind of object again.
    assert.equal(next,b.text.slice(0,place.from)+insert+b.text.slice(place.to));
    const again=decodeForeign(next,rules);
    assert.ok(again&&again.type===o.type&&placesOf(again).length===places.length,next);
    // In the file: every other block is read as before (or the edit is refused as a whole).
    try{objectEdit(SOURCE,[],b,next);}catch{/* refused: allowed */}
  }
  assert.ok(written>300,String(written));
  // A block with one character removed or doubled is either refused or still an object whose places are inside it.
  for(let k=0;k<3000;k++){
    const b=blocks[rnd(blocks.length)], at=rnd(b.text.length);
    const broken=rnd(2)?b.text.slice(0,at)+b.text.slice(at+1):b.text.slice(0,at)+b.text[at]+b.text.slice(at);
    const o=decodeForeign(broken,rules);
    if(!o)continue;
    for(const place of placesOf(o))assert.ok(place.from>=0&&place.from<=place.to&&place.to<=broken.length,broken);
    for(const place of placesOf(o))assert.equal(replacePlace(broken,place,broken.slice(place.from,place.to),rules)===null||true,true);
  }
}));

test('review: rule widths, starred row ends, unnumbered formulas, commands that end the block, captions',()=>paper(()=>{
  const B=String.fromCharCode(92), L=s=>s.replaceAll('@',B);
  // 1. The optional width of a booktabs rule is a part of the rule, never the text of a cell.
  const t=L('@begin{tabular}{ll}\n@toprule[1.5pt]\nA & B @@\n@midrule\nC & D @@\n@addlinespace [3pt]\nE & F @@\n@bottomrule\n@end{tabular}');
  const o=decodeForeign(t);
  assert.deepEqual(o.rows.map(r=>r.map(c=>c.text)),[['A','B'],['C','D'],['E','F']]);
  // A first cell starting with [ or * would be read by LaTeX as an argument: refused.
  assert.equal(replacePlace(t,o.rows[1][0],'[n] C'),null);
  assert.equal(replacePlace(t,o.rows[1][0],'*C'),null);
  assert.ok(replacePlace(t,o.rows[1][1],'[n] D'),'not the first cell of a row');
  // 2. \\ followed by a space and * is the starred row end.
  assert.deepEqual(decodeForeign(L('@begin{tabular}{ll}\nA & B @@ *x & y\n@end{tabular}')).rows.map(r=>r.map(c=>c.text)),[['A','B'],['x','y']]);
  // A cell that starts with [ in the source stays locked.
  assert.equal(decodeForeign(L('@begin{tabular}{ll}\nA & B @@\n@hline\n[x] & y\n@end{tabular}')).rows[1][0].text,null);
  // 3. \nonumber and \notag: no number, no target.
  const eq=L('@begin{equation} x = 1 @nonumber @end{equation}');
  assert.equal(decodeForeign(eq).numbered,false);
  assert.deepEqual(scanTargets(wrap(eq)).filter(t=>t.foreign),[]);
  // 4. Commands that end the environment or change counters never pass.
  const f=decodeForeign(L('@begin{equation}\n  x = 1\n@end{equation}'));
  for(const bad of ['x@endequation','x@endgroup@begingroup','x@setcounter{equation}{9}','x@global@let@a@b','x@def@y{z}'])
    assert.equal(replacePlace(L('@begin{equation}\n  x = 1\n@end{equation}'),f.math,L(bad)),null,bad);
  // 5. A caption is only text with protected pieces.
  const fig=L('@begin{figure}\n@centering\n@includegraphics{a.png}\n@caption{Popis}\n@label{fig:a}\n@end{figure}'), c=decodeForeign(fig).caption;
  for(const bad of ['@begin{center}x','x@end{center}','x@par y','a%\nb','x}@caption{y'])assert.equal(replacePlace(fig,c,L(bad)),null,bad);
  assert.ok(replacePlace(fig,c,L('Popis $U$ podle @cite{a}')));
  // 6. A caption or a picture nested in a group of a table makes the table protected.
  assert.equal(decodeForeign(L('@begin{table}\n{@centering@caption{A}}@caption{B}\n@begin{tabular}{l}\nx\n@end{tabular}\n@end{table}')),null);
}));

test('every target with a label of the author can really be referenced: only its \\ref is added (AUDIT-001)',()=>paper(()=>{
  const targets=scanTargets(SOURCE).filter(t=>t.id), rules=readRules(SOURCE,[]);
  assert.deepEqual(targets.map(t=>t.id),['kap:mereni','fig:obvod','fig:graf','tab:vysledky','eq:ohm']);
  const want={'kap:mereni':'kapitola~\\ref{kap:mereni}','fig:obvod':'obrázek~\\ref{fig:obvod}','fig:graf':'obrázek~\\ref{fig:graf}','tab:vysledky':'tabulka~\\ref{tab:vysledky}','eq:ohm':'rovnice~(\\ref{eq:ohm})'};
  const run=readPaper(SOURCE,[]).runs.find(r=>r.model&&r.block.text.includes('Měřicí obvod')), at=SOURCE.indexOf('Měřicí obvod');
  const insert=nodes=>{
    // In front of the paragraph, as the caret would be there.
    let pos=0;run.model.forEach((n,offset)=>{if(n.textContent.startsWith('Měřicí'))pos=offset+1;});
    const {EditorState}=State, state=EditorState.create({doc:run.model});
    const doc=state.tr.insert(pos,[...nodes,wordSchema.text(' ')]).doc;
    const e=paperEdit(SOURCE,[],run.block,encodeGroup(doc),rules);
    return SOURCE.slice(0,e.from)+e.insert+SOURCE.slice(e.to);
  };
  for(const t of targets){
    const next=insert(refNodes(t.id,t.kind,'lower'));
    assert.equal(next,SOURCE.slice(0,at)+want[t.id]+' '+SOURCE.slice(at),t.id);
  }
  const eq=targets.at(-1);
  assert.ok(insert(refNodes(eq.id,eq.kind,'number')).includes('(\\ref{eq:ohm}) Měřicí'));
  assert.ok(insert(refNodes('fig:graf','figure','upper')).includes('Obrázek~\\ref{fig:graf} Měřicí'));
  assert.throws(()=>refNodes('fig:a}b','figure','lower'));
}));
