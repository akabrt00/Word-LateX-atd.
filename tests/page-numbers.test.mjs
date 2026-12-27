// The numbers of a paper counted from its text. Every expected number was read from the .aux of a compile with TeX Live 2025.
import test from "node:test";
import assert from "node:assert/strict";
import { chooser, countPaper, marksOf, ownCommands } from "../src/page-numbers.ts";
import { mask } from "../src/word-paper.ts";
import { doubtOf, ownCounting } from "../src/page-doubt.ts";
import { applyNumbers } from "../src/word-numbers.ts";
import { scanTargets } from "../src/word-targets.ts";
import { setThesis } from "../src/word-headings.ts";
import { numberHeadings } from "../src/pdf-look.ts";

const R = String.raw;
const count = (text, { thesis = true, setup = "" } = {}) => {
  const own = ownCommands([setup, text]), parts = text.split(/\n\n+/u).map(t => marksOf(t, mask(t, new Set()), own));
  return countPaper(parts, own, thesis);
};
const labels = (...args) => Object.fromEntries([...count(...args).labels].map(([id, at]) => [id, at.number]));
const float = (kind, id, inner = "") => R`\begin{${kind}}[ht]${inner}\caption{Popisek ${id}}\label{${id}}\end{${kind}}`;

test("headings, figures, tables and appendices of a thesis", () => {
  assert.deepEqual(labels(R`\chapter*{Úvod}

${float("figure", "f0")}

\chapter{A}\label{a}

\section{B}\label{b}

${float("table", "t")}

${float("figure", "f1")}

\section*{Bez čísla}\label{hvezda}

\subsection{C}\label{c}

\subsubsection{D}\label{d}

\chapter{E}

${float("figure", "f2")}

\appendix
\chapter{P}\label{p}

${float("table", "tp")}

\section{Q}\label{q}`), { f0: "1", a: "1", b: "1.1", t: "1.1", f1: "1.1", hvezda: "1.1", c: "1.1.1", d: "1.1.1", f2: "2.1", p: "A", tp: "A.1", q: "A.1" });
});
test("a semester paper counts all through and has three levels of sections", () => {
  assert.deepEqual(labels(R`\section{A}\label{a}

${float("figure", "f1")}

\subsection{B}\subsubsection{C}\label{c}

\paragraph{D}\label{d}

\section{E}

${float("figure", "f2")}

\appendix\section{P}\label{p}

\subsection{Q}\label{q}

${float("figure", "f3")}`, { thesis: false }), { a: "1", f1: "1", c: "1.1.1", d: "1.1.1", f2: "2", p: "A", q: "A.1", f3: "3" });
});
test("formulas: rows, \\nonumber, \\tag and subequations", () => {
  const seen = count(R`\chapter{A}

\begin{align}
a &= b \label{r1} \\
c &= d \nonumber \\
e &= \begin{cases} 1 \\ 2 \end{cases} \label{r3}
\end{align}

\begin{align*} a \\ b \end{align*}\[ x \]

\begin{multline} a \\ b \label{ml} \end{multline}

\begin{subequations}\label{sub}
\begin{align} a \label{sa} \\ b \label{sb} \end{align}
\end{subequations}

\begin{equation} x \tag{A1}\label{tag} \end{equation}

\begin{equation} y \label{after} \end{equation}

\begin{gather} a \notag \\ b \end{gather}`);
  assert.deepEqual(Object.fromEntries([...seen.labels].map(([id, at]) => [id, at.number])), { r1: "1.1", r3: "1.2", ml: "1.3", sub: "1.4", sa: "1.4a", sb: "1.4b", tag: "A1", after: "1.5" });
  assert.deepEqual(seen.parts.map(p => p.equations.map(e => e.number)), [[], ["1.1", "1.2"], [], ["1.3"], ["1.4a", "1.4b"], [], ["1.5"], ["1.6"]]);
});
test("parts of figures, more captions in one float, a longtable and \\captionof", () => {
  assert.deepEqual(labels(R`\chapter{A}

\begin{figure}\begin{subfigure}{3cm}\caption{a}\label{sa}\end{subfigure}\begin{subfigure}{3cm}\caption{b}\label{sb}\end{subfigure}\caption{Celek}\label{s}\end{figure}

\begin{figure}\begin{minipage}{3cm}\caption{a}\label{m1}\end{minipage}\begin{minipage}{3cm}\caption{b}\label{m2}\end{minipage}\end{figure}

\begin{longtable}{l}\caption{Dlouhá}\label{long}\\ A \\ \end{longtable}

\begin{center}\captionof{table}{Mimo}\label{of}\end{center}

\begin{table}\caption*{Bez}\end{table}

${float("table", "t")}`), { sa: "1.1a", sb: "1.1b", s: "1.1", m1: "1.2", m2: "1.3", long: "1.1", of: "1.2", t: "1.3" });
});
test("notes, lists, listings and theorems", () => {
  assert.deepEqual(labels(R`\chapter{A}Text\footnote{První.} a\footnote{Druhá.\label{n}} dál.\label{za}

\begin{enumerate}\item a \item\label{i} b \begin{enumerate}\item c\item\label{ii} d\end{enumerate}\item e\end{enumerate}

\begin{lstlisting}[caption={Výpis},label=l1]
x \label{nic}
\end{lstlisting}

\begin{veta}\label{v} Text \end{veta}`, { setup: R`\newtheorem{veta}{Věta}[chapter]` }), { n: "2", za: "1", i: "2", ii: "2b", l1: "1.1", v: "1.1" });
});
test("what cannot be counted has no number, until the next chapter", () => {
  const setup = R`\newcommand{\obr}[2]{\begin{figure}\caption{#1}\label{#2}\end{figure}}\newenvironment{ram}{\begin{center}\obr{a}{b}}{\end{center}}`;
  assert.deepEqual(labels(R`\chapter{A}\label{a}

${float("figure", "f1")}

\obr{Popisek}{f2}

${float("figure", "f3")}

${float("table", "t")}

\chapter{B}

${float("figure", "f4")}`, { setup }), { a: "1", f1: "1.1", Popisek: null, f2: null, f3: null, t: "1.1", f4: "2.1" });
  assert.equal(labels(R`\begin{ram}\end{ram}

${float("figure", "f")}`, { setup, thesis: false }).f, null);
  assert.deepEqual(labels(R`\chapter{A}\label{a}

\input{neznamy}

\chapter{B}\label{b}`), { a: "1", b: null });
  assert.equal(labels(R`\ifx\a\b\section{A}\fi

\section{B}\label{b}`, { thesis: false }).b, null);
});
test("comments, code and the preamble count nothing; a label written twice has no number", () => {
  assert.deepEqual(labels(R`\input{balicky}\begin{document}\chapter{A}
%\chapter{B}
\verb|\chapter{C}|\label{a}

\section{D}\label{x}

\section{E}\label{x}`), { a: "1", x: null });
});

