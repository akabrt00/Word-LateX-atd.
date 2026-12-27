// WORD-WYSIWYG-001: where a caret beside a formula on lines of its own needs an empty picture to stand at.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EditorState,NodeSelection,TextSelection} from 'prosemirror-state';
import {lineless} from '../src/word-compose.ts';
import {BLANK_LINE,wordSchema as S} from '../src/word-syntax.ts';

const raw=source=>S.nodes.raw.create({source}), F=raw('\\[ y = 1 \\]'), FIG=raw('\\begin{figure}[H]x\\end{figure}'), FLOAT=raw('\\begin{figure}[ht]x\\end{figure}'), PAGE=raw('\\newpage'), SPACE=raw('\\vspace{2mm}'), BLANK=raw(BLANK_LINE), MATH=S.nodes.math.create({tex:'x'}), BREAK=S.nodes.hard_break.create(), text=S.text('slovo');
// What the page draws on lines of its own: a formula and a figure with [H]; one LaTeX places stands in the margin.
const own=node=>node===F||node===FIG;
/** The caret after the first `n` pieces of a paragraph; `to`: a selection up to there, null: the next piece is chosen. */
const at=(pieces,n,to=n)=>{const doc=S.node('doc',null,[S.node('paragraph',null,pieces)]), pos=k=>1+pieces.slice(0,k).reduce((size,node)=>size+node.nodeSize,0);return lineless(EditorState.create({doc,selection:to===null?NodeSelection.create(doc,pos(n)):TextSelection.create(doc,pos(n),pos(to))}),own);};

test('behind a formula or a figure without a line there the caret gets one',()=>{
  for(const own of [F,FIG]){
    assert.equal(at([text,own],2),'behind');assert.equal(at([own,F],1),'behind');assert.equal(at([own,BLANK,text],1),'behind');
    assert.equal(at([own,text],0),'before');assert.equal(at([BLANK,own],1),'before');assert.equal(at([text,BREAK,own],2),'before');
  }
});
test('beside a text or a piece in the line the line is there',()=>{
  for(const next of [text,MATH,SPACE,BREAK])assert.equal(at([text,F,next],2),null);
  for(const last of [text,MATH,SPACE])assert.equal(at([last,F,text],1),null);
  assert.equal(at([text,MATH],1),null);assert.equal(at([F,text,F],1),null);
});
test('what stands in the margin takes no place in the line',()=>{
  for(const aside of [FLOAT,PAGE]){
    assert.equal(at([text,F,aside,text],2),'in');assert.equal(at([text,F,aside],2),'in');assert.equal(at([text,aside,F],2),'in');
    assert.equal(at([F,aside,F],1,null),'behind');assert.equal(at([F,text],0,null),null);
    assert.equal(at([F,aside,F],1),'behind');assert.equal(at([F,aside,PAGE,F],1),'behind');
  }
});
test('letters composed over a formula are written at the start of the selection, so it is held as a caret is',()=>{
  assert.equal(at([F,text],0,1),'before');assert.equal(at([F,text],1,0),'before');assert.equal(at([text,F],1,2),null);assert.equal(at([F,F],1,2),'behind');
});
