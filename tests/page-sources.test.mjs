// The list of literature and the front pages before a compile. The rules were read from real compiles (biber, BibTeX) and from the class.
import test from "node:test";
import assert from "node:assert/strict";
import { frontPages, listNames, listStyle, numberSources, printed, printedText } from "../src/page-sources.ts";
import { countPaper, marksOf, ownCommands } from "../src/page-numbers.ts";
import { readBib } from "../src/word-bib.ts";
import { pagesOf } from "../src/page-sheets-plan.ts";

const R = String.raw;
const book = (key, author, year, title = "Kniha " + key, more = "") => `@book{${key},\n  author = {${author}},\n  title = {${title}},\n  year = {${year}}${more}\n}\n`;
const BIB = readBib(["Novák, Jan", "Zeman, Karel", "Adámek, Petr", "Čermák, Ota", "Bureš, Ivo", "Malá, Eva and Tichá, Jana", "Ševčík, Pavel", "Horák, Jiří"].map((a, i) => book("k" + i, a, 2000 + i)).join("\n") + book("k8", "Horák, Jiří", 1999));
const THESIS = [R`\usepackage[backend=biber,style=iso-numeric,sorting=nyt]{biblatex}\printbibliography[title={Literatura},heading=bibintoc]`];
const bibtex = style => [R`\bibliographystyle{${style}}\bibliography{literatura}`];
const cites = text => { const own = ownCommands([]); return countPaper([marksOf(text, text, own)], own, false).cites; };
const order = (keys, texts, bib = BIB) => numberSources(keys, bib, listStyle(texts))?.map(n => n[0]).join(" ") ?? null;

