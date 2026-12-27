// WORD-INSERT-001 (karta Vložení): the exact LaTeX the Insert tab writes, and nothing else.
// Each block object is ONE source line so the line-based projection keeps it as one editable object.
// decode*() accept only what encode*() writes (checked by re-encoding); everything else stays protected.
// Mirrored in hybrid_lab.rs (object_line, math_ok, plain_ok); keep both in sync.
//
//   table    \begin{table}[htbp]\centering\begin{tabular}{|l|l|}\hline A & B \\ \hline 1 & 2 \\ \hline\end{tabular}\caption{Popisek}\end{table}
//            columns l, c or r; a whole cell may be \textbf{…}; a row 0 that is all bold is the header
//            WORD-TABLE-002: cells of one row merged, or one cell aligned on its own: \multicolumn{2}{|c|}{…}
//            (the left line only in the first column; a merged cell without its own alignment has that of its first column)
//   figure   \begin{figure}[htbp]\centering\includegraphics[width=0.75\textwidth]{obrazky/kalibrace.png}\caption{Popisek}\end{figure}
//   equation \begin{equation}E = mc^2\end{equation}      (numbered)
//            \[E = mc^2\]                                 (display, not numbered)
//   inline   $\alpha$            inside a paragraph (math atom)
//            \footnote{Text.}    inside a paragraph, outside formats (footnote atom)
// Placement: [htbp] = "Kde je místo" (LaTeX decides), [h!] = "Přesně tady" (as close as LaTeX allows).

import { labelSource, splitLabel } from "./word-labels.ts";

export type Placement = "htbp" | "h!";
export type Align = "l" | "c" | "r";
/**
 * "align" is left out when every column is on the left, "bold" when no cell outside the header is bold.
 * WORD-TABLE-002: "span" when a cell is merged with its right neighbours: n for the first cell of n, 0 for the ones
 * it covers (their text is empty), 1 otherwise. "cellAlign": the alignment of a cell of its own, null for none.
 */
export type TableObject = {
  type: "table"; rows: string[][]; header: boolean; caption: string; placement: Placement; label?: string;
  align?: Align[]; bold?: boolean[][]; span?: number[][]; cellAlign?: (Align | null)[][];
};
export type FigureObject = { type: "figure"; file: string; width: Width; caption: string; placement: Placement; label?: string };
export type EquationObject = { type: "equation"; tex: string; numbered: boolean; label?: string };
export type WordObject = TableObject | FigureObject | EquationObject;
export const WIDTHS = ["0.5", "0.75", "1"] as const;
export type Width = typeof WIDTHS[number];
export const MAX_ROWS = 40, MAX_COLUMNS = 10, MAX_MATH = 500, MAX_PLAIN = 1000;

const PAIRS: [string, string][] = [
  ["\\textbackslash{}", "\\"], ["\\textasciicircum{}", "^"], ["\\textasciitilde{}", "~"],
  ["\\{", "{"], ["\\}", "}"], ["\\#", "#"], ["\\%", "%"], ["\\&", "&"], ["\\$", "$"], ["\\_", "_"],
];
export const ESCAPE = new Map(PAIRS.map(([token, char]) => [char, token]));
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]/u;

/** Plain text (captions, cells, footnotes): characters plus TeX escapes, no commands or braces. */
export function encodePlain(text: string): string {
  if (CONTROL.test(text)) throw Error("Text nesmí obsahovat řídicí znaky ani nový řádek.");
  if (text.length > MAX_PLAIN) throw Error("Text je příliš dlouhý.");
  return Array.from(text).map(c => ESCAPE.get(c) ?? c).join("");
}
export function decodePlain(source: string): string | null {
  let out = "", at = 0;
  while (at < source.length) {
    const pair = PAIRS.find(([token]) => source.startsWith(token, at));
    if (pair) { out += pair[1]; at += pair[0].length; continue; }
    const c = String.fromCodePoint(source.codePointAt(at)!);
    if (CONTROL.test(c) || "\\{}#%&$^_~".includes(c)) return null;
    out += c; at += c.length;
  }
  return out.length <= MAX_PLAIN ? out : null;
}

