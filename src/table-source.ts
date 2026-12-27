// The LaTeX of a tabular as rows and cells, for the table editor (tables.ts). Pure.

const ENVS = "tabular\\*?|tabularx|longtable|array";
const RULE = /^\s*(\\(?:hline|toprule|midrule|bottomrule)\b|\\c(?:mid)?(?:line|rule)(?:\([^)]*\))?\{[^}]*\})\s*/;

export interface Row { rules: string[]; cells: string[]; /** Space after the row's \\, like [2pt]. */ gap?: string; }
export interface Table {
  /** Everything before the column spec: \begin{tabular}[t] */
  head: string;
  /** The column spec, e.g. "lcr" or "@{}l S[table-format=1.2]@{}". */
  spec: string;
  rows: Row[];
  /** Rules after the last row (\bottomrule). */
  tail: string[];
  env: string;
}

/** Split on `sep` at brace depth 0, skipping escaped characters. */
function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      if (sep === "\\\\" && text[i + 1] === "\\" && depth === 0) {
        out.push(text.slice(start, i));
        i++;
        start = i + 1;
        continue;
      }
      i++;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === "%") {
      const nl = text.indexOf("\n", i);
      i = nl < 0 ? text.length : nl;
    } else if (depth === 0 && sep === "&" && ch === "&") {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/** Read the braced group starting at `at` ("{...}"), returning its inside and the index after it. */
function group(text: string, at: number): [string, number] | null {
  if (text[at] !== "{") return null;
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    if (text[i] === "\\") { i++; continue; }
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return [text.slice(at + 1, i), i + 1];
  }
  return null;
}

type SpecToken = { kind: "bar" | "space" | "between" | "before" | "after" | "repeat" | "column"; text: string; cols: string[] };
/** A column spec cut into its parts: columns with their arguments, lines, @{} !{} >{} <{} and *{n}{…}. */
function specTokens(spec: string): SpecToken[] {
  const out: SpecToken[] = [];
  for (let i = 0; i < spec.length;) {
    const ch = spec[i];
    let end = i + 1;
    const take = () => { const g = group(spec, end); if (g) end = g[1]; return g?.[0]; };
    let kind: SpecToken["kind"] = "column", cols: string[] = [];
    if (/[|\s]/.test(ch)) kind = ch === "|" ? "bar" : "space";
    else if ("@!><".includes(ch)) { kind = ch === ">" ? "before" : ch === "<" ? "after" : "between"; take(); }
    else if (ch === "*") {
      kind = "repeat";
      const n = take(), what = n === undefined ? undefined : take();
      if (what !== undefined) for (let k = 0; k < Number(n); k++) cols.push(...specColumns(what));
    } else {
      end += /^\[[^\]]*\]/.exec(spec.slice(end))?.[0].length ?? 0;
      if (/[pmbwW]/.test(ch)) take();
      if (/[wW]/.test(ch)) take();
      cols = [spec.slice(i, end)];
    }
    out.push({ kind, text: spec.slice(i, end), cols });
    i = end;
  }
  return out;
}

/** Columns in a spec: letters (l c r p{} m{} b{} X S[]…), ignoring rules and @{} / >{} / <{}. */
export const specColumns = (spec: string): string[] => specTokens(spec).flatMap((token) => token.cols);

/** The spec without column `col` (its arguments, >{} and <{}, and one of the lines beside it); null when it is a part of *{n}{…}. */
export function removeSpecColumn(spec: string, col: number): string | null {
  const tokens = specTokens(spec).filter((token) => token.kind !== "space");
  let seen = 0;
  const at = tokens.findIndex((token) => (seen += token.cols.length) > col);
  if (at < 0) return spec;
  if (tokens[at].kind !== "column") return null;
  let from = at, to = at + 1;
  while (tokens[from - 1]?.kind === "before") from--;
  while (tokens[to]?.kind === "after") to++;
  const bar = (i: number) => tokens[i]?.kind === "bar";
  const first = !tokens.slice(0, at).some((token) => token.cols.length), last = !tokens.slice(at + 1).some((token) => token.cols.length);
  if (bar(to) && (bar(from - 1) || first)) while (bar(to)) to++;
  else if (bar(from - 1) && last) while (bar(from - 1)) from--;
  return [...tokens.slice(0, from), ...tokens.slice(to)].map((token) => token.text).join("");
}

/** Why the grid cannot write this table back unchanged, or null. */
export function tableProblem(src: string): string | null {
  if (/(?<!\\)(?:\\\\)*%/.test(src)) return "This table contains a comment (%); edit it in the source";
  if (src.includes("\\begin{", 1)) return "This table contains a nested environment; edit it in the source";
  if (/\\(?:caption|endhead|endfirsthead|endfoot|endlastfoot)(?![A-Za-z])/.test(src)) return "This table has a caption or repeated heads among its rows; edit it in the source";
  return null;
}

