import test from 'node:test';
import assert from 'node:assert/strict';
import { fromVisual, mathOk } from '../src/word-objects.ts';

// ACADEMIC-001
test('what the visual equation editor writes is kept in commands every template knows', () => {
  assert.equal(fromVisual(String.raw` \mleft(\frac{a}{b}\mright) `), String.raw`\left(\frac{a}{b}\right)`);
  assert.equal(fromVisual(String.raw`\mleftarrow`), String.raw`\mleftarrow`);
  assert.ok(mathOk(fromVisual(String.raw`\sum_{i=1}^{n}x_i^{2}\cdot\sqrt{\alpha}`)));
  assert.ok(!mathOk(String.raw`\frac{#?}{b}`), 'an empty box of the visual editor is refused');
});
