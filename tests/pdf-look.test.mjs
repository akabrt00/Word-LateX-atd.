// WORD-WYSIWYG-001: the look of the PDF. The numbers are checked against real PDFs when LaTeX is installed.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { baselineIn, FIXED_ABOVE, fixedBelow, fontOf, gapBetween, LTPOST, lookOf, numberHeadings, scriptSize, spaceOf } from "../src/pdf-look.ts";

/** Entries of a zip file as buffers (sizes from the central directory). */
function unzip(name) {
  const buf = readFileSync(new URL(`../resources/templates/${name}`, import.meta.url));
  let end = buf.length - 22;
  while (buf.readUInt32LE(end) !== 0x06054b50) end--;
  const out = new Map();
  let p = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nameLen = buf.readUInt16LE(p + 28), local = buf.readUInt32LE(p + 42);
    const file = buf.toString("utf8", p + 46, p + 46 + nameLen).replaceAll("\\", "/");
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (file.endsWith("/")) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), data = buf.subarray(start, start + size);
    out.set(file, method === 0 ? data : inflateRawSync(data));
  }
  return out;
}
const thesisZip = unzip("thesis-tul.zip"), semesterZip = unzip("semester-tul.zip");
const THESIS = thesisZip.get("main.tex").toString("utf8"), SEMESTER = semesterZip.get("semestralni-prace.tex").toString("utf8");
// What the analysis of Word mode returns: every file of its own the paper reads, without the class; \catcode is left out of packages.
const THESIS_SETUP = [...thesisZip].filter(([n]) => n.startsWith("nastaveni/")).map(([, b]) => b.toString("utf8"));
const STYLE = semesterZip.get("tul-semestralni.sty").toString("utf8").replaceAll("\\catcode", "");
const BLANK = "\\documentclass[a4paper,12pt]{article}\n\\usepackage[T1]{fontenc}\n\\usepackage[utf8]{inputenc}\n\\usepackage{lmodern}\n\\usepackage[czech]{babel}\n\\begin{document}\nText.\n\\end{document}\n";
const look = (main, setup = []) => { const r = lookOf(main, setup); assert.ok(r.look, r.reason); return r.look; };
const thesis = options => look(THESIS.replace(/(\\documentclass)\[[^\]]*\]/u, `$1[${options}]`), THESIS_SETUP);
const reason = (main, setup = []) => { const r = lookOf(main, setup); assert.ok(r.reason, "no reason: " + main.slice(0, 200)); return r.reason; };
const blankWith = line => BLANK.replace("\\begin{document}", line + "\n\\begin{document}");

