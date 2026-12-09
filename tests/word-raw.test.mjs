import test from 'node:test';
import assert from 'node:assert/strict';
import {rawPresentation,stripComments} from '../src/word-raw.ts';

// WORD-COMPILE-001: presentation of protected LaTeX blocks in Word mode (source is never changed).
test('comment-only blocks are hidden, escaped percent is text',()=>{
  assert.equal(rawPresentation('% Čeština: Příliš žluťoučký kůň.').kind,'comment');
  assert.equal(rawPresentation('  % a\n%b\n').kind,'comment');
  assert.equal(stripComments('50 \\% hotovo % poznámka'),'50 \\% hotovo');
  assert.equal(rawPresentation('50 \\% hotovo').kind,'chip');
});

test('page breaks become a Konec stránky line',()=>{
  for(const s of ['\\newpage','\\clearpage','\\newpage % další kapitola','\\pagebreak[4]','\\clearpage\n\\newpage'])
    assert.deepEqual(rawPresentation(s),{kind:'pagebreak',label:'Konec stránky'},s);
  assert.equal(rawPresentation('\\newpage text').kind,'chip');
});

test('other protected LaTeX gets a readable label',()=>{
  const cases={
    '\\begin{tabular}{ll} a & b \\end{tabular}':'tabulka',
    '\\begin{equation} E=mc^2 \\end{equation}':'rovnice',
    '\\[ a^2 \\]':'rovnice',
    '\\noindent\\includegraphics[angle=15]{grid.png}':'obrázek',
    '\\begin{lstlisting}x\\end{lstlisting}':'výpis kódu',
    '\\input{kapitola2}':'vložený soubor',
    '\\vspace{1cm}':'LaTeX prvek',
  };
  for(const [source,label] of Object.entries(cases))assert.deepEqual(rawPresentation(source),{kind:'chip',label},source);
});
