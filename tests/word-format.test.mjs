import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState,TextSelection} from 'prosemirror-state';
import {wordSchema,encodeInline,decodeInline,fullyMarked} from '../src/word-syntax.ts';
const fullyMarkedFor=state=>({bold:fullyMarked(state,wordSchema.marks.bold),italic:fullyMarked(state,wordSchema.marks.italic)});

const {bold,italic}=wordSchema.marks;
const B=(inner=false)=>bold.create({inner}), I=(command='textit')=>italic.create({command});
const t=(text,...marks)=>wordSchema.text(text,marks);
const br=()=>wordSchema.nodes.hard_break.create();
const doc=(...inline)=>wordSchema.node('doc',null,[wordSchema.node('paragraph',null,inline)]);

test('combined bold and italic nest in either order and survive a round trip byte for byte',()=>{
  for(const source of [
    '\\textbf{\\textit{Tučná kurzíva}}',
    '\\textit{\\textbf{Obráceně}}',
    '\\textbf{a\\textit{b}}c',
    '\\textit{a\\textbf{b}c}',
    '\\textbf{\\textit{x}}\\textit{y}',
    '\\emph{důraz \\textbf{silný}} a \\textit{kurzíva}',
    'Text \\textbf{50 \\% \\& \\_} \\textit{\\#1}',
  ]){
    const decoded=decodeInline(source);
    assert.ok(decoded,source);
    assert.equal(encodeInline(decoded),source);
  }
  assert.equal(encodeInline(doc(t('Tučná kurzíva',B(),I()))),'\\textbf{\\textit{Tučná kurzíva}}');
  assert.equal(encodeInline(doc(t('a',I()),t('b',B(true),I()),t('c',I()))),'\\textit{a\\textbf{b}c}');
  // Partially overlapping ranges: bold "ab", italic "bc".
  assert.equal(encodeInline(doc(t('a',B()),t('b',B(),I()),t('c',I()))),'\\textbf{a\\textit{b}}\\textit{c}');
  // `inner` without italic is irrelevant and does not split a bold run.
  assert.equal(encodeInline(doc(t('a',B(true)),t('b',B()))),'\\textbf{ab}');
  for(const opaque of ['\\textbf{}','\\textbf{\\textit{}}','\\textbf{a}\\textbf{b}','\\textbf{\\textbf{a}}','\\emph{\\textit{a}}'])
    assert.equal(decodeInline(opaque),null,opaque);
});

test('Shift+Enter is \\newline inside the paragraph; edges, headings and marks are handled safely',()=>{
  assert.equal(encodeInline(doc(t('První'),br(),t('druhý'))),'První\\newline druhý');
  assert.equal(encodeInline(doc(t('Konec'),br())),'Konec\\newline');
  // TeX skips spaces after a control word, so a space starting the new line is written explicitly.
  assert.equal(encodeInline(doc(t('A '),br(),t(' B'))),'A \\newline \\space{}B');
  assert.equal(encodeInline(doc(t('a',B()),br(),t('b',B()))),'\\textbf{a}\\newline \\textbf{b}');
  assert.throws(()=>encodeInline(doc(br(),t('x'))),/začátku/u);
  for(const source of ['První\\newline druhý','A\\newline \\textit{b}\\newline','A \\newline \\space{}B']){
    assert.equal(encodeInline(decodeInline(source)),source);
  }
  for(const opaque of ['\\newline začátek','a\\newlinex','\\textbf{a\\newline b}','a\\\\b'])
    assert.equal(decodeInline(opaque),null,opaque);
  assert.equal(decodeInline('A\\newline B',false,false),null,'headings do not decode line breaks');
});

test('toolbar state: a style is active only if the whole selection has it',()=>{
  const state=EditorState.create({doc:doc(t('ab',B()),t('cd',B(),I()))});
  const select=(a,b)=>state.apply(state.tr.setSelection(TextSelection.create(state.doc,a,b)));
  assert.deepEqual(fullyMarkedFor(select(1,5)),{bold:true,italic:false});
  assert.deepEqual(fullyMarkedFor(select(3,5)),{bold:true,italic:true});
  assert.deepEqual(fullyMarkedFor(select(4,4)),{bold:true,italic:true});
});
