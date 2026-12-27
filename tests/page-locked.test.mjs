// WORD-WYSIWYG-001: protected paragraphs as the PDF has them, blocks as strips of the PDF, thinner letters of formulas.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readLocked } from "../src/page-locked.ts";
import { setCode } from "../src/tex-code.ts";
import { setUnits } from "../src/tex-units.ts";
import { blockLines } from "../src/page-flow.ts";
import { thinFont } from "../src/page-thin.ts";
import { paperLook, readPaper, readRules } from "../src/word-paper.ts";
import { setImportedLists } from "../src/word-lists.ts";
import { setPaper } from "../src/word-syntax.ts";

const doc = body => `\\documentclass[12pt]{article}\n\\usepackage{amsmath}\n\\begin{document}\n${body}\n\\end{document}\n`;
const rules = readRules(doc("x"), []);
const shape = body => readLocked(body, rules)?.pieces.map(p => p.kind === "text" ? (p.run ? `<${p.run}>` : "") + p.doc.textBetween(0, p.doc.content.size, "¶", n => n.type.name === "hard_break" ? "|" : `<${n.type.name}>`) : `[${p.formula.tex.trim()}]`) ?? null;

test("a formula in the middle of a paragraph divides it, the text after it goes on", () => {
  assert.deepEqual(shape("Ztráta je\n\\[\na = b\n\\]\nkde $a$ je \\textbf{ztráta}."), ["Ztráta je", "[a = b]", "kde <math> je ztráta."]);
  assert.deepEqual(shape("Nahoře\n\\begin{equation}\n\\label{eq:x}\nc = d\n\\end{equation}\ndole\n\\[ e \\]"), ["Nahoře", "[c = d]", "dole", "[e]"]);
});
test("line breaks and \\paragraph are known", () => {
  assert.deepEqual(shape("První \\\\ druhý\\\\*\ntřetí"), ["První|druhý|třetí"]);
  assert.deepEqual(shape("\\paragraph{Postup} Nejdříve měříme."), ["<Postup>Nejdříve měříme."]);
  assert.deepEqual(readLocked("\\paragraph{Postup}", rules), { pieces: [], run: "Postup" });
});
test("\\\\[3mm] divides the paragraph: the lines under it stand that much lower", () => {
  const gaps = body => readLocked(body, rules)?.pieces.map(p => p.gap ?? null) ?? null;
  assert.deepEqual(shape("Jméno \\\\[3mm] Ulice \\\\ Město \\\\*[ 1.5ex ]\nStát"), ["Jméno", "Ulice|Město", "Stát"]);
  assert.deepEqual(gaps("Jméno \\\\[3mm] Ulice \\\\ Město \\\\*[ 1.5ex ]\nStát"), [null, "3mm", "1.5ex"]);
  assert.deepEqual(gaps("Ztráta\n\\[ a \\]\nkde \\\\[2pt] b"), [null, null, null, "2pt"]);
  // Another length is not known.
  for (const body of ["A \\\\[-3mm] b", "A \\\\[\\baselineskip] b", "A \\\\[3mm b"]) assert.equal(shape(body), null, body);
});
test("what is not known for certain stays a box", () => {
  for (const body of ["Text \\neznamy{a} \\\\ dále", "{\\Large Text \\\\ dále}", "Text \\vspace{3mm} \\\\ dále", "\\paragraph{A \\textbf{b}} Text", "\\ifx a b \\\\ \\fi", "Text \\\\ \\color{red} dále"]) assert.equal(shape(body), null, body);
});
test("\\\\ at the end of a paragraph, or twice, is an empty line", () => {
  assert.deepEqual(shape("Text \\\\"), ["Text|"]); assert.deepEqual(shape("\\ "), [""]);
  assert.deepEqual(shape("Text \\\\ \\\\\ndále"), ["Text||dále"]);
  assert.deepEqual(shape("A \\\\[3mm]"), ["A", ""]);
  assert.deepEqual(shape("A \\\\\n\\[ a = b \\]"), ["A|", "[a = b]"]);
});
test("a space of a known length above or under the whole paragraph moves the text; inside it nobody knows", () => {
  assert.deepEqual(shape("\\vspace{1cm}\nText \\\\ dále"), ["<raw> Text|dále"]);
  assert.deepEqual(shape("Text \\\\ dále\n\\bigskip"), ["Text|dále <raw>"]);
  for (const body of ["Text \\vspace{3mm} dále \\\\ x", "Text \\\\ \\vspace{3mm} dále", "\\vspace{\\fill} Text \\\\ x"]) assert.equal(shape(body), null, body);
});
test("values of siunitx and pieces of code are read when their letters are known", () => {
  setUnits(["\\documentclass[12pt]{article}\n\\usepackage{siunitx}\n\\sisetup{output-decimal-marker={,}}"]); setCode(["\\usepackage{listings}\n\\lstset{basicstyle=\\ttfamily\\small}"]);
  assert.deepEqual(shape("Tlak je \\SI{5}{\\kilo\\pascal} \\\\ a \\num{3.5}."), ["Tlak je <raw>|a <raw>."]);
  assert.deepEqual(shape("Funkce \\verb|main()| a \\lstinline{x = 1}, dále \\\\ konec."), ["Funkce <raw> a <raw>, dále|konec."]);
  setCode(["\\usepackage{listings}\n\\lstset{basicstyle=\\sffamily}"]);
  assert.equal(shape("Funkce \\lstinline{x = 1}, dále."), null);
  assert.equal(shape("Tlak je \\SI[neznama=1]{5}{\\pascal}."), null);
  setUnits([]); setCode([]);
});
test("a line in letters of another size", () => {
  const sizes = body => readLocked(body, rules)?.pieces.map(p => p.size ?? null) ?? null, bold = body => readLocked(body, rules).pieces[0].doc.firstChild.lastChild.marks.map(m => m.type.name);
  assert.deepEqual(shape("{\\Large\\bfseries 1. Úvod}"), ["1. Úvod"]); assert.deepEqual(sizes("{\\Large\\bfseries 1. Úvod}"), ["Large"]); assert.deepEqual(bold("{\\Large\\bfseries 1. Úvod}"), ["bold"]);
  assert.deepEqual(shape("\\vspace{5mm}\n\\noindent\\textbf{\\large Cíl}"), ["<raw><raw>Cíl"]); assert.deepEqual(sizes("\\noindent{\\large\\textbf{Cíl}}"), ["large"]);
  // Every line with a size of its own is a piece.
  assert.deepEqual(shape("{\\LARGE Název} \\\\[5mm] {\\large Jan} \\\\ 2025 \\\\ Liberec"), ["Název", "Jan", "2025|Liberec"]);
  assert.deepEqual(sizes("{\\LARGE Název} \\\\[5mm] {\\large Jan} \\\\ 2025 \\\\ Liberec"), ["LARGE", "large", null]);
  assert.deepEqual(readLocked("{\\LARGE Název} \\\\[5mm] {\\large Jan} \\\\ 2025", rules).pieces.map(p => p.gap ?? null), [null, "5mm", "0pt"]);
  assert.deepEqual(sizes("{\\normalsize\\bf Text}"), [null]);
  // The lines of a \\par in the group stand as its size wants; a part of a line, or \\fontsize, is not known.
  for (const body of ["{\\small Text\\par}", "{\\small a} b", "a {\\small b} \\\\ c", "{\\fontsize{20}{24}\\selectfont Text}", "\\paragraph{A} {\\small b}"]) assert.equal(shape(body), null, body);
});
test("the paragraphs are those the page locks", () => {
  setPaper(true); setImportedLists(true);
  const paper = readPaper(doc("Ztráta je\n\\[\na = b\n\\]\nkde $a$ je ztráta.\n\nObyčejný odstavec."), []), first = paper.runs.find(r => r.block.text.startsWith("Ztráta")), second = paper.runs.find(r => r.block.text.startsWith("Obyčejný"));
  assert.equal(first.model, null); assert.equal(paperLook(first.block).label, "Zamčený odstavec"); assert.ok(second.model);
  assert.ok(readLocked(first.block.text, rules));
});

