// WORD-REV-002: tracked changes while writing in Word mode (one paragraph, the author AK).
import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState,TextSelection} from 'prosemirror-state';
import {encodeInline,setPaper,wordSchema as S} from '../src/word-syntax.ts';
import {setThesis} from '../src/word-headings.ts';
import {glue,trackTr,trackedMarks} from '../src/word-track.ts';
import {acceptAllEdits} from '../src/word-review.ts';
// Tracking works in a paper (a thesis of the Lab or a ZIP project), as comments do.
setPaper(true);setThesis(true);

const ID='AK';
// A paragraph from pieces: a string is text, [text, ...marks] formatted text, {raw} or {fn} an atom.
const M={bold:S.marks.bold.create(),added:id=>S.marks.added.create({options:'[id='+id+']'}),note:(id,n)=>S.marks.highlight.create({options:'[id='+id+', comment={'+n+'}]'})};
const node=p=>typeof p==='string'?S.text(p):Array.isArray(p)?S.text(p[0],p.slice(1)):p.raw?S.nodes.raw.create({source:p.raw}):S.nodes.footnote.create({text:p.fn});
const state=(pieces,caret)=>{const doc=S.node('doc',null,[S.node('paragraph',null,pieces.map(node))]);const s=EditorState.create({doc});return caret===undefined?s:s.apply(s.tr.setSelection(TextSelection.create(s.doc,caret)));};
const pos=(s,text,offset=0)=>{let at=-1;s.doc.descendants((n,p)=>{if(at<0&&n.isText&&n.text.includes(text))at=p+n.text.indexOf(text)+offset;});assert.ok(at>=0,text);return at;};
/** The edit as the editor makes it, tracked; returns [source, state]. */
function edit(s,make){const tr=make(s);const t=trackTr(s,tr,ID)??tr;const next=s.apply(t);return [encodeInline(next.doc),next];}
const type=(s,text)=>edit(s,s=>s.tr.insertText(text));
const backspace=s=>edit(s,s=>s.tr.delete(s.selection.head-1,s.selection.head));
const del=s=>edit(s,s=>s.tr.delete(s.selection.head,s.selection.head+1));

test('typing is added text of the author; going on typing stays one \\added', () => {
  let s=state(['Dobrý den.']);
  s=s.apply(s.tr.setSelection(TextSelection.create(s.doc,pos(s,' den'))));
  let src;[src,s]=type(s,' milý');
  assert.equal(src,'Dobrý\\added[id=AK]{ milý} den.');
  [src,s]=type(s,'!');
  assert.equal(src,'Dobrý\\added[id=AK]{ milý!} den.');
  // Deleting inside one's own insertion is just an edit.
  [src,s]=backspace(s);
  assert.equal(src,'Dobrý\\added[id=AK]{ milý} den.');
});

test('Backspace makes a deletion, more Backspace joins it, the caret stays before it', () => {
  let s=state(['Jedna dva tři.']);
  s=s.apply(s.tr.setSelection(TextSelection.create(s.doc,pos(s,' tři'))));
  let src;
  for(const want of ['Jedna dv\\deleted[id=AK]{a} tři.','Jedna d\\deleted[id=AK]{va} tři.','Jedna \\deleted[id=AK]{dva} tři.'])[src,s]=backspace(s),assert.equal(src,want);
  assert.equal(s.selection.head,pos(s,'Jedna ',6));
  // Delete forwards: the next node is the deletion itself, so the caret steps over it; the next Delete joins it.
  [src,s]=del(s);
  assert.equal(src,'Jedna \\deleted[id=AK]{dva} tři.');
  [src,s]=del(s);
  assert.equal(src,'Jedna \\deleted[id=AK]{dva\\space{}}tři.');
});

test('replacing a selection: the old text deleted, the new added; formats are kept around the deletion', () => {
  let s=state(['Je to ',['velmi dobré',M.bold],' řešení.']);
  const a=pos(s,'dobré'),b=a+'dobré'.length;
  s=s.apply(s.tr.setSelection(TextSelection.create(s.doc,a,b)));
  const [src]=edit(s,s=>s.tr.insertText('skvělé'));
  // The addition stays outermost (word-syntax.ts), so it can be edited and accepted after the page is read again.
  assert.equal(src,'Je to \\textbf{velmi \\deleted[id=AK]{dobré}}\\added[id=AK]{\\textbf{skvělé}} řešení.');
});

