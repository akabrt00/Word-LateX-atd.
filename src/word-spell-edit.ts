// WORD-SPELL-001: the pure part of spell check in Word mode that the page uses (word-spell-ui.ts): a correction as one
// ordinary transaction, the marks following an edit, the word under the pointer and the status bar text.
// Only builds transactions and reads documents; nothing here dispatches or touches the page.
import type { Node } from "prosemirror-model";
import { TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import type { SpellWord } from "./word-spell.ts";

/** The text a found word covers now; an atom counts as a character that is in no word. */
const covered = (doc: Node, w: SpellWord) => doc.textBetween(w.from, w.to, "", "\ufffc");
const COMBINING = /\p{M}/u;
const highHalf = (s: string, i: number) => i > 0 && /[\ud800-\udbff]/u.test(s[i - 1]);

/**
 * The part of `word` that differs from `guess`: [start, end) in the word and its replacement. A letter is never
 * split from its accent, nor a surrogate pair. Both from the first and the last character, so a shorter guess
 * keeps as much of the original text (and its formatting) as it can.
 */
export function changedPart(word: string, guess: string): { start: number; end: number; insert: string } {
  let start = 0;
  while (start < word.length && start < guess.length && word[start] === guess[start]) start++;
  while (start > 0 && (highHalf(word, start) || COMBINING.test(word[start] ?? "") || COMBINING.test(guess[start] ?? ""))) start--;
  let tail = 0;
  while (tail < word.length - start && tail < guess.length - start && word[word.length - 1 - tail] === guess[guess.length - 1 - tail]) tail++;
  // The kept end must not start with an accent or the second half of a pair: give the letter before it back.
  while (tail > 0 && (COMBINING.test(word[word.length - tail]) || /[\udc00-\udfff]/u.test(word[word.length - tail]))) tail--;
  return { start, end: word.length - tail, insert: guess.slice(start, guess.length - tail) };
}

/**
 * A correction of a found word to `guess` as one transaction over exactly that word, or a message when the text there
 * changed meanwhile. `whole` (with tracked changes on) replaces the whole word, so the tracked change shows the word
 * and not a few letters; otherwise only the differing letters are replaced and the formatting of the rest stays.
 * It carries no format meta: with tracked changes on, the tracker of the page marks it like typing (word-edit.ts).
 */
export function correctionTr(state: EditorState, hit: SpellWord, guess: string, whole: boolean): Transaction | string {
  const doc = state.doc;
  if (hit.from < 0 || hit.to > doc.content.size || hit.from >= hit.to || covered(doc, hit) !== hit.word) {
    return "Slovo se mezitím změnilo. Klikněte na něj pravým tlačítkem znovu.";
  }
  // A suggestion may be two words, never a line break.
  if (!guess.trim() || /[\r\n\t\u2028\u2029]/u.test(guess)) return "Tuto opravu nejde použít.";
  if (guess === hit.word) return "Slovo už je napsané takto.";
  const part = whole ? { start: 0, end: hit.word.length, insert: guess } : changedPart(hit.word, guess);
  const from = hit.from + part.start, to = hit.from + part.end;
  const $from = doc.resolve(from);
  const marks = from < to ? $from.marksAcross(doc.resolve(to)) ?? $from.marks() : $from.marks();
  const tr = part.insert ? state.tr.replaceWith(from, to, state.schema.text(part.insert, marks)) : state.tr.delete(from, to);
  const end = tr.mapping.map(hit.to);
  // The caret goes after the corrected word, as after typing it. "spell" makes it its own step of Zpět (Ctrl+Z).
  return tr.setSelection(TextSelection.create(tr.doc, Math.min(end, tr.doc.content.size))).setMeta("uiEvent", "spell");
}

/**
 * The marked words after the document changed from `before` to `after`: the words before the change stay, the ones
 * after it move with it and the ones it touches are dropped until the next check.
 */
export function shiftWords(words: readonly SpellWord[], before: Node, after: Node): SpellWord[] {
  if (before === after) return [...words];
  const start = before.content.findDiffStart(after.content);
  if (start === null) return [...words];
  const end = before.content.findDiffEnd(after.content);
  let endA = end?.a ?? before.content.size, endB = end?.b ?? after.content.size;
  const overlap = start - Math.min(endA, endB);
  if (overlap > 0) { endA += overlap; endB += overlap; }
  const out: SpellWord[] = [];
  for (const w of words) {
    if (w.to < start) out.push(w);
    else if (w.from > endA) out.push({ word: w.word, from: w.from + endB - endA, to: w.to + endB - endA });
  }
  return out;
}

/** The marked word at a document position (from its first letter to just after its last one). */
export function wordAt(words: readonly SpellWord[], pos: number): SpellWord | null {
  return words.find(w => w.from <= pos && pos <= w.to) ?? null;
}

/** "on": checking; "off": turned off in the settings; "missing": no Czech checker on this computer; "unknown": not asked yet. */
export type SpellState = "on" | "off" | "missing" | "unknown";
/** The language item of the status bar: it says Czech, and whether the text is really checked. */
export function spellLabel(state: SpellState): { text: string; title: string } {
  switch (state) {
    case "on": return { text: "Čeština", title: "Kontrola pravopisu: čeština. Na podtržené slovo klikněte pravým tlačítkem, nabídne opravy." };
    case "off": return { text: "Čeština · kontrola vypnutá", title: "Kontrola pravopisu je vypnutá v nastavení programu." };
    case "missing": return { text: "Čeština · bez kontroly pravopisu", title: MISSING_HINT };
    default: return { text: "Čeština", title: "Jazyk textu: čeština." };
  }
}
export const MISSING_NOTE = "Kontrola pravopisu tu nefunguje: počítač nemá český slovník pro kontrolu pravopisu. Text se proto nepodtrhává.";
const MISSING_HINT = "Počítač nemá český slovník pro kontrolu pravopisu. Ve Windows ho přidáte s jazykem Čeština (Nastavení → Čas a jazyk → Jazyk a oblast); pak program spusťte znovu.";