const page = (...lines) => lines.map((text, i) => ({ text, x: 100, y: 90 + 14 * i, size: 12 }));
const code = "\\begin{verbatim}\nfor i in range(3):\n    print(i)\n\\end{verbatim}";
test("a block is between the lines around it, when they are there once", () => {
  const pages = [page("Titul"), page("Nad kódem stojí text", "for i in range(3):", "print(i)", "Pod kódem pokračuje", "a končí")];
  assert.deepEqual(blockLines(pages, ["Nad kódem stojí text"], ["Pod kódem pokračuje", "a končí"], code, 12), [{ page: 1, from: 1, to: 3 }]);
  // Once more in the paper: the next line decides, or nobody can.
  const twice = [page("Obsah kapitoly", "Nad kódem stojí text"), pages[1]];
  assert.equal(blockLines(twice, ["Nad kódem stojí text"], ["Pod kódem pokračuje"], code, 12), null);
  assert.deepEqual(blockLines([page("Jiný řádek", "Nad kódem stojí text"), page("Vlastní řádek", ...pages[1].map(l => l.text))], ["Vlastní řádek", "Nad kódem stojí text"], ["Pod kódem pokračuje"], code, 12), [{ page: 1, from: 2, to: 4 }]);
});
test("a block with a strange line, or without its neighbours, is not shown", () => {
  const pages = [page("Nad kódem", "for i in range(3):", "Obrázek 1: cizí popisek", "print(i)", "Pod kódem")];
  assert.equal(blockLines(pages, ["Nad kódem"], ["Pod kódem"], code, 12), null);
  assert.equal(blockLines(pages, ["Nikde"], ["Pod kódem"], code, 12), null);
  assert.equal(blockLines(pages, ["Pod kódem"], ["Nad kódem"], code, 12), null);
});
test("a long block goes over the page; notes at the foot do not belong to it", () => {
  const pages = [page("Nad kódem", "for i in range(3):"), page("print(i)", "Pod kódem")];
  pages[0].push({ text: "1Poznámka pod čarou", x: 100, y: 700, size: 10 });
  assert.deepEqual(blockLines(pages, ["Nad kódem"], ["Pod kódem"], code, 12), [{ page: 0, from: 1, to: 2 }, { page: 1, from: 0, to: 1 }]);
  assert.deepEqual(blockLines(pages, { page: 0, line: 1 }, ["Pod kódem"], code, 12), [{ page: 0, from: 1, to: 2 }, { page: 1, from: 0, to: 1 }]);
});

