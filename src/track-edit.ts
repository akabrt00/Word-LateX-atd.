// What LaTeX-mode track changes (track.ts) does with one edit, and how its marks are settled. Pure, so it can be
// tested key by key. A mark is only written where TeX reads it as a mark: never inside a command name, a key, a file
// name, a length, verbatim text or a % comment, and never across another mark. Elsewhere the edit stays as typed
// and the author is told why.
import { addedBodyAt, joinEdits, resolve, resolveAll, scanMarks, untrackableReason, type Mark } from "./trackmarkup.ts";
import { commentSource, highlightOptions, untouchable } from "./word-review.ts";

export type TrackReason = "paragraph" | "structure" | "comment" | "braces" | "command" | "key" | "verbatim" | "commented" | "markup" | "fragile" | "preamble";
export type TrackEdit = { from: number; to: number; insert: string; cursor: number };
/** No edit: the change goes in as typed. A reason: the author is told why it isn't tracked. */
export type TrackDecision = { reason?: TrackReason; edit?: TrackEdit };

/** Text ending in a backslash that escapes whatever follows it. */
const ESCAPING_END = /(?<!\\)(?:\\\\)*\\$/;
/** Text ending in a control sequence that the next letter would continue (or a lone backslash), or in an accent
 *  (\' \" \^ …) that takes the next character. */
