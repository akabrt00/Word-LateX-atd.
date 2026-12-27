// WORD-SPELL-001 step 2: a correction is one narrow transaction; marks follow edits; the status bar tells the truth.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState,TextSelection} from 'prosemirror-state';
import {ReplaceStep} from 'prosemirror-transform';
import {changedPart,correctionTr,shiftWords,spellLabel,wordAt,MISSING_NOTE} from '../src/word-spell-edit.ts';
import {spellWords,misspelled,SpellMemory,checkWords} from '../src/word-spell.ts';
import {encodeGroup} from '../src/word-structure.ts';
import {encodeInline,setPaper,wordSchema as S} from '../src/word-syntax.ts';
import {setThesis} from '../src/word-headings.ts';
import {setImportedLists} from '../src/word-lists.ts';
import {paperEdit,readPaper,readRules} from '../src/word-paper.ts';
import {applyTransaction} from '../src/document-core.ts';
import {trackTr} from '../src/word-track.ts';
import {keepEndings} from '../src/line-endings.ts';

const t=(text,...marks)=>S.text(text,marks.map(m=>S.marks[m].create()));
const para=(...nodes)=>S.node('paragraph',null,nodes);
const doc=(...blocks)=>S.node('doc',null,blocks);
const hitOf=(d,word)=>spellWords(d).find(w=>w.word===word);
const apply=(s,tr)=>s.apply(tr).doc;

test('only the differing letters change; an accent stays with its letter',()=>{
  assert.deepEqual(changedPart('laboratorri','laboratoři'),{start:8,end:10,insert:'ř'});
  assert.deepEqual(changedPart('teplotyy','teploty'),{start:7,end:8,insert:''});
  assert.deepEqual(changedPart('Nejlepši','Nejlepší'),{start:7,end:8,insert:'í'});
  // A combining accent is never cut from its letter.
  assert.deepEqual(changedPart('pra\u0301ce','práce'),{start:2,end:4,insert:'á'});
  assert.deepEqual(changedPart('pa\u0301','pa'),{start:1,end:3,insert:'a'});
  // Same word: nothing to replace.
  const same=changedPart('slovo','slovo');
  assert.equal(same.end-same.start,0);
});

test('a correction is one replace step over the word, keeps its formatting and puts the caret after it',()=>{
  const d=doc(para(t('Výsledek '),t('laboratorri','bold'),t(' práce.')));
  const s=EditorState.create({doc:d});
  const tr=correctionTr(s,hitOf(d,'laboratorri'),'laboratoři',false);
  assert.equal(typeof tr,'object');
  assert.equal(tr.steps.length,1);
  assert.ok(tr.steps[0] instanceof ReplaceStep);
  assert.equal(tr.getMeta('uiEvent'),'spell','its own undo step, not a format');
  assert.equal(tr.getMeta('labFormat'),undefined,'tracked changes still see it');
  const next=apply(s,tr);
  assert.equal(encodeInline(next),'Výsledek \\textbf{laboratoři} práce.');
  assert.equal(s.apply(tr).selection.head,hitOf(next,'laboratoři').to);
});

test('a word split by formatting keeps the formatting of the letters that stay',()=>{
  const d=doc(para(t('Na'),t('pis','bold'),t('ovací stroj.')));
  const s=EditorState.create({doc:d});
  const next=apply(s,correctionTr(s,hitOf(d,'Napisovací'),'Napisovačí',false));
  assert.equal(encodeInline(next),'Na\\textbf{pis}ovačí stroj.');
});

test('with tracked changes the whole word is replaced and the tracker marks it like typing',()=>{
  setPaper(true);setThesis(true);
  try{
    const d=doc(para(t('Měření teplotyy vody.')));
    const s=EditorState.create({doc:d});
    const tr=correctionTr(s,hitOf(d,'teplotyy'),'teploty',true);
    assert.equal(tr.steps.length,1);
    const tracked=trackTr(s,tr,'AK');
    assert.equal(tracked.getMeta('uiEvent'),'spell','the tracker keeps it one step');
    assert.equal(encodeInline(s.apply(tracked).doc),'Měření \\deleted[id=AK]{teplotyy}\\added[id=AK]{teploty} vody.');
  }finally{setPaper(false);setThesis(false);}
});

test('a word that changed meanwhile is not corrected',()=>{
  const d=doc(para(t('Toto je chybaa.')));
  const s=EditorState.create({doc:d});
  const hit=hitOf(d,'chybaa');
  const typed=s.apply(s.tr.insertText('X',hit.from+2));
  assert.match(correctionTr(typed,hit,'chyba',false),/změnilo/u);
  assert.match(correctionTr(s,{...hit,to:999},'chyba',false),/změnilo/u);
  assert.match(correctionTr(s,hit,'chy\nba',false),/nejde/u);
  assert.match(correctionTr(s,hit,'chybaa',false),/už/u);
});

test('a two-word suggestion is written as typed',()=>{
  const d=doc(para(t('Je to naprostý nesmyslpřece.')));
  const s=EditorState.create({doc:d});
  assert.equal(encodeInline(apply(s,correctionTr(s,hitOf(d,'nesmyslpřece'),'nesmysl přece',false))),'Je to naprostý nesmysl přece.');
});

