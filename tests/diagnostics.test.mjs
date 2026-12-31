import { test } from "node:test";
import assert from "node:assert/strict";
import { explain, parseLog } from "../src/diagnostics.ts";

test("multi-pass compilation reports unresolved problems from the final pass", () => {
  const earlier = "LaTeX Warning: Citation `example' on page 1 undefined on input line 8.\n";
  const marker = "\n--- TUL Writer TeX pass ---\n";
  assert.equal(parseLog(earlier, "main.tex").length, 1);
  assert.deepEqual(parseLog(earlier + marker + "Output written on main.pdf", "main.tex"), []);
  const final = parseLog(earlier + marker + earlier + "main.tex:12: Undefined control sequence.\n", "main.tex");
  assert.equal(final.length, 2);
  assert.equal(final.find(p => p.severity === "error")?.line, 12);
});

test("every hint is in Czech and keeps the names from the message", () => {
  const hint = (message) => explain([{ file: "main.tex", line: 1, message, severity: "error" }])[0].hint;
  const cases = [
    ["Undefined control sequence \\toprule", ["\\toprule", "\\usepackage{booktabs}"]], ["Undefined control sequence \\foo", ["\\foo"]], ["Undefined control sequence", []],
    ["Missing $ inserted", ["$…$", "\\_"]], ["Missing } inserted", ["{", "}"]], ["Extra }, or forgotten $", ["}"]], ["Paragraph ended before \\section was complete", ["\\section"]],
    ["Runaway argument?", ["}"]], ["File ended while scanning use of \\textbf", ["\\textbf"]], ["File ended while scanning use of \\tikz@x", ["TikZ", ")"]],
    ["File `foo.sty' not found", ["foo"]], ["File `obr.png' not found", ["obr.png"]], ["Environment align undefined", ["align", "\\usepackage{amsmath}"]], ["Environment foo undefined", ["foo"]],
    ["\\begin{itemize} on input line 3 ended by \\end{document}", ["\\begin{itemize}", "\\end{document}"]], ["Misplaced alignment tab character &", ["\\&"]],
    ["Double superscript", ["^", "x^{ab}"]], ["Double subscript", ["_", "x_{i_j}"]], ["Lonely \\item--perhaps a missing list environment", ["\\item"]], ["There's no line here to end", ["\\\\"]],
    ["Missing number, treated as zero", ["2cm"]], ["Illegal unit of measure (pt inserted)", ["0.5\\linewidth"]], ["Missing \\begin{document}", ["\\begin{document}"]],
    ["Can be used only in preamble", ["\\begin{document}"]], ["Option clash for package babel", ["babel"]], ["Command \\foo already defined", ["\\foo", "\\renewcommand"]],
    ["Citation `novak2020' on page 1 undefined", ["novak2020"]], ["Reference `fig:a' on page 1 undefined", ["\\label{fig:a}"]], ["Label `fig:a' multiply defined", ["\\label{fig:a}"]],
    ["Float(s) lost", []], ["Not in outer par mode", []],
  ];
  for (const [message, names] of cases) {
    const text = hint(message);
    assert.ok(text, message);
    assert.match(text, /[ěščřžýáíéúůťďň]/u, `${message}: ${text}`);
    assert.doesNotMatch(text, /\b(?:the|is|and|or|a command|check|line|needs)\b/iu, `${message}: ${text}`);
    for (const name of names) assert.ok(text.includes(name), `${message}: ${name} is missing in ${text}`);
  }
});

test("a brace left open is told in Czech with its line", () => {
  const [problem] = explain([{ file: "main.tex", line: 3, message: "Missing } inserted", severity: "error" }], () => "\\textbf{tučně\n\ndál");
  assert.match(problem.hint, /závork[^.]*řádku 1\.$/iu);
});
