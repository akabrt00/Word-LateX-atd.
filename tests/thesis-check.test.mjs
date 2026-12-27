// WORD-CHECK-001: the Czech pre-submission check, run on the real template archives the wizard unpacks
// (read in memory, nothing is written to disk) and on edited copies of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { checkThesis, graphicsPathsOf, paperParts, pictureCandidates, NOTE } from "../src/thesis-check.ts";
import { titleSlide } from "../src/details-name.ts";

const R = String.raw;

/** Entries of a ZIP archive (stored or deflated), read with node's own zlib. */
function unzip(path) {
  const buf = readFileSync(new URL(path, import.meta.url));
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  assert.ok(end >= 0, "not a zip: " + path);
  const out = new Map();
  let p = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen).replaceAll("\\", "/");
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    out.set(name, method === 0 ? Buffer.from(data) : method === 8 ? inflateRawSync(data) : null);
  }
  return out;
}

const ARCHIVES = {
  "tul-thesis": ["thesis-tul.zip", "main.tex"],
  "tul-semester": ["semester-tul.zip", "semestralni-prace.tex"],
  "tul-presentation": ["presentation-tul.zip", "main.tex"],
  "tul-poster": ["poster-tul.zip", "main.tex"],
};
const cache = new Map();
/** The project exactly as unpacked from the bundled archive: path -> text (only .tex/.bib) or null. */
function archive(template) {
  if (!cache.has(template)) {
    const entries = unzip(`../resources/templates/${ARCHIVES[template][0]}`);
    const files = new Map();
    for (const [name, data] of entries) files.set(name, /\.(tex|bib)$/i.test(name) ? data.toString("utf8") : null);
    cache.set(template, files);
  }
  return new Map(cache.get(template));
}

/** One exact replacement, as the wizard's patch(): the original must occur exactly once. */
function patch(text, from, to) {
  assert.equal(text.split(from).length, 2, "template changed: " + from);
  return text.replace(from, () => to);
}

/** The project as the wizard creates it (same exact replacements as template_details.rs / semester.rs). */
function wizard(template) {
  const files = archive(template);
  const set = (path, edits) => files.set(path, edits.reduce((text, [a, b]) => patch(text, a, b), files.get(path)));
  if (template === "tul-thesis") {
    set("main.tex", [[R`\documentclass[BP]{tulthesis}`, R`\documentclass[FM,DP]{tulthesis}`], [R`\ThesisStart{male}`, R`\ThesisStart{female}`]]);
    set("nastaveni/udaje.tex", [
      [R`\TULtitle{Ukázková práce}{Example thesis}`, R`\TULtitle{Měření teploty \& vlhkosti}{Measuring temperature}`],
      [R`\TULauthor{Jméno Příjmení}`, R`\TULauthor{Jana Nováková}`],
      [R`\TULprogramme{KÓD}{Název programu}{Programme name}`, R`\TULprogramme{N0714A270005}{Mechatronika}{Mechatronics}`],
      [R`\TULbranch{KÓD}{Název oboru}{Field of study}`, ""],
      [R`\TULsupervisor{Jméno vedoucího}`, R`\TULsupervisor{doc. Ing. Petr Svoboda, Ph.D.}`],
      [R`\TULyear{2026}`, R`\TULyear{2027}`],
    ]);
  } else if (template === "tul-semester") {
    set("semestralni-prace.tex", [
      [R`\Fakulta{TUL}`, R`\Fakulta{FM}`],
      [R`\newcommand{\Predmet}{Modelování a simulace}`, R`\newcommand{\Predmet}{Číslicové řízení}`],
      [R`\newcommand{\NazevPrace}{Semestrální práce}`, R`\newcommand{\NazevPrace}{Regulace teploty}`],
      [R`\newcommand{\AutorPrace}{Ukázkový autor}`, R`\newcommand{\AutorPrace}{Jana Nováková}`],
      [R`\newcommand{\DatumPrace}{20. října 2026}`, R`\newcommand{\DatumPrace}{5. listopadu 2026}`],
    ]);
  } else if (template === "tul-presentation") {
    set("main.tex", [
      [R`\title{Moje první prezentace}`, R`\title{Regulace teploty}`],
      [R`\author{Cvičný autor}`, R`\author{Jana Nováková}`],
      [R`\institute{Cvičné pracoviště}`, R`\institute{Ústav mechatroniky\\ \insertdate}`],
      [R`\date{}`, R`\date{5. listopadu 2026}`],
    ]);
  } else if (template === "tul-poster") {
    set("nastaveni.tex", [
      ["title={Chytrý květináč}", "title={Regulace teploty}"],
      ["subtitle={Otevřená senzorová platforma pro školní laboratoř}", "subtitle={}"],
      ["author={Anna Malá, David Horák, Eliška Veselá}", "author={Jana Nováková}"],
      ["department={Katedra fyziky}", "department={Ústav mechatroniky}"],
      ["contact={smartplanter@tul.cz}", "contact={}"],
      ["website={www.fp.tul.cz}", "website={}"],
      [R`event={Studentská přehlídka 2026\\Ukázkový projekt}`, "event={}"],
    ]);
  }
  return files;
}