const aux = (labels, captions = [], known = true) => ({ known, labels, captions, elsewhere: [], cites: [], places: labels.map(([id], i) => [id, String(i + 1), "figure.caption.1"]) });
const PAPER = R`\section{A}\label{a}

${float("figure", "f1")}

${float("figure", "f2")}

\begin{figure}\caption{Bez štítku}\end{figure}`, SEM = { thesis: false };
const AUX = aux([["a", "1"], ["f1", "1"], ["f2", "2"]], [["section", "A", "1"], ["figure", "Popisek f1", "1"], ["figure", "Popisek f2", "2"], ["figure", "Bez štítku", "3"]]);
const shown = s => [Object.fromEntries(s.aux.labels), s.aux.captions.map(c => c[2]).join(" ")];
test("before the first compile the counted numbers are shown, after it those of the compile", () => {
  const choose = chooser(), one = count(PAPER, SEM);
  assert.deepEqual(shown(choose(one, aux([], [], false), "none")), [{ a: "1", f1: "1", f2: "2" }, "1 1 2 3"]);
  assert.deepEqual(shown(choose(one, AUX, "current")), [{ a: "1", f1: "1", f2: "2" }, "1 1 2 3"]);
  assert.equal(choose(one, AUX, "current"), choose(one, AUX, "current"), "nothing is chosen twice");
});
test("after an edit all numbers move together", () => {
  const choose = chooser();
  choose(count(PAPER, SEM), AUX, "current");
  const more = count(R`\section{Nová}

${float("figure", "novy")}

${PAPER.replace(float("figure", "f2"), "")}`, SEM);
  assert.deepEqual(shown(choose(more, AUX, "old")), [{ novy: "1", a: "2", f1: "2" }, "1 1 2 2 3"], "f2 is gone, a reference to it leads nowhere");
  assert.deepEqual(shown(chooser()(more, AUX, "old")), [{ novy: "1", a: "2", f1: "2", f2: "?" }, "1 1 2 2 3"], "also when the paper was opened with that text");
});
test("a counter that something unseen moves keeps the numbers of the compile", () => {
  const strange = aux([["a", "1"], ["f1", "4"], ["f2", "5"]], [["section", "A", "1"], ["figure", "Popisek f1", "4"], ["figure", "Popisek f2", "5"], ["figure", "Bez štítku", "6"]]);
  for (const states of [["current", "old"], ["old"]]) {
    const choose = chooser();
    let last;
    for (const state of states) last = choose(count(PAPER, SEM), strange, state);
    assert.deepEqual(shown(last), [{ a: "1", f1: "4", f2: "5" }, "1 4 5 6"], states.join());
    assert.deepEqual(shown(choose(count(PAPER + "\n\n" + float("figure", "novy"), SEM), strange, "old")), [{ a: "1", f1: "4", f2: "5", novy: "?" }, "1 4 5 6 ?"]);
  }
});
test("a formula without a \\label follows the one above it", () => {
  const text = [R`\begin{equation} a \end{equation}`, R`\begin{equation} b \label{b} \end{equation}`, R`\begin{align} c \\ d \end{align}`].join("\n\n"), numbers = s => [...s.things.values()].join(" ");
  assert.equal(numbers(chooser()(count(text, SEM), aux([["b", "2"]]), "current")), "1 2 3 4");
  assert.equal(numbers(chooser()(count(text, SEM), aux([["b", "5"]]), "current")), " 5 6 7", "something unseen moved the counter");
});
test("numbers nobody can count stay from the compile only while nothing moved", () => {
  const setup = R`\newcommand{\obr}[2]{\begin{figure}\caption{#1}\label{#2}\end{figure}}`, text = R`${float("figure", "f1")}

\obr{Popisek}{f2}

${float("figure", "f3")}`, last = aux([["f1", "1"], ["f2", "2"], ["f3", "3"]]), choose = chooser(), one = o => ({ ...SEM, setup, ...o });
  assert.deepEqual(Object.fromEntries(choose(count(text, one()), last, "current").aux.labels), { f1: "1", f2: "2", f3: "3", Popisek: "?" });
  assert.deepEqual(Object.fromEntries(choose(count(text + "\n\nText.", one()), last, "old").aux.labels), { f1: "1", f2: "2", f3: "3", Popisek: "?" });
  assert.deepEqual(Object.fromEntries(choose(count(float("figure", "f0") + "\n\n" + text, one()), last, "old").aux.labels), { f0: "1", f1: "2", f2: "?", f3: "?", Popisek: "?" });
});

