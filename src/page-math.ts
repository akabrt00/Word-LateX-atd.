// WORD-WYSIWYG-001: formulas of a text as wide as TeX sets them. KaTeX has the letters drawn for 10 pt in every size; TeX takes for
// 12 pt narrower ones and for indices wider ones, its big signs may stay at 10 pt, and it has other spaces around fractions and
// indices. The drawn formula gets the difference as spacing behind its letters (page-look.css, .pdf-fit), so a line ends where it
// does in the PDF. Widths were read from the .tfm of Latin Modern and Computer Modern, which agree in them. No layout is read here.

import type { MathBox } from "./word-math";

/** The size of .katex in page-look.css, 0.98 of the text: its letters are then as wide as those TeX has for 12 pt. */
export const EM = 12 * 0.98, SIZES = [EM, EM * 0.7, EM * 0.5];
/** What TeX has more than KaTeX for a letter in the text, in an index and in an index of an index, in 1/10000 of the size there. */
const ITALIC = "-14,198,1775|α 22,109,1463|β 5,159,1581|γ -15,110,1308|δ -25,115,1280|ϵ 22,92,1333|ζ -28,206,1613|η -39,132,1382|θ -8,116,1220|ι -10,189,1643|κυh -5,190,1678|λ -14,186,1628|μ 4,135,1462|ν 22,83,1280|ξ -25,219,1723|π -17,117,1350|ρϱ -28,177,1605|σ -25,201,1617|τ -45,180,1614|ϕ 2,154,1573|χ -11,225,1855|ψ 4,186,1741|ω 12,105,1323|ε -26,228,1746|ϑ -27,300,2199|ϖ 8,111,1319|ς 3,187,1740|φ -10,234,1929|A -41,199,1601|a 19,180,1856|B -44,125,1297|b 19,183,1861|CG -28,145,1378|c 16,201,1960|D -13,108,1351|d 36,154,1769|E -26,134,1354|e 36,149,1742|F 42,59,1326|f 22,134,1439|g -58,106,1844|HN 28,55,1197|I -37,70,1102|i -40,46,1413|J 17,45,1121|j 25,186,1964|K 18,114,1435|k -8,217,1830|L 20,17,918|l -60,160,2162|M -41,353,2381|m -38,263,1852|n 8,216,1956|OQ -44,144,1403|o 19,171,1803|P -17,166,1525|p -27,136,1367|q 19,167,1777|R -9,157,1458|r 30,115,1554|S 19,87,1277|s 11,213,1881|T -3,118,1255|t -66,103,1735|U -38,254,1799|u -10,252,2035|V -10,171,1538|v -13,343,2564|W -12,243,1961|w 25,182,1938|X -38,97,1406|x -10,251,2030|Y -24,191,1565|y 30,142,1713|Z 6,123,1394|z";
const UPRIGHT = "-4,163,1236|0123456789ao -2,90,1096|., -7,253,2048|<> -4,163,1519|/⋆ -35,149,1518|∂ 26,51,1124|ℓ -7,199,1441|ΓL -7,271,1871|Δ%#m -7,253,1765|ΘΥΨ+=&OQ -10,216,1540|Λ -6,217,1553|Ξ -10,234,1646|ΠAHNUX -6,235,1659|ΣΦΩCT -2,90,812|!:;[]il -3,127,1024|()t -4,154,1183|? -8,226,1599|B -8,244,1705|D -8,217,1547|EP -7,208,1494|F -8,253,1762|G -7,108,905|I -6,162,1229|J -10,243,1699|K -11,288,1963|M -8,235,1652|R -5,181,1342|Sbdhnpu -10,239,1672|V -13,329,2201|W -10,242,1693|Y -5,199,1447|Z -4,145,1130|cez -69,89,914|f -4,167,1262|g -3,99,865|j -5,172,1289|kqx -31,107,996|r -3,128,1035|s -5,176,1315|vy -6,240,1685|w 159,253,2048|−×÷±∓⊕⊖⊗≡⊆⊇≤≥∼≈⊂⊃≃∝ 57,90,1096|⋅∣ 102,163,1519|∗⋄∘∙↑↓∅{}∥ 187,0,0|⋯ 204,326,2472|↦≪≫←→↔⇐⇒⇔∞ 56,51,982|′ 136,217,1837|∈∋¬∪∩∧∨ 181,290,2260|△ 113,181,1625|∀∃ 91,145,1413|⌊⌋⌈⌉ 79,127,1308|⟨⟩ 170,271,2154|∇ 108,180,1572|∫";
const tableOf = (text: string) => {
  const out = new Map<string, number[]>();
  for (const item of text.split(" ")) { const at = item.indexOf("|"), values = item.slice(0, at).split(",").map(v => +v / 1e4); for (const c of item.slice(at + 1)) out.set(c, values); }
  return out;
};
const italic = tableOf(ITALIC), upright = tableOf(UPRIGHT);
/** Widths of bold letters in 1/1000 of the size: those of KaTeX, and those \mathbf has in XeLaTeX (Latin Modern Demi). */
const BOLD = tableOf("575|0123456789go/ 869.4|AVXY 818.1|B 830.6|Cw 881.9|D 755.6|E 723.6|F 904.2|G 900|HN 436.1|I 594.4|J 901.4|K 691.7|L 1091.7|M 863.9|OQ 786.1|P 862.5|R 638.9|Sbdhnpu 800|T 884.7|U 1188.9|W 702.8|Z 559|a 511.1|cz 527.1|e 351.4|fj 319.4|il.,:; 606.9|kqvxy 958.3|m% 473.6|r 453.6|s 447.2|t() 894.4|+= 383.3|- 350|! 543.1|?"), DEMI = tableOf("500|0123456789go 755.5|AVXY 711.1|B 722.2|Cw 766.7|D 655.6|E 627.8|F 786.1|G 783.3|HKN 397.2|I 516.7|J 600|L 950|M 750|OQ 683.3|P 759.7|R 555.6|Sbdhnpu 694.5|T 769.5|U 1033.3|W 611.1|Z 486.1|a 444.5|cz 466.7|e 305.6|fj 277.8|il 527.8|kqvxy 833.3|m 427.8|r 394.5|s 390.3|t");
/** The same for an index of 8 pt: \mathbf of pdfTeX, then \mathit in KaTeX and in Latin Modern; LAST…: the correction pdfTeX puts behind the last letter. */
const BOLD8 = tableOf("459|I 1159|M 595.5|a 680.6|bdhnpuS 544.4|cz 561.1|e 374.3|fj 612.5|go0123456789 340.3|il 646.5|kqvxy 1020.9|m 506.3|r 483.2|s 476.4|t 884.8|wC 922.3|AVXY 869.4|B 937.5|D 802.8|E 768.7|F 962.1|G 954.9|HN 631.3|J 956.2|K 734.8|L 920.1|OQ 835.4|P 915.3|R 852.1|T 938.6|U 1262.5|W 748.6|Z"), LASTBOLD8 = tableOf("21.3|a 120.5|f 10.3|g 7.2|k 15.2|q 23.5|R"), SLANT = tableOf("460|bcegkqv 525|J 755|D 511.1|adhop0123456789 306.7|fij 255.6|l 817.8|m 562.2|nS 421.7|r 408.9|sz 332.2|t 536.7|u 664.4|w 463.9|x 485.6|y 743.3|AHNUVXY 703.9|B 715.6|CT 678.3|EP 652.8|F 773.6|G 385.6|I 768.9|K 627.2|L 896.7|M 766.7|OQ 729.4|R 998.9|W 613.3|Z"),
  SLANT8 = tableOf("576|u 700|F 824|K 830|G 548.6|adhop0123456789 493.8|bcegkqv 329.2|fij 274.3|l 877.8|m 603.5|nS 452.6|r 438.9|sz 356.6|t 713.2|w 494.8|x 521.2|y 796.5|AHNUVXY 754.9|B 768.1|CT 809.8|D 727.4|EP 412.5|I 562.9|J 672.6|L 961.1|M 822.9|OQ 782.3|R 1070.9|W 658.3|Z"), LAST8 = tableOf("49|gB 44.6|a 19.7|bopLR 35.8|ce 66.4|d 170.5|f 53.5|hmnu 69.6|ij 64.4|k 67.5|l 58.4|q 89.5|rS 29.7|s 62.2|t 54.8|vwG 75.5|x 50.6|y 78.5|z 116.6|CM 39.6|D 81.9|E 97.4|F 121.8|HNU 126.7|I 111.2|JKZ 41.4|OQ 71.9|P 109.2|T 146.6|VW 99.6|X 152.3|Y 133.7|0123456789");
