// WORD-DOCX-001: the one \input line a Word import adds to the main file.
import test from 'node:test';
import assert from 'node:assert/strict';
import {inputEdit} from '../src/docx-insert.ts';

const apply=(s,e)=>s.slice(0,e.from)+e.insert+s.slice(e.to);

test('before \\printbibliography, else \\appendix, else \\end{document}; comments are skipped', () => {
  const thesis='\\documentclass{tulthesis}\n\\begin{document}\n\\input{kapitoly/uvod}\n% \\printbibliography\n\\printbibliography\n\\appendix\n\\end{document}\n';
  const e=inputEdit(thesis,'kapitoly/z-wordu.tex');
  assert.equal(e.before,'\\printbibliography');
  assert.equal(apply(thesis,e),thesis.replace('\\printbibliography\n\\appendix','\\input{kapitoly/z-wordu}\n\\printbibliography\n\\appendix'));
  const noBib='\\begin{document}\nText\n\\appendix\nA\n\\end{document}';
  assert.equal(apply(noBib,inputEdit(noBib,'kapitoly/z-wordu-2.tex')),'\\begin{document}\nText\n\\input{kapitoly/z-wordu-2}\n\\appendix\nA\n\\end{document}');
  const plain='\\begin{document}\r\nText\r\n\\end{document}\r\n';
  assert.equal(apply(plain,inputEdit(plain,'kapitoly/z-wordu.tex')),'\\begin{document}\r\nText\r\n\\input{kapitoly/z-wordu}\r\n\\end{document}\r\n');
});

test('already there: nothing; no document or an odd name: a reason', () => {
  assert.equal(inputEdit('\\begin{document}\n\\input{kapitoly/z-wordu}\n\\end{document}','kapitoly/z-wordu.tex'),null);
  assert.equal(inputEdit('\\begin{document}\n\\include{kapitoly/z-wordu}\n\\end{document}','kapitoly/z-wordu.tex'),null);
  assert.match(inputEdit('\\section{x}','kapitoly/z-wordu.tex'),/begin\{document\}/u);
  assert.match(inputEdit('\\begin{document}\nx','kapitoly/z-wordu.tex'),/end\{document\}/u);
  assert.match(inputEdit('\\begin{document}\n\\end{document}','kapitoly/z wordu.tex'),/bezpečně/u);
  // \printbibliography in the preamble does not count.
  const pre='\\printbibliography\n\\begin{document}\nx\n\\end{document}';
  assert.equal(inputEdit(pre,'k.tex').before,'\\end{document}');
});
