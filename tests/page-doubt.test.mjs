// WORD-WYSIWYG-001: which protected LaTeX moves the numbers of the headings and notes behind it.
import test from "node:test";
import assert from "node:assert/strict";
import { doubtOf, ownCounting } from "../src/page-doubt.ts";

const plain = ownCounting([], false), of = (text, own = plain, chapters = false) => doubtOf(text, own, chapters);

test("a heading Word mode cannot read is counted by its level", () => {
  for (const text of ["\\section\n{Čtvrtý}", "{\\section{Šestý}}", "\\begin{sloppypar}\n\\section{Sedmý}\nText\n\\end{sloppypar}", "\\section{Osmý\\\\ na dva řádky}", "\\ifx\\a\\b\\section{X}\\fi"])
    assert.deepEqual(of(text), { heading: 1, notes: 0 }, text);
  assert.deepEqual(of("{\\subsection{A}}"), { heading: 2, notes: 0 });
  assert.deepEqual(of("{\\section{A}}", plain, true), { heading: 2, notes: 0 });
  assert.deepEqual(of("{\\subsection{A}\\chapter{B}}", plain, true), { heading: 1, notes: 0 });
  assert.equal(of("{\\section*{A}}"), null);
  assert.deepEqual(of("\\setcounter{section}{4}"), { heading: 1, notes: 0 });
  assert.equal(of("\\setcounter{page}{4}"), null);
});
test("marks of notes are counted, texts of notes are not", () => {
  assert.deepEqual(of("\\parbox{5cm}{Text\\footnotemark{} a \\footnote{X}}\\footnotetext{Y}"), { heading: 0, notes: 2 });
  assert.equal(of("Text\\footnotemark[3]"), null);
  assert.equal(of("\\footnotesize Text"), null);
  assert.equal(of("\\setcounter{footnote}{0}").notes, Infinity);
});
test("a file that was not opened may count anything, a drawing nothing", () => {
  assert.deepEqual(of("\\input{cast}"), { heading: 1, notes: Infinity });
  assert.deepEqual(of("\\include{kapitoly/uvod.tex}"), { heading: 1, notes: Infinity });
  assert.equal(of("\\begin{figure}\n\\input{graf}\n\\end{figure}"), null);
  assert.equal(of("\\input{graf.pgf}"), null);
});
test("commands of the author count what is in them, their definitions nothing", () => {
  const own = ownCounting(["\\newcommand{\\oddil}[1]{\\section{#1}}\n\\newcommand*\\dalsi[2][x]{\\oddil{#2}}\n\\def\\pozn#1{\\footnote{#1}}\n\\newcommand{\\firma}{TUL}\n\\newenvironment{cast}{\\section{A}}{}\n\\newcommand{\\TitulniStrana}{\\section{Titul}}"], false);
  assert.deepEqual([...own.keys()].sort(), ["\\dalsi", "\\oddil", "\\pozn", "cast"]);
  assert.deepEqual(of("\\oddil{Metodika}", own), { heading: 1, notes: 0 });
  assert.deepEqual(of("\\dalsi{Metodika}", own), { heading: 1, notes: 0 });
  assert.deepEqual(of("\\begin{cast}x\\end{cast}", own), { heading: 1, notes: 0 });
  assert.deepEqual(of("\\pozn{X} a \\firma", own), { heading: 0, notes: 1 });
  assert.equal(of("\\newcommand{\\oddil}[1]{\\section{#1}}", own), null);
  assert.equal(of("\\TitulniStrana", own), null);
  assert.equal(of("\\newcommand{\\x}{\\section{A}}\n\\begin{document}\n\\maketitle", own), null);
});
