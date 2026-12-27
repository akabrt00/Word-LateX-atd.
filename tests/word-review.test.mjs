// WORD-REV-001: comments and tracked changes (`changes` package) in Word mode.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState,TextSelection,NodeSelection} from 'prosemirror-state';
import {applyTransaction} from '../src/document-core.ts';
import {paperPatch,readPaper,readRules} from '../src/word-paper.ts';
import {encodeGroup} from '../src/word-structure.ts';
import {setThesis} from '../src/word-headings.ts';
import {setPaper,wordSchema} from '../src/word-syntax.ts';
import {setImportedLists} from '../src/word-lists.ts';
import {acceptAllEdits,changesSetup,checkNote,commentSource,graphicsSetup,highlightOptions,optionsInfo,preambleTexts,reviewAtom,reviewId,reviewOptionsOk,shownNote} from '../src/word-review.ts';
import {commentTr,resolveReview,reviewAt} from '../src/word-review-edit.ts';

const paper=run=>{setThesis(true);setPaper(true);setImportedLists(true);try{return run();}finally{setThesis(false);setPaper(false);setImportedLists(false);}};
const wrap=body=>'\\documentclass[FM,BP]{tulthesis}\n\\usepackage{changes}\n\\begin{document}\n'+body+'\n\\end{document}\n';
const read=body=>{const source=wrap(body);return {source,...readPaper(source,[])};};
const texts=p=>p.runs.filter(r=>r.model);
const at=(doc,text,offset=0)=>{let pos=-1;doc.descendants((n,p)=>{if(pos<0&&n.isText&&n.text.includes(text))pos=p+n.text.indexOf(text)+offset;});assert.ok(pos>=0,text);return pos;};
/** One transaction on the n-th text, written back as the paragraph patch; returns the new source. */
function change(source,p,n,make){
  const {block,model}=texts(p)[n];
  const state=make.selection?EditorState.create({doc:model,selection:make.selection(model)}):EditorState.create({doc:model});
  const tr=make(state);
  const next=state.apply(tr);
  const patch=paperPatch(block,encodeGroup(next.doc),readRules(source,[]));
  return applyTransaction(source,{base:source,edits:[patch]});
}
const caret=(text,offset=0)=>doc=>TextSelection.create(doc,at(doc,text,offset));
const pick=(text)=>doc=>{const a=at(doc,text);return TextSelection.create(doc,a,a+text.length);};
const marksOf=doc=>{const out=[];doc.descendants(n=>{if(n.isText)for(const m of n.marks)out.push(m.type.name+':'+(m.attrs.options??''));});return out;};

test('options, notes and atoms are read exactly',()=>{
  assert.ok(reviewOptionsOk('')&&reviewOptionsOk('[id=AK]')&&reviewOptionsOk('[id=AK, comment={a {b} c}]'));
  for(const bad of ['[id=AK','[a}{b]','[a\nb]','[a%b]','[a]b]','[a\\\\%b]'])assert.ok(!reviewOptionsOk(bad),bad);
  assert.ok(reviewOptionsOk('[comment={50 \\% x}]'));
  assert.deepEqual(optionsInfo('[id=AK, comment={pozn\\%ka}]'),{id:'AK',note:'pozn\\%ka'});
  assert.equal(shownNote('pozn\\%ka'),'pozn%ka');
  assert.deepEqual(reviewAtom('\\deleted[id=AK]{staré}'),{kind:'deleted',id:'AK',note:null,body:'staré',old:null});
  assert.deepEqual(reviewAtom('\\replaced{nové}{staré}'),{kind:'replaced',id:null,note:null,body:'nové',old:'staré'});
  assert.equal(reviewAtom('\\comment[id=AK]{text}').note,'text');
  for(const no of ['\\deleted{a} x','\\added{a}','\\deleted{a','x\\comment{a}'])assert.equal(reviewAtom(no),null,no);
  assert.equal(reviewId('Adéla Zkušební'),'AZ');
  assert.equal(highlightOptions('AK','50 % & {x}'),'[id=AK, comment={50 \\% \\& \\{x\\}}]');
  assert.equal(commentSource('AK','a_b'),'\\comment[id=AK]{a\\_b}');
  assert.equal(checkNote('  '),'Napište text komentáře.');
  assert.equal(checkNote('ok'),null);
});

