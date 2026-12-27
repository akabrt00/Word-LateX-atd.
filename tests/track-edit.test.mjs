// LaTeX-mode track changes (track.ts), key by key: tracking-docx-01, -02, -04, -05, -11, -12.
import { test } from "node:test";
import assert from "node:assert/strict";
import { commentEdit, resolutionEdit, resolveFileEdits, reviewMarks, trackEdit } from "../src/track-edit.ts";
import { resolve, resolveAll, scanMarks } from "../src/trackmarkup.ts";
import { decodePlain } from "../src/word-objects.ts";

const HEAD = "\\documentclass{article}\n\\begin{document}\n", TAIL = "\n\\end{document}\n";
const paper = (body) => HEAD + body + TAIL;
const applyEdits = (doc, edits) => [...edits].sort((a, b) => b.from - a.from).reduce((d, e) => d.slice(0, e.from) + e.insert + d.slice(e.to), doc);

/** An editor with CodeMirror's closeBrackets ("{" types "{}", "}" in front of a "}" steps over it.); ‸ is the caret. */
function session(start, tracked = true) {
  let cursor = paper(start).indexOf("‸"), doc = paper(start.replace("‸", ""));
  const notes = [];
  const apply = (from, to, text, caret, backward) => {
    const d = tracked ? trackEdit(doc, from, to, text, "AK", { backward, caret }) : {};
    if (d.reason) notes.push(d.reason);
    if (d.edit) { doc = doc.slice(0, d.edit.from) + d.edit.insert + doc.slice(d.edit.to); cursor = d.edit.cursor; }
    else { doc = doc.slice(0, from) + text + doc.slice(to); cursor = from + caret; }
  };
  return {
    type(keys) {
      for (const k of keys) {
        if (k === "}" && doc[cursor] === "}") cursor++;
        else if (k === "{") apply(cursor, cursor, "{}", 1, false);
        else apply(cursor, cursor, k, k.length, false);
      }
      return this;
    },
    backspace(n = 1) { for (let i = 0; i < n; i++) apply(cursor - 1, cursor, "", 0, true); return this; },
    del(n = 1) { for (let i = 0; i < n; i++) apply(cursor, cursor + 1, "", 0, false); return this; },
    /** Text typed as one change, without closeBrackets (a "{" before a letter stays alone). */
    put(text) { apply(cursor, cursor, text, text.length, false); return this; },
    /** The first `old` replaced by `text`, as a selection typed over (or deleted). */
    over(old, text = "") { const from = doc.indexOf(old); apply(from, from + old.length, text, text.length, false); return this; },
    get doc() { return doc; },
    get body() { return doc.slice(HEAD.length, doc.length - TAIL.length); },
    notes,
  };
}

