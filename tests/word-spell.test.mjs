// WORD-SPELL-001: which words of the editable text are spell checked, where they are, and what is remembered.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState} from 'prosemirror-state';
import {acceptedWord,spellWords as proseWords} from '../src/prose.ts';
import {blockLanguages,checkWords,misspelled,spellBatches,spellWords,SpellMemory} from '../src/word-spell.ts';
import {readPaper} from '../src/word-paper.ts';
import {findMatches} from '../src/word-find.ts';
import {setThesis} from '../src/word-headings.ts';
import {setPaper,wordSchema} from '../src/word-syntax.ts';
import {setImportedLists} from '../src/word-lists.ts';

const S=wordSchema;
const t=(text,...marks)=>S.text(text,marks.map(m=>S.marks[m].create()));
const para=(...nodes)=>S.node('paragraph',null,nodes);
const doc=(...blocks)=>S.node('doc',null,blocks);
const words=d=>spellWords(d).map(w=>w.word);
/** The text a found word covers in the document: what a correction would replace. */
const covered=(d,w)=>d.textBetween(w.from,w.to,'','\u25a1');

test('words of a paragraph with their places, same places as Find',()=>{
  const d=doc(para(t('Toto je moje laboratorri práce.')));
  const found=spellWords(d);
  assert.deepEqual(found.map(w=>w.word),['Toto','je','moje','laboratorri','práce']);
  const bad=found.find(w=>w.word==='laboratorri');
  assert.deepEqual({from:bad.from,to:bad.to},findMatches(d,'laboratorri')[0]);
  for(const w of found)assert.equal(covered(d,w),w.word);
});

test('a word split by formatting is one word',()=>{
  const d=doc(para(t('Na'),t('pis','bold'),t('ovací stroj, '),t('kurzí','italic'),t('va.')));
  const found=spellWords(d);
  assert.deepEqual(found.map(w=>w.word),['Napisovací','stroj','kurzíva']);
  for(const w of found)assert.equal(covered(d,w),w.word);
});

test('formulas, citations, references, footnotes and line breaks are not words and end a word',()=>{
  const d=doc(para(t('Hodnota '),S.nodes.math.create({tex:'x^2'}),t(' podle'),S.nodes.cite.create({keys:'novak2020'}),
    t(' obrázku '),S.nodes.ref.create({id:'obr:graf'}),t(' a dál'),S.nodes.footnote.create({text:'chybaa v poznámce'}),
    t('ší'),S.nodes.hard_break.create(),t('řádek')));
  assert.deepEqual(words(d),['Hodnota','podle','obrázku','dál','ší','řádek']);
});

test('monospace text and raw LaTeX pieces are skipped, also the word they touch',()=>{
  const d=doc(para(t('Funkce '),t('printf','mono'),t(' a sou'),t('bor','mono'),t('ový zápis, '),S.nodes.raw.create({source:'\\v{c}'}),
    t('ást slova a '),S.nodes.raw.create({source:'\\LaTeX'}),t(' samotný.')));
  assert.deepEqual(words(d),['Funkce','zápis','slova','samotný']);
});

test('web addresses, e-mails, file names, digits, abbreviations and one letter words are skipped',()=>{
  const d=doc(para(t('Viz https://www.tul.cz/studium nebo www.example.com, pište na jan.novak@tul.cz, soubor main.tex, '+
    'cesta C:/Users/novak/práce, verze H2O a 3D tisk, zkratky TUL, ČVUT a PDF, písmeno a i v textu, LaTeX a iPhone, '+
    'proměnná moje_hodnota, a/nebo tak.')));
  assert.deepEqual(words(d),['Viz','nebo','pište','na','soubor','cesta','verze','tisk','zkratky','písmeno','textu','proměnná','nebo','tak']);
});

test('apostrophes stay inside English words; hyphens split words',()=>{
  const d=doc(para(t('The student’s work, don\'t stop; česko-slovenský e-mail.')));
  assert.deepEqual(words(d),['The','student’s','work','don\'t','stop','česko','slovenský','mail']);
});

test('headings and list items are checked, non-breaking spaces separate words',()=>{
  const d=doc(S.node('heading',{level:1},[t('Úvood do\u00a0tématu')]),
    S.node('bullet_list',null,[S.node('list_item',null,[para(t('první položka'))]),S.node('list_item',null,[para(t('druhá'))])]));
  const found=spellWords(d);
  assert.deepEqual(found.map(w=>w.word),['Úvood','do','tématu','první','položka','druhá']);
  for(const w of found)assert.equal(covered(d,w),w.word);
});

test('combining accents stay in the word',()=>{
  const d=doc(para(t('pra\u0301ce hotova')));
  assert.deepEqual(words(d),['pra\u0301ce','hotova']);
});

