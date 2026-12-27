// WORD-CHECK-001: "Kontrola před odevzdáním" in Czech. Pure: it gets the texts of the paper's files, its
// .bib files, the project's file list, the template id and the PDF state, and returns findings with the
// file, the position in that file's text (UTF-16 offset into the exact text given, BOM and CRLF included),
// a severity and a Czech message. It reads only; nothing is written. It never claims faculty compliance.
//
// Severity rule: "chyba" = the PDF will show "??" or a missing file (broken reference, citation, image,
// part, duplicate label); "upozornění" = content to look at (sample data, notes, unused figures, leftover
// review marks, PDF state); "informace" = for the record only (unused sources, size, front pages).
//
// The sample values come from the bundled template archives (resources/templates/*.zip): the exact
// declarations the wizard replaces (template_details.rs, semester.rs) and the list in the thesis
// template's own nastroje/zkontrolovat.ps1. Values are compared exactly, so a student's own text that
// merely resembles a sample is never reported.
import { detailsNameFor, titleSlide } from "./details-name.ts";
import { scanMarks } from "./trackmarkup.ts";

export type Severity = "chyba" | "upozornění" | "informace";
export type PdfState = "missing" | "stale" | "current" | "unknown";

export interface Finding {
  /** Project-relative path with forward slashes; "" for the whole project (PDF state, size). */
  file: string;
  offset: number;
  length: number;
  severity: Severity;
  code: string;
  message: string;
  hint: string;
}

export interface PaperFile { path: string; text: string; }

export interface CheckInput {
  /** The main .tex file. */
  main: string;
  /** Texts of the paper's .tex files; files the main file does not reach are ignored. */
  files: PaperFile[];
  bibs: PaperFile[];
  /** Every file of the project (images, PDFs…), relative paths. */
  projectFiles: string[];
  /** "tul-thesis", "tul-semester", "tul-presentation", "tul-poster", "blank" or null. */
  template: string | null;
  pdf: PdfState;
}

export interface CheckResult {
  findings: Finding[];
  /** Files of the paper that were checked, main first, in the order they are reached. */
  parts: string[];
  /** Characters of the running text including spaces (see `rozsah`). */
  characters: number;
  /** characters / 1800, one decimal. */
  pages: number;
  note: string;
}

export const NOTE = "Tento seznam není potvrzením požadavků fakulty.";
export const STANDARD_PAGE = 1800;
/** Above this many uncited entries in one .bib file they are reported as one finding. */
const MAX_UNUSED = 10;

// ----- paths -----

function normPath(path: string): string {
  const out: string[] = [];
  for (const seg of path.replace(/\\/g, "/").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === ".." && out.length && out[out.length - 1] !== "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}
const dirOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const absolute = (path: string) => /^([a-zA-Z]:|[\\/])/.test(path) || /^[a-z]+:\/\//i.test(path);
const hasExt = (path: string) => /\.[a-zA-Z0-9]{1,5}$/.test(path.slice(path.lastIndexOf("/") + 1));

// ----- masking: comments and verbatim text become spaces, offsets stay -----

const VERBATIM = new Set(["verbatim", "verbatim*", "Verbatim", "Verbatim*", "BVerbatim", "lstlisting", "minted", "comment"]);

interface Masked { text: string; comments: [number, number][]; }

function mask(src: string): Masked {
  const out = src.split("");
  const comments: [number, number][] = [];
  const blank = (from: number, to: number) => { for (let k = from; k < to; k++) if (out[k] !== "\n" && out[k] !== "\r") out[k] = " "; };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === "\\") {
      if (src.startsWith("\\begin{", i)) {
        const close = src.indexOf("}", i + 7);
        const name = close > 0 ? src.slice(i + 7, close) : "";
        if (VERBATIM.has(name)) {
          // The \begin line's options stay readable (lstlisting's label=…); the content and \end go.
          let from = close + 1;
          if (src[from] === "[") { const e = closeBracket(src, from); if (e > 0 && !src.slice(from, e).includes("\n\n")) from = e + 1; }
          const end = `\\end{${name}}`;
          const at = src.indexOf(end, from);
          const stop = at < 0 ? src.length : at + end.length;
          blank(from, stop); i = stop - 1; continue;
        }
      }
      const verb = /^\\verb\*?([^a-zA-Z\s*])/.exec(src.slice(i, i + 8));
      if (verb) {
        const start = i + verb[0].length, close = src.indexOf(verb[1], start), line = src.indexOf("\n", start);
        if (close >= 0 && (line < 0 || close < line)) { blank(i, close + 1); i = close; continue; }
      }
      // \iffalse … \fi: a block the author switched off. Left as it is when its \fi cannot be found for sure.
      if (src.startsWith("\\iffalse", i) && !/[a-zA-Z@]/.test(src[i + 8] ?? "")) {
        const stop = falseEnd(src, i + 8);
        if (stop > 0) { blank(i, stop); i = stop - 1; continue; }
      }
      i++; continue;
    }
    if (ch === "%") {
      const line = src.indexOf("\n", i), stop = line < 0 ? src.length : line;
      const end = stop > i && src[stop - 1] === "\r" ? stop - 1 : stop;
      comments.push([i, end]); blank(i, end); i = stop - 1;
    }
  }
  return { text: out.join(""), comments };
}

/** End of the \fi that closes an \iffalse whose name ends at `from`, counting nested conditionals; -1 if unsure. */
function falseEnd(src: string, from: number): number {
  const re = /\\newif\s*\\if[a-zA-Z@]*|\\(if[a-zA-Z@]*|fi)(?![a-zA-Z@])|%[^\n]*/g;
  re.lastIndex = from;
  let depth = 1;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (!m[1] || escaped(src, m.index)) continue;
    if (m[1] !== "fi") depth++;
    else if (--depth === 0) return m.index + m[0].length;
  }
  return -1;
}

// ----- reading commands -----

function closeBrace(t: string, open: number): number {
  let depth = 0;
  for (let i = open; i < t.length; i++) {
    const ch = t[i];
    if (ch === "\\") i++;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
  }
  return -1;
}

function closeBracket(t: string, open: number): number {
  let depth = 0;
  for (let i = open + 1; i < t.length; i++) {
    const ch = t[i];
    if (ch === "\\") i++;
    else if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === "]" && depth <= 0) return i;
  }
  return -1;
}

interface Arg { from: number; to: number; optional: boolean; }