test("a block beside a tracked change or a formula is found too", () => {
  // The PDF has the initials of the author behind a change and the signs of a formula; in the text of the page there is an end of line.
  const block = "{\\small Zdroj: vlastní výpočet\\\\[2mm]\nsazba ročně}", own = ["Zdroj: vlastní výpočet", "sazba ročně"], lines = (above, below, body = own) => [page("Titul"), page(above, ...body, below)], here = [{ page: 1, from: 1, to: 3 }];
  assert.deepEqual(blockLines(lines("Věta nad blokem obsahuje slovoJT a končí.", "Věta pod blokem je bez změny."), ["Věta nad blokem obsahuje slovo\n a končí."], ["Věta pod blokem je bez změny."], block, 12), here);
  assert.deepEqual(blockLines(lines("Věta nad blokem má a 1 a končí.", "Věta pod blokem slovoEV je delší."), ["Věta nad blokem má \n a končí."], ["Věta pod blokem slovo\n je delší."], block, 12), here);
  assert.deepEqual(blockLines(lines("Věta nad blokem.", "Věta pod blokem.", ["Zdroj: vlastní výpočet", "sazbaJT ročně"]), ["Věta nad blokem."], ["Věta pod blokem."], block.replace("sazba", "\\added[id=JT]{sazba}"), 12), here);
  assert.equal(blockLines(lines("Věta nad blokem.", "Věta pod blokem.", ["Zdroj: vlastní výpočet", "sazbaJT ročně"]), ["Věta nad blokem."], ["Věta pod blokem."], block, 12), null, "initials the block has not are of something else");
  // Not enough letters to know the line by, a line of nothing but a formula, another order of the words.
  assert.equal(blockLines(lines("kde m 1 je", "Věta pod blokem."), ["kde \n je"], ["Věta pod blokem."], block, 12), null);
  assert.equal(blockLines(lines("a = b", "Věta pod blokem."), ["Věta výš.", "\n"], ["Věta pod blokem."], block, 12), null);
  assert.equal(blockLines(lines("Věta nad blokem obsahuje slovoJT a končí.", "Věta pod blokem."), ["Věta nad blokem \n obsahuje jiné slovo."], ["Věta pod blokem."], block, 12), null);
  // The lower half of a fraction in the line above stands among the lines of the block, and the upper one of the line below; a line of words so close is something else.
  const tall = lines("Věta nad blokem s podílem a = a končí.", "Věta pod blokem."); tall[1].splice(1, 0, { text: "b", x: 200, y: tall[1][0].y + 7, size: 12 });
  assert.deepEqual(blockLines(tall, ["Věta nad blokem s podílem \n a končí."], ["Věta pod blokem."], block, 12), [{ page: 1, from: 2, to: 4 }]);
  const under = lines("Věta nad blokem.", "Věta pod blokem s podílem a = a končí."); under[1].splice(3, 0, { text: "b", x: 200, y: under[1][3].y - 7, size: 8 });
  assert.deepEqual(blockLines(under, ["Věta nad blokem."], ["Věta pod blokem s podílem \n a končí."], block, 12), here);
  tall[1][1].text = "Cizí slova";
  assert.equal(blockLines(tall, ["Věta nad blokem s podílem \n a končí."], ["Věta pod blokem."], block, 12), null);
});