test('checking only reads: the document is not changed',()=>{
  const d=doc(para(t('Některý '),t('text','bold'),t(' zůstane.')));
  const before=JSON.stringify(d.toJSON());
  spellWords(d);
  assert.equal(JSON.stringify(d.toJSON()),before);
});

test('English abstract and English keywords are checked as English, everything else as Czech',()=>{
  const paper=run=>{setThesis(true);setPaper(true);setImportedLists(true);try{return run();}finally{setThesis(false);setPaper(false);setImportedLists(false);}};
  const body='\\ThesisStart{male}\n\n\\begin{abstractCZ}\nAbstrakt práce.\n\\end{abstractCZ}\n\n\\begin{abstractEN}\nThe abstract.\n\n'+
    '\\begin{quote}\nA quoted sentence.\n\\end{quote}\n\nMore English.\n\\end{abstractEN}\n\n\\begin{keywordsEN}\nspell, check\n\\end{keywordsEN}\n\n'+
    '\\begin{keywordsCZ}\nkontrola, pravopis\n\\end{keywordsCZ}\n\nObyčejný text.';
  const source='\\documentclass[FM,BP]{tulthesis}\n\\begin{document}\n'+body+'\n\\end{document}\n';
  const p=paper(()=>readPaper(source,[]));
  const langs=blockLanguages(p.runs.map(r=>r.block.look));
  const shown=p.runs.map((r,i)=>r.model?langs[i]+':'+r.model.textContent:null).filter(Boolean);
  assert.deepEqual(shown,['cs:Abstrakt práce.','en:The abstract.','en:A quoted sentence.','en:More English.','en:spell, check','cs:kontrola, pravopis','cs:Obyčejný text.']);
  assert.deepEqual(blockLanguages([undefined,'end','end',undefined]),['cs','cs','cs','cs'],'a stray end changes nothing');
  assert.deepEqual(blockLanguages([undefined],'en'),['en']);
});

test('words are sent in batches without repeats',()=>{
  const list=Array.from({length:450},(_,i)=>'slovo'+String.fromCharCode(97+i%26)+String.fromCharCode(97+Math.floor(i/26)));
  const batches=spellBatches([...list,...list.slice(0,10)]);
  assert.deepEqual(batches.map(b=>b.length),[200,200,50]);
  assert.equal(new Set(batches.flat()).size,450);
  assert.deepEqual(spellBatches([]),[]);
});

test('answers are remembered per word and language; each word is asked about once',async()=>{
  const memory=new SpellMemory();
  const asked=[];
  const ask=async(batch,lang)=>{asked.push([lang,[...batch]]);return batch.filter(w=>w.endsWith('yy')||w==='colour');};
  const d=doc(para(t('teplotyy teplotyy voda teplotyy')));
  const found=spellWords(d);
  assert.equal(await checkWords(memory,'cs',found.map(w=>w.word),ask),true);
  assert.deepEqual(asked,[['cs',['teplotyy','voda']]]);
  assert.deepEqual(misspelled(memory,'cs',found).map(w=>[w.word,w.from]),[['teplotyy',1],['teplotyy',10],['teplotyy',24]]);
  await checkWords(memory,'cs',['voda','teplotyy'],ask);
  assert.equal(asked.length,1,'nothing new to ask');
  await checkWords(memory,'en',['colour','voda'],ask);
  assert.deepEqual(asked[1],['en',['colour','voda']],'English answers are kept apart');
  assert.equal(memory.bad('en','colour'),true);
  assert.equal(memory.bad('cs','colour'),undefined);
});

test('ignored and learned words are not marked; a failed check marks nothing and is asked again',async()=>{
  const memory=new SpellMemory();
  await checkWords(memory,'cs',['chybaa','jinaa'],async b=>b);
  memory.ignore('chybaa');
  assert.equal(memory.bad('cs','chybaa'),false);
  memory.learn('jinaa');
  assert.equal(memory.bad('cs','jinaa'),false);
  assert.equal(memory.bad('en','jinaa'),false);
  let calls=0;
  assert.equal(await checkWords(memory,'cs',['nevim'],async()=>{calls++;throw new Error('no checker');}),false);
  assert.equal(memory.bad('cs','nevim'),undefined);
  await checkWords(memory,'cs',['nevim'],async()=>{calls++;return [];});
  assert.equal(calls,2);
  assert.equal(memory.bad('cs','nevim'),false);
  memory.clear();
  assert.equal(memory.bad('cs','chybaa'),undefined);
});

// Review of WORD-SPELL-001.
test('review: an ending glued to a formula or raw LaTeX by a hyphen is not a word ($n$-tý, $x$-ová)',()=>{
  const m=tex=>S.nodes.math.create({tex});
  const d=doc(para(m('n'),t('-tý prvek a '),m('x'),t('‑ová souřadnice, '),S.nodes.raw.create({source:'\\TeX'}),t('-ový zápis, '),
    t('délka '),m('l'),t(' metru, slovo-'),m('k'),t(' a dál')));
  assert.deepEqual(words(d),['prvek','souřadnice','zápis','délka','metru','dál']);
});