/** Optional [..] and mandatory {..} arguments after `at`, up to `groups` mandatory ones (inner ranges). */
function readArgs(t: string, at: number, groups: number): { args: Arg[]; end: number } {
  const args: Arg[] = [];
  let i = at, found = 0;
  // With no mandatory argument wanted, only the optional ones are read (\printbibliography[…]).
  while (found < groups || groups === 0) {
    let j = i;
    while (t[j] === " " || t[j] === "\t") j++;
    if (t[j] === "\r") j++;
    if (t[j] === "\n") { j++; while (t[j] === " " || t[j] === "\t") j++; }
    if (t[j] === "[") {
      const e = closeBracket(t, j);
      if (e < 0) break;
      args.push({ from: j + 1, to: e, optional: true }); i = e + 1;
    } else if (t[j] === "{" && found < groups) {
      const e = closeBrace(t, j);
      if (e < 0) break;
      args.push({ from: j + 1, to: e, optional: false }); i = e + 1; found++;
    } else break;
  }
  return { args, end: i };
}

/** A backslash at `at` that is itself escaped (`\\ref` is a line break followed by "ref"). */
function escaped(t: string, at: number): boolean {
  let n = 0;
  for (let i = at - 1; i >= 0 && t[i] === "\\"; i--) n++;
  return n % 2 === 1;
}

interface Command { name: string; at: number; args: Arg[]; end: number; }

function commands(t: string, names: string, groups: number | ((name: string) => number)): Command[] {
  const out: Command[] = [];
  const re = new RegExp(String.raw`\\(${names})(?![a-zA-Z@])\*?`, "g");
  for (const m of t.matchAll(re)) {
    if (escaped(t, m.index!)) continue;
    const n = typeof groups === "number" ? groups : groups(m[1]);
    const { args, end } = readArgs(t, m.index! + m[0].length, n);
    out.push({ name: m[1], at: m.index!, args, end });
  }
  return out;
}
const mandatory = (c: Command) => c.args.filter((a) => !a.optional);

