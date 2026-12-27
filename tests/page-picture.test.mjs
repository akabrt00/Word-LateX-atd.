// WORD-WYSIWYG-001: a picture without a figure: what its source and its file say about its size in the PDF.
import test from "node:test";
import assert from "node:assert/strict";
import { pictureFile, pictureSize, readPicture } from "../src/page-picture.ts";
import { readLocked } from "../src/page-locked.ts";
import { paperLook, readPaper, readRules } from "../src/word-paper.ts";
import { setImportedLists } from "../src/word-lists.ts";
import { setPaper } from "../src/word-syntax.ts";

const doc = body => `\\documentclass[12pt]{article}\n\\usepackage{graphicx}\n\\begin{document}\n${body}\n\\end{document}\n`;
const rules = readRules(doc("x"), []);
const pic = body => { const p = readPicture(body, rules); return p && [p.path, p.options, p.place]; };
const lengthOf = (text, width) => { const m = /^\s*(\d*[.,]?\d*)\s*(pt|cm|mm|\\(?:textwidth|linewidth))\s*$/u.exec(text); return m && (m[1] || m[2][0] === "\\") ? (m[1] ? Number(m[1].replace(",", ".")) : 1) * ({ pt: 1, cm: 28.4528, mm: 2.84528 }[m[2]] ?? width) : null; };

test("a paragraph with nothing but one picture is read, wherever it stands on its line", () => {
  assert.deepEqual(pic("\\includegraphics[width=8cm]{obr.png}"), ["obr.png", "width=8cm", "text"]);
  assert.deepEqual(pic("\\noindent\n\\includegraphics{obrazky/graf}% poznámka"), ["obrazky/graf", "", "flush"]);
  assert.deepEqual(pic("\\centering\\includegraphics[scale=.5]{a.png}"), ["a.png", "scale=.5", "center"]);
  assert.deepEqual(pic("{\\centering \\includegraphics[scale=.5]{a.png}\\par}"), ["a.png", "scale=.5", "center"]);
  // Without \par in the group the paragraph is not centred, only its indent is gone.
  assert.deepEqual(pic("{\\centering \\includegraphics[scale=.5]{a.png}}"), ["a.png", "scale=.5", "flush"]);
  assert.deepEqual(pic("\\centerline{\\includegraphics[width=4cm]{a.png}}"), ["a.png", "width=4cm", "line"]);
  assert.deepEqual(pic("\\includegraphics[width=8cm]{obr.png}\\label{fig:a}"), ["obr.png", "width=8cm", "text"]);
});
test("a picture with anything beside it is not", () => {
  for (const body of ["\\includegraphics{a.png} text", "Text \\includegraphics{a.png}", "\\includegraphics{a.png}\\includegraphics{b.png}", "\\includegraphics{a.png}\\\\ Obr. 1", "\\fbox{\\includegraphics{a.png}}", "\\includegraphics{\\cesta/a.png}", "\\includegraphics{C:/a.png}",
    "\\includegraphics[width=\\sirka{a}]{a.png} \\hfill", "\\centerline{\\centering\\includegraphics{a.png}}", "\\includegraphics*{a.png}"]) assert.equal(pic(body), null, body);
  assert.equal(readPicture("\\includegraphics{a.png}", readRules(doc("x"), ["\\renewcommand{\\includegraphics}[2][]{}"])), null);
});
test("the page reads it as a piece of its own and calls the box by the file", () => {
  assert.deepEqual(readLocked("\\noindent\\includegraphics[width=8cm]{obr.png}", rules), { pieces: [{ kind: "picture", picture: { path: "obr.png", options: "width=8cm", place: "flush" } }] });
  setPaper(true); setImportedLists(true);
  const looks = body => readPaper(doc(body), []).runs.map(r => paperLook(r.block)).filter(l => l.kind === "lock" && l.label !== "Nastavení práce").map(l => [l.label, l.text]);
  assert.deepEqual(looks("\\begin{center}\n\\includegraphics[width=8cm]{obrazky/obr.png}\n\\end{center}"), [["Obrázek obr.png", ""]]);
  // Also where the page can not say how large it is, or how it is placed.
  assert.deepEqual(looks("\\includegraphics[width=\\sirka,angle=90]{obr.png}"), [["Obrázek obr.png", ""]]);
  assert.deepEqual(looks("\\fbox{\\includegraphics[width=8cm]{obr.png}}"), [["Obrázek obr.png", ""]]);
});