test("the two templates and the blank document have a look", () => {
  assert.equal(look(THESIS, THESIS_SETUP).id, "thesis");
  assert.equal(look(THESIS, THESIS_SETUP).engine, "xetex");
  assert.equal(look(SEMESTER, [STYLE]).id, "semester");
  assert.equal(look(SEMESTER.replaceAll("\n", "\r\n"), [STYLE.replace("Autor práce", "Autoři práce").replaceAll("\n", "\r\n")]).id, "semester");
  assert.equal(look(BLANK).id, "article");
  // Another file of the paper is open: the text of the main file comes also among the others.
  assert.equal(look(THESIS, [...THESIS_SETUP, THESIS]).id, "thesis");
  const rust = readFileSync(new URL("../src-tauri/src/workspace.rs", import.meta.url), "utf8");
  const made = /BLANK_MAIN[^=]*=\s*(?:br|r|b)?(#*)"([\s\S]*?)"\1;/u.exec(rust);
  assert.ok(made, "the blank document of the app was not found");
  assert.equal(look(made[1] ? made[2] : JSON.parse(`"${made[2].replace(/\\\n\s*/gu, "")}"`)).id, "article");
});

test("the colour of the headings follows the options as tul.sty reads them", () => {
  const colors = options => thesis(options).headings.map(h => h.color);
  assert.deepEqual(colors("BP"), ["#5948ad", "#5948ad", "#000000", "#000000"]);
  for (const kind of ["DP", "Dis", "Hab", "Teze", "Autoref", "Proj", "SP", "EN", "UZS"]) assert.equal(colors(kind)[0], "#5948ad", kind);
  const parts = { FS: "#888b95", FT: "#924c14", FP: "#0076d5", EF: "#65a812", FE: "#65a812", FUA: "#006443", FA: "#006443", FM: "#ea7603", FZS: "#00b0be", CXI: "#c20019" };
  for (const [part, color] of Object.entries(parts)) assert.equal(colors("BP," + part)[1], color, part);
  // The order of declaration decides, not the order in the paper.
  assert.equal(colors("CXI,DP,FS")[0], "#c20019");
  assert.equal(colors("BP,FM,bw")[0], "#000000");
  assert.equal(colors("bwtitles,BP,FM")[0], "#000000");
  assert.equal(thesis("BP,FM").links, "#5948ad");
  assert.equal(thesis("BP,nopdf").links, "#000000");
  assert.deepEqual(thesis("BP,sfheadings").headings, thesis("BP").headings);
});

test("the semester work has the logos and the address of its part", () => {
  const fm = look(SEMESTER.replace("\\Fakulta{TUL}", "\\Fakulta{FS} % \\Fakulta{EF}\n\\Fakulta{FM}"), [STYLE]);
  assert.deepEqual(fm.footer.lines, ["Technická univerzita v Liberci | Fakulta mechatroniky, informatiky a mezioborových studií", "Studentská 1402/2, 461 17 Liberec 1 | www.fm.tul.cz"]);
  assert.equal(fm.footer.color, "#ea7603");
  const tul = look(SEMESTER, [STYLE]);
  assert.deepEqual(tul.footer.lines, ["Technická univerzita v Liberci", "Studentská 1402/2, 461 17 Liberec 1 | www.tul.cz"]);
  for (const l of [fm, tul]) for (const { file, x, width } of l.header.logos) {
    assert.ok(semesterZip.has(file), file);
    assert.ok(x + width <= l.page.left + l.page.textWidth + 0.02, file);
  }
  assert.match(reason(SEMESTER.replace("\\Fakulta{TUL}", "\\Fakulta{XY}"), [STYLE]), /XY/u);
  assert.match(reason(SEMESTER, [STYLE.replace("top=48mm", "top=30mm")]), /tul-semestralni/u);
});

test("a paper that sets its typography keeps today's page", () => {
  const cases = {
    "\\usepackage[margin=2cm]{geometry}": /okraje/u, "\\geometry{left=3cm}": /okraje/u, "\\setlength{\\textwidth}{15cm}": /okraje/u, "\\textheight=20cm": /okraje/u,
    "\\usepackage{mathptmx}": /písmo/u, "\\usepackage{fontspec}\\setmainfont{Arial}": /písmo/u, "\\renewcommand{\\familydefault}{\\sfdefault}": /písmo/u, "\\sffamily": /písmo/u,
    "\\linespread{1.3}": /řádkování/u, "\\usepackage{setspace}\n\\onehalfspacing": /řádkování/u, "\\usepackage[a4paper]{a4wide}": /okraje/u, "\\renewcommand\\baselinestretch{1.5}": /řádkování/u,
    "\\usepackage{parskip}": /odstavců/u, "\\setlength\\parindent{0pt}": /odstavců/u, "\\parskip 6pt": /odstavců/u, "\\parindent=0pt": /odstavců/u,
    "\\usepackage{titlesec}": /nadpisů/u, "\\titleformat{\\section}{\\Large}{}{0pt}{}": /nadpisů/u, "\\renewcommand{\\thesection}{\\Roman{section}}": /číslování/u, "\\setcounter{secnumdepth}{1}": /číslování/u,
    "\\usepackage{fancyhdr}\\pagestyle{fancy}": /záhlaví/u, "\\pagestyle{empty}": /záhlaví/u, "\\pagenumbering{roman}": /záhlaví/u,
    "\\usepackage{enumitem}\\setlist{noitemsep}": /seznamů/u, "\\captionsetup{font=small}": /popisků/u, "\\usepackage[font=small]{caption}": /popisků/u,
    "\\usepackage{microtype}": /microtype/u, "\\sloppy": /řádků/u, "\\numberwithin{equation}{section}": /číslování/u, "\\selectlanguage{english}": /češtinu/u, "\\twocolumn": /sloupc/u,
    "\\usepackage{muj-styl}": /muj-styl/u,
    // Options of packages that alone change nothing.
    "\\usepackage[onehalfspacing]{setspace}": /řádkování/u, "\\usepackage[none]{hyphenat}": /řádků/u, "\\usepackage[document]{ragged2e}": /řádků/u, "\\usepackage[fleqn]{amsmath}": /rovnic/u, "\\usepackage[leqno]{amsmath}": /rovnic/u,
    "\\usepackage[colorlinks=true,linkcolor=blue,citecolor=red]{hyperref}": /odkazů/u, "\\hypersetup{pdftitle={A, b}, allcolors=red}": /odkazů/u, "\\PassOptionsToPackage{colorlinks}{hyperref}": /odkazů/u, "\\DeclareMathSizes{12}{11}{8}{6}": /rovnic/u,
    "\\usepackage[markup=underlined]{changes}": /změn/u, "\\usepackage[final]{changes}": /změn/u, "\\usepackage[authormarkup=brackets]{changes}": /změn/u, "\\usepackage[authormarkupposition=left]{changes}": /změn/u, "\\usepackage[authormarkuptext=name]{changes}": /změn/u, "\\setauthormarkuptext{name}": /změn/u, "\\setaddedmarkup{\\emph{#1}}": /změn/u, "\\hyphenation{zá-vl\\'aha}": /řádků/u, "\\AtBeginDocument{\\large}": /písmo/u, "\\renewcommand{\\emph}[1]{\\uline{#1}}": /písmo/u, "\\setkeys{Gin}{width=\\textwidth}": /obrázků/u,
  };
  for (const [line, expected] of Object.entries(cases)) {
    assert.match(reason(blankWith(line)), expected, line);
    assert.match(reason(BLANK, [line]), expected, "in another file: " + line);
    look(blankWith(line.split("\n").map(l => "% " + l).join("\n"))); // a comment changes nothing
    look(blankWith("\\newcommand{\\pct}{10\\,\\%} % " + line.replaceAll("\n", " ")));
  }
  for (const [options, expected] of [["a4paper", /12 bodů/u], ["a4paper,11pt", /12 bodů/u], ["12pt", /A4/u], ["letterpaper,12pt", /A4/u], ["a4paper,12pt,twoside", /oboustranný/u], ["a4paper,12pt,twocolumn", /sloupc/u], ["a4paper,12pt,fleqn", /fleqn/u]])
    assert.match(reason(BLANK.replace("a4paper,12pt", options)), expected, options);
  for (const [options, expected] of [["BP,fonts", /písmo/u], ["BP,localfonts", /písmo/u], ["BP,twoside", /oboustranný/u], ["BP,article", /article/u], ["BP,11pt", /12 bodů/u]])
    assert.match(reason(THESIS.replace(/(\\documentclass)\[[^\]]*\]/u, `$1[${options}]`), THESIS_SETUP), expected, options);
  assert.match(reason(BLANK.replace("{article}", "{scrartcl}")), /scrartcl/u);
  assert.match(reason(BLANK.replace("[czech]", "[czech,english]")), /češtinu/u);
  assert.match(reason(BLANK.replace("\\usepackage[czech]{babel}", "")), /češtinu/u);
  assert.match(reason(BLANK.replace("\\usepackage{lmodern}", "")), /písmo/u);
  assert.match(reason(""), /./u);
});

