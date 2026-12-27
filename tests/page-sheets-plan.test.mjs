// WORD-WYSIWYG-001, part 3: places of the lines on the sheets, numbers of the pages, what holds of the last PDF.
import test from "node:test";
import assert from "node:assert/strict";
import { arrange } from "../src/page-flow.ts";
import { carryStarts, muteAbove, numberedFloats, openingOf, pagesOf, partners, placeRows, PX, sameNames, sameText, settleRows, squeeze, untouched } from "../src/page-sheets-plan.ts";

const PAGE = { height: 845.047, top: 72.27, textHeight: 654.413 }, NOTE = { above: 20, line: 12, rise: 9, rule: 12 }, GRID = 64, SPACE = 18;
const line = (more = {}) => ({ kind: "line", before: 0, height: 14.5, tall: 14.5 * PX, rise: 10.2, depth: 4.3, ...more });
const heading = (more = {}) => ({ kind: "heading", before: 30, height: 22, tall: 22 * PX, rise: 15, depth: 7, ascent: 12, ...more });
const lines = n => Array.from({ length: n }, () => line());
const place = (rows, starts, nudge = 0) => placeRows(rows, starts, PAGE, NOTE, GRID, SPACE, nudge);
const near = (a, b, by = .05) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test("a page of the list of literature is loose when the text above it has changed since the last chapter", () => {
  const entry = (text, more = {}) => ({ text, size: "1|0", ...more }), was = [entry("a"), entry("b", { forced: true }), entry("c"), entry("", { size: "bibliography" })], at = now => untouched(was, now, now.length - 1);
  const [a, b, c, list] = was;
  assert.equal(at([a, b, c, list]), true);
  // Before the chapter, and a text of as many lines as before: nothing under it moves.
  assert.equal(at([entry("other"), entry("new"), b, c, list]), true);
  assert.equal(at([a, b, entry("cx"), list]), true);
  for (const now of [[a, b, c, entry("new"), list], [a, b, list], [a, b, { ...c, size: "2|0" }, list], [a, { ...b, forced: false }, c, list], [a, b, c, { ...list, size: "other" }]]) assert.equal(at(now), false);
  assert.equal(untouched([c, list], [c, list], 1), true);
  assert.equal(untouched([c, list], [entry("new"), c, list], 2), false);
  // Its page is known, but the text above it goes on to a page of its own.
  const rows = n => [...lines(n), { kind: "box", before: 0, height: PAGE.textHeight, tall: PAGE.height * PX, whole: true }], starts = (n, loose) => arrange(rows(n).map((r, i) => i === n && loose ? { ...r, loose } : r), PAGE.textHeight, new Map([[0, 7], [n, 8]])).starts;
  assert.deepEqual(starts(50, false), [0, 50]);
  assert.deepEqual(starts(50, true), [0, 45, 50]);
  assert.deepEqual(starts(40, true), [0, 40]);
});

test("the first baseline of a sheet stands \\topskip under the top of the text", () => {
  const { tops, sheets } = place(lines(4), [0]);
  near(tops[0] + 10.2 * PX, (PAGE.top + 12) * PX);
  assert.equal(sheets.length, 1);
  near(sheets[0].height, PAGE.height * PX);
});

test("a line that opens a sheet gets the distance to it, the others keep theirs", () => {
  const { tops, sheets, gaps, height } = place(lines(10), [0, 6]);
  assert.deepEqual([...gaps.keys()], [0, 6]);
  near(sheets[1].top - sheets[0].top - sheets[0].height, SPACE);
  near(tops[6] - sheets[1].top, tops[0] - sheets[0].top);
  near(tops[7] - tops[6], 14.5 * PX);
  near(height, 2 * PAGE.height * PX + SPACE);
});

test("a picture without words opens the page when the first line of the PDF stands under it", () => {
  assert.equal(muteAbove(12, [125]), 0);                 // the caption written by hand is on top of the page, its picture on the page before
  assert.equal(muteAbove(56, [40]), 1);
  assert.equal(muteAbove(56, [40, 40]), 1); assert.equal(muteAbove(100, [40, 40]), 2);
  assert.equal(muteAbove(56, []), 0);
});

test("distances are whole parts of the grid and roundings do not add up on a page", () => {
  const rows = Array.from({ length: 40 }, () => line({ before: 1.003, tall: Math.floor(14.5 * PX * GRID) / GRID, shrink: 0 })), { tops, gaps } = place(rows, [0, 20]);
  for (const gap of gaps.values()) assert.ok(Math.abs(gap * GRID - Math.round(gap * GRID)) < 1e-6);
  near(tops[19] - tops[0], 19 * (Math.floor(14.5 * PX * GRID) / GRID + Math.floor(1.003 * PX * GRID) / GRID), 1e-6);
});