// The heads of files both engines were measured with (work/pngs.cjs, jpgs.cjs of the measurement).
const be = (n, k) => Array.from({ length: k }, (_, i) => Math.floor(n / 256 ** (k - 1 - i)) % 256), text = s => [...s].map(c => c.charCodeAt(0));
const png = (w, h, phys) => [137, ...text("PNG\r\n"), 26, 10, ...be(13, 4), ...text("IHDR"), ...be(w, 4), ...be(h, 4), 8, 2, 0, 0, 0, ...be(0, 4), ...phys ? [...be(9, 4), ...text("pHYs"), ...be(phys[0], 4), ...be(phys[1], 4), phys[2], ...be(0, 4)] : [], ...be(0, 4), ...text("IDAT")];
const jpg = (w, h, ...parts) => [255, 0xd8, ...parts.flat(), 255, 0xdb, 0, 4, 0, 0, 255, 0xc0, 0, 11, 8, ...be(h, 2), ...be(w, 2), 1, 0, 0, 0];
const jfif = (unit, x, y = x) => [255, 0xe0, 0, 16, ...text("JFIF\0"), 1, 1, unit, ...be(x, 2), ...be(y, 2), 0, 0], exif = [255, 0xe1, 0, 8, ...text("Exif\0\0")];
test("pixels and the resolution come from the head of the file, as the engines read it", () => {
  assert.deepEqual(pictureFile(png(800, 500), "xetex"), { width: 800, height: 500, dpi: 72 });
  assert.deepEqual(pictureFile(png(1200, 600, [11811, 11811, 1]), "pdftex"), { width: 1200, height: 600, dpi: 300 });
  assert.ok(Math.abs(pictureFile(png(400, 900, [3780, 3780, 1]), "xetex").dpi - 96.012) < 1e-6);
  assert.equal(pictureFile(png(400, 900, [3780, 3780, 1]), "pdftex").dpi, 96);
  assert.equal(pictureFile(png(600, 600, [5906, 11811, 1]), "xetex").dpi, null);
  assert.equal(pictureFile(png(400, 300, [2, 1, 0]), "xetex").dpi, 72);
  assert.deepEqual(pictureFile(jpg(420, 300, jfif(1, 150)), "xetex"), { width: 420, height: 300, dpi: 150 });
  assert.equal(pictureFile(jpg(420, 300, jfif(0, 1)), "pdftex").dpi, 72);
  assert.equal(pictureFile(jpg(420, 300), "pdftex").dpi, 72);
  assert.equal(pictureFile(jpg(420, 300, jfif(2, 59)), "pdftex").dpi, 149);
  assert.equal(pictureFile(jpg(420, 300, jfif(1, 96), exif), "xetex").dpi, 96);
  // From a camera without JFIF, or a resolution nobody means: only a given width or height helps.
  assert.deepEqual(pictureFile(jpg(420, 300, exif), "xetex"), { width: 420, height: 300, dpi: null });
  assert.equal(pictureFile(jpg(420, 300, jfif(1, 1)), "xetex").dpi, null);
  for (const no of [[], text("%PDF-1.5"), [255, 0xd8, 0, 1, 2, 3, 4]]) assert.equal(pictureFile(no, "xetex"), null);
});
test("the size is the one graphicx gives", () => {
  const room = { textWidth: 426.791, textHeight: 654.413, line: 366.791 }, file = { width: 800, height: 500, dpi: 72 }, dense = { width: 1200, height: 600, dpi: 300 };
  const size = (options, f = file) => { const s = pictureSize(options, f, room, lengthOf); return s && [s.width, s.height].map(n => Math.round(100 * n) / 100); };
  assert.deepEqual(size("width=8cm"), [227.62, 142.26]);
  assert.deepEqual(size("height=3cm"), [136.57, 85.36]);
  assert.deepEqual(size("width=0.4\\textwidth"), [170.72, 106.7]);
  assert.deepEqual(size("width=.5\\linewidth"), [183.4, 114.62]);
  assert.deepEqual(size("height=.1\\textheight"), [104.71, 65.44]);
  assert.deepEqual(size("width=\\textwidth,height=3cm"), [426.79, 85.36]);
  assert.deepEqual(size("width=\\linewidth, height=4cm, keepaspectratio", dense), [227.62, 113.81]);
  assert.deepEqual(size("width=2cm, height=4cm, keepaspectratio=true", dense), [56.91, 28.45]);
  assert.deepEqual(size("", dense), [289.08, 144.54]);
  assert.deepEqual(size("scale=0.25"), [200.75, 125.47]);
  assert.deepEqual(size("width=4cm", { ...file, dpi: null }), [113.81, 71.13]);
  for (const no of ["width=\\sirka", "angle=90,width=4cm", "width=4cm,scale=2", "trim=0 0 1cm 0,clip", "width=4cm,width=5cm", "scale=\\k", "width=0cm", "width=4cm+1cm"]) assert.equal(size(no), null, no);
  assert.equal(size("scale=.5", { ...file, dpi: null }), null);
});