test("citations in the order of the text, with notes, more sources and footnotes", () => {
  assert.deepEqual(cites(R`\cite{a} \autocite[s.~5]{b,c}\footnote{Viz \parencite[srov.][12]{d}.} \cites[1]{e}[2]{f} \nocite{*} \textcite{g}`), ["a", "b", "c", "d", "e", "f", "*", "g"]);
  const own = ownCommands([R`\newcommand{\zdroj}[1]{(\cite{#1})}`]);
  assert.equal(countPaper([marksOf(R`\zdroj{a}`, R`\zdroj{a}`, own)], own, false).cites, null, "a command of the author cites too");
  assert.equal(countPaper([marksOf(R`\caption{Podle \cite{a}}`, R`\caption{Podle \cite{a}}`, own)], own, false).moving, true);
});
test("sorted by name and year in Czech, or in the order of the text", () => {
  assert.equal(order(["k0", "k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8"], THESIS), "k2 k4 k3 k8 k7 k5 k0 k6 k1");
  assert.equal(order(["k3", "k1", "k3", "k0", "neni"], bibtex("unsrt")), "k3 k1 k0");
  assert.equal(order(["k3", "*", "k1"], bibtex("unsrt")), "k3 k0 k1 k2 k4 k5 k6 k7 k8", "\\nocite{*} takes the rest in the order of the file");
  assert.equal(order(["k3", "k1"], [R`\usepackage[style=numeric,sorting=none]{biblatex}\printbibliography`]), "k3 k1");
  assert.equal(order(["k5", "k1", "k0"], bibtex("plain")), "k5 k0 k1");
});
test("an order that is not certain gives no numbers", () => {
  assert.equal(order(["k3", "k1"], bibtex("plain")), null, "BibTeX does not know where Č belongs");
  assert.equal(order(["k3", "k1"], bibtex("czplain")), null);
  assert.equal(order(["k3"], [R`\usepackage[style=iso-numeric,sorting=nyt]{biblatex}\begin{refsection}\printbibliography\end{refsection}\printbibliography`]), null);
  const two = readBib(book("a", "Novák, Jan", 2001) + book("b", "Novák, Jan", 2001, "Kniha b") + book("c", "de Vries, Hugo", 1900) + book("d", "Říha, Jan", 2001) + book("e", "Rak, Jan", 2001) + book("f", "Adam, Jan", 2001, "Kniha", ",\n  crossref = {a}"));
  assert.equal(order(["a", "b"], THESIS, two), "a b", "the title decides at last");
  assert.equal(order(["a", "c"], THESIS, two), null);
  assert.equal(order(["d", "e"], THESIS, two), "e d");
  assert.equal(order(["a", "f"], THESIS, two), null);
});
test("what is printed", () => {
  assert.deepEqual(printed([], BIB), []);
  assert.deepEqual(printed(["neni", "k1"], BIB).map(e => e.key), ["k1"]);
  assert.equal(printedText(BIB[5], 6, false), "[6] MALÁ, Eva; TICHÁ, Jana. Kniha k5. 2005.");
  assert.equal(printedText(BIB[5], 6, true), "[6] Eva Malá and Jana Tichá. Kniha k5. 2005.");
});
test("the front pages follow the kind of the paper and the PDF of the school", () => {
  const front = (options, start = "male", count = null) => frontPages([R`\documentclass[${options}]{tulthesis}\begin{document}\ThesisStart{${start}}`], () => count);
  for (const [options, count] of [["BP", 3], ["FS,DP", 3], ["Proj", 3], ["", 3], ["Dis,FM", 2], ["Hab", 2], ["Teze", 2], ["Autoref", 2], ["SP", 2]]) assert.equal(front(options).pages.length, count, options);
  assert.equal(front("Dis").title, "Titulní strana a\u00a0prohlášení");
  assert.equal(front("BP", "prilohy/zadani.pdf", 5).pages.length, 5);
  assert.equal(front("BP", "prilohy/zadani.pdf").pages.length, 3, "until the file is read");
});
test("an empty page before an abstract higher than a page is counted", () => {
  const row = more => ({ kind: "box", before: 0, height: 100, tall: 100, forced: true, ...more });
  assert.deepEqual(pagesOf([row(), row({ late: true }), row()], [0, 1, 2], new Map(), null), { pages: [1, 3, 4], total: 4 });
});
test("the name the paper gives its list of literature", () => {
  assert.deepEqual(listNames([R`\printbibliography[title={Použitá literatura},heading=bibintoc]`]), ["Použitá literatura"]);
  assert.deepEqual(listNames([R`\printbibliography[heading=bibintoc, title=Zdroje]`]), ["Zdroje"]);
  assert.deepEqual(listNames([R`\printbibliography[heading=bibintoc,title={\textbf{Prameny} a~literatura}]`]), ["Prameny a literatura"]);
  assert.deepEqual(listNames([R`\addto\captionsczech{\renewcommand{\refname}{Co jsem četl}}`, R`\def\bibname{Knihy}`]), ["Co jsem četl", "Knihy"]);
  assert.deepEqual(listNames([R`\DefineBibliographyStrings{czech}{bibliography = {Odkazy}, references = {Prameny}, page = {s.}}`]), ["Odkazy", "Prameny"]);
  assert.deepEqual(listNames([R`\printbibliography \bibliography{literatura} \chapter{Zdroje}`]), []);
});
// ---- after the critic's round: every order was read from the .bbl of biber and BibTeX
const CSU = "{Český statistický úřad}", entry = (type, key, fields) => "@" + type + "{" + key + ",\n" + Object.entries(fields).map(([k, v]) => "  " + k + " = {" + v + "}").join(",\n") + "\n}\n";
test("an institution in braces is sorted by its whole name", () => {
  const bib = readBib(book("csu", CSU, 2023) + book("dvorak", "Dvořák, Jan", 2018) + book("lee", "Lee, Ann", 2020) + book("n15", "Novák, Petr", 2015) + book("n19", "Novák, Petr", 2019) + book("smith", "Smith, John", 2021));
  assert.equal(order(["smith", "n19", "n15", "lee", "dvorak", "csu"], THESIS, bib), "csu dvorak lee n15 n19 smith");
  const more = readBib(book("tul", "{TUL}", 2020) + book("autodesk", "{Autodesk Inc.}", 2021) + book("who", "{World Health Organization}", 2022) + book("beran", "Beran, Jan", 2020));
  assert.equal(order(["who", "tul", "autodesk", "beran"], THESIS, more), "autodesk beran tul who");
  assert.equal(order(["who", "tul", "autodesk", "beran"], bibtex("plain"), more), "autodesk beran tul who");
});
test("plain sorts sources without an author by their year, and titles without their article", () => {
  const web = readBib(entry("misc", "w1", { title: "Beta", year: 2021 }) + entry("misc", "w2", { title: "Gama", year: 2019 }) + entry("misc", "w3", { title: "Alfa", year: 2023 }));
  assert.equal(order(["w1", "w2", "w3"], bibtex("plain"), web), "w2 w1 w3");
  assert.equal(order(["w1", "w2", "w3"], THESIS, web), "w3 w1 w2", "biber sorts them by the title");
  const same = readBib(book("art", "Smith, John", 2020, "The Art of Control") + book("bas", "Smith, John", 2020, "Basics of Control") + book("met", "Lee, Ann", 2019, "A New Method") + book("mea", "Lee, Ann", 2019, "Measuring"));
  assert.equal(order(["bas", "art", "met", "mea"], bibtex("plain"), same), "mea met art bas");
  assert.equal(order(["bas", "art"], bibtex("abbrv"), readBib(book("art", "Smith, John", 2020) + book("bas", "Smith, Jane", 2019))), "bas art", "abbrv knows only the first letters of the names, so the year decides");
});
test("an accent in the names leaves the order of BibTeX open, a name with a particle that of biber", () => {
  assert.equal(order(["a", "b"], bibtex("plain"), readBib(book("a", "Novák, Jan", 2020) + book("b", "Novotný, Jan", 2020))), null);
  assert.equal(order(["a", "b"], bibtex("plain"), readBib(book("a", "van der Berg, Jan", 2020) + book("b", "Zeman, Jan", 2020))), "a b");
  assert.equal(order(["a", "b"], THESIS, readBib(book("a", "van der Berg, Jan", 2020) + book("b", "Zeman, Jan", 2020))), null);
});
test("a title that begins as a whole other one leaves the order open", () => {
  assert.equal(order(["a", "b"], THESIS, readBib(entry("misc", "a", { title: "Kniha", year: 2017 }) + entry("misc", "b", { title: "Kniha o stroji", year: 2016 }))), null);
  assert.equal(order(["a", "b"], THESIS, readBib(entry("misc", "a", { title: "Kniha", year: 2017 }) + entry("misc", "b", { title: "Kniha", year: 2016 }))), "b a");
});
test("\\nocite before the text of a paper with biblatex takes its sources", () => {
  const text = R`\usepackage{biblatex}\nocite{*}\newcommand{\x}{\nocite{skryty}}\begin{document}Text \cite{k3}.\end{document}`, seen = (...texts) => { const own = ownCommands(texts); return countPaper([marksOf(texts[0], texts[0], own)], own, true).cites; };
  assert.deepEqual(seen(text), ["*", "k3"]);
  assert.deepEqual(seen(R`\input{balicky}\begin{document}Text.\end{document}`, R`\usepackage[style=iso-numeric]{biblatex}\nocite{k1,k2}`), ["k1", "k2"], "also in a file read before the text");
  assert.deepEqual(seen(text.replace("biblatex", "natbib")), ["k3"], "BibTeX writes nothing there");
  assert.equal(printed(["*"], BIB).length, BIB.length);
});