test("letters the browser puts higher are moved back on a sheet that begins with a text", () => {
  near(place(lines(3), [0], .4).tops[0] - place(lines(3), [0]).tops[0], .4, .02);
  const box = [{ kind: "box", before: 0, height: 100, tall: 100 * PX }, line()];
  near(place(box, [0], .4).tops[0], place(box, [0]).tops[0], .001);
});

test("a chapter stands where its class puts it, a picture of a whole page covers its sheet", () => {
  assert.equal(openingOf(heading({ top: 50 }), PAGE), 50);
  assert.equal(openingOf({ kind: "box", before: 0, height: 654, tall: 845 * PX, whole: true }, PAGE), -PAGE.top);
  const { tops, sheets } = place([{ kind: "box", before: 0, height: 654.4, tall: PAGE.height * PX, whole: true, bare: true }, line()], [0, 1]);
  near(tops[0], 0);
  near(sheets[0].height, PAGE.height * PX, .5);
  near(tops[1] - sheets[1].top + 10.2 * PX, (PAGE.top + 12) * PX);
});

test("a page that is too long takes from the distances as TeX does, a shorter one leaves its foot empty", () => {
  const over = r => squeeze(r, 0, r.length, PAGE);
  assert.equal(over(lines(20)), 0);
  const by = [...lines(43), line({ before: 25, shrink: 10 })];
  near(over(by), (12 + 43 * 14.5 + 25 - PAGE.textHeight) / 10, .05);
  const { tops } = place(by, [0]);
  near(tops[43] - tops[42], (14.5 + 25 - 10 * over(by)) * PX, .05);
});

test("a page that ends in a long table is not pushed together: longtable closes it with \\vss", () => {
  const rows = [...lines(43), line({ before: 25, shrink: 10 }), { kind: "box", before: 0, height: 15, tall: 15 * PX, within: 0 }];
  assert.ok(squeeze(rows, 0, 44, PAGE) === 0);
  // Where the table itself begins on the next page the text above it gives as always.
  assert.ok(squeeze([...rows.slice(0, 44), { ...rows[44], stiff: true }], 0, 44, PAGE) > .5);
});

test("a figure that TeX moved elsewhere does not crush a page", () => {
  const rows = [...lines(40), { kind: "box", before: 14, height: 300, tall: 300 * PX, shrink: 4 }, line({ before: 14, shrink: 4 })];
  assert.equal(squeeze(rows, 0, rows.length, PAGE), 0);
  const { sheets } = place(rows, [0]);
  assert.ok(sheets[0].height > PAGE.height * PX, "The sheet is longer, nothing hangs into the next one");
});

test("notes stand under the text of their sheet, at its foot where the page is closed by the author", () => {
  const rows = lines(12);
  rows[2] = line({ noteLines: 1, note: 12 }); rows[9] = line({ noteLines: 2, note: 24 }); rows[8] = line({ forced: true });
  const { tops, sheets } = place(rows, [0, 5, 8]), foot = s => s.top + (PAGE.top + PAGE.textHeight) * PX;
  assert.equal(sheets[1].notes, undefined);
  near(sheets[0].notes + NOTE.rise * PX, tops[4] + (10.2 + 20) * PX, .1);
  near(sheets[0].rule, sheets[0].notes + (NOTE.rise - NOTE.rule) * PX);
  near(sheets[2].notes + (NOTE.rise + 12) * PX, foot(sheets[2]), .1);
});

// Figures and tables where TeX put them.
const box = (height, more = {}) => ({ kind: "box", before: 14, height, tall: height * PX, depth: 0, float: { lead: 0, trail: 0 }, ...more });
const settle = (rows, at, place, starts) => settleRows(rows, arrange(rows, PAGE.textHeight, new Map(starts), at.map(row => ({ at: row, height: rows[row].height, place, free: { before: 0 } }))), PAGE, NOTE, GRID, SPACE);

test("nothing moved: the places are those of the text", () => {
  const rows = lines(60), plan = settle(rows, [], null), { tops, sheets, gaps } = place(rows, plan.sheets.map(s => s.from));
  assert.deepEqual([plan.tops, plan.sheets, plan.gaps], [tops, sheets, gaps]);
  assert.equal(plan.away.size, 0);
  assert.deepEqual(plan.order, rows.map((_, i) => i));
});