function run(files, template, { pdf = "missing", main = ARCHIVES[template]?.[0] ? ARCHIVES[template][1] : "main.tex", extra = [] } = {}) {
  const paperFiles = [], bibs = [];
  for (const [path, text] of files) {
    if (text === null) continue;
    (path.toLowerCase().endsWith(".bib") ? bibs : paperFiles).push({ path, text });
  }
  return checkThesis({ main, files: paperFiles, bibs, projectFiles: [...files.keys(), ".tulwriter/project.json", ...extra], template, pdf });
}
const codes = (result) => result.findings.map((f) => f.code);
const count = (result, code) => codes(result).filter((c) => c === code).length;
const SAMPLE = ["ukazkove-udaje", "ukazkovy-text", "ukazkovy-obrazek", "ukazkova-citace", "poznamka-todo",
  "abstrakt-ukazka", "klicova-slova-ukazka", "abstrakt-prazdny", "klicova-slova-prazdna", "abstrakt-chybi", "klicova-slova-chybi", "uvodni-listy"];

/** Every finding points into the text of its own file. */
function assertPositions(result, files) {
  for (const f of result.findings) {
    if (f.file === "") { assert.equal(f.offset, 0); assert.equal(f.length, 0); continue; }
    const text = files.get(f.file);
    assert.equal(typeof text, "string", `${f.code}: unknown file ${f.file}`);
    assert.ok(f.offset >= 0 && f.offset + f.length <= text.length, `${f.code} out of range in ${f.file}`);
  }
}
const at = (result, files, code) => result.findings.filter((f) => f.code === code).map((f) => files.get(f.file).slice(f.offset, f.offset + f.length));

test("findings are Czech, without LaTeX commands, and the result carries the faculty disclaimer", () => {
  const files = archive("tul-thesis");
  const result = run(files, "tul-thesis");
  assert.equal(NOTE, "Tento seznam není potvrzením požadavků fakulty.");
  assert.equal(result.note, NOTE);
  assert.ok(result.findings.length > 10);
  for (const f of result.findings) {
    assert.ok(["chyba", "upozornění", "informace"].includes(f.severity), f.severity);
    assert.match(f.message, /[áčďéěíňóřšťúůýž]/i, f.message);
    assert.doesNotMatch(f.message, /\\[a-zA-Z]/, f.message);
    assert.doesNotMatch(f.hint, /\\[a-zA-Z]{2,}/, f.hint);
    assert.doesNotMatch(f.message + f.hint, /splňuje|vyhovuje požadavkům|v souladu s pokyny/i);
  }
  assertPositions(result, files);
  // most severe first
  const rank = { chyba: 0, upozornění: 1, informace: 2 };
  for (let i = 1; i < result.findings.length; i++) assert.ok(rank[result.findings[i - 1].severity] <= rank[result.findings[i].severity]);
});

test("the untouched thesis archive reports its sample data, notes, image, citation and abstracts", () => {
  const files = archive("tul-thesis");
  const result = run(files, "tul-thesis");
  const sample = at(result, files, "ukazkove-udaje").sort();
  assert.deepEqual(sample, ["Example thesis", "Field of study", "Jméno Příjmení", "Jméno vedoucího", "KÓD", "KÓD", "Název oboru", "Název programu", "Programme name", "Ukázková práce"]);
  for (const f of result.findings.filter((f) => f.code === "ukazkove-udaje")) assert.equal(f.file, "nastaveni/udaje.tex");
  // 11 TODO notes in main.tex (the explanatory "TODO označuje…" line is not one), 6 in udaje.tex — as zkontrolovat.ps1 counts
  assert.equal(result.findings.filter((f) => f.code === "poznamka-todo" && f.file === "main.tex").length, 11);
  assert.equal(result.findings.filter((f) => f.code === "poznamka-todo" && f.file === "nastaveni/udaje.tex").length, 6);
  assert.ok(at(result, files, "poznamka-todo").every((s) => /TODO/.test(s)));
  assert.deepEqual(at(result, files, "ukazkovy-obrazek"), ["ukazka-mereni.png"]);
  assert.deepEqual(at(result, files, "ukazkova-citace"), ["satrapa-manual"]);
  assert.equal(count(result, "abstrakt-ukazka"), 2);
  assert.equal(count(result, "klicova-slova-ukazka"), 2);
  assert.ok(count(result, "ukazkovy-text") >= 8, String(count(result, "ukazkovy-text")));
  assert.equal(count(result, "uvodni-listy"), 1);
  // the template itself is technically sound: nothing is missing, nothing duplicated, all used
  for (const code of ["odkaz-bez-cile", "citace-bez-zdroje", "chybi-obrazek", "duplicitni-stitek", "obrazek-bez-odkazu", "tabulka-bez-odkazu", "nepouzity-zdroj", "chybi-soubor", "chybi-seznam-zdroju", "revize-zmeny", "revize-komentare"]) {
    assert.equal(count(result, code), 0, code);
  }
  // documentation inside the archive (dokumentace/original/*.tex, refTULTHESIS.bib) is not part of the paper
  assert.ok(result.findings.every((f) => !f.file.startsWith("dokumentace/")));
  assert.deepEqual(result.parts, ["main.tex", "nastaveni/balicky.tex", "nastaveni/cesty-loga.tex", "nastaveni/udaje.tex"]);
  assert.equal(count(result, "pdf-chybi"), 1);
  assert.equal(count(result, "rozsah"), 1);
  assert.ok(result.characters > 200 && result.characters < 1500, String(result.characters));
});

test("a thesis made by the wizard has no sample title data, but the template's body is still reported", () => {
  const files = wizard("tul-thesis");
  const result = run(files, "tul-thesis");
  assert.equal(count(result, "ukazkove-udaje"), 0);
  assert.equal(count(result, "poznamka-todo"), 11 + 6);
  assert.equal(count(result, "ukazkovy-obrazek"), 1);
  assert.equal(count(result, "ukazkova-citace"), 1);
  assert.equal(count(result, "abstrakt-ukazka"), 2);
  assert.equal(count(result, "uvodni-listy"), 1);
  assertPositions(result, files);
});