test('review: the words of a long chapter are read again only where it changed, with the right places',()=>{
  const paras=Array.from({length:300},(_,i)=>para(t(`Odstavec číslo ${i} obsahuje slovo chybaa a další text.`)));
  const d=doc(...paras);
  const first=spellWords(d);
  assert.equal(first.filter(w=>w.word==='chybaa').length,300);
  // Typing in the first paragraph moves every later word; the result equals a fresh reading of the new document.
  const s=EditorState.create({doc:d});
  const typed=s.apply(s.tr.insertText('Nový úvod ',1)).doc;
  const again=spellWords(typed);
  assert.equal(typed.child(5),d.child(5),'unchanged paragraphs are the same nodes');
  for(const w of again)assert.equal(covered(typed,w),w.word);
  assert.deepEqual(again.slice(0,2).map(w=>w.word),['Nový','úvod']);
  assert.equal(again.length,first.length+2);
  // The same paragraph node in two places of one document gives two sets of places.
  const twice=doc(paras[0],paras[0]);
  const both=spellWords(twice).filter(w=>w.word==='chybaa');
  assert.equal(both.length,2);
  for(const w of both)assert.equal(covered(twice,w),'chybaa');
});

test('review: an ignored or added word is not marked at the start of a sentence either',async()=>{
  const memory=new SpellMemory();
  await checkWords(memory,'cs',['kvantil','Kvantil','Kvantily','šroubek','Šroubek'],async b=>b);
  memory.learn('kvantil');
  memory.ignore('šroubek');
  assert.equal(memory.bad('cs','Kvantil'),false);
  assert.equal(memory.bad('cs','Šroubek'),false);
  assert.equal(memory.bad('cs','Kvantily'),true,'another word stays marked');
  memory.learn('Novák');
  assert.equal(memory.bad('cs','novák'),undefined,'a capital is not taken away');
  assert.deepEqual(memory.missing('cs',['Kvantil','Šroubek','nové']),['nové']);
});

// Native run (WORD-SPELL-001): the LaTeX editor underlined the ending of "$n$-tý".
test('LaTeX editor: the ending of a formula is not a word, with the places of the others kept',()=>{
  const text='V $n$-tý den, $x$ová osa, \\(k\\)-tého kroku a 5\\,\\$ cena $a+b$ laboratorri.';
  const found=proseWords(text,'tex');
  assert.deepEqual(found.map(w=>w.word),['den','osa','kroku','cena','laboratorri']);
  for(const w of found)assert.equal(text.slice(w.from,w.to),w.word);
  // An escaped dollar is money, not a formula; Markdown and plain text know no formulas here.
  assert.deepEqual(proseWords('Platí 5 \\$-ové poplatky','tex').map(w=>w.word),['Platí','ové','poplatky']);
  assert.deepEqual(proseWords('Slovo $n$-tý','plain').map(w=>w.word),['Slovo','tý']);
});

// Native run: a word added in Word mode stayed underlined in the LaTeX editor until a restart, and the other way round.
test('words the student ignored or added are shared by both editors through one set',()=>{
  const own=new Set(), word=new SpellMemory(own);
  word.record('cs',['krigovátor','Krigovátor','hrubotisk'],['krigovátor','Krigovátor','hrubotisk']);
  word.learn('krigovátor');
  assert.equal(acceptedWord('krigovátor',own),true);
  assert.equal(acceptedWord('Krigovátor',own),true);
  assert.equal(acceptedWord('hrubotisk',own),false);
  own.add('hrubotisk'); // the LaTeX editor
  assert.equal(word.bad('cs','hrubotisk'),false);
  assert.equal(new SpellMemory().bad('cs','hrubotisk'),undefined,'another memory has its own words');
});

// Native run: in the untouched thesis template the LaTeX editor underlined "ht" and "bibintoc".
test('LaTeX editor: the placement of a float and the options of the bibliography are not words',()=>{
  const text='\\begin{table}[ht]\n\\caption{Hodnoty}\n\\end{table}\n\\begin{figure}[!htbp] Obrázek\n\\end{figure}\n\\begin{veta}[Název věty] Text.\n\\end{veta}\n\\printbibliography[title={Použitá literatura},heading=bibintoc]\nKonec';
  const found=proseWords(text,'tex');
  assert.deepEqual(found.map(w=>w.word),['Hodnoty','Obrázek','Název','věty','Text','Konec']);
  for(const w of found)assert.equal(text.slice(w.from,w.to),w.word);
});