test("the size of the whole text is read, words divided by the author serve", () => {
  assert.match(reason(BLANK.replace("Text.", "\\large Text.")), /písmo/u);
  look(BLANK.replace("Text.", "{\\large Text.}"));
  assert.equal(look(blankWith("\\hyphenation{zá-vlaha  čer-padlo}")).exceptions, "zá-vlaha  čer-padlo");
  assert.equal(look(BLANK).exceptions, undefined);
  for (const line of ["\\usepackage[colorlinks=false]{hyperref}", "\\hypersetup{pdfauthor={J. N.}}", "\\usepackage[originalcommands]{ragged2e}", "\\PassOptionsToPackage{hidelinks}{hyperref}"]) look(blankWith(line));
});

test("ordinary packages and local settings do not take the look away", () => {
  for (const line of ["\\usepackage{changes}\n\\definechangesauthor[name={Jana}, color=blue]{JN}", "\\usepackage{amsmath,amssymb}\n\\usepackage{graphicx}\n\\usepackage{booktabs, longtable}", "\\usepackage[hidelinks]{hyperref}",
    "\\usepackage{siunitx}\n\\usepackage{icomma}", "\\newcommand{\\R}{\\mathbb{R}}", "\\setcounter{tocdepth}{2}", "\\graphicspath{{obrazky/}}", "\\pagestyle{plain}", "\\usepackage{setspace}", "\\usepackage{caption}"]) look(blankWith(line));
  look(BLANK.replace("Text.", "\\begin{itemize}\\setlength\\itemsep{0pt}\n\\item a\n\\end{itemize}\n\\begin{table}\\centering\\renewcommand{\\arraystretch}{1.2}\\begin{tabular}{l}{\\raggedright a}\\end{tabular}\\end{table}\n\\includegraphics[width=0.5\\textwidth]{a}\\hspace*{\\parindent}\n\\verb|\\linespread{2}| {\\sffamily a} \\texttt{x}"));
  // What the package does anyway may be written; without the author's initials the page has none either.
  assert.deepEqual(["authormarkup=superscript, authormarkupposition=right,authormarkuptext=id", "authormarkup = none"].map(o => look(blankWith(`\\usepackage[${o}]{changes}`)).unsigned), [undefined, true]);
  look(BLANK.replace("[czech]", "[english,main=czech]"));
  assert.equal(gapBetween(look(blankWith("\\usepackage{amsmath}")), "formula", "text"), 21);
  assert.equal(gapBetween(look(BLANK), "formula", "text"), 26.5);
  assert.equal(look(blankWith("\\usepackage{caption}")).captions.figure, 20.15);
  // The same strut stands under a table, 4.35 pt below its last row.
  assert.equal(look(blankWith("\\usepackage{subcaption}")).captions.table, 20.15);
  assert.equal(gapBetween(look(blankWith("\\usepackage{caption}")), "float", "text"), 30.52);
  // Big signs of formulas grow with the text only where the thesis takes them from amsmath or amsfonts.
  const big = line => look(THESIS.replace("\\begin{document}", line + "\n\\begin{document}"), THESIS_SETUP).bigSigns;
  assert.deepEqual([big(""), big("\\usepackage{amsmath}"), big("\\usepackage{amssymb}"), look(blankWith("\\usepackage{amsmath}")).bigSigns], [undefined, 12, 12, undefined]);
});