const boldWidth = (word: string, of: Map<string, number[]>) => [...word].reduce((sum, c) => sum + (of.get(c)?.[0] ?? NaN) * 10, 0);
/** Kerns between two letters of the mathematical italic, in 1/1000 of the size: before a full stop or a comma, and before a slash. */
const KERNS = new Map(([["FJPU", -109, -54], ["VWY", -163, -109], ["CNTX", -54, -27], ["HKMSZ", -54, -54], ["δνστfjr", -54, 0]] as const).flatMap(([all, point, slash]) => [...all].map(c => [c, [point, slash]] as [string, number[]])));
const BEHIND: Record<string, Record<string, number>> = { d: { Y: 54, Z: -54, f: -163, j: -109 }, "/": { Δ: -54, A: -54, M: -54, N: -54, Y: 54, Z: -54 } };
/** Big signs as a line of text has them, and brackets of the four sizes: widths in 1/1000. */
const BIG: Record<string, number> = { "∑": 1055.6, "∏": 944.5, "∐": 944.5, "∫": 666.7, "∮": 666.7, "⋃": 833.3, "⋂": 833.3, "⨁": 1111.1, "⨂": 1111.1 };
const BRACKETS: Record<string, number[]> = { "(": [458.3, 597.2, 736.1, 791.7], "[": [416.7, 472.2, 527.8, 583.3], "{": [583.3, 666.7, 750, 805.6], "⟨": [472.2, 611.1, 750, 805.6], "⌊": [472.2, 527.8, 583.3, 638.9], "⌈": [472.2, 527.8, 583.3, 638.9] };
const PAIR: Record<string, string> = { ")": "(", "]": "[", "}": "{", "⟩": "⟨", "⌋": "⌊", "⌉": "⌈" };
/** Brackets of the text, in 1/1000 of 12 pt. */
const SMALL: Record<string, number> = { "(": 380.7, "[": 271.9 };

