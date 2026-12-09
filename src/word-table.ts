// WORD-TABLE-001: what the table tools change. Pure functions on the table model; word-objects.ts writes the LaTeX.
// WORD-TABLE-002: merged cells (of one row) and the alignment of one merged cell.
import { MAX_COLUMNS, MAX_ROWS, type Align, type TableObject } from "./word-objects.ts";

const columnsOf = (t: TableObject) => t.rows[0].length;
const boldOf = (t: TableObject) => t.bold ?? t.rows.map(r => r.map(() => false));
const alignOf = (t: TableObject): Align[] => t.align ?? t.rows[0].map(() => "l");
const spanOf = (t: TableObject) => t.span ?? t.rows.map(r => r.map(() => 1));
const ownOf = (t: TableObject): (Align | null)[][] => t.cellAlign ?? t.rows.map(r => r.map(() => null));
const put = <T>(list: T[], at: number, item: T) => [...list.slice(0, at), item, ...list.slice(at)];
const drop = <T>(list: T[], at: number) => list.filter((_, i) => i !== at);

/** Default values are not kept in the model, so an unchanged table stays the same source line. */
function tidy(t: TableObject): TableObject {
  const { align, span, ...more } = t;
  let { bold, cellAlign, ...rest } = more;
  const columns = rest.rows[0].length, columnAlign = (c: number) => align?.[c] ?? "l";
  // A row 0 that is one merged cell over the whole table is read as a bold title, not as a header (word-objects.ts).
  if (rest.header && columns > 1 && span?.[0]?.[0] === columns) {
    rest.header = false;
    bold = (bold ?? rest.rows.map(r => r.map(() => false))).map((r, i) => i === 0 ? r.map((_, c) => c === 0) : r);
  }
  // An own alignment that is the same as that of the column is not an own one (and would not be read back).
  cellAlign = cellAlign?.map((r, i) => r.map((a, c) => a === columnAlign(c) || span?.[i]?.[c] === 0 ? null : a));
  return {
    ...rest,
    ...(align?.some(a => a !== "l") ? { align } : {}),
    ...(bold?.some((row, r) => row.some((b, c) => b && rest.rows[r][c] && !(rest.header && r === 0))) ? { bold } : {}),
    ...(span?.some(row => row.some(n => n !== 1)) ? { span } : {}),
    ...(cellAlign?.some(row => row.some(a => a !== null)) ? { cellAlign } : {}),
  };
}
/** The first cell of the merged cell that covers this place. */
export function startOf(t: TableObject, row: number, column: number): number {
  const span = t.span?.[row];
  let c = column;
  while (span && c > 0 && span[c] === 0) c--;
  return c;
}
export const spanAt = (t: TableObject, row: number, column: number) => t.span?.[row]?.[startOf(t, row, column)] ?? 1;
export const alignAt = (t: TableObject, column: number): Align => alignOf(t)[column] ?? "l";
/** How one cell is aligned: its own alignment, or that of its (first) column. */
export const cellAlignAt = (t: TableObject, row: number, column: number): Align => {
  const c = startOf(t, row, column);
  return t.cellAlign?.[row]?.[c] ?? alignAt(t, c);
};
export const boldAt = (t: TableObject, row: number, column: number) => (t.header && row === 0) || !!t.bold?.[row]?.[startOf(t, row, column)];

/** A new empty row that becomes row number `at`; never above the header. */
export function insertRow(t: TableObject, at: number): TableObject {
  if (t.rows.length >= MAX_ROWS) return t;
  const place = Math.max(at, t.header ? 1 : 0), empty = t.rows[0].map(() => "");
  return tidy({
    ...t, rows: put(t.rows, place, empty), bold: put(boldOf(t), place, empty.map(() => false)),
    span: put(spanOf(t), place, empty.map(() => 1)), cellAlign: put(ownOf(t), place, empty.map(() => null)),
  });
}
export function removeRow(t: TableObject, at: number): TableObject {
  if (t.rows.length <= 1) return t;
  return tidy({ ...t, rows: drop(t.rows, at), bold: drop(boldOf(t), at), span: drop(spanOf(t), at), cellAlign: drop(ownOf(t), at), header: t.header && at !== 0 });
}
/**
 * A new empty column that becomes column number `at`; it takes over the alignment of its left neighbour.
 * A merged cell that it falls into grows by one, like in Word.
 */
