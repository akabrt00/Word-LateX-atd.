// WORD-HINT-001: the refusal codes of Word mode read as an explanation with a way on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wordRefusal, wordTemplate } from '../src/word-support.ts';

test('each refusal code has its own explanation; other errors stay as they are', () => {
  const semester = wordRefusal('WORD_UNSUPPORTED:template:tul-semester');
  assert.equal(semester.kind, 'template');
  assert.match(semester.title, /^Semestrální práce TUL se zatím píše jen v LaTeX režimu$/u);
  assert.match(semester.text, /Semestrální práci, Prezentaci a Prázdný dokument/u);
  assert.match(wordRefusal('WORD_UNSUPPORTED:template:tul-poster').title, /^Akademický poster TUL se zatím píše jen v LaTeX režimu$/u);
  assert.match(wordRefusal('Error: WORD_UNSUPPORTED:template:neco-noveho').title, /^Tato šablona/u);
  assert.equal(wordRefusal('WORD_UNSUPPORTED:outside').kind, 'outside');
  assert.match(wordRefusal('WORD_UNSUPPORTED:outside').text, /složce dokumentů Labu/u);
  assert.equal(wordRefusal('WORD_UNSUPPORTED:other').kind, 'other');
  assert.match(wordRefusal('WORD_UNSUPPORTED:other').text, /ZIPu/u);
  for (const other of ['Konflikt: zdroj se změnil na disku.', 'WORD_UNSUPPORTED:template:<b>', 'x WORD_UNSUPPORTED:other', ''])
    assert.equal(wordRefusal(other), null, other);
  for (const kind of ['template:blank', 'outside', 'other']) assert.match(wordRefusal('WORD_UNSUPPORTED:' + kind).short, /^Jen LaTeX: /u);
  assert.ok(wordTemplate('tul-thesis') && wordTemplate('tul-semester') && wordTemplate('blank'));
  // WORD-SLIDES-001: the presentation opens in Word mode; the poster stays LaTeX only.
  assert.ok(wordTemplate('tul-presentation') && !wordTemplate('tul-poster') && !wordTemplate('neco-noveho'));
});