// Commands that change TeX itself or touch files are never accepted inside maths.
export const MATH_DENIED = new Set(["input", "include", "write", "immediate", "openout", "openin", "read", "def", "edef", "gdef", "xdef",
  "let", "catcode", "csname", "endcsname", "newcommand", "renewcommand", "providecommand", "begin", "end", "usepackage",
  "documentclass", "makeatletter", "special", "directlua", "verb", "url", "href", "includegraphics", "footnote", "newline",
  "par", "item", "chapter", "section", "subsection", "subsubsection", "label", "ref", "eqref", "cite", "loop", "expandafter"]);

/** Maths body: commands are \letters or \ with one of { } | , ; : ! (space); braces balanced; no $ % # & ~ ^^. */
/** What MathLive writes, in commands every template knows (mathtools' \mleft and \mright are not loaded everywhere). */
export const fromVisual = (tex: string) => tex.replace(/\\mleft(?![A-Za-z])/gu, "\\left").replace(/\\mright(?![A-Za-z])/gu, "\\right").trim();

export function mathOk(tex: string): boolean {
  if (!tex.trim() || tex.length > MAX_MATH || CONTROL.test(tex) || tex.includes("^^")) return false;
  let depth = 0;
  for (let at = 0; at < tex.length; at++) {
    const c = tex[at];
    if (c === "\\") {
      const name = /^[A-Za-z]+/.exec(tex.slice(at + 1))?.[0];
      if (name) { if (MATH_DENIED.has(name)) return false; at += name.length; continue; }
      if (!"{}|,;:! ".includes(tex[at + 1] ?? "") || tex[at + 1] === undefined) return false;
      at++; continue;
    }
    if (c === "{") depth++;
    else if (c === "}") { if (--depth < 0) return false; }
    else if ("$%#&~".includes(c)) return false;
  }
  return depth === 0;
}

const PLACE = String.raw`\[(htbp|h!)\]`;
const TABLE = new RegExp(String.raw`^\\begin\{table\}${PLACE}\\centering\\begin\{tabular\}\{(\|(?:[lcr]\|)+)\}\\hline(.*)\\end\{tabular\}\\caption\{(.*)\}\\end\{table\}$`, "u");
const FIGURE = new RegExp(String.raw`^\\begin\{figure\}${PLACE}\\centering\\includegraphics\[width=(0\.5|0\.75|1)\\textwidth\]\{obrazky/([A-Za-z0-9_-][A-Za-z0-9._-]{0,80}\.(?:png|jpg|jpeg))\}\\caption\{(.*)\}\\end\{figure\}$`, "u");
const FILE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,80}\.(?:png|jpg|jpeg)$/u;

