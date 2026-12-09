// WORD-MAIN-001: Word mode for a paper that is written in its main file (a ZIP from Overleaf).
// The source stays the authority. Every editable part has two spellings:
//   N  the canonical LaTeX encodeGroup() writes (one line per paragraph), which the editor works with
//   S  what the author has in the file (wrapped lines, comments, indentation)
// `pieces[i]` is the part of S that stands for the i-th character of N, so S is always pieces.join("").
// An edit changes only the pieces of the characters that changed. What is not recognised is never touched.
import { type Mark, type Node } from "prosemirror-model";
import { encodeGroup } from "./word-structure.ts";
import { decodeObject, decodePlain, mathOk } from "./word-objects.ts";
import { refAt, splitLabel } from "./word-labels.ts";
import { citeAt } from "./word-cite.ts";
import { encodeInline, familyOf, inlinePatch, isMark, markOf, plainEnd, plainText, MAX_MARKS, wordSchema } from "./word-syntax.ts";
import { encodeList, MAX_DEPTH } from "./word-lists.ts";
import { headingCommands } from "./word-headings.ts";
import { decodeForeign } from "./word-foreign.ts";
import { reviewOptionsOk } from "./word-review.ts";
import type { ProjectedObject } from "./hybrid-transaction.ts";

export type Layout = { n: string; pieces: string[] };
export type PaperBlock = ProjectedObject & { layout?: Layout; look?: string };
export type PaperRun = { block: PaperBlock; model: Node | null };
export type Paper = { runs: PaperRun[]; words: number; editable: number; locked: string | null };
export type Rules = { redefined: Set<string>; denied: Set<string>; arity: Map<string, number>; environments: Set<string>; verbatim: Set<string> };
class Unknown extends Error {}
const no = (): never => { throw new Unknown(); };

// Commands after which the rest cannot be read as plain text: definitions, conditions, primitives with a length, files.
const DENIED = new Set(("begin end verb lstinline mintinline mint inputminted lstinputlisting Verb SaveVerb UseVerb def edef gdef xdef let futurelet catcode csname endcsname newcommand " +
  "renewcommand providecommand DeclareRobustCommand NewDocumentCommand RenewDocumentCommand DeclareDocumentCommand newenvironment renewenvironment " +
  "newtheorem newcounter newlength newif input include includeonly subfile import write immediate openout openin read special directlua scantokens " +
  "makeatletter makeatother expandafter noexpand loop repeat iterate begingroup endgroup bgroup egroup aftergroup everypar endinput " +
  "part chapter section subsection subsubsection paragraph subparagraph item bibitem par vskip hskip kern mkern mskip hrule vrule char penalty " +
  "advance multiply divide raise lower hbox vbox vtop setbox parindent parskip baselineskip leftskip rightskip hsize vsize looseness " +
  "tolerance fi else or title author date halign valign cr usepackage RequirePackage documentclass obeylines obeyspaces").split(" "));
// Commands that only look like a TeX condition: they take their branches as arguments and have no \fi.
const NOT_IF = new Set(("iff ifthenelse iftoggle ifbool ifboolexpr ifboolexpe ifblank ifnotblank ifdef ifcsdef ifundef ifcsundef ifdefmacro ifcsmacro " +
  "ifdefparam ifcsparam ifdefvoid ifcsvoid ifdefempty ifcsempty ifdefstring ifcsstring ifdefstrequal ifcsstrequal ifdefcounter ifcscounter ifltxcounter " +
  "ifstrequal ifstrempty ifnumcomp ifnumequal ifnumgreater ifnumless ifnumodd ifdimcomp ifdimequal ifdimgreater ifdimless ifinlist ifinlistcs " +
  "iflanguage ifentrytype ifciteseen iffieldundef iffieldequalstr ifnameundef iflistundef ifkeyword ifcategory").split(" "));
/** How many TeX conditions a text opens and closes; \newif\ifx only names one. */
export function conditions(text: string): { ifs: number; fis: number } {
  let ifs = 0, fis = 0;
  for (const m of text.matchAll(/\\newif\s*\\if[a-zA-Z@]*|\\(if[a-zA-Z@]*|fi(?![a-zA-Z@]))/gu)) {
    if (m[1] === "fi") fis++; else if (m[1] && !NOT_IF.has(m[1])) ifs++;
  }
  return { ifs, fis };
}
const VERBATIM = new Set(["verbatim", "verbatim*", "Verbatim", "lstlisting", "minted", "comment", "filecontents", "filecontents*", "alltt",
  "Verbatim*", "BVerbatim", "BVerbatim*", "LVerbatim", "LVerbatim*", "SaveVerbatim", "tcblisting", "python", "pycode", "pyconsole", "luacode", "luacode*", "asy"]);
// WORD-UNLOCK-001: the compact lists of mdwlist and paralist are written like the plain ones.
const LISTS: Record<string, "bullet_list" | "ordered_list"> = { itemize: "bullet_list", enumerate: "ordered_list", description: "bullet_list",
  "itemize*": "bullet_list", "enumerate*": "ordered_list", compactitem: "bullet_list", compactenum: "ordered_list" };
/** WORD-UNLOCK-001: spacing of a list set right after its \begin, on the same line; it stays a part of the first line. */
const LIST_SPACING = /^(?:\\setlength\{\\(?:itemsep|parskip|parsep|topsep|partopsep)\}\{-?[0-9.]+(?:pt|em|ex|mm|cm)?\}|\\(?:itemsep|parskip|parsep|topsep)[ \t]*=?[ \t]*-?[0-9.]+(?:pt|em|ex|mm|cm))+/u;
/** Environments that only hold paragraphs. Their first and last line stay as they are. */
export const TEXT_ENVIRONMENTS: Record<string, string> = { abstractCZ: "Abstrakt", abstractEN: "Abstrakt anglicky", abstract: "Abstrakt",
  keywordsCZ: "Klíčová slova", keywordsEN: "Klíčová slova anglicky", acknowledgement: "Poděkování", quote: "Citát", quotation: "Citát", center: "Na střed" };
const CONTROL_SYMBOLS = " ,-/;:!@>";
const ESCAPED = "{}#%&$_";
const WORDS = [["\\textbackslash{}", "\\"], ["\\textasciicircum{}", "^"], ["\\textasciitilde{}", "~"]] as const;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/u;
const wordCount = (text: string) => (text.match(/\p{L}{2,}/gu) ?? []).length;

const opens = (s: string, at: number) => { let n = 0; while (s[at - 1 - n] === "\\") n++; return n % 2 === 0; };
/** Index just after the % comment of this line, or -1: where a comment starts. */
export function commentAt(line: string): number {
  for (let i = line.indexOf("%"); i >= 0; i = line.indexOf("%", i + 1)) if (opens(line, i)) return i;
  return -1;
}
const uncomment = (text: string) => text.split("\n").map(l => { const at = commentAt(l); return at < 0 ? l : l.slice(0, at); }).join("\n");
const HIDDEN = "\u0001";
/**
 * The same text, place for place, with what LaTeX does not read as LaTeX blanked out: code, web addresses and comments
 * (only the % of a comment stays). So a brace, a % or an \end in there can never mislead the reading.
 */
export function mask(s: string, verbatim: Set<string>): string {
  const out: string[] = [];
  let done = 0;
  const hide = (from: number, to: number, by: string) => {
    if (to <= from) return;
    out.push(s.slice(done, from), s.slice(from, to).replace(/[^\n]/g, by)); done = to;
  };
  const braces = (at: number) => { // the } of a verbatim argument: only braces count
    let depth = 0;
    for (let i = at; i < Math.min(s.length, at + 4000); i++) {
      if (s[i] === "{") depth++;
      else if (s[i] === "}" && !--depth) return i;
      else if (s[i] === "\n" && /^[ \t]*\n/u.test(s.slice(i + 1, i + 40))) return -1;
    }
    return -1;
  };
  const bracket = (at: number) => { while (s[at] === "[") { const to = s.indexOf("]", at); if (to < 0) break; at = to + 1; } return at; };
  const delimited = (at: number, only = /[^A-Za-z\s*{}\]\\]/u) => { // |code|: the place of the closing delimiter
    const c = s[at] ?? "\n";
    if (!only.test(c)) return -1;
    const to = s.indexOf(c, at + 1), line = s.indexOf("\n", at);
    return to < 0 || (line >= 0 && line < to) ? -1 : to;
  };
  const re = /\\(?:begin\{([^{}]+)\}|([A-Za-z@]+)\*?|[\s\S])|%/gu;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const after = m.index + m[0].length;
    if (m[0] === "%") {
      const line = s.indexOf("\n", after), to = line < 0 ? s.length : line;
      hide(after, to, " "); re.lastIndex = to; continue;
    }
    if (m[1]) {
      if (!VERBATIM.has(m[1]) && !verbatim.has(m[1])) continue;
      const stop = s.indexOf(`\\end{${m[1]}}`, after);
      if (stop >= 0) { hide(after, stop, HIDDEN); re.lastIndex = stop; }
      continue;
    }
    const name = m[2] ?? "";
    let to = -1, from = after;
    if (name === "verb" || name === "Verb") to = delimited(after);
    else if (name === "lstinline" || name === "mintinline" || name === "mint" || name === "SaveVerb") {
      from = bracket(after);
      if (name !== "lstinline") { const close = s[from] === "{" ? braces(from) : -1; if (close < 0) continue; from = close + 1; }
      to = s[from] === "{" ? braces(from) : delimited(from);
    } else if (name === "url" || name === "path" || name === "nolinkurl" || name === "href") {
      if (name === "href") from = bracket(after);
      to = s[from] === "{" ? braces(from) : name === "href" ? -1 : delimited(from, /[|!+]/u);
    }
    if (to >= 0) { hide(from + 1, to, HIDDEN); re.lastIndex = to + 1; }
  }
  out.push(s.slice(done));
  return out.join("");
}
/** Environments of the author that hold code or hidden text. */
function codeEnvironments(texts: string[]): Set<string> {
  const out = new Set<string>();
  for (const text of texts)
    for (const m of text.matchAll(/\\(lstnewenvironment|DefineVerbatimEnvironment|RecustomVerbatimEnvironment|newtcblisting|renewtcblisting|DeclareTCBListing|NewTCBListing|excludecomment|specialcomment|newminted)\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]+)\}/gu))
      out.add(m[1] === "newminted" ? m[2] + "code" : m[2]);
  return out;
}

