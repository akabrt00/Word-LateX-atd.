// WORD-SPELL-001: the words of the editable text that the spell checker is asked about, and what it answered.
// Pure: only reads the document. The places are the same ProseMirror positions as Find (word-find.ts) uses, so a
// correction can be an ordinary transaction over exactly that range.
import type { Node } from "prosemirror-model";
import { acceptedWord } from "./prose.ts";
import { TEXT_ENVIRONMENTS } from "./word-paper.ts";

export type SpellLang = "cs" | "en";
export type SpellWord = { word: string; from: number; to: number };

/** A place in the block's text that belongs to no word: an atom (formula, citation, reference, raw LaTeX, break). */
const GAP = "\n";
// Letters with their accents and digits make a word; an apostrophe between letters stays inside (student’s, don't).
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)*/gu;
const SPACE = /[\s\u00a0\u2000-\u200b\u202f\u205f\u3000]/u;
/** Pieces of text that are not prose: web addresses, e-mails, files and paths, identifiers. */
function technical(chunk: string): boolean {
  return /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)/iu.test(chunk) || /[@_\\]/u.test(chunk) || /[\p{L}\p{N}]\.[\p{L}\p{N}]/u.test(chunk)
    || /:\//u.test(chunk) || /^\//u.test(chunk) || (chunk.match(/\//gu)?.length ?? 0) > 1;
}
/** Words a checker would only get wrong: with a digit, of one letter, an abbreviation in capitals, a name like LaTeX or iPhone. */
function skipped(word: string): boolean {
  if (/\p{N}/u.test(word)) return true;
  const letters = word.replace(/[\p{M}'’]/gu, "");
  if ([...letters].length < 2) return true;
  if (letters === letters.toLocaleUpperCase("cs") && letters !== letters.toLocaleLowerCase("cs")) return true;
  return /^.[\s\S]*\p{Lu}/u.test(letters);
}

/**
 * The words of each paragraph, heading or list item, in document order. A word may span formatting (bold inside a
 * word) but not an atom, a space or a block boundary. Skipped: formulas, citations, references, footnotes and raw LaTeX
 * (and a word that touches raw LaTeX, which may be a part of it), monospace text, web addresses, e-mails, file names,
 * words with digits, abbreviations in capitals and words of one letter.
 */
export function spellWords(doc: Node): SpellWord[] {
  const out: SpellWord[] = [];
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return true;
    // Review: a 150-page chapter is one editor; only the paragraphs that changed are read again (nodes are immutable).
    let words = blockCache.get(block);
    if (!words) blockCache.set(block, words = blockWords(block));
    for (const w of words) out.push({ word: w.word, from: pos + 1 + w.from, to: pos + 1 + w.to });
    return false;
  });
  return out;
}
const blockCache = new WeakMap<Node, SpellWord[]>();
const HYPHEN = /[-\u2010\u2011]/u;
/** The words of one textblock, with places counted from the start of its content. */
function blockWords(block: Node): SpellWord[] {
  const out: SpellWord[] = [];
  let text = "";
  const at: number[] = [], hidden: boolean[] = [], glue: boolean[] = [];
  block.forEach((child, offset) => {
    if (child.isText) {
      const mono = child.marks.some(m => m.type.name === "mono");
      for (let i = 0; i < child.text!.length; i++) { text += child.text![i]; at.push(offset + i); hidden.push(mono); glue.push(false); }
    } else {
      text += GAP; at.push(offset);
      // Raw LaTeX may stand inside a word (an accent written as \v{c}); the letters around it are not a whole word.
      hidden.push(child.type.name === "raw");
      // Review: a formula with an ending ($n$-tý, $x$-ová) gives a piece of a word, not a word.
      glue.push(child.type.name === "raw" || child.type.name === "math");
    }
  });
  /** Whether a formula or raw LaTeX stands right at `edge` (stepping over hyphens), going by `step`. */
  const glued = (edge: number, step: 1 | -1) => {
    let k = edge;
    while (k >= 0 && k < text.length && HYPHEN.test(text[k])) k += step;
    return k >= 0 && k < text.length && text[k] === GAP && glue[k];
  };
  // Chunks between spaces and atoms: a web address or a file name is skipped whole.
  let i = 0;
  while (i < text.length) {
    if (SPACE.test(text[i]) || text[i] === GAP) { i++; continue; }
    let end = i;
    while (end < text.length && !SPACE.test(text[end]) && text[end] !== GAP) end++;
    const chunk = text.slice(i, end);
    if (!technical(chunk)) {
      for (const m of chunk.matchAll(WORD)) {
        const from = i + m.index!, to = from + m[0].length;
        if (glued(from - 1, -1) || glued(to, 1) || hidden.slice(from, to).some(Boolean) || skipped(m[0])) continue;
        out.push({ word: m[0], from: at[from], to: at[to - 1] + 1 });
      }
    }
    i = end;
  }
  return out;
}