export function encodeObject(object: WordObject): string {
  if (object.type === "equation") {
    if (!mathOk(object.tex)) throw Error("Rovnice obsahuje nepovolený zápis.");
    const label = object.label && object.numbered ? labelSource(object.label, "rov") : "";
    return object.numbered ? `\\begin{equation}${object.tex}${label}\\end{equation}` : `\\[${object.tex}\\]`;
  }
  const caption = encodePlain(object.caption);
  if (object.type === "figure") {
    if (!FILE.test(object.file) || object.file.includes("..")) throw Error("Neplatný název souboru obrázku.");
    return `\\begin{figure}[${object.placement}]\\centering\\includegraphics[width=${object.width}\\textwidth]{obrazky/${object.file}}\\caption{${caption}}${object.label ? labelSource(object.label, "obr") : ""}\\end{figure}`;
  }
  const { rows, header } = object;
  const columns = rows[0]?.length ?? 0;
  if (!rows.length || rows.length > MAX_ROWS || columns < 1 || columns > MAX_COLUMNS || rows.some(r => r.length !== columns))
    throw Error("Tabulka musí mít 1–40 řádků a 1–10 sloupců.");
  const align = object.align ?? rows[0].map((): Align => "l");
  if (align.length !== columns || align.some(a => !"lcr".includes(a))) throw Error("Neplatné zarovnání sloupců.");
  const spanAt = (r: number, c: number) => object.span?.[r]?.[c] ?? 1;
  if (header && columns > 1 && spanAt(0, 0) === columns) throw Error("Záhlaví nemůže být jedna buňka přes celou tabulku.");
  const body = rows.map((row, r) => {
    const out: string[] = [];
    for (let c = 0; c < columns;) {
      const n = spanAt(r, c), own = object.cellAlign?.[r]?.[c] ?? null;
      if (!Number.isInteger(n) || n < 1 || c + n > columns) throw Error("Neplatně sloučené buňky.");
      for (let k = 1; k < n; k++) if (spanAt(r, c + k) !== 0 || row[c + k] || object.cellAlign?.[r]?.[c + k]) throw Error("Neplatně sloučené buňky.");
      if (own !== null && !"lcr".includes(own)) throw Error("Neplatné zarovnání buňky.");
      if (header && r === 0 && !row[c]) throw Error("Buňka záhlaví nesmí být prázdná.");
      const text = encodePlain(row[c]);
      const content = (header && r === 0) || (object.bold?.[r]?.[c] && text) ? `\\textbf{${text}}` : text;
      out.push(n > 1 || own ? `\\multicolumn{${n}}{${c === 0 ? "|" : ""}${own ?? align[c]}|}{${content}}` : content);
      c += n;
    }
    return " " + out.join(" & ") + " \\\\ \\hline";
  }).join("");
  return `\\begin{table}[${object.placement}]\\centering\\begin{tabular}{|${align.map(a => a + "|").join("")}}\\hline${body}\\end{tabular}\\caption{${caption}}${object.label ? labelSource(object.label, "tab") : ""}\\end{table}`;
}

/** The object written on this source line, or null when the line is anything else. */
export function decodeObject(line: string): WordObject | null {
  for (const [prefix, tail] of [["tab", "\\end{table}"], ["obr", "\\end{figure}"], ["rov", "\\end{equation}"]] as const) {
    const { base, id } = splitLabel(line, prefix, tail);
    if (!id) continue;
    const object = decodeBare(base);
    return object ? { ...object, label: id } : null;
  }
  return decodeBare(line);
}
function decodeBare(line: string): WordObject | null {
  let object: WordObject | null = null;
  const numbered = /^\\begin\{equation\}(.*)\\end\{equation\}$/u.exec(line);
  const display = /^\\\[(.*)\\\]$/u.exec(line);
  const figure = FIGURE.exec(line);
  const table = TABLE.exec(line);
  if (numbered || display) {
    const tex = (numbered ?? display)![1];
    if (!mathOk(tex)) return null;
    object = { type: "equation", tex, numbered: !!numbered };
  } else if (figure) {
    const caption = decodePlain(figure[4]);
    if (caption === null) return null;
    object = { type: "figure", placement: figure[1] as Placement, width: figure[2] as Width, file: figure[3], caption };
  } else if (table) {
    const caption = decodePlain(table[4]);
    const columns = (table[2].length - 1) / 2;
    const parts = table[3].split(" \\\\ \\hline");
    if (caption === null || parts.pop() !== "") return null;
    const align = table[2].slice(1, -1).split("|") as Align[];
    const rows: string[][] = [], bold: boolean[][] = [], spans: number[][] = [], own: (Align | null)[][] = [];
    for (const part of parts) {
      if (!part.startsWith(" ")) return null;
      const row: string[] = [], strong: boolean[] = [], span: number[] = [], aligned: (Align | null)[] = [];
      for (const piece of part.slice(1).split(" & ")) {
        const multi = /^\\multicolumn\{(10|[1-9])\}\{\|?([lcr])\|\}\{(.*)\}$/u.exec(piece);
        const cell = multi ? multi[3] : piece, n = multi ? Number(multi[1]) : 1;
        const b = /^\\textbf\{(.+)\}$/u.exec(cell), text = decodePlain(b ? b[1] : cell);
        if (text === null || row.length + n > columns) return null;
        // A cell has its own alignment only when it differs from that of its (first) column.
        const a = multi && multi[2] !== align[row.length] ? multi[2] as Align : null;
        row.push(text); strong.push(!!b); span.push(n); aligned.push(a);
        for (let k = 1; k < n; k++) { row.push(""); strong.push(false); span.push(0); aligned.push(null); }
      }
      if (row.length !== columns) return null;
      rows.push(row); bold.push(strong); spans.push(span); own.push(aligned);
    }
    if (!rows.length) return null;
    // A bold title merged over the whole row is not a header (with one column it is, as before).
    const header = !(columns > 1 && spans[0][0] === columns) && bold[0].every((b, c) => b || spans[0][c] === 0);
    if (header) bold[0] = bold[0].map(() => false);
    object = { type: "table", placement: table[1] as Placement, rows, header, caption,
      ...(align.some(a => a !== "l") ? { align } : {}), ...(bold.some(b => b.some(Boolean)) ? { bold } : {}),
      ...(spans.some(r => r.some(n => n !== 1)) ? { span: spans } : {}), ...(own.some(r => r.some(a => a !== null)) ? { cellAlign: own } : {}) };
  }
  if (!object) return null;
  try { return encodeObject(object) === line ? object : null; } catch { return null; }
}