test('a paragraph with comments and changes is text with marks and atoms, read back byte for byte',()=>paper(()=>{
  const body='Text \\added[id=AK]{nové \\textbf{tučné}} a \\highlight[id=AK, comment={pozn}]{zvýrazněno} \\deleted[id=AK]{staré} \\replaced[id=AK]{n}{o} \\comment[id=AK]{k}.';
  const p=read(body);
  const [{model,block}]=texts(p);
  assert.equal(encodeGroup(model),block.layout.n);
  assert.equal(block.layout.pieces.join(''),block.anchor.expected);
  assert.deepEqual([...new Set(marksOf(model))].sort(),['added:[id=AK]','bold:','highlight:[id=AK, comment={pozn}]']);
  const atoms=[];model.descendants(n=>{if(n.type===wordSchema.nodes.raw)atoms.push(reviewAtom(n.attrs.source)?.kind);});
  assert.deepEqual(atoms,['deleted','replaced','comment']);
  // Typing inside an addition changes only that word.
  const out=change(p.source,p,0,state=>state.tr.insertText('novější',at(state.doc,'nové'),at(state.doc,'nové')+4));
  assert.equal(out,p.source.replace('{nové ','{novější '));
}));

test('a review command in a heading, inside a format or with odd options stays protected as before',()=>paper(()=>{
  for(const body of ['\\section{Nadpis \\added{x}}\nText.','Text \\textbf{a \\added{b}} c.','Text \\added[id=AK{b} c.','Text \\added{} c.']){
    const p=read(body);
    for(const {model} of texts(p))assert.ok(!marksOf(model).some(m=>/^(added|highlight)/.test(m)),body);
  }
}));

test('accepting and rejecting changes the source only at the change',()=>paper(()=>{
  const p=read('A \\added[id=AK]{nové} B \\deleted[id=AK]{staré} C \\replaced[id=AK]{n \\textit{i}}{o} D \\comment[id=AK]{k} E \\highlight[id=AK, comment={p}]{h} F.');
  const run=(selection,accept)=>{
    const make=state=>resolveReview(state,reviewAt(state),accept);make.selection=selection;
    return change(p.source,p,0,make);
  };
  const atom=kind=>doc=>{let pos=-1;doc.descendants((n,q)=>{if(pos<0&&n.type===wordSchema.nodes.raw&&reviewAtom(n.attrs.source)?.kind===kind)pos=q;});return NodeSelection.create(doc,pos);};
  assert.equal(run(caret('nové',2),true),p.source.replace('\\added[id=AK]{nové}','nové'));
  assert.equal(run(caret('nové',2),false),p.source.replace('\\added[id=AK]{nové}',''));
  assert.equal(run(atom('deleted'),true),p.source.replace('\\deleted[id=AK]{staré}',''));
  assert.equal(run(atom('deleted'),false),p.source.replace('\\deleted[id=AK]{staré}','staré'));
  assert.equal(run(atom('replaced'),true),p.source.replace('\\replaced[id=AK]{n \\textit{i}}{o}','n \\textit{i}'));
  assert.equal(run(atom('replaced'),false),p.source.replace('\\replaced[id=AK]{n \\textit{i}}{o}','o'));
  assert.equal(run(atom('comment'),true),p.source.replace('\\comment[id=AK]{k}',''));
  assert.equal(run(caret('h',1),true),p.source.replace('\\highlight[id=AK, comment={p}]{h}','h'));
  // A caret right after an atom finds it too.
  const after=doc=>{let pos=-1;doc.descendants((n,q)=>{if(pos<0&&n.type===wordSchema.nodes.raw&&reviewAtom(n.attrs.source)?.kind==='deleted')pos=q+1;});return TextSelection.create(doc,pos);};
  assert.equal(run(after,true),p.source.replace('\\deleted[id=AK]{staré}',''));
  // Nothing at the caret.
  const state=EditorState.create({doc:texts(p)[0].model,selection:caret('B')(texts(p)[0].model)});
  assert.equal(reviewAt(state),null);
}));

test('a change with LaTeX the page cannot show is left to LaTeX mode',()=>paper(()=>{
  const p=read('A \\deleted[id=AK]{\\vlastni{x} y} B.');
  const model=texts(p)[0].model;
  let pos=-1;model.descendants((n,q)=>{if(pos<0&&n.type===wordSchema.nodes.raw)pos=q;});
  const state=EditorState.create({doc:model,selection:NodeSelection.create(model,pos)});
  assert.throws(()=>resolveReview(state,reviewAt(state),false),/LaTeX režimu/);
  assert.ok(resolveReview(state,reviewAt(state),true));
}));

