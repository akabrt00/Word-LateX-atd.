import test from 'node:test';
import assert from 'node:assert/strict';
import {pickPaper} from '../src/paper.ts';

const L=s=>s.replaceAll('@',String.fromCharCode(92)); // '@' stands for a backslash
const pick=(...files)=>pickPaper(files.map(([file,text])=>({file,text:L(text)})));

test('in the TUL template from Overleaf the thesis is opened, not the letterhead',()=>{
  assert.equal(pick(['hlavickovy-papir.tex','@documentclass[a4paper,foot]{article}'],['manual-tul.tex','@documentclass{article}'],
    ['manual-tulthesis.tex','@documentclass[FM,BP]{tulthesis}\n% @documentclass[EN]{tulthesis}']),'manual-tulthesis.tex');
});

test('otherwise the first document, as before',()=>{
  assert.equal(pick(['kapitola.tex','@section{A}'],['b.tex','@documentclass{article}'],['c.tex','@documentclass{book}']),'b.tex');
  assert.equal(pick(['a.tex','% @documentclass{tulthesis}\n@documentclass{article}'],['b.tex','@documentclass{book}']),'a.tex');
  assert.equal(pick(['a.tex','@section{A}']),null);
  assert.equal(pick(),null);
});