test("a float on top of the next page: the text above and under its place closes up, \\textfloatsep stands under it", () => {
  const rows = [...lines(10), box(100), ...lines(50)], { tops, sheets, away, gaps, at } = settle(rows, [10], { slot: "top", later: 1 });
  assert.deepEqual([...away], [[10, "top"]]);
  near(tops[11] - tops[9], 14.5 * PX);
  near(tops[10], sheets[1].top + PAGE.top * PX);
  const first = rows.findIndex((_, i) => i > 10 && at[i] > at[10]);
  // The first baseline under it: its height, 20 pt and \topskip.
  near(tops[first] + 10.2 * PX - tops[10], (100 + 20 + 12) * PX);
  assert.ok(!gaps.has(11), "the text behind it stands as if it had never been there");
  for (const sheet of sheets) near(sheet.height, PAGE.height * PX);
});

test("a float at the foot of the page stands under the text, the notes above it", () => {
  const rows = [...lines(10), box(100), ...lines(50)], { tops, sheets, away, order } = settle(rows, [10], { slot: "bottom", later: 0 }), last = order[sheets[0].to - 2];
  assert.equal(away.get(10), "bottom");
  assert.equal(order[sheets[0].to - 1], 10);
  // 20 pt under the lowest letters.
  assert.ok(tops[10] - tops[last] - (10.2 + 20) * PX > 0 && tops[10] - tops[last] - (10.2 + 20) * PX < 4.5 * PX);
  const noted = [...lines(10).map((l, i) => i === 3 ? { ...l, noteLines: 2, note: 24 } : l), box(100), ...lines(50)], plan = settle(noted, [10], { slot: "bottom", later: 0 });
  assert.ok(plan.sheets[0].notes < plan.tops[10], "notes " + plan.sheets[0].notes + " under the float " + plan.tops[10]);
});

test("a float at the foot of a page the author or the paper ends stands right on it, the notes above it", () => {
  const floor = s => s.top + (PAGE.top + PAGE.textHeight) * PX, noted = [...lines(10).map((l, i) => i === 3 ? { ...l, noteLines: 2, note: 24 } : l), box(100)];
  for (const rows of [[...lines(10), box(100)], [...lines(10), box(100), line({ forced: true }), ...lines(4)], [...lines(10), box(100), ...lines(4)], noted]) {
    const { tops, sheets, gaps, away } = settle(rows, [10], { slot: "bottom", later: 0 });
    assert.ok(away.has(10) || gaps.has(10), "Its card knows how far it is moved");
    near(tops[10] + 100 * PX, floor(sheets[0]), .2); near(sheets[0].height, PAGE.height * PX);
    // The baseline of the last line of the notes stands 20 pt and the depth of its letters above it.
    if (rows === noted) { const last = sheets[0].notes + (NOTE.rise + NOTE.line) * PX; assert.ok(tops[10] - last > 19 * PX && tops[10] - last < 26 * PX, "The notes are above it: " + (tops[10] - last) / PX); }
  }
});

test("a figure that waits gets no place on a page a long table goes on to", () => {
  const part = (more = {}) => ({ kind: "box", before: 0, height: 15, tall: 15 * PX, depth: 4, within: 0, penalty: -51, ...more });
  // It does not fit under the text; the table begins on the same page and goes on over the next one.
  const rows = [...lines(30), box(300), ...lines(10), part({ stiff: true, before: 12, penalty: 0 }), ...Array.from({ length: 50 }, () => part()), ...lines(60)];
  const { starts, order, moved } = arrange(rows, PAGE.textHeight, new Map(), [{ at: 30, height: 300, place: { ask: "t", kind: "figure" }, free: { before: 0 } }]);
  const page = starts.findIndex((from, k) => order.slice(from, starts[k + 1]).includes(30)), own = order.slice(starts[page], starts[page + 1]).filter(i => i !== 30);
  assert.equal(moved.get(30), "top");
  assert.ok(starts.some(from => rows[order[from]].within !== undefined && !rows[order[from]].stiff), "a page begins inside the table");
  assert.equal(rows[own[0]].within, undefined, "its page begins with row " + own[0]);
});