test('a new comment wraps the selection (whole formats) or stands at the caret; resolving it gives the bytes back',()=>paper(()=>{
  const p=read('Jedna věta s \\textbf{tučným slovem} a dál.');
  const make=(sel,note='Ověřit 50 %')=>{const f=state=>commentTr(state,'AK',note);f.selection=sel;return f;};
  assert.equal(change(p.source,p,0,make(pick('věta'))),p.source.replace('věta','\\highlight[id=AK, comment={Ověřit 50 \\%}]{věta}'));
  // Half of a bold word: the whole bold command is taken in.
  assert.equal(change(p.source,p,0,make(pick('tučným'))),p.source.replace('\\textbf{tučným slovem}','\\highlight[id=AK, comment={Ověřit 50 \\%}]{\\textbf{tučným slovem}}'));
  assert.equal(change(p.source,p,0,make(caret('a dál'))),p.source.replace(' a dál',' \\comment[id=AK]{Ověřit 50 \\%}a dál'));
  const added=change(p.source,p,0,make(pick('věta')));
  const again=readPaper(added,[]);
  const undo=state=>{const found=reviewAt(state);return resolveReview(state,found,true);};
  undo.selection=caret('věta',1);
  assert.equal(change(added,again,0,undo),p.source);
}));

test('a comment is refused in a heading, across atoms and over another comment',()=>paper(()=>{
  const p=read('\\section{Nadpis}\nText \\cite{x} dál \\highlight[id=AK, comment={a}]{zde} konec.');
  const [heading,text]=texts(p).length===2?texts(p):[texts(p)[0],texts(p)[0]];
  const doc=text.model;
  const throwsWith=(sel,re)=>assert.throws(()=>commentTr(EditorState.create({doc,selection:sel(doc)}),'AK','x'),re);
  throwsWith(d=>TextSelection.create(d,at(d,'Text'),at(d,'dál')+3),/citací/);
  throwsWith(caret('zde',1),/komentář je/);
  throwsWith(d=>TextSelection.create(d,at(d,'dál'),at(d,'konec')),/změna nebo komentář/);
  const h=heading.model;
  let hpos=-1;h.descendants((n,q)=>{if(hpos<0&&n.isText&&n.text.includes('Nadpis'))hpos=q+1;});
  if(h.firstChild.type===wordSchema.nodes.heading)assert.throws(()=>commentTr(EditorState.create({doc:h,selection:TextSelection.create(h,hpos)}),'AK','x'),/nadpis/i);
}));

test('the preamble gets the package and the author once, as whole lines, in the file\'s line ends',()=>{
  const thesis='% úvod \\begin{document}\n\\documentclass[BP]{tulthesis}\n\\input{nastaveni/balicky}\n\\input{nastaveni/udaje}\n\n\\begin{document}\nText.\n\\end{document}\n';
  const edit=changesSetup(thesis,'AK','Adam Kábrt');
  const out=thesis.slice(0,edit.from)+edit.insert+thesis.slice(edit.to);
  assert.equal(out,thesis.replace('\\input{nastaveni/udaje}\n','\\input{nastaveni/udaje}\n\\usepackage{changes}\n\\definechangesauthor[name={Adam Kábrt}, color='+'orange'.replace('orange',/color=(\w+)/.exec(edit.insert)[1])+']{AK}\n'));
  assert.equal(changesSetup(out,'AK','Adam Kábrt'),null);
  // Another author: only the author line, right after the package.
  const second=changesSetup(out,'JN','Jan Novák');
  assert.equal(second.insert.split('\n').length,2);
  assert.ok(out.slice(0,second.from).endsWith('\\usepackage{changes}\n'));
  // CRLF stays CRLF; a package list with changes counts; a commented one does not.
  const crlf=thesis.replace(/\n/g,'\r\n');
  assert.ok(/^\\usepackage\{changes\}\r\n\\definechangesauthor.*\r\n$/.test(changesSetup(crlf,'AK','A K').insert));
  assert.equal(changesSetup('\\documentclass{article}\n\\usepackage[final]{xcolor,changes}\n\\definechangesauthor{AK}\n\\begin{document}\n','AK','x'),null);
  const commented=changesSetup('\\documentclass{article}\n% \\usepackage{changes}\n\\usepackage{graphicx}\n\\begin{document}\n','AK','x');
  assert.ok(commented.insert.startsWith('\\usepackage{changes}\n'));
  assert.equal(commented.from,'\\documentclass{article}\n% \\usepackage{changes}\n\\usepackage{graphicx}\n'.length);
  // No package line: before \begin{document}.
  const bare='\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n';
  assert.equal(changesSetup(bare,'AK','x').from,'\\documentclass{article}\n'.length);
  assert.throws(()=>changesSetup('Kapitola bez preambule.','AK','x'),/begin\{document\}/);
  assert.throws(()=>changesSetup(bare,'A-K','x'),/písmena/);
  assert.match(changesSetup(bare,'AK','50 % {x}').insert,/name=\{50 \\% \\\{x\\\}\}/);
});

