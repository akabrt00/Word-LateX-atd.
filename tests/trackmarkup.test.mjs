import { test } from "node:test";
import assert from "node:assert/strict";
import { untrackableReason } from "../src/trackmarkup.ts";

test("ordinary text, escapes and Czech letters can go inside a change mark", () => {
  assert.equal(untrackableReason("ďťňě "), null);
  assert.equal(untrackableReason("50\\,\\% a \\textbf{tučně}"), null);
  assert.equal(untrackableReason("jeden řádek\ndruhý řádek"), null);
  assert.equal(untrackableReason("\\cite{novak2020}"), null);
});

test("the line a Word import adds to main.tex is never wrapped in \\added (manual test 2026-12-08)", () => {
  assert.equal(untrackableReason("\\input{kapitoly/z-wordu}\n"), "structure");
  assert.equal(untrackableReason("\\include{kapitoly/z-wordu}"), "structure");
});

test("paragraph breaks, environments and headings are blocks, not tracked text", () => {
  assert.equal(untrackableReason("odstavec\n\ndalší"), "paragraph");
  assert.equal(untrackableReason("odstavec\r\n  \r\ndalší"), "paragraph");
  assert.equal(untrackableReason("\\begin{table}\\end{table}"), "structure");
  assert.equal(untrackableReason("\\section{Úvod}"), "structure");
  assert.equal(untrackableReason("\\item bod"), "structure");
  // a command that only starts like one of them is fine
  assert.equal(untrackableReason("\\itemsep"), null);
  assert.equal(untrackableReason("\\inputencoding"), null);
});

test("an unescaped % or unbalanced braces would break the mark", () => {
  assert.equal(untrackableReason("50%"), "comment");
  assert.equal(untrackableReason("konec řádku\\\\% komentář"), "comment");
  assert.equal(untrackableReason("50\\%"), null);
  assert.equal(untrackableReason("\\textbf{nedokončené"), "braces");
  assert.equal(untrackableReason("navíc}"), "braces");
  assert.equal(untrackableReason("\\{ ok \\}"), null);
});