/** The wizard's thesis with everything of the template replaced by the student's own text. */
function cleanThesis() {
  const files = wizard("tul-thesis");
  const noTodo = (t) => t.replace(/^[ \t]*%[ \t]*TODO:.*\r?\n/gm, "");
  files.set("nastaveni/udaje.tex", noTodo(files.get("nastaveni/udaje.tex")));
  let main = noTodo(files.get("main.tex"));
  main = patch(main, R`\ThesisStart{female}`, R`\ThesisStart{prilohy/zadani-a-prohlaseni.pdf}`);
  main = patch(main, "Doplňte český abstrakt své práce. Tento dokument pouze ověřuje nové uspořádání souborů.",
    "Práce popisuje návrh regulátoru teploty pro malou laboratorní pec a jeho ověření měřením.");
  main = patch(main, "ukázka, uspořádání projektu", "regulace, teplota, PID regulátor");
  main = patch(main, "Replace this text with the abstract of your thesis.", "The thesis describes a temperature controller for a small laboratory furnace.");
  main = patch(main, "example, project structure", "control, temperature, PID controller");
  main = patch(main, "Doplňte poděkování nebo toto prostředí odstraňte.", "Děkuji vedoucímu práce za trpělivost.");
  const body = main.slice(main.indexOf(R`\chapter{Úvod}`), main.indexOf("%%%%%%%%%%%%%%%%%%%%%%%%% POUŽITÁ LITERATURA"));
  main = patch(main, body, [
    R`\chapter{Úvod}`, R`\label{chap:uvod}`,
    R`Teplota v peci se dnes řídí ručně~\cite{novak2020}. Cílem práce je navrhnout automatickou regulaci.`, "",
    R`\chapter{Výsledky}`, R`\label{chap:vysledky}`,
    R`Na cíl z kapitoly~\ref{chap:uvod} navazuje měření v tabulce~\ref{tab:mereni} a na obrázku~\ref{fig:graf}.`,
    R`\begin{table}[ht]`, R`\centering`, R`\caption{Naměřené teploty}`, R`\label{tab:mereni}`,
    R`\begin{tabular}{lr}`, R`Čas & Teplota \\`, R`10 s & 21,5`, R`\end{tabular}`, R`\end{table}`,
    R`\begin{figure}[ht]`, R`  \centering`, R`  \includegraphics[width=.65\textwidth]{graf-teploty}`, R`  \caption{Průběh teploty}`, R`  \label{fig:graf}`, R`\end{figure}`, "",
    R`\chapter{Závěr}`, "Regulátor udržel teplotu v toleranci 1,5 °C.", "", ""].join("\n"));
  main = patch(main, "Přidejte přílohy podle potřeb práce. Pokud přílohy nemáte, odstraňte tuto část podle komentáře výše.", "Zdrojový kód regulátoru je na přiloženém médiu.");
  files.set("main.tex", main);
  files.set("literatura/zdroje.bib", "@book{novak2020,\n  author = {Novák, Jan},\n  title = {Regulace v praxi},\n  year = {2020},\n  publisher = {Academia}\n}\n");
  files.set("obrazky/graf-teploty.pdf", null);
  files.set("prilohy/zadani-a-prohlaseni.pdf", null);
  return files;
}

test("a cleaned thesis reports no sample data and no problems, only the size", () => {
  const files = cleanThesis();
  const result = run(files, "tul-thesis", { pdf: "current" });
  assert.deepEqual(codes(result), ["rozsah"], JSON.stringify(result.findings, null, 1));
  for (const code of SAMPLE) assert.equal(count(result, code), 0, code);
  assert.match(result.findings[0].message, /znak/);
  assert.match(result.findings[0].message, /normostran/);
  assert.match(result.findings[0].hint, /1800/);
  // 1800 characters including spaces = one standard page
  assert.equal(result.pages, Math.round(result.characters / 1800 * 10) / 10);
});

test("broken references, citations, images and labels are errors; unused material is reported softly", () => {
  const files = cleanThesis();
  let main = files.get("main.tex");
  main = patch(main, "Regulátor udržel teplotu v toleranci 1,5 °C.", [
    R`Regulátor udržel teplotu (viz obrázek~\ref{fig:neni} a rovnice~\eqref{eq:neni}, \autoref{tab:neni}).`,
    R`Podle~\cite[s.~5]{novak2020,svoboda2019} a \parencite{NOVAK2020} to stačí.`,
    R`\begin{figure}[ht]\includegraphics{obrazky/chybi.png}\caption{Chybějící}\label{fig:graf}\end{figure}`,
    R`\begin{table}[ht]\caption{Nikde nezmíněná}\label{tab:nikde}\end{table}`,
    R`\begin{figure}[ht]\includegraphics{graf-teploty}\end{figure}`,
  ].join("\n"));
  files.set("main.tex", main);
  files.set("literatura/zdroje.bib", files.get("literatura/zdroje.bib") + "\n@article{nepouzity,\n  title = {Nikdo}\n}\n");
  const result = run(files, "tul-thesis", { pdf: "stale" });
  assertPositions(result, files);
  assert.deepEqual(at(result, files, "odkaz-bez-cile"), ["fig:neni", "eq:neni", "tab:neni"]);
  assert.deepEqual(at(result, files, "citace-bez-zdroje"), ["svoboda2019"]);
  assert.deepEqual(at(result, files, "citace-velikost-pismen"), ["NOVAK2020"]);
  assert.deepEqual(at(result, files, "chybi-obrazek"), ["obrazky/chybi.png"]);
  assert.deepEqual(at(result, files, "duplicitni-stitek"), ["fig:graf"]);
  assert.equal(count(result, "tabulka-bez-odkazu"), 1);
  // the figure with the duplicate label counts as referenced; a figure without a caption cannot be referenced at all
  assert.equal(count(result, "obrazek-bez-odkazu"), 0);
  assert.deepEqual(at(result, files, "nepouzity-zdroj"), ["nepouzity"]);
  assert.equal(count(result, "pdf-zastarale"), 1);
  const severity = (code) => result.findings.find((f) => f.code === code).severity;
  for (const code of ["odkaz-bez-cile", "citace-bez-zdroje", "chybi-obrazek", "duplicitni-stitek"]) assert.equal(severity(code), "chyba", code);
  for (const code of ["tabulka-bez-odkazu", "pdf-zastarale", "citace-velikost-pismen"]) assert.equal(severity(code), "upozornění", code);
  assert.equal(severity("nepouzity-zdroj"), "informace");
  assert.equal(severity("rozsah"), "informace");
});

