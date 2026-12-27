// Track changes and comments in the editor. With tracking on, what you type is wrapped in
// \added{…} and what you delete in \deleted{…} (the `changes` package), so the source itself
// carries the history; the marks are drawn in colour, and each can be accepted or rejected.
import { Annotation, EditorState, StateField, Transaction, type Extension, type TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { $, localKeys, mainFile, root, setStatus, wordStep } from "./core";
import { promptInput } from "./palette";
import { profile } from "./profile";
import { changeFile } from "./external-write";
import { activeEditor } from "./split";
import { openTabs } from "./tabs";
import { commentEdit, resolutionEdit, resolveFileEdits, trackEdit, type TrackReason } from "./track-edit";
import { changesFinal, initials, markAt, preambleEdits, preambleParts, scanMarks, type Mark } from "./trackmarkup";
import { checkNote } from "./word-review";

/** Tracking on or off (a project setting, set by settings.ts), and who is writing. A view that
 *  asks for the reviewer's name itself sets `author`, so the marks and the preamble use the same id. */
export const trackPrefs: { on: boolean; author: { id: string; name: string } | null } = { on: false, author: null };
export const author = () => trackPrefs.author ?? { id: initials(profile.name), name: profile.name.trim() || "Me" };

/** Edits that insert whole blocks (an imported chapter's \input, an environment, a heading) or
 *  would otherwise break a mark go in untracked; this tells the author why. */
const WHY: Record<TrackReason, string> = {
  paragraph: "a change across paragraphs can't be marked in LaTeX",
  structure: "an \\input, environment or heading can't go inside a mark",
  comment: "a % comment would hide the end of the mark",
  braces: "unbalanced braces would break the mark",
  command: "a mark can't start or end inside a command name",
  key: "a label, citation key, file name or length can't hold a mark",
  verbatim: "verbatim text would print the mark",
  commented: "text in a % comment isn't part of the paper",
  markup: "the edit cuts through a change or comment mark",
  fragile: "a footnote, citation, reference or label can't be struck out or highlighted in LaTeX",
  preamble: "the preamble can't hold marks",
};
const untracked = (reason: TrackReason) => queueMicrotask(() => setStatus(`Not tracked: ${WHY[reason]}`));

/** Marks transactions this module made, so they aren't tracked themselves. */
const own = Annotation.define<boolean>();

// ---------- tracking ----------
const tracker = EditorState.transactionFilter.of((tr): Transaction | TransactionSpec | readonly TransactionSpec[] => {
  if (!trackPrefs.on || !tr.docChanged || tr.annotation(own)) return tr;
  // typing, deleting, pasting, completing: what the author writes. Not the TikZ canvas or drags.
  if (!(tr.isUserEvent("input") || tr.isUserEvent("delete")) || tr.isUserEvent("input.tikz") || tr.isUserEvent("input.drag")) return tr;
  // WORD-REV-002: a paragraph patch of Word mode is tracked there already (word-track.ts), never wrapped again here.
  if (tr.isUserEvent("input.type.word") || tr.annotation(wordStep)) return tr;
  const changes: { from: number; to: number; text: string }[] = [];
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => changes.push({ from: fromA, to: toA, text: inserted.toString() }));
  if (changes.length !== 1) return tr; // several cursors: left as typed
  const { from, to, text } = changes[0];
  const head = tr.newSelection.main.head - from;
  const caret = head >= 0 && head <= text.length ? head : text.length;
  const { reason, edit } = trackEdit(tr.startState.doc.toString(), from, to, text, author().id, { backward: tr.isUserEvent("delete.backward"), caret });
  if (reason) untracked(reason);
  if (!edit) return tr;
  return {
    changes: { from: edit.from, to: edit.to, insert: edit.insert },
    selection: { anchor: edit.cursor },
    annotations: [own.of(true), Transaction.userEvent.of(tr.annotation(Transaction.userEvent) ?? "input")],
    scrollIntoView: true,
  };
});

// ---------- drawing the marks ----------
const markup = (cls: string, title?: string) => Decoration.mark({ class: cls, attributes: title ? { title } : undefined });