test("superscripts have the sizes of LaTeX", () => assert.deepEqual([12, 10.95, 14.4, 17.28, 20.74, 24.88, 10, 9, 8].map(scriptSize), [8, 8, 10, 12, 14.4, 20.74, 7, 6, 6]));

test("fonts are those LaTeX picks for the size", () => {
  const names = [[{}, 12], [{}, 10], [{}, 8], [{}, 17.28], [{ bold: true }, 17.28], [{ bold: true }, 10], [{ italic: true }, 12], [{ bold: true, italic: true }, 12],
    [{ caps: true }, 12], [{ family: "mono" }, 12], [{ family: "mono", bold: true }, 12], [{ family: "sans" }, 9], [{ family: "sans", bold: true }, 20.74]].map(([s, n]) => fontOf(s, n));
  assert.deepEqual(names, ["lmroman12-regular.otf", "lmroman10-regular.otf", "lmroman8-regular.otf", "lmroman17-regular.otf", "lmroman12-bold.otf", "lmroman10-bold.otf", "lmroman12-italic.otf",
    "lmroman10-bolditalic.otf", "lmromancaps10-regular.otf", "lmmono12-regular.otf", "lmmonolt10-bold.otf", "lmsans9-regular.otf", "lmsans10-bold.otf"]);
  const rust = readFileSync(new URL("../src-tauri/src/tex_look.rs", import.meta.url), "utf8");
  for (const l of [thesis("BP"), look(SEMESTER, [STYLE]), look(BLANK)]) {
    const used = [l.body, ...l.headings, l.number, l.captions, l.footnotes, l.footnotes.mark, l.footnotes.inText, l.script, ...l.lists.bullets, ...(l.footer ? [l.footer] : [])].map(t => t.font);
    for (const font of [...used, ...l.fonts]) {
      assert.ok(l.fonts.includes(font), font);
      assert.ok(rust.includes(`"${font}"`), font + " is not served");
      assert.ok(spaceOf(l, font, 12).width > 3, font);
    }
  }
  const close = (a, b) => Object.keys(b).forEach(k => assert.ok(Math.abs(a[k] - b[k]) < 0.002, `${k}: ${a[k]} ${b[k]}`));
  close(spaceOf(thesis("BP"), "lmroman12-regular.otf", 12), { width: 3.912, stretch: 1.956, shrink: 1.304 });
  close(spaceOf(look(BLANK), "lmroman12-regular.otf", 12), { width: 3.9166, stretch: 1.9583, shrink: 1.3055 });
  close(spaceOf(look(BLANK), "lmroman12-italic.otf", 12), { width: 4.2, stretch: 1.8, shrink: 1.2 });
  close(spaceOf(thesis("BP"), "lmmono12-regular.otf", 12), { width: 6.18, stretch: 0, shrink: 0 });
});