test("reference variants: lists of targets, hyperref, labels in options, labels built from commands", () => {
  const files = cleanThesis();
  files.set("main.tex", patch(files.get("main.tex"), "Regulátor udržel teplotu v toleranci 1,5 °C.", [
    R`Viz \cref{chap:uvod, tab:mereni,chap:zadna} a \hyperref[chap:vysledky]{výsledky} a \hyperref[chap:jina]{jinde}.`,
    R`\begin{lstlisting}[language=C, label={lst:kod}, caption={Kód}]`, "int x;", R`\end{lstlisting}`,
    R`Výpis~\ref{lst:kod}, kapitola~\ref{chap:\thechapter} a \label{sec:\arabic{x}}\ref{sec:3}.`,
  ].join("\n")));
  const result = run(files, "tul-thesis", { pdf: "current" });
  assertPositions(result, files);
  // lstlisting content is protected, but its label= option still defines a target. A label built by a command
  // (sec:\arabic{x}) may be sec:3, so that reference is only a warning; a reference built by a command is skipped.
  assert.deepEqual(at(result, files, "odkaz-bez-cile"), ["chap:zadna", "chap:jina", "sec:3"]);
  assert.deepEqual(result.findings.filter((f) => f.code === "odkaz-bez-cile").map((f) => f.severity), ["chyba", "chyba", "upozornění"]);
});

test("comments, escaped percent signs and verbatim text never produce findings", () => {
  const files = cleanThesis();
  files.set("main.tex", patch(files.get("main.tex"), "Regulátor udržel teplotu v toleranci 1,5 °C.", [
    R`Regulátor udržel 50\% teploty. % \ref{komentar} \cite{komentar} \label{chap:uvod} \includegraphics{nic}`,
    R`Zlomek řádku\\% \added{v komentáři}`,
    R`\begin{verbatim}`, R`\ref{verb} \cite{verb} \label{chap:uvod} \comment{x}`, R`\end{verbatim}`,
    R`Příkaz \verb|\ref{inline}| se jen vypíše.`,
  ].join("\n")));
  const result = run(files, "tul-thesis", { pdf: "current" });
  assert.deepEqual(codes(result), ["rozsah"], JSON.stringify(result.findings, null, 1));
});

test("leftover review marks are reported once per kind and file, at the first mark", () => {
  const files = cleanThesis();
  files.set("main.tex", patch(files.get("main.tex"), "Regulátor udržel teplotu v toleranci 1,5 °C.",
    R`Regulátor \added[id=JN]{udržel} \deleted{drží} \replaced{teplotu}{tlak} \comment{Ověřit.} a \highlight[comment={Zdroj?}]{v toleranci}.`));
  const result = run(files, "tul-thesis", { pdf: "current" });
  const changes = result.findings.filter((f) => f.code === "revize-zmeny");
  const notes = result.findings.filter((f) => f.code === "revize-komentare");
  assert.equal(changes.length, 1); assert.equal(notes.length, 1);
  assert.match(changes[0].message, /3/); assert.match(notes[0].message, /2/);
  assert.ok(files.get("main.tex").startsWith(R`\added`, changes[0].offset));
  assert.ok(files.get("main.tex").startsWith(R`\comment`, notes[0].offset));
  assert.equal(changes[0].severity, "upozornění");
});

test("chapters in their own files are followed; labels there count and missing parts are errors", () => {
  const files = cleanThesis();
  files.set("main.tex", patch(files.get("main.tex"), R`\chapter{Závěr}`, R`\include{kapitoly/zaver}` + "\n" + R`\input{kapitoly/chybi}` + "\n" + R`\input{kapitoly/necteno.tex}` + "\n" + R`\chapter{Závěr}`));
  files.set("kapitoly/zaver.tex", "\r\n" + R`\chapter{Diskuse}\label{chap:diskuse}` + "\r\nViz kapitolu~" + R`\ref{chap:uvod}` + " a~" + R`\ref{chap:nikde}` + ".\r\n% TODO: dopsat diskusi\r\n");
  files.set("kapitoly/necteno.tex", null);
  files.set("nepouzity.tex", R`\ref{nikam} % TODO: tohle není součást práce`);
  const result = run(files, "tul-thesis", { pdf: "current" });
  assertPositions(result, files);
  assert.ok(result.parts.includes("kapitoly/zaver.tex"));
  assert.ok(!result.parts.includes("nepouzity.tex"));
  assert.deepEqual(at(result, files, "odkaz-bez-cile"), ["chap:nikde"]);
  assert.equal(result.findings.find((f) => f.code === "odkaz-bez-cile").file, "kapitoly/zaver.tex");
  assert.deepEqual(at(result, files, "poznamka-todo"), ["% TODO: dopsat diskusi"]);
  assert.deepEqual(at(result, files, "chybi-soubor"), ["kapitoly/chybi"]);
  assert.deepEqual(at(result, files, "soubor-nezkontrolovan"), ["kapitoly/necteno.tex"]);
  assert.equal(result.findings.find((f) => f.code === "chybi-soubor").severity, "chyba");
  assert.deepEqual(paperParts(files.get("main.tex"), "main.tex").slice(0, 2), ["nastaveni/balicky.tex", "nastaveni/udaje.tex"]);
  assert.ok(paperParts(files.get("main.tex"), "main.tex").includes("kapitoly/zaver.tex"));
});