/** What a paper sets its formulas with. Widths are in pt, `level` is 0 in the text and 1 in an index. */
export type MathFont = {
  /** The size of the big signs: 10, or that of the text with amsmath over Computer Modern. */
  big: number;
  /** pdfTeX: letters of one font are kerned, the last one has its italic correction, and the slash is a letter of the italic. */
  tex: boolean;
  /** Upright letters are those of the text: the families for both levels, and what the browser draws for one letter. */
  faces: string[]; drawn(letter: string, level: number): number;
  width(word: string, level: number): number; correction(word: string, level: number): number;
  bold?(word: string, corrected: boolean): number;
  /** The face \mathit has in the text, how wide a word of it is there and what the browser draws for one letter. */
  slant: string; slanted(word: string, corrected: boolean): number; drawnSlant(letter: string): number;
  /** A space of the text and \quad. */
  space: number; quad: number;
};
const fitted = new WeakMap<Element, MathFont>();

/** Gives the letters of one drawn formula (.katex) the widths of TeX; again only for another paper. */
export function fitFormula(katex: Element, font: MathFont) {
  if (fitted.get(katex) === font) return;
  fitted.set(katex, font);
  katex.classList.add("pdf-fit");
  const { style } = katex as HTMLElement, html = katex.querySelector(".katex-html");
  style.setProperty("--pdf-root", em(font.big / EM));
  style.setProperty("--pdf-blank", em(font.space / EM - 0.25));
  style.setProperty("--pdf-quad", em(font.quad / EM));
  font.faces.forEach((face, i) => style.setProperty("--pdf-rm" + i, `"${face}"`));
  style.setProperty("--pdf-it", `"${font.slant}"`);
  if (html) walk(html, 0, font);
}
/** The formula as KaTeX draws it, for the page without the look. */
export function unfitFormula(katex: Element) {
  if (!fitted.delete(katex)) return;
  for (const e of [katex, ...katex.querySelectorAll<HTMLElement>("[class*=pdf-],[style*=--pdf-]")] as HTMLElement[]) {
    for (const c of [...e.classList]) if (c.startsWith("pdf-") && c !== "pdf-cut") e.classList.remove(c);
    for (const p of [...e.style]) if (p.startsWith("--pdf-")) e.style.removeProperty(p);
    if (!e.getAttribute("style")) e.removeAttribute("style");
  }
}
const em = (n: number) => `${Math.round(n * 1e5) / 1e5}em`;
const put = (e: Element, more: number) => { if (Number.isFinite(more)) { e.classList.add("pdf-w"); (e as HTMLElement).style.setProperty("--pdf-w", em(more)); } };
const SKIPPED = /(?:^|\s)(?:katex-strut|pstrut|accent-body|katex-vbox|vlist-s|frac-line|mspace|hide-tail|katex-stretchy|x-arrow|katex-mathml)(?:\s|$)/u;
const isLeaf = (e: Element | null | undefined): e is Element => !!e && !e.firstElementChild && !!e.textContent;
const has = (e: Element, name: string) => e.classList.contains(name);
function walk(of: Element, level: number, font: MathFont) {
  if (has(of, "katex-sizing")) level = has(of, "size1") ? 2 : has(of, "size3") ? 1 : has(of, "size6") ? 0 : level;
  const kids = [...of.children];
  // \max in an index comes letter by letter, but TeX sets it as one word.
  if (has(of, "mop") && kids.length > 1 && kids.every(k => isLeaf(k) && /^[A-Za-z]$/u.test(k.textContent!))) { roman(kids, level, font, false); return; }
  for (const kid of kids) {
    if (SKIPPED.test(kid.className) || kid.localName === "svg") continue;
    if (kid.firstElementChild) walk(kid, level, font); else if (kid.textContent) leaf(kid, level, font);
  }
}
/** Upright letters: drawn by the font of the text, as TeX has them there; `text`: a piece of \text, not a word of the formula. */
function roman(leaves: Element[], level: number, font: MathFont, text: boolean) {
  const word = leaves.map(e => e.textContent).join(""), last = leaves[leaves.length - 1], letters = [...word];
  if (level > 1) { for (const e of leaves) put(e, letters.reduce((sum, c) => sum + (upright.get(c)?.[2] ?? 0), 0) / letters.length); return; }
  let width = 0;
  if (text) for (const part of word.split(/([ \u00a0])/u)) width += part === " " || part === "\u00a0" ? font.space * (level ? 0.7 : 1) : font.width(part, level);
  else if (!font.tex) for (const c of letters) width += font.width(c, level);
  else {
    // Signs between the letters are of other fonts, so nothing is kerned over them; the letter behind an index is.
    const parts = word.split(/([^A-Za-z]+)/u).filter(Boolean), next = last.nextElementSibling, ahead = isLeaf(next) ? next : last.nextElementSibling?.firstElementChild, after = ahead && isLeaf(ahead) && has(ahead, "mathrm") ? /^[A-Za-z]/u.exec(ahead.textContent!)?.[0] : undefined;
    parts.forEach((part, i) => {
      if (!/[A-Za-z]/u.test(part)) for (const c of part) width += font.width(c, level);
      else if (after && i === parts.length - 1) width += font.width(part + after, level) - font.width(after, level);
      else width += font.width(part, level) + font.correction(part, level);
    });
  }
  const size = level ? 8 : 12, margin = (parseFloat((last as HTMLElement).style.marginRight) || 0) * size, drawn = letters.reduce((sum, c) => sum + font.drawn(c, level), 0);
  for (const e of leaves) { e.classList.add("pdf-rm", "pdf-rm" + level); put(e, (width - drawn - margin) / letters.length / size); }
}
function leaf(e: Element, level: number, font: MathFont) {
  const text = e.textContent!, next = e.nextElementSibling;
  if (has(e, "op-symbol")) { const w = BIG[text]; if (w && has(e, "small-op")) put(e, w / 1000 * ((font.big > 10 ? font.big * [1, 2 / 3, 0.5][level] : 10) / SIZES[level] - 1)); return; }
  if (has(e, "delimsizing")) { bracket(e, text, level, font); return; }
  if (e.closest(".text")) { if (!/[^\p{L}\p{N}\s.,:;()%/+=-]/u.test(text) && !e.closest(".textbf,.textit,.texttt,.textsf")) roman([e], level, font, true); return; }
  if (has(e, "mathbf") || has(e, "mathit")) { ofText(e, has(e, "mathit") ? "mathit" : "mathbf", level, font); return; }
  if (has(e, "mathcal")) { put(e, 0.016); return; }
  if (has(e, "mathbb")) { if (!level) put(e, 0.0147); return; }
  if (has(e, "amsrm")) { if (!level) put(e, 0.0159); return; }
  if (has(e, "mathnormal")) {
    const letters = [...text], last = letters[letters.length - 1];
    let more = 0, kern = 0;
    letters.forEach((c, i) => { more += italic.get(c)?.[level] ?? NaN; kern += BEHIND[c]?.[letters[i + 1]] ?? 0; });
    // Two letters of the italic beside each other are kerned; the comma, the full stop and the slash are letters of it too.
    if (isLeaf(next)) { const c = next.textContent!; kern += has(next, "mathnormal") ? BEHIND[last]?.[c[0]] ?? 0 : c === "," || c === "." ? KERNS.get(last)?.[0] ?? 0 : c === "/" && font.tex ? KERNS.get(last)?.[1] ?? 0 : 0; }
    put(e, (more + kern / 1000 * [12 / EM, 1.085 * 8 / SIZES[1], 0][level]) / letters.length);
    return;
  }
  if (/[A-Za-z]/u.test(text)) { if (has(e, "mathrm") || has(e, "mop") || has(of(e), "mop")) roman([e], level, font, false); return; }
  let more = 0;
  for (const c of text) more += upright.get(c)?.[level] ?? NaN;
  if (font.tex && text === "/" && isLeaf(next) && has(next, "mathnormal") && !level) more += (BEHIND["/"][next.textContent![0]] ?? 0) / 1000;
  if (font.tex && text === "[") more += 0.0059;
  put(e, more / text.length);
}
/** \mathbf and \mathit are set in fonts of the text, so the letters beside each other are a word there: KaTeX puts the italic correction
 *  behind every piece of it, XeTeX behind none and pdfTeX behind the last one, unless a single letter has an index (KaTeX takes its own back there). */