test("headings are numbered as LaTeX numbers them", () => {
  const n = (l, ...items) => numberHeadings(items.map(([level, flag = ""]) => ({ level, starred: flag.includes("*"), appendix: flag.includes("A") })), l);
  assert.deepEqual(n(thesis("BP"), [1, "*"], [1], [2], [3], [3], [4], [2], [2, "*"], [3], [1], [2], [3], [1, "A"], [2, "A"], [3, "A"], [1, "A*"], [2, "A"], [1, "A"]),
    ["", "1", "1.1", "1.1.1", "1.1.2", "", "1.2", "", "1.2.1", "2", "2.1", "2.1.1", "A", "A.1", "A.1.1", "", "A.2", "B"]);
  assert.deepEqual(n(look(BLANK), [1], [2], [3], [3], [1], [3], [1, "A"], [2, "A"], [3, "A"], [1, "A"]), ["1", "1.1", "1.1.1", "1.1.2", "2", "2.0.1", "A", "A.1", "A.1.1", "B"]);
  assert.deepEqual(n(thesis("BP"), [2], [2, "*"], [1], [9]), ["0.1", "", "1", ""]);
  assert.deepEqual(n(look(BLANK)), []);
});

test("behind a part nobody can read the numbers of headings are not certain", () => {
  const n = (l, ...items) => numberHeadings(items.map(([level, doubt, known, appendix = false]) => ({ level, starred: false, appendix, doubt, known })), l);
  assert.deepEqual(n(look(BLANK), [1], [2], [1, 1], [2], [2], [1]), ["1", "1.1", "?", "?.1", "?.2", "?"]);
  // A chapter that is known counts its sections anew.
  assert.deepEqual(n(thesis("BP"), [1], [2], [2, 2], [3], [1], [2]), ["1", "1.1", "1.?", "1.?.1", "2", "2.1"]);
  assert.deepEqual(n(thesis("BP"), [1], [1, 1], [1, 0, "4"], [2], [1, 0, "", true], [2, 0, "", true]), ["1", "?", "4", "?.1", "A", "A.1"], "the last compile knows one, the appendix has numbers of its own");
});