/** The numbers above the text (page-doubt.ts, numberHeadings) and those a reference to the same headings shows, by the label. A part of a blank line each. */
const both = (text, thesis = true, setup = "") => {
  const names = ["chapter", "section", "subsection", "subsubsection"].slice(thesis ? 0 : 1), counts = ownCounting([setup, text], thesis), list = [], ids = [];
  let doubt = 0, appendix = false;
  for (const part of text.split(/\n\n+/u)) {
    if (part.startsWith("\\appendix")) appendix = true;
    const m = /^\\(chapter|section|subsection|subsubsection)(\*?)\{[^{}]*\}\s*(?:\\label\{([^{}]*)\})?/u.exec(part), more = doubtOf(mask(part, new Set()), counts, thesis)?.heading;
    if (!m) { if (more) doubt = doubt ? Math.min(doubt, more) : more; continue; }
    list.push({ level: names.indexOf(m[1]) + 1, starred: !!m[2], appendix, ...doubt ? { doubt } : {} }); ids.push(m[3]); doubt = 0;
  }
  const above = numberHeadings(list, { headings: thesis ? [1, 1, 1, 0].map(n => ({ numbered: !!n })) : [1, 1, 1].map(n => ({ numbered: !!n })) }), at = new Map(chooser()(count(text, { thesis, setup }), null, "none").aux.labels);
  return ids.flatMap((id, i) => id ? [[id, above[i], at.get(id)]] : []);
};
test("a reference shows the number that stands above its heading, also when only a part of it is known", () => {
  const PAPER = R`\chapter{A}\label{a}

\input{neznamy}

\section{B}\label{b}

\chapter{C}\label{c}

\section{D}\label{d}

\appendix

\chapter{E}\label{e}

\section{F}\label{f}`;
  assert.deepEqual(both(PAPER), [["a", "1", "1"], ["b", "?.?", "?.?"], ["c", "?", "?"], ["d", "?.1", "?.1"], ["e", "A", "A"], ["f", "A.1", "A.1"]]);
  const setup = R`\newcommand{\oddil}[1]{\section{#1}}`, OWN = R`\chapter{A}\label{a}

\oddil{X}

\section{B}\label{b}

\subsection{G}\label{g}

\chapter{C}\label{c}

\section{D}\label{d}

${float("figure", "o")}`;
  assert.deepEqual(both(OWN, true, setup), [["a", "1", "1"], ["b", "1.?", "1.?"], ["g", "1.?.1", "1.?.1"], ["c", "2", "2"], ["d", "2.1", "2.1"]]);
  assert.equal(labels(OWN, { setup }).o, "2.1");
  assert.deepEqual(both(R`\section{A}\label{a}

\setcounter{subsection}{4}

\subsection{B}\label{b}

\section{C}\label{c}

\subsection{D}\label{d}`, false), [["a", "1", "1"], ["b", "1.?", "1.?"], ["c", "2", "2"], ["d", "2.1", "2.1"]]);
  // A command of the author that begins the appendices: nobody knows which chapters are letters.
  assert.deepEqual(both(R`\chapter{A}\label{a}

\prilohy

\chapter{B}\label{b}`, true, R`\newcommand{\prilohy}{\appendix}`), [["a", "1", "1"], ["b", "?", "?"]]);
});
test("a figure behind a file nobody can read has its number again from the next chapter that has one", () => {
  const at = labels(R`\chapter{A}

\input{neznamy}

${float("figure", "f")}

\appendix

\chapter{B}

${float("figure", "g")}`);
  assert.deepEqual(at, { f: null, g: "A.1" });
});
// ---- after the critic's round: papers compiled with TeX Live 2025, opened again and edited
const numbersOf = s => Object.fromEntries(s.aux.labels), at = (labels, places = {}) => ({ ...aux(labels), places: labels.map(([id], i) => [id, String(i + 1), places[id] ?? ""]) });
const OWN = R`\newcommand{\be}{\begin{equation}}\newcommand{\ee}{\end{equation}}\newcommand{\obr}[3]{\begin{figure}\includegraphics{#1}\caption{#2}\label{#3}\end{figure}}`;
const OBR = R`\chapter{Úvod}\label{chap:uvod}

\obr{a.png}{Stroj}{fig:stroj}

\be F = m a \label{eq:sila} \ee

${float("figure", "fig:druhy")}

\chapter{Teorie}\label{chap:teorie}

${float("figure", "fig:treti")}`, OBR_AUX = { ...at([["chap:uvod", "1"], ["fig:stroj", "1.1"], ["eq:sila", "1.1"], ["fig:druhy", "1.2"], ["chap:teorie", "2"], ["fig:treti", "2.1"]], { "chap:uvod": "chapter.1", "fig:stroj": "figure.caption.4", "eq:sila": "equation.1.1", "fig:druhy": "figure.caption.5", "chap:teorie": "chapter.2", "fig:treti": "figure.caption.6" }),
  captions: [["chapter", "Úvod", "1"], ["figure", "Stroj", "1.1"], ["figure", "Popisek fig:druhy", "1.2"], ["chapter", "Teorie", "2"], ["figure", "Popisek fig:treti", "2.1"]] };