function ofText(e: Element, name: "mathbf" | "mathit", level: number, font: MathFont) {
  const slant = name === "mathit", inRun = (n: Element | null): n is Element => isLeaf(n) && has(n, name);
  if (level > 1 || inRun(e.previousElementSibling)) return;
  const run = [e];
  for (let n = e.nextElementSibling; inRun(n); n = n.nextElementSibling) run.push(n);
  const word = run.map(n => n.textContent).join(""), letters = [...word], end = letters[letters.length - 1];
  const low = letters.length === 1 && !!e.nextElementSibling?.matches(".msupsub") && !!e.nextElementSibling.querySelector('.vlist>span[style*="margin-left"]');
  const last = (table: Map<string, number[]>) => font.tex && !low ? (table.get(end)?.[0] ?? 0) * 10 : 0;
  const margins = low ? 0 : run.reduce((sum, n) => sum + (parseFloat((n as HTMLElement).style.marginRight) || 0), 0);
  // Everything in the size of the drawn letters; \mathit of the text is drawn in the very font of the text (12 pt).
  const width = slant ? level ? (boldWidth(word, SLANT8) + last(LAST8)) * 8 / SIZES[1] : font.slanted(word, !low) / 12
    : level ? (boldWidth(word, font.tex ? BOLD8 : DEMI) + last(LASTBOLD8)) * 8 / SIZES[1] : (font.bold ? font.bold(word, !low) : boldWidth(word, DEMI) * 12) / EM;
  const drawn = !slant ? boldWidth(word, BOLD) : level ? boldWidth(word, SLANT) : letters.reduce((sum, c) => sum + font.drawnSlant(c), 0) / 12;
  for (const n of run) { if (slant && !level) n.classList.add("pdf-it"); put(n, (width - drawn - margins) / letters.length); }
}
const of = (e: Element) => e.parentElement!;
/** How high every piece of a formula of the text (.katex-base) is in TeX and how deep, in pt. KaTeX is right there but for the sizes of
 *  its letters (11.76 and 8.23 pt, not 12 and 8), for squares in a fraction and, where the big signs stay at 10 pt, for brackets, roots
 *  and sums. `tfm`: the accents are those of the 8-bit fonts, the bar higher and the dot lower. */
