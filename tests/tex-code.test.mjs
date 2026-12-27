// WORD-WYSIWYG-001: code inside a sentence, as compiled PDFs of both templates print it (TeX Live 2025).
import test from "node:test";
import assert from "node:assert/strict";
import { codeAt, codeVersion, setCode, uprightQuotes } from "../src/tex-code.ts";
import { breakParagraph } from "../src/tex-break.ts";

const paper = (set, more = "") => `\\documentclass[12pt]{article}\n\\usepackage{listings}\n${set}\n${more}\\begin{document}\nx\n\\end{document}\n`;
const read = (source, set = "\\lstset{basicstyle=\\ttfamily}", more = "") => { setCode([paper(set, more)]); const c = codeAt(source, 0); return c && [c.text, c.size, ...c.ends ? [c.ends] : []]; };

test("\\verb is known without any setting", () => {
  setCode([]);
  assert.deepEqual(codeAt("a \\verb|x_1 % {| b", 2), { text: "x_1 % {", end: 16, command: "verb", size: "normalsize" });
  assert.equal(codeAt("\\verb+a|b+", 0).text, "a|b");
  // \verb* shows its spaces, \verbatim is another command, and a code without its end is nothing.
  for (const body of ["\\verb*|a b|", "\\verbatim", "\\verb|a", "\\verb|a\nb|", "\\verb||"]) assert.equal(codeAt(body, 0), null, body);
});
test("\\lstinline needs typewriter letters of a known size", () => {
  assert.deepEqual(read("\\lstinline|f(a, b)|"), ["f(a, b)", "normalsize"]);
  assert.deepEqual(read("\\lstinline{f(a)}", "\\lstset{basicstyle=\\ttfamily\\small,numbers=left,numberstyle=\\tiny,frame=single}"), ["f(a)", "small"]);
  assert.deepEqual(read("\\lstinline|f|", "\\lstset{basicstyle={\\footnotesize\\ttfamily}}"), ["f", "footnotesize"]);
  assert.deepEqual(read("\\lstinline|f|", "\\lstdefinestyle{muj}{basicstyle=\\ttfamily\\small, frame=single}\n\\lstset{style=muj}"), ["f", "small"]);
  assert.deepEqual(read("\\lstinline[basicstyle=\\ttfamily]|f|", "\\lstset{basicstyle=\\ttfamily\\small}"), ["f", "normalsize"]);
  // Without a typewriter font the letters stand in columns; a colour or another size is not known.
  for (const set of ["", "\\lstset{frame=single}", "\\lstset{basicstyle=\\ttfamily\\color{red}}", "\\lstset{basicstyle=\\ttfamily\\Large}", "\\lstset{basicstyle=\\ttfamily}\n\\lstset{basicstyle=\\ttfamily\\small}",
    "\\lstset{basicstyle=\\ttfamily,upquote=true}", "\\lstset{style=neznamy}", "\\lstset{basicstyle=\\ttfamily}\n\\lstMakeShortInline|"]) assert.equal(read("\\lstinline|f|", set), null, set);
});
test("signs that are printed in another way stay a box", () => {
  for (const body of ["\\lstinline|čas|", "\\lstinline|'a'|", "\\lstinline{a\\_b}", "\\lstinline|a", "\\lstinline*|a|"]) assert.equal(read(body), null, body);
  // Words of a language can be bold or coloured, a name with _ or a digit can not.
  const python = "\\lstset{language=Python,basicstyle=\\ttfamily}";
  assert.equal(read("\\lstinline|for|", python), null);
  assert.deepEqual(read("\\lstinline|najdi_kolizi|", python), ["najdi_kolizi", "normalsize"]);
  const literate = "\\lstset{basicstyle=\\ttfamily,literate={á}{{\\'a}}1 {č}{{\\v{c}}}1}";
  assert.deepEqual(read("\\lstinline|cas|", literate), ["cas", "normalsize"]);
  assert.equal(read("\\lstinline|a->b|", literate), null);
});
test("with breaklines a line ends behind every piece of the code", () => {
  const set = "\\lstset{basicstyle=\\ttfamily,breaklines=true}", ends = (code, more = "") => read(`\\lstinline|${code}|`, set.replace("}", more + "}"))?.[2];
  assert.deepEqual(ends("id = 5"), [2, 3, 4, 5, 6]);
  assert.deepEqual(ends("jeste-dalsi/soubor_x.txt"), [5, 6, 11, 12, 20, 21, 24]);
  assert.deepEqual(ends("f(a)+g((3));"), [1, 2, 3, 4, 5, 6, 10, 11, 12]);
  assert.deepEqual(ends("id = 5", ",breakatwhitespace=true"), [3, 5]);
  assert.equal(ends("f(a) + b"), undefined); // listings loses the space behind )
  assert.equal(ends("jmeno")?.length, 1);
});
test("a change of the settings is told, the same settings are not", () => {
  setCode([paper("\\lstset{basicstyle=\\ttfamily}")]);
  const version = codeVersion;
  setCode([paper("\\lstset{basicstyle=\\ttfamily}")]); assert.equal(codeVersion, version);
  setCode([paper("\\lstset{basicstyle=\\ttfamily\\small}")]); assert.equal(codeVersion, version + 1);
  assert.equal(uprightQuotes(), false);
  setCode([paper("\\usepackage{upquote}")]); assert.equal(uprightQuotes(), true);
});
test("a place where code may end a line counts before the words are divided", () => {
  // The first pass of TeX (without hyphenation) already knows a \discretionary of the author.
  const metrics = { width: t => t.length * 5, space: () => ({ width: 5, stretch: 2, shrink: 1 }), hyphen: () => 5 }, none = { width: 0, stretch: 0, shrink: 0 };
  const runs = [{ kind: "text", from: 1, text: "aaaa aaaa ", style: "s" }, { kind: "atom", from: 11, to: 12, width: 100, breaks: [{ width: 50, stretch: 0, shrink: 0, skip: none, penalty: 50, hyphen: 0 }] }, { kind: "text", from: 12, text: " bbbb bbbb", style: "s" }];
  const lines = breakParagraph(runs, metrics, { width: 100, indent: 0, justify: true, hyphenate: null, czech: false, engine: "pdftex" });
  assert.deepEqual(lines.map(l => [l.from, l.to, l.inside]), [[1, 12, 0], [12, 22, undefined]]);
});