test("abstracts: empty, missing and partly rewritten ones are told apart", () => {
  const files = cleanThesis();
  let main = files.get("main.tex");
  main = patch(main, "Práce popisuje návrh regulátoru teploty pro malou laboratorní pec a jeho ověření měřením.", "  % sem napíšu abstrakt");
  const en = main.slice(main.indexOf(R`\begin{keywordsEN}`), main.indexOf(R`\end{keywordsEN}`) + R`\end{keywordsEN}`.length);
  main = patch(main, en, "");
  files.set("main.tex", main);
  const result = run(files, "tul-thesis", { pdf: "current" });
  assert.equal(count(result, "abstrakt-prazdny"), 1);
  assert.equal(count(result, "klicova-slova-chybi"), 1);
  assert.match(result.findings.find((f) => f.code === "abstrakt-prazdny").message, /Český abstrakt/);
  assert.match(result.findings.find((f) => f.code === "klicova-slova-chybi").message, /anglická klíčová slova/i);
});

test("a sample-looking key with the student's own bibliographic data is not reported as a sample", () => {
  const files = wizard("tul-thesis");
  files.set("literatura/zdroje.bib", "@manual{satrapa-manual,\n  author = {Satrapa, Pavel},\n  title = {Třída tulthesis pro LaTeX},\n  year = {2023},\n  url = {https://www.nti.tul.cz/~satrapa/}\n}\n");
  assert.equal(count(run(files, "tul-thesis"), "ukazkova-citace"), 0);
});

test("semester work: archive and wizard copy, CRLF offsets, plain bibliography file", () => {
  const raw = archive("tul-semester");
  assert.ok(raw.get("semestralni-prace.tex").includes("\r\n"));
  const r1 = run(raw, "tul-semester");
  assertPositions(r1, raw);
  assert.deepEqual(at(r1, raw, "ukazkove-udaje"), ["Ukázkový autor"]);
  assert.deepEqual(at(r1, raw, "ukazkova-citace"), ["ukazka"]);
  assert.ok(count(r1, "ukazkovy-text") >= 5, String(count(r1, "ukazkovy-text")));
  assert.equal(count(r1, "citace-bez-zdroje"), 0);
  assert.equal(count(r1, "abstrakt-chybi"), 0);
  assert.ok(at(r1, raw, "ukazkovy-text").includes("Tento dokument ukazuje sazbu šablony"));
  const wiz = wizard("tul-semester");
  const r2 = run(wiz, "tul-semester");
  assert.equal(count(r2, "ukazkove-udaje"), 0);
  assert.equal(count(r2, "ukazkova-citace"), 1);
  // cleaned: own text and own source
  let main = wiz.get("semestralni-prace.tex");
  const body = main.slice(main.indexOf(R`\section{Zadání a cíl práce}`), main.indexOf("% Zdroje patří"));
  main = patch(main, body, R`\section{Zadání}` + "\r\nŘešíme regulaci teploty podle~" + R`\cite{novak2020}` + ".\r\n\r\n");
  wiz.set("semestralni-prace.tex", main);
  wiz.set("literatura.bib", "@book{novak2020,\r\n  title = {Regulace v praxi}\r\n}\r\n");
  const r3 = run(wiz, "tul-semester", { pdf: "current" });
  assert.deepEqual(codes(r3), ["rozsah"], JSON.stringify(r3.findings, null, 1));
});

test("presentation and poster: their own sample data; separate variants of the deck are not part of it", () => {
  const raw = archive("tul-presentation");
  const r1 = run(raw, "tul-presentation");
  assertPositions(r1, raw);
  assert.deepEqual(at(r1, raw, "ukazkove-udaje").sort(), ["Cvičné pracoviště", "Cvičný autor", "Moje první prezentace"]);
  assert.equal(count(r1, "ukazkovy-text"), 2);
  assert.deepEqual(r1.parts, ["main.tex"]);
  assert.equal(count(r1, "rozsah"), 0);
  const w1 = run(wizard("tul-presentation"), "tul-presentation");
  assert.equal(count(w1, "ukazkove-udaje"), 0);
  assert.equal(count(w1, "ukazkovy-text"), 2);

  const poster = archive("tul-poster");
  const r2 = run(poster, "tul-poster");
  assertPositions(r2, poster);
  assert.deepEqual(at(r2, poster, "ukazkove-udaje").sort(), ["Anna Malá, David Horák, Eliška Veselá", "Chytrý květináč", "Otevřená senzorová platforma pro školní laboratoř", R`Studentská přehlídka 2026\\Ukázkový projekt`, "smartplanter@tul.cz"]);
  assert.deepEqual(at(r2, poster, "ukazkovy-obrazek"), ["obrazky/prototyp.png"]);
  assert.ok(count(r2, "ukazkovy-text") >= 3);
  assert.equal(count(r2, "chybi-obrazek"), 0);
  assert.equal(count(r2, "obrazek-bez-odkazu"), 0);
  const w2 = run(wizard("tul-poster"), "tul-poster");
  assert.equal(count(w2, "ukazkove-udaje"), 0);
});

