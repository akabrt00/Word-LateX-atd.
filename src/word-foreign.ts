// WORD-UNLOCK-001: tables, figures and equations that this app did not write (a ZIP from Overleaf, the author's own).
// The block stays exactly as its author wrote it. Only marked places can change: the text of the caption, the file of
// the picture, the text of a table cell and the formula. A change is read back and has to be the same object with only
// that place different; anything else is refused and the file stays as it was. The rest of the block is never written.
import { decodeObject, ESCAPE, MATH_DENIED } from "./word-objects.ts";
import { plainText } from "./word-syntax.ts";
import { labelSource, type Prefix } from "./word-labels.ts";
import { balanced, conditions, mask, readField, type Rules } from "./word-paper.ts";

/** A place in the block's source: [from, to). */
export type Place = { from: number; to: number };
/** A table cell. `text` is its plain text, or null when it holds more (then it is only shown). */
export type ForeignCell = Place & { text: string | null; shown: string; style: "" | "textbf" | "textit" | "emph"; span: number;
  /** WORD-UNLOCK-002: the whole cell between its & and \\ (for rows and columns). */
  outer: Place;
  /** WORD-UNLOCK-002: a cell that is one formula $…$ only: its maths (the place is the whole $…$). */
  math?: string };
/** WORD-UNLOCK-003: one picture of a figure with more of them side by side (subfigure, minipage), with its own caption. */
export type FigurePart = { env: string; file: Place; path: string; pathOk: boolean; caption: Place | null; label: string | null };
/** `pathOk`: the file is a plain path in the project, so it may be replaced. A figure of parts has no file of its own. */
export type ForeignFigure = { type: "figure"; env: string; caption: Place | null; file: Place | null; path: string; pathOk: boolean; label: string | null;
  parts: FigurePart[] };
/** WORD-UNLOCK-002: one row of a grid: its first cell, the \\ that ends it and what follows that (null: the last row has none). */
export type RowLine = { from: number; end: number; next: number | null };
export type ForeignTable = { type: "table"; env: string; caption: Place | null; rows: ForeignCell[][]; label: string | null;
  /** WORD-UNLOCK-002: the column spec (inside its braces) and the rows of the grid. */
  spec: Place; lines: RowLine[] };
export type ForeignEquation = { type: "equation"; env: string; math: Place; tex: string; numbered: boolean; multi: boolean; label: string | null };
export type Foreign = ForeignFigure | ForeignTable | ForeignEquation;

const FIGURES = new Set(["figure", "figure*"]), TABLES = new Set(["table", "table*"]);
const TABULARS = new Set(["tabular", "tabular*", "tabularx"]);
/** Display maths: numbered or not, and whether its rows are written with \\ and &. */
const MATHS: Record<string, { numbered: boolean; multi: boolean }> = {
  equation: { numbered: true, multi: false }, "equation*": { numbered: false, multi: false }, displaymath: { numbered: false, multi: false },
  align: { numbered: true, multi: true }, "align*": { numbered: false, multi: true }, gather: { numbered: true, multi: true },
  "gather*": { numbered: false, multi: true }, multline: { numbered: true, multi: true }, "multline*": { numbered: false, multi: true },
};
/** Environments of maths that may stand inside a formula. */
const MATH_INNER = new Set(["cases", "dcases", "rcases", "matrix", "pmatrix", "bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "smallmatrix",
  "aligned", "alignedat", "gathered", "split", "array", "subarray", "multlined"]);
/** Commands that put another float, a second caption or a second picture into a figure or a table. */
const NESTED = new Set(["subfloat", "subfigure", "subcaption", "subcaptionbox", "captionof", "sidecaption", "subtable", "input", "include",
  "includepdf", "import", "subimport", "subfile", "caption@", "ContinuedFloat"]);
/** What a row of a table may start with: lines that are drawn, never text. */
// booktabs rules take an optional [width] after spaces too (review WORD-UNLOCK-001), so it is a part of the rule, never text.
// WORD-UNLOCK-003: \endhead and the other marks of longtable stand between rows like rules.
const RULE = /^(?:[ \t\n%]|\\(?:hline|endhead|endfirsthead|endfoot|endlastfoot)(?![A-Za-z@])|\\(?:toprule|midrule|bottomrule|addlinespace)(?![A-Za-z@])(?:[ \t]*\n?[ \t]*\[[^\]\n]*\])?|\\cline\{[^}\n]*\}|\\cmidrule(?:\[[^\]\n]*\])?(?:\([^)\n]*\))?\{[^}\n]*\})+/u;
export const MAX_FOREIGN_ROWS = 100, MAX_FOREIGN_COLUMNS = 30, MAX_FOREIGN_MATH = 4000;
const NO_RULES: Rules = { redefined: new Set(), denied: new Set(), arity: new Map(), environments: new Set(), verbatim: new Set() };
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/u;
const TOKENS = [...ESCAPE].map(([char, token]) => [token, char] as const);

/** The plain text of a cell or caption written by hand: characters, TeX escapes and ~; null for anything more. */
export function decodeText(source: string): string | null {
  let out = "", at = 0;
  while (at < source.length) {
    const token = TOKENS.find(([t]) => source.startsWith(t, at));
    if (token) { out += token[1]; at += token[0].length; continue; }
    const c = String.fromCodePoint(source.codePointAt(at)!);
    if (c === "~") { out += " "; at++; continue; }
    if (c === " " || c === "\t" || c === "\n") { const run = /^[ \t\n]+/u.exec(source.slice(at))![0]; if (/\n[ \t]*\n/u.test(run)) return null; out += " "; at += run.length; continue; }
    if (CONTROL.test(c) || "\\{}#%&$^_".includes(c)) return null;
    out += c; at += c.length;
  }
  return out.length <= 1000 ? out : null;
}
/** The source of a plain text: TeX escapes for the special characters, ~ for a non-breaking space. */
export function encodeText(text: string): string {
  if (CONTROL.test(text.replace(/ /gu, " "))) throw Error("Text nesmí obsahovat řídicí znaky ani nový řádek.");
  if (text.length > 1000) throw Error("Text je příliš dlouhý.");
  return Array.from(text).map(c => c === " " ? "~" : ESCAPE.get(c) ?? c).join("");
}

