import { test } from "node:test";
import assert from "node:assert/strict";
import { authorColor, changesFinal, preambleEdits, preambleParts, preambleReads, untrackableReason } from "../src/trackmarkup.ts";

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

// tracking-docx-10: whole lines only, in the file's own line ends, and a commented line doesn't count
const lineEnds = (text) => ({ lone: /\r(?!\n)|(?<!\r)\n/.test(text), crlf: text.includes("\r\n") });
const linesOf = (text) => text.split(/\r?\n/);
for (const [name, main] of [
  ["CRLF without the package", "\\documentclass{report}\r\n\\usepackage{graphicx}\r\n\\begin{document}\r\nText.\r\n\\end{document}\r\n"],
  ["CRLF with the package", "\\documentclass{report}\r\n\\usepackage{changes}\r\n\\begin{document}\r\nText.\r\n\\end{document}\r\n"],
  ["a commented package line", "\\documentclass{report}\n% \\usepackage{changes}\n\\usepackage{graphicx}\n\\begin{document}\nText.\n\\end{document}\n"],
  ["a note after the package", "\\documentclass{report}\n\\usepackage{changes} % revize\n\\begin{document}\nText.\n\\end{document}\n"],
  ["a note right after the package", "\\documentclass{report}\n\\usepackage{changes}% revize\n\\begin{document}\nText.\n\\end{document}\n"],
]) {
  test(`the preamble for the marks keeps every line as it was: ${name}`, () => {
    const out = apply(main, preambleEdits(main, "AK", "Adam Kabr", undefined));
    assert.equal(lineEnds(out).lone && lineEnds(main).crlf, false, JSON.stringify(out));
    if (lineEnds(main).crlf) assert.doesNotMatch(out, /\r(?!\n)|(?<!\r)\n/);
    const added = linesOf(out).filter((l) => !linesOf(main).includes(l));
    assert.equal(linesOf(out).length, linesOf(main).length + added.length, "original lines unchanged");
    const live = linesOf(out).map((l) => l.replace(/(^|[^\\])%.*$/, "$1"));
    assert.ok(live.some((l) => /\\usepackage(\[[^\]]*\])?\{changes\}/.test(l)), "an active \\usepackage{changes}");
    assert.ok(live.some((l) => /^\\definechangesauthor\[name=\{Adam Kabr\}, color=\w+\]\{AK\}$/.test(l)), "an active author line");
    assert.deepEqual(preambleEdits(out, "AK", "Adam Kabr", undefined), [], "a second call adds nothing");
  });
}

test("hiding the marks in the PDF changes only the package's options; a name with TeX characters is escaped", () => {
  const main = "\\documentclass{report}\r\n\\usepackage[markup=underlined]{changes}\r\n\\definechangesauthor{AK}\r\n\\begin{document}\r\n\\end{document}\r\n";
  const hidden = apply(main, preambleEdits(main, "AK", "x", true));
  assert.equal(hidden, main.replace("[markup=underlined]", "[final,markup=underlined]"));
  assert.equal(apply(hidden, preambleEdits(hidden, "AK", "x", false)), main);
  const named = apply(paper, preambleEdits(paper, "JN", "Jan 50% & Novák", false));
  assert.match(named, /\\definechangesauthor\[name=\{Jan 50\\% \\& Novák\}/);
});

test("what a file of the preamble declares is not written into the main file again", () => {
  const main = "\\documentclass{report}\n\\input{nastaveni/balicky}\n% \\input{stare}\n\\usepackage{vlastni, amsmath}\n\\begin{document}\n\\input{kapitola}\n\\end{document}\n", files = { "nastaveni/balicky.tex": "\\usepackage{changes}\n\\input nastaveni/autori\n", "nastaveni/autori.tex": "\\definechangesauthor{AK}\n% \\definechangesauthor{JN}\n", "kapitola.tex": "\\definechangesauthor{JN}" };
  assert.deepEqual(preambleReads(main), ["nastaveni/balicky.tex", "vlastni.sty", "amsmath.sty"]);
  const parts = preambleParts(main, (name) => files[name] ?? null);
  assert.deepEqual(parts, [files["nastaveni/balicky.tex"], files["nastaveni/autori.tex"]]);
  assert.deepEqual(preambleEdits(main, "AK", "Adam", undefined, parts), []);
  assert.equal(apply(main, preambleEdits(main, "JN", "Jan", undefined, parts)), main.replace("amsmath}\n", `amsmath}\n\\definechangesauthor[name={Jan}, color=${authorColor("JN")}]{JN}\n`));
  // Hiding the marks is an option of the package: it cannot be set from the main file, and a second line of the package would be a clash.
  assert.equal(changesFinal(apply(main, preambleEdits(main, "AK", "Adam", true, parts))), null);
});

// Review of the package: the package over several lines or in a list was not seen (loaded twice: an option clash),
// a line went inside the options of a package written over several lines, or before \documentclass.
test("the preamble for the marks sees the package over several lines or in a list, and adds lines only after whole commands", () => {
  const multi = "\\documentclass{report}\n\\usepackage[\n  markup=underlined\n]{changes}\n\\begin{document}\n\\end{document}\n";
  const author = apply(multi, preambleEdits(multi, "AK", "Adam", undefined));
  assert.equal(author, multi.replace("]{changes}\n", "]{changes}\n\\definechangesauthor[name={Adam}, color=" + authorColor("AK") + "]{AK}\n"));
  const hidden = apply(author, preambleEdits(author, "AK", "Adam", true));
  assert.equal(hidden, author.replace("[\n", "[final,\n"));
  assert.equal(changesFinal(hidden), true);
  assert.equal(apply(hidden, preambleEdits(hidden, "AK", "Adam", false)), author);
  const list = "\\documentclass{report}\n\\usepackage{xcolor,changes}\n\\definechangesauthor{AK}\n\\begin{document}\n\\end{document}\n";
  assert.deepEqual(preambleEdits(list, "AK", "Adam", undefined), []);
  assert.equal(changesFinal(list), false);
  const geometry = "\\documentclass{report}\r\n\\usepackage[\r\n  margin=2cm\r\n]{geometry}\r\n\\begin{document}\r\n\\end{document}\r\n";
  const out = apply(geometry, preambleEdits(geometry, "AK", "Adam", undefined));
  assert.match(out, /\]\{geometry\}\r\n\\setlength\{\\marginparwidth\}\{2cm\}\r\n\\usepackage\{changes\}\r\n\\definechangesauthor/);
  const oneLine = "\\documentclass{article}\\begin{document}x\\end{document}";
  const one = apply(oneLine, preambleEdits(oneLine, "AK", "Adam", undefined));
  assert.ok(one.startsWith("\\documentclass{article}\n\\setlength"), one);
  assert.match(one, /\{AK\}\n\\begin\{document\}x/);
});