test("the notes of a page closed by the author stand at its foot, also when a figure opens the next one", () => {
  const rows = [...lines(10).map((l, i) => i === 3 ? { ...l, noteLines: 2, note: 24 } : l), line({ forced: true }), box(100), ...lines(20)];
  const { sheets, away } = settle(rows, [11], { slot: "top", later: 0 }, [[0, 1], [10, 2]]);
  assert.equal(away.get(11), "top");
  near(sheets[0].notes + (NOTE.rise + NOTE.line) * PX, sheets[0].top + (PAGE.top + PAGE.textHeight) * PX, 6);
});

test("a page of floats: the free place is shared as \\@fptop and \\@fpsep share it", () => {
  const rows = [...lines(10), box(100), box(200), ...lines(50)], { tops, sheets } = settle(rows, [10, 11], { slot: "page", later: 1 });
  const free = (PAGE.textHeight - 300 - 10) / 4, on = sheets.find(s => s.to - s.from === 2);
  near(tops[10], on.top + (PAGE.top + free) * PX, .1);
  near(tops[11] - tops[10], (100 + 10 + 2 * free) * PX, .1);
});

test("a chapter puts out the floats that wait on pages of their own: the notes before them stand at the foot of the page", () => {
  const noted = lines(10).map((l, i) => i === 3 ? { ...l, noteLines: 1, note: 12 } : l), foot = s => s.notes + NOTE.rise * PX - s.top - (PAGE.top + PAGE.textHeight) * PX;
  for (const [next, ended] of [[line({ forced: true }), true], [line(), false], [null, true]]) {
    const rows = [...noted, box(300), ...next ? [next, ...lines(8)] : []], { sheets } = settle(rows, [10], { slot: "page", later: 1 }, next ? [[0, 1], [11, 3]] : undefined);
    assert.equal(sheets[1].to - sheets[1].from, 1, "a page of the float only");
    if (ended) near(foot(sheets[0]), 0, .1); else assert.ok(foot(sheets[0]) < -300 * PX, "The page was only full: " + foot(sheets[0]));
  }
});

test("a head of a long table stands above the rows that open its next page", () => {
  const rows = [...lines(10), ...Array.from({ length: 60 }, () => ({ kind: "box", before: 0, height: 15, tall: 15 * PX, depth: 0, head: 15.4 }))], { tops, sheets } = settle(rows, [], null);
  assert.ok(sheets.length > 1);
  near(tops[sheets[1].from], sheets[1].top + (PAGE.top + 15.4) * PX);
});

test("before a compile the front pages are three, then the sheets are counted", () => {
  const front = { kind: "box", before: 0, height: 20, tall: 20, bare: true, forced: true }, rows = [front, front, front, ...lines(9)];
  assert.deepEqual(pagesOf(rows, [0, 1, 2, 3, 7], new Map(), null), { pages: [1, 2, 3, 4, 5], total: 5 });
});

test("numbers of the PDF win while the starts stand next to each other in it", () => {
  const rows = lines(20), known = new Map([[0, { page: 1, order: 0 }], [5, { page: 2, order: 1 }], [9, { page: 4, order: 2 }]]);
  // Page 3 has nothing but moved figures: no sheet, but it counts.
  assert.deepEqual(pagesOf(rows, [0, 5, 9], known, 5), { pages: [1, 2, 4], total: 5 });
  // A new page in front: nobody knows, so they are counted.
  assert.deepEqual(pagesOf(rows, [0, 3, 5, 9], known, 4).pages, [1, 2, 3, 5]);
  // The last sheets are not known: the total is theirs.
  assert.equal(pagesOf(rows, [0, 5, 9, 12, 15], known, 4).total, 6);
});

const entry = (text, size = "3|0", forced = false) => ({ text, size, forced });
test("paragraphs find themselves after an edit, also a changed one between two that stayed", () => {
  assert.deepEqual([...partners([entry("a"), entry("b"), entry("c")], [entry("a"), entry("bx"), entry("c")])], [0, 1, 2]);
  assert.deepEqual([...partners([entry("a"), entry("b"), entry("c")], [entry("a"), entry("new"), entry("b"), entry("c")])], [0, 2, 3]);
  assert.deepEqual([...partners([entry("a"), entry("b"), entry("c")], [entry("a"), entry("c")])], [0, -1, 1]);
});

