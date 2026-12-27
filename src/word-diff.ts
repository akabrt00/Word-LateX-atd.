// The places in which two canonical texts of a block differ. One edit may change several distant places (a format or a
// list over more paragraphs); what stands between them is unchanged and must keep the spelling its author gave it.
export type Hunk = { from: number; to: number; insert: string; at: number };

/** White space after a line end is one token: it separates paragraphs and items, never a part of it. */
const TOKEN = /\n[ \n]*|\\[A-Za-z@]+|[\p{L}\p{N}]+|[\s\S]/gu;
/** More changed tokens than this are not worth the time; the caller then compares line by line, or not at all. */
const LIMIT = 1500;

/** Myers' shortest edit of token lists as pairs of equal ranges [a, b, length], or null over the limit. */
function equalRuns(a: string[], b: string[]): [number, number, number][] | null {
  const n = a.length, m = b.length, max = Math.min(n + m, LIMIT), size = 2 * max + 3, mid = max + 1;
  const reach = new Int32Array(size), trace: Int32Array[] = [];
  let depth = -1;
  search: for (let d = 0; d <= max; d++) {
    trace.push(reach.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && reach[mid + k - 1] < reach[mid + k + 1]) ? reach[mid + k + 1] : reach[mid + k - 1] + 1;
      while (x < n && x - k < m && a[x] === b[x - k]) x++;
      reach[mid + k] = x;
      if (x >= n && x - k >= m) { depth = d; break search; }
    }
  }
  if (depth < 0) return null;
  const runs: [number, number, number][] = [];
  let x = n, y = m;
  for (let d = depth; d >= 0; d--) {
    // trace[d] holds the diagonals -d-1 … d+1 as they were before step d.
    const was = (k: number) => trace[d][k + d + 1], k = x - y;
    const down = k === -d || (k !== d && was(k - 1) < was(k + 1));
    const px = d ? down ? was(k + 1) : was(k - 1) : 0, start = d ? down ? px : px + 1 : 0;
    if (x > start) runs.push([start, start - k, x - start]);
    x = px; y = d ? px - (down ? k + 1 : k - 1) : 0;
  }
  return runs.reverse();
}

function tokenHunks(before: string, after: string): Hunk[] | null {
  const a = before.match(TOKEN) ?? [], b = after.match(TOKEN) ?? [], runs = equalRuns(a, b);
  if (!runs) return null;
  const places = (tokens: string[]) => { const out = [0]; for (const t of tokens) out.push(out[out.length - 1] + t.length); return out; };
  const pa = places(a), pb = places(b), out: Hunk[] = [];
  let x = 0, y = 0;
  for (const [i, j, length] of [...runs, [a.length, b.length, 0] as [number, number, number]]) {
    if (i > x || j > y) out.push({ from: pa[x], to: pa[i], insert: after.slice(pb[y], pb[j]), at: pb[y] });
    x = i + length; y = j + length;
  }
  return out;
}

/** The changed places of `before` in order; `at` is where `insert` stands in `after`. Null: too different to tell. */
export function hunks(before: string, after: string): Hunk[] | null {
  let start = 0, end = before.length, other = after.length;
  while (start < end && start < other && before[start] === after[start]) start++;
  while (end > start && other > start && before[end - 1] === after[other - 1]) { end--; other--; }
  // Never from the middle of the white space between paragraphs or of a surrogate pair.
  const inside = (i: number) => /[\n \ud800-\udbff]/u.test(before[i - 1] ?? "") || /^[\udc00-\udfff]/u.test(before[i] ?? "");
  while (start > 0 && inside(start)) start--;
  while (end < before.length && (/[\n \udc00-\udfff]/u.test(before[end]))) { end++; other++; }
  const a = before.slice(start, end), b = after.slice(start, other);
  if (a === b) return [];
  if (!a || !b) return [{ from: start, to: end, insert: b, at: start }];
  const move = (list: Hunk[], by: number, to: number) => list.map(h => ({ ...h, from: h.from + by, to: h.to + by, at: h.at + to }));
  const found = tokenHunks(a, b);
  if (found) return move(found, start, start);
  const left = a.split(/(?<=\n)/u), right = b.split(/(?<=\n)/u), out: Hunk[] = [];
  if (left.length !== right.length) return null;
  let x = start, y = start;
  for (let i = 0; i < left.length; x += left[i].length, y += right[i].length, i++) {
    if (left[i] === right[i]) continue;
    out.push(...move(tokenHunks(left[i], right[i]) ?? [{ from: 0, to: left[i].length, insert: right[i], at: 0 }], x, y));
  }
  return out;
}