export function parseTable(src: string): Table | null {
  const begin = new RegExp(`^\\\\begin\\{(${ENVS})\\}`).exec(src);
  if (!begin || tableProblem(src)) return null;
  let at = begin[0].length;
  if (begin[1] === "tabular*" || begin[1] === "tabularx") {
    const width = group(src, at);
    if (!width) return null;
    at = width[1];
  }
  const pos = /^\s*\[[^\]]*\]/.exec(src.slice(at));
  if (pos) at += pos[0].length;
  const spec = group(src, at);
  if (!spec) return null;
  const end = src.lastIndexOf(`\\end{${begin[1]}}`);
  if (end < 0) return null;
  const head = src.slice(0, at).trimEnd();
  const rows: Row[] = [];
  let pending: string[] = [];
  for (let chunk of splitTop(src.slice(spec[1], end), "\\\\")) {
    // an optional [2pt] after \\ belongs to the row before it
    const gap = /^\s*(\[[^\]]*\])/.exec(chunk);
    if (gap && rows.length) {
      rows[rows.length - 1].gap = gap[1];
      chunk = chunk.slice(gap[0].length);
    }
    let m: RegExpExecArray | null;
    while ((m = RULE.exec(chunk))) {
      pending.push(m[1]);
      chunk = chunk.slice(m[0].length);
    }
    if (!chunk.trim()) continue;
    rows.push({ rules: pending, cells: splitTop(chunk, "&").map((c) => c.trim()) });
    pending = [];
  }
  return { head, spec: spec[0], rows, tail: pending, env: begin[1] };
}

/** How many columns a cell covers: \multicolumn{3}{c}{…} covers three. */
const spanOf = (cell: string) => Number(/^\\multicolumn\{(\d+)\}/.exec(cell)?.[1] ?? 1);
export const rowSpan = (row: Row) => row.cells.reduce((n, c) => n + spanOf(c), 0);

export function writeTable(t: Table, indent = ""): string {
  const width = Math.max(1, ...t.rows.map(rowSpan));
  // Rows short of the full width get empty cells; spanning cells count for what they span.
  const cells = t.rows.map((r) => [...r.cells, ...Array(Math.max(0, width - rowSpan(r))).fill("")]);
  // Pad columns so the source lines up, as long as no cell is very long.
  // Pad columns so the source lines up (rows with spanning cells aren't padded), as long as no cell is very long.
  const plain = cells.filter((r) => r.length === width);
  const pad = Array.from({ length: width }, (_, i) => Math.min(24, Math.max(0, ...plain.map((r) => r[i].length))));
  const lines = [`${indent}${t.head}{${t.spec}}`];
  t.rows.forEach((row, r) => {
    for (const rule of row.rules) lines.push(`${indent}  ${rule}`);
    const line = cells[r].map((c, i) => (i < cells[r].length - 1 && cells[r].length === width ? c.padEnd(pad[i]) : c)).join(" & ");
    lines.push(`${indent}  ${line.trimEnd()} \\\\${row.gap ?? ""}`);
  });
  for (const rule of t.tail) lines.push(`${indent}  ${rule}`);
  lines.push(`${indent}\\end{${t.env}}`);
  return lines.join("\n");
}

/** The tabular around `pos`: where it starts and ends in the document. */
export function tableAt(doc: string, pos: number): { from: number; to: number } | null {
  const re = new RegExp(`\\\\begin\\{(${ENVS})\\}`, "g");
  let best: { from: number; to: number } | null = null;
  for (let m = re.exec(doc); m; m = re.exec(doc)) {
    if (m.index > pos) break;
    const close = `\\end{${m[1]}}`;
    // match nested environments of the same kind
    let depth = 0;
    const scan = new RegExp(`\\\\(begin|end)\\{${m[1].replace("*", "\\*")}\\}`, "g");
    scan.lastIndex = m.index;
    for (let s = scan.exec(doc); s; s = scan.exec(doc)) {
      depth += s[1] === "begin" ? 1 : -1;
      if (depth === 0) {
        const to = s.index + close.length;
        if (pos <= to) best = { from: m.index, to };
        break;
      }
    }
  }
  return best;
}

export const ALIGN = ["l", "c", "r"];

export function changeAlign(spec: string, col: number, to: string): string {
  // Only plain l/c/r columns change; anything fancier is left as written.
  let seen = 0;
  return specTokens(spec).map((token) => {
    const here = seen === col && token.kind === "column" && ALIGN.includes(token.text);
    seen += token.cols.length;
    return here ? to : token.text;
  }).join("");
}