function decorate(state: EditorState): DecorationSet {
  const ranges = [];
  for (const m of scanMarks(state.doc.toString())) {
    const who = m.id ? ` by ${m.id}` : "";
    const quiet = markup("cm-tc-cmd");
    if (m.body[0] > m.from) ranges.push(quiet.range(m.from, m.body[0]));
    const body = { added: "cm-tc-added", deleted: "cm-tc-deleted", replaced: "cm-tc-added", comment: "cm-tc-comment", highlight: "cm-tc-highlight" }[m.kind];
    const title = { added: `Added${who}`, deleted: `Deleted${who}`, replaced: `Replaced${who}`, comment: `Comment${who}`, highlight: `${m.note ?? "Comment"}${who ? ` (${m.id})` : ""}` }[m.kind];
    if (m.body[1] > m.body[0]) ranges.push(markup(body, title).range(m.body[0], m.body[1]));
    if (m.old) {
      ranges.push(quiet.range(m.body[1], m.old[0]));
      if (m.old[1] > m.old[0]) ranges.push(markup("cm-tc-deleted", `Replaced${who}`).range(m.old[0], m.old[1]));
      ranges.push(quiet.range(m.old[1], m.to));
    } else if (m.to > m.body[1]) ranges.push(quiet.range(m.body[1], m.to));
  }
  return Decoration.set(ranges, true);
}

const marksField = StateField.define<DecorationSet>({
  create: decorate,
  update: (value, tr) => (tr.docChanged ? decorate(tr.state) : value),
  provide: (f) => EditorView.decorations.from(f),
});

/** Tracking and the drawn marks, for LaTeX files. */
export function trackExtension(path: string): Extension {
  return path.endsWith(".tex") ? [tracker, marksField] : [];
}

// ---------- the preamble ----------
/** The texts the preamble of `paper` reads. A file that is not in the project comes with LaTeX itself. */
async function readsOf(paper: string, editor: EditorView): Promise<string[]> {
  const known = new Map<string, string | null>(), here = editor.dom.dataset.path;
  for (;;) {
    const missing: string[] = [], parts = preambleParts(paper, (name) => known.get(name) ?? (known.has(name) ? null : (missing.push(name), null)));
    if (!missing.length) return parts;
    for (const name of missing) known.set(name, name === here ? editor.state.doc.toString() : await invoke<string>("read_file", { root, rel: name }).catch(() => null));
  }
}
/** Make sure the paper loads `changes` and knows this author; `final` hides the marks in the PDF (a function decides
 *  it from the paper's text, which may be another file). */
export async function ensurePreamble(editor: EditorView, final?: boolean | ((paper: string) => boolean)): Promise<boolean> {
  const { id, name } = author();
  const applied = (paper: string, edits: [number, string, number][]) =>
    [...edits].sort((a, b) => b[0] - a[0]).reduce((out, [at, insert, length]) => out.slice(0, at) + insert + out.slice(at + length), paper);
  // null: `final` can't be set (the paper loads `changes` in one \usepackage with other packages)
  let others: string[] = [];
  const prepare = (paper: string) => {
    const want = typeof final === "function" ? final(paper) : final;
    const edits = preambleEdits(paper, id, name, want, others);
    return want === undefined || changesFinal(applied(paper, edits)) === want ? edits : null;
  };
  const refused = (file: string) => {
    setStatus(`Load changes in a \\usepackage of its own in ${file} to show or hide the marks in the PDF`, "err");
    return false;
  };
  let doc = editor.state.doc.toString();
  if (/\\documentclass/.test(doc)) {
    others = await readsOf(doc, editor);
    doc = editor.state.doc.toString(); // written in while the files were read
    const edits = prepare(doc);
    if (!edits) return refused(editor.dom.dataset.path || mainFile || "the paper");
    if (edits.length) {
      editor.dispatch({ changes: edits.map(([from, insert, length]) => ({ from, to: from + length, insert })), annotations: own.of(true) });
    }
    return true;
  }
  // the paper is another file: changed on disk when it isn't open with unsaved changes
  if (!mainFile || openTabs.includes(mainFile)) {
    setStatus(`Add \\usepackage{changes} to ${mainFile || "the paper"}'s preamble for the marks to show in the PDF`);
    return false;
  }
  let blocked = false;
  try {
    others = await readsOf(await invoke<string>("read_file", { root, rel: mainFile }), editor);
    await changeFile(mainFile, (paper) => {
      const edits = prepare(paper);
      blocked = !edits;
      return edits?.length ? applied(paper, edits) : null;
    });
  } catch (e) {
    setStatus(`Couldn't update ${mainFile}: ${e instanceof Error ? e.message : e}`, "err");
    return false;
  }
  return blocked ? refused(mainFile) : true;
}