/** What the author's own definitions change. `locked`: the rules of reading LaTeX themselves are changed. */
/** `main`: the main file of the paper (it is in `setup` too) when `source` is another file, WORD-FILES-001. */
export function readRules(source: string, setup: string[], main: string | null = null): Rules & { locked: boolean } {
  const verbatim = codeEnvironments([source, ...setup].map(t => uncomment(t)));
  const all = [source, ...setup].map(t => uncomment(mask(t, verbatim)));
  const rules: Rules = { redefined: new Set(), denied: new Set(), arity: new Map(), environments: new Set(verbatim), verbatim };
  /** A definition that opens a condition without closing it hides text that looks like any other. */
  const half = (text: string, at: number) => {
    const open = text.indexOf("{", at), to = open < 0 || open > at + 200 ? -1 : balanced(text, open, text.length);
    if (to < 0) return;
    const { ifs, fis } = conditions(text.slice(open, to));
    if (ifs !== fis) locked = true;
  };
  // Two definitions with different arguments: which one holds is not known (and the order of files would decide).
  const arity = (name: string, n: number) => {
    if (rules.arity.has(name) && rules.arity.get(name) !== n) rules.denied.add(name);
    rules.arity.set(name, Math.max(n, rules.arity.get(name) ?? n));
  };
  const deny = (name: string) => { rules.redefined.add(name); rules.denied.add(name); };
  let locked = false;
  for (const text of all) {
    if (/\\(?:catcode|active|DefineShortVerb|newmint|newmintinline|MakeShortVerb|MakeOuterQuote|MakeInnerQuote|MakeAutoQuote|lstMakeShortInline|useshorthands|endlinechar|escapechar|obeylines|obeyspaces)(?![a-zA-Z@])/u.test(text)) locked = true;
    for (const m of text.matchAll(/\\(?:newcommand|renewcommand|providecommand|newcommandx|renewcommandx|providecommandx|newrobustcmd|renewrobustcmd|providerobustcmd|DeclareRobustCommand|DeclareMathOperator)\*?\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))\s*(?:\[(\d)\]\s*(\[)?)?/gu)) {
      // With a default value the first argument is written in brackets, or not at all.
      rules.redefined.add(m[1] ?? m[2]); arity(m[1] ?? m[2], Number(m[3] ?? 0) - (m[4] ? 1 : 0));
      half(text, m.index + m[0].length);
    }
    for (const m of text.matchAll(/\\(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand\s*(?:\{\s*\\([A-Za-z@]+)\s*\}|\\([A-Za-z@]+))\s*(?=\{)/gu)) {
      const open = m.index + m[0].length, close = balanced(text, open, text.length);
      const name = m[1] ?? m[2], spec = close < 0 ? "?" : text.slice(open + 1, close - 1).replace(/\s/gu, "");
      rules.redefined.add(name);
      if (close >= 0) half(text, close);
      if (/^[mos+]*$/u.test(spec)) arity(name, (spec.match(/m/gu) ?? []).length); else rules.denied.add(name);
    }
    for (const m of text.matchAll(/\\(?:[egx]?def|(?:long|protected|outer)\s*\\[egx]?def)\s*\\([A-Za-z@]+)([^{]*)\{/gu)) {
      rules.redefined.add(m[1]);
      half(text, m.index + m[0].length - 1);
      if (/^(?:#1)?(?:#2)?(?:#3)?$/u.test(m[2].trim())) arity(m[1], (m[2].match(/#/gu) ?? []).length); else rules.denied.add(m[1]);
    }
    for (const m of text.matchAll(/\\(?:let|futurelet|DeclareTextFontCommand|(?:New|Renew|Provide|Declare)CommandCopy|LetLtxMacro|GlobalLetLtxMacro|robustify|x?pretocmd|x?apptocmd|x?patchcmd|g?preto|g?appto|g?undef|DeclareUrlCommand|newmint)\s*\{?\s*\\([A-Za-z@]+)/gu)) deny(m[1]);
    for (const m of text.matchAll(/\\(?:csdef|csgdef|csedef|csxdef|cslet|csletcs|protected@csedef|csundef|csgundef|cspreto|csappto|csgpreto|csgappto|@namedef|global@namedef)\s*\{\s*([A-Za-z@]+)\*?\s*\}|\\csname\s*([A-Za-z@]+)\s*\\endcsname/gu)) deny(m[1] ?? m[2]);
    for (const m of text.matchAll(/\\(?:(?:re)?newenvironmentx?|(?:New|Renew|Provide)Environ|(?:New|Renew|Declare|Provide)DocumentEnvironment|includecomment|(?:re)?newtcolorbox|(?:New|Renew|Provide|Declare)TColorBox|newmdenv|newtheorem|newlist|LetLtxEnvironment)\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/gu)) rules.environments.add(m[1]);
    for (const name of [...Object.keys(TEXT_ENVIRONMENTS), ...Object.keys(LISTS)]) if (rules.redefined.has(name) || rules.redefined.has("end" + name)) rules.environments.add(name);
  }
  for (const text of all) {
    if (/\\let\s*\\[A-Za-z@]+\s*=?\s*\\if[A-Za-z@]+/u.test(text)) locked = true;
    for (const m of text.matchAll(/\\(?:AtBeginEnvironment|AtEndEnvironment|BeforeBeginEnvironment|AfterEndEnvironment)\s*\{([^{}]*)\}/gu)) {
      const open = text.indexOf("{", m.index + m[0].length), to = open < 0 ? -1 : balanced(text, open, text.length);
      if (to >= 0 && /\\if/u.test(text.slice(open, to))) rules.environments.add(m[1]);
    }
  }
  const first = main === null ? all[0] : uncomment(mask(main, verbatim)), preamble = first.split("\\begin{document}")[0];
  if (/\\(?:input|include)\s+[^{\s]/u.test(preamble) || /\^\^[^\^]/u.test(first.slice(preamble.length))) locked = true;
  return { ...rules, locked };
}

/** Balanced {…} or […] from `at`; returns the index after it, or -1. */
export function balanced(s: string, at: number, end: number): number {
  const close = s[at] === "{" ? "}" : "]";
  if (close === "]") end = Math.min(end, at + 2000);
  let depth = 0;
  for (let i = at; i < end; i++) {
    if (s[i] === "\\") { i++; continue; }
    if (s[i] === "{") depth++;
    else if (s[i] === "}") { depth--; if (depth < 0) return -1; if (!depth && close === "}") return i + 1; }
    else if (s[i] === "]" && close === "]" && !depth) return i + 1;
  }
  return -1;
}

/** Reads one paragraph S[from,to) (no blank line inside) into nodes and the N/S pieces. */
class Reader {
  nodes: Node[] = []; n = ""; pieces: string[] = [];
  private text = ""; private stack: Mark[] = []; private commands: string[] = [];
  private s: string; private m: string; private end: number; private from: number; private rules: Rules; private marks: boolean; private heading: boolean;
  at: number;
  constructor(s: string, m: string, from: number, end: number, rules: Rules, marks: boolean, heading: boolean) {
    this.s = s; this.m = m; this.from = from; this.at = from; this.end = end; this.rules = rules; this.marks = marks; this.heading = heading;
  }
  private emit(n: string, s: string) {
    if (n === s) for (let i = 0; i < n.length; i++) this.pieces.push(n[i]);
    else for (let i = 0; i < n.length; i++) this.pieces.push(i ? "" : s);
    this.n += n;
  }
  private flush() { if (this.text) this.nodes.push(wordSchema.text(this.text, [...this.stack])); this.text = ""; }
  private leaf(node: Node) { this.flush(); this.nodes.push(node); }
  private raw(source: string) { this.leaf(wordSchema.nodes.raw.create({ source }, null, [...this.stack])); }
  /** A run of white space and comments from `at`: where it ends and whether it makes a space. */
  private space(at: number): { to: number; space: boolean } {
    let space = false, skip = false, i = at;
    for (; i < this.end; i++) {
      const c = this.s[i];
      if (c === "%" && opens(this.s, i)) {
        const line = this.s.indexOf("\n", i);
        if (line < 0 || line >= this.end) no();
        i = line; skip = true;
      } else if (c === " " || c === "\t" || c === "\n") { if (!skip) space = true; else if (c === "\n") no(); }
      else break;
    }
    return { to: i, space };
  }
  read(): this {
    if (this.s.slice(this.from, this.end) === "\\mbox{}" && !this.heading) { this.emit("\\mbox{}", "\\mbox{}"); this.at = this.end; return this; }
    this.run(0);
    if (this.at !== this.end) no();
    this.flush();
    return this;
  }
  private run(depth: number) {
    const s = this.s;
    while (this.at < this.end) {
      const at = this.at, c = s[at];
      if (c === "}") { if (!depth) no(); return; }
      if (c === " " || c === "\t" || c === "\n" || c === "%") {
        const { to, space } = this.space(at), run = s.slice(at, to);
        if (space) { this.text += " "; this.emit(" ", run); }
        else if (this.pieces.length) this.pieces[this.pieces.length - 1] += run;
        else no();
        this.at = to; continue;
      }
      if (c === "~" || c === "\u00a0") { this.text += "\u00a0"; this.emit("~", c); this.at++; continue; }
      const word = WORDS.find(([token]) => s.startsWith(token, at));
      if (word) { this.text += word[1]; this.emit(word[0], word[0]); this.at += word[0].length; continue; }
      if (c === "\\" && ESCAPED.includes(s[at + 1] ?? "\n")) { this.text += s[at + 1]; this.emit(s.slice(at, at + 2), s.slice(at, at + 2)); this.at += 2; continue; }
      if (s.startsWith("\\space{}", at)) {
        if (at === this.from || at + 8 === this.end) { this.text += " "; } else this.raw("\\space{}");
        this.emit("\\space{}", "\\space{}"); this.at += 8; continue;
      }
      const ref = this.stack.length || this.heading || this.rules.redefined.has("ref") ? null : refAt(s, at);
      if (ref && at + ref.length <= this.end) {
        this.leaf(wordSchema.nodes.ref.create({ id: ref.id, form: ref.form }));
        this.emit(s.slice(at, at + ref.length), s.slice(at, at + ref.length)); this.at += ref.length; continue;
      }
      // WORD-CITE-001: the `~` before a citation was read as a non-breaking space above.
      const cite = c !== "\\" || this.stack.length || this.heading ? null : citeAt(s, at);
      if (cite && at + cite.length <= this.end && !this.rules.redefined.has(cite.command)) {
        const { length, ...attrs } = cite, text = s.slice(at, at + length);
        this.leaf(wordSchema.nodes.cite.create(attrs)); this.emit(text, text); this.at += length; continue;
      }
      if (c === "$") { this.math(); continue; }
      if (c === "{") { this.piece(at, this.close(at)); continue; }
      if (c === "\\") { this.command(depth); continue; }
      const char = String.fromCodePoint(s.codePointAt(at)!);
      if ("#&^_".includes(c) || CONTROL.test(char)) no();
      this.text += char; this.emit(char, char); this.at += char.length;
    }
    if (depth) no();
  }
  private close(at: number): number { const to = balanced(this.m, at, this.end); return to < 0 ? no() : to; }
  /** Unknown LaTeX S[from,to) as one atom, exactly as it is written. */
  private piece(from: number, to: number) {
    const source = this.s.slice(from, to), { ifs, fis } = conditions(source);
    if (/\n[ \t]*\n/u.test(source) || commentAt(this.m.slice(from, to)) >= 0 || /\^\^/u.test(source) || ifs || fis) no();
    for (const m of source.matchAll(/\\([A-Za-z@]+)/gu)) if (DENIED.has(m[1]) || this.rules.denied.has(m[1])) no();
    if (/\\(?:\\|\[|\]|\()/u.test(source) && !/^\\[(]/u.test(source)) no();
    this.raw(source); this.emit(source, source); this.at = to;
  }
  private math() {
    const { s, at } = this;
    if (s[at + 1] === "$") no();
    // A $ inside braces, as in \text{… $x$ …}, belongs to the text in there.
    let to = at + 1, inner = false;
    for (let deep = 0; to < this.end && !(s[to] === "$" && !deep); to++) {
      if (s[to] === "\\") to++;
      else if (s[to] === "{") deep++;
      else if (s[to] === "}") { if (--deep < 0) no(); }
      else if (s[to] === "$") inner = true;
    }
    if (to >= this.end) no();
    const tex = s.slice(at + 1, to);
    if (!inner && !this.stack.length && !this.heading && mathOk(tex)) {
      this.leaf(wordSchema.nodes.math.create({ tex })); this.emit(s.slice(at, to + 1), s.slice(at, to + 1)); this.at = to + 1;
    } else this.piece(at, to + 1);
  }
  private command(depth: number) {
    const { s, at } = this;
    const found = /^\\([A-Za-z@]+)(\*?)/u.exec(s.slice(at, Math.min(this.end, at + 80)));
    if (!found) {
      const c = s[at + 1];
      if (c === "(") { const to = s.indexOf("\\)", at); if (to < 0 || to + 2 > this.end) no(); this.piece(at, to + 2); return; }
      if (at + 1 >= this.end || !CONTROL_SYMBOLS.includes(c)) no();
      this.piece(at, at + 2); return;
    }
    const name = found[1];
    if (DENIED.has(name) || this.rules.denied.has(name) || conditions(found[0]).ifs) no();
    if ((name === "url" || name === "path" || name === "nolinkurl") && s[at + found[0].length] !== "{") no();
    const known = !this.rules.redefined.has(name);
    if (name === "newline" && known && !depth && !this.heading && this.nodes.length + this.text.length) {
      const after = at + 8;
      if (after === this.end) { this.leaf(wordSchema.nodes.hard_break.create()); this.emit("\\newline", "\\newline"); this.at = after; return; }
      const { to, space } = this.space(after);
      if (!space) no();
      this.leaf(wordSchema.nodes.hard_break.create()); this.emit("\\newline", "\\newline"); this.emit(" ", s.slice(after, to)); this.at = to; return;
    }
    // WORD-REV-001: \added[…]{…} and \highlight[…]{…} of the `changes` package around text, only at the top of a
    // paragraph (not in a heading, not inside a format): the text inside stays editable, the options stay as written.
    if (this.marks && known && !this.heading && !depth && (name === "added" || name === "highlight") && !found[2]) {
      let open = at + found[0].length, options = "";
      if (s[open] === "[") { const end = balanced(this.m, open, this.end); options = end < 0 ? "\n" : s.slice(open, end); open = end; }
      if (s[open] === "{" && reviewOptionsOk(options)) {
        const kept = { nodes: [...this.nodes], n: this.n, pieces: this.pieces.length, last: this.pieces[this.pieces.length - 1], text: this.text };
        try {
          this.flush();
          const head = s.slice(at, open + 1), count = this.nodes.length;
          this.emit(head, head); this.at = open + 1;
          this.stack.push(wordSchema.marks[name].create({ options }));
          this.run(depth + 1);
          if (s[this.at] !== "}") no();
          this.flush();
          if (this.nodes.length === count) no();
          this.stack.pop();
          this.emit("}", "}"); this.at++;
          return;
        } catch (e) {
          if (!(e instanceof Unknown)) throw e;
          this.nodes = kept.nodes; this.n = kept.n; this.pieces.length = kept.pieces; this.text = kept.text;
          if (kept.pieces) this.pieces[kept.pieces - 1] = kept.last;
          this.stack.length = this.commands.length = depth; this.at = at;
        }
      }
    }
    if (this.marks && known && isMark(name) && !found[2] && s[at + found[0].length] === "{" && depth < MAX_MARKS &&
      !this.commands.some(c => familyOf(c) === familyOf(name))) {
      const kept = { nodes: [...this.nodes], n: this.n, pieces: this.pieces.length, last: this.pieces[this.pieces.length - 1], text: this.text };
      try {
        this.flush();
        const open = found[0] + "{", count = this.nodes.length;
        this.emit(open, open); this.at = at + open.length;
        this.stack.push(markOf(name, this.stack)); this.commands.push(name);
        this.run(depth + 1);
        if (s[this.at] !== "}") no();
        this.flush();
        if (this.nodes.length === count) no();
        this.stack.pop(); this.commands.pop();
        this.emit("}", "}"); this.at++;
        return;
      } catch (e) {
        if (!(e instanceof Unknown)) throw e;
        this.nodes = kept.nodes; this.n = kept.n; this.pieces.length = kept.pieces; this.text = kept.text;
        if (kept.pieces) this.pieces[kept.pieces - 1] = kept.last;
        this.stack.length = this.commands.length = depth; this.at = at;
      }
    }
    if (name === "footnote" && known && !depth && !this.heading && s.startsWith("{", at + 9)) {
      const to = plainEnd(s, at + 10), text = to < 0 || to >= this.end ? null : decodePlain(s.slice(at + 10, to));
      if (text?.trim()) {
        this.leaf(wordSchema.nodes.footnote.create({ text })); this.emit(s.slice(at, to + 1), s.slice(at, to + 1)); this.at = to + 1; return;
      }
    }
    let to = at + found[0].length, count = 0;
    while (s[to] === "{" || (s[to] === "[" && to < this.end)) {
      const next = balanced(this.m, to, this.end);
      if (next < 0) { if (s[to] === "{") no(); break; }
      if (s[to] === "{") count++;
      to = next;
    }
    if (count < (this.rules.arity.get(name) ?? 0)) no();
    // A command without arguments swallows the space after it.
    if (to === at + found[0].length && !found[2] && to < this.end && /[ \t\n%]/u.test(s[to])) {
      const { to: after, space } = this.space(to);
      if (space) {
        this.raw(found[0] + " "); this.emit(found[0], found[0]); this.emit(" ", s.slice(to, after)); this.at = after; return;
      }
    }
    this.piece(at, to);
  }
}
type Inline = { nodes: Node[]; n: string; pieces: string[] };
function readInline(s: string, m: string, from: number, to: number, rules: Rules, heading = false): Inline | null {
  for (const marks of [true, false]) {
    try {
      const r = new Reader(s, m, from, to, rules, marks, heading).read();
      const doc = wordSchema.node("doc", null, [wordSchema.node("paragraph", null, r.nodes)]);
      if (encodeInline(doc, !heading) === r.n) return { nodes: r.nodes, n: r.n, pieces: r.pieces };
    } catch { /* not recognised */ }
  }
  return null;
}
/** Something the author can write in: not only commands. */
const hasText = (nodes: Node[]) => !nodes.length || nodes.some(n => n.isText ? /\S/u.test(n.text!.replace(/\u00a0/gu, "")) : n.type !== wordSchema.nodes.raw);

type Part = { from: number; to: number; node?: Node; n?: string; pieces?: string[]; kind?: "object" | "opaque"; look?: string };

class Blocks {
  parts: Part[] = [];
  private s: string; private m: string; private rules: Rules; private loose: boolean; private lastFi: number;
  /** `loose`: while checking an edit, a paragraph may hold only commands. */
  constructor(s: string, rules: Rules, loose = false) {
    this.s = s; this.rules = rules; this.loose = loose; this.m = mask(s, rules.verbatim); this.lastFi = this.m.lastIndexOf("\\fi");
  }
  private lineEnd(at: number, to: number) { const i = this.s.indexOf("\n", at); return i < 0 || i > to ? to : i; }
  private opaque(from: number, to: number, look?: string) {
    while (to > from && /\s/u.test(this.s[to - 1])) to--;
    if (to > from) this.parts.push({ from, to, kind: "opaque", look });
  }
  scan(from: number, to: number): this {
    const s = this.s;
    let at = from;
    while (at < to) {
      const end = this.lineEnd(at, to), line = s.slice(at, end), body = line.trim();
      if (!body || body.startsWith("%")) { at = end + 1; continue; }
      const start = at + line.length - line.trimStart().length;
      const env = /^\\begin\{([^{}]+)\}/u.exec(body);
      if (env) { at = this.environment(start, to, env[1]); continue; }
      if (this.include(start, end, to)) { at = end + 1; continue; }
      const heading = /^\\([a-z]+)/u.exec(body);
      if (heading && headingCommands().includes(heading[1])) { at = this.heading(start, end, to, heading[1]); continue; }
      at = this.paragraph(start, to);
    }
    return this;
  }
  /** A line that only reads another file, and does not run into a paragraph: what follows starts anew. */
  private include(start: number, end: number, to: number): boolean {
    const line = this.m.slice(start, end), cut = commentAt(line), code = (cut < 0 ? line : line.slice(0, cut)).trim();
    const what = includeOf(code);
    if (!what || this.rules.redefined.has(what.kind)) return false;
    const next = end < to ? this.m.slice(end + 1, this.lineEnd(end + 1, to)).trim() : "";
    // The include command always starts and ends on its own page.
    if (next && !code.startsWith("\\include") && !this.endsParagraph(next) && !next.startsWith("%") && !/^\\begin\{/u.test(next) && !this.startsHeading(next) && !includeName(next.replace(/\s*%.*$/u, ""))) return false;
    this.parts.push({ from: start, to: start + code.length, kind: "opaque" });
    return true;
  }
  /** A line only with commands that end a paragraph by themselves. */
  private endsParagraph(body: string): boolean {
    const names = [...body.matchAll(/\\([a-z]+)/gu)].map(m => m[1]);
    return /^(?:\\(?:newpage|clearpage|cleardoublepage|appendix|tableofcontents|listoffigures|listoftables|printbibliography|printindex)(?![A-Za-z@])(?:\[[^\]]*\])?\s*)+(?:%.*)?$/u.test(body) && !names.some(n => this.rules.redefined.has(n));
  }
  /** Index after the \end that belongs to the \begin at `from`, or -1. */
  private matching(from: number, to: number): number {
    const stack: string[] = [];
    for (let at = from; at < to;) {
      const end = this.lineEnd(at, to);
      const line = this.m.slice(at, end), cut = commentAt(line), code = cut < 0 ? line : line.slice(0, cut);
      const re = /\\(begin|end)\{([^{}]+)\}/gu;
      for (let m = re.exec(code); m; m = re.exec(code)) {
        const here = at + m.index;
        if (m[1] === "begin") stack.push(m[2]);
        else {
          if (stack.pop() !== m[2]) return -1;
          if (!stack.length) return here + m[0].length;
        }
      }
      at = end + 1;
    }
    return -1;
  }
  private environment(from: number, to: number, name: string): number {
    const s = this.s, close = this.matching(from, to);
    if (close < 0) { this.opaque(from, to, "nerozpoznaná část"); return to; }
    const rest = this.lineEnd(close, to), tail = s.slice(close, rest).trim();
    // Text goes on after the environment on the same line: it belongs to one protected paragraph.
    if (tail && !tail.startsWith("%")) return this.protect(from, close, to);
    const open = from + `\\begin{${name}}`.length, shut = close - `\\end{${name}}`.length;
    const inside = conditions(this.m.slice(from, close));
    const own = !this.rules.environments.has(name) && inside.ifs === inside.fis;
    if (own && name in TEXT_ENVIRONMENTS && /^[ \t]*(?:%[^\n]*)?\n/u.test(s.slice(open, shut)) && /\n[ \t]*$/u.test(s.slice(open, shut))) {
      this.parts.push({ from, to: open, kind: "opaque", look: "env:" + TEXT_ENVIRONMENTS[name] });
      this.scan(this.lineEnd(open, shut) + 1, shut - /[ \t]*$/u.exec(s.slice(open, shut))![0].length);
      this.parts.push({ from: shut, to: close, kind: "opaque", look: "end" });
      return rest + 1;
    }
    if (own && name in LISTS && !inside.ifs && !this.rules.redefined.has("item")) {
      const list = this.list(from, close, name, 0);
      if (list) { this.parts.push({ from, to: close, ...list }); return rest + 1; }
    }
    // WORD-UNLOCK-001: also a figure, table or formula the author wrote (word-foreign.ts).
    if (decodeObject(s.slice(from, close)) || decodeForeign(s.slice(from, close), this.rules)) this.parts.push({ from, to: close, kind: "object" });
    else this.opaque(from, close);
    return rest + 1;
  }
  /** A protected paragraph that has to reach at least `upto`, then goes on to a blank line. */
  private protect(from: number, upto: number, to: number): number {
    let at = this.lineEnd(upto, to);
    while (at < to) {
      const end = this.lineEnd(at + 1, to);
      if (!this.s.slice(at + 1, end).trim()) break;
      at = end;
    }
    const whole = this.complete(from, at, to);
    this.opaque(from, whole);
    return whole + 1;
  }
  /** Extends [from,to) over blank lines until braces, environments and conditions are closed. */
  private complete(from: number, end: number, to: number): number {
    let depth = 0, begins = 0, open = 0, at = from;
    for (let stop = end; ; stop = this.lineEnd(stop + 1, to)) {
      const text = this.m.slice(at, stop), { ifs, fis } = conditions(text);
      for (let i = 0; i < text.length; i++) { if (text[i] === "\\") i++; else if (text[i] === "{") depth++; else if (text[i] === "}") depth--; }
      for (const m of text.matchAll(/\\(begin|end)\{/gu)) begins += m[1] === "begin" ? 1 : -1;
      open += ifs - fis;
      if (depth <= 0 && begins <= 0 && (open <= 0 || this.lastFi < stop || this.lastFi >= to)) return stop;
      if (stop >= to) return to;
      at = stop;
    }
  }
  private heading(from: number, end: number, to: number, name: string): number {
    const s = this.s, rules = this.rules;
    let at = from + name.length + 1;
    const openAt = at;
    if (s[at] === "*") at++;
    if (s[at] === "[") { const next = balanced(this.m, at, to); if (next < 0) return this.paragraph(from, to); at = next; }
    const open = s.slice(openAt, at), close = s[at] === "{" ? balanced(this.m, at, to) : -1;
    if (close < 0 || /\n/u.test(open)) return this.paragraph(from, to);
    const title = s.slice(at + 1, close - 1);
    let after = close;
    const label = /^(?:\s*\\label\{[^{}\s]+\})/u.exec(s.slice(close, to))?.[0] ?? "";
    if (label && !/\n[ \t]*\n/u.test(label)) after = close + label.length;
    const rest = this.lineEnd(after, to), tail = s.slice(after, rest).trim();
    const level = headingCommands().indexOf(name) + 1;
    const inline = !rules.redefined.has(name) && !/\n[ \t]*\n/u.test(title) && (!tail || tail.startsWith("%")) && title.trim() === title
      ? readInline(s, this.m, at + 1, close - 1, rules, true) : null;
    if (!inline || !inline.nodes.length) {
      if (tail && !tail.startsWith("%")) return this.protect(from, after, to);
      this.opaque(from, after); return rest + 1;
    }
    const kap = splitLabel("{}" + label, "kap", "").id, own = kap && label.startsWith("\\label") ? kap : null;
    const node = wordSchema.nodes.heading.create({ level, label: own, open, tail: own ? "" : label }, inline.nodes);
    const before = s.slice(from, at + 1), behind = "}" + label;
    this.parts.push({ from, to: after, node, n: before + inline.n + behind, pieces: [...before, ...inline.pieces, ...behind] });
    return rest + 1;
  }
  private paragraph(from: number, to: number): number {
    const s = this.s;
    let end = from, last = from;
    for (let at = from; at <= to;) {
      const stop = this.lineEnd(at, to), line = this.m.slice(at, stop), body = line.trim();
      if (!body) break;
      if (at !== from && (/^\\begin\{/u.test(body) || this.startsHeading(body))) break;
      if (at !== from && /^\\(?:input|include|subfile|import|subimport)\{/u.test(body) && includeName(body.replace(/\s*%.*$/u, "")) &&
        (body.startsWith("\\include") || this.m.slice(from, at).trim().split("\n").every(l => this.endsParagraph(l.trim()) || l.trim().startsWith("%")))) break;
      // Comment lines at the very end belong to the gap after the paragraph.
      const cut = commentAt(line);
      if (cut < 0 || line.slice(0, cut).trim()) { last = at + (cut < 0 ? line : line.slice(0, cut)).trimEnd().length; }
      end = stop;
      at = stop + 1;
      if (stop >= to) break;
    }
    const object = s.slice(from, last);
    if (!object.includes("\n") && decodeObject(object)) { this.parts.push({ from, to: last, kind: "object" }); return end + 1; }
    if (object.startsWith("\\[") && decodeForeign(object, this.rules)) { this.parts.push({ from, to: last, kind: "object" }); return end + 1; }
    const whole = this.complete(from, end, to);
    if (whole > end) { this.opaque(from, whole); return whole + 1; }
    const inline = readInline(s, this.m, from, last, this.rules);
    if (inline && (this.loose || hasText(inline.nodes)))
      this.parts.push({ from, to: last, node: wordSchema.nodes.paragraph.create(null, inline.nodes), n: inline.n, pieces: inline.pieces });
    else this.opaque(from, last);
    return end + 1;
  }
  private startsHeading(body: string) {
    const m = /^\\([a-z]+)\*?[[{]/u.exec(body);
    return !!m && (headingCommands().includes(m[1]) || m[1] === "part");
  }
  /** A list S[from,to). Items that are not recognised become one protected atom each. */
  private list(from: number, to: number, name: string, depth: number): { node: Node; n: string; pieces: string[] } | null {
    const s = this.s, rules = this.rules;
    if (depth >= MAX_DEPTH) return null;
    let n = "";
    const pieces: string[] = [];
    const emit = (a: string, b: string) => {
      if (a === b) for (const c of a.split("")) pieces.push(c);
      else for (let i = 0; i < a.length; i++) pieces.push(i ? "" : b);
      n += a;
    };
    let at = from + `\\begin{${name}}`.length;
    while (s[at] === "[") { const next = balanced(this.m, at, to); if (next < 0) return null; at = next; }
    const spacing = rules.redefined.has("setlength") ? null : LIST_SPACING.exec(this.m.slice(at, to));
    if (spacing) at += spacing[0].length;
    const open = s.slice(from + `\\begin{${name}}`.length, at);
    if (/[\n%]/u.test(open)) return null;
    const pad = "    ".repeat(depth), inner = pad + "    ", shut = to - `\\end{${name}}`.length;
    emit(`\\begin{${name}}${open}`, s.slice(from, at));
    const items: Node[] = [];
    /** White space and comments only; null when there is anything else. */
    const gap = (a: number, b: number) => /^(?:[ \t\n]|%[^\n]*\n)*$/u.test(s.slice(a, b)) && s.slice(a, b).includes("\n") ? s.slice(a, b) : null;
    const skip = (a: number) => { for (;;) { const m = /^(?:[ \t\n]+|%[^\n]*\n)/u.exec(s.slice(a, shut)); if (!m) return a; a += m[0].length; } };
    let next = skip(at);
    if (gap(at, next) === null) return null;
    let before = s.slice(at, next);
    while (next < shut) {
      if (!/^\\item(?![A-Za-z@])/u.test(s.slice(next, next + 6))) return null;
      let label: string | null = null, p = next + 5;
      const bracket = /^[ \t]*\[/u.exec(s.slice(p, shut));
      if (bracket) {
        const start = p + bracket[0].length - 1, stop = balanced(this.m, start, shut);
        if (stop < 0 || bracket[0] !== "[" || /%|\n[ \t]*\n/u.test(s.slice(start, stop))) return null;
        label = s.slice(start, stop); p = stop;
      }
      // The item reaches to the next \item of this list (nested environments are skipped).
      let stop = p, nested = -1;
      for (let i = p; i < shut;) {
        const end = this.lineEnd(i, shut), line = this.m.slice(i, end), cut = commentAt(line), code = cut < 0 ? line : line.slice(0, cut);
        const m = /\\(item)(?![A-Za-z@])|\\begin\{([^{}]+)\}/u.exec(code);
        if (m?.[1]) { stop = i + m.index; break; }
        if (m?.[2]) {
          const close = this.matching(i + m.index, shut);
          if (close < 0) return null;
          if (nested < 0) nested = i + m.index;
          i = close; stop = close; continue;
        }
        i = end + 1; stop = Math.min(i, shut);
      }
      // The content ends before the white space and comments that lead to what follows.
      const trimmed = (a: number, b: number) => { // last position of real content in [a,b)
        let last = a;
        for (let i = a; i < b;) {
          const e = this.lineEnd(i, b), line = this.m.slice(i, e), cut = commentAt(line), code = (cut < 0 ? line : line.slice(0, cut)).trimEnd();
          if (code.trim()) last = i + code.length;
          i = e + 1;
        }
        return last;
      };
      const end = trimmed(p, stop);
      const firstAt = skip(p), hasBody = firstAt < end;
      // "\item\textbf{…}": a command may follow at once, text may not.
      if (hasBody && firstAt === p && label === null && s[p] !== "\\") return null;
      const sub = nested >= 0 && /^[ \t]*$/u.test(s.slice(s.lastIndexOf("\n", nested - 1) + 1, nested)) ? this.sublists(p, nested, end, depth) : null;
      const textEnd = sub ? trimmed(p, nested) : end;
      emit("\n" + inner, before);
      emit("\\item" + (label ?? ""), s.slice(next, p));
      let content: Node[] = [];
      if (firstAt < textEnd) {
        const plain = !/\n[ \t]*\n/u.test(uncomment(s.slice(firstAt, textEnd))) ? readInline(s, this.m, firstAt, textEnd, rules) : null;
        emit(" ", s.slice(p, firstAt));
        if (plain && plain.nodes.length && !(label === null && s[firstAt] === "[")) { content = plain.nodes; n += plain.n; pieces.push(...plain.pieces); }
        else if (sub) return null;
        else {
          // The first paragraph of the item stays editable, the rest of the item is one protected piece.
          const cut = /\n[ \t]*(?=\n|\\begin\{)/u.exec(s.slice(firstAt, textEnd));
          const headEnd = cut ? trimmed(firstAt, firstAt + cut.index) : firstAt;
          const head = headEnd > firstAt && !(label === null && s[firstAt] === "[") ? readInline(s, this.m, firstAt, headEnd, rules) : null;
          const source = s.slice(head ? headEnd : firstAt, textEnd);
          if (head) { content = [...head.nodes]; n += head.n; pieces.push(...head.pieces); }
          content.push(wordSchema.nodes.raw.create({ source })); emit(source, source);
        }
      } else if (sub && hasBody && firstAt < nested) return null;
      const children: Node[] = [wordSchema.nodes.paragraph.create(null, content)];
      let done = firstAt < textEnd ? textEnd : p;
      for (const list of sub ?? []) {
        const space = gap(done, list.from);
        if (space === null) return null;
        emit("\n" + inner, space); n += list.n; pieces.push(...list.pieces);
        children.push(list.node); done = list.to;
      }
      items.push(wordSchema.nodes.list_item.create({ label }, children));
      next = skip(done);
      if (gap(done, next) === null) return null;
      before = s.slice(done, next);
      if (next < shut && next !== stop) return null;
    }
    if (!items.length || next !== shut) return null;
    emit("\n" + pad, before);
    emit(`\\end{${name}}`, s.slice(shut, to));
    const type = LISTS[name], plainName = type === "bullet_list" ? "itemize" : "enumerate";
    const node = wordSchema.nodes[type].create({ env: name === plainName ? null : name, open }, items);
    try { return encodeList(node, depth) === pad + n ? { node, n, pieces } : null; } catch { return null; }
  }
  /** The nested lists that fill S[nested,end); null when there is anything else. */
  private sublists(_p: number, nested: number, end: number, depth: number) {
    const out: { from: number; to: number; node: Node; n: string; pieces: string[] }[] = [];
    for (let at = nested; at < end;) {
      const env = /^\\begin\{([^{}]+)\}/u.exec(this.s.slice(at, end));
      if (!env || !(env[1] in LISTS) || this.rules.environments.has(env[1])) return null;
      const close = this.matching(at, end);
      const list = close < 0 ? null : this.list(at, close, env[1], depth + 1);
      if (!list) return null;
      // Nested lists are written one level deeper: N starts with the indentation of their own line.
      out.push({ from: at, to: close, ...list });
      at = close;
      const m = /^(?:[ \t\n]|%[^\n]*\n)*/u.exec(this.s.slice(at, end))!;
      at += m[0].length;
    }
    return out;
  }
}

/**
 * WORD-UNLOCK-001: the text S[from,to) of a caption as the editor reads it (one paragraph, protected pieces for what is
 * not text), or null when it cannot be edited. `pieces` map it back to the file like those of a paragraph.
 */
export function readField(s: string, from: number, to: number, rules: Rules): (Layout & { nodes: Node[] }) | null {
  if (from >= to || /\n[ \t]*\n/u.test(s.slice(from, to))) return null;
  const inline = readInline(s, mask(s, rules.verbatim), from, to, rules);
  return inline && inline.nodes.length && inline.pieces.join("") === s.slice(from, to) ? { n: inline.n, pieces: inline.pieces, nodes: inline.nodes } : null;
}

/** Neighbouring editable parts with only white space and comments between them become one text. */
function group(s: string, parts: Part[]): { parts: Part[]; layout: Layout | null }[] {
  const out: { parts: Part[]; layout: Layout | null }[] = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (!part.node) { out.push({ parts: [part], layout: null }); continue; }
    if (!last?.layout) { out.push({ parts: [part], layout: { n: part.n!, pieces: [...part.pieces!] } }); continue; }
    const space = s.slice(last.parts[last.parts.length - 1].to, part.from);
    last.layout.n += "\n\n" + part.n!;
    last.layout.pieces.push(space, "", ...part.pieces!);
    last.parts.push(part);
  }
  return out;
}

/** A path of the project written in a command: without "." and empty parts; null when it may leave the project. */
function cleanPath(raw: string, file: boolean): string | null {
  raw = raw.trim();
  if (raw.startsWith("/") || /^[A-Za-z]:/u.test(raw)) return null;
  const name = raw.split("/").filter(p => p && p !== ".").join("/");
  if (name.split("/").includes("..") || (file && (!name || /\.(?!tex$)[a-z]+$/u.test(name)))) return null;
  return !file || name.endsWith(".tex") ? name : name + ".tex";
}
/** WORD-FILES-002: what a whole protected line reads: \input, \include, \subfile, \import{dir}{file} or \subimport{dir}{file}. */
export type Include = { kind: "input" | "include" | "subfile" | "import" | "subimport"; dir: string; name: string };
export function includeOf(code: string): Include | null {
  const one = /^\\(input|include|subfile)\{([^{}\\%#~$^&"]+)\}$/u.exec(code), two = one ? null : /^\\(import|subimport)\{([^{}\\%#~$^&"]*)\}\{([^{}\\%#~$^&"]+)\}$/u.exec(code);
  const m = one ?? two;
  if (!m) return null;
  const dir = two ? cleanPath(two[2], false) : "", name = cleanPath(two ? two[3] : m[2], true);
  return dir === null || name === null ? null : { kind: m[1] as Include["kind"], dir, name };
}
/** The file that a whole protected line reads, with its ending (the directory of \import before it); null when it is not such a line. */
export function includeName(code: string): string | null {
  const found = includeOf(code);
  return found && (found.dir ? found.dir + "/" : "") + found.name;
}
/** WORD-FILES-001: whether a file of the paper is complete in itself, so that nothing in it reaches out of it. */
function complete(code: string): boolean {
  const text = uncomment(code), stack: string[] = [];
  if (/\\(?:documentclass|begin\{document\}|end\{document\})/u.test(text)) return false;
  // Text after the end in the middle of a line is never read; ^^ can write any other character.
  if (/[^\s][^\n]*\\endinput(?![A-Za-z@])|\^\^[^\^]/u.test(text)) return false;
  const count = (re: RegExp) => (text.match(re) ?? []).length;
  if (count(/(?<!\\)(?:\\\\)*\$/gu) % 2) return false;
  for (const re of [/\\(begingroup|bgroup|endgroup|egroup)(?![A-Za-z@])/gu, /(?<!\\)(?:\\\\)*\\([[\]])/gu]) {
    let open = 0;
    for (const m of text.matchAll(re)) if ((open += /^(?:b|\[)/u.test(m[1]) ? 1 : -1) < 0) return false;
    if (open) return false;
  }
  let open = 0;
  for (const piece of text.split(/(?<=\\fi)(?![A-Za-z@])/u)) {
    const { ifs, fis } = conditions(piece);
    if ((open += ifs - fis) < 0) return false;
  }
  if (open) return false;
  for (const m of text.matchAll(/\\(begin|end)\{([^{}]+)\}/gu)) if (m[1] === "begin") stack.push(m[2]); else if (stack.pop() !== m[2]) return false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) { if (text[i] === "\\") i++; else if (text[i] === "{") depth++; else if (text[i] === "}" && --depth < 0) return false; }
  return !depth && !stack.length;
}

/** The whole paper as Word mode shows it, or one file of it (`main`: the text of the main file). `known`: its rules, when they were read already. */
export function readPaper(source: string, setup: string[], main: string | null = null, known?: ReturnType<typeof readRules>): Paper {
  const rules = known ?? readRules(source, setup, main);
  // The real beginning and end: not the ones in a comment, in a code sample or in a file the paper writes.
  const code = mask(source, rules.verbatim);
  // WORD-FILES-002: a file of the subfiles package is a document of its own; the paper reads only its body.
  const own = main === null || /^[ \t]*\\documentclass(?:\[[^\]]*\])?\{subfiles\}/mu.test(uncomment(code).split("\\begin{document}")[0]);
  const beginAt = own ? /\\begin\{document\}/u.exec(code) : { index: 0, 0: source.startsWith("\ufeff") ? "\ufeff" : "" };
  let endAt = own ? -1 : source.length;
  if (beginAt) for (const m of code.slice(beginAt.index).matchAll(/(?<!\\string)\\end\{document\}|^[ \t]*\\endinput(?![A-Za-z@])/gmu)) {
    const before = conditions(code.slice(beginAt.index, beginAt.index + m.index));
    if (before.ifs > before.fis && code.slice(beginAt.index + m.index).includes("\\fi")) continue;
    endAt = beginAt.index + m.index; break;
  }
  const runs: PaperRun[] = [];
  const opaque = (from: number, to: number, look?: string) => {
    while (from < to && /[\s\ufeff]/u.test(source[from])) from++;
    while (to > from && /\s/u.test(source[to - 1])) to--;
    if (from >= to) return;
    const expected = source.slice(from, to);
    runs.push({ block: { kind: "opaque", anchor: { from, to, expected }, text: expected, image: null, edit: null, level: 0, look }, model: null });
  };
  const start = beginAt ? beginAt.index + beginAt[0].length : -1;
  if (main !== null && !rules.locked && (start < 0 || !complete(code.slice(start, endAt < start ? code.length : endAt)))) {
    opaque(0, source.length, "Celý soubor");
    return { runs, words: wordCount(plainText(source)), editable: 0, locked: "Soubor není sám o sobě úplný (například v něm začíná prostředí, které končí jinde)." };
  }
  if (rules.locked || start < 0 || endAt < start) {
    opaque(0, source.length, "Celý soubor");
    return { runs, words: 1, editable: 0, locked: "Soubor mění pravidla zápisu LaTeXu. Word režim ho jen ukazuje, upravte ho v LaTeX režimu." };
  }
  if (own) opaque(0, start, main === null ? "Nastavení práce" : "Nastavení kapitoly");
  const body = new Blocks(source, rules).scan(start, endAt);
  for (const { parts, layout } of group(source, body.parts)) {
    const from = parts[0].from, to = parts[parts.length - 1].to, expected = source.slice(from, to), anchor = { from, to, expected };
    if (!layout) {
      if (parts[0].kind === "object") runs.push({ block: { kind: "object", anchor, text: expected, image: null, edit: { ...anchor }, level: 0 }, model: null });
      else opaque(from, to, parts[0].look);
      continue;
    }
    const model = wordSchema.node("doc", null, parts.map(p => p.node!));
    // Both must fit exactly, otherwise the text stays protected.
    if (layout.pieces.join("") !== expected || layout.pieces.length !== layout.n.length || encodeGroup(model) !== layout.n) { opaque(from, to); continue; }
    runs.push({ block: { kind: "text", anchor, text: expected, image: null, edit: { ...anchor }, level: 0, layout }, model });
  }
  // Text after the end is not printed; it is shown as protected so that nothing disappears silently.
  const rest = uncomment(code.slice(endAt)).replace(/^\s*(?:\\end\{document\}|\\endinput)/u, "").trim();
  opaque(endAt, source.length, rest ? "Text za koncem dokumentu" : "end");
  let words = 0, editable = 0;
  for (const { block, model } of runs) {
    if (block.look === "Nastavení práce" || block.look === "end") continue;
    if (model) {
      let own = 0, inside = 0;
      model.descendants(n => { if (n.isText) own += wordCount(n.text!); else if (n.type === wordSchema.nodes.raw) inside += wordCount(plainText(n.attrs.source)); });
      words += own + inside; editable += own;
    } else words += wordCount(plainText(block.text));
  }
  return { runs, words, editable, locked: null };
}

const COMMENT = /%[^\n]*\n[ \t]*/gu;
/** The new pieces for the text `next`. Only the changed characters get new pieces; comments are never lost. */
export function movePieces(layout: Layout, next: string): string[] {
  const { from, to, insert } = inlinePatch(0, layout.n, next);
  const kept = layout.pieces.slice(from, to).map((p, i) => p === layout.n[from + i] ? "" : (p.match(COMMENT) ?? []).join("")).join("");
  const added = insert.split("");
  const pieces = [...layout.pieces.slice(0, from), ...added, ...layout.pieces.slice(to)];
  if (kept) {
    if (added.length) pieces[from + added.length - 1] += kept;
    else if (from) pieces[from - 1] += kept;
    else if (pieces.length) pieces[0] = kept + pieces[0];
  }
  // Two line ends in a row inside a paragraph would start a new one.
  let tail = "";
  for (let i = 0; i < pieces.length; i++) {
    if (next[i] === " " && /\n[ \t]*$/u.test(tail)) {
      const rest = pieces[i].replace(/^(?:[ \t]*\n)+[ \t]*/u, "");
      if (rest !== pieces[i]) pieces[i] = rest || " ";
    }
    tail = (tail + pieces[i]).slice(-200);
  }
  return pieces;
}
/** A blank line between the paragraphs around an edit, where the file has only a line end. */
function parted(layout: Layout, next: string, pieces: string[]): string[] {
  const { from, insert } = inlinePatch(0, layout.n, next), out = [...pieces];
  for (let i = next.indexOf("\n\n", Math.max(0, from - 2)); i >= 0 && i <= from + insert.length + 1; i = next.indexOf("\n\n", i + 1))
    if (!/\n[ \t]*\n/u.test(out[i] + out[i + 1])) out[i + 1] += "\n";
  return out;
}
const loose = (n: string) => n.replace(/\\mbox\{\}/gu, "").replace(/ +/gu, " ").replace(/ ?\n\s*/gu, "\n").trim();

/** `start`: where the block begins after the edit. */
export type PaperEdit = { from: number; to: number; expected: string; insert: string; source: string; start: number; layout: Layout };
/**
 * The source change for the edited text `next` of a block, or an error: the result is read again and has to be the
 * very text the editor shows. Anything else is refused and the file stays as it was.
 */
export function paperPatch(block: PaperBlock, next: string, rules: Rules, pieces = movePieces(block.layout!, next), before = "", after = ""): PaperEdit {
  const layout = block.layout!, span = block.edit!, source = pieces.join("");
  const parts = new Blocks(source, rules, true).scan(0, source.length).parts;
  let read = "", at = 0, fits = true;
  for (const part of parts) {
    const space = source.slice(at, part.from);
    read += (read ? "\n\n" : "") + (part.node ? part.n! : source.slice(part.from, part.to));
    // What was not recognised, or text outside every part, is never written.
    if (part.kind === "opaque" || uncomment(space).trim()) fits = false;
    at = part.to;
  }
  if (!fits || uncomment(source.slice(at)).trim() || loose(read) !== loose(next)) throw Error(REFUSED);
  return { ...inlinePatch(span.from, layout.pieces.join(""), before + source + after), source, start: span.from + before.length, layout: { n: next, pieces } };
}
const REFUSED = "Tuto úpravu tady nejde bezpečně zapsat. Udělejte ji v LaTeX režimu.";
let last: { source: string; setup: string[]; main: string | null; paper: Paper } | null = null;
function paperOf(source: string, setup: string[], main: string | null): Paper {
  if (last?.source !== source || last.setup !== setup || last.main !== main) last = { source, setup, main, paper: readPaper(source, setup, main) };
  return last.paper;
}
const rawLength = (model: Node) => { let n = 0; model.descendants(node => { if (node.type === wordSchema.nodes.raw) n += node.attrs.source.length; }); return n; };
/** Whether the whole file after the edit is the same paper: every other part as it was, and this part as the editor shows it. */
function sameElsewhere(file: string, setup: string[], block: PaperBlock, next: string, edit: PaperEdit, rules: Rules, objects: boolean, main: string | null): boolean {
  const span = block.edit!, old = paperOf(file, setup, main);
  const changed = file.slice(0, edit.from) + edit.insert + file.slice(edit.to);
  const now = readPaper(changed, setup, main);
  if (now.locked) return false;
  const head = old.runs.filter(r => r.block.anchor.to <= span.from && r.block.anchor.from < span.from);
  const tail = old.runs.filter(r => r.block.anchor.from >= span.to && !head.includes(r));
  if (now.runs.length < head.length + tail.length) return false;
  const end = edit.start + edit.source.length, shift = changed.length - file.length;
  const same = (a: PaperRun, b: PaperRun, by: number) => a.block.anchor.from + by === b.block.anchor.from && a.block.text === b.block.text &&
    !a.model === !b.model && a.block.kind === b.block.kind && a.block.look === b.block.look;
  const middle = now.runs.slice(head.length, now.runs.length - tail.length);
  if (!head.every((r, i) => same(r, now.runs[i], 0)) || !tail.every((r, i) => same(r, now.runs[now.runs.length - tail.length + i], shift))) return false;
  if (!middle.every(r => r.block.anchor.from >= edit.start && r.block.anchor.to <= end) ) return false;
  // Besides the text, only paragraphs that hold nothing but commands (they are shown as protected).
  const bare = (r: PaperRun) => new Blocks(r.block.text, rules, true).scan(0, r.block.text.length).parts.every(p => p.node);
  if (!objects && !middle.every(r => r.model || bare(r))) return false;
  if (loose(middle.map(r => r.block.layout ? r.block.layout.n : r.block.text).join("\n\n")) !== loose(next)) return false;
  // Typed letters must stay text; behind a protected piece they would become a part of it.
  const was = old.runs.find(r => r.block.anchor.from === span.from && r.model)?.model, is = middle.length === 1 ? middle[0].model : null;
  if (was && is && /^(?:[^\\{}$]|\\[{}#%&$_]|\\footnote\{[^{}]*\})*$/u.test(inlinePatch(0, block.layout!.n, next).insert) && rawLength(is) > rawLength(was)) return false;
  last = { source: changed, setup, main, paper: now };
  return true;
}
/**
 * WORD-UNLOCK-001: the change of an object (a figure, table or formula of the author) to `next`, checked against the
 * whole file: every other part as it was, and this one an object with exactly that text.
 */
export function objectEdit(file: string, setup: string[], block: PaperBlock, next: string, main: string | null = null): PaperEdit {
  const span = block.edit!;
  if (file.slice(span.from, span.to) !== span.expected) throw Error(REFUSED);
  const edit = inlinePatch(span.from, span.expected, next);
  const changed = file.slice(0, edit.from) + edit.insert + file.slice(edit.to);
  const old = paperOf(file, setup, main), now = readPaper(changed, setup, main), shift = changed.length - file.length;
  if (now.locked || now.runs.length !== old.runs.length) throw Error(REFUSED);
  old.runs.forEach((was, i) => {
    const a = was.block, b = now.runs[i].block;
    const fits = a.anchor.from === span.from ? b.kind === "object" && b.anchor.from === span.from && b.text === next :
      a.anchor.from + (a.anchor.from > span.from ? shift : 0) === b.anchor.from && a.text === b.text && a.kind === b.kind && a.look === b.look && !was.model === !now.runs[i].model;
    if (!fits) throw Error(REFUSED);
  });
  last = { source: changed, setup, main, paper: now };
  return { ...edit, source: next, start: span.from, layout: { n: next, pieces: [...next] } };
}
/** A change of a few ordinary characters in the middle of ordinary text cannot reach anything else. */
function plainTyping(layout: Layout, next: string): boolean {
  const { from, to, expected, insert } = inlinePatch(0, layout.n, next), plain = /^[\p{L}\p{N} ,;:]*$/u;
  const around = (i: number) => i >= 0 && i < layout.n.length && layout.pieces[i] === layout.n[i] && plain.test(layout.n[i]);
  return plain.test(expected) && plain.test(insert) && expected.length < 40 && insert.length < 40 && around(from - 1) && around(to);
}
/** The change of the file for the edited text, checked against the whole file; blank lines are added where they are needed. */
export function paperEdit(file: string, setup: string[], block: PaperBlock, next: string, rules: Rules, objects = false, main: string | null = null): PaperEdit {
  const moved = movePieces(block.layout!, next);
  if (!objects && !next.includes("\\item") && plainTyping(block.layout!, next)) return paperPatch(block, next, rules, moved);
  const change = inlinePatch(0, block.layout!.n, next), apart = parted(block.layout!, next, moved);
  const spellings = (change.insert + change.expected).includes("\n") ? [apart, moved] : [moved, apart];
  const span = block.edit!;
  const before = /[^\n]\n[ \t]*$/u.test(file.slice(Math.max(0, span.from - 400), span.from)) ? "\n" : "";
  const after = /^[ \t]*\n[ \t]*[^\s]/u.test(file.slice(span.to, span.to + 400)) ? "\n" : "";
  const pads = [["", ""], ["", after], [before, ""], [before, after]].filter((p, i, all) => all.findIndex(q => q.join("|") === p.join("|")) === i);
  for (const pieces of spellings) {
    let fits = true;
    for (const [a, b] of pads) {
      if (!fits) break;
      let edit: PaperEdit;
      try { edit = paperPatch(block, next, rules, pieces, a, b); } catch { fits = false; break; }
      if (file.slice(edit.from, edit.to) === edit.expected && sameElsewhere(file, setup, block, next, edit, rules, objects, main)) return edit;
    }
  }
  throw Error(REFUSED);
}
/** How many headings of the group stand before a position in the source. */
export function headingsBefore(block: PaperBlock, at: number): number {
  let source = block.edit!.from, i = 0;
  const { n, pieces } = block.layout!;
  while (i < pieces.length && source < at) source += pieces[i++].length;
  return headingStarts(n).filter(start => start < i).length;
}
/** Where the headings of a group start in its canonical text; a heading shown as code inside a list is not one. */
function headingStarts(n: string): number[] {
  const out: number[] = [];
  let depth = 0;
  for (const m of n.matchAll(/\\(begin|end)\{|(?<=^|\n\n)\\(?:chapter|section|subsection|subsubsection)[*[{]/gu)) {
    if (m[1]) depth += m[1] === "begin" ? 1 : -1;
    else if (!depth) out.push(m.index);
  }
  return out;
}
/** Whether a place in the source really is an object or a heading of the page: not code, a comment or a definition. */
export function isPaperTarget(blocks: ProjectedObject[], at: number): boolean {
  return blocks.some((block: PaperBlock) => {
    if (!block.edit) return false;
    if (block.kind === "object") return block.edit.from === at;
    if (!block.layout || at < block.edit.from || at >= block.edit.to) return false;
    let source = block.edit.from, i = 0;
    while (i < block.layout.pieces.length && source < at) source += block.layout.pieces[i++].length;
    if (source !== at) return false;
    const starts = headingStarts(block.layout.n);
    // A character of the canonical text may stand for nothing in the file (a second line end, for example).
    while (!starts.includes(i) && i < block.layout.pieces.length && !block.layout.pieces[i]) i++;
    return starts.includes(i);
  });
}
/** How a protected block is called on the page. */
export function paperLook(block: PaperBlock): { kind: "hidden" | "title" | "lock"; label: string; text: string } {
  const look = block.look ?? "";
  if (look === "end") return { kind: "hidden", label: "", text: "" };
  if (look.startsWith("env:")) return { kind: "title", label: look.slice(4), text: "" };
  if (look) return { kind: "lock", label: look, text: "" };
  const body = uncomment(block.text).trim(), env = /^\\begin\{([^{}]+)\}/u.exec(body)?.[1] ?? "";
  if (!body) return { kind: "hidden", label: "", text: "" };
  const text = plainText(body).slice(0, 400);
  const named: [RegExp, string][] = [[/^\\ThesisStart\{[^{}]*\.pdf\}/u, "Zadání a prohlášení z PDF"], [/^\\ThesisStart/u, "Titulní list a prohlášení (vytváří šablona)"], [/^\\TitulniStrana\b/u, "Titulní strana (vytváří šablona)"], [/^\\tableofcontents/u, "Obsah"], [/^\\listoffigures/u, "Seznam obrázků"],
    [/^\\listoftables/u, "Seznam tabulek"], [/^\\printbibliography|^(?:\\bibliographystyle\{[^{}]*\}\s*)?\\bibliography\{/u, "Seznam literatury"], [/\\printindex/u, "Rejstřík"],
    [/^(?:\\(?:newpage|clearpage|cleardoublepage|pagebreak)\s*)+$/u, "Konec stránky"], [/^\\vspace\*?\{[^{}]*\}$/u, "Mezera"],
    [/^\\(?:input|include|subfile)\{/u, "Text je v jiném souboru: " + (/\{([^{}]*)\}/u.exec(body)?.[1] ?? "")],
    // WORD-UNLOCK-001: names for what an author often has between the paragraphs.
    [/^\\(?:sub)?import\{/u, "Text je v jiném souboru: " + (/\{([^{}]*)\}\s*\{([^{}]*)\}/u.exec(body)?.slice(1).join("") ?? "")],
    [/^\\appendix\s*$/u, "Začátek příloh"], [/^(?:\\(?:medskip|bigskip|smallskip)\s*)+$/u, "Mezera"],
    [/^(?:\\phantomsection\s*)?\\addcontentsline\{[^{}]*\}\{[^{}]*\}\{[^{}]*\}\s*$/u, "Položka obsahu"], [/^\\maketitle\s*$/u, "Titulní strana"],
    [/^(?:\\(?:this)?pagestyle\{[^{}]*\}\s*)+$/u, "Styl stránky"], [/^\\pagenumbering\{[^{}]*\}\s*$/u, "Číslování stran"],
    [/^\\setcounter\{[^{}]*\}\{[^{}]*\}\s*$/u, "Nastavení počítadla"], [/^\\bibliographystyle\{[^{}]*\}\s*$/u, "Styl literatury"],
    [/^\\printglossar(?:y|ies)\b|^\\printnomenclature\b/u, "Seznam pojmů"], [/^\\(?:newcommand|renewcommand|providecommand|def)(?![A-Za-z@])/u, "Vlastní příkaz"]];
  for (const [re, label] of named) if (re.test(body)) return { kind: "lock", label, text: "" };
  const envs: Record<string, string> = { abbrList: "Seznam zkratek", table: "Tabulka", longtable: "Tabulka", tabular: "Tabulka", figure: "Obrázek", equation: "Rovnice", align: "Rovnice",
    "table*": "Tabulka", tabularx: "Tabulka", "figure*": "Obrázek", "equation*": "Rovnice", "align*": "Rovnice", gather: "Rovnice", "gather*": "Rovnice",
    multline: "Rovnice", "multline*": "Rovnice", eqnarray: "Rovnice", tikzpicture: "Kresba TikZ", subfigure: "Obrázek",
    verbatim: "Ukázka kódu", lstlisting: "Ukázka kódu", minted: "Ukázka kódu", listing: "Ukázka kódu" };
  return { kind: "lock", label: envs[env] ?? (env ? "LaTeX: " + env : "Zamčený odstavec"), text };
}
