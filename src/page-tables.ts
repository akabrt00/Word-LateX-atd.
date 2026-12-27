// WORD-WYSIWYG-001: the parts of a long table and where TeX may end a page in it, as longtable.sty has them. Pure, no DOM. Lengths are TeX points.

/** A rule between two rows with the space booktabs has above and under it. `open`: \hline, at which a page may end; it then stands at its foot and on top of the next one too. */
export type TableRule = { width: number; over: number; under: number; open: boolean };
/** Rows that stand together, with the rule above each of them and (last) the one under them. A part may be a rule alone. */
export type TablePart = { rows: number[]; rules: (TableRule | null)[] };
type Name = "first" | "head" | "foot" | "last";
/** `first` stands above the rows on the first page, `head` on the others (without `first` on all), `foot` under them where a page ends, `last` (or `foot`) at the end.
 *  `caption`: the part it is in. */
export type LongTable = Record<Name, TablePart | null> & { body: TablePart; caption: Name | "body" | null };

const EX = 5.167, SEP = { over: .4 * EX, under: .65 * EX };
const RULES: Record<string, TableRule> = {
  hline: { width: .4, over: 0, under: 0, open: true }, cline: { width: .4, over: 0, under: 0, open: false }, toprule: { width: .94, over: 0, under: SEP.under, open: false },
  midrule: { width: .59, ...SEP, open: false }, bottomrule: { width: .94, over: SEP.over, under: 0, open: false }, cmidrule: { width: .4, ...SEP, open: false },
};
const MARKS: Record<string, Name> = { endfirsthead: "first", endhead: "head", endfoot: "foot", endlastfoot: "last" };
const TOKEN = /\\(hline|cline|toprule|midrule|bottomrule|cmidrule|endfirsthead|endhead|endfoot|endlastfoot|caption)(?![A-Za-z@])/gu;
/** Where one part of a long table ends and the next one begins. */
export const PART_END = /\\end(?:first|)head(?![A-Za-z@])|\\end(?:last|)foot(?![A-Za-z@])/u;

/** `gaps`: the source above every row and under the last one, without comments. Null: nobody can say here what is printed where. */
export function longParts(gaps: readonly string[]): LongTable | null {
  const out: LongTable = { first: null, head: null, foot: null, last: null, body: { rows: [], rules: [null] }, caption: null }, seen = new Set<string>();
  let part = out.body, caption = false;
  for (const [r, gap] of gaps.entries()) {
    for (const [, name] of gap.matchAll(TOKEN)) {
      const mark = MARKS[name];
      if (name === "caption") { if (seen.has(name) || part.rows.length || part.rules[0]) return null; caption = true; }
      else if (!mark) { part.rules[part.rows.length] ??= RULES[name]; continue; }
      else {
        if (seen.has(name)) return null;
        // What holds nothing is no part to TeX either.
        if (part.rows.length || part.rules[0] || caption) out[mark] = part;
        if (caption) { out.caption = mark; caption = false; }
        part = { rows: [], rules: [null] };
      }
      seen.add(name);
    }
    if (r < gaps.length - 1) { part.rows.push(r); part.rules.push(null); }
  }
  out.body = part;
  if (caption) out.caption = "body";
  // A caption stands on top of the table, otherwise the page has nothing to compare it with.
  return !part.rows.length || !(out.caption === null || out.caption === (out.first ? "first" : out.head ? "head" : "body")) ? null : out;
}
/** How high a part is. `texts`: what every row takes without its rules, but with the space booktabs has on its side of them. */
export function partHeight({ rows, rules }: TablePart, texts: readonly number[]): number {
  const [top] = rules, end = rules[rows.length];
  if (!rows.length) return top ? top.over + top.width + top.under : 0;
  return (top ? top.over + top.width : 0) + rows.reduce((sum, r, i) => sum + texts[r] + (i ? rules[i]?.width ?? 0 : 0), 0) + (end ? end.width + end.under : 0);
}

/** A piece no page ends in. `rows`: of the body, `lead`: from its top to its first row; `closes`: the part under all rows. `tail`: nothing but the second half of the last
 *  \hline, which TeX may leave to the next page. `opens`: what is above it when it opens a page, `headed`: the head is it. */
