import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wordSchema,encodeInline,decodeInline,inlinePatch} from '../src/word-syntax.ts';
import {applyTransaction} from '../src/document-core.ts';
test('exact one-block TeX escapes and Unicode',()=>{
  const text=' Čeština 🧪 é #$%&_{}^~\\ ';
  const doc=wordSchema.node('doc',null,[wordSchema.node('paragraph',null,[wordSchema.text(text)])]);
  const source=encodeInline(doc,true);
  assert.equal(source,'\\space{}Čeština 🧪 é \\#\\$\\%\\&\\_\\{\\}\\textasciicircum{}\\textasciitilde{}\\textbackslash{}\\space{}');
  assert.equal(decodeInline(source,true).textContent,text);
});
test('flat marks preserve original token spelling',()=>{
  const s='A \\emph{B} \\textbf{C}';
  assert.equal(encodeInline(decodeInline(s)),s);
  // Since WORD-MVP-003 bold and italic nest; the same command twice, a third level or a split group do not.
  for(const opaque of ['\\textbf{\\textbf{B}}','\\textit{\\emph{B}}','\\textbf{\\textit{\\textbf{B}}}','\\ref{X}','raw%comment','\\textbf{A}\\textbf{B}']){
    assert.equal(decodeInline(opaque),null);
  }
  assert.equal(encodeInline(decodeInline('\\mbox{}',true),true),'\\mbox{}');
});
test('patch keeps surrogate pairs intact and rejects stale text',()=>{
  const start='% before\r\n', before='A🧪b é', after='A🧫b é', suffix='\r\n% after';
  const base='\uFEFF'+start+before+suffix;
  const edit=inlinePatch(1+start.length,before,after);
  assert.equal(edit.expected,'🧪');
  assert.equal(applyTransaction(base,{base,edits:[edit]}),'\uFEFF'+start+after+suffix);
  assert.throws(()=>applyTransaction(base+'x',{base,edits:[edit]}));
});