test("a blank document: its starter sentence; PDF state unknown is only information", () => {
  const blank = new Map([["main.tex", "\\documentclass[a4paper,12pt]{article}\n\\usepackage[T1]{fontenc}\n\\usepackage{lmodern}\n\\usepackage[czech]{babel}\n\n\\begin{document}\nMůj nový dokument.\n\\end{document}\n"]]);
  const r = run(blank, "blank", { pdf: "unknown", main: "main.tex" });
  assert.deepEqual(at(r, blank, "ukazkovy-text"), ["Můj nový dokument."]);
  assert.equal(r.findings.find((f) => f.code === "pdf-nezname").severity, "informace");
  const own = new Map([["main.tex", blank.get("main.tex").replace("Můj nový dokument.", "Vlastní text, který má " + "slovo ".repeat(420) + "konec.")]]);
  const r2 = run(own, "blank", { pdf: "current", main: "main.tex" });
  assert.deepEqual(codes(r2), ["rozsah"]);
  assert.equal(r2.characters, "Vlastní text, který má ".length + "slovo ".length * 420 + "konec.".length);
  assert.equal(r2.pages, 1.4);
  assert.match(r2.findings[0].message, /1,4 normostrany/);
});

test("a BOM, \\nocite{*} and a bibliography defined in the text are handled", () => {
  const files = new Map([
    ["main.tex", "\uFEFF\\documentclass{article}\n\\begin{document}\nText~\\cite{a} a~\\cite{b}.\n\\nocite{*}\n\\bibliography{zdroje}\n\\begin{thebibliography}{9}\\bibitem{b} B.\\end{thebibliography}\n\\end{document}\n"],
    ["zdroje.bib", "@book{a, title={A}}\n@book{c, title={C}}\n"],
  ]);
  const r = run(files, "blank", { pdf: "current", main: "main.tex" });
  assertPositions(r, files);
  assert.equal(count(r, "citace-bez-zdroje"), 0);
  assert.equal(count(r, "nepouzity-zdroj"), 0);
  files.set("main.tex", files.get("main.tex").replace("\\bibliography{zdroje}", "\\bibliography{jine}"));
  const r2 = run(files, "blank", { pdf: "current", main: "main.tex" });
  assert.deepEqual(at(r2, files, "chybi-seznam-zdroju"), ["jine"]);
});

// Review of WORD-CHECK-001: false errors and floods found by trying to break the check.
const paper = (body, preamble = "") => `\\documentclass{article}\n${preamble}\n\\begin{document}\n${body}\n\\end{document}\n`;

test("a block switched off with \\iffalse … \\fi is not checked; an unsure end leaves the text as it is", () => {
  const files = new Map([["main.tex", paper(R`\iffalse` + "\n" + R`\ref{nic}\includegraphics{nic} \ifnum1=1 x\fi` + "\n" + R`\fi` + "\n" + R`\ref{chybi}`)]]);
  const r = run(files, "blank", { pdf: "current", main: "main.tex" });
  assertPositions(r, files);
  assert.deepEqual(at(r, files, "odkaz-bez-cile"), ["chybi"]);
  assert.equal(count(r, "chybi-obrazek"), 0);
  const open = new Map([["main.tex", paper(R`\iffalse \ref{nic}`)]]);
  assert.deepEqual(at(run(open, "blank", { pdf: "current", main: "main.tex" }), open, "odkaz-bez-cile"), ["nic"], "no \\fi: nothing is hidden");
});

test("parts the check cannot follow make references unsure, not errors, and are named as not checked", () => {
  for (const [how, body] of [["subfile", R`\subfile{kap/uvod}`], ["import", R`\import{kap/}{uvod}`], ["macro", R`\newcommand{\kap}{kap}\input{\kap/uvod}`], ["xr", R`\externaldocument{jina}`]]) {
    const files = new Map([["main.tex", paper(body + R` Viz \ref{u}. \begin{figure}\caption{Graf}\label{f}\end{figure}`)], ["kap/uvod.tex", R`\label{u}\ref{f}`]]);
    const r = run(files, "blank", { pdf: "current", main: "main.tex" });
    assertPositions(r, files);
    const ref = r.findings.find((f) => f.code === "odkaz-bez-cile");
    assert.equal(ref.severity, "upozornění", how);
    assert.equal(count(r, "obrazek-bez-odkazu"), 0, how);
    assert.equal(count(r, "soubor-nezkontrolovan"), how === "xr" ? 0 : 1, how);
  }
  // TeX's own \input name is followed like \input{name}.
  const bare = new Map([["main.tex", paper(R`\input kap/uvod \ref{u}`)], ["kap/uvod.tex", R`\label{u}`]]);
  const rb = run(bare, "blank", { pdf: "current", main: "main.tex" });
  assert.deepEqual(rb.parts, ["main.tex", "kap/uvod.tex"]);
  assert.equal(count(rb, "odkaz-bez-cile"), 0);
  assert.deepEqual(paperParts(bare.get("main.tex"), "main.tex"), ["kap/uvod.tex"]);
});