/** Maths written by an author: like the maths of the Insert tab, with rows, inner environments and labels of rows. */
export function foreignMathOk(tex: string, multi: boolean): boolean {
  // eslint-disable-next-line no-control-regex
  if (!tex.trim() || tex.length > MAX_FOREIGN_MATH || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\ufeff]/u.test(tex) ||
    tex.includes("^^") || /\n[ \t]*\n/u.test(tex)) return false;
  let depth = 0;
  const stack: string[] = [];
  for (let at = 0; at < tex.length; at++) {
    const c = tex[at];
    if (c === "\\") {
      const name = /^[A-Za-z]+/u.exec(tex.slice(at + 1))?.[0];
      if (name) {
        at += name.length;
        if (name === "begin" || name === "end") {
          const env = /^\{([A-Za-z]+\*?)\}/u.exec(tex.slice(at + 1));
          if (!env || !MATH_INNER.has(env[1])) return false;
          if (name === "begin") stack.push(env[1]); else if (stack.pop() !== env[1]) return false;
          at += env[0].length;
          continue;
        }
        if (name === "label") {
          // Rows of align and gather have labels of their own; they are kept as they are (see replacePlace).
          if (!multi || !/^\{[^{}\\%\s]+\}/u.test(tex.slice(at + 1))) return false;
          continue;
        }
        if (MATH_DENIED.has(name) || MATH_BLOCK.test(name)) return false;
        continue;
      }
      const next = tex[at + 1];
      if (next === undefined) return false;
      if (next === "\\") { if (!multi && !stack.length) return false; at++; continue; }
      if (!"{}|,;:! %$#&_".includes(next)) return false;
      at++;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") { if (--depth < 0) return false; }
    else if ("$%#".includes(c)) return false;
    else if (c === "&" && !multi && !stack.length) return false;
  }
  return depth === 0 && !stack.length;
}
/** Commands that end the environment, groups or counters around a formula (\endequation, \setcounter…). */
const MATH_BLOCK = /^(?:end|begin)[A-Za-z]|^(?:setcounter|addtocounter|stepcounter|refstepcounter|global|gdef|xdef|edef|def|let|newenvironment|renewenvironment|DeclareMathOperator|newcommand|renewcommand|providecommand|tag|endgroup|begingroup|csname|endcsname|makeatletter|makeatother|catcode|input|include|write|immediate|openout|special)$/u;
/** Commands that end a row or a cell of a table, or must start a row (review WORD-UNLOCK-002): never in the formula of a cell. */
const CELL_BLOCK = /\\(?:kill|cr|crcr|hline|cline|noalign|omit|span|multispan|multicolumn|multirow|tabularnewline|hhline|vspace|newpage|pagebreak|clearpage|newline|linebreak)(?![A-Za-z@])/u;
/** The formula of a table cell: maths of one line that stays inside its cell. */
export const foreignCellMathOk = (tex: string) => foreignMathOk(tex, false) && !CELL_BLOCK.test(tex);
const labelsIn = (tex: string) => [...tex.matchAll(/\\label\{([^{}]*)\}/gu)].map(m => m[1]).sort().join("\n");

/** What KaTeX can show of a formula: without labels and with the rows of align and gather. */
export function shownMath(object: ForeignEquation): string {
  const tex = object.tex.replace(/\\label\{[^{}]*\}/gu, "").replace(/\\(?:nonumber|notag)(?![A-Za-z])/gu, "").trim();
  const name = object.env.replace("*", "");
  if (name === "align") return `\\begin{aligned}${tex}\\end{aligned}`;
  if (name === "gather" || name === "multline") return `\\begin{gathered}${tex}\\end{gathered}`;
  return tex;
}

