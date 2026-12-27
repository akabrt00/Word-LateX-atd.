// WORD-CHECK-001 step 2: the pure part of the "Kontrola před odevzdáním" panel: gathering the paper's files,
// line and column of a finding, grouping, counting and Czech wording. The real thesis archive is read in memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { checkThesis } from "../src/thesis-check.ts";
import {
  counted, countBySeverity, gatherPaper, groupFindings, inComment, pdfStateOf, positionOf, positionsIn, summaryText, templateOf, unchanged, whereText, wordAction,
} from "../src/thesis-check-view.ts";

function unzip(path) {
  const buf = readFileSync(new URL(path, import.meta.url));
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  const out = new Map();
  let p = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen).replaceAll("\\", "/");
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    out.set(name, method === 0 ? Buffer.from(data) : inflateRawSync(data));
  }
  return out;
}

const finding = (severity, file = "a.tex", code = "x") => ({ file, offset: 0, length: 0, severity, code, message: "m", hint: "" });

test("line and column follow the editor's line breaks, BOM included", () => {
  assert.deepEqual(positionOf("ab\ncd", 4), { line: 2, col: 1 });
  assert.deepEqual(positionOf("ab\r\ncd", 5), { line: 2, col: 1 });
  assert.deepEqual(positionOf("ab\rcd", 4), { line: 2, col: 1 });
  assert.deepEqual(positionOf("ab\r\ncd", 2), { line: 1, col: 2 });
  assert.deepEqual(positionOf("ab\r\ncd", 3), { line: 1, col: 2 }, "between CR and LF is the end of the line");
  assert.deepEqual(positionOf("\uFEFFab", 2), { line: 1, col: 2 }, "the BOM is a character of the first line, as in the editor");
  assert.deepEqual(positionOf("a\n\n\nb", 4), { line: 4, col: 0 });
  assert.deepEqual(positionOf("abc", 99), { line: 1, col: 3 });
  assert.deepEqual(positionOf("abc", -5), { line: 1, col: 0 });
  // The same place in CRLF and LF text has the same line and column.
  const lf = "první\ndruhý řádek\n% TODO: doplnit\n", crlf = lf.replaceAll("\n", "\r\n");
  assert.deepEqual(positionOf(crlf, crlf.indexOf("TODO")), positionOf(lf, lf.indexOf("TODO")));
});

test("a place inside a comment is told apart, whatever the line ends", () => {
  for (const end of ["\n", "\r\n", "\r"]) {
    const text = ["\uFEFFSleva 50\\% podle \\ref{a}.", "  % TODO: doplnit \\ref{b}", "Text. % poznámka", "Konec."].join(end);
    const at = (s) => inComment(text, text.indexOf(s));
    assert.equal(at("\\ref{a}"), false, "an escaped percent sign is text");
    assert.equal(at("% TODO"), true);
    assert.equal(at("b}"), true);
    assert.equal(at("Text."), false);
    assert.equal(at("poznámka"), true);
    assert.equal(at("Konec"), false);
    assert.equal(inComment(text, text.length), false);
  }
});

test("Czech counts and the summary line", () => {
  assert.deepEqual([0, 1, 2, 4, 5, 22].map((n) => counted("chyba", n)), ["0 chyb", "1 chyba", "2 chyby", "4 chyby", "5 chyb", "22 chyb"]);
  assert.equal(counted("upozornění", 3), "3 upozornění");
  assert.deepEqual([1, 3, 7].map((n) => counted("informace", n)), ["1 informace", "3 informace", "7 informací"]);
  assert.equal(summaryText({ findings: [] }), "Žádné chyby ani upozornění.");
  assert.equal(summaryText({ findings: [finding("informace", "")] }), "Žádné chyby ani upozornění. 1 informace pro přehled.");
  assert.equal(summaryText({ findings: [finding("chyba"), finding("chyba"), finding("informace")] }), "Nalezeno: 2 chyby, 1 informace.");
  assert.equal(summaryText({ findings: [finding("upozornění")] }), "Nalezeno: 1 upozornění.");
});

test("groups go errors first, keep their order and leave out empty severities", () => {
  const list = [finding("upozornění", "b.tex"), finding("chyba", "a.tex"), finding("upozornění", "a.tex"), finding("chyba", "c.tex")];
  const groups = groupFindings(list);
  assert.deepEqual(groups.map((g) => [g.severity, g.title, g.findings.map((f) => f.file)]), [
    ["chyba", "Chyby", ["a.tex", "c.tex"]],
    ["upozornění", "Upozornění", ["b.tex", "a.tex"]],
  ]);
  assert.deepEqual(countBySeverity(list), { chyba: 2, upozornění: 2, informace: 0 });
});

test("place text, Word-mode actions, template and PDF state", () => {
  assert.equal(whereText("kapitoly/uvod.tex", 12, true), "kapitoly/uvod.tex, řádek 12");
  assert.equal(whereText("kapitoly/uvod.tex", 12, false), "kapitoly/uvod.tex");
  assert.equal(whereText("", 1, true), "");
  assert.equal(wordAction({ file: "nastaveni/udaje.tex", code: "ukazkove-udaje" }), "details");
  assert.equal(wordAction({ file: "literatura.BIB", code: "nepouzity-zdroj" }), "sources");
  assert.equal(wordAction({ file: "main.tex", code: "poznamka-todo" }), "place");
  assert.equal(templateOf('{"main":"main.tex","template":"tul-thesis"}'), "tul-thesis");
  assert.equal(templateOf("{template:tul-thesis"), null);
  assert.equal(templateOf('{"template":"../x"}'), null);
  assert.equal(templateOf(null), null);
  assert.equal(pdfStateOf(false, "current"), "missing");
  assert.equal(pdfStateOf(true, "current"), "current");
  assert.equal(pdfStateOf(true, "stale"), "stale");
  assert.equal(pdfStateOf(true, "unknown"), "unknown");
  assert.equal(pdfStateOf(true, undefined), "unknown");
  assert.equal(unchanged("a\r\nb", "a\nb"), true);
  assert.equal(unchanged("a\nb", "a\nc"), false);
});

