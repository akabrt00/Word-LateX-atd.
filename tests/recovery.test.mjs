import test from 'node:test';
import assert from 'node:assert/strict';
import { draftMessage, draftOffer, draftTime } from '../src/recovery-logic.ts';

// RECOVERY-001
const draft = (content, revision = 'r1') => ({ root: 'C:/p', rel: 'kapitoly/uvod.tex', revision, savedAt: 0, content });

test('a kept draft is offered only when it differs from the file', () => {
  assert.equal(draftOffer(null, 'text', 'r1'), 'none');
  assert.equal(draftOffer(draft('text'), 'text', 'r1'), 'same');
  assert.equal(draftOffer(draft('text navíc'), 'text', 'r1'), 'offer');
  assert.equal(draftOffer(draft('text navíc', 'r0'), 'text', 'r1'), 'changed');
  assert.equal(draftOffer(draft('', 'r1'), 'text', 'r1'), 'offer'); // deleting everything is a change too
});

test('the time of a draft reads like a person would say it', () => {
  const now = new Date(2026, 11, 10, 9, 0);
  const at = (d) => Math.floor(d.getTime() / 1000);
  assert.equal(draftTime(at(new Date(2026, 11, 10, 8, 5)), now), 'dnes 8:05');
  assert.equal(draftTime(at(new Date(2026, 11, 9, 23, 41)), now), 'včera 23:41');
  assert.equal(draftTime(at(new Date(2026, 11, 7, 14, 30)), now), '7. 12. 2026 14:30');
});

test('the recovery bar names the file and warns when the disk changed too', () => {
  const now = new Date(2026, 11, 10, 9, 0);
  const savedAt = Math.floor(new Date(2026, 11, 10, 8, 30).getTime() / 1000);
  const plain = draftMessage('kapitoly/uvod.tex', savedAt, 'offer', now);
  assert.match(plain, /V souboru uvod\.tex zůstaly neuložené změny \(dnes 8:30\)/);
  assert.doesNotMatch(plain, /na disku/);
  assert.match(draftMessage('main.tex', savedAt, 'changed', now), /změnil i na disku/);
});