test("files of the TeX distribution are not missing parts; \\crefrange, braced image names and @xdata are understood", () => {
  const files = new Map([
    ["main.tex", paper(R`\begin{figure}\caption{A}\label{f1}\end{figure}\begin{figure}\caption{B}\label{f2}\end{figure}\crefrange{f1}{f2} \includegraphics{{obr/graf.v2}.pdf}\cite{a}\input{kapitoly/chybi}`,
      R`\input{glyphtounicode}\input{mojemakra.sty}\usepackage{biblatex}\addbibresource{z.bib}`)],
    ["z.bib", "@xdata{spol, publisher={X}}\n@book{a, xdata={spol}}\n"],
  ]);
  const r = run(files, "blank", { pdf: "current", main: "main.tex", extra: ["obr/graf.v2.pdf"] });
  assertPositions(r, files);
  assert.deepEqual(at(r, files, "chybi-soubor"), ["kapitoly/chybi"], "only the chapter is missing");
  assert.equal(count(r, "obrazek-bez-odkazu"), 0);
  assert.equal(count(r, "chybi-obrazek"), 0);
  assert.equal(count(r, "nepouzity-zdroj"), 0);
});

test("a whole exported library of uncited sources is one finding, not thousands", () => {
  const bib = Array.from({ length: 2500 }, (_, i) => `@article{k${i},\r\n  title = {T${i}}\r\n}\r\n`).join("");
  const files = new Map([["main.tex", paper(R`Text \cite{k7}.`, R`\usepackage{biblatex}\addbibresource{knihovna.bib}`)], ["knihovna.bib", bib]]);
  const r = run(files, "blank", { pdf: "current", main: "main.tex" });
  assertPositions(r, files);
  assert.equal(count(r, "nepouzity-zdroj"), 0);
  const one = r.findings.filter((f) => f.code === "nepouzite-zdroje");
  assert.equal(one.length, 1);
  assert.equal(one[0].severity, "informace");
  assert.equal(one[0].message, "V seznamu zdrojů je 2499 necitovaných záznamů.");
  assert.deepEqual(at(r, files, "nepouzite-zdroje"), ["k0"]);
  // A few stay one by one.
  const few = new Map([["main.tex", files.get("main.tex")], ["knihovna.bib", "@book{a,}\n@book{b,}\n@book{k7,}\n"]]);
  assert.deepEqual(at(run(few, "blank", { pdf: "current", main: "main.tex" }), few, "nepouzity-zdroj"), ["a", "b"]);
});

/** The .tex files as Word mode gets them. */
const texFiles = (files) => [...files].filter(([rel, text]) => text !== null && rel.endsWith(".tex")).map(([rel, text]) => ({ rel, text }));

test("the folders of \\graphicspath: the thesis template sets them in a file of a file of the preamble", () => {
  const files = archive("tul-thesis");
  assert.doesNotMatch(files.get("main.tex"), /graphicspath/);
  const folders = graphicsPathsOf("main.tex", texFiles(files));
  assert.equal(folders[0], "obrazky/");
  assert.equal(folders.length, 10, "with the folders of the logos");
  // The sample picture of the template is where these folders say.
  const picture = /\\includegraphics(?:\[[^\]]*\])?\{([^{}]*)\}/.exec(files.get("main.tex"))[1];
  assert.ok(!files.has(picture) && folders.some((dir) => files.has(dir + picture)), picture);
  assert.deepEqual(graphicsPathsOf("main.tex", texFiles(archive("tul-presentation"))), []);
  // Without that file (it could not be read) nothing is found, and nothing fails.
  assert.deepEqual(graphicsPathsOf("main.tex", [{ rel: "main.tex", text: files.get("main.tex") }]), []);
});