test('a file the preamble reads may load changes and define its authors: LaTeX takes neither twice',()=>{
  const main='\\documentclass[BP]{tulthesis}\n\\input{nastaveni/balicky}\n\\input{nastaveni/udaje}\n\n\\begin{document}\n\\input{kapitoly/uvod}\n\\end{document}\n', put=(edit,source=main)=>source.slice(0,edit.from)+edit.insert+source.slice(edit.to);
  const author='\\definechangesauthor[name={Jan Test}, color=teal]{JT}\n', packages='\\usepackage{amsmath}\n\\usepackage{changes}\n'+author;
  const files=(balicky,uvod='Text.')=>[{rel:'nastaveni/balicky.tex',text:balicky},{rel:'nastaveni/udaje.tex',text:'% udaje\n'},{rel:'kapitoly/uvod.tex',text:uvod}], others=(...x)=>preambleTexts(main,files(...x),[...files(...x).map(f=>f.text),main]);
  assert.deepEqual(others(packages),[packages,'% udaje\n']);
  assert.equal(changesSetup(main,'JT','Jan Test',others(packages)),null);
  assert.equal(changesSetup(main,'JT','Jan Test',others(packages.replace(/\n/g,'\r\n'))),null);
  // The author under several lines, in another file of the preamble that the first one reads.
  assert.equal(changesSetup(main,'JT','Jan Test',preambleTexts(main,[...files('\\usepackage{changes}\n\\input{nastaveni/autori}\n'),{rel:'nastaveni/autori.tex',text:'\\definechangesauthor[\n  name={Jan Test}, % já\n  color=teal\n]{JT}\n'}])),null);
  // Only the author is missing: it stands behind the last file the preamble reads, never without the package before it.
  const only=changesSetup(main,'JT','Jan Test',others('\\usepackage{changes}\n'));
  assert.equal(put(only),main.replace('{nastaveni/udaje}\n','{nastaveni/udaje}\n'+only.insert));assert.match(only.insert,/^\\definechangesauthor\[name=\{Jan Test\}, color=\w+\]\{JT\}\n$/);
  const turned=main.replace('\\input{nastaveni/balicky}\n\\input{nastaveni/udaje}\n','\\usepackage{xcolor}\n\\input{nastaveni/udaje}\n\\input nastaveni/balicky\n');
  assert.ok(put(changesSetup(turned,'JT','Jan Test',preambleTexts(turned,files('\\usepackage{changes}\n'))),turned).includes('\\input nastaveni/balicky\n\\definechangesauthor'));
  // A line behind % does not count, nor does an example in a chapter or a file nothing reads.
  const both=changesSetup(main,'JT','Jan Test',[]);assert.match(both.insert,/^\\usepackage\{changes\}\n\\definechangesauthor/);
  for(const texts of [others(packages.replace(/^/gmu,'% ')),others('\\usepackage{amsmath} % \\usepackage{changes}\n'),others('',packages),preambleTexts(main,[...files(''),{rel:'stare/balicky.tex',text:packages}]),preambleTexts(main.replace('\\input{nastaveni/balicky}','% \\input{nastaveni/balicky}'),files(packages))])
    assert.equal(changesSetup(main,'JT','Jan Test',texts)?.insert,both.insert);
  // A package of the project; it has no name on the page.
  const own=main.replace('\\input{nastaveni/udaje}','\\usepackage{vlastni}'), sty='\\ProvidesPackage{vlastni}\n\\RequirePackage[final]{changes}\n';
  assert.match(changesSetup(own,'JT','Jan Test',preambleTexts(own,files(''),['',sty])).insert,/^\\definechangesauthor/);
  // The same initials of somebody else.
  assert.equal(reviewId('Jana Tichá',[main,...others(packages)].join('\n')),'JT2');
  // In the main file a command goes over several lines too.
  const wide='\\documentclass{article}\n\\usepackage[\n  margin=2cm\n]{geometry}\n\\begin{document}\n\\end{document}\n';
  assert.ok(put(changesSetup(wide,'JT','x'),wide).includes(']{geometry}\n\\usepackage{changes}\n'));
  assert.equal(changesSetup(wide.replace('{geometry}','{changes}\n\\definechangesauthor[\n  color=red\n]{JT}'),'JT','x'),null);
});