/** The tracked result: readable marks only, and accepting every change gives what an untracked editor gives. */
function tracked(start, act) {
  const t = act(session(start)), plain = act(session(start, false));
  assert.doesNotMatch(t.doc, /(?<!\\)(?:\\\\)+(?:added|deleted)/, t.doc); // a mark's backslash escaped
  assert.equal((t.doc.match(/\\(?:added|deleted)\[/g) ?? []).length, scanMarks(t.doc).length, `every mark readable: ${t.doc}`);
  assert.equal(resolveAll(t.doc, true), resolveAll(plain.doc, true), t.doc);
  return t;
}

test("tracking-docx-01: a command typed by hand in LaTeX mode is never cut by a mark", () => {
  assert.equal(tracked("Text ‸ konec.", (s) => s.type("\\textbf{ab}")).body, "Text \\textbf{\\added[id=AK]{ab}} konec.");
  tracked("Znak ‸ dal.", (s) => s.type("\\& x"));
  tracked("Text‸", (s) => s.type(" abc \\emph{x} y"));
  tracked("Viz ‸.", (s) => s.type("\\cite{novak}"));
  tracked("Řádek‸", (s) => s.type("\\\\ další"));
  const t = tracked("a \\\\‸ b.", (s) => s.backspace(2));
  assert.equal(t.body, "a  b.");
  assert.ok(t.notes.includes("command"));
});

test("tracking-docx-01: inside one's own insertion a command is typed as it is", () => {
  const t = tracked("Text \\added[id=AK]{ab‸} konec.", (s) => s.type("\\emph{x}"));
  assert.equal(t.body, "Text \\added[id=AK]{ab\\emph{x}} konec.");
  assert.deepEqual(t.notes, []);
  const after = tracked("\\added[id=AK]{\\LaTeX}‸ x", (s) => s.type("s"));
  assert.equal(after.body, "\\added[id=AK]{\\LaTeX}\\added[id=AK]{s} x");
});

test("tracking-docx-01: deleting part of a command name or its backslash is left untracked, with a message", () => {
  for (const [start, n] of [["Viz \\textbf‸{a}.", 1], ["Viz \\‸textbf{a}.", 1]]) {
    const t = tracked(start, (s) => s.backspace(n));
    assert.equal(scanMarks(t.doc).length, 0, t.doc);
    assert.deepEqual(t.notes, ["command"]);
  }
  const cut = tracked("Viz \\textbf{a}.", (s) => s.over("\\text"));
  assert.deepEqual(cut.notes, ["command"]);
});

test("tracking-docx-05: keys, file names, lengths, verbatim text and % comments get no mark", () => {
  const cases = [
    ["Viz \\ref{fig:ab‸} b.", (s) => s.backspace(), "key"],
    ["Viz \\cite{nov‸} b.", (s) => s.type("ak"), "key"],
    ["\\label{sec:u‸vod}", (s) => s.type("x"), "key"],
    ["\\includegraphics[width=0.‸5\\textwidth]{obr.png}", (s) => s.type("7"), "key"],
    ["\\includegraphics[width=0.5\\textwidth]{obr‸.png}", (s) => s.type("a"), "key"],
    ["\\setlength{\\parindent}{1‸cm}", (s) => s.type("2"), "key"],
    ["\\begin{verbatim}\nx‸\n\\end{verbatim}", (s) => s.type("=1"), "verbatim"],
    ["Kód \\verb|a‸b| konec.", (s) => s.type("x"), "verbatim"],
    ["% po‸", (s) => s.type("zor"), "commented"],
  ];
  for (const [start, act, reason] of cases) {
    const t = act(session(start)), plain = act(session(start, false));
    assert.equal(t.doc, plain.doc, start);
    assert.ok(t.notes.length && t.notes.every((n) => n === reason), `${start}: ${t.notes}`);
  }
  assert.equal(session("\\textbf{tu‸c}").type("x").body, "\\textbf{tu\\added[id=AK]{x}c}");
  assert.equal(session("\\href{http://a.cz}{od‸kaz}").type("x").body, "\\href{http://a.cz}{od\\added[id=AK]{x}kaz}");
});

test("tracking-docx-11: deleting or overwriting text with balanced braces is tracked", () => {
  const t = tracked("Viz \\textbf{tuc} a \\cite{x} konec.", (s) => s.over("\\textbf{tuc} a "));
  assert.equal(t.body, "Viz \\deleted[id=AK]{\\textbf{tuc} a }\\cite{x} konec.");
  const o = tracked("Viz \\textbf{tuc} konec.", (s) => s.over("\\textbf{tuc}", "nove"));
  assert.equal(o.body, "Viz \\deleted[id=AK]{\\textbf{tuc}}\\added[id=AK]{nove} konec.");
});

test("tracking-docx-11: an edit across a mark boundary, a removed citation or a lone brace is untracked with a message", () => {
  const cross = session("Text \\added[id=VV]{nove} dal").over("ve} d");
  assert.equal(cross.body, "Text \\added[id=VV]{noal");
  assert.deepEqual(cross.notes, ["markup"]);
  const whole = session("Text \\added[id=VV]{nove} dal").over("t \\added[id=VV]{nove} d");
  assert.deepEqual(whole.notes, ["markup"]);
  const cite = tracked("Viz \\cite{x} konec.", (s) => s.over("\\cite{x} "));
  assert.deepEqual(cite.notes, ["fragile"]);
  const brace = session("Text {‸a}").backspace();
  assert.equal(brace.body, "Text a}");
  assert.deepEqual(brace.notes, ["braces"]);
});

test("tracking-docx-02: a LaTeX-mode comment is escaped, and a selection a mark can't hold is refused", () => {
  const note = "Chybí 50 % textu & zdroj_1 #3 $ \\ {x} ~^";
  const doc = paper("Text práce.");
  const from = doc.indexOf("Text"), to = from + 4;
  for (const [a, b] of [[from, to], [from, from]]) {
    const d = commentEdit(doc, a, b, "AK", note);
    assert.ok(d.edit, d.reason);
    const out = applyEdits(doc, [d.edit]);
    const mark = scanMarks(out)[0];
    assert.equal(decodePlain(mark.note), note);
    assert.doesNotMatch(out, /(^|[^\\])(\\\\)*%/m);
  }
  const blank = paper("První.\n\nDruhý.");
  const refused = commentEdit(blank, blank.indexOf("První"), blank.indexOf("ý.") + 2, "AK", "x");
  assert.equal(refused.edit, undefined);
  assert.equal(refused.reason, "paragraph");
  const key = paper("\\ref{ab}"), at = key.indexOf("b}");
  assert.equal(commentEdit(key, at, at, "AK", "x").reason, "key");
});

test("tracking-docx-12: resolving a comment keeps the changes inside it; accepting a change settles its inner ones", () => {
  const doc = paper("\\highlight[id=VV, comment={Prepsat}]{Text \\deleted[id=AK]{stary}\\added[id=AK]{novy}}");
  const mark = scanMarks(doc)[0];
  for (const accept of [true, false]) {
    assert.equal(applyEdits(doc, [resolutionEdit(doc, mark, accept)]), paper("Text \\deleted[id=AK]{stary}\\added[id=AK]{novy}"));
  }
  const nested = paper("\\added[id=AK]{a \\added[id=VV]{b}} c");
  assert.equal(applyEdits(nested, [resolutionEdit(nested, scanMarks(nested)[0], true)]), paper("a b c"));
  assert.deepEqual(reviewMarks(doc).map((m) => m.kind), ["highlight", "deleted", "added"]);
  assert.deepEqual(reviewMarks(nested).map((m) => m.kind), ["added"]);
});

test("tracking-docx-04: accept all and reject all leave verbatim text, \\verb and changes holding a % comment alone", () => {
  const doc = paper([
    "\\begin{verbatim}", "\\added[id=AK]{text} \\comment{x}", "\\end{verbatim}",
    "\\begin{lstlisting}", "\\deleted{a}", "\\end{lstlisting}",
    "Konec \\verb|\\deleted{a}|.", "X \\added{a % }", " b} Y",
    "Běžná \\added[id=AK]{nová} a \\deleted[id=AK]{stará} věta\\comment[id=VV]{ok}.",
  ].join("\n"));
  for (const accept of [true, false]) {
    const { edits, left } = resolveFileEdits(doc, accept);
    const out = applyEdits(doc, edits);
    const expected = doc.replace("\\added[id=AK]{nová}", accept ? "nová" : "").replace("\\deleted[id=AK]{stará}", accept ? "" : "stará").replace("\\comment[id=VV]{ok}", "");
    assert.equal(out, expected);
    assert.equal(left, 5);
  }
  assert.deepEqual(reviewMarks(doc).map((m) => m.kind), ["added", "deleted", "comment"]);
});

test("tracking-docx-01: random keys over commands, keys and comments never leave a mark TeX can't read", () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const bodies = ["Text \\textbf{tučně} a \\cite{novak} konec.", "Viz \\ref{fig:a} a $x^2$ dál.\n\nDruhý \\emph{odstavec}.", "a \\\\ b \\& c 50\\,\\% d", "% poznámka\nText \\footnote{pozn} x."];
  const keys = ["a", " ", "\\", "{", "}", "x", "Backspace", "Delete"];
  for (let run = 0; run < 3000; run++) {
    const body = bodies[rnd(bodies.length)];
    let doc = paper(body), cursor = HEAD.length + rnd(body.length + 1), raw = false, last = "";
    for (let k = 0; k < 12; k++) {
      last = keys[rnd(keys.length)];
      if (last === "}" && doc[cursor] === "}") { cursor++; continue; }
      const [from, to, text, caret] = last === "Backspace" ? [cursor - 1, cursor, "", 0] : last === "Delete" ? [cursor, cursor + 1, "", 0] : last === "{" ? [cursor, cursor, "{}", 1] : [cursor, cursor, last, 1];
      if (from < HEAD.length || to > doc.length - TAIL.length) continue;
      const d = trackEdit(doc, from, to, text, "AK", { backward: last === "Backspace", caret });
      // a brace of the source removed by hand is the author's own edit, tracked or not
      if (!d.edit && /[{}]/.test(doc.slice(from, to))) raw = true;
      if (d.edit) { doc = doc.slice(0, d.edit.from) + d.edit.insert + doc.slice(d.edit.to); cursor = d.edit.cursor; }
      else { doc = doc.slice(0, from) + text + doc.slice(to); cursor = from + caret; }
    }
    // a backslash typed last in one's own insertion waits for the next key (see trackEdit)
    if (raw || last === "\\") continue;
    assert.doesNotMatch(doc, /(?<!\\)(?:\\\\)+(?:added|deleted)/, doc);
    assert.equal((doc.match(/\\(?:added|deleted)\[/g) ?? []).length, scanMarks(doc).length, doc);
  }
});

// Review of the package: Backspace and Delete next to a mark used to take its brace or backslash as plain text,
// so \deleted[id=AK]{abc x… swallowed the rest of the paper, or "deleted[id=AK]{…}" was printed.
test("Backspace and Delete on a mark's brace or backslash act on the text beyond it, as in Word", () => {
  assert.equal(session("Text ‸abc x").del(2).backspace().body, "Text\\deleted[id=AK]{ ab}c x");
  assert.equal(session("Text abc‸ x").backspace(2).del().body, "Text a\\deleted[id=AK]{bc }x");
  assert.equal(session("\\added[id=VV]{ab}‸ x").backspace().body, "\\added[id=VV]{a\\deleted[id=AK]{b}} x");
  assert.equal(session("x ‸\\added[id=VV]{ab} x").del().body, "x \\added[id=VV]{\\deleted[id=AK]{a}b} x");
  assert.equal(session("a \\comment[id=VV]{ok}‸ x").backspace().body, "a\\deleted[id=AK]{ }\\comment[id=VV]{ok} x");
  assert.equal(session("a \\replaced[id=VV]{new}{old}‸ b").backspace().body, "a \\replaced[id=VV]{ne\\deleted[id=AK]{w}}{old} b");
  // one's own insertion: its text goes, and the mark with the last letter (without \LaTeX taking the next letters)
  assert.equal(session("x \\added[id=AK]{ab}‸ y").backspace(2).body, "x  y");
  assert.equal(session("\\LaTeX\\added[id=AK]{a}‸y").backspace().body, "\\LaTeX{}y");
  // a key next to the mark: the caret only moves past it, with the reason
  const key = session("\\ref{a}\\deleted[id=VV]{x}‸").backspace();
  assert.equal(key.body, "\\ref{a}\\deleted[id=VV]{x}");
  assert.deepEqual(key.notes, ["key"]);
});

test("a lone brace, half of \\% and a split run of backslashes never break a mark", () => {
  const brace = tracked("Text ‸abc} x", (s) => s.put("{"));
  assert.equal(brace.body, "Text {abc} x");
  assert.deepEqual(brace.notes, ["braces"]);
  assert.equal(session("50\\%‸ x").backspace().body, "50\\deleted[id=AK]{\\%} x");
  assert.equal(session("50‸\\% x").del().body, "50\\deleted[id=AK]{\\%} x");
  assert.equal(session("Kód \\verb|50\\%‸|").backspace().body, "Kód \\verb|50\\|");
  assert.equal(session("\\added[id=AK]{ab\\\\‸} x").backspace().body, "\\added[id=AK]{ab} x");
  const escaped = session("x \\a‸\\deleted[id=VV]{q} y").backspace();
  assert.equal(escaped.body, "x \\a\\deleted[id=VV]{q} y");
  assert.deepEqual(escaped.notes, ["command"]);
  assert.equal(session("x \\‸\\\\deleted[id=VV]{q} y").put("a").body, "x \\\\\\deleted[id=VV]{q} y");
  // "}" typed at the end of a mark's text closes the group after it (closeBrackets doesn't step over the mark's brace)
  const typed = paper("\\emph{\\added[id=AK]{a}} x"), end = typed.indexOf("a}") + 1;
  assert.deepEqual(trackEdit(typed, end, end, "}", "AK"), { edit: { from: end + 1, to: end + 1, insert: "", cursor: end + 2 } });
  const open = paper("{\\added[id=VV]{a} x"), close = open.indexOf("a}") + 1;
  assert.deepEqual(trackEdit(open, close, close, "}", "AK"), { reason: "braces", edit: { from: close + 1, to: close + 1, insert: "}", cursor: close + 2 } });
  // after a whole command name: punctuation is tracked, a letter, space or brace (its argument) is not
  assert.equal(session("Text \\LaTeX‸ x").type(".").body, "Text \\LaTeX\\added[id=AK]{.} x");
  assert.deepEqual(session("Text \\textbf‸ x").type("{").notes, ["command"]);
  assert.deepEqual(session("Text \\'‸ x").type("e").notes, ["command"]);
  // a % in one's own insertion that goes on to the next line stays inside it (the mark's brace is there)
  assert.equal(session("\\added[id=AK]{ab‸c\nde} x").type("%").body, "\\added[id=AK]{ab%c\nde} x");
  assert.equal(session("\\added[id=AK]{ab‸c} x").type("%").body, "\\added[id=AK]{ab}%\\added[id=AK]{c} x");
});

test("random keys over marks of several authors: every mark stays readable and rejecting one's own changes gives the text back", () => {
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 12) % n; };
  const bodies = ["Viz \\added[id=VV]{nové} a \\deleted[id=VV]{staré} dál \\comment[id=VV]{ok} x.",
    "Moje \\added[id=AK]{vlastní} a \\deleted[id=AK]{pryč} \\highlight[id=VV, comment={hm}]{zvýraz \\added[id=AK]{x}} konec.",
    "a \\\\ b \\& c 50\\,\\% d \\replaced[id=VV]{nový}{starý} e", "Text \\textbf{tučně} \\LaTeX\\added[id=AK]{y} z."];
  const keys = ["a", " ", "{", "Backspace", "Backspace", "Backspace", "Delete", "Delete", "Delete", "left", "right"];
  const depth = (t) => { let n = 0; for (let i = 0; i < t.length; i++) { if (t[i] === "\\") i++; else n += t[i] === "{" ? 1 : t[i] === "}" ? -1 : 0; } return n; };
  const reject = (t) => { for (;;) {
    const ms = scanMarks(t).filter((m) => m.id === "AK"), m = ms.find((m) => !ms.some((o) => o !== m && m.from <= o.from && o.to <= m.to));
    if (!m) return t.replace(/\{\}/g, "");
    t = t.slice(0, m.from) + resolve(t, m, false) + t.slice(m.to);
  } };
  let checked = 0;
  for (let run = 0; run < 3000; run++) {
    const start = paper(bodies[rnd(bodies.length)]);
    let doc = start, cursor = HEAD.length + rnd(doc.length - HEAD.length - TAIL.length + 1), raw = false, clean = true;
    for (let k = 0; k < 12; k++) {
      const key = keys[rnd(keys.length)];
      if (key === "left" || key === "right") { cursor = Math.min(doc.length - TAIL.length, Math.max(HEAD.length, cursor + (key === "left" ? -1 : 1))); continue; }
      const [from, to, text, caret] = key === "Backspace" ? [cursor - 1, cursor, "", 0] : key === "Delete" ? [cursor, cursor + 1, "", 0] : key === "{" ? [cursor, cursor, "{}", 1] : [cursor, cursor, key, 1];
      if (from < HEAD.length || to > doc.length - TAIL.length) continue;
      const own = scanMarks(doc).find((m) => m.kind === "added" && m.id === "AK" && from >= m.body[0] && to <= m.body[1]);
      const d = trackEdit(doc, from, to, text, "AK", { backward: key === "Backspace", caret });
      const e = d.edit ?? { from, to, insert: text };
      // the author's own brace, a line end or a mark's options edited untracked: their edit, not the tracker's
      if (depth(doc.slice(e.from, e.to)) !== depth(e.insert) || (!d.edit && (doc.slice(from, to).includes("\n") || d.reason === "markup"))) raw = true;
      if (d.reason || (!d.edit && !own)) clean = false;
      doc = doc.slice(0, e.from) + e.insert + doc.slice(e.to);
      cursor = d.edit ? d.edit.cursor : from + caret;
    }
    if (raw) continue;
    checked++;
    assert.equal((doc.match(/(?<!\\)(?:\\\\)*\\(?:added|deleted|comment|highlight|replaced)\[/g) ?? []).length, scanMarks(doc).length, doc);
    if (clean) assert.equal(reject(doc), reject(start), doc);
  }
  assert.ok(checked > 500, `${checked}`);
});