/** Whether the character at `at` is not escaped by a backslash. */
const opens = (s: string, at: number) => { let n = 0; while (s[at - 1 - n] === "\\") n++; return n % 2 === 0; };
/** Index after white space and comments (in the masked text a comment is a % and blanks). */
const skip = (m: string, at: number, to = m.length) => { while (at < to && /[ \t\n%]/u.test(m[at])) at++; return at; };
const trimBack = (m: string, from: number, to: number) => {
  while (to > from && /[ \t\n]/u.test(m[to - 1])) to--;
  // A comment at the end: its % stands where the text ends.
  for (;;) {
    const line = m.lastIndexOf("\n", to - 1) + 1;
    let pct = m.indexOf("%", Math.max(line, from));
    while (pct >= 0 && pct < to && !opens(m, pct)) pct = m.indexOf("%", pct + 1);
    if (pct < 0 || pct >= to || !/^%[ \t]*$/u.test(m.slice(pct, to))) return to;
    to = pct;
    while (to > from && /[ \t\n]/u.test(m[to - 1])) to--;
  }
};
type Command = { name: string; at: number; end: number };
/** Commands of S[from,to) at brace depth 0, with their position; `inside` lists the ones met deeper. */
function topCommands(m: string, from: number, to: number, inside: string[] = []): Command[] | null {
  const out: Command[] = [];
  let depth = 0;
  for (let at = from; at < to; at++) {
    const c = m[at];
    if (c === "{") depth++;
    else if (c === "}") { if (--depth < 0) return null; }
    else if (c === "\\") {
      const name = /^(?:[A-Za-z@]+\*?|[^A-Za-z@])/u.exec(m.slice(at + 1, to))?.[0];
      if (!name) return null;
      if (depth === 0) out.push({ name, at, end: at + 1 + name.length });
      else inside.push(name);
      at += name.length;
    }
  }
  return depth === 0 ? out : null;
}
/** An argument {…} or […] right after `at` (white space allowed, no blank line): its inside and the index after it. */
function argument(m: string, at: number, to: number, open: "{" | "["): Place & { end: number } | null {
  const start = skip(m, at, to);
  if (m[start] !== open || /\n[ \t]*\n/u.test(m.slice(at, start))) return null;
  const end = balanced(m, start, to);
  return end < 0 ? null : { from: start + 1, to: end - 1, end };
}
/** A path of a picture inside the project: relative, without "..", without characters TeX reads specially. */
export const pathOk = (path: string) => /^(?![/\\])(?![A-Za-z]:)[^{}\\%#$&~^\s]{1,200}$/u.test(path) && !path.split("/").includes("..");
const plainId = (s: string, place: Place) => { const id = s.slice(place.from, place.to); return /^[^{}\\%\s#$&~^]{1,80}$/u.test(id) ? id : null; };
/** \begin{name}: the name, or null. */
const envOf = (m: string, command: Command, to: number) => {
  const arg = argument(m, command.end, to, "{");
  return arg && { name: m.slice(arg.from, arg.to), end: arg.end };
};
/** Index after the \end{name} that closes the \begin{name} at `from`, or -1. */
function closing(m: string, from: number, to: number, name: string): number {
  const re = /\\(begin|end)\{([^{}]*)\}/gu;
  re.lastIndex = from;
  let depth = 0;
  for (let found = re.exec(m); found && found.index < to; found = re.exec(m)) {
    if (found[2] !== name) continue;
    depth += found[1] === "begin" ? 1 : -1;
    if (!depth) return found.index + found[0].length;
  }
  return -1;
}
const used = (rules: Rules, names: string[]) => names.some(n => rules.redefined.has(n) || rules.denied.has(n) || rules.environments.has(n));

/** The object a block of the author's own LaTeX is, or null when it is anything else. */
export function decodeForeign(source: string, rules: Rules = NO_RULES): Foreign | null {
  if (source.length > 60_000 || source.includes("^^")) return null;
  const m = mask(source, rules.verbatim), branches = conditions(m);
  // A TeX condition may hide a part of the block, so its places are not known.
  if (branches.ifs || branches.fis) return null;
  if (source.startsWith("\\[")) {
    if (!source.endsWith("\\]") || used(rules, ["["])) return null;
    return equation(source, m, "\\[", 2, source.length - 2, rules);
  }
  const head = /^\\begin\{([^{}]+)\}/u.exec(source);
  if (!head || !source.endsWith(`\\end{${head[1]}}`) || used(rules, [head[1], "label"])) return null;
  const env = head[1], to = source.length - `\\end{${env}}`.length;
  if (closing(m, 0, m.length, env) !== m.length) return null;
  if (Object.prototype.hasOwnProperty.call(MATHS, env)) return equation(source, m, env, head[0].length, to, rules);
  // WORD-UNLOCK-003: numbered formulas of one group (1a, 1b) and a long table over more pages.
  if (env === "subequations") return subequations(source, m, head[0].length, to, rules);
  if (env === "longtable") return longtable(source, m, head[0].length, rules);
  // A grid in the text, without a float: a table without a caption.
  if (TABULARS.has(env)) {
    const grid = used(rules, ["multicolumn", "textbf", "textit", "emph", "hline"]) ? null : gridRows(source, m, env, head[0].length, source.length);
    return grid && { type: "table", env, caption: null, rows: grid.rows, label: null, spec: grid.spec, lines: grid.lines };
  }
  let from = head[0].length;
  const place = argument(m, from, to, "[");
  if (place && !/^[htbpH!]*$/u.test(m.slice(place.from, place.to))) return null;
  if (place) from = place.end;
  if ((FIGURES.has(env) || TABLES.has(env)) && used(rules, ["caption"])) return null;
  if (FIGURES.has(env)) return figure(source, m, env, from, to, rules);
  if (TABLES.has(env)) return table(source, m, env, from, to, rules);
  return null;
}

/** Caption and label of a float, at its top level; false when there are more of them or something nested. */
function floatParts(source: string, m: string, commands: Command[], to: number, rules: Rules) {
  let caption: Place | null = null, label: string | null = null;
  for (const c of commands) {
    if (NESTED.has(c.name.replace("*", "")) || rules.redefined.has(c.name) || rules.denied.has(c.name)) return false;
    if (c.name === "caption") {
      if (caption) return false;
      let at = c.end;
      const short = argument(m, at, to, "[");
      if (short) at = short.end;
      const arg = argument(m, at, to, "{");
      if (!arg || /\n[ \t]*\n/u.test(source.slice(arg.from, arg.to))) return false;
      caption = { from: arg.from, to: arg.to };
    } else if (c.name === "caption*") return false;
    else if (c.name === "label") {
      const arg = argument(m, c.end, to, "{");
      if (label !== null || !arg || !(label = plainId(source, arg))) return false;
    }
  }
  return { caption, label };
}
/** The commands at the top of a float that sit inside the arguments of other commands are not its own. */
function own(commands: Command[], m: string, to: number): Command[] {
  const out: Command[] = [];
  let after = -1;
  for (const c of commands) {
    if (c.at < after) continue;
    out.push(c);
    if (c.name === "caption" || c.name === "label" || c.name === "includegraphics" || c.name === "includegraphics*") {
      let at = c.end;
      const opt = argument(m, at, to, "[");
      if (opt) at = opt.end;
      const arg = argument(m, at, to, "{");
      if (arg) after = arg.end;
    }
  }
  return out;
}

/**
 * The label of a float: at its top level, or (as Overleaf writes it) inside the caption. False when there are more
 * labels or one stands anywhere else.
 */
function labelOf(source: string, m: string, outside: string, parts: { caption: Place | null; label: string | null }): string | null | false {
  const count = (outside.match(/\\label\{/gu) ?? []).length;
  if (count > 1) return false;
  if (!count || parts.label !== null) return parts.label;
  const cap = parts.caption, found = cap && /\\label\{([^{}\\%\s#$&~^]{1,80})\}/u.exec(source.slice(cap.from, cap.to));
  return found && m.slice(cap.from, cap.to) === source.slice(cap.from, cap.to) ? found[1] : false;
}

/** WORD-UNLOCK-003: environments that hold one picture of a figure with more of them. */
const PARTS = new Set(["subfigure", "minipage"]), MAX_PARTS = 8;
/** The picture of \includegraphics[…]{file} at command `c`, or null. */
function pictureAt(m: string, c: Command, to: number): Place | null {
  let at = c.end;
  const opt = argument(m, at, to, "[");
  if (opt) at = opt.end;
  const arg = argument(m, at, to, "{");
  return arg && { from: arg.from, to: arg.to };
}
const isPicture = (c: Command) => c.name === "includegraphics" || c.name === "includegraphics*";

function figure(source: string, m: string, env: string, from: number, to: number, rules: Rules): ForeignFigure | null {
  if (used(rules, ["includegraphics", "centering"])) return null;
  const deeper: string[] = [], all = topCommands(m, from, to, deeper);
  if (!all || deeper.some(n => n === "includegraphics" || n === "caption" || NESTED.has(n))) return null;
  const commands = own(all, m, to), outside: Command[] = [], parts: FigurePart[] = [], between: string[] = [];
  let file: Place | null = null, partEnd = -1, last = from;
  for (const c of commands) {
    if (c.at < partEnd) continue;
    if (c.name === "begin" || c.name === "end") {
      const e = envOf(m, c, to);
      if (!e) return null;
      if (e.name === "center") continue;
      // A picture with its own caption in subfigure or minipage: read alone, the figure keeps only what is around.
      if (c.name !== "begin" || !PARTS.has(e.name) || used(rules, [e.name])) return null;
      const close = closing(m, c.at, to, e.name);
      if (close < 0) return null;
      const part = figurePart(source, m, e.name, e.end, close - `\\end{${e.name}}`.length, rules);
      if (!part) return null;
      parts.push(part); between.push(m.slice(last, c.at)); last = partEnd = close;
      continue;
    }
    if (isPicture(c)) {
      if (file || !(file = pictureAt(m, c, to))) return null;
    }
    outside.push(c);
  }
  between.push(m.slice(last, to));
  // One picture, or pictures in parts only: a picture beside the parts is a layout this does not know.
  if (parts.length ? file || parts.length > MAX_PARTS : !file) return null;
  const own2 = floatParts(source, m, outside, to, rules);
  if (!own2) return null;
  // Review WORD-UNLOCK-003: beside parts, a label of the figure counts only after its caption (before it, it would
  // name the last part or the chapter).
  if (parts.length) {
    const cap = outside.find(c => c.name === "caption");
    if (outside.some(c => c.name === "label" && (!cap || c.at < cap.at))) return null;
  }
  const label = labelOf(source, m, between.join(""), own2);
  if (label === false) return null;
  const path = file ? source.slice(file.from, file.to) : "";
  return { type: "figure", env, caption: own2.caption, file, path, pathOk: !!file && m.slice(file.from, file.to) === path && pathOk(path), label, parts };
}
/** One part: [position][height][inner position]{width} of the environment, then one picture, at most a caption and a label. */
function figurePart(source: string, m: string, env: string, from: number, to: number, rules: Rules): FigurePart | null {
  let at = from;
  for (let k = 0; k < (env === "minipage" ? 3 : 1); k++) { const opt = argument(m, at, to, "["); if (!opt) break; at = opt.end; }
  const width = argument(m, at, to, "{");
  if (!width) return null;
  const deeper: string[] = [], all = topCommands(m, width.end, to, deeper);
  if (!all || deeper.some(n => n === "includegraphics" || n === "caption" || n === "begin" || NESTED.has(n))) return null;
  const commands = own(all, m, to);
  let file: Place | null = null;
  for (const c of commands) {
    if (c.name === "begin" || c.name === "end") { const e = envOf(m, c, to); if (!e || e.name !== "center") return null; }
    else if (isPicture(c) && (file || !(file = pictureAt(m, c, to)))) return null;
  }
  const parts = file && floatParts(source, m, commands, to, rules);
  if (!file || !parts) return null;
  const label = labelOf(source, m, m.slice(width.end, to), parts);
  if (label === false) return null;
  const path = source.slice(file.from, file.to);
  return { env, file, path, pathOk: m.slice(file.from, file.to) === path && pathOk(path), caption: parts.caption, label };
}

/** WORD-UNLOCK-003: \begin{subequations} with its own label at most, around one numbered formula. */
function subequations(source: string, m: string, from: number, to: number, rules: Rules): ForeignEquation | null {
  let at = skip(m, from, to);
  const own = /^\\label\{[^{}\\%\s#$&~^]{1,80}\}/u.exec(m.slice(at, to));
  if (own) at = skip(m, at + own[0].length, to);
  const inner = /^\\begin\{([^{}]+)\}/u.exec(m.slice(at, to));
  if (!inner || !Object.prototype.hasOwnProperty.call(MATHS, inner[1]) || !MATHS[inner[1]].numbered || used(rules, [inner[1]])) return null;
  const close = closing(m, at, to, inner[1]);
  if (close < 0 || m.slice(close, to).trim()) return null;
  return equation(source, m, inner[1], at + inner[0].length, close - `\\end{${inner[1]}}`.length, rules);
}

/**
 * WORD-UNLOCK-003: a longtable. Its caption is a row of its own (\caption{…}\label{…}\\); \endhead and the other marks
 * stand between rows like rules, so the rows of the head are rows of the table as the author wrote them.
 */
function longtable(source: string, m: string, from: number, rules: Rules): ForeignTable | null {
  if (used(rules, ["multicolumn", "textbf", "textit", "emph", "hline", "caption", "\\", "&", "endhead", "endfirsthead", "endfoot", "endlastfoot"])) return null;
  // Review WORD-UNLOCK-003: \kill ends a row that is measured, not printed; such a table stays locked.
  if (/\\kill(?![A-Za-z@])/u.test(m.slice(from))) return null;
  const grid = gridRows(source, m, "longtable", from, source.length);
  if (!grid) return null;
  let caption: Place | null = null, label: string | null = null;
  const rows: ForeignCell[][] = [], lines: RowLine[] = [];
  for (const [index, row] of grid.rows.entries()) {
    const cell = row[0];
    // The caption must be the cell itself, not inside \multicolumn or \textbf (review WORD-UNLOCK-003).
    if (row.length === 1 && cell.text === null && /^\\caption(?![A-Za-z@])/u.test(m.slice(cell.from, cell.to))
      && /^\s*\\caption(?![A-Za-z@])/u.test(m.slice(cell.outer.from, cell.outer.to))) {
      const found = captionRow(source, m, cell, rules);
      if (!found || caption) return null;
      ({ caption, label } = found);
      continue;
    }
    rows.push(row); lines.push(grid.lines[index]);
  }
  return rows.length ? { type: "table", env: "longtable", caption, rows, label, spec: grid.spec, lines } : null;
}
/** The row \caption[…]{…}\label{…} of a longtable: nothing else in it. */
function captionRow(source: string, m: string, cell: Place, rules: Rules): { caption: Place; label: string | null } | null {
  const all = topCommands(m, cell.from, cell.to);
  if (!all) return null;
  const commands = own(all, m, cell.to);
  let rest = m.slice(cell.from, cell.to);
  for (const c of commands) {
    if (c.name !== "caption" && c.name !== "label") return null;
    let at = c.end;
    if (c.name === "caption") { const short = argument(m, at, cell.to, "["); if (short) at = short.end; }
    const arg = argument(m, at, cell.to, "{");
    if (!arg) return null;
    rest = rest.slice(0, c.at - cell.from) + " ".repeat(arg.end - c.at) + rest.slice(arg.end - cell.from);
  }
  if (rest.trim()) return null;
  const parts = floatParts(source, m, commands, cell.to, rules);
  if (!parts || !parts.caption) return null;
  const label = labelOf(source, m, m.slice(cell.from, cell.to), parts);
  return label === false ? null : { caption: parts.caption, label };
}

function table(source: string, m: string, env: string, from: number, to: number, rules: Rules): ForeignTable | null {
  if (used(rules, ["multicolumn", "textbf", "textit", "emph", "hline", "\\", "&"])) return null;
  const deeper: string[] = [], all = topCommands(m, from, to, deeper);
  if (!all || deeper.some(n => n === "includegraphics" || n === "caption" || NESTED.has(n.replace("*", "")))) return null;
  let grid: { at: number; from: number; to: number; name: string } | null = null;
  const outside: Command[] = [];
  for (const c of all) {
    if (grid && c.at < grid.to) continue;
    // Review WORD-UNLOCK-003: a second scaled grid is a second table, never one.
    if (grid && Object.prototype.hasOwnProperty.call(WRAPS, c.name)) return null;
    if (c.name === "begin") {
      const e = envOf(m, c, to);
      if (!e) return null;
      if (WRAP_ENVS.has(e.name) && !used(rules, [e.name])) { outside.push(c); continue; }
      if (!TABULARS.has(e.name) || grid || used(rules, [e.name])) return null;
      const close = closing(m, c.at, to, e.name);
      if (close < 0) return null;
      grid = { at: c.at, from: e.end, to: close, name: e.name };
    } else if (c.name === "end") {
      const e = envOf(m, c, to);
      if (!e || !WRAP_ENVS.has(e.name)) return null;
    } else if (Object.prototype.hasOwnProperty.call(WRAPS, c.name) && !grid && !used(rules, [c.name])) {
      // WORD-UNLOCK-003: \resizebox{w}{h}{grid}, \scalebox{s}[v]{grid}, \adjustbox{keys}{grid}: one grid and nothing else in it.
      grid = wrapped(m, c, to);
      if (!grid || used(rules, [grid.name])) return null;
    } else outside.push(c);
  }
  if (!grid) return null;
  // Every other \begin of the float must be a wrapper of its own: a grid inside braces ({\small\begin{tabular}…})
  // beside the chosen one would be a table nobody sees.
  const rest = m.slice(from, grid.at) + m.slice(grid.to, to);
  if ((rest.match(/\\begin(?![A-Za-z@])/gu) ?? []).length !== outside.filter(c => c.name === "begin").length) return null;
  const parts = floatParts(source, m, own(outside, m, to), to, rules);
  if (!parts) return null;
  const label = labelOf(source, m, m.slice(from, grid.from) + m.slice(grid.to, to), parts);
  if (label === false) return null;
  const grid2 = gridRows(source, m, grid.name, grid.from, grid.to);
  return grid2 && { type: "table", env, caption: parts.caption, rows: grid2.rows, label, spec: grid2.spec, lines: grid2.lines };
}
/** WORD-UNLOCK-003: environments around the grid of a float that only place or scale it. */
const WRAP_ENVS = new Set(["center", "adjustbox"]);
/** Commands that scale the grid given as their last argument: how many {…} come before it. */
const WRAPS: Record<string, number> = { resizebox: 2, "resizebox*": 2, scalebox: 1, adjustbox: 1 };
/** The grid that is the whole last argument of a scaling command (comments and spaces around it allowed). */
function wrapped(m: string, c: Command, to: number): { at: number; from: number; to: number; name: string } | null {
  let at = c.end;
  for (let k = 0; k < WRAPS[c.name]; k++) { const arg = argument(m, at, to, "{"); if (!arg) return null; at = arg.end; }
  if (c.name === "scalebox") { const v = argument(m, at, to, "["); if (v) at = v.end; }
  const body = argument(m, at, to, "{");
  if (!body) return null;
  const head = /^(?:\s|%[^\n]*)*\\begin\{(tabular\*?|tabularx)\}/u.exec(m.slice(body.from, body.to));
  if (!head) return null;
  const begin = body.from + head[0].length - `\\begin{${head[1]}}`.length, close = closing(m, begin, body.to, head[1]);
  if (close < 0 || !/^(?:\s|%[^\n]*)*$/u.test(m.slice(close, body.to))) return null;
  return { at: begin, from: body.from + head[0].length, to: close, name: head[1] };
}
type Grid = { rows: ForeignCell[][]; spec: Place; lines: RowLine[] };
/** The rows of a tabular from just after its \begin{name} to just after its \end{name}. */
function gridRows(source: string, m: string, name: string, from: number, to: number): Grid | null {
  // The arguments of the grid: a width (tabular*, tabularx), a position, the columns.
  let at = from;
  if (name !== "tabular" && name !== "longtable") { const width = argument(m, at, to, "{"); if (!width) return null; at = width.end; }
  const pos = argument(m, at, to, "[");
  if (pos) at = pos.end;
  const spec = argument(m, at, to, "{");
  if (!spec) return null;
  const body = cells(source, m, spec.end, to - `\\end{${name}}`.length);
  return body && { rows: body.rows, lines: body.lines, spec: { from: spec.from, to: spec.to } };
}

/** The rows of a tabular body: cells split at & and \\ of the top level. Lines drawn between rows are not cells. */
function cells(source: string, m: string, from: number, to: number): { rows: ForeignCell[][]; lines: RowLine[] } | null {
  if (/\\begin\{/u.test(m.slice(from, to))) return null;
  const rows: Place[][] = [], ends: { end: number; next: number | null }[] = [];
  let row: Place[] = [], start = from, depth = 0;
  const endRow = (at: number) => { row.push({ from: start, to: at }); rows.push(row); row = []; };
  for (let at = from; at < to; at++) {
    const c = m[at];
    if (c === "{") depth++;
    else if (c === "}") { if (--depth < 0) return null; }
    else if (c === "&" && depth === 0) { row.push({ from: start, to: at }); start = at + 1; }
    else if (c === "\\") {
      const rest = m.slice(at + 1, to);
      const newline = depth === 0 && (rest.startsWith("\\") ? 1 : /^tabularnewline(?![A-Za-z@])/u.test(rest) ? 14 : 0);
      if (newline) {
        endRow(at);
        let after = at + 1 + newline;
        // \\* and \\[len]: LaTeX looks for them past spaces and one line end.
        const star = /^[ \t]*\n?[ \t]*\*/u.exec(m.slice(after, to));
        if (star) after += star[0].length;
        const space = argument(m, after, to, "[");
        if (space) after = space.end;
        ends.push({ end: at, next: after });
        start = after; at = after - 1;
        continue;
      }
      const name = /^(?:[A-Za-z@]+|[^A-Za-z@])/u.exec(rest)?.[0];
      if (!name) return null;
      at += name.length;
    }
  }
  if (depth) return null;
  row.push({ from: start, to });
  rows.push(row);
  ends.push({ end: to, next: null });
  const out: ForeignCell[][] = [], lines: RowLine[] = [];
  for (const [index, places] of rows.entries()) {
    // Rules before the first cell of a row are drawn lines; a last "row" of only rules is none.
    const lead = RULE.exec(m.slice(places[0].from, places[0].to))?.[0].length ?? 0;
    places[0] = { from: places[0].from + lead, to: places[0].to };
    if (places.length === 1 && !m.slice(places[0].from, places[0].to).trim()) continue;
    lines.push({ from: places[0].from, ...ends[index] });
    const line: ForeignCell[] = [];
    for (const p of places) {
      const cell = cellOf(source, m, p);
      if (!cell) return null;
      // A row that starts with [ or * may be read by LaTeX as an argument of the rule or the \\ before it: never edited.
      if (!line.length && cell.text !== null && (cell.text.startsWith("[") || cell.text.startsWith("*"))) cell.text = null;
      line.push(cell);
    }
    out.push(line);
  }
  if (!out.length || out.length > MAX_FOREIGN_ROWS || out.some(r => r.length > MAX_FOREIGN_COLUMNS)) return null;
  return { rows: out, lines };
}
function cellOf(source: string, m: string, place: Place): ForeignCell | null {
  const from = skip(m, place.from, place.to), to = trimBack(m, from, place.to), outer = { from: place.from, to: place.to };
  if (from >= to) {
    // An empty cell: new text goes after the first space, so "& &" becomes "& text &".
    const at = place.to > place.from && /[ \t]/u.test(source[place.from]) ? place.from + 1 : place.from;
    return { from: at, to: at, text: "", shown: "", style: "", span: 1, outer };
  }
  const code = m.slice(from, to);
  let inner: Place = { from, to }, style: ForeignCell["style"] = "", span = 1;
  const multi = /^\\multicolumn\{([1-9][0-9]?)\}/u.exec(code);
  if (multi) {
    const spec = argument(m, from + multi[0].length, to, "{"), arg = spec && argument(m, spec.end, to, "{");
    if (!arg || arg.end !== to) return null;
    span = Number(multi[1]); inner = { from: arg.from, to: arg.to };
  }
  const styled = /^\\(textbf|textit|emph)\{/u.exec(m.slice(inner.from, inner.to));
  if (styled) {
    const arg = argument(m, inner.from + styled[0].length - 1, inner.to, "{");
    if (arg && arg.end === inner.to) { style = styled[1] as ForeignCell["style"]; inner = { from: arg.from, to: arg.to }; }
  }
  const raw = source.slice(inner.from, inner.to), text = decodeText(raw), visible = m.slice(inner.from, inner.to) === raw;
  // WORD-UNLOCK-002: a cell that is one formula only; its place is the whole $…$, edited in the formula dialog.
  const formula = visible && text === null ? /^\$([^$]+)\$$/u.exec(raw) : null;
  if (formula && foreignCellMathOk(formula[1])) return { ...inner, text: null, shown: formula[1], style, span, outer, math: formula[1] };
  // Text that only looks plain inside a code sample or a comment is never edited (the mask hid it).
  const plain = text !== null && visible ? text : null;
  return { ...inner, text: plain, shown: plain ?? plainText(raw), style, span, outer };
}

function equation(source: string, m: string, env: string, from: number, to: number, rules: Rules): ForeignEquation | null {
  const kind = env === "\\[" ? { numbered: false, multi: false } : MATHS[env];
  if (/\n[ \t]*\n/u.test(source.slice(from, to))) return null;
  let a = skip(m, from, to), b = trimBack(m, a, to), label: string | null = null;
  if (a >= b) return null;
  // One label of the whole formula at its start or end is not a part of it.
  const labels = [...m.slice(a, b).matchAll(/\\label\{([^{}]*)\}/gu)];
  if (!kind.multi && labels.length > 1) return null;
  if (!kind.multi && labels.length === 1) {
    const found = labels[0], at = a + found.index!, end = at + found[0].length;
    if (at === a) a = skip(m, end, b);
    else if (end === b) b = trimBack(m, a, at);
    else return null;
    label = plainId(source, { from: at + 7, to: end - 1 });
    if (!label || a >= b) return null;
  }
  const tex = source.slice(a, b);
  if (m.slice(a, b) !== tex || !foreignMathOk(tex, kind.multi) || used(rules, ["label"])) return null;
  // One formula with \nonumber or \notag has no number: no number on the page and no target of a reference.
  const numbered = kind.numbered && (kind.multi || !/\\(?:nonumber|notag)(?![A-Za-z])/u.test(tex));
  return { type: "equation", env, math: { from: a, to: b }, tex, numbered, multi: kind.multi, label };
}

/** The places that may change, in a fixed order, with what each is. */
function placesOf(object: Foreign): { kind: string; place: Place }[] {
  if (object.type === "equation") return [{ kind: "math", place: object.math }];
  const out: { kind: string; place: Place }[] = [];
  if (object.caption) out.push({ kind: "caption", place: object.caption });
  if (object.type === "figure") {
    if (object.file) out.push({ kind: "file", place: object.file });
    // WORD-UNLOCK-003: each part with its caption and its picture.
    for (const part of object.parts) {
      if (part.caption) out.push({ kind: "caption", place: part.caption });
      out.push({ kind: "file", place: part.file });
    }
  } else for (const row of object.rows) for (const cell of row) out.push({ kind: `cell:${cell.span}:${cell.style}:${cell.math !== undefined ? "math" : cell.text === null ? "locked" : "text"}`, place: cell });
  return out;
}
/**
 * The block with one place changed, or null when that is not the very same object with only this place different
 * (a brace, an & or a \\ typed into a cell, a second caption, a label of a formula that disappears…).
 */
export function replacePlace(source: string, place: Place, insert: string, rules: Rules = NO_RULES): string | null {
  const before = decodeForeign(source, rules);
  if (!before) return null;
  const old = placesOf(before), index = old.findIndex(p => p.place.from === place.from && p.place.to === place.to);
  if (index < 0) return null;
  // What may be written at each kind of place: plain text in a cell, a caption without a blank line, a plain path,
  // maths that passes the same check as when it was read.
  const kind = old[index].kind;
  if (kind.endsWith(":math") ? !(/^\$[^$]+\$$/u.test(insert) && foreignCellMathOk(insert.slice(1, -1))) :
    kind.startsWith("cell") ? decodeText(insert) === null :
    // A caption is read like a paragraph of the page: only text and its protected pieces (review WORD-UNLOCK-001).
    kind === "caption" ? !insert.trim() || !readField(insert, 0, insert.length, rules) || mask(insert, rules.verbatim) !== insert ||
      /(?:^|[^\\])(?:\\\\)*%/u.test(insert) :
    kind === "file" ? !pathOk(insert) :
    !foreignMathOk(insert, (before as ForeignEquation).multi)) return null;
  // Text in an empty cell gets a space from the & next to it ("D &", not "D&"), as authors write tables.
  const pad = kind.startsWith("cell") && place.from === place.to && insert !== "";
  const lead = pad && source[place.from - 1] === "&" ? " " : "";
  const trail = pad && (source[place.to] === "&" || source.startsWith("\\\\", place.to)) ? " " : "";
  const next = source.slice(0, place.from) + lead + insert + trail + source.slice(place.to);
  const after = decodeForeign(next, rules);
  if (!after || after.type !== before.type || after.env !== before.env || after.label !== before.label) return null;
  const now = placesOf(after);
  if (now.length !== old.length) return null;
  for (let i = 0; i < old.length; i++) {
    if (now[i].kind !== old[i].kind) return null;
    const was = i === index ? insert : source.slice(old[i].place.from, old[i].place.to);
    if (next.slice(now[i].place.from, now[i].place.to) !== was) return null;
  }
  if (before.type === "table" && after.type === "table" && before.rows.map(r => r.length).join() !== after.rows.map(r => r.length).join()) return null;
  // The parts of a figure stay the same parts with the same labels.
  const partsOf = (o: Foreign) => o.type === "figure" ? JSON.stringify(o.parts.map(p => [p.env, p.label, p.caption === null])) : "";
  if (partsOf(before) !== partsOf(after)) return null;
  if (before.type === "equation" && labelsIn(before.tex) !== labelsIn((after as ForeignEquation).tex)) return null;
  return next;
}

/** WORD-UNLOCK-001: a label put into a float or a numbered formula of the author (for a cross-reference). */
export function foreignWithLabel(source: string, id: string, prefix: Prefix, rules: Rules = NO_RULES): string {
  const object = decodeForeign(source, rules);
  if (!object || object.label) throw Error("Cíl odkazu se mezitím změnil.");
  const label = labelSource(id, prefix);
  let next: string;
  if (object.type === "equation") {
    if (object.env !== "equation" || !source.startsWith("\\begin{equation}")) throw Error("Na tuto rovnici nejde odkazovat.");
    next = source.slice(0, "\\begin{equation}".length) + label + source.slice("\\begin{equation}".length);
  } else {
    if (!object.caption) throw Error("Na objekt bez popisku nejde odkazovat.");
    next = source.slice(0, object.caption.to + 1) + label + source.slice(object.caption.to + 1);
  }
  const after = decodeForeign(next, rules);
  if (!after || after.label !== id) throw Error("Štítek tady nejde bezpečně přidat.");
  return next;
}

/** Blocks of the author's own floats and formulas in a source, for cross-references: where each starts and its text. */
export function scanForeign(source: string): { from: number; text: string; object: Foreign }[] {
  const m = mask(source, new Set()), out: { from: number; text: string; object: Foreign }[] = [];
  // subequations: the block starts there, not at the formula inside (review WORD-UNLOCK-003).
  const re = /^[ \t]*(\\begin\{(figure\*?|table\*?|equation|longtable|subequations)\})/gmu;
  for (let found = re.exec(m); found; found = re.exec(m)) {
    const from = found.index + found[0].length - found[1].length, close = closing(m, from, m.length, found[2]);
    if (close < 0) continue;
    // An object this app wrote (one line, word-objects.ts) is a target of its own already.
    const text = source.slice(from, close), object = decodeObject(text) ? null : decodeForeign(text);
    if (object) { out.push({ from, text, object }); re.lastIndex = close; }
  }
  return out;
}

// ---- WORD-UNLOCK-002: the rows of align and gather, and rows and columns of a table the author wrote. ----

/** The rows of a formula of align or gather: the maths of each row without its label, the label and whether it has a number. */
export function mathRows(tex: string): { tex: string; label: string | null; numbered: boolean }[] {
  const parts: string[] = [];
  let depth = 0, inner = 0, start = 0;
  for (let at = 0; at < tex.length; at++) {
    const c = tex[at];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === "\\") {
      const name = /^[A-Za-z]+/u.exec(tex.slice(at + 1))?.[0];
      if (name) { if (name === "begin") inner++; else if (name === "end") inner--; at += name.length; continue; }
      if (tex[at + 1] === "\\" && !depth && !inner) {
        parts.push(tex.slice(start, at));
        at++;
        // amsmath: \\* and \\[…] only right after the \\ (it does not look past a space).
        const space = /^\*?(?:\[[^\]]*\])?/u.exec(tex.slice(at + 1));
        if (space) at += space[0].length;
        start = at + 1;
        continue;
      }
      at++;
    }
  }
  parts.push(tex.slice(start));
  const NUMBERLESS = /\\(?:nonumber|notag)(?![A-Za-z])/u;
  return parts.filter((p, i) => i < parts.length - 1 || p.trim()).map(p => ({
    tex: p.replace(/\\label\{[^{}]*\}/gu, "").replace(new RegExp(NUMBERLESS.source, "gu"), "").trim(),
    label: /\\label\{([^{}]*)\}/u.exec(p)?.[1] ?? null, numbered: !NUMBERLESS.test(p) }));
}

/** A change of the rows or columns: the new block and the cell where the caret goes. */
export type TableEdit = { source: string; focus: { row: number; column: number } };
const lineStart = (s: string, at: number) => s.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (s: string, at: number) => { const n = s.indexOf("\n", at); return n < 0 ? s.length : n; };
const spanOf = (row: ForeignCell[]) => row.reduce((n, cell) => n + cell.span, 0);
/** What every cell is: its width and its source. A change of rows or columns must give exactly the expected list. */
const shape = (source: string, t: ForeignTable) => t.rows.map(row => row.map(cell => `${cell.span}|${source.slice(cell.from, cell.to)}`));
function tableOf(source: string, rules: Rules): ForeignTable | null {
  const object = decodeForeign(source, rules);
  return object?.type === "table" ? object : null;
}
/** The new block when it is the same table with the expected cells; the caption, label and the rest stay. */
function checked(before: string, t: ForeignTable, next: string, rules: Rules, cells: string[][], columns: number, focus: TableEdit["focus"]): TableEdit | null {
  const after = tableOf(next, rules);
  if (!after || after.env !== t.env || after.label !== t.label || (after.caption === null) !== (t.caption === null)) return null;
  if (t.caption && after.caption && before.slice(t.caption.from, t.caption.to) !== next.slice(after.caption.from, after.caption.to)) return null;
  if (JSON.stringify(shape(next, after)) !== JSON.stringify(cells)) return null;
  const spec = columnsOf(next, after.spec);
  if (!spec || spec.length !== columns || after.rows.some(row => spanOf(row) > columns)) return null;
  return { source: next, focus };
}
/** The columns of a spec: l c r X, p/m/b{width}, with >{…} before and <{…} after; | @{…} !{…} between. Null for more. */
function columnsOf(source: string, spec: Place): Place[] | null {
  const s = source.slice(spec.from, spec.to), out: Place[] = [];
  const group = (at: number) => s[at] === "{" ? balanced(s, at, s.length) : -1;
  const space = (at: number) => { while (at < s.length && /[ \t\n]/u.test(s[at])) at++; return at; };
  let at = 0;
  while ((at = space(at)) < s.length) {
    const c = s[at];
    if (c === "|") { at++; continue; }
    if (c === "@" || c === "!") { const end = group(space(at + 1)); if (end < 0) return null; at = end; continue; }
    const from = at;
    if (c === ">") { const end = group(space(at + 1)); if (end < 0) return null; at = space(end); }
    const type = s[at];
    if (type === undefined) return null;
    if ("lcrX".includes(type)) at++;
    else if ("pmb".includes(type)) { const end = group(space(at + 1)); if (end < 0) return null; at = end; }
    else return null;
    const after = space(at);
    if (s[after] === "<") { const end = group(space(after + 1)); if (end < 0) return null; at = end; }
    out.push({ from: spec.from + from, to: spec.from + at });
  }
  return out.length && out.length <= MAX_FOREIGN_COLUMNS ? out : null;
}
const apply = (source: string, edits: { from: number; to: number; text: string }[]) =>
  [...edits].sort((a, b) => b.from - a.from).reduce((s, e) => s.slice(0, e.from) + e.text + s.slice(e.to), source);
/** Rows and columns change only in a plain grid: its spec is known, every row is full and no rule names columns. */
function plainGrid(source: string, t: ForeignTable, rules: Rules): Place[] | null {
  const m = mask(source, rules.verbatim), columns = columnsOf(source, t.spec);
  if (!columns || m.slice(t.spec.from, t.spec.to) !== source.slice(t.spec.from, t.spec.to)) return null;
  const body = m.slice(t.spec.to, t.lines[t.lines.length - 1].end);
  // Rules that name columns, commands that must start a row and cells over more rows (review WORD-UNLOCK-002):
  // a new first column would come before them, a deleted one would take them along.
  if (/\\(?:cline|cmidrule|hhline|cdashline|Xcline|noalign|rowcolor|specialrule|hdashline|Xhline|arrayrulecolor|multirow|multirowcell|morecmidrules|cellcolor|columncolor|rowcolors|endhead|endfirsthead|endfoot|endlastfoot|kill)(?![A-Za-z@])/u.test(body) || t.rows.some(row => spanOf(row) !== columns.length)) return null;
  return columns;
}

/** A new empty row above or below row `r`, written like that row (its indentation and its \\ \hline). */
export function foreignRowAdd(source: string, r: number, below: boolean, rules: Rules = NO_RULES): TableEdit | null {
  const t = tableOf(source, rules), line = t?.lines[r];
  if (!t || !line || !plainGrid(source, t, rules)) return null;
  const m = mask(source, rules.verbatim), n = spanOf(t.rows[r]);
  // A row of one empty cell is no row for LaTeX's reader here (and nothing to type into): not in one-column tables.
  if (n < 2) return null;
  // Below a row that has a next one is above the next one: after the rules between them (a header, then \midrule).
  if (below && t.lines[r + 1]) return foreignRowAdd(source, r + 1, false, rules);
  const start = lineStart(source, line.from), own = /^[ \t]*$/u.test(source.slice(start, line.from));
  const indent = own ? source.slice(start, line.from) : "";
  const tailEnd = line.next === null ? line.end : lineEnd(source, line.next);
  const tail = line.next === null ? "" : m.slice(line.next, tailEnd);
  // What follows the \\ on its line: nothing, or the rule of this row ("\\ \hline"), which the new row copies.
  const ruleOnly = /^[ \t]*(?:\\(?:hline|midrule)(?![A-Za-z@])[ \t]*)?$/u.test(tail);
  const ending = line.next !== null && ruleOnly ? source.slice(line.end, line.next) + tail.trimEnd() : "\\\\";
  const cells = Array.from({ length: n }, () => "").join(" & ").trim();
  let edit: { from: number; to: number; text: string };
  if (!below) edit = own ? { from: start, to: start, text: `${indent}${cells} ${ending}\n` } : { from: line.from, to: line.from, text: `${cells} ${ending} ` };
  else if (line.next === null) {
    const end = trimBack(m, line.from, line.end);
    edit = { from: end, to: end, text: ` \\\\\n${indent}${cells}` };
  } else if (ruleOnly) edit = { from: tailEnd, to: tailEnd, text: `\n${indent}${cells} ${ending}` };
  else edit = { from: line.next, to: line.next, text: `\n${indent}${cells} ${ending}` };
  const at = below ? r + 1 : r, expected = shape(source, t);
  expected.splice(at, 0, Array.from({ length: n }, () => "1|"));
  // The last row of a grid gets no \\ of its own when it is added at the very end.
  return checked(source, t, apply(source, [edit]), rules, expected, columnsOf(source, t.spec)!.length, { row: at, column: 0 });
}

/** Row `r` with its \\ and the rule on its line; the other rows stay as they are. */
export function foreignRowDelete(source: string, r: number, rules: Rules = NO_RULES): TableEdit | null {
  const t = tableOf(source, rules), line = t?.lines[r];
  if (!t || !line || t.rows.length < 2 || !plainGrid(source, t, rules)) return null;
  const m = mask(source, rules.verbatim), start = lineStart(source, line.from), own = /^[ \t]*$/u.test(source.slice(start, line.from));
  let edit: { from: number; to: number; text: string };
  if (line.next === null) {
    // The last row without \\: the line goes, the \\ of the row before stays (LaTeX ends the grid after it).
    edit = { from: own && start > 0 ? start - 1 : line.from, to: trimBack(m, line.from, line.end), text: "" };
  } else {
    const end = lineEnd(source, line.next), tail = m.slice(line.next, end);
    const whole = own && /^[ \t]*(?:\\(?:hline|midrule)(?![A-Za-z@])[ \t]*)?(?:%.*)?$/u.test(tail);
    // "\hline a & b \\ \hline": the row goes with its own rule, the rule before it stays (no double line, review WORD-UNLOCK-002).
    const between = !own && /^[ \t]*(?:\\(?:hline|midrule)(?![A-Za-z@])[ \t]*)?(?:%.*)?$/u.test(tail) && /\\(?:hline|toprule|midrule)[ \t]*$/u.test(m.slice(start, line.from));
    edit = whole ? { from: start, to: end < source.length ? end + 1 : end, text: "" } : between ? { from: trimBack(m, start, line.from), to: end, text: "" } : { from: line.from, to: line.next, text: "" };
  }
  const expected = shape(source, t);
  expected.splice(r, 1);
  return checked(source, t, apply(source, [edit]), rules, expected, columnsOf(source, t.spec)!.length, { row: Math.min(r, t.rows.length - 2), column: 0 });
}

/** A new empty column before column `k` (k = number of columns: after the last), with the type of its neighbour. */
export function foreignColumnAdd(source: string, k: number, rules: Rules = NO_RULES): TableEdit | null {
  const t = tableOf(source, rules), columns = t && plainGrid(source, t, rules);
  if (!t || !columns || k < 0 || k > columns.length) return null;
  const m = mask(source, rules.verbatim), n = columns.length, edits: { from: number; to: number; text: string }[] = [];
  const token = source.slice(columns[Math.min(k, n - 1)].from, columns[Math.min(k, n - 1)].to);
  const between = (a: number, b: number) => source.slice(columns[a].to, columns[b].from);
  if (k < n) edits.push({ from: columns[k].from, to: columns[k].from, text: token + (n > 1 ? between(k === 0 ? 0 : k - 1, k === 0 ? 1 : k) : "") });
  else edits.push({ from: columns[n - 1].to, to: columns[n - 1].to, text: (n > 1 ? between(n - 2, n - 1) : "") + token });
  const expected = shape(source, t);
  for (const [r, row] of t.rows.entries()) {
    let column = 0, index = -1;
    for (const [c, cell] of row.entries()) {
      if (column === k) { index = c; break; }
      // Inside a merged cell: the new column would split it.
      if (column < k && k < column + cell.span) return null;
      column += cell.span;
    }
    if (index === 0) edits.push({ from: row[0].outer.from, to: row[0].outer.from, text: "& " });
    else if (index > 0) edits.push({ from: row[index].outer.from, to: row[index].outer.from, text: " &" });
    else { const last = row[row.length - 1], end = trimBack(m, last.outer.from, last.outer.to); edits.push({ from: end, to: end, text: " &" }); index = row.length; }
    expected[r].splice(index, 0, "1|");
  }
  return checked(source, t, apply(source, edits), rules, expected, n + 1, { row: 0, column: k });
}

/** Column `k` with one & in every row and its type in the spec; a merged cell over it keeps the table as it is. */
export function foreignColumnDelete(source: string, k: number, rules: Rules = NO_RULES): TableEdit | null {
  const t = tableOf(source, rules), columns = t && plainGrid(source, t, rules);
  if (!t || !columns || columns.length < 2 || k < 0 || k >= columns.length) return null;
  const m = mask(source, rules.verbatim), n = columns.length, edits: { from: number; to: number; text: string }[] = [];
  edits.push(k > 0 ? { from: columns[k - 1].to, to: columns[k].to, text: "" } : { from: columns[0].from, to: columns[1].from, text: "" });
  const expected = shape(source, t);
  for (const [r, row] of t.rows.entries()) {
    let column = 0, index = -1;
    for (const [c, cell] of row.entries()) {
      if (column === k) { index = c; break; }
      if (column < k && k < column + cell.span) return null;
      column += cell.span;
    }
    const cell = row[index];
    if (!cell || cell.span !== 1) return null;
    if (index > 0) {
      if (source[cell.outer.from - 1] !== "&") return null;
      // The last cell of a row: up to its text, so a comment and the line end after it stay (review WORD-UNLOCK-002).
      // The spaces before its & go too, so "a & b \\" becomes "a \\".
      if (index === row.length - 1) {
        let from = cell.outer.from - 1;
        while (from > 0 && /[ \t]/u.test(source[from - 1])) from--;
        edits.push({ from, to: trimBack(m, cell.outer.from, cell.outer.to), text: "" });
      } else edits.push({ from: cell.outer.from - 1, to: cell.outer.to, text: "" });
    } else {
      // The first column: its cell, its & and the spaces after it.
      let to = row[1].outer.from;
      while (to < row[1].outer.to && /[ \t\n\r]/u.test(source[to])) to++;
      edits.push({ from: cell.outer.from, to, text: "" });
    }
    expected[r].splice(index, 1);
  }
  return checked(source, t, apply(source, edits), rules, expected, n - 1, { row: 0, column: Math.min(k, n - 2) });
}
