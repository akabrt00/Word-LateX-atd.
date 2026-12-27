// ux-a11y-3: in Word mode the LaTeX editor is only hidden, so a command that works on it (a shortcut, the menu or
// the command palette) would change text nobody sees, maybe before \documentclass. Those are off in Word mode;
// the comment and tracking shortcuts press the matching buttons of the Revize tab instead.
import type { Command } from "./commands";

/** Commands that act on the text editor (its cursor, selection or view). */
const EDITOR_ONLY = new Set([
  "review.next", "review.accept", "review.reject", "review.acceptAll", "review.rejectAll", "review.hideInPdf",
  "edit.comment", "edit.equation", "edit.table", "edit.tikz", "edit.tikzInsert", "edit.ai", "edit.snippets", "edit.cite", "edit.zotero",
  "edit.find", "edit.copyLatex", "view.zoomIn", "view.zoomOut", "view.zoomReset", "view.focus", "build.showInPdf",
]);
/** Word's own shortcuts: the command presses this button of the ribbon in Word mode. */
export const WORD_BUTTONS: Record<string, string> = { "review.comment": "wv-comment", "review.track": "wv-track" };

/** Whether a command works in this mode (Word mode routes WORD_BUTTONS commands to its ribbon). */
export const allowedIn = (mode: string | undefined, id: string) => mode !== "word" || !EDITOR_ONLY.has(id);

/** Applies allowedIn and WORD_BUTTONS to registered commands. */
export function gateWordMode(commands: Command[]) {
  const mode = () => document.documentElement.dataset.labMode;
  const ribbon = (id: string) => document.getElementById(id) as HTMLButtonElement | null;
  for (const command of commands) {
    const { enabled, run } = command;
    const button = WORD_BUTTONS[command.id];
    if (button) {
      command.enabled = () => (mode() === "word" ? !!ribbon(button) && !ribbon(button)!.disabled : enabled?.() ?? true);
      command.run = () => (mode() === "word" ? ribbon(button)?.click() : run.call(command));
    } else if (!allowedIn("word", command.id)) {
      command.enabled = () => allowedIn(mode(), command.id) && (enabled?.() ?? true);
    }
  }
}
