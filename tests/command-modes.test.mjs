// ux-a11y-3: Word mode never runs a command on the hidden LaTeX editor.
import test from "node:test";
import assert from "node:assert/strict";
import { allowedIn, gateWordMode, WORD_BUTTONS } from "../src/command-modes.ts";

test("in Word mode no command edits the hidden LaTeX source; save, compile and open still work", () => {
  for (const id of ["review.next", "review.accept", "review.reject", "review.acceptAll", "review.rejectAll", "review.hideInPdf",
    "edit.comment", "edit.equation", "edit.tikz", "edit.ai", "edit.cite", "edit.find", "view.zoomIn", "view.zoomOut", "view.zoomReset"]) {
    assert.equal(allowedIn("word", id), false, id);
    assert.equal(allowedIn("latex", id), true, id);
    assert.equal(allowedIn("hybrid", id), true, id);
  }
  for (const id of ["file.save", "build.compile", "file.open", "file.newProject", "view.palette", "file.savePdf"]) assert.equal(allowedIn("word", id), true, id);
});

test("Word's comment and tracking shortcuts press the buttons of the Revize tab", () => {
  assert.deepEqual(WORD_BUTTONS, { "review.comment": "wv-comment", "review.track": "wv-track" });
});

test("gateWordMode: in Word mode the editor commands are off and Ctrl+Alt+M presses Nový komentář; in LaTeX mode all is as before", () => {
  const clicks = [], ran = [];
  const button = { disabled: false, click: () => clicks.push("wv-comment") };
  const root = { dataset: { labMode: "word" } };
  globalThis.document = { documentElement: root, getElementById: (id) => (id === "wv-comment" ? button : null) };
  try {
    const commands = [
      { id: "review.comment", run: () => ran.push("comment"), enabled: () => true },
      { id: "review.track", run: () => ran.push("track") },
      { id: "edit.equation", run: () => ran.push("equation"), enabled: () => true },
      { id: "file.save", run: () => ran.push("save") },
    ];
    gateWordMode(commands);
    const [comment, track, equation, save] = commands;
    assert.equal(equation.enabled(), false);
    assert.equal(save.enabled, undefined);
    assert.equal(track.enabled(), false, "no #wv-track button: off");
    assert.equal(comment.enabled(), true);
    comment.run();
    assert.deepEqual(clicks, ["wv-comment"]);
    button.disabled = true;
    assert.equal(comment.enabled(), false);
    root.dataset.labMode = "latex";
    assert.equal(equation.enabled(), true);
    assert.equal(track.enabled(), true);
    comment.run(); track.run();
    assert.deepEqual(ran, ["comment", "track"]);
  } finally { delete globalThis.document; }
});