test("a known start holds until something above it takes another place, and again from the next chapter", () => {
  const was = [entry("A", "1|0", true), entry("b"), entry("c"), entry("d"), entry("E", "1|0", true), entry("f"), entry("g")];
  const starts = [{ page: 1, order: 0, entry: 0, line: 0 }, { page: 2, order: 1, entry: 2, line: 1 }, { page: 3, order: 2, entry: 4, line: 0 }, { page: 4, order: 3, entry: 6, line: 2 }];
  const pages = now => carryStarts(starts, was, now).map(s => `${s.page}:${s.entry}.${s.line}`);
  assert.deepEqual(pages(was), ["1:0.0", "2:2.1", "3:4.0", "4:6.2"]);
  const same = was.map(e => ({ ...e })); same[1] = entry("b with a word");
  assert.deepEqual(pages(same), ["1:0.0", "2:2.1", "3:4.0", "4:6.2"], "as many lines as before");
  const longer = was.map(e => ({ ...e })); longer[1] = entry("b with many words", "4|0");
  assert.deepEqual(pages(longer), ["1:0.0", "3:4.0", "4:6.2"], "up to the next chapter");
  assert.deepEqual(pages([...was.slice(0, 5), entry("new"), ...was.slice(5)]), ["1:0.0", "2:2.1", "3:4.0"]);
  assert.deepEqual(pages([...was.slice(0, 6), entry("changed", "9|0")]).includes("4:6.2"), false, "a changed paragraph has no line of the PDF");
});

test("a PDF of an older text is told from the one of this text", () => {
  const flow = ["První odstavec práce má několik slov a čísla 12.", "Druhý odstavec se vzorcem\nza kterým text pokračuje dál.", "krátké", "Třetí odstavec, který nikdo neměnil."];
  const pdf = ["První odstavec práce má ně-", "kolik slov a čísla 12.", "Druhý odstavec se vzorcem x = y", "za kterým text pokračuje dál.", "Třetí odstavec, který nikdo neměnil.", "7"];
  assert.equal(sameText(pdf, flow), true);
  assert.equal(sameText(pdf, [flow[0], "Úplně jiný druhý odstavec práce.", "Také třetí je napsaný znovu."]), false);
});
test("a tall fraction in a line does not make the PDF older", () => {
  // Its upper half is a line of the PDF between the two the words go over, and so is the lower half of the one above it.
  const flow = ["Pro nehmotnou pružinu a malé výchylky platí jednoduchý vztah \n je vlastní úhlová frekvence soustavy.", "Při větším tlumení se perioda prodlužuje a výsledná hodnota se liší, protože \n platí jen přibližně."];
  const pdf = ["Pro nehmotnou pružinu a malé výchylky platí jedno-", "k", "duchý vztah ω = je vlastní úhlová frekvence soustavy.", "m", "Při větším tlumení se perioda prodlužuje a výsledná hodnota se liší, pro-", "k", "tože ω = platí jen přibližně.", "m"];
  assert.equal(sameText(pdf, flow), true);
  assert.equal(sameText(pdf.map(l => l.replace("duchý", "duchá").replace("tože", "že")), flow), false, "other words are another text");
  assert.equal(sameText([pdf[0], "Celý řádek textu, který v práci není.", ...pdf.slice(2, 5), "Druhý takový řádek textu.", ...pdf.slice(6)], flow), false, "a line of words between them is no part of a formula");
});

// ---- found by the tests of WORD-WYSIWYG-001 ----
test("a chapter that is no chapter any more loses its page, one that becomes one keeps it", () => {
  const was = [entry("A", "1|0", true), entry("b"), entry("Metodika", "1|0", true), entry("c"), entry("d")];
  const starts = [{ page: 1, order: 0, entry: 0, line: 0 }, { page: 2, order: 1, entry: 2, line: 0 }, { page: 3, order: 2, entry: 4, line: 0 }];
  const pages = (from, now) => carryStarts(starts, from, now).map(s => s.page);
  const lower = was.map(e => ({ ...e })); lower[2] = entry("Metodika", "1|0", false);
  assert.deepEqual(pages(was, lower), [1], "the text goes on, and what stood below moves");
  const plain = was.map(e => ({ ...e, forced: false }));
  assert.deepEqual(pages(plain, was), [1, 2, 3], "a break where a page began anyway moves nothing");
});

test("pages nobody found on the Word page do not stop the counting by the PDF", () => {
  const rows = Array.from({ length: 6 }, () => ({ height: 14.5, tall: 19.26, before: 0, kind: "line" })), at = (...list) => new Map(list.map(([row, page, order]) => [row, { page, order }]));
  // Contents and lists on the pages 5 to 8 have no place here: the text goes on with page 9.
  assert.deepEqual(pagesOf(rows, [0, 2, 4], at([0, 4, 0], [2, 9, 1], [4, 10, 2]), 12, 3), { pages: [4, 9, 10], total: 12 });
  // The one before the last was dropped by an edit: counted.
  assert.deepEqual(pagesOf(rows, [0, 2, 4], at([0, 4, 0], [4, 10, 2]), 12, 3).pages, [4, 5, 6]);
  // The first page is not known, the second is.
  assert.deepEqual(pagesOf(rows, [0, 2], at([2, 3, 0]), 5, 1), { pages: [1, 3], total: 5 });
});

