import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState,TextSelection} from 'prosemirror-state';
import {wordSchema,encodeInline,decodeInline,fullyMarked,MAX_MARKS} from '../src/word-syntax.ts';
import {encodeGroup} from '../src/word-structure.ts';
import {richPaste} from '../src/word-paste.ts';
import {findMatches} from '../src/word-find.ts';

// WORD-RIBBON-001: formats of the Home tab, their LaTeX form, paste mapping and find.
const M=wordSchema.marks;
const t=(text,...marks)=>wordSchema.text(text,marks.map(m=>typeof m==='string'?M[m].create():m));
const doc=(...inline)=>wordSchema.node('doc',null,[wordSchema.node('paragraph',null,inline)]);

test('each Home tab format writes one LaTeX text command and reads back byte for byte',()=>{
  const cases={underline:'\\underline{x}',sup:'\\textsuperscript{x}',sub:'\\textsubscript{x}',smallcaps:'\\textsc{x}',mono:'\\texttt{x}'};
  for(const [mark,source] of Object.entries(cases)){
    assert.equal(encodeInline(doc(t('x',mark))),source);
    const decoded=decodeInline(source);
    assert.ok(decoded,source);
    assert.ok(M[mark].isInSet(decoded.firstChild.firstChild.marks),mark);
    assert.equal(encodeInline(decoded),source);
  }
});

test('combined formats nest in canonical order and round-trip; bold/italic order from WORD-MVP-003 is kept',()=>{
  assert.equal(encodeInline(doc(t('m',M.sup.create(),'bold'))),'\\textbf{\\textsuperscript{m}}');
  assert.equal(encodeInline(doc(t('E = mc',  ),t('2','sup'))),'E = mc\\textsuperscript{2}');
  assert.equal(encodeInline(doc(t('H'),t('2','sub'),t('O'))),'H\\textsubscript{2}O');
  assert.equal(encodeInline(doc(t('a','bold','italic','smallcaps','underline'))),'\\textbf{\\textit{\\textsc{\\underline{a}}}}');
  for(const source of [
    '\\textbf{\\textit{\\textsc{\\underline{a}}}}',
    '\\textit{\\textbf{obráceně}} \\texttt{kód}',
    'Jednotka m\\textsuperscript{2} a CO\\textsubscript{2}',
    '\\textsc{Kapitálky \\textbf{a} tučně}',
    '\\textbf{a\\underline{b}}\\underline{c}',
    '\\texttt{50 \\% \\& \\_}',
  ]){
    const decoded=decodeInline(source);
    assert.ok(decoded,source);
    assert.equal(encodeInline(decoded),source);
  }
});

test('non-canonical, repeated, conflicting or too deep formats stay protected',()=>{
  for(const source of [
    '\\underline{\\textbf{x}}',              // canonical order is bold outside
    '\\texttt{\\textsc{x}}',
    '\\textsuperscript{\\textsubscript{x}}', // excluded pair
    '\\textsc{\\textsc{x}}',
    '\\textbf{\\textit{\\textsc{\\texttt{\\underline{x}}}}}', // five formats
    '\\textsuperscript{}',
    '\\underline{a\\newline b}',
    '\\textsuperscript{x',
    '\\textcolor{red}{x}',
  ])assert.equal(decodeInline(source),null,source);
  assert.throws(()=>encodeInline(doc(t('x','bold','italic','smallcaps','mono','underline'))),/nejvýše/u);
  assert.equal(MAX_MARKS,4);
});

test('superscript and subscript exclude each other in the editor; the toolbar state follows the selection',()=>{
  let state=EditorState.create({doc:doc(t('x2'))});
  state=state.apply(state.tr.addMark(2,3,M.sup.create()));
  state=state.apply(state.tr.addMark(2,3,M.sub.create()));
  const marks=state.doc.firstChild.child(1).marks.map(m=>m.type.name);
  assert.deepEqual(marks,['sub']);
  assert.equal(encodeInline(state.doc),'x\\textsubscript{2}');
  state=state.apply(state.tr.setSelection(TextSelection.create(state.doc,2,3)));
  assert.equal(fullyMarked(state,M.sub),true);
  assert.equal(fullyMarked(state,M.sup),false);
});

// Minimal element tree for richPaste (the app uses DOMParser).
const el=(name,attrs,...children)=>({nodeType:1,nodeName:name.toUpperCase(),nodeValue:null,
  childNodes:children.map(c=>typeof c==='string'?{nodeType:3,nodeName:'#text',nodeValue:c,childNodes:[]}:c),
  getAttribute:n=>attrs?.[n]??null});
const latex=r=>encodeGroup(wordSchema.node('doc',null,r.blocks));

test('paste: HTML tags and Word inline CSS map to the new formats; strike-through is reported',()=>{
  const html=el('body',null,el('p',null,
    'm',el('sup',null,'2'),' H',el('sub',null,'2'),'O ',el('u',null,'pod'),' ',el('code',null,'kód'),' ',
    el('span',{style:'font-variant:small-caps'},'Kap'),' ',el('span',{style:'vertical-align:super'},'3'),' ',
    el('span',{style:'text-decoration:underline'},'W'),' ',el('span',{style:"font-family:'Courier New'"},'tt'),' ',
    el('s',null,'pryč')));
  const result=richPaste(html);
  assert.equal(latex(result),
    'm\\textsuperscript{2} H\\textsubscript{2}O \\underline{pod} \\texttt{kód} \\textsc{Kap} \\textsuperscript{3} \\underline{W} \\texttt{tt} pryč');
  assert.deepEqual(result.simplified,['přeškrtnutí']);
});

test('find: case-insensitive, across formatting, never across a line break or block',()=>{
  const d=wordSchema.node('doc',null,[
    wordSchema.node('heading',{level:1},[wordSchema.text('Úvod')]),
    wordSchema.node('paragraph',null,[t('Přes'),t('nost','bold'),t(' měření, přesnost'),wordSchema.nodes.hard_break.create(),t('úvod')]),
  ]);
  const hits=findMatches(d,'PŘESNOST');
  assert.equal(hits.length,2);
  assert.equal(d.textBetween(hits[0].from,hits[0].to),'Přesnost');
  assert.equal(findMatches(d,'úvod').length,2);
  assert.equal(findMatches(d,'přesnost úvod').length,0);
  assert.deepEqual(findMatches(d,''),[]);
});