export function insertColumn(t: TableObject, at: number): TableObject {
  if (columnsOf(t) >= MAX_COLUMNS) return t;
  const span = spanOf(t), rows: string[][] = [], bold: boolean[][] = [], spans: number[][] = [], own: (Align | null)[][] = [];
  t.rows.forEach((row, r) => {
    const s = startOf(t, r, Math.min(at, columnsOf(t) - 1)), inside = at < columnsOf(t) && s < at;
    const grown = span[r].map((n, c) => inside && c === s ? n + 1 : n);
    rows.push(put(row, at, inside ? "" : t.header && r === 0 ? `Sloupec ${columnsOf(t) + 1}` : ""));
    bold.push(put(boldOf(t)[r], at, false));
    spans.push(put(grown, at, inside ? 0 : 1));
    own.push(put(ownOf(t)[r], at, null));
  });
  return tidy({ ...t, rows, bold, span: spans, cellAlign: own, align: put(alignOf(t), at, alignAt(t, Math.max(0, at - 1))) });
}
/** Removes a column; a merged cell over it gets narrower and keeps its text and how it looked. */
export function removeColumn(t: TableObject, at: number): TableObject {
  if (columnsOf(t) <= 1) return t;
  const align = alignOf(t), rows: string[][] = [], bold: boolean[][] = [], spans: number[][] = [], own: (Align | null)[][] = [];
  t.rows.forEach((row, r) => {
    const text = [...row], b = [...boldOf(t)[r]], span = [...spanOf(t)[r]], a = [...ownOf(t)[r]];
    const s = startOf(t, r, at);
    if (s < at) span[s]--;
    else if (span[at] > 1) {
      // The first cell of a merged cell goes: the next one takes over its text, look and the rest of the width.
      const look = a[at] ?? align[at];
      text[at + 1] = text[at]; b[at + 1] = b[at]; span[at + 1] = span[at] - 1;
      a[at + 1] = look === align[at + 1] ? null : look;
    }
    rows.push(drop(text, at)); bold.push(drop(b, at)); spans.push(drop(span, at)); own.push(drop(a, at));
  });
  return tidy({ ...t, rows, bold, span: spans, cellAlign: own, align: drop(align, at) });
}
export function setAlign(t: TableObject, column: number, align: Align): TableObject {
  // A cell of its own alignment that is not merged follows its column again.
  const own = ownOf(t).map((row, r) => row.map((a, c) => c === column && spanOf(t)[r][c] === 1 ? null : a));
  return tidy({ ...t, align: alignOf(t).map((a, c) => c === column ? align : a), cellAlign: own });
}
/** The alignment buttons at the caret: a merged cell is aligned on its own, any other cell aligns its column. */
export function alignHere(t: TableObject, row: number, column: number, align: Align): TableObject {
  const c = startOf(t, row, column);
  if (spanAt(t, row, c) === 1) return setAlign(t, c, align);
  const own = ownOf(t).map((r, i) => r.map((a, j) => i === row && j === c ? (align === alignAt(t, c) ? null : align) : a));
  return tidy({ ...t, cellAlign: own });
}
/** Bold for one cell. A header row is always bold and an empty cell has nothing to make bold. */
export function toggleBold(t: TableObject, row: number, column: number): TableObject {
  const c = startOf(t, row, column);
  if (!t.rows[row][c] || (t.header && row === 0)) return t;
  return tidy({ ...t, bold: boldOf(t).map((r, i) => r.map((b, j) => i === row && j === c ? !b : b)) });
}
export function toggleHeader(t: TableObject): TableObject {
  if (t.header) return tidy({ ...t, header: false, bold: t.bold && boldOf(t).map((r, i) => i === 0 ? r.map(() => false) : r) });
  // A title merged over the whole row cannot be a header: it is split first.
  if (columnsOf(t) > 1 && spanOf(t)[0][0] === columnsOf(t)) t = splitCell(t, 0, 0);
  const span = spanOf(t)[0];
  return tidy({ ...t, header: true, rows: [t.rows[0].map((c, j) => c || span[j] === 0 ? c : `Sloupec ${j + 1}`), ...t.rows.slice(1)] });
}
/** Merges the cell at the caret with the cell on its right; their texts are joined. */
export function mergeRight(t: TableObject, row: number, column: number): TableObject {
  const c = startOf(t, row, column), span = spanOf(t), n = span[row][c], next = c + n;
  if (next >= columnsOf(t)) return t;
  const m = span[row][next], text = [t.rows[row][c], t.rows[row][next]].filter(Boolean).join(" ");
  const cover = (k: number) => k > c && k < next + m;
  return tidy({
    ...t,
    rows: t.rows.map((r, i) => i !== row ? r : r.map((x, k) => k === c ? text : cover(k) ? "" : x)),
    bold: boldOf(t).map((r, i) => i !== row ? r : r.map((b, k) => k === c ? b || (!t.rows[row][c] && boldOf(t)[row][next]) : cover(k) ? false : b)),
    span: span.map((r, i) => i !== row ? r : r.map((x, k) => k === c ? n + m : cover(k) ? 0 : x)),
    cellAlign: ownOf(t).map((r, i) => i !== row ? r : r.map((a, k) => cover(k) ? null : a)),
  });
}
/** Splits a merged cell back into single cells; the text stays in the first one. */
export function splitCell(t: TableObject, row: number, column: number): TableObject {
  const c = startOf(t, row, column), n = spanAt(t, row, c);
  if (n === 1) return t;
  return tidy({
    ...t,
    // The freed cells of a header get the name a header cell gets, as an empty header cell is not allowed.
    rows: t.rows.map((r, i) => i !== row || !(t.header && row === 0) ? r : r.map((x, k) => k > c && k < c + n ? `Sloupec ${k + 1}` : x)),
    span: spanOf(t).map((r, i) => i !== row ? r : r.map((x, k) => k >= c && k < c + n ? 1 : x)),
    cellAlign: ownOf(t).map((r, i) => i !== row ? r : r.map((a, k) => k === c && a === alignAt(t, c) ? null : a)),
  });
}