/** A new empty table from the size picker; the caption is a placeholder the author overwrites. */
export function newTable(rows: number, columns: number, header: boolean): TableObject {
  const cells = Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => header && r === 0 ? `Sloupec ${c + 1}` : ""));
  return { type: "table", rows: cells, header, caption: "Popisek tabulky", placement: "htbp" };
}

export type FixedCell = { row: number; column: number; text: string; why: string };
/**
 * A table just typed, made fit for the source: only the cells that cannot be written (an empty header cell, a text too
 * long) and such a caption get back what they had in "previous" (a table of the same shape); everything else stays.
 */
export function repairTable(next: TableObject, previous: TableObject): { table: TableObject; fixed: FixedCell[] } {
  const fixed: FixedCell[] = [];
  const refusal = (text: string) => { try { encodePlain(text); return null; } catch (e) { return (e as Error).message; } };
  const rows = next.rows.map((cells, row) => cells.map((text, column) => {
    const why = next.header && row === 0 && !text && next.span?.[0]?.[column] !== 0 ? "Buňka záhlaví nesmí být prázdná." : refusal(text);
    if (!why) return text;
    const back = previous.rows[row]?.[column] || (next.header && row === 0 ? `Sloupec ${column + 1}` : "");
    fixed.push({ row, column, text: back, why });
    return back;
  }));
  const caption = next.caption.trim() && !refusal(next.caption) ? next.caption : previous.caption;
  return { table: fixed.length || caption !== next.caption ? { ...next, rows, caption } : next, fixed };
}
export const repairNote = (fixed: FixedCell[]) => fixed.map(f => `${f.why} Do buňky ${f.row + 1}, ${f.column + 1} se vrátil ${f.text ? `text „${f.text.slice(0, 40)}${f.text.length > 40 ? "…" : ""}“` : "prázdný text"}.`).join(" ") + " Ostatní buňky zůstaly, jak jste je napsali.";

/** Footnote text and inline maths as written inside a paragraph (see word-syntax.ts). */
export const footnoteSource = (text: string) => {
  if (!text.trim()) throw Error("Poznámka pod čarou nesmí být prázdná.");
  return `\\footnote{${encodePlain(text)}}`;
};
export const inlineMathSource = (tex: string) => {
  if (!mathOk(tex)) throw Error("Vzorec obsahuje nepovolený zápis.");
  return `$${tex}$`;
};