test("thinner letters keep their widths and lose ink on both sides", () => {
  const file = readFileSync(new URL("../node_modules/katex/dist/fonts/KaTeX_Main-Regular.ttf", import.meta.url)), font = file.buffer.slice(file.byteOffset, file.byteOffset + file.length), thin = thinFont(font, 7);
  const tables = b => { const v = new DataView(b), out = {}; for (let i = 0; i < v.getUint16(4); i++) { const o = 12 + 16 * i; out[String.fromCharCode(...new Uint8Array(b, o, 4))] = b.slice(v.getUint32(o + 8), v.getUint32(o + 8) + v.getUint32(o + 12)); } return out; };
  const a = tables(font), b = tables(thin);
  for (const same of ["hmtx", "cmap", "hhea", "maxp", "OS/2"]) assert.deepEqual(new Uint8Array(a[same]), new Uint8Array(b[same]), same);
  assert.ok(!("fpgm" in b) && !("prep" in b));
  // The box of the glyph of every character that has one: smaller by about 7 units on each side, never larger.
  const boxes = t => { const long = new DataView(t.head).getInt16(50), l = new DataView(t.loca), g = new DataView(t.glyf), n = new DataView(t.maxp).getUint16(4), at = i => long ? l.getUint32(4 * i) : 2 * l.getUint16(2 * i); return Array.from({ length: n }, (_, i) => at(i) === at(i + 1) || g.getInt16(at(i)) <= 0 ? null : [2, 4, 6, 8].map(k => g.getInt16(at(i) + k))); };
  const x = boxes(a), y = boxes(b); let checked = 0;
  x.forEach((box, i) => { if (!box) return; assert.ok(y[i], "glyph " + i); const d = [y[i][0] - box[0], y[i][1] - box[1], box[2] - y[i][2], box[3] - y[i][3]]; assert.ok(d.every(v => v >= -1 && v <= 15), i + ": " + d); if (d.some(v => v >= 5)) checked++; });
  assert.ok(checked > 150, String(checked));
});
test("A group in typewriter letters is a text of the page, whatever its size", () => {
  const mono = body => readLocked(body, rules)?.pieces.map(p => { const marks = []; p.doc?.descendants(n => { if (n.isText) marks.push(n.marks.map(m => m.type.name).join("+") + ":" + n.text); }); return [p.size ?? "", marks]; });
  assert.deepEqual(mono("{\\footnotesize\\ttfamily SELECT * FROM t WHERE od > 5}"), [["footnotesize", ["mono:SELECT * FROM t WHERE od > 5"]]]);
  assert.deepEqual(mono("{\\ttfamily ls -la}"), [["", ["mono:ls -la"]]]); assert.deepEqual(mono("{\\bfseries\\tt ls}"), [["", ["mono:ls"]]]);
});