test("margins of a heading give its distances on a page of line boxes", () => {
  for (const l of [thesis("BP"), look(SEMESTER, [STYLE]), look(BLANK)]) {
    const text = baselineIn(l.body.size, l.body.line);
    assert.ok(Math.abs(text - 10.15) < 0.001);
    l.headings.forEach((h, i) => {
      const at = baselineIn(h.size, h.line);
      assert.ok(Math.abs(h.line - at + h.after + text - gapBetween(l, { heading: i + 1 }, "text")) < 0.01);
      const above = gapBetween(l, "text", { heading: i + 1 });
      if (h.newPage) assert.equal(above, null); else assert.ok(Math.abs(l.body.line - text + h.before + at - above) < 0.01);
    });
    for (const row of [...l.gaps.headings, ...Object.values(l.gaps.from)]) assert.equal(row.length, l.headings.length + 6);
  }
  assert.throws(() => gapBetween(look(BLANK), "text", { heading: 12 }));
});

// ------------------------------------------------------------------------------------------------ real PDFs
const PATH = ["C:/texlive/2025/bin/windows", process.env.PATH].join(process.platform === "win32" ? ";" : ":");
const env = { ...process.env, PATH, Path: PATH };
let missing = false;
try { for (const tool of ["xelatex", "pdflatex"]) execFileSync(tool, ["--version"], { env, stdio: "pipe", windowsHide: true, timeout: 60_000 }); }
catch { missing = "LaTeX is not installed, the look is not compared with a real PDF"; }

const K = 72.27 / 72;
const PARTS = {
  text: "Krátký odstavec.", list: "\\begin{itemize}\n\\item Prvky\n\\item Prvky\n\\end{itemize}", quote: "\\begin{quote}\nKrátký odstavec.\n\\end{quote}", center: "\\begin{center}\nKrátký odstavec.\n\\end{center}",
  equation: "\\begin{equation}Q = 1\\end{equation}", formula: "\\[Q = 1\\]", float: "\\begin{figure}[htbp]\\centering\\rule{100pt}{50pt}\\caption{Popisek}\\end{figure}",
};
/** Lines of every page: baseline and left edge in pt, the text and the font size of its first piece. */
async function pagesOf(file) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({ data: new Uint8Array(readFileSync(file)), verbosity: 0 }).promise, pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p), lines = [];
    for (const i of (await page.getTextContent()).items.filter(i => i.str.trim())) {
      const y = (page.view[3] - i.transform[5]) * K, x = i.transform[4] * K, last = lines.at(-1);
      if (last && Math.abs(last.y - y) < 0.05) { last.text += i.str; last.end = x + i.width * K; }
      else lines.push({ y, x, text: i.str, end: x + i.width * K, size: Math.hypot(i.transform[2], i.transform[3]) * K });
    }
    pages.push(lines);
  }
  await doc.destroy();
  return pages;
}
/** A figure with [H] and a long table: the distances of a figure, and what is other about them (fixedBelow). Under the box of [H] the depth of the text above
 *  ("y", 2.33 pt) does not count; a long table ends with a row, a figure with its caption ("p"). */