test("a renamed heading, title or author is not in the PDF, however little it is", () => {
  const pdf = ["Měření průhybu nosníku", "Jana Nováková", "Obsah", "1 Teoretická východiska . . . . 7", "2.1 Každý z respondentů a shoda s teoretickým", "předpokladem . . . . 11", "A Dotazník 40", "Teoretická východiska se opírají o tři zdroje."];
  const heads = ["Teoretická východiska", "Každý z respondentů a shoda s teoretickým předpokladem", "Dotazník"], titles = ["Měření průhybu nosníku", "Jana Nováková"];
  assert.equal(sameNames(pdf, heads, titles), true);
  assert.equal(sameNames(pdf, ["Teoretická východiska a cíle", ...heads.slice(1)], titles), false);
  assert.equal(sameNames(pdf, ["Teoretická", ...heads.slice(1)], titles), false, "a shorter one is another one");
  assert.equal(sameNames(pdf, heads, ["Měření průhybu desky", titles[1]]), false);
  assert.equal(sameNames(pdf, heads, [titles[0], "Karolína Nováková"]), false);
  assert.equal(sameNames(pdf, [...heads, "Energie\n a hmota"], titles), true, "a formula in a heading decides nothing");
});

const float = (kind, caption = "\\caption{Popisek}") => `\\begin{${kind}}\n${caption}\n\\end{${kind}}`;
test("figures and tables that take a number", () => {
  assert.deepEqual(numberedFloats(float("figure")), ["figure"]);
  assert.deepEqual(numberedFloats(float("table*", "\\caption[krátký]{Popisek}")), ["table"]);
  assert.deepEqual(numberedFloats(float("figure", "\\caption*{Bez čísla}")), []);
  assert.deepEqual(numberedFloats("\\begin{figure}\\begin{subfigure}{3cm}\\caption{a}\\end{subfigure}\\begin{subfigure}{3cm}\\caption{b}\\end{subfigure}\\caption{Celek}\\end{figure}"), ["figure"]);
  assert.deepEqual(numberedFloats("\\begin{figure}\\subfloat[a]{x}\\end{figure}"), []);
  assert.deepEqual(numberedFloats("\\begin{figure}\\begin{minipage}{3cm}\\caption{a}\\end{minipage}\\begin{minipage}{3cm}\\caption{b}\\end{minipage}\\end{figure}"), ["figure", "figure"]);
  assert.deepEqual(numberedFloats("\\begin{wrapfigure}{r}{3cm}\\caption{a}\\end{wrapfigure}"), ["figure"]);
  assert.deepEqual(numberedFloats("\\begin{center}\\captionof{table}{a}\\end{center}"), ["table"]);
  // A longtable takes a number with a caption, with a starred one and without any.
  for (const caption of ["\\caption{a}\\\\", "\\caption*{a}\\\\", ""]) assert.deepEqual(numberedFloats(`\\begin{longtable}{ll}${caption} a & b\\end{longtable}`), ["table"], caption);
  assert.deepEqual(numberedFloats("\\begin{algorithm}\\caption{a}\\end{algorithm}"), []);
  for (const unsure of ["\\setcounter{figure}{3}", "\\begin{figure}\\ContinuedFloat\\caption{a}\\end{figure}", "\\caption{nikde}", "\\begin{longtblr}{ll}a\\end{longtblr}"]) assert.equal(numberedFloats(unsure), null, unsure);
});

test("notes go under the rows when an older PDF gives the page more rows than it holds", () => {
  const foot = s => (s.notes - s.top) / PX, page = n => { const rows = [...lines(n).map((l, i) => i === 3 ? { ...l, noteLines: 1, note: 12 } : { ...l, ...i > 5 ? { inside: true } : {} }), ...lines(6).map(l => ({ ...l, inside: true }))]; return placeRows(rows, [0, n], PAGE, NOTE, 1, 0); };
  for (const n of [20, 60]) { const { tops, sheets } = page(n); assert.ok(sheets[0].notes > tops[n - 1], n + " rows: the notes are under the last one: " + foot(sheets[0])); }
});
