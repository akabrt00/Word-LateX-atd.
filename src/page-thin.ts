// WORD-WYSIWYG-001. The fonts of KaTeX are drawn heavier than the ones TeX prints (its digits have a quarter more ink than those
// of Latin Modern), so formulas looked bold beside the text. The page that looks like the PDF draws them with a thinner copy:
// every outline is moved inwards by a few thousandths of the size, the widths of the letters stay, so no line breaks elsewhere.

type Point = { x: number; y: number; on: boolean };
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** One closed outline moved by `by` along its normals; TrueType has the ink on the right of the way. */
function moved(points: readonly Point[], by: number): Point[] {
  const n = points.length;
  // Two points in one place have no direction: the next different one says it.
  const way = (from: number, step: 1 | -1): [number, number] | null => {
    for (let k = 1; k < n; k++) {
      const p = points[(from + step * k + n * k) % n], x = (p.x - points[from].x) * step, y = (p.y - points[from].y) * step, long = Math.hypot(x, y);
      if (long) return [x / long, y / long];
    }
    return null;
  };
  return points.map((p, i) => {
    const a = way(i, -1), b = way(i, 1);
    if (!a || !b) return p;
    const d = 1 + a[0] * b[0] + a[1] * b[1];
    // The right side of the way is where the ink is; a sharp corner would run away.
    const x = a[1] + b[1], y = -a[0] - b[0], scale = by / Math.max(d, .5);
    return { ...p, x: Math.round(p.x + x * scale), y: Math.round(p.y + y * scale) };
  });
}
function thinGlyph(glyph: Uint8Array, by: number): Uint8Array {
  const v = view(glyph), contours = v.getInt16(0);
  // A letter made of others (an accent over a letter) takes them as they are.
  if (contours <= 0) return glyph;
  const ends = Array.from({ length: contours }, (_, i) => v.getUint16(10 + 2 * i)), count = ends[contours - 1] + 1, flags: number[] = [];
  let at = 12 + 2 * contours + v.getUint16(10 + 2 * contours);
  while (flags.length < count) { const flag = glyph[at++]; flags.push(flag); if (flag & 8) for (let n = glyph[at++]; n; n--) flags.push(flag); }
  const read = (short: number, same: number) => { let value = 0; return flags.map(f => { if (f & short) value += f & same ? glyph[at++] : -glyph[at++]; else if (!(f & same)) { value += v.getInt16(at); at += 2; } return value; }); };
  const xs = read(2, 16), ys = read(4, 32), points: Point[] = [];
  ends.forEach((end, i) => points.push(...moved(Array.from({ length: end + 1 - (i ? ends[i - 1] + 1 : 0) }, (_, k) => { const j = (i ? ends[i - 1] + 1 : 0) + k; return { x: xs[j], y: ys[j], on: !!(flags[j] & 1) }; }), by)));
  // Without the instructions, which would pull the points back to the old places.
  const out = new Uint8Array(12 + 2 * contours + 5 * count), o = view(out), x = points.map(p => p.x), y = points.map(p => p.y);
  out.set(glyph.subarray(0, 10 + 2 * contours));
  [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)].forEach((value, i) => o.setInt16(2 + 2 * i, value));
  let to = 12 + 2 * contours;
  for (const p of points) out[to++] = p.on ? 1 : 0;
  for (const axis of [x, y]) axis.forEach((value, i) => { o.setInt16(to, value - (i ? axis[i - 1] : 0)); to += 2; });
  return out;
}
/** A TrueType font with every outline `by` units (of 1000 in the size) thinner on each side, without hints. */
export function thinFont(font: ArrayBuffer, by: number): ArrayBuffer {
  const all = new Uint8Array(font), v = view(all), tables = new Map<string, Uint8Array>();
  for (let i = 0; i < v.getUint16(4); i++) { const at = 12 + 16 * i; tables.set(String.fromCharCode(...all.subarray(at, at + 4)), all.slice(v.getUint32(at + 8), v.getUint32(at + 8) + v.getUint32(at + 12))); }
  const head = tables.get("head"), glyf = tables.get("glyf"), loca = tables.get("loca"), maxp = tables.get("maxp");
  if (!head || !glyf || !loca || !maxp) return font;
  const long = view(head).getInt16(50), count = view(maxp).getUint16(4), units = view(head).getUint16(18), place = (i: number) => long ? view(loca).getUint32(4 * i) : 2 * view(loca).getUint16(2 * i);
  const glyphs = Array.from({ length: count }, (_, i) => place(i) === place(i + 1) ? new Uint8Array(0) : thinGlyph(glyf.subarray(place(i), place(i + 1)), by * units / 1000));
  const padded = (length: number) => length + 3 & ~3, starts = new Uint8Array(4 * (count + 1)), body = new Uint8Array(glyphs.reduce((sum, g) => sum + padded(g.length), 0));
  let to = 0;
  glyphs.forEach((g, i) => { view(starts).setUint32(4 * i, to); body.set(g, to); to += padded(g.length); });
  view(starts).setUint32(4 * count, to);
  view(head).setInt16(50, 1);
  for (const name of ["fpgm", "prep", "cvt ", "hdmx", "VDMX", "LTSH", "DSIG"]) tables.delete(name);
  // gasp: grey at every size, never fitted to the grid.
  tables.set("glyf", body); tables.set("loca", starts); tables.set("gasp", new Uint8Array([0, 1, 0, 1, 0xff, 0xff, 0, 10]));
  const names = [...tables.keys()].sort(), first = 12 + 16 * names.length, power = Math.floor(Math.log2(names.length)), out = new Uint8Array(names.reduce((sum, name) => sum + padded(tables.get(name)!.length), first)), o = view(out);
  o.setUint32(0, 0x10000); [names.length, 16 << power, power, 16 * names.length - (16 << power)].forEach((value, i) => o.setUint16(4 + 2 * i, value));
  let at = first;
  names.forEach((name, i) => {
    const table = tables.get(name)!, entry = 12 + 16 * i;
    out.set([...name].map(c => c.charCodeAt(0)), entry); out.set(table, at);
    let sum = 0;
    for (let k = at; k < at + table.length; k += 4) sum = sum + o.getUint32(k) >>> 0;
    [sum, at, table.length].forEach((value, k) => o.setUint32(entry + 4 + 4 * k, value));
    at += padded(table.length);
  });
  return out.buffer;
}