test("gathering follows \\input/\\include from the main file only, once each, and reads every source list", async () => {
  const disk = new Map([
    ["main.tex", "\\documentclass{article}\n\\input{kapitoly/Uvod}\n% \\input{kapitoly/zakomentovana}\n\\include{kapitoly/zaver}\n\\input{chybi}\n\\bibliography{zdroje}"],
    ["kapitoly/uvod.tex", "Úvod \\input{kapitoly/zaver}"],
    ["kapitoly/zaver.tex", "Závěr \\input{main}"],
    ["kapitoly/zakomentovana.tex", "nečte se"],
    ["dokumentace/original/main.tex", "nečte se"],
    ["zdroje.bib", "@book{a, title={A}}"],
    ["build/kopie.bib", "@book{b}"],
    [".git/x.bib", "@book{c}"],
    ["obrazky/graf.png", null],
  ]);
  const reads = [];
  const read = async (rel) => { reads.push(rel); return disk.get(rel) ?? null; };
  const { files, bibs } = await gatherPaper("main.tex", [...disk.keys()], read);
  assert.deepEqual(files.map((f) => f.path), ["main.tex", "kapitoly/uvod.tex", "kapitoly/zaver.tex"]);
  assert.deepEqual(bibs.map((f) => f.path), ["zdroje.bib"]);
  assert.ok(!reads.includes("kapitoly/zakomentovana.tex") && !reads.includes("dokumentace/original/main.tex") && !reads.includes("obrazky/graf.png"));
  assert.equal(reads.filter((r) => r === "kapitoly/zaver.tex").length, 1);
  // A file the reader cannot read is left out; the check then reports it.
  const unreadable = await gatherPaper("main.tex", [...disk.keys()], async (rel) => (rel === "kapitoly/uvod.tex" ? null : disk.get(rel) ?? null));
  assert.deepEqual(unreadable.files.map((f) => f.path), ["main.tex", "kapitoly/zaver.tex"]);
  const result = checkThesis({ main: "main.tex", ...unreadable, projectFiles: [...disk.keys()], template: null, pdf: "current" });
  assert.ok(result.findings.some((f) => f.code === "soubor-nezkontrolovan" && /kapitoly\/uvod\.tex/i.test(f.hint)));
  assert.ok(result.findings.some((f) => f.code === "chybi-soubor" && /chybi\.tex/.test(f.hint)));
});

test("on the real thesis archive, gathering gives the check the same findings as all files, and every place has its line", async () => {
  const entries = unzip("../resources/templates/thesis-tul.zip");
  const disk = new Map([...entries].map(([name, data]) => [name, /\.(tex|bib)$/i.test(name) ? data.toString("utf8") : null]));
  const projectFiles = [...disk.keys()];
  const gathered = await gatherPaper("main.tex", projectFiles, async (rel) => disk.get(rel) ?? null);
  const all = { files: [], bibs: [] };
  for (const [path, text] of disk) if (text !== null) (path.endsWith(".bib") ? all.bibs : all.files).push({ path, text });
  const input = { main: "main.tex", projectFiles, template: "tul-thesis", pdf: "missing" };
  const viaGather = checkThesis({ ...input, ...gathered });
  const viaAll = checkThesis({ ...input, ...all });
  assert.deepEqual(viaGather.findings, viaAll.findings);
  assert.deepEqual(viaGather.parts, viaAll.parts);
  assert.ok(gathered.files.length < all.files.length, "files the main file does not reach are not read");
  const groups = groupFindings(viaGather.findings);
  assert.equal(groups.reduce((n, g) => n + g.findings.length, 0), viaGather.findings.length);
  const texts = new Map([...gathered.files, ...gathered.bibs].map((f) => [f.path, f.text]));
  for (const f of viaGather.findings.filter((x) => x.code === "poznamka-todo")) {
    const text = texts.get(f.file), { line, col } = positionOf(text, f.offset);
    const lineText = text.split(/\r\n|\r|\n/)[line - 1];
    assert.equal(lineText.slice(col, col + f.length), text.slice(f.offset, f.offset + f.length), `${f.file}:${line}`);
    assert.match(lineText, /TODO/);
  }
});

test("positionsIn gives the same line and column as positionOf, for every offset", () => {
  const texts = ["", "a", "\uFEFFab\r\ncd\ref\n\ngh\r\n", "\r\n\r\r\n\n", "x\ry\r", "one line"];
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let n = 0; n < 30; n++) texts.push(Array.from({ length: 80 }, () => "ab\r\n "[Math.floor(random() * 5)]).join(""));
  for (const text of texts) {
    const find = positionsIn(text);
    for (let offset = -1; offset <= text.length + 1; offset++) assert.deepEqual(find(offset), positionOf(text, offset), JSON.stringify(text) + " @" + offset);
  }
});