test('marks follow an edit: before it they stay, after it they move, what it touches waits for the next check',()=>{
  const d=doc(para(t('Úvod.')),para(t('chybaa jedna, chybab dvě, chybac tři.')));
  const s=EditorState.create({doc:d});
  const bad=spellWords(d).filter(w=>w.word.startsWith('chyb'));
  assert.equal(bad.length,3);
  // Typing inside the second word.
  const typed=s.apply(s.tr.insertText('XX',bad[1].from+3)).doc;
  const kept=shiftWords(bad,d,typed);
  assert.deepEqual(kept.map(w=>w.word),['chybaa','chybac']);
  for(const w of kept)assert.equal(typed.textBetween(w.from,w.to),w.word);
  // Typing right after a word changes that word too.
  const after=s.apply(s.tr.insertText('x',bad[0].to)).doc;
  assert.deepEqual(shiftWords(bad,d,after).map(w=>w.word),['chybab','chybac']);
  // Text typed in the paragraph before moves all of them.
  const moved=s.apply(s.tr.insertText(' Nový text',5)).doc;
  const all=shiftWords(bad,d,moved);
  assert.equal(all.length,3);
  for(const w of all)assert.equal(moved.textBetween(w.from,w.to),w.word);
  assert.deepEqual(shiftWords(bad,d,d),bad);
});

test('the word under the pointer',()=>{
  const words=[{word:'aa',from:1,to:3},{word:'bb',from:5,to:7}];
  assert.equal(wordAt(words,1).word,'aa');
  assert.equal(wordAt(words,3).word,'aa');
  assert.equal(wordAt(words,4),null);
  assert.equal(wordAt(words,6).word,'bb');
});

test('the status bar says Czech and whether the text is checked',()=>{
  assert.equal(spellLabel('on').text,'Čeština');
  assert.match(spellLabel('off').text,/vypnutá/u);
  assert.match(spellLabel('missing').text,/bez kontroly/u);
  assert.match(spellLabel('missing').title,/Windows/u);
  assert.equal(spellLabel('unknown').text,'Čeština');
  assert.match(MISSING_NOTE,/nepodtrhává/u);
  for(const s of ['on','off','missing','unknown'])assert.doesNotMatch(spellLabel(s).text+spellLabel(s).title,/LaTeX|\\/u);
});

test('in a thesis, checking leaves the source alone and a correction changes exactly the word, comments stay',async()=>{
  setThesis(true);setPaper(true);setImportedLists(true);
  try{
    const body='\\chapter{Úvod}\nPrvní odstavec s chybaa v textu.\n% TODO: doplnit zdroj k tvrzení\n% poznámka vedoucího\n\n'+
      'Druhý odstavec s \\textbf{laboratorri} měřením.\n\n%%%% 02 — METODIKA\n\nTřetí odstavec bez chyb.';
    const source='\\documentclass[FM,BP]{tulthesis}\n\\begin{document}\n'+body+'\n\\end{document}\n';
    const rules=readRules(source,[]), paper=readPaper(source,[]);
    const run=paper.runs.find(r=>r.model&&r.model.textContent.includes('laboratorri'));
    const before=source;
    // Checking: words, answers, marks. Nothing here writes.
    const memory=new SpellMemory();
    const words=spellWords(run.model);
    await checkWords(memory,'cs',words.map(w=>w.word),async b=>b.filter(w=>/aa$|rri$/u.test(w)));
    const bad=misspelled(memory,'cs',words);
    assert.deepEqual(bad.map(w=>w.word).sort(),['chybaa','laboratorri'].filter(w=>run.model.textContent.includes(w)).sort());
    assert.equal(source,before);
    // The correction goes through the same paper edit as typing; only the letters of the word differ in the file.
    const s=EditorState.create({doc:run.model});
    const next=s.apply(correctionTr(s,bad.find(w=>w.word==='laboratorri'),'laboratoři',false)).doc;
    const edit=paperEdit(source,[],run.block,encodeGroup(next),rules);
    const out=applyTransaction(source,{base:source,edits:[edit]});
    assert.equal(out,source.replace('laboratorri','laboratoři'));
    assert.ok(edit.to-edit.from<source.length/2,'a narrow patch, not the whole file');
  }finally{setThesis(false);setPaper(false);setImportedLists(false);}
});

test('review: a correction in a CRLF file with a BOM changes only the word; line endings and the BOM stay',()=>{
  setThesis(true);setPaper(true);setImportedLists(true);
  try{
    const body='\\chapter{Úvod}\nPrvní odstavec s chybaa v textu.\n% poznámka vedoucího\n\nDruhý odstavec s \\textbf{laboratorri} měřením.\n\nTřetí odstavec.';
    const disk='\ufeff'+('\\documentclass[FM,BP]{tulthesis}\n\\begin{document}\n'+body+'\n\\end{document}\n').replace(/\n/g,'\r\n');
    // The editor holds the text with LF; the file gets its own line endings back when saved (line-endings.ts).
    const source=disk.replace(/\r\n/g,'\n');
    const rules=readRules(source,[]), paper=readPaper(source,[]);
    const run=paper.runs.find(r=>r.model&&r.model.textContent.includes('laboratorri'));
    const s=EditorState.create({doc:run.model});
    const hit=spellWords(run.model).find(w=>w.word==='laboratorri');
    const next=s.apply(correctionTr(s,hit,'laboratoři',false)).doc;
    const out=applyTransaction(source,{base:source,edits:[paperEdit(source,[],run.block,encodeGroup(next),rules)]});
    assert.equal(keepEndings(disk,out),disk.replace('laboratorri','laboratoři'));
  }finally{setThesis(false);setPaper(false);setImportedLists(false);}
});