export function roomOf(tree: MathBox, big: number, tfm = false): [number, number][] {
  const out: [number, number][] = [], visit = (n: MathBox) => { if (n.classes?.includes("katex-base")) out.push(room(n, big > 10, tfm)); else n.children?.forEach(visit); };
  visit(tree);
  return out;
}
type Room = [number, number];
const drawnRoom = (n: MathBox): Room => [(n.height ?? 0) * EM, (n.depth ?? 0) * EM], AXIS = 3, STEPS = [12, 18, 24, 30];
const is = (n: MathBox, name: string) => !!n.classes?.includes(name), has2 = (n: MathBox, test: (n: MathBox) => boolean): boolean => test(n) || !!n.children?.some(c => has2(c, test));
/** Letters of an index or of a fraction `by` em above or under the line. */
const off = (size: number, by: number) => size > by * EM ? by * 12 + (size - by * EM) * 8 / SIZES[1] : size * 12 / EM;
const plainRoom = (n: MathBox): Room => { const [h, d] = drawnRoom(n), [up, down] = is(n, "mfrac") ? [0.394, 0.345] : is(n, "msupsub") ? [0.363, 0.15] : [Infinity, Infinity]; return [off(h, up), off(d, down)]; };
/** An index under an exponent has its place, whatever the letters: KaTeX moves a high one a little lower. */
const both = (scripts: MathBox): Room => {
  const [h, d] = plainRoom(scripts), low = (scripts.depth ?? 0) - 0.2472;
  return scripts.children?.[0]?.children?.[0]?.children?.[0]?.children?.filter(c => c.children?.length).length === 2 ? [h, 2.97 + (low < 0.06 ? 0 : low * EM * 8 / SIZES[1])] : [h, d];
};
/** A fraction: the exponents above its line are lower than in KaTeX, and a sum of 10 pt pushes its numerator up. */
function fraction(n: MathBox, grown: boolean): Room {
  const [h, d] = plainRoom(n), above = n.children?.find(c => is(c, "vlist-t"))?.children?.[0]?.children?.[0]?.children?.slice(-1)[0];
  if (!above) return [h, d];
  const sum = !grown && has2(above, c => is(c, "small-op")), index = sum && has2(above, c => is(c, "mop") && !!c.children?.some(s => is(s, "msupsub")));
  return [sum ? Math.max(h, index ? 15.38 : 13.6) : has2(above, c => is(c, "msupsub") && (c.height ?? 0) > 0.6) ? h - 0.47 : h, d];
}
function room(n: MathBox, grown: boolean, tfm: boolean): Room {
  const kids = n.children ?? [], plain = is(n, "mfrac") ? fraction(n, grown) : is(n, "msupsub") ? both(n) : plainRoom(n);
  if (tfm && is(n, "katex-accent")) { const dot = has2(n, c => c.text === "\u02d9"), bar = has2(n, c => c.text === "\u02c9"); return [plain[0] + (dot ? -0.45 : bar ? 0.75 : 0), plain[1]]; }
  if (is(n, "sqrt")) return grown ? drawnRoom(n) : root(n, tfm) ?? plain;
  if (is(n, "op-symbol")) return is(n, "small-op") && !grown ? drawnRoom(n).map(v => v * 10 / EM) as Room : plain;
  if (grown && (is(n, "delimsizing") || is(n, "delimcenter"))) return drawnRoom(n);
  if (is(n, "delimsizing")) { const nth = [1, 2, 3, 4].findIndex(k => is(n, "size" + k)); return nth < 0 ? plain : fence(Math.min(3, nth + 1)); }
  if (is(n, "delimcenter")) { const nth = [1, 2, 3, 4].findIndex(k => kids.some(c => is(c, "size" + k))); return nth < 0 ? plain : fence(Math.max(1, nth)); }
  if (!kids.length || ["mfrac", "msupsub", "vlist-t", "katex-sizing", "katex-accent", "mtable"].some(name => is(n, name))) return plain;
  const [first] = kids, scripts = kids.length === 2 && is(kids[1], "msupsub") ? kids[1] : null;
  if (!scripts) return kids.map(k => room(k, grown, tfm)).reduce(([h, d], [a, b]) => [Math.max(h, a), Math.max(d, b)], [0, 0]);
  // An index stands as far from the edge of what it belongs to as before, only in letters of 8 pt.
  const [h, d] = room(first, grown, tfm), was = drawnRoom(first), sum = is(first, "op-symbol"), tall = !grown && (sum || was[0] > 9 || was[1] > 4), [up, down] = drawnRoom(scripts), [a, b] = sum ? plainRoom(scripts) : both(scripts);
  return tall ? [Math.max(h, up + h - was[0] + (sum ? 0.19 : 0)), Math.max(d, down + d - was[1] - (sum ? 0.12 : 0))] : [Math.max(h, a), Math.max(d, b)];
}
const fence = (step: number): Room => [STEPS[step] / 2 + AXIS, STEPS[step] / 2 - AXIS];
/** TeX, rule 11: the sign of a root is the first that covers what is under it, and what it has more is divided above and below. */
function root(n: MathBox, tfm: boolean): Room | null {
  let under: MathBox | undefined;
  const find = (b: MathBox): void => { if (is(b, "svg-align")) under ??= b.children?.find(c => !is(c, "pstrut")); else if (!under) b.children?.forEach(find); };
  n.children?.forEach(find);
  if (!under) return null;
  const [h, d] = room(under, false, tfm), line = 0.4, sign = STEPS.find((s, i) => s - (i ? 0 : 0.48) + line >= h + d + 2.25 * line);
  if (!sign) return null;
  const depth = sign - line, over = Math.max(1.25 * line, (1.25 * line + depth - h - d) / 2);
  return [h + over + 2 * line, Math.max(d, depth - h - over)];
}
function bracket(e: Element, text: string, level: number, font: MathFont) {
  const sizes = BRACKETS[PAIR[text] ?? text], nth = Number(/\bsize([1-4])\b/u.exec(e.className)?.[1]) - 1, around = has(of(e), "delimcenter") ? of(of(e)) : null;
  if (!sizes || !(nth >= 0)) return;
  // The index of TeX stands lower than that of KaTeX: around letters with indices \left( is still the bracket of the text.
  const small = SMALL[PAIR[text] ?? text];
  if (around && !nth && !level && small && !around.querySelector(".mfrac,.sqrt,.accent,.op-symbol,.minner,.msupsub .msupsub,.overline,.mtable")) { e.classList.add("pdf-small"); put(e, small * 12 / EM / 1000 - (text === "(" || text === ")" ? 0.3889 : 0.2778)); return; }
  // In a font of 10 pt the smallest bracket of KaTeX is too low for a fraction, and \big asks for more than each of them has.
  const own = font.big > 10 || level ? nth : around ? Math.max(1, nth) : Math.min(3, nth + 1);
  put(e, (sizes[own] * font.big / SIZES[level] - sizes[nth]) / 1000);
}
