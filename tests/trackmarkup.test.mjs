import { test } from "node:test";
import assert from "node:assert/strict";
import { authorColor, preambleEdits, untrackableReason } from "../src/trackmarkup.ts";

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

const apply = (doc, edits) => [...edits].sort((a, b) => b[0] - a[0]).reduce((d, [at, text, len]) => d.slice(0, at) + text + d.slice(at + len), doc);
const paper = "\\documentclass{report}\n\\usepackage[a4paper,right=25mm]{geometry}\n\\begin{document}\nText.\n\\end{document}\n";

test("turning tracking on widens the margin note column before loading changes, once", () => {
  const out = apply(paper, preambleEdits(paper, "TT", "Test Tester", false));
  assert.match(out, /\\usepackage\[a4paper,right=25mm\]\{geometry\}\n\\setlength\{\\marginparwidth\}\{2cm\}\n\\usepackage\{changes\}\n\\definechangesauthor\[name=\{Test Tester\}, color=\w+\]\{TT\}\n\\begin\{document\}/);
  assert.deepEqual(preambleEdits(out, "TT", "Test Tester", false), []);
  const own = paper.replace("\\begin{document}", "\\setlength{\\marginparwidth}{3cm}\n\\begin{document}");
  assert.doesNotMatch(apply(own, preambleEdits(own, "TT", "Test Tester", false)), /\{2cm\}/);
});

test("author colours are dark enough for white paper", () => {
  for (const id of ["TT", "Me", "AK", "GK", "JN", "PD", "X1", "ZZ", "AB", "CD"]) {
    assert.ok(!["orange", "cyan", "yellow", "lime", "pink"].includes(authorColor(id)), id);
  }
});