test("a compiled paper opened again shows the numbers of its .aux, also those made by commands of the author", () => {
  const right = { "chap:uvod": "1", "fig:stroj": "1.1", "eq:sila": "1.1", "fig:druhy": "1.2", "chap:teorie": "2", "fig:treti": "2.1" };
  for (const states of [["old"], ["current"], ["current", "old"]]) {
    const choose = chooser();
    let last;
    for (const state of states) last = choose(count(OBR, { setup: OWN }), OBR_AUX, state);
    const seen = numbersOf(last);
    assert.deepEqual(Object.fromEntries(Object.keys(right).map(id => [id, seen[id]])), right, states.join());
    assert.equal(last.aux.captions.map(c => c[2]).join(" "), "1 1.2 2 2.1", states.join());
  }
  // A counting that contradicts the .aux: the compile holds.
  const listing = id => R`\begin{lstlisting}[caption={V ${id}},label=${id}]` + "\nx\n" + R`\end{lstlisting}`, text = "\\chapter{A}\n\n" + listing("lst:1") + "\n\n\\chapter{B}\n\n" + listing("lst:2");
  assert.deepEqual(numbersOf(chooser()(count(text), { ...at([["lst:1", "1"], ["lst:2", "2"]]), captions: [["chapter", "A", "1"], ["chapter", "B", "2"]] }, "old")), { "lst:1": "1", "lst:2": "2" });
});
test("behind a change only what can be counted has a number, before it the compile holds", () => {
  const choose = chooser(), more = text => choose(count(text, { setup: OWN }), OBR_AUX, "old");
  choose(count(OBR, { setup: OWN }), OBR_AUX, "current");
  assert.equal(numbersOf(more(OBR + "\n\nText."))["fig:druhy"], "1.2");
  // Another picture by the same command: nobody counts how many it makes.
  let now = numbersOf(more(OBR.replace(R`\obr{a.png}`, () => R`\obr{b.png}{Nový}{fig:novy}` + "\n\n" + R`\obr{a.png}`)));
  assert.deepEqual([now["fig:novy"], now["fig:stroj"], now["fig:druhy"], now["fig:treti"], now["eq:sila"]], ["1.1", "?", "?", "2.1", "1.1"], "the place of the first one has its number");
  now = numbersOf(more(OBR.replace(R`\chapter{Teorie}`, () => R`\obr{b.png}{Nový}{fig:novy}` + "\n\n" + R`\chapter{Teorie}`)));
  assert.deepEqual([now["fig:stroj"], now["fig:druhy"], now["fig:novy"], now["fig:treti"]], ["1.1", "1.2", "?", "2.1"]);
  now = numbersOf(more(R`\chapter{Nová}` + "\n\n" + OBR));
  assert.deepEqual([now["chap:teorie"], now["fig:stroj"], now["fig:treti"]], ["3", "?", "3.1"]);
  // A \label behind the command may be of the chapter, so it does not take the number of the picture.
  assert.equal(numbersOf(more(OBR.replace("fig:stroj}", "fig:stroj} \\label{txt}")))["txt"], "?");
});
test("a paper changed while it was closed is not taken for the compiled one", () => {
  const opened = text => numbersOf(chooser()(count(text, { setup: OWN }), OBR_AUX, "old")), eq = id => R`\begin{equation} a \label{${id}} \end{equation}`;
  let now = opened(OBR.replace(/\\be .*\n\n/u, ""));
  assert.deepEqual([now["fig:druhy"], now["eq:sila"]], ["1.2", "?"], "a formula that is gone changes no figure");
  now = opened(OBR.replace(float("figure", "fig:druhy") + "\n\n", "").replace(R`\chapter{Teorie}`, m => m + "\n\n" + float("figure", "fig:druhy")));
  assert.deepEqual([now["fig:druhy"], now["fig:treti"], now["chap:teorie"]], ["2.1", "2.2", "2"], "a figure moved to another chapter");
  const last = at([["a", "1"], ["b", "2"], ["fig", "1"]], { a: "equation.1", b: "equation.2", fig: "figure.1" });
  assert.deepEqual(numbersOf(chooser()(count([eq("nova"), eq("a"), eq("b")].join("\n\n"), SEM), last, "old")), { nova: "1", a: "2", b: "3", fig: "?" });
  assert.deepEqual(numbersOf(chooser()(count([R`\begin{equation} x \end{equation}`, eq("a"), eq("b"), float("figure", "fig")].join("\n\n"), SEM), { ...last, captions: [["figure", "Popisek fig", "1"]] }, "old")), { a: "2", b: "3", fig: "1" }, "without a \\label: what cannot be seen makes no number lower");
});
test("a \\label before its \\caption has the number of the section, the caption its own", () => {
  const before = id => R`\begin{figure}\centering\label{${id}}\includegraphics{a}\caption{Popisek ${id}}\end{figure}`, text = [R`\section{A}`, R`\section{B}\label{s}`, before("p1"), before("p2")].join("\n\n");
  const drawn = (shown, source = text) => applyNumbers(scanTargets(source), shown.aux).filter(t => t.list === "figure").map(t => t.number).join(" "), one = count(text, SEM);
  const last = { ...at([["s", "2"], ["p1", "2"], ["p2", "2"]], { s: "section.2", p1: "section.2", p2: "figure.1" }), captions: [["section", "A", "1"], ["section", "B", "2"], ["figure", "Popisek p1", "1"], ["figure", "Popisek p2", "2"]] };
  for (const [state, from] of [["none", null], ["old", last], ["current", last]]) {
    const shown = chooser()(one, from, state);
    assert.deepEqual([numbersOf(shown).p1, numbersOf(shown).p2, drawn(shown)], ["2", "2", "1 2"], state);
  }
  assert.equal(drawn({ aux: last }), "1 2", "also without the look of the PDF");
  // With the caption package the PDF has ?? there.
  setThesis(true);
  try {
    const thesis = [R`\chapter{A}`, float("figure", "f", R`\includegraphics{a}`), before("p")].join("\n\n"), shown = chooser()(count(thesis, { setup: R`\usepackage{caption}` }), null, "none");
    assert.deepEqual([numbersOf(shown), drawn(shown, thesis)], [{ f: "1.1", p: "?" }, "1.1 1.2"]);
  } finally { setThesis(false); }
});
test("\\subfloat: the \\label in its caption or beside its picture", () => {
  const text = R`\chapter{A}\section{S}

\begin{figure}\subfloat[Levá]{\includegraphics{a}\label{l}}\subfloat[Pravá\label{p}]{\includegraphics{b}}\subfloat{\label{t}\includegraphics{c}}\caption{Celek}\label{c}\end{figure}

\begin{figure}\subcaptionbox{První\label{b1}}{\includegraphics{a}}\subcaptionbox{Druhá\label{b2}}[3cm]{\includegraphics{b}}\caption{Druhý}\label{d}\end{figure}`;
  assert.deepEqual(labels(text), { l: "1.1a", p: "1.1b", t: "1.1c", c: "1.1", b1: "1.2a", b2: "1.2b", d: "1.2" });
  // The headings go on moving after an edit.
  const choose = chooser(), last = at([["l", "1.1a"], ["p", "1.1b"], ["t", "1.1c"], ["c", "1.1"], ["b1", "1.2a"], ["b2", "1.2b"], ["d", "1.2"], ["s", "1.1"]]), one = text.replace(R`\section{S}`, m => m + R`\label{s}`);
  choose(count(one), last, "current");
  const now = numbersOf(choose(count(R`\chapter{Nová}` + "\n\n" + one), last, "old"));
  assert.deepEqual([now.s, now.l, now.c, now.d], ["2.1", "2.1a", "2.1", "2.2"]);
});
test("one label the compile numbers otherwise does not stop the headings", () => {
  const text = R`\chapter{A}\label{a}

\section{B}\label{b}

Text\label{divny}.`, last = at([["a", "1"], ["b", "1.1"], ["divny", "7"]]), choose = chooser();
  assert.equal(numbersOf(choose(count(text), last, "current")).divny, "7");
  assert.equal(numbersOf(choose(count(text + "\n\nDál."), last, "old")).divny, "7");
  assert.deepEqual(numbersOf(choose(count(R`\chapter{Nová}` + "\n\n" + text), last, "old")), { a: "2", b: "2.1", divny: "?" });
});
test("a \\tag outside the numbered environments, and \\footnotetext", () => {
  assert.deepEqual(labels(R`\chapter{A}

\[ E = mc^2 \tag{*}\label{hv} \]

\[ F = ma \label{bez} \]

Text\footnotemark{} dál.\footnotetext{Poznámka\label{fn}}\label{za}`), { hv: "*", bez: null, fn: "1", za: "1" });
  const choose = chooser(), text = R`\chapter{A}` + "\n\n" + R`\[ x \tag{*}\label{hv} \]`;
  assert.equal(numbersOf(choose(count(text), at([]), "current")).hv, "*", "the host reads no such number from the .aux");
  assert.equal(numbersOf(choose(count(R`\chapter{N}` + "\n\n" + text), at([]), "old")).hv, "*");
});
test("numbers the paper makes its own way are not counted", () => {
  const SUB = R`\chapter{A}

\begin{figure}\begin{subfigure}{3cm}\caption{a}\label{l}\end{subfigure}\caption{C}\label{c}\end{figure}

\begin{lstlisting}[caption={V},label=v]
x
\end{lstlisting}`;
  assert.deepEqual(labels(SUB), { l: "1.1a", c: "1.1", v: "1.1" });
  assert.deepEqual(labels(SUB, { setup: R`\renewcommand{\thesubfigure}{(\alph{subfigure})}\lstset{numberbychapter=false, basicstyle=\ttfamily}` }), { l: null, c: "1.1", v: null });
  assert.deepEqual(numbersOf(chooser()(count(SUB, { setup: R`\lstset{numberbychapter=false}` }), { ...at([["l", "1.1a"], ["c", "1.1"], ["v", "1"]]), captions: [["chapter", "A", "1"], ["figure", "C", "1.1"]] }, "old")), { l: "1.1a", c: "1.1", v: "1" });
});
test("definitions in the text and what stands behind its end count nothing", () => {
  assert.deepEqual(labels(R`\begin{document}\section{A}

\newcommand{\ram}[1]{\begin{figure}\caption{#1}\end{figure}}
\def\cast#1{\section{#1}}

\begin{figure}\caption{X}\label{f}\end{figure}

\section{B}\label{b}

\end{document}

\section{C}\label{c}`, SEM), { f: "1", b: "2" });
});
// commands of the author that begin and end something
test("what \\be begins, ends with \\ee: a \\label behind it is not of the formula", () => {
  const setup = R`\newcommand{\be}{\begin{equation}}\newcommand{\ee}{\end{equation}}\newenvironment{obrazek}{\begin{figure}\centering}{\end{figure}}`;
  const text = R`\chapter{A}\label{a}

\be x \label{e1} \ee

\begin{obrazek}\includegraphics{a}\caption{O}\label{o}\end{obrazek}

Dál.`, last = { ...at([["a", "1"], ["e1", "1.1"], ["o", "1.1"]], { a: "chapter.1", e1: "equation.1.1", o: "figure.caption.2" }), captions: [["chapter", "A", "1"], ["figure", "O", "1.1"]] };
  assert.deepEqual(numbersOf(chooser()(count(text, { setup }), last, "old")), { a: "1", e1: "1.1", o: "1.1" });
  const live = more => { const choose = chooser(); choose(count(text, { setup }), last, "current"); return numbersOf(choose(count(more, { setup }), last, "old")); };
  assert.deepEqual([live(text.replace("Dál.", R`Dál\label{za}.`)).za, live(text.replace(R`\ee`, () => R`\ee\label{za}`)).za], ["1", "1"]);
  // Changed while it was closed: a formula of the author's own command moved over the other one, or one added.
  const two = text.replace("Dál.", () => R`\be y \label{e2} \ee`), both = { ...last, labels: [...last.labels, ["e2", "1.2"]], places: [...last.places, ["e2", "2", "equation.1.2"]] }, opened = t => numbersOf(chooser()(count(t, { setup }), both, "old"));
  assert.deepEqual([opened(two).e1, opened(two).e2], ["1.1", "1.2"]);
  const moved = two.replace(R`\be x \label{e1} \ee`, "@").replace(R`\be y \label{e2} \ee`, () => R`\be x \label{e1} \ee`).replace("@", () => R`\be y \label{e2} \ee`);
  assert.deepEqual([opened(moved).e1, opened(moved).e2, opened(moved).o], ["?", "?", "1.1"]);
  const added = opened(R`\be z \label{e0} \ee` + "\n\n" + two);
  assert.deepEqual([added.e0, added.e1, added.e2], ["?", "?", "?"]);
});
test("the lists of the compile come file after file, main.aux first", () => {
  const text = R`\chapter{A}

\section{Shrnutí}

${float("figure", "f1")}

\chapter{B}

\section{Jiný}

\section{Shrnutí}

${float("figure", "f2")}

\begin{algorithm}\caption{P}\label{x}\end{algorithm}`;
  // The first chapter is in a file of \include.
  const last = { ...at([["f2", "2.1"], ["x", "1"], ["f1", "1.1"]]), captions: [["chapter", "B", "2"], ["section", "Jiný", "2.1"], ["section", "Shrnutí", "2.2"], ["figure", "Popisek f2", "2.1"], ["chapter", "A", "1"], ["section", "Shrnutí", "1.1"], ["figure", "Popisek f1", "1.1"]] };
  for (const state of ["old", "current"]) {
    const shown = chooser()(count(text), last, state);
    assert.deepEqual([numbersOf(shown), shown.aux.captions.map(c => c[2]).join(" ")], [{ f1: "1.1", f2: "2.1", x: "1" }, "1 1.1 1.1 2 2.1 2.2 2.1"], state);
  }
});
test("a heading moved while the paper was closed", () => {
  const text = R`\section{A}\label{a}

\subsection{B}\label{b}

\subsubsection{C}\label{c}`, last = { ...at([["a", "1"], ["b", "1.1"], ["c", "1.1.1"]]), captions: [["section", "A", "1"], ["subsection", "B", "1.1"]] };
  const opened = t => numbersOf(chooser()(count(t, SEM), last, "old")), [a, b, c] = text.split("\n\n");
  assert.deepEqual(opened(text), { a: "1", b: "1.1", c: "1.1.1" });
  assert.deepEqual(opened([a, c, b].join("\n\n")), { a: "1", c: "1.0.1", b: "1.1" });
});
test("something nobody sees moves a counter between two figures", () => {
  const text = R`\ifx\a\b\begin{figure}\caption{P}\end{figure}\fi` + "\n\n" + float("figure", "a") + "\n\nText.\n\n" + float("figure", "b"), last = { ...at([["a", "2"], ["b", "4"]]), captions: [["figure", "P", "1"], ["figure", "Popisek a", "2"], ["figure", "Popisek b", "4"]] }, choose = chooser();
  assert.deepEqual(numbersOf(choose(count(text, SEM), last, "current")), { a: "2", b: "4" });
  assert.equal(numbersOf(choose(count(text.replace(float("figure", "a"), ""), SEM), last, "old")).b, "?", "not the 2 that stood in its place");
});
test("a figure or a small heading with a new \\label, added while the paper was closed", () => {
  const OWN2 = OWN + R`\newcommand{\dve}{\begin{figure}\caption{x}\end{figure}}`, text = [float("figure", "a"), R`\dve`, float("figure", "b")].join("\n\n"), last = { ...at([["a", "1"], ["b", "3"]]), captions: [["figure", "Popisek a", "1"], ["figure", "x", "2"], ["figure", "Popisek b", "3"]] };
  const opened = (t, from = last, setup = OWN2) => numbersOf(chooser()(count(t, { ...SEM, setup }), from, "old"));
  assert.deepEqual(opened(text), { a: "1", b: "3" });
  assert.equal(opened(text.replace(R`\dve`, () => float("figure", "c") + "\n\n" + R`\dve`)).b, "?", "the list of the compile would have a place for it");
  const small = R`\section{A}

\subsubsection{N}\label{n}

Text\label{t}`, from = { ...at([["t", "1"]]), captions: [["section", "A", "1"]] };
  assert.equal(opened(small, from).t, "1.0.1");
});
test("pictures of one title, one of them by a command of the author", () => {
  const same = id => R`\begin{figure}\caption{Stejný}\label{${id}}\end{figure}`, text = [R`\obr{a.png}{Stejný}{a}`, R`\obr{b.png}{Stejný}{b}`, same("c"), float("figure", "d"), R`\begin{figure}\caption{Stejný}\end{figure}`].join("\n\n");
  const last = { ...at([["a", "1"], ["b", "2"], ["c", "3"], ["d", "4"]]), captions: ["Stejný", "Stejný", "Stejný", "Popisek d", "Stejný"].map((c, i) => ["figure", c, String(i + 1)]) };
  const shown = chooser()(count(text, { ...SEM, setup: OWN }), last, "old"), now = numbersOf(shown);
  assert.deepEqual([now.a, now.b, now.c, now.d], ["1", "2", "3", "4"]);
});
test("a \\label before its \\caption behind a command of the author", () => {
  const setup = OWN + R`\usepackage{caption}`, text = R`\section{A}

\obr{a.png}{T}{a}\label{t}

\begin{figure}\includegraphics{b}\label{p}\caption{P}\end{figure}`, last = { ...at([["a", "1"], ["t", "1"]]), captions: [["section", "A", "1"], ["figure", "T", "1"], ["figure", "P", "2"]] }, choose = chooser();
  choose(count(text, { ...SEM, setup }), last, "current");
  assert.equal(numbersOf(choose(count(text + "\n\n\\section{B}", { ...SEM, setup }), last, "old")).p, "?", "the PDF has ?? there");
});
test("what the last compile left out in an \\if… has no number", () => {
  const no = R`\ifnum 1<0 \begin{figure}\caption{N}\label{n}\end{figure}\fi`, last = { ...at([["a", "1"], ["b", "2"]]), captions: [["figure", "Popisek a", "1"], ["figure", "Popisek b", "2"]] }, choose = chooser(), text = [float("figure", "a"), no, float("figure", "b")];
  assert.deepEqual(numbersOf(choose(count(text.join("\n\n"), SEM), last, "current")), { a: "1", b: "2", n: "?" });
  assert.equal(numbersOf(choose(count([no, ...text.filter(t => t !== no), "Dál."].join("\n\n"), SEM), last, "old")).n, "?");
});
test("other changes made while the paper was closed", () => {
  const opened = (t, from, setup = OWN) => numbersOf(chooser()(count(t, { setup }), from, "old"));
  // The first picture by \obr: its third argument is the name of a \label, says the definition.
  const one = R`\chapter{A}` + "\n\n" + float("figure", "f"), last = { ...at([["f", "1.1"]]), captions: [["chapter", "A", "1"], ["figure", "Popisek f", "1.1"]] };
  assert.equal(opened(one, last).f, "1.1");
  assert.equal(opened(one.replace("}\n\n", () => "}\n\n" + R`\obr{a.png}{N}{fig:n}` + "\n\n"), last).f, "?");
  const optional = R`\newcommand{\pic}[2][fig:x]{\begin{figure}\caption{#2}\label{#1}\end{figure}}`, by = t => one.replace("}\n\n", () => "}\n\n" + t + "\n\n");
  assert.equal(opened(by(R`\pic[fig:n]{N}`), last, optional).f, "?");
  // A table that is moved to another chapter, although a section moved too.
  const table = float("table", "t"), text = [R`\chapter{A}`, R`\section{S}`, R`\chapter{B}`, R`\section{T}`, table], from = { ...at([["t", "2.1"]]), captions: [["chapter", "A", "1"], ["section", "S", "1.1"], ["chapter", "B", "2"], ["section", "T", "2.1"], ["table", "Popisek t", "2.1"]] };
  assert.equal(opened(text.join("\n\n"), from).t, "2.1");
  assert.equal(opened([text[0], text[1], table, text[3], text[2]].join("\n\n"), from).t, "1.1");
  // One in an \if… moved to another chapter: whether it is printed, nobody knows.
  const maybe = R`\ifnum 1<2 \begin{figure}\caption{M}\label{m}\end{figure}\fi`, there = { ...at([["m", "1.1"]]), captions: [["chapter", "A", "1"], ["figure", "M", "1.1"], ["chapter", "B", "2"]] };
  assert.equal(opened([text[0], maybe, text[2]].join("\n\n"), there).m, "1.1");
  assert.equal(opened([text[0], text[2], maybe].join("\n\n"), there).m, "?");
  // An appendix moved before \appendix; the titles stand in the same order.
  const app = [R`\chapter{A}\label{a}`, R`\appendix`, R`\chapter{P}\label{p}`, R`\chapter{Q}\label{q}`], was = { ...at([["a", "1"], ["p", "A"], ["q", "B"]]), captions: [["chapter", "A", "1"], ["chapter", "P", "A"], ["chapter", "Q", "B"]] };
  assert.deepEqual(opened(app.join("\n\n"), was), { a: "1", p: "A", q: "B" });
  assert.deepEqual(opened([app[0], app[2], app[1], app[3]].join("\n\n"), was), { a: "1", p: "2", q: "A" });
});
