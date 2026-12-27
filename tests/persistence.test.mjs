import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { keepEndings, sameText } from "../src/line-endings.ts";
import { cleanRel, samePath, takenAs } from "../src/paths.ts";
import { draftOffer } from "../src/recovery-logic.ts";

// document-files.ts talks to Tauri: here the commands go to `ipc` instead.
const ipc = { calls: [], handle: async () => { throw Error("no command expected"); } };
globalThis.__persistenceIpc = ipc;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@tauri-apps/")) return { url: "data:text/javascript,export const invoke=(c,a)=>{globalThis.__persistenceIpc.calls.push([c,a]);return globalThis.__persistenceIpc.handle(c,a);};export const ask=async()=>false;", shortCircuit: true };
    if (specifier.startsWith("./") && !/\.\w+$/.test(specifier) && context.parentURL?.includes("/src/")) return next(specifier + ".ts", context);
    return next(specifier, context);
  },
});
const { changeDocument, readDocument } = await import("../src/document-files.ts");

test("persistence-10: a typed character changes one line of a file with mixed line endings", () => {
  const disk = "l1\r\nl2\r\nl3\nl4\r\n";
  assert.equal(keepEndings(disk, "xl1\nl2\nl3\nl4\n"), "xl1\r\nl2\r\nl3\nl4\r\n");
  assert.equal(keepEndings(disk, "l1\nnový\nl2\nl3\nl4\n"), "l1\r\nnový\r\nl2\r\nl3\nl4\r\n", "a new line gets the usual ending");
  assert.equal(keepEndings(disk, "l1\nl3\nl4\n"), "l1\r\nl3\nl4\r\n", "a deleted line takes only its own ending");
  assert.equal(keepEndings(disk, "l1\nl2\nl3\nl4\nl5"), "l1\r\nl2\r\nl3\nl4\r\nl5");
  assert.equal(keepEndings("a\rb\nc", "a\nb\nc!"), "a\rb\nc!", "a lone CR stays too");
  assert.equal(keepEndings("a\ra\r\n\nx", "a\n\nx"), "a\r\n\nx", "a lone CR never joins the next empty line into one CRLF");
});

test("persistence-10: line endings never change the text, whatever the edit", () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const lf = (text) => text.replace(/\r\n|\r/g, "\n");
  for (let round = 0; round < 20000; round++) {
    const lines = Array.from({ length: 1 + random(10) }, () => ["a", "b", "", "x y"][random(4)]);
    const disk = lines.map((line, i) => line + (i === lines.length - 1 ? "" : ["\n", "\r\n", "\r"][random(3)])).join("");
    assert.equal(keepEndings(disk, lf(disk)), disk, "an unchanged text is written back byte for byte");
    const edited = lf(disk).split("\n");
    for (let n = 1 + random(3); n > 0; n--) {
      const at = random(edited.length), kind = random(3);
      if (kind === 0) edited[at] += "Z"; else if (kind === 1) edited.splice(at, 0, ["nový", ""][random(2)]); else if (edited.length > 1) edited.splice(at, 1);
    }
    const next = edited.join("\n");
    assert.equal(lf(keepEndings(disk, next)), next, JSON.stringify(disk));
  }
});

test("persistence-10: uniform files keep their ending, LF files are written as typed", () => {
  assert.equal(keepEndings("a\r\nb\r\n", "a\nb\nc\n"), "a\r\nb\r\nc\r\n");
  assert.equal(keepEndings("\ufeffa\r\n", "\ufeffa\nb"), "\ufeffa\r\nb");
  assert.equal(keepEndings("a\nb\n", "a\nb\nc\n"), "a\nb\nc\n");
  assert.equal(keepEndings("", "a\nb"), "a\nb");
  // A large rewrite falls back to a rough match, still without any lost or doubled line.
  const old = Array.from({ length: 3000 }, (_, i) => `r${i}`), endings = old.map((_, i) => (i % 3 ? "\r\n" : "\n"));
  const next = old.map((line) => line + "!").join("\n");
  const out = keepEndings(old.map((line, i) => line + endings[i]).join(""), next);
  assert.equal(out.replace(/\r\n/g, "\n"), next);
  assert.equal(out.split(/\r\n|\n/).length, 3000);
  assert.equal(out, old.map((line, i) => line + "!" + (i === 2999 ? "" : endings[i])).join(""));
});