// ---------- commands ----------
const texEditor = (): EditorView | null => {
  const editor = activeEditor();
  if (!editor?.dom.dataset.path?.endsWith(".tex")) {
    setStatus("Open a .tex file first");
    return null;
  }
  return editor;
};

/** A comment on the selection (a highlight carrying it), or at the cursor. */
export function addComment() {
  const editor = texEditor();
  if (!editor) return;
  // refused before the note is written: the selection itself can't carry a comment
  const refused = () => {
    const s = editor.state.selection.main;
    const { reason } = commentEdit(editor.state.doc.toString(), s.from, s.to, author().id, "x");
    if (reason) setStatus(`Can't comment here: ${WHY[reason]}`, "err");
    return !!reason;
  };
  if (refused()) return;
  promptInput({
    placeholder: editor.state.selection.main.empty ? "Comment" : "Comment on the selection",
    hint: "Shown in the margin of the PDF and in the Review panel, with your initials.",
    validate: checkNote,
    submit: async (text) => {
      if (refused()) return;
      await ensurePreamble(editor);
      const s = editor.state.selection.main;
      const { reason, edit } = commentEdit(editor.state.doc.toString(), s.from, s.to, author().id, text);
      if (!edit) return setStatus(`Can't comment here: ${WHY[reason ?? "markup"]}`, "err");
      editor.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, annotations: own.of(true), userEvent: "input" });
      editor.focus();
    },
  });
}

/** Accept or reject the change at the cursor (a comment is resolved either way; the changes inside it stay). */
export function resolveHere(accept: boolean) {
  const editor = texEditor();
  if (!editor) return;
  const doc = editor.state.doc.toString();
  const mark = markAt(scanMarks(doc), editor.state.selection.main.head);
  if (!mark) return setStatus("Put the cursor in a change or a comment");
  applyResolution(editor, mark, accept);
}

export function applyResolution(editor: EditorView, mark: Mark, accept: boolean) {
  const { insert } = resolutionEdit(editor.state.doc.toString(), mark, accept);
  editor.dispatch({ changes: { from: mark.from, to: mark.to, insert }, selection: { anchor: mark.from + insert.length }, annotations: own.of(true), userEvent: "input" });
}

/** Every change in the file accepted or rejected, every comment resolved, as one step. Marks in verbatim text,
 *  \verb or a % comment stay as they are. */
export function resolveFile(accept: boolean) {
  const editor = texEditor();
  if (!editor) return;
  const doc = editor.state.doc.toString();
  if (!scanMarks(doc).length) return setStatus("No changes or comments in this file");
  const { edits, settled, left } = resolveFileEdits(doc, accept);
  const rest = left ? ` ${left} in verbatim text or % comments left as they are.` : "";
  if (!edits.length) return setStatus(`Nothing changed:${rest}`);
  editor.dispatch({ changes: edits, annotations: own.of(true), userEvent: "input" });
  setStatus(localKeys(`${accept ? "Accepted" : "Rejected"} ${settled} change${settled === 1 ? "" : "s"} and comments.${rest} ⌘Z undoes it.`), "ok");
}

/** The cursor to the next change or comment after it (round to the first). */
export function nextChange() {
  const editor = texEditor();
  if (!editor) return;
  const marks = scanMarks(editor.state.doc.toString());
  if (!marks.length) return setStatus("No changes or comments in this file");
  const head = editor.state.selection.main.head;
  const next = marks.find((m) => m.from > head) ?? marks[0];
  editor.dispatch({ selection: { anchor: next.from, head: next.to }, effects: EditorView.scrollIntoView(next.from, { y: "center" }) });
  editor.focus();
}

/** Show the marks in the PDF, or print the paper as if every change were accepted. */
export async function toggleMarksInPdf() {
  const editor = activeEditor();
  if (!editor) return;
  // the state of the paper itself, also when a chapter is open
  let hidden = false;
  const flip = (paper: string) => !(hidden = changesFinal(paper) ?? false);
  if (await ensurePreamble(editor, flip)) setStatus(hidden ? "Changes show in the PDF" : "The PDF shows the paper as if every change were accepted", "ok");
}

/** The status bar says when tracking is on; a click turns it off. */
export function renderTrackStatus() {
  $("sb-track").hidden = !trackPrefs.on;
}