const OPEN_COMMAND = /(?<!\\)(?:\\\\)*\\(?:[A-Za-z@]*|['"^~=.`])$/;
/** What a struck-out \deleted{…} or a \highlight{…} can't hold in LaTeX (ulem and soul break on them). */
const FRAGILE = /\\(?:footnote|footnotemark|footnotetext|[A-Za-z]*cite[A-Za-z]*|[A-Za-z]*ref|verb|lstinline|label|index)(?![A-Za-z])/;

const escapedAt = (doc: string, i: number) => {
  let n = 0;
  while (i - 1 - n >= 0 && doc[i - 1 - n] === "\\") n++;
  return n % 2 === 1;
};
/** Whether an edit from `from` to `to` cuts a command name: what is before it, or the end of what it removes. Text
 *  put right after a whole command name is fine when it can neither go on with the name nor be read as the command's
 *  argument (\LaTeX + "." is \LaTeX\added{.}). */
function cutsCommand(doc: string, from: number, to: number, text = ""): boolean {
  const before = doc.slice(Math.max(0, from - 100), from);
  const removed = doc.slice(from, to);
  if (from === to && text && /(?<!\\)(?:\\\\)*\\[A-Za-z@]+$/.test(before)) return /^[A-Za-z@*[{\s]/.test(text) || /[A-Za-z@]/.test(doc[to] ?? "");
  return OPEN_COMMAND.test(before) || ESCAPING_END.test(removed) || (/(?<!\\)(?:\\\\)*\\[A-Za-z@]+$/.test(removed) && /[A-Za-z@]/.test(doc[to] ?? ""));
}

// Commands whose first argument (and options) are keys, names or files; and those whose every argument is.
const KEY_FIRST = new Set(["label", "nocite", "input", "include", "includeonly", "includegraphics", "includepdf", "includesvg", "bibliography",
  "bibliographystyle", "addbibresource", "lstinputlisting", "verbatiminput", "inputminted", "url", "href", "hyperref", "usepackage",
  "RequirePackage", "documentclass", "textcolor", "color", "colorbox", "pagecolor", "selectlanguage", "foreignlanguage", "pagenumbering",
  "pagestyle", "thispagestyle", "bibitem", "newcommand", "renewcommand", "providecommand", "newenvironment", "renewenvironment",
  "gls", "Gls", "glspl", "Glspl", "acrshort", "acrlong", "acrfull", "ac", "acp", "acs", "acl", "acf"]);
const KEY_ALL = new Set(["begin", "end", "setlength", "addtolength", "settowidth", "setcounter", "addtocounter", "stepcounter", "newcounter",
  "definecolor", "fontsize", "hypersetup", "vspace", "hspace", "rule", "SI", "si", "num", "qty", "unit", "ang"]);
const keyCommand = (name: string, first: boolean) => KEY_ALL.has(name) || (first && (KEY_FIRST.has(name) || /^[A-Za-z]*(?:ref|cite[A-Za-z]*)$/.test(name)));

/** Where the group closing at `close` (a } or ]) opens, or -1. */
function openOf(doc: string, close: number): number {
  const shut = doc[close], open = shut === "}" ? "{" : "[";
  let depth = 0;
  for (let i = close; i >= Math.max(0, close - 2000); i--) {
    if (escapedAt(doc, i)) continue;
    if (doc[i] === shut) depth++;
    else if (doc[i] === open && --depth === 0) return i;
  }
  return -1;
}
/** Whether `pos` is in a key, file name or length argument (\ref{…}, \includegraphics[…]{…}, \setlength{…}{…}). */
function inKey(doc: string, pos: number): boolean {
  let depth = 0, open = -1, bracketShut = false;
  for (let i = pos - 1; i >= Math.max(0, pos - 2000); i--) {
    const c = doc[i];
    if (c === "\n" && /\n[ \t\r]*$/.test(doc.slice(Math.max(0, i - 20), i))) break; // a paragraph is never a key
    if (!"{}[]".includes(c) || escapedAt(doc, i)) continue;
    if (c === "}") depth++;
    else if (c === "{") { if (depth === 0) { open = i; break; } depth--; }
    else if (depth === 0) {
      if (c === "]") bracketShut = true;
      else if (!bracketShut) { open = i; break; }
      else bracketShut = false;
    }
  }
  if (open < 0) return false;
  let at = open, braces = 0;
  for (let n = 0; n < 6; n++) {
    while (at > 0 && /[ \t*]/.test(doc[at - 1])) at--;
    const c = doc[at - 1];
    if ((c !== "}" && c !== "]") || escapedAt(doc, at - 1)) break;
    const start = openOf(doc, at - 1);
    if (start < 0) return false;
    if (c === "}") braces++;
    at = start;
  }
  const name = /(?<!\\)(?:\\\\)*\\([A-Za-z@]+)$/.exec(doc.slice(Math.max(0, at - 40), at))?.[1];
  return !!name && keyCommand(name, braces === 0);
}
/** Why no mark may go at `pos`: in a % comment, in verbatim text, in a key. */
function placeReason(doc: string, pos: number, unsafe: [number, number][]): TrackReason | null {
  for (const [a, b] of unsafe) {
    if (doc[a] === "%" ? a < pos && pos <= b : a < pos && pos < b) return doc[a] === "%" ? "commented" : "verbatim";
  }
  return inKey(doc, pos) ? "key" : null;
}
const inside = (m: Mark, from: number, to: number) => (from >= m.body[0] && to <= m.body[1]) || (!!m.old && from >= m.old[0] && to <= m.old[1]);
/** An edit that takes part of a mark's syntax, or (removing text) a whole mark. */
const touchesMarks = (marks: Mark[], from: number, to: number) =>
  marks.some((m) => m.from < to && from < m.to && !inside(m, from, to) && !(from < to && from <= m.from && m.to <= to)) ||
  (from < to && marks.some((m) => from <= m.from && m.to <= to));

/** A decision for from…to, made a real edit there when it is "as typed" (the caller would apply it elsewhere). */
const orPlain = (d: TrackDecision, from: number, to: number): TrackDecision => d.edit ? d : { reason: d.reason, edit: { from, to, insert: "", cursor: from } };
/** A mark removed whole, without a command before it taking the letters after it. */
function withoutMark(doc: string, m: Mark): TrackDecision {
  const [e] = joinEdits(doc, [{ from: m.from, to: m.to, insert: "" }]);
  return { edit: { ...e, cursor: e.from + e.insert.length } };
}
/** Backspace or Delete on the character at `at` when it is a mark's own syntax (its backslash, options or braces):
 *  over a deletion or a comment it goes on to the text beyond, into an insertion or a highlight to its text. One's own
 *  empty insertion goes. Null when `at` is not a mark's syntax. */
function keyOnMark(doc: string, marks: Mark[], at: number, id: string, backward: boolean): TrackDecision | null {
  const m = marks.find((m) => m.from <= at && at < m.to && !(at >= m.body[0] && at < m.body[1]) && !(m.old && at >= m.old[0] && at < m.old[1]));
  if (!m) return null;
  const empty = m.body[0] === m.body[1];
  if (empty && m.kind === "added" && m.id === id) return withoutMark(doc, m);
  const textual = !empty && (m.kind === "added" || m.kind === "highlight" || m.kind === "replaced");
  const head = at < m.body[0];
  const next = backward ? (!head && textual ? m.body[1] - 1 : m.from - 1) : (head && textual ? m.body[0] : m.to);
  // nothing beyond the mark, or nothing there that can be removed with a mark: the caret only moves past it
  const past: TrackEdit = { from: at, to: at, insert: "", cursor: backward ? m.from : m.to };
  if (next < 0 || next >= doc.length) return { edit: past };
  const d = trackEdit(doc, next, next + 1, "", id, { backward });
  return d.reason && !d.edit ? { reason: d.reason, edit: past } : orPlain(d, next, next + 1);
}

/** One edit (`text` put in place of from…to) with tracking on. `caret`: where the editor puts the cursor in `text`. */
export function trackEdit(doc: string, from: number, to: number, text: string, id: string, { backward = false, caret = text.length } = {}): TrackDecision {
  const begin = doc.indexOf("\\begin{document}");
  if (begin >= 0 && from < begin) return {}; // the preamble isn't tracked
  const removed = doc.slice(from, to);
  const marks = scanMarks(doc);
  const open = (kind: string) => `\\${kind}[id=${id}]{`;
  const edit = (from: number, to: number, insert: string, cursor: number): TrackDecision => ({ edit: { from, to, insert, cursor } });

  if (!text && to - from === 1) {
    // one Backspace or Delete on a mark's backslash or brace acts on the text next to it, as in Word
    const step = keyOnMark(doc, marks, from, id, backward);
    if (step) return step;
    // ... and on either half of \% (\&, \_ …) it takes both, as the one character they print. In one's own insertion
    // also \\, whose half would hide the mark's brace (elsewhere it would be struck out, not safe in every template)
    const own = addedBodyAt(marks, from, id);
    const symbol = own && to <= own.body[1] ? /^[^A-Za-z@\s]$/ : /^[^A-Za-z@\\\s]$/;
    const wide = symbol.test(removed) && ESCAPING_END.test(doc.slice(Math.max(0, from - 100), from)) ? [from - 1, to] :
      removed === "\\" && !escapedAt(doc, from) && symbol.test(doc[to] ?? "") ? [from, to + 1] : null;
    // (in verbatim text and % comments a backslash is only a character)
    if (wide && !untouchable(doc).some(([a, b]) => a < to && from < b)) return orPlain(trackEdit(doc, wide[0], wide[1], "", id, { backward }), wide[0], wide[1]);
  }
  // an edit that joins or splits backslashes so that a mark's own backslash (\a + \deleted… is \\deleted…) or, by a
  // removal, a brace or a % is escaped, or no longer is, doesn't happen: the caret only moves
  {
    const run = (s: string) => /\\*$/.exec(s)![0].length;
    const right = /^\\*/.exec(doc.slice(to, to + 100))![0].length, after = to + right;
    const lead = run(doc.slice(Math.max(0, from - 100), from) + text), was = run(doc.slice(Math.max(0, after - 200), after));
    const head = right > 0 && marks.some((m) => m.from === after - 1);
    // a backslash typed right in front of a mark: the next key makes it a command of its own again
    const pending = text === "\\" && lead === 1 && right === 1;
    if ((lead + right) % 2 !== was % 2 && (head ? !pending : !text && /[{}%]/.test(doc[after] ?? "")) &&
      !untouchable(doc).some(([a, b]) => a < Math.max(to, from + 1) && from < b)) {
      const at = text || backward ? from : to;
      return { reason: "command", edit: { from: at, to: at, insert: "", cursor: at } };
    }
  }

  if (text === "}" && from === to) {
    // "}" typed at the end of a mark's text (closeBrackets only steps over the braces it typed itself) closes the
    // group after the mark, not the mark
    let at = from;
    for (let m = marks.find((m) => m.body[1] === at || m.old?.[1] === at); m; m = marks.find((m) => m.body[1] === at || m.old?.[1] === at)) at = m.to;
    if (at !== from) return doc[at] === "}" ? { edit: { from: at, to: at, insert: "", cursor: at + 1 } } : { reason: "braces", edit: { from: at, to: at, insert: "}", cursor: at + 1 } };
  }

  // inside one's own insertion, an edit is just an edit; a block typed or pasted there splits it,
  // so the block itself stays outside the mark
  const inAdded = addedBodyAt(marks, from, id);
  if (inAdded && to <= inAdded.body[1]) {
    // all of it removed again: the mark goes too
    if (!text && from === inAdded.body[0] && to === inAdded.body[1]) return withoutMark(doc, inAdded);
    const reason = untrackableReason(text);
    if (!reason || reason === "braces") return {};
    if (cutsCommand(doc, from, to) || ESCAPING_END.test(text)) return { reason: "command" };
    // a % hides the rest of its line: split there, the reopened mark would lose its brace on a later line
    if (reason === "comment" && doc.slice(to, inAdded.body[1]).includes("\n")) return { reason };
    return { reason, edit: { from, to, insert: `}${text}${open("added")}`, cursor: from + 1 + caret } };
  }
  // inside a deletion, the text is already gone: leave it alone
  if (marks.some((m) => m.kind === "deleted" && from >= m.body[0] && to <= m.body[1])) return {};
  if (touchesMarks(marks, from, to)) return { reason: "markup" };
  const unsafe = untouchable(doc);
  const place = placeReason(doc, from, unsafe) ?? (to > from ? placeReason(doc, to, unsafe) : null);
  if (place) return { reason: place };
  if (cutsCommand(doc, from, to, text) || ESCAPING_END.test(text)) {
    // a backslash typed last in one's own insertion hides the mark's brace until the next key, which lands in it again
    const next = doc.slice(0, from) + text + doc.slice(to);
    const own = addedBodyAt(scanMarks(next), from, id);
    return own && from + text.length <= own.body[1] ? {} : { reason: "command" };
  }
  // a block, or text a mark can't hold: in as it is, untracked. So is a lone brace (typed where closeBrackets
  // doesn't pair it): \added{{} would close the author's group with the mark's own brace.
  const reason = untrackableReason(text) ?? untrackableReason(removed) ?? (FRAGILE.test(removed) ? "fragile" : null);
  if (reason) return { reason };

  if (!removed) {
    // typing: right after one's own insertion, it goes on inside it, unless a command ends it (\LaTeX + s is \LaTeXs)
    const before = marks.find((m) => m.kind === "added" && m.id === id && m.to === from);
    if (before && !(/(?<!\\)(?:\\\\)*\\[A-Za-z@]+$/.test(doc.slice(before.body[0], before.body[1])) && /^[A-Za-z@\s]/.test(text))) return edit(before.body[1], from, text + "}", before.body[1] + caret);
    const head = open("added");
    return edit(from, from, `${head}${text}}`, from + head.length + caret);
  }
  if (!text) {
    // backspacing into the text before one's own deletion: it joins that deletion
    const after = marks.find((m) => m.kind === "deleted" && m.id === id && m.from === to);
    if (after) return edit(from, after.body[0], doc.slice(after.from, after.body[0]) + removed, backward ? from : after.to);
    // deleting forwards after one's own deletion: it joins that one
    const before = marks.find((m) => m.kind === "deleted" && m.id === id && m.to === from);
    if (before) return edit(before.body[1], to, `${removed}}`, backward ? before.from : before.body[1] + removed.length + 1);
    const block = `${open("deleted")}${removed}}`;
    return edit(from, to, block, backward ? from : from + block.length);
  }
  // replacing a selection: the old text deleted, the new added
  const deleted = `${open("deleted")}${removed}}`;
  const head = open("added");
  return edit(from, to, `${deleted}${head}${text}}`, from + deleted.length + head.length + caret);
}

/** A comment on from…to (a \highlight carrying it), or at `from` when nothing is selected. The note is plain text,
 *  escaped as Word mode escapes it; checkNote() of word-review.ts has to accept it first. */
export function commentEdit(doc: string, from: number, to: number, id: string, note: string): TrackDecision {
  const begin = doc.indexOf("\\begin{document}");
  if (begin >= 0 && from < begin) return { reason: "preamble" };
  const selected = doc.slice(from, to);
  const marks = scanMarks(doc);
  const reason = untrackableReason(selected) ?? (FRAGILE.test(selected) ? "fragile" : null) ??
    (cutsCommand(doc, from, to, from === to ? "\\comment" : "") ? "command" : null) ??
    (marks.some((m) => m.from < to && from < m.to && !inside(m, from, to) && !(from <= m.from && m.to <= to)) ? "markup" : null);
  if (reason) return { reason };
  const unsafe = untouchable(doc);
  const place = placeReason(doc, from, unsafe) ?? (to > from ? placeReason(doc, to, unsafe) : null);
  if (place) return { reason: place };
  const plain = note.replace(/\s+/g, " ").trim();
  const insert = from === to ? commentSource(id, plain) : `\\highlight${highlightOptions(id, plain)}{${selected}}`;
  return { edit: { from, to, insert, cursor: from + insert.length } };
}

/** The marks Accept All, Reject All and the Review panel may settle: none in verbatim text, \verb or a % comment. */
function settleable(doc: string, marks: Mark[]): Mark[] {
  const unsafe = untouchable(doc);
  return marks.filter((m) => !unsafe.some(([a, b]) => a < m.to && b > m.from));
}

/** Accepting or rejecting one mark (a comment is resolved either way). A change takes the marks inside it along;
 *  resolving a comment keeps the changes inside it, which are then settled on their own. */
export function resolutionEdit(doc: string, mark: Mark, accept: boolean): { from: number; to: number; insert: string } {
  const body = resolve(doc, mark, accept);
  const insert = mark.kind === "highlight" || mark.kind === "comment" ? body : resolveAll(body, accept);
  return joinEdits(doc, [{ from: mark.from, to: mark.to, insert }])[0];
}

/** Every change of the file accepted or rejected and every comment resolved, one edit per outermost mark. */
export function resolveFileEdits(doc: string, accept: boolean): { edits: { from: number; to: number; insert: string }[]; settled: number; left: number } {
  const all = scanMarks(doc);
  const safe = settleable(doc, all);
  const outer = safe.filter((m) => !safe.some((o) => o !== m && o.from <= m.from && o.to >= m.to));
  const edits = joinEdits(doc, outer.map((m) => ({ from: m.from, to: m.to, insert: resolveAll(resolve(doc, m, accept), accept) })));
  const settled = all.filter((m) => outer.some((o) => o.from <= m.from && m.to <= o.to)).length;
  return { edits, settled, left: all.length - settled };
}

/** The marks the Review panel lists: those inside a change are settled with it, those inside a comment on their own. */
export function reviewMarks(text: string): Mark[] {
  const safe = settleable(text, scanMarks(text));
  return safe.filter((m) => !safe.some((o) => o !== m && o.kind !== "highlight" && o.from <= m.from && o.to >= m.to));
}