const ENGLISH = new Set([TEXT_ENVIRONMENTS.abstractEN, TEXT_ENVIRONMENTS.keywordsEN].map(label => "env:" + label));
/**
 * The language of each block of a paper, from the `look` of its blocks (word-paper.ts): the text between the title of
 * the English abstract or English keywords and its end is English, also a quotation inside it.
 */
export function blockLanguages(looks: readonly (string | undefined)[], base: SpellLang = "cs"): SpellLang[] {
  const open: SpellLang[] = [];
  return looks.map(look => {
    const now = open[open.length - 1] ?? base;
    if (look?.startsWith("env:")) { open.push(ENGLISH.has(look) ? "en" : now); return now; }
    if (look === "end") { open.pop(); return open[open.length - 1] ?? base; }
    return now;
  });
}

/** Distinct words in batches: the checker answers a batch much faster than the same words one by one. */
export function spellBatches(words: readonly string[], size = 200): string[][] {
  const unique = [...new Set(words)], out: string[][] = [];
  for (let i = 0; i < unique.length; i += size) out.push(unique.slice(i, i + size));
  return out;
}

const MAX_KNOWN = 50000;
/** What the checker answered, per language and word, and what the student ignored or added during this session. */
export class SpellMemory {
  private known = new Map<string, boolean>(); // lang + " " + word -> misspelled
  private own: Set<string>;
  /** `own` holds the ignored and added words; the page shares one set with the LaTeX editor (prose.ts sessionWords). */
  constructor(own: Set<string> = new Set()) { this.own = own; }
  private key = (lang: SpellLang, word: string) => lang + " " + word;
  /** Words not asked about yet, each once. */
  missing(lang: SpellLang, words: readonly string[]): string[] {
    return [...new Set(words)].filter(w => !this.known.has(this.key(lang, w)) && !acceptedWord(w, this.own));
  }
  record(lang: SpellLang, asked: readonly string[], bad: readonly string[]) {
    if (this.known.size > MAX_KNOWN) this.known.clear();
    const wrong = new Set(bad);
    for (const word of asked) this.known.set(this.key(lang, word), wrong.has(word));
  }
  /** True when misspelled, false when correct or ignored, undefined when not asked yet. */
  bad(lang: SpellLang, word: string): boolean | undefined {
    if (acceptedWord(word, this.own)) return false;
    return this.known.get(this.key(lang, word));
  }
  /** "Ignorovat": only until the program is closed. */
  ignore(word: string) { this.own.add(word); }
  /** After the word was added to the student's own dictionary. */
  learn(word: string) { this.own.add(word); }
  clear() { this.known.clear(); this.own.clear(); }
}

/**
 * Asks about the words not remembered yet, batch by batch. `ask` returns the misspelled ones of a batch. False when a
 * batch failed: its words stay unknown (nothing is marked) and are asked about next time.
 */
export async function checkWords(memory: SpellMemory, lang: SpellLang, words: readonly string[],
  ask: (batch: string[], lang: SpellLang) => Promise<string[]>): Promise<boolean> {
  let ok = true;
  for (const batch of spellBatches(memory.missing(lang, words))) {
    try { memory.record(lang, batch, await ask(batch, lang)); } catch { ok = false; }
  }
  return ok;
}

/** The found words the checker called misspelled. */
export function misspelled(memory: SpellMemory, lang: SpellLang, words: readonly SpellWord[]): SpellWord[] {
  return words.filter(w => memory.bad(lang, w.word) === true);
}