test('the first picture brings graphicx to a main file without it, once and as a whole line',()=>{
  const blank='\\documentclass[a4paper,12pt]{article}\n\\usepackage[T1]{fontenc}\n\\usepackage[czech]{babel}\n% \\usepackage{graphicx}\n\n\\begin{document}\nText.\n\\end{document}\n';
  const edit=graphicsSetup(blank), out=blank.slice(0,edit.from)+edit.insert+blank.slice(edit.to);
  assert.equal(out,blank.replace('{babel}\n','{babel}\n\\usepackage{graphicx}\n'));
  assert.equal(graphicsSetup(out),null);
  // CRLF stays CRLF; without a package line it stands before \begin{document}.
  assert.equal(graphicsSetup(blank.replace(/\n/g,'\r\n')).insert,'\\usepackage{graphicx}\r\n');
  const bare='\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n';
  assert.equal(graphicsSetup(bare).from,'\\documentclass{article}\n'.length);
  // Loaded already: in a list, by another package, by the class, or by the project's own style.
  const with_=line=>bare.replace('\\begin',()=>line+'\n\\begin');
  for(const line of ['\\usepackage[draft]{xcolor, graphicx}','\\usepackage{tikz}','\\usepackage{pdfpages}'])assert.equal(graphicsSetup(with_(line)),null,line);
  assert.ok(graphicsSetup(with_('\\usepackage{graphics}')),'graphics alone does not know width=');
  assert.equal(graphicsSetup(bare.replace('{article}','[BP]{tulthesis}')),null);
  assert.equal(graphicsSetup(with_('\\usepackage{tul-semestralni}'),['\\ProvidesPackage{tul-semestralni}\n\\RequirePackage{graphicx}\n']),null);
  assert.ok(graphicsSetup(with_('\\usepackage{vlastni}'),['\\ProvidesPackage{vlastni}\n% \\RequirePackage{graphicx}\n']));
  // A chapter has no preamble.
  assert.equal(graphicsSetup('Kapitola bez preambule.'),null);
});

test('accept all changes every tracked change, also inside a highlight, and leaves comments and the preamble',()=>{
  const source='\\documentclass{article}\n\\usepackage{changes}\n\\begin{document}\nA \\added[id=AK]{n} B \\deleted{d} C \\replaced{x}{y} \\highlight[comment={p}]{h \\added{i}} \\comment{k} % \\added{z}\n\\end{document}\n';
  const edits=acceptAllEdits(source);
  const out=applyTransaction(source,{base:source,edits});
  assert.equal(out,source.replace('\\added[id=AK]{n}','n').replace(' \\deleted{d}',' ').replace('\\replaced{x}{y}','x').replace('{h \\added{i}}','{h i}'));
  assert.ok(out.includes('\\comment{k}')&&out.includes('% \\added{z}'));
  assert.deepEqual(acceptAllEdits('Kapitola bez změn.'),[]);
  assert.equal(acceptAllEdits('Kapitola \\added{a}.').length,1);
});

test('accept all leaves verbatim, \\verb and changes crossing a % comment for LaTeX mode',()=>{
  const v=wrap('\\begin{verbatim}\n\\replaced{a}{b}\n\\end{verbatim}\n\\verb|\\deleted{x}| a \\added{y}');
  const e=acceptAllEdits(v);
  assert.equal(e.length,1);assert.equal(e[0].expected,'\\added{y}');assert.equal(e[0].insert,'y');
  assert.deepEqual(acceptAllEdits(wrap('\\added{a % pozn. }\n b} c')),[]);
  assert.deepEqual(acceptAllEdits(wrap('a \\\\% \\added{x}')),[]);
  assert.equal(acceptAllEdits(wrap('50 \\% \\added{x}')).length,1);
});

test('author ids drop accents and get a number when the main file has the same id for another name',()=>{
  assert.equal(reviewId('Čeněk Šťastný'),'CS');
  const main=wrap('x').replace('\\usepackage{changes}\n','\\usepackage{changes}\n\\definechangesauthor[name={Adam Kabrhel}, color=red]{AK}\n');
  assert.equal(reviewId('Adam Kabrhel',main),'AK');
  assert.equal(reviewId('Anna Kozlová',main),'AK2');
  assert.equal(changesSetup(main,'AK','Adam Kabrhel'),null);
  assert.match(changesSetup(main,'AK2','Anna Kozlová').insert,/\{AK2\}/);
  const odd=wrap('x').replace('\\usepackage{changes}\n','\\usepackage{changes}\n\\definechangesauthor[name={A]B}, color=red]{AB}\n');
  assert.equal(changesSetup(odd,'AB','A]B'),null);
});