test("the folders of \\graphicspath: the last one before the text wins, in the order LaTeX reads the files", () => {
  const paths = (files, main = "main.tex") => graphicsPathsOf(main, Object.entries(files).map(([rel, text]) => ({ rel, text })));
  const doc = (preamble) => R`\documentclass{report}` + "\n" + preamble + "\n" + R`\begin{document}` + "\n" + R`\graphicspath{{v-textu/}}\input{kap}` + "\n" + R`\end{document}`;
  const set = R`\graphicspath{{ze-souboru/}{./dalsi}}`, own = R`\graphicspath{{vlastni/}}`, kap = R`\graphicspath{{kapitola/}}`;
  assert.deepEqual(paths({ "main.tex": doc(own + R`\input{n/cesty}`), "n/cesty.tex": set, "kap.tex": kap }), ["ze-souboru/", "./dalsi"]);
  assert.deepEqual(paths({ "main.tex": doc(R`\input{n/cesty}` + "\n" + own), "n/cesty.tex": set }), ["vlastni/"]);
  assert.deepEqual(paths({ "main.tex": doc(R`\include{n/cesty.tex}`), "N/Cesty.tex": "\uFEFF" + set.replace("}{", "}% logo\r\n  {") + "\r\n" }), ["ze-souboru/", "./dalsi"], "BOM, CRLF, a comment between the folders, the case of the name");
  // Comments and verbatim text set nothing; an escaped percent does not start a comment.
  assert.deepEqual(paths({ "main.tex": doc(`% ${own}\n${R`\input{n/cesty} % \input{n/jine}`}`), "n/cesty.tex": `% ${own}\n${R`100\%`} ${set}\n% ${own}`, "n/jine.tex": own }), ["ze-souboru/", "./dalsi"]);
  // A comment may name \begin{document}: in a file of the preamble, and in the main file before and after the real one.
  const says = R`% nacita se pred \begin{document}` + "\n";
  assert.deepEqual(paths({ "main.tex": doc(R`\input{n/cesty}`), "n/cesty.tex": says + set }), ["ze-souboru/", "./dalsi"]);
  assert.deepEqual(paths({ "main.tex": says + doc(says + own) + "\n" + says }), ["vlastni/"]);
  // The preamble ends in the file that begins the text.
  assert.deepEqual(paths({ "main.tex": R`\input{n/zacatek}` + own, "n/zacatek.tex": set + R`\begin{document}` }), ["ze-souboru/", "./dalsi"]);
  // Files outside the project, unknown names and files reading each other.
  assert.deepEqual(paths({ "main.tex": doc(own + R`\input{../n/cesty}\input{C:/n/cesty}\input{/n/cesty}\input{\cesty}\input{chybi}`), "n/cesty.tex": set }), ["vlastni/"]);
  assert.deepEqual(paths({ "main.tex": doc(R`\input{a}`), "a.tex": own + R`\input{b}`, "b.tex": R`\input{a}\input{main}` + set }), ["ze-souboru/", "./dalsi"]);
  // Only plain folders of the project.
  assert.deepEqual(paths({ "main.tex": doc(R`\graphicspath{{../venku/}{C:/obr/}{/obr/}{\slozka/}{a/../../b/}{obr/}}`) }), ["obr/"]);
  // The main file in a folder: the files and the folders are counted from it.
  assert.deepEqual(paths({ "prace/main.tex": doc(R`\input{n/cesty}`), "prace/n/cesty.tex": set, "n/cesty.tex": own }, "prace/main.tex"), ["ze-souboru/", "./dalsi"]);
  // The text in the editor (the last one given) is newer than the file on the disk.
  assert.deepEqual(graphicsPathsOf("main.tex", [{ rel: "main.tex", text: doc(R`\input{n/cesty}`) }, { rel: "n/cesty.tex", text: own }, { rel: "n/cesty.tex", text: set }]), ["ze-souboru/", "./dalsi"]);
});

test("where a picture is looked for: only in the project, a main file in a folder may point beside itself", () => {
  // graphicx: every folder for one extension, then the next extension.
  assert.deepEqual(pictureCandidates("graf", "", ["obrazky/", "./loga"]).slice(0, 4), ["graf.pdf", "obrazky/graf.pdf", "loga/graf.pdf", "graf.png"]);
  assert.deepEqual(pictureCandidates("obrazky/graf.png", "", ["obrazky/"]), ["obrazky/graf.png", "obrazky/obrazky/graf.png"]);
  const main = R`\graphicspath{{../obrazky/}{../../venku/}{../prace/../loga/}{../../prace/}}` + "\n" + R`\begin{document}`;
  const folders = graphicsPathsOf("prace/main.tex", [{ rel: "prace/main.tex", text: main }]);
  assert.deepEqual(folders, ["../obrazky/", "../prace/../loga/"]);
  assert.deepEqual(pictureCandidates("graf.png", "prace", folders), ["prace/graf.png", "obrazky/graf.png", "loga/graf.png"]);
  assert.deepEqual(pictureCandidates("../obrazky/graf.png", "prace", []), ["obrazky/graf.png"]);
  // Nothing outside the project is ever asked for.
  for (const [path, dir, dirs] of [["../graf.png", "", []], ["../../graf.png", "prace", []], ["C:/graf.png", "", ["obrazky/"]], ["/graf.png", "", []], ["\\\\server\\graf.png", "", []], ["../../../graf.png", "", ["a/b/"]]]) assert.deepEqual(pictureCandidates(path, dir, dirs), [], path);
  assert.deepEqual(pictureCandidates("graf.png", "", ["../", "C:/obr/", "/obr/"]), ["graf.png"]);
});

test("the sample picture of the real thesis template is among the places it is looked for in", () => {
  const files = archive("tul-thesis");
  const picture = /\\includegraphics(?:\[[^\]]*\])?\{([^{}]*)\}/.exec(files.get("main.tex"))[1];
  assert.ok(pictureCandidates(picture, "", graphicsPathsOf("main.tex", texFiles(files))).some((path) => files.has(path)));
});

test("a thesis keeps Údaje práce also when the slides for its defence are the open main file", () => {
  assert.deepEqual(["tul-thesis", "tul-semester", "tul-presentation", "blank", null].map((template) => titleSlide(template, true)), [false, false, true, true, true]);
  assert.deepEqual(["tul-thesis", "tul-semester", "tul-presentation", "blank", null].map((template) => titleSlide(template, false)), [false, false, true, false, false]);
});

test("the button of the details is called Údaje prezentace in a presentation and Údaje práce in a paper", () => {
  const hints = (template, main) => {
    const files = archive(template);
    return checkThesis({ main, files: texFiles(files).map(({ rel, text }) => ({ path: rel, text })), bibs: [], projectFiles: [...files.keys()], template, pdf: "current" }).findings.map((f) => f.hint).join("\n");
  };
  const slides = hints("tul-presentation", "main.tex");
  assert.match(slides, /Soubor → Údaje prezentace/);
  assert.doesNotMatch(slides, /Údaje práce/);
  for (const [template, main] of [["tul-thesis", "main.tex"], ["tul-semester", "semestralni-prace.tex"]]) {
    const paper = hints(template, main);
    assert.match(paper, /Soubor → Údaje práce/, template);
    assert.doesNotMatch(paper, /Údaje prezentace/, template);
  }
});