test("persistence-11: the editor's text matches a CRLF file, a different text does not", () => {
  assert.ok(sameText("a\nb\n", "a\r\nb\r\n"));
  assert.ok(sameText("a\nb", "a\nb"));
  assert.ok(!sameText("a\nb\n", "a\r\nc\r\n"));
  assert.ok(!sameText("a\n\n", "a\r\n"));
  const draft = { root: "C:/p", rel: "a.tex", revision: "r1", savedAt: 0, content: "x\ny\n" };
  assert.equal(draftOffer(draft, "x\r\ny\r\n", "r1"), "same");
  assert.equal(draftOffer(draft, "x\r\nz\r\n", "r1"), "offer");
});

test("persistence-02: names typed with another case, a backslash or ./ are the same file", () => {
  assert.equal(cleanRel(" kapitoly\\.\\uvod.tex "), "kapitoly/uvod.tex");
  assert.equal(cleanRel("./uvod.tex"), "uvod.tex");
  assert.ok(samePath("Uvod.tex", "uvod.tex"));
  assert.ok(!samePath("uvod2.tex", "uvod.tex"));
  assert.equal(takenAs(["main.tex", "kapitoly/uvod.tex"], "KAPITOLY\\Uvod.tex"), "kapitoly/uvod.tex");
  assert.equal(takenAs(new Set(["main.tex"]), "zaver.tex"), null);
});

test("persistence-01: a file that can't be read is never written, a missing one is created", async () => {
  ipc.calls = [];
  ipc.handle = async (command) => { if (command === "read_document") throw "stream did not contain valid UTF-8"; throw Error(command); };
  await assert.rejects(changeDocument("C:/p", "refs.bib", true, (text) => text + "@article{new}"), /refs\.bib nejde přečíst, zůstal beze změny/);
  assert.deepEqual(ipc.calls.map(([command]) => command), ["read_document"]);
  ipc.calls = [];
  ipc.handle = async () => undefined;
  assert.equal(await changeDocument("C:/p", "refs.bib", false, (text) => text + "@article{new}"), true);
  assert.deepEqual(ipc.calls, [["create_document", { root: "C:/p", rel: "refs.bib", content: "@article{new}" }]]);
});

test("persistence-01/10: a change is written with the revision read and the file's own line endings", async () => {
  ipc.calls = [];
  ipc.handle = async (command, args) => command === "read_document" ? { content: "@book{a,\r\n}\r\n", revision: "r1" } : "r2";
  assert.equal(await changeDocument("C:/p", "refs.bib", true, (text) => text + "\n@article{b,\n}\n"), true);
  assert.deepEqual(ipc.calls[1], ["save_document", { root: "C:/p", rel: "refs.bib", content: "@book{a,\r\n}\r\n\r\n@article{b,\r\n}\r\n", expectedRevision: "r1" }]);
  ipc.calls = [];
  assert.equal(await changeDocument("C:/p", "refs.bib", true, () => null), false);
  assert.deepEqual(ipc.calls.map(([command]) => command), ["read_document"]);
});

test("persistence-05: after a rename the open file is saved under its new name, from the same revision", async () => {
  ipc.calls = [];
  ipc.handle = async (command, args) => command === "read_document" ? { content: "l1\r\nl2\nl3\r\n", revision: "r1" } : "r:" + args.content;
  const { session } = await readDocument("C:/p", "a.tex");
  session.rel = "kapitoly/b.tex";
  await session.save("xl1\nl2\nl3\n");
  assert.deepEqual(ipc.calls[1], ["save_document", { root: "C:/p", rel: "kapitoly/b.tex", content: "xl1\r\nl2\nl3\r\n", expectedRevision: "r1" }]);
  // the next save compares with what is on disk now
  await session.save("xl1\nl2\nl3\nl4");
  assert.equal(ipc.calls[2][1].content, "xl1\r\nl2\nl3\r\nl4");
  assert.equal(ipc.calls[2][1].expectedRevision, "r:xl1\r\nl2\nl3\r\n");
});