test('a paste in one paragraph is added; accepting all leaves the new text only', () => {
  const s=state(['Text.'],5);
  const doc=S.node('doc',null,[S.node('paragraph',null,[S.text(' Vložený text')])]);
  const [src]=edit(s,s=>s.tr.replaceSelection(doc.slice(1,doc.content.size-1)));
  assert.equal(src,'Text\\added[id=AK]{ Vložený text}.');
  const edits=acceptAllEdits(src);
  assert.equal(edits.length,1);
  assert.equal(src.slice(0,edits[0].from)+edits[0].insert+src.slice(edits[0].to),'Text Vložený text.');
});

test('comments, other changes and objects are refused with a reason; a deletion of anyone is stepped over', () => {
  const s=state(['Ahoj ',['světe',M.note('XY','pozor')],' a ',{raw:'\\deleted[id=XY]{staré}'},' ',{fn:'pozn'},' konec.']);
  const inside=s.apply(s.tr.setSelection(TextSelection.create(s.doc,pos(s,'svě',2))));
  assert.throws(()=>trackTr(inside,inside.tr.insertText('x'),ID),/komentářem/u);
  assert.throws(()=>trackTr(s,s.tr.delete(pos(s,'svě',1),pos(s,'svě',2)),ID),/komentářem/u);
  const fn=pos(s,' konec');
  assert.throws(()=>trackTr(s,s.tr.delete(fn-1,fn),ID),/Citaci, odkaz, poznámku/u);
  const across=pos(s,' a ',1);
  assert.throws(()=>trackTr(s,s.tr.delete(across,across+4),ID),/přes komentář nebo jinou změnu/u);
  let t=state(['a ',{raw:'\\deleted[id=XY]{b}'},' c']);
  const c=pos(t,' c');
  t=t.apply(t.tr.setSelection(TextSelection.create(t.doc,c)));
  const step=trackTr(t,t.tr.delete(c-1,c),ID);
  assert.equal(step.docChanged,false);
  assert.equal(step.selection.head,c-1);
  // Inside another author's addition the new text is one's own; it does not swallow the other's mark.
  let o=state([['abcd',M.added('XY')]]);
  o=o.apply(o.tr.setSelection(TextSelection.create(o.doc,3)));
  assert.equal(type(o,'Z')[0],'\\added[id=XY]{ab}\\added[id=AK]{Z}\\added[id=XY]{cd}');
});

test('a composition (dead key, IME) starts with the added mark; inside the own insertion nothing changes', () => {
  const s=state(['Ano.'],4);
  const marks=trackedMarks(s,ID);
  assert.equal(marks.length,1);
  assert.equal(marks[0].attrs.options,'[id=AK]');
  assert.equal(trackedMarks(state([['Ano',M.added('AK')],'.'],3),ID),null);
  assert.equal(trackedMarks(state([['Ano',M.note('XY','x')],'.'],2),ID),'refuse');
});

test('review fixes: a control word never swallows the next letters, line breaks and pasted changes are refused', () => {
  assert.equal(glue('\\LaTeX','x'),'\\LaTeX{}x');
  assert.equal(glue('ab','cd'),'abcd');
  assert.equal(glue('\\LaTeX',' x'),'\\LaTeX x');
  const br=S.nodes.hard_break.create();
  let s=S.node('doc',null,[S.node('paragraph',null,[S.text('a'),br,S.text('b')])]);
  let st=EditorState.create({doc:s});
  assert.throws(()=>trackTr(st,st.tr.delete(2,3),ID),/Zalomení řádku/u);
  st=state(['Text.'],5);
  const pasted=S.node('doc',null,[S.node('paragraph',null,[S.text('x'),br,S.text('y')])]);
  assert.throws(()=>trackTr(st,st.tr.replaceSelection(pasted.slice(1,pasted.content.size-1)),ID),/víc řádků/u);
  const withChange=S.node('doc',null,[S.node('paragraph',null,[S.nodes.raw.create({source:'\\deleted[id=XY]{z}'})])]);
  assert.throws(()=>trackTr(st,st.tr.replaceSelection(withChange.slice(1,withChange.content.size-1)),ID),/komentář nebo sledovanou změnu/u);
});