const HELD = { fixed: "\\begin{figure}[H]\\centering\\rule{50pt}{50pt}\\caption{Popisek}\\end{figure}", long: "\\begin{longtable}{ll}A & B\\\\\\end{longtable}" };
const heldGap = (l, a, b) => { const as = k => k in HELD ? "float" : k; return gapBetween(l, as(a), as(b)) + (b === "fixed" ? FIXED_ABOVE : 0) + (a === "fixed" ? fixedBelow(l, as(b)) + (as(b) === "float" || b === "formula" && gapBetween(l, "text", b) !== gapBetween(l, "text", "equation") ? 0 : 2.33) : a === "long" ? fixedBelow(l, as(b), LTPOST) + l.body.line * .3 - 2.33 : 0); };
for (const [name, engine] of [["thesis", "xelatex"], ["semester", "pdflatex"], ["article", "pdflatex"]]) test(`the PDF of ${name} has the measured distances`, { skip: missing, timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "pdf-look-"));
  try {
    for (const [file, data] of name === "thesis" ? thesisZip : name === "semester" ? semesterZip : []) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), data); }
    const main = name === "thesis" ? THESIS : name === "semester" ? SEMESTER.replace("\\Fakulta{TUL}", "\\Fakulta{FP}") : BLANK, l = look(main, name === "thesis" ? THESIS_SETUP : name === "semester" ? [STYLE] : []);
    const commands = [...name === "thesis" ? ["chapter"] : [], "section", "subsection", "subsubsection"];
    const kinds = [...Object.keys(PARTS), ...commands.map((_, i) => ({ heading: i + 1 }))], tex = k => typeof k === "object" ? `\\${commands[k.heading - 1]}{Hlava}` : PARTS[k] ?? HELD[k], follow = kinds.filter(b => !l.headings[b.heading - 1]?.newPage);
    const pairs = [...kinds.flatMap(a => follow.map(b => [a, b])), ...kinds.map(a => [a, "fixed"]), ["fixed", "fixed"], ...follow.flatMap(b => [["fixed", b], ["long", b]])];
    const nested = ["Alfa", "Beta", "Gama", "Delty"].map(t => "\\begin{itemize}\n\\item " + t + "\n\\item[] " + t).join("\n") + "\n\\end{itemize}".repeat(4);
    const titles = [[1, "*"], [1], [2], [3], [3], [2, "*"], [2], [3], [1], [3], [1, "A"], [2, "A"], [3, "A"], [1, "A*"], [2, "A"], [1, "A"]].map(([level, flag = ""]) => ({ level, starred: flag.includes("*"), appendix: flag.includes("A") }));
    const long = "Odstavec textu pro měření řádkování a zarážky prvního řádku pokračuje dalšími slovy, dokud se nezalomí na několik řádků stránky, protože jeden řádek nestačí.";
    const body = pairs.map(([a, b]) => `${l.headings[a.heading - 1]?.newPage ? "\\clearpage" : "\\newpage\nZačátky.\n"}\n${tex(a)}\n\n${tex(b)}\n\nZa tím.\n`).join("\n")
      + commands.map(c => `\\newpage\n\\${c}*{Hlava}\n`).join("\n") + `\\newpage\n${long}\n\n${long}\\footnote{Pozn.}\n`
      + `\\newpage\nZačátky.\n\n${nested}\n\n\\begin{table}[htbp]\\centering\\begin{tabular}{|l|l|}\\hline A & B \\\\ \\hline 1 & 2 \\\\ \\hline\\end{tabular}\\caption{Popisek}\\end{table}\n\nZa tím.\n`
      + "\\clearpage\n" + (name === "thesis" ? "\\setcounter{chapter}{0}" : "") + "\\setcounter{section}{0}\n"
      + titles.map((h, i) => `${h.appendix && !titles[i - 1].appendix ? "\\appendix\n" : ""}\\${commands[h.level - 1]}${h.starred ? "*" : ""}{Hlava}\nText.\n`).join("\n");
    writeFileSync(join(dir, "look-test.tex"), main.slice(0, main.indexOf("\\begin{document}")) + "\\usepackage{float,longtable}\n\\begin{document}\n" + body + "\\end{document}\n");
    await new Promise(done => execFile(engine, ["-interaction=nonstopmode", "-no-shell-escape", "look-test.tex"], { cwd: dir, env, windowsHide: true, timeout: 170_000 }, done));
    const pages = await pagesOf(join(dir, "look-test.pdf")), near = (got, expected, what, by = 0.06) => assert.ok(Math.abs(got - expected) <= by, `${name}, ${what}: PDF ${got.toFixed(3)}, look ${expected}`);
    assert.ok(pages.length > pairs.length + commands.length + 2, String(pages.length));
    const under = line => line.y > l.page.top + l.page.textHeight + 5 || line.y < l.page.top; // number of the page, header and footer
    let measured = 0;
    pairs.forEach(([a, b], p) => {
      const lines = pages[p].filter(x => !under(x)).map(x => x.y);
      let at = l.headings[a.heading - 1]?.newPage ? 0 : 1;
      const edges = k => { const first = lines[at]; at += k === "list" ? 2 : 1; return k === "float" || k === "fixed" ? [first - 50 - l.captions.figure, first] : [first, lines[at - 1]]; };
      const above = edges(a), below = edges(b);
      assert.equal(at + 1, lines.length, JSON.stringify([a, b, pages[p]]));
      near(below[0] - above[1], a in HELD || b in HELD ? heldGap(l, a, b) : gapBetween(l, a, b), JSON.stringify([a, b]), a === "fixed" ? .13 : .06);
      measured++;
    });
    commands.forEach((c, i) => {
      const [first] = pages[pairs.length + i].filter(x => !under(x)), h = l.headings[i];
      near(first.y - l.page.top, h.top, "top of " + c, 0.1); near(first.x, l.page.left, "left of " + c); near(first.size, h.size, "size of " + c, 0.01);
    });
    const last = pages[pairs.length + commands.length], text = last.filter(x => !under(x)), number = last.find(x => Math.abs(x.y - l.number.baseline) < 0.06 && x.end > l.page.left + 100);
    near(text[0].y - l.page.top, l.body.first, "first line"); near(text[0].x - l.page.left, l.body.indent, "indent"); near(text[1].y - text[0].y, l.body.line, "line");
    near(text[0].end, l.page.left + l.page.textWidth, "right edge");
    near(text.at(-1).y, l.page.top + l.page.textHeight, "footnote at the bottom of a short page", 0.1);
    assert.ok(number, JSON.stringify(last));
    if (l.number.x === "right") near(number.end, l.page.left + l.page.textWidth, "number"); else near((number.x + number.end) / 2, l.page.left + l.page.textWidth / 2, "number");
    if (l.footer) l.footer.lines.forEach((line, i) => { const found = last.find(x => Math.abs(x.y - l.footer.baselines[i]) < 0.06); near(found.x, l.footer.x, "footer"); assert.equal(found.text.replace(/\s/gu, "").includes(line.replace(/\s/gu, "")), true, found.text); });
    assert.equal(measured, pairs.length);
    // Four lists in one another, each with two items, and a table.
    const [, ...rows] = pages[pairs.length + commands.length + 1].filter(x => !under(x)), step = (i, d, what) => near(rows[i].y - rows[i - 1].y, d, what);
    [0, 1, 2, 3].forEach(i => {
      const { font } = l.lists.bullets[i], word = rows[2 * i].end - rows[2 * i + 1].end;
      near(word, 0, `items of level ${i + 1} (${font})`);
      step(2 * i + 1, l.lists.item[i], "items " + i);
      if (i) step(2 * i, l.lists.enter[i - 1], "nested list " + i);
      near(rows[2 * i + 1].x - l.page.left, l.lists.x[i], "text of level " + (i + 1));
    });
    const table = rows.findIndex(x => x.text === "AB");
    near(rows[table].y - rows[table - 1].y, gapBetween(l, "list", "float") + l.tables.first, "list to table"); step(table + 1, l.tables.row + l.tables.rule, "rows of a table");
    step(table + 2, l.tables.last + l.captions.table, "caption of a table"); assert.ok(rows[table + 2].text.replace(/\s/gu, "").startsWith(l.captions.tableName));
    // The numbers of headings.
    const printed = pages.slice(pairs.length + commands.length + 2).flat().flatMap(x => /^(.*?)\s*Hlava$/u.exec(x.text)?.[1] ?? []);
    assert.deepEqual(printed, numberHeadings(titles, l));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