export type TablePiece = { rows: number[]; lead: number; height: number; depth: number; penalty: number; opens: number; headed: boolean; closes?: true; tail?: true };
/** No page ends above a rule of booktabs, only under it: it stays with the row above it. Those that go over some columns only are drawn with the row under them. */
export const keptAbove = (rule: TableRule | null | undefined) => !!rule && !rule.open && rule.width > .4;
const NEVER = 10000, HLINE = -51, TOPSKIP = 12, DEPTH = 4.35, RISE = 10.15;
/** `caption`: what the caption takes above the table. */
export function longPieces(table: LongTable, texts: readonly number[], caption: number): TablePiece[] {
  const { body } = table, begin = table.first ?? table.head, end = table.last ?? table.foot, out: TablePiece[] = [], head = table.head ? partHeight(table.head, texts) + (table.caption === "head" ? caption : 0) : 0;
  const under = (i: number) => { const rule = body.rules[i + 1]; return rule?.open || keptAbove(rule) || rule && i === body.rows.length - 1 ? rule!.width : 0; }, low = (rule: unknown) => rule ? 0 : DEPTH;
  if (begin) out.push({ rows: [], lead: 0, height: (table.caption ? caption : 0) + partHeight(begin, texts), depth: low(begin.rules[begin.rows.length]), penalty: 0, opens: 0, headed: false });
  body.rows.forEach((r, i) => {
    const rule = body.rules[i], first = !out.length, above = first && table.caption ? caption : 0, kept = !!i && keptAbove(rule), lead = above + (rule && !kept && (!i || !rule.open) ? (i ? 0 : rule.over) + rule.width : 0);
    // Under a head the second half of an \hline covers its last rule; on an empty page it stands on \topskip, as the letters of a row without one do.
    // The space under a rule of booktabs is lost on top of a page, but not under a head.
    out.push({ rows: [r], lead, height: lead + texts[r] + under(i), depth: low(under(i)), penalty: first ? 0 : !i ? NEVER : rule?.open ? HLINE : 0, opens: head || (i || first ? TOPSKIP - (rule && !kept && !above ? lead : RISE) - (kept ? rule!.under : 0) : 0), headed: !!head });
  });
  const open = !!body.rules[body.rows.length]?.open;
  if (end) out.push({ rows: [], lead: 0, height: partHeight(end, texts), depth: low(end.rules[end.rows.length]), penalty: open ? HLINE : NEVER, opens: head && end === table.last ? head : TOPSKIP, headed: !!head && end === table.last, closes: true });
  else if (open) out.push({ rows: [], lead: 0, height: 0, depth: 0, penalty: HLINE, opens: TOPSKIP, headed: false, tail: true });
  return out;
}

/** How many times \resizebox, \scalebox or \adjustbox makes a table bigger. "before": the source up to its \begin, without comments; "natural": its own width, pt; "room": the width of the text;
 *  "length": a length of the source in pt, null when it is not plain. 1: it keeps its own size. What cannot be told stays at least inside the text. */
export function scaleOf(before: string, natural: number, room: number, length: (text: string) => number | null): number {
  const wrap = [...before.matchAll(/\\(resizebox\*?|scalebox|adjustbox)\s*\{([^{}]*)\}(\s*\{([^{}]*)\})?/gu)].pop(), fit = Math.min(1, room / natural);
  if (!wrap || !(natural > 0)) return 1;
  const [, name, first, , second] = wrap, times = (text: string) => { const n = Number(text.trim().replace(",", ".")); return text.trim() && n > 0 && n < 20 ? n : null; };
  let to: number | null = null, by: number | null = null, most = false;
  if (name === "scalebox") by = times(first);
  else if (name === "adjustbox") {
    const key = /(?:^|,)\s*(max width|width|scale)\s*=\s*([^,]*)/u.exec(first);
    if (key && !/height/u.test(first)) { if (key[1] === "scale") by = times(key[2]); else { to = length(key[2]); most = key[1] === "max width"; } }
  } else if (second?.trim() === "!") to = length(first);
  return by ?? (to ? most ? Math.min(1, to / natural) : to / natural : fit);
}