/** Comma-separated keys inside [from, to) with their exact positions. */
function keysIn(t: string, from: number, to: number): { key: string; at: number }[] {
  const out: { key: string; at: number }[] = [];
  let start = from;
  for (const piece of t.slice(from, to).split(",")) {
    const lead = piece.length - piece.trimStart().length;
    const key = piece.trim();
    if (key) out.push({ key, at: start + lead });
    start += piece.length + 1;
  }
  return out;
}
const opaqueKey = (key: string) => /[\\#{}]/.test(key);
const norm = (s: string) => s.replace(/[\s~]+/g, " ").trim();

// ----- what the paper consists of -----

const INCLUDES = "input|include";
/** Ways of bringing in another file that the check does not follow (or a document whose labels it cannot see). */
const NOT_FOLLOWED = /\\(subfile|subfileinclude|import|subimport|includefrom|inputfrom|subincludefrom|subinputfrom|externaldocument)(?![a-zA-Z@])\*?/g;
/** Files of the TeX distribution itself that papers bring in with \input (never in the project). */
const SYSTEM_INPUTS = new Set(["glyphtounicode", "glyphtounicode.tex", "epsf", "epsf.tex", "xy", "pictex", "mathpazo"]);

interface Include { at: number; end: number; from: number; to: number; }

/** \input{…}, \include{…} and TeX's own `\input name` in a masked text, with the range of the file name. */
function includes(t: string): Include[] {
  const out: Include[] = [];
  for (const c of commands(t, INCLUDES, 1)) {
    const arg = mandatory(c)[0];
    if (arg) { out.push({ at: c.at, end: c.end, from: arg.from, to: arg.to }); continue; }
    if (c.name !== "input" || c.args.length) continue;
    const bare = /^[ \t]+([^\s{}%\\]+)/.exec(t.slice(c.end, c.end + 260));
    if (bare) { const from = c.end + bare[0].length - bare[1].length; out.push({ at: c.at, end: from + bare[1].length, from, to: from + bare[1].length }); }
  }
  return out;
}

function partPath(raw: string, mainDir: string): string | null {
  const name = raw.trim().replace(/^"(.*)"$/, "$1");
  if (!name || /[\\#]/.test(name) || absolute(name)) return null;
  const path = normPath(mainDir + name);
  return hasExt(path) ? path : path + ".tex";
}

/** Files an \input or \include in `text` names, resolved like LaTeX does (relative to the main file's
 *  folder, ".tex" added when there is no extension). Lets the caller gather the parts to check. */
export function paperParts(text: string, mainPath: string): string[] {
  const dir = dirOf(normPath(mainPath));
  const out: string[] = [];
  for (const arg of includes(mask(text).text)) {
    const path = partPath(text.slice(arg.from, arg.to), dir);
    if (path && !out.includes(path)) out.push(path);
  }
  return out;
}

// ----- where TeX looks for pictures -----

/** The folders of one \graphicspath{{a/}{b/}} of a masked text, as written. */
function foldersOf(t: string, c: Command): string[] {
  const a = mandatory(c)[0];
  return a ? [...t.slice(a.from, a.to).matchAll(/\{([^{}]*)\}/g)].map((m) => m[1].trim()).filter((dir) => dir && !absolute(dir)) : [];
}

/** The folders TeX looks for pictures in when the text begins, relative to the main file: the last \graphicspath of the
 *  preamble, read in the order LaTeX reads it with the files it brings in by \input and \include (the thesis template
 *  sets it in nastaveni/cesty-loga.tex). Only files given here are read, and only plain folders of the project count.
 *  Of two files with the same name the later one is taken (the editor is newer than the disk). */
export function graphicsPathsOf(main: string, files: { rel: string; text: string }[]): string[] {
  const texts = new Map(files.map((f) => [normPath(f.rel).toLowerCase(), f.text]));
  const mainDir = dirOf(normPath(main)), START = "\\begin{document}";
  const reading = new Set<string>();
  let last: string[] = [], left = 200;
  /** False once the text of the paper begins: nothing after it belongs to the preamble. */
  const read = (path: string): boolean => {
    const key = path.toLowerCase(), whole = texts.get(key);
    if (whole === undefined || reading.has(key) || left-- <= 0) return true;
    reading.add(key);
    const cut = whole.lastIndexOf(START);
    let t = mask(cut < 0 ? whole : whole.slice(0, cut + START.length)).text;
    // Only a comment names it there: the file is read to its end.
    if (cut >= 0 && !t.endsWith(START)) t = mask(whole).text;
    const begins = t.indexOf(START);
    const steps = [...commands(t, "graphicspath", 1).map((c) => ({ at: c.at, folders: foldersOf(t, c), file: "" })),
      ...includes(t).map((x) => ({ at: x.at, folders: null, file: t.slice(x.from, x.to) }))].sort((a, b) => a.at - b.at);
    for (const step of steps) {
      if (begins >= 0 && step.at > begins) break;
      if (step.folders) { last = step.folders; continue; }
      const target = partPath(step.file, mainDir);
      if (target && !read(texts.has(target.toLowerCase()) ? target : normPath(mainDir + step.file.trim()))) return false;
    }
    reading.delete(key);
    return begins < 0;
  };
  read(normPath(main));
  return last.filter((dir) => !/[\\%#$&~^]/.test(dir) && inProject(normPath(mainDir + dir))).slice(0, 24);
}
/** A normalized path that does not lead out of the project ("../" of a main file in a folder may stay inside). */
const inProject = (path: string) => path !== ".." && !path.startsWith("../");

/** Where TeX looks for a picture, relative to the project: the path as written, then in the folders of \graphicspath.
 *  Only places in the project; the host (hybrid_lab.rs) checks every one again and takes no "..". */
export function pictureCandidates(path: string, mainDir: string, folders: string[]): string[] {
  // The order of graphicx with XeTeX and pdfTeX: a PDF before a PNG, each extension tried in every folder.
  const exts = /\.(?:png|jpe?g|pdf|eps)$/i.test(path) ? [""] : [".pdf", ".png", ".jpg", ".jpeg", ".eps"];
  const out = new Set<string>();
  if (absolute(path)) return [];
  for (const ext of exts) for (const folder of ["", ...folders]) {
    const at = normPath([mainDir, folder, path + ext].join("/"));
    if (!absolute(folder) && inProject(at)) out.add(at);
  }
  return [...out];
}

// ----- sample data of the bundled templates -----

/** Declarations whose arguments the wizard fills (template_details.rs) and the list in zkontrolovat.ps1. */
const SAMPLE_ARGS: { command: string; values: string[]; what: string[]; form: boolean }[] = [
  { command: "TULtitle", values: ["Ukázková práce", "Example thesis"], what: ["český název práce", "anglický název práce"], form: true },
  { command: "TULauthor", values: ["Jméno Příjmení"], what: ["jméno autora"], form: true },
  { command: "TULprogramme", values: ["KÓD", "Název programu", "Programme name"], what: ["kód studijního programu", "název studijního programu", "anglický název studijního programu"], form: true },
  { command: "TULbranch", values: ["KÓD", "Název oboru", "Field of study"], what: ["kód oboru", "název oboru", "anglický název oboru"], form: true },
  { command: "TULsupervisor", values: ["Jméno vedoucího"], what: ["jméno vedoucího práce"], form: true },
  // presentation-tul.zip, main.tex
  { command: "title", values: ["Moje první prezentace"], what: ["název prezentace"], form: true },
  { command: "author", values: ["Cvičný autor"], what: ["autor prezentace"], form: true },
  { command: "institute", values: ["Cvičné pracoviště"], what: ["pracoviště"], form: true },
];
/** semester-tul.zip: \newcommand{\AutorPrace}{Ukázkový autor}. Title, subject and date are plausible real values. */
const SAMPLE_DEFS: { macro: string; value: string; what: string }[] = [
  { macro: "AutorPrace", value: "Ukázkový autor", what: "jméno autora" },
];
/** poster-tul.zip, nastaveni.tex (\postersetup keys). Department and web are plausible real values. */
const SAMPLE_KEYS: { key: string; value: string; what: string }[] = [
  { key: "title", value: "Chytrý květináč", what: "název posteru" },
  { key: "subtitle", value: "Otevřená senzorová platforma pro školní laboratoř", what: "podnázev posteru" },
  { key: "author", value: "Anna Malá, David Horák, Eliška Veselá", what: "autoři posteru" },
  { key: "contact", value: "smartplanter@tul.cz", what: "kontakt" },
  { key: "event", value: "Studentská přehlídka 2026\\\\Ukázkový projekt", what: "akce" },
];
/** Sentences of the templates' sample text (abstracts are checked separately). */
const SAMPLE_TEXT = [
  // thesis-tul.zip, main.tex
  "Popište motivaci, cíl a rozsah vlastní práce",
  "Dokumentace původní šablony je uvedena jako příklad zdroje",
  "Vysvětlete, jak získáte podklady a jak budete vyhodnocovat výsledky",
  "Uveďte vlastní výsledky, jejich interpretaci a omezení",
  "neobsahuje skutečné měření",
  "Syntetické hodnoty pro kontrolu sazby",
  "Syntetický graf pro vyzkoušení obrázku",
  "slouží pouze k ověření sazby",
  "Shrňte splnění cíle, hlavní výsledky a možnosti další práce",
  "Doplňte poděkování nebo toto prostředí odstraňte",
  "Přidejte přílohy podle potřeb práce",
  // semester-tul.zip, semestralni-prace.tex
  "Tento dokument ukazuje sazbu šablony",
  "Nahraďte tento odstavec vlastním zadáním",
  "Popište použité metody, potvrzené vstupy a předpoklady řešení",
  "Následující citace pouze ukazuje sazbu",
  "Doplňte vlastní ověřené výsledky a zhodnocení cíle práce",
  "Ukázkové údaje ani bibliografii nepřebírejte",
  // presentation-tul.zip, main.tex
  "Toto je moje první vlastní věta",
  "Zde stručně uvedu postup a výsledek",
  // poster-tul.zip, obsah.tex
  "Ruční záznam stavu rostlin je pomalý",
  "Sestavit prototyp a ověřit čtení jednotlivých senzorů",
  "Ilustrační AI fotografie pro ukázku šablony",
  "Demonstrační hodnoty pro ukázku rozvržení",
  "Ukázkový odkaz na web TUL",
  // the blank document (workspace.rs, BLANK_MAIN)
  "Můj nový dokument.",
];
const SAMPLE_TEXT_RE = SAMPLE_TEXT.map((s) => new RegExp(s.split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s~]+"), "g"));
/** Bibliography entries of the templates, recognised by their own note, not by the key. */
const SAMPLE_BIB = ["Ukázka bibliografického záznamu", "Ukázkový název knihy"];

const ABSTRACTS: { env: string; name: string; keywords: boolean; sample: (s: string) => boolean }[] = [
  { env: "abstractCZ", name: "Český abstrakt", keywords: false, sample: (s) => s.includes("Doplňte český abstrakt své práce") || s.includes("Tento dokument pouze ověřuje nové uspořádání souborů") },
  { env: "keywordsCZ", name: "Česká klíčová slova", keywords: true, sample: (s) => s === "ukázka, uspořádání projektu" },
  { env: "abstractEN", name: "Anglický abstrakt", keywords: false, sample: (s) => s.includes("Replace this text with the abstract of your thesis") },
  { env: "keywordsEN", name: "Anglická klíčová slova", keywords: true, sample: (s) => s === "example, project structure" },
];

const REFS = "ref|eqref|autoref|Autoref|pageref|cref|Cref|cpageref|Cpageref|nameref|Nameref|vref|Vref|vpageref|labelcref|namecref|nameCref|subref|fullref";
const CITE_NOT = new Set(["citestyle", "citereset", "citesetup", "citename", "citelinkfalse"]);
const FLOATS = /\\begin\{(figure|table|sidewaysfigure|sidewaystable|wrapfigure|wraptable|SCfigure|SCtable)(\*?)\}/g;
const IMAGE_EXT = [".pdf", ".png", ".jpg", ".jpeg", ".eps", ".jbig2", ".jb2", ".mps"];
const SLIDES = new Set(["tul-presentation", "tul-poster"]);
const SLIDE_CLASSES = new Set(["beamer", "tulpresentation", "tulposter"]);

// ----- Czech numbers -----

const plural = (n: number, one: string, few: string, many: string) => n === 1 ? one : n >= 2 && n <= 4 ? few : many;
const number = (n: number) => n >= 10000 ? String(n).replace(/\B(?=(\d{3})+$)/g, "\u00a0") : String(n);
const decimal = (n: number) => String(n).replace(".", ",");
const clip = (s: string, max = 90) => { const t = norm(s); return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t; };
/** Readable text of a caption for a hint: commands dropped, their text kept. */
const readable = (tex: string) => clip(tex.replace(/\\(?:label|ref|cite\w*)\{[^{}]*\}/g, "").replace(/\\[a-zA-Z@]+\*?|[{}]/g, "").replace(/~/g, " "));

// ----- the running text, for the size -----

const SKIP_ENVS = ["abstractCZ", "abstractEN", "keywordsCZ", "keywordsEN", "acknowledgement", "abstract", "figure", "table",
  "sidewaysfigure", "sidewaystable", "wrapfigure", "wraptable", "equation", "align", "gather", "multline", "eqnarray", "flalign",
  "displaymath", "math", "tikzpicture", "tabular", "tabularx", "longtable", "thebibliography", "titlepage"];
const DROP_ARGS: Record<string, number> = {
  label: 1, ref: 1, eqref: 1, autoref: 1, pageref: 1, cref: 1, Cref: 1, nameref: 1, vref: 1, includegraphics: 1,
  input: 1, include: 1, vspace: 1, hspace: 1, addbibresource: 1, bibliography: 1, bibliographystyle: 1, printbibliography: 0,
  graphicspath: 1, ThesisStart: 1, setlength: 2, addtocounter: 2, setcounter: 2, pagestyle: 1, thispagestyle: 1, href: 1,
  todo: 1, hypersetup: 1, newpage: 0, clearpage: 0, cleardoublepage: 0, tableofcontents: 0, listoffigures: 0, listoftables: 0,
};

/** The running text of a masked body, as a reader sees it: no commands, math, floats or appendices. */
function runningText(body: string): string {
  let t = body;
  const appendix = t.search(/\\appendix(?![a-zA-Z@])/);
  if (appendix >= 0) t = t.slice(0, appendix);
  for (const env of SKIP_ENVS) t = t.replace(new RegExp(String.raw`\\begin\{${env}\*?\}[\s\S]*?\\end\{${env}\*?\}`, "g"), " ");
  t = t.replace(/\\\$/g, "\u0001");
  t = t.replace(/\$\$[\s\S]*?\$\$/g, " ").replace(/\$[^$]*\$/g, " ").replace(/\\\[[\s\S]*?\\\]/g, " ").replace(/\\\([\s\S]*?\\\)/g, " ");
  t = t.replace(/\u0001/g, "\\$").replace(/\\(?:begin|end)\{[^{}]*\}(?:\[[^\]]*\])?/g, " ");
  let out = "";
  for (let i = 0; i < t.length;) {
    const ch = t[i];
    if (ch === "{" || ch === "}") { i++; continue; }
    if (ch === "~") { out += " "; i++; continue; }
    if (ch !== "\\") { out += ch; i++; continue; }
    const command = /^\\([a-zA-Z@]+)\*?/.exec(t.slice(i, i + 64));
    if (command) {
      const name = command[1];
      const groups = DROP_ARGS[name] ?? (/cite/.test(name) ? 1 : -1);
      // Commands whose arguments are not running text go whole; others leave their text (\textbf{x} is x).
      let j = groups >= 0 ? readArgs(t, i + command[0].length, groups).end : i + command[0].length;
      if (groups < 0 && t[j] === "[") { const e = closeBracket(t, j); if (e >= 0) j = e + 1; }
      out += groups >= 0 ? " " : "";
      i = j; continue;
    }
    const next = t[i + 1] ?? "";
    out += "%&_#${}".includes(next) && next ? next : next === "\\" || next === "," || next === ";" || next === " " ? " " : "";
    i += 2;
    if (next === "\\" && t[i] === "[") { const e = closeBracket(t, i); if (e >= 0) i = e + 1; }
  }
  return out.replace(/\s+/g, " ").trim();
}

// ----- the check -----

interface Bib { path: string; text: string; entries: { key: string; at: number; sample: boolean }[]; }

function readBib(path: string, text: string): Bib {
  const entries: Bib["entries"] = [];
  const starts = [...text.matchAll(/@([a-zA-Z]+)\s*[{(]\s*([^,\s{}()]+)\s*,/g)];
  starts.forEach((m, i) => {
    if (/^(comment|string|preamble|xdata)$/i.test(m[1])) return;
    const open = m.index! + m[0].search(/[{(]/) + 1;
    const at = text.indexOf(m[2], open);
    const body = text.slice(m.index!, starts[i + 1]?.index ?? text.length);
    entries.push({ key: m[2], at, sample: SAMPLE_BIB.some((s) => body.includes(s)) });
  });
  return { path, text, entries };
}

export function checkThesis(input: CheckInput): CheckResult {
  const findings: Finding[] = [];
  const add = (file: string, offset: number, length: number, severity: Severity, code: string, message: string, hint: string) =>
    findings.push({ file, offset, length, severity, code, message, hint });

  const main = normPath(input.main), mainDir = dirOf(main);
  const texts = new Map<string, string>(), textKey = new Map<string, string>();
  for (const f of input.files) { const p = normPath(f.path); texts.set(p, f.text); textKey.set(p.toLowerCase(), p); }
  const project = new Set<string>();
  for (const p of input.projectFiles) project.add(normPath(p).toLowerCase());
  for (const p of texts.keys()) project.add(p.toLowerCase());
  for (const b of input.bibs) project.add(normPath(b.path).toLowerCase());
  const exists = (path: string) => project.has(path.toLowerCase());

  // The parts of the paper: main first, then what it reaches, depth first like LaTeX reads them.
  const parts: string[] = [];
  const masked = new Map<string, Masked>();
  const reported = new Set<string>();
  /** A part of the paper was not read (or labels come from another document): what the check misses there may be
   *  a target of a reference, a reference to a figure or a citation, so those are not reported as sure errors. */
  let incomplete = false;
  const UNCHECKED = "Tato část práce nebyla zkontrolována.";
  const visit = (path: string) => {
    if (parts.includes(path)) return;
    parts.push(path);
    const m = mask(texts.get(path)!);
    masked.set(path, m);
    for (const arg of includes(m.text)) {
      const raw = texts.get(path)!.slice(arg.from, arg.to);
      const target = partPath(raw, mainDir);
      if (!target) {
        incomplete = true;
        add(path, arg.from, arg.to - arg.from, "informace", "soubor-nezkontrolovan", UNCHECKED, "Kontrola tento soubor neumí najít, proto v něm nic nehledala. Odkazy na místa v něm hlásí jen jako upozornění.");
        continue;
      }
      const bare = normPath(mainDir + raw.trim());
      const found = textKey.get(target.toLowerCase()) ?? textKey.get(bare.toLowerCase());
      if (found) { visit(found); continue; }
      if (reported.has(target)) continue;
      reported.add(target);
      if (exists(target) || exists(bare)) {
        incomplete = true;
        add(path, arg.from, arg.to - arg.from, "informace", "soubor-nezkontrolovan", UNCHECKED, `Soubor ${target} se nepodařilo přečíst, proto v něm kontrola nic nehledala.`);
        continue;
      }
      // A file of the TeX distribution (\input{glyphtounicode} in the preamble) is not a part of the project.
      const name = raw.trim().toLowerCase();
      const preamble = path === mainKey && arg.at < m.text.search(/\\begin\{document\}/);
      if (/\.(sty|cls|def|cfg|clo|fd)$/.test(name) || (!name.includes("/") && (SYSTEM_INPUTS.has(name) || preamble))) continue;
      add(path, arg.from, arg.to - arg.from, "chyba", "chybi-soubor", "Chybí soubor, který má být součástí práce.", `Soubor ${target} v projektu není. Bez něj se PDF nevytvoří nebo v něm bude chybět text.`);
    }
    for (const c of m.text.matchAll(NOT_FOLLOWED)) {
      if (escaped(m.text, c.index!)) continue;
      incomplete = true;
      if (c[1] !== "externaldocument") add(path, c.index!, c[0].length, "informace", "soubor-nezkontrolovan", UNCHECKED, "Kontrola tuto část práce neumí projít, proto v ní nic nehledala. Odkazy na místa v ní hlásí jen jako upozornění.");
    }
  };
  const mainKey = textKey.get(main.toLowerCase());
  if (mainKey) visit(mainKey);
  else add("", 0, 0, "chyba", "chybi-soubor", "Hlavní soubor práce se nenašel.", `Soubor ${main} nebyl ke kontrole předán ani v projektu není.`);

  const src = (path: string) => texts.get(path)!;
  const mtext = (path: string) => masked.get(path)!.text;
  const mainMasked = mainKey ? mtext(mainKey) : "";
  const docClass = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/.exec(mainMasked)?.[1].trim() ?? "";
  const slides = SLIDES.has(input.template ?? "") || SLIDE_CLASSES.has(docClass);
  // The button of the details has the same name in the window (a poster keeps the name of papers).
  const details = detailsNameFor(titleSlide(input.template, docClass === "tulpresentation" || docClass === "beamer"));
  const docStart = mainMasked.search(/\\begin\{document\}/);

  // Collect what the paper defines and uses.
  const labels = new Map<string, { file: string; at: number }>();
  /** Literal beginnings of labels built by commands (sec:\arabic{x} gives "sec:"). */
  const built: string[] = [];
  const refs: { file: string; at: number; key: string }[] = [];
  const cites: { file: string; at: number; key: string }[] = [];
  const bibitems = new Set<string>();
  const resources: { file: string; at: number; length: number; path: string }[] = [];
  const graphicDirs: string[] = [];
  const images: { file: string; at: number; raw: string }[] = [];
  const floats: { file: string; at: number; length: number; figure: boolean; labels: string[]; caption: string | null }[] = [];
  let nociteAll = false;
  const all = parts.map(mtext).join("\n");
  const usesChanges = /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\bchanges\b[^}]*\}/.exec(all);
  const changesFinal = !!usesChanges && /\[[^\]]*\bfinal\b[^\]]*\]/.test(usesChanges[0]);
  const ownMarks = new Set([...all.matchAll(/\\(?:(?:re)?newcommand\*?\s*\{?|def|(?:New|Renew|Provide|Declare)DocumentCommand\s*\{?)\\(added|deleted|replaced|comment|highlight)(?![a-zA-Z@])/g)].map((m) => m[1]));

  for (const file of parts) {
    const t = mtext(file), s = src(file);
    const label = (key: string, at: number) => {
      if (opaqueKey(key)) { built.push(key.slice(0, key.search(/[\\#{}]/))); return; }
      const first = labels.get(key);
      if (!first) { labels.set(key, { file, at }); return; }
      add(file, at, key.length, "chyba", "duplicitni-stitek", "Dva objekty mají stejný štítek odkazu.",
        `Štítek „${key}“ už je ${first.file === file ? "výše v tomto souboru" : `v souboru ${first.file}`}. Odkazy pak mohou vést na špatné místo; jeden ze štítků přejmenujte.`);
    };
    /** The whole trimmed content of a group, with its position. */
    const whole = (a: Arg | undefined) => {
      if (!a) return null;
      const inner = t.slice(a.from, a.to), key = inner.trim();
      return key ? { key, at: a.from + inner.length - inner.trimStart().length } : null;
    };
    for (const c of commands(t, "label", 1)) { const k = whole(mandatory(c)[0]); if (k) label(k.key, k.at); }
    // label=… in the options of an environment (listings, frames)
    for (const m of t.matchAll(/\\begin\{[^{}]*\}\s*(?:<[^>]*>\s*)?\[/g)) {
      const open = m.index! + m[0].length - 1, close = closeBracket(t, open);
      if (close < 0) continue;
      const opt = /(^|,)\s*label\s*=\s*\{?([^,{}\]\s]+)/.exec(t.slice(open + 1, close));
      if (opt) label(opt[2], t.indexOf(opt[2], open + 1 + opt.index!));
    }
    for (const c of commands(t, REFS, 1)) {
      const a = mandatory(c)[0];
      if (!a) continue;
      // Only the cleveref family takes lists of targets.
      const one = whole(a);
      const list = /cref|Cref/.test(c.name) ? keysIn(t, a.from, a.to) : one ? [one] : [];
      for (const k of list) if (!opaqueKey(k.key)) refs.push({ file, ...k });
    }
    // \crefrange{first}{last}: two targets.
    for (const c of commands(t, "crefrange|Crefrange|cpagerefrange|Cpagerefrange", 2)) {
      for (const a of mandatory(c)) { const k = whole(a); if (k && !opaqueKey(k.key)) refs.push({ file, ...k }); }
    }
    for (const c of commands(t, "hyperref", 1)) {
      const k = whole(c.args.find((x) => x.optional));
      if (k && !opaqueKey(k.key)) refs.push({ file, ...k });
    }
    for (const c of commands(t, "[a-zA-Z]*cite[a-zA-Z]*", (name) => /cites$/.test(name) ? 20 : 1)) {
      if (CITE_NOT.has(c.name)) continue;
      for (const a of mandatory(c)) for (const k of keysIn(t, a.from, a.to)) {
        if (k.key === "*") { if (c.name === "nocite") nociteAll = true; continue; }
        if (!opaqueKey(k.key)) cites.push({ file, ...k });
      }
    }
    for (const c of commands(t, "bibitem", 1)) { const a = mandatory(c)[0]; if (a) bibitems.add(t.slice(a.from, a.to).trim()); }
    for (const c of commands(t, "addbibresource|addglobalbib|bibliography", 1)) {
      const a = mandatory(c)[0];
      if (!a) continue;
      if (c.name !== "bibliography") {
        if (c.args.some((x) => x.optional && /location\s*=\s*remote/.test(t.slice(x.from, x.to)))) continue;
        const raw = s.slice(a.from, a.to).trim();
        if (raw && !absolute(raw) && !/[\\#]/.test(raw)) resources.push({ file, at: a.from + s.slice(a.from, a.to).indexOf(raw), length: raw.length, path: normPath(mainDir + raw) });
      } else {
        for (const k of keysIn(t, a.from, a.to)) {
          if (absolute(k.key) || opaqueKey(k.key)) continue;
          const path = normPath(mainDir + k.key);
          resources.push({ file, at: k.at, length: k.key.length, path: /\.bib$/i.test(path) ? path : path + ".bib" });
        }
      }
    }
    // Every setting counts here, not only the last one: a picture is reported only when it is in none of the folders.
    for (const c of commands(t, "graphicspath", 1)) for (const dir of foldersOf(t, c)) graphicDirs.push(normPath(mainDir + dir) + "/");
    for (const c of commands(t, "includegraphics|posterfigure", 1)) {
      const a = mandatory(c)[0];
      if (a) images.push({ file, at: a.from, raw: s.slice(a.from, a.to) });
    }
    for (const m of t.matchAll(FLOATS)) {
      const end = t.indexOf(`\\end{${m[1]}${m[2]}}`, m.index! + m[0].length);
      const inner = t.slice(m.index!, end < 0 ? t.length : end);
      const caption = commands(inner, "caption", 1)[0];
      const capArg = caption && mandatory(caption)[0];
      floats.push({ file, at: m.index!, length: m[0].length, figure: /figure/i.test(m[1]),
        labels: [...inner.matchAll(/\\label\s*\{([^{}]*)\}/g)].map((l) => l[1].trim()),
        caption: capArg ? s.slice(m.index! + capArg.from, m.index! + capArg.to) : null });
    }

    // Notes to do: the template's "% TODO: …" comments (hidden in Word mode) and \todo{…}.
    for (const [from, to] of masked.get(file)!.comments) {
      const note = /^%+[ \t]*(?:TODO|FIXME)[ \t]*:[ \t]*(.*)$/i.exec(s.slice(from, to));
      if (note) add(file, from, to - from, "upozornění", "poznamka-todo", "Zůstala poznámka k doplnění.",
        `${note[1].trim() ? `„${clip(note[1])}“ ` : ""}Po vyřízení poznámku smažte. Tyto poznámky nejsou v režimu Word vidět.`);
    }
    for (const c of commands(t, "todo", 1)) {
      const a = mandatory(c)[0];
      if (a) add(file, c.at, a.to + 1 - c.at, "upozornění", "poznamka-todo", "Zůstala poznámka k doplnění.", `„${clip(s.slice(a.from, a.to))}“ Po vyřízení poznámku smažte.`);
    }

    // Sample data.
    const sample = (at: number, length: number, what: string, value: string, form: boolean) =>
      add(file, at, length, "upozornění", "ukazkove-udaje", `Zůstal ukázkový údaj šablony: ${what}.`,
        `„${clip(value)}“ nahraďte vlastním údajem${form ? ` (Soubor → ${details})` : ""}.`);
    for (const rule of SAMPLE_ARGS) {
      for (const c of commands(t, rule.command, rule.values.length)) {
        mandatory(c).forEach((a, i) => {
          if (i < rule.values.length && norm(s.slice(a.from, a.to)) === rule.values[i]) sample(a.from, a.to - a.from, rule.what[i], rule.values[i], rule.form);
        });
      }
    }
    for (const c of commands(t, "newcommand|renewcommand|providecommand", 2)) {
      const [name, value] = mandatory(c);
      if (!name || !value) continue;
      const rule = SAMPLE_DEFS.find((r) => t.slice(name.from, name.to).trim() === "\\" + r.macro);
      if (rule && norm(s.slice(value.from, value.to)) === rule.value) sample(value.from, value.to - value.from, rule.what, rule.value, true);
    }
    for (const m of t.matchAll(/(?<![a-zA-Z@\\])(title|subtitle|author|contact|event)\s*=\s*\{/g)) {
      const open = m.index! + m[0].length - 1, close = closeBrace(t, open);
      const rule = SAMPLE_KEYS.find((r) => r.key === m[1]);
      if (close > 0 && rule && norm(s.slice(open + 1, close)) === rule.value) sample(open + 1, close - open - 1, rule.what, rule.value, false);
    }
    for (const re of SAMPLE_TEXT_RE) {
      for (const m of t.matchAll(re)) add(file, m.index!, m[0].length, "upozornění", "ukazkovy-text", "Zůstal ukázkový text šablony.", `„${clip(m[0])}…“ nahraďte vlastním textem, nebo ho smažte.`);
    }
    for (const c of commands(t, "ThesisStart", 1)) {
      const a = mandatory(c)[0];
      if (a && /^(male|female)$/.test(t.slice(a.from, a.to).trim())) add(file, c.at, a.to + 1 - c.at, "informace", "uvodni-listy", "Úvodní listy a prohlášení zatím vytváří šablona.",
        `Před odevzdáním je nahraďte aktuálními listy ze systému IS/STAG podle pokynů fakulty (Soubor → ${details}).`);
    }

    // Review marks left in the text, once per kind and file.
    const marks = scanMarks(t).filter((m) => usesChanges || !ownMarks.has(m.kind));
    const changes = marks.filter((m) => m.kind === "added" || m.kind === "deleted" || m.kind === "replaced");
    const notes = marks.filter((m) => m.kind === "comment" || m.kind === "highlight");
    const shown = changesFinal ? " V PDF se teď nezobrazují, ale v textu zůstávají." : " V PDF jsou vidět barevně.";
    if (changes.length) add(file, changes[0].from, changes[0].to - changes[0].from, "upozornění", "revize-zmeny",
      `V textu ${plural(changes.length, "zůstala", "zůstaly", "zůstalo")} ${changes.length} ${plural(changes.length, "nevyřízená změna", "nevyřízené změny", "nevyřízených změn")}.`,
      "Přijměte nebo odmítněte je na kartě Revize." + shown);
    if (notes.length) add(file, notes[0].from, notes[0].to - notes[0].from, "upozornění", "revize-komentare",
      `V textu ${plural(notes.length, "zůstal", "zůstaly", "zůstalo")} ${notes.length} ${plural(notes.length, "komentář", "komentáře", "komentářů")}.`,
      "Před odevzdáním je smažte na kartě Revize." + shown);
  }

  // Abstracts and keywords of a TUL thesis.
  if (docClass === "tulthesis") {
    for (const rule of ABSTRACTS) {
      const what = rule.keywords ? "klicova-slova" : "abstrakt";
      let found = false;
      for (const file of parts) {
        const t = mtext(file);
        for (const m of t.matchAll(new RegExp(String.raw`\\begin\{${rule.env}\}`, "g"))) {
          found = true;
          const close = t.indexOf(`\\end{${rule.env}}`, m.index!);
          const from = m.index! + m[0].length, to = close < 0 ? t.length : close;
          const content = norm(t.slice(from, to));
          if (!content) add(file, m.index!, m[0].length, "upozornění", `${what}-${rule.keywords ? "prazdna" : "prazdny"}`, `${rule.name} ${rule.keywords ? "jsou prázdná" : "je prázdný"}.`, "Doplňte vlastní text.");
          else if (rule.sample(content)) {
            const lead = t.slice(from, to).length - t.slice(from, to).trimStart().length;
            add(file, from + lead, t.slice(from, to).trim().length, "upozornění", `${what}-ukazka`, `${rule.name} ${rule.keywords ? "jsou převzatá z ukázky" : "obsahuje ukázkový text"} šablony.`, `Nahraďte ${rule.keywords ? "je vlastními slovy" : "ho vlastním textem"}.`);
          }
        }
      }
      if (!found && mainKey) add(mainKey, Math.max(docStart, 0), docStart >= 0 ? "\\begin{document}".length : 0, "upozornění", `${what}-chybi`,
        `Chybí ${rule.name.charAt(0).toLowerCase() + rule.name.slice(1)}.`, "Šablona závěrečné práce s nimi počítá. Pokud je fakulta nevyžaduje, upozornění přeskočte.");
    }
  } else {
    for (const file of parts) {
      const t = mtext(file);
      for (const m of t.matchAll(/\\begin\{abstract\}([\s\S]*?)\\end\{abstract\}/g)) {
        if (!norm(m[1])) add(file, m.index!, "\\begin{abstract}".length, "upozornění", "abstrakt-prazdny", "Abstrakt je prázdný.", "Doplňte vlastní text.");
      }
    }
  }

  // Duplicate labels were reported while reading; now references to labels that are not there.
  const refKeys = new Set(refs.map((r) => r.key));
  for (const r of refs) {
    if (labels.has(r.key)) continue;
    if (built.some((prefix) => r.key.startsWith(prefix))) add(r.file, r.at, r.key.length, "upozornění", "odkaz-bez-cile", "Odkaz možná míří na místo, které v práci není.",
      `Štítek „${r.key}“ v textu doslova není, některé štítky ale vznikají až při vytváření PDF. Ověřte odkaz v PDF.`);
    else if (incomplete) add(r.file, r.at, r.key.length, "upozornění", "odkaz-bez-cile", "Odkaz možná míří na místo, které v práci není.",
      `Štítek „${r.key}“ ve zkontrolovaném textu není. Může být v části práce, kterou kontrola neprošla; ověřte odkaz v PDF.`);
    else add(r.file, r.at, r.key.length, "chyba", "odkaz-bez-cile", "Odkaz míří na místo, které v práci není.",
      `Štítek „${r.key}“ v práci nikde není. V PDF se místo čísla ukáže „??“. Změňte cíl odkazu, nebo odkaz smažte.`);
  }

  // Figures and tables nobody refers to (only numbered ones, i.e. with a caption).
  if (!slides && !incomplete) {
    for (const f of floats) {
      if (f.caption === null || f.labels.some((l) => refKeys.has(l))) continue;
      add(f.file, f.at, f.length, "upozornění", f.figure ? "obrazek-bez-odkazu" : "tabulka-bez-odkazu",
        f.figure ? "Na obrázek se v textu nikde neodkazuje." : "Na tabulku se v textu nikde neodkazuje.",
        `Popisek: „${readable(f.caption)}“. Vložte do textu odkaz, aby čtenář věděl, ke kterému místu ${f.figure ? "obrázek" : "tabulka"} patří.`);
    }
  }

  // Images.
  const imageDirs = [mainDir, ...graphicDirs];
  for (const img of images) {
    const name = img.raw.trim().replace(/^"(.*)"$/, "$1");
    if (!name || /[\\#]/.test(name) || absolute(name)) continue;
    const at = img.at + img.raw.indexOf(name), path = normPath(name);
    const base = path.slice(path.lastIndexOf("/") + 1).replace(/\.[a-zA-Z0-9]+$/, "").toLowerCase();
    if (base === "ukazka-mereni" || (input.template === "tul-poster" && path === "obrazky/prototyp.png")) {
      add(img.file, at, name.length, "upozornění", "ukazkovy-obrazek", "Zůstal ukázkový obrázek šablony.",
        "Nahraďte ho vlastním obrázkem, nebo ho smažte i s textem, který na něj odkazuje.");
    }
    // {obr/graf.v2}.pdf: the braces only hide the dot from LaTeX.
    const file = name.replace(/[{}]/g, "");
    const found = imageDirs.some((dir) => {
      const full = normPath(dir + file);
      return (hasExt(full) && exists(full)) || IMAGE_EXT.some((ext) => exists(full + ext));
    });
    if (!found) add(img.file, at, name.length, "chyba", "chybi-obrazek", "Soubor obrázku se nenašel.",
      `Obrázek „${name}“ v projektu není${graphicDirs.length ? ` (hledáno i ve složce ${graphicDirs.slice(0, 2).join(", ")}${graphicDirs.length > 2 ? " a dalších" : ""})` : ""}. Bez něj se PDF nevytvoří.`);
  }

  // Sources.
  const bibs = input.bibs.map((b) => readBib(normPath(b.path), b.text));
  const bibByPath = new Map(bibs.map((b) => [b.path.toLowerCase(), b]));
  let used: Bib[] = [];
  let keysKnown = true;
  if (resources.length) {
    for (const r of resources) {
      const bib = bibByPath.get(r.path.toLowerCase());
      if (bib) { if (!used.includes(bib)) used.push(bib); }
      else if (exists(r.path)) keysKnown = false;
      else add(r.file, r.at, r.length, "chyba", "chybi-seznam-zdroju", "Soubor se seznamem zdrojů se nenašel.", `Soubor ${r.path} v projektu není, takže citace v PDF nebudou mít zdroj.`);
    }
  } else used = bibs;
  const keys = new Map<string, { bib: Bib | null; sample: boolean; key: string }>();
  for (const b of used) for (const e of b.entries) if (!keys.has(e.key)) keys.set(e.key, { bib: b, sample: e.sample, key: e.key });
  for (const k of bibitems) if (!keys.has(k)) keys.set(k, { bib: null, sample: false, key: k });
  const lower = new Map([...keys.values()].map((v) => [v.key.toLowerCase(), v]));
  const cited = new Set<string>();
  for (const c of cites) {
    const entry = keys.get(c.key);
    if (entry) {
      cited.add(c.key);
      if (entry.sample) add(c.file, c.at, c.key.length, "upozornění", "ukazkova-citace", "Text cituje ukázkový zdroj šablony.",
        `Záznam „${c.key}“ je jen ukázka. Nahraďte ho zdrojem, který jste skutečně použili, a ověřte jeho údaje.`);
      continue;
    }
    if (!keysKnown) continue;
    const near = lower.get(c.key.toLowerCase());
    if (near) {
      cited.add(near.key);
      add(c.file, c.at, c.key.length, "upozornění", "citace-velikost-pismen", "Citace se od zdroje liší velikostí písmen.", `V seznamu zdrojů je „${near.key}“, v textu „${c.key}“. Sjednoťte zápis, jinak se zdroj nemusí najít.`);
      continue;
    }
    const where = used.length === 1 ? ` (${used[0].path})` : "";
    add(c.file, c.at, c.key.length, "chyba", "citace-bez-zdroje", "Citovaný zdroj chybí v seznamu zdrojů.",
      `Zdroj „${c.key}“ v seznamu zdrojů${where} není. V PDF se místo citace ukáže otazník nebo samotný klíč.`);
  }
  if (resources.length && keysKnown && !nociteAll && !incomplete) {
    for (const b of used) {
      const unused = b.entries.filter((e) => !cited.has(e.key) && e.at >= 0);
      // A whole exported library is one finding, not thousands.
      if (unused.length > MAX_UNUSED) {
        add(b.path, unused[0].at, unused[0].key.length, "informace", "nepouzite-zdroje",
          `V seznamu zdrojů ${plural(unused.length, "je", "jsou", "je")} ${number(unused.length)} ${plural(unused.length, "necitovaný záznam", "necitované záznamy", "necitovaných záznamů")}.`,
          `Do seznamu literatury se nedostanou (první je „${unused[0].key}“). Pokud je nepotřebujete, můžete je smazat.`);
        continue;
      }
      for (const e of unused) add(b.path, e.at, e.key.length, "informace", "nepouzity-zdroj", "Zdroj není v textu citovaný.",
        `Záznam „${e.key}“ se do seznamu literatury nedostane. Pokud ho nepotřebujete, můžete ho smazat.`);
    }
  }

  // PDF.
  if (input.pdf === "missing") add("", 0, 0, "upozornění", "pdf-chybi", "PDF zatím není vytvořené.", "Vytvořte PDF a před odevzdáním ho celé projděte.");
  else if (input.pdf === "stale") add("", 0, 0, "upozornění", "pdf-zastarale", "PDF je starší než text práce.", "Vytvořte PDF znovu, aby odpovídalo poslední verzi textu.");
  else if (input.pdf === "unknown") add("", 0, 0, "informace", "pdf-nezname", "Nelze ověřit, zda PDF odpovídá poslední verzi textu.", "Pro jistotu vytvořte PDF znovu.");

  // Size of the running text.
  let characters = 0;
  if (mainKey && !slides) {
    const expand = (path: string, seen: Set<string>): string => {
      const t = mtext(path);
      let out = "", at = 0;
      for (const c of includes(t)) {
        const target = partPath(t.slice(c.from, c.to), mainDir);
        const found = target ? textKey.get(target.toLowerCase()) : undefined;
        out += t.slice(at, c.at) + " ";
        at = c.end;
        if (found && masked.has(found) && !seen.has(found)) out += expand(found, new Set([...seen, found])) + " ";
      }
      return out + t.slice(at);
    };
    const whole = expand(mainKey, new Set([mainKey]));
    const begin = whole.search(/\\begin\{document\}/), end = whole.search(/\\end\{document\}/);
    const body = begin >= 0 ? whole.slice(begin + "\\begin{document}".length, end > begin ? end : whole.length) : whole;
    characters = [...runningText(body)].length;
    const pages = Math.round(characters / STANDARD_PAGE * 10) / 10;
    const pageWord = Number.isInteger(pages) ? plural(pages, "normostrana", "normostrany", "normostran") : "normostrany";
    add("", 0, 0, "informace", "rozsah", `Text má asi ${number(characters)} ${plural(characters, "znak", "znaky", "znaků")} včetně mezer, to je přibližně ${decimal(pages)} ${pageWord}.`,
      `Normostrana = ${STANDARD_PAGE} znaků včetně mezer. Počítá se jen běžný text, bez úvodních listů, abstraktů, obrázků, tabulek, vzorců, seznamu literatury a příloh. Jde o odhad; požadovaný rozsah ověřte v pokynech fakulty.`);
  }

  const rank: Record<Severity, number> = { chyba: 0, upozornění: 1, informace: 2 };
  const fileRank = (file: string) => { const i = parts.indexOf(file); return file === "" ? Number.MAX_SAFE_INTEGER : i < 0 ? parts.length + 1 : i; };
  findings.sort((a, b) => rank[a.severity] - rank[b.severity] || fileRank(a.file) - fileRank(b.file) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.offset - b.offset);
  return { findings, parts, characters, pages: Math.round(characters / STANDARD_PAGE * 10) / 10, note: NOTE };
}
