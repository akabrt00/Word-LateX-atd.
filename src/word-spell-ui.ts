// WORD-SPELL-001: spell check in Word mode. Misspelled words get a wavy underline drawn by the CSS Custom Highlight
// API (like Find), so nothing inside ProseMirror changes: no class, no node, no attribute, no transaction. Checking
// waits for about 600 ms of quiet and asks only about the blocks on screen that changed. A right click on an
// underlined word offers corrections; a correction is one ordinary transaction of that block (one Zpět step, tracked
// like typing when tracked changes are on). WebView2's own speller stays off (spellcheck="false" in word-edit.ts).
import { invoke } from "@tauri-apps/api/core";
import type { Node } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { openContextMenu, type MenuItem } from "./menubar";
import { OWN_WORD_EVENT, sessionWords } from "./prose";
import { checkWords, misspelled, spellWords, SpellMemory, type SpellLang, type SpellWord } from "./word-spell";
import { correctionTr, MISSING_NOTE, shiftWords, spellLabel, wordAt, type SpellState } from "./word-spell-edit";

export type SpellTarget = { view: EditorView; lang: SpellLang };
export type SpellHost = {
  /** The page (#lab-blocks): right clicks and changes are watched there. */
  blocks: HTMLElement;
  /** The editable blocks of the open file, with the language of each. */
  targets: () => SpellTarget[];
  /** Word mode, and the page can be edited (not a selection over more files). */
  active: () => boolean;
  /** The spell check setting (setting-spell). */
  enabled: () => boolean;
  /** Tracked changes are on: a correction replaces the whole word. */
  tracking: () => boolean;
  note: (message: string) => void;
};
/** The calls to the checker; a test may give its own. */
export type SpellBackend = {
  available: (lang: SpellLang) => Promise<boolean>;
  check: (words: string[], lang: SpellLang) => Promise<string[]>;
  suggest: (word: string, lang: SpellLang) => Promise<string[]>;
  learn: (word: string) => Promise<void>;
  ignore: (word: string) => Promise<void>;
};
const tauriBackend: SpellBackend = {
  available: lang => invoke<boolean>("spell_available", { lang }),
  check: (words, lang) => invoke<string[]>("spell_check", { words, lang }),
  suggest: (word, lang) => invoke<string[]>("spell_suggest", { word, lang }),
  learn: word => invoke<void>("spell_learn", { word }),
  ignore: word => invoke<void>("spell_ignore", { word }),
};

/** What one block showed: `bad` are places in `doc`; `checked` is the document asked about, null while it waits. */
type Seen = { doc: Node; lang: SpellLang; bad: SpellWord[]; checked: Node | null };
type Highlights = { set(name: string, value: unknown): void; delete(name: string): void };
const NAME = "lab-spell";
const QUIET = 600, SOON = 120, SUGGEST_WAIT = 4000;
// Answers and the words the student ignored or added are kept for the whole session, over redraws and files; the
// ignored and added words are shared with the LaTeX editor (spell.ts).
const memory = new SpellMemory(sessionWords);
let available: boolean | null = null, told = false;

const timeout = <T>(work: Promise<T>, ms: number) => Promise.race([work, new Promise<T>((_, no) => setTimeout(() => no(Error("timeout")), ms))]);

export function initWordSpell(host: SpellHost, backend: SpellBackend = tauriBackend) {
  const highlights = (globalThis.CSS as unknown as { highlights?: Highlights } | undefined)?.highlights;
  const HighlightType = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  let seen = new WeakMap<EditorView, Seen>();
  const visible = new WeakMap<Element, boolean>();
  const watched = new Set<Element>();
  let timer = 0, frame = 0, running = false, again = false, state: SpellState = "unknown";

  function say(next: SpellState) {
    if (state === next) return;
    state = next;
    document.dispatchEvent(new CustomEvent("word-spell", { detail: next }));
  }
  function unpaint() { highlights?.delete(NAME); }
  const fresh = (target: SpellTarget) => { const s = seen.get(target.view); return s && s.doc === target.view.state.doc ? s : null; };
  /** The visible band of the page: the window cut by every scrolling box around the page (#lab-projection). */
  function clipOf(el: Element): { top: number; bottom: number } {
    let top = 0, bottom = window.innerHeight || document.documentElement.clientHeight;
    for (let at: Element | null = el; at; at = at.parentElement) {
      if (!/auto|scroll|hidden|clip/u.test(getComputedStyle(at).overflowY)) continue;
      const r = at.getBoundingClientRect();
      top = Math.max(top, r.top); bottom = Math.min(bottom, r.bottom);
    }
    return bottom > top ? { top, bottom } : { top: 0, bottom: window.innerHeight || 1 };
  }
  /** The part of an editor on the screen or about one screen from it, in positions; null when it is farther away. */
  function nearScreen(view: EditorView, clip: { top: number; bottom: number }): { from: number; to: number } | null {
    const box = view.dom.getBoundingClientRect(), height = clip.bottom - clip.top;
    const size = view.state.doc.content.size;
    if (box.bottom < clip.top - height || box.top > clip.bottom + height) return null;
    if (box.height <= 3 * height) return { from: 0, to: size };
    const AROUND = 4000;
    if (box.top >= clip.bottom) return { from: 0, to: AROUND };
    if (box.bottom <= clip.top) return { from: size - AROUND, to: size };
    const x = Math.min(Math.max(box.left + box.width / 2, 0), Math.max(window.innerWidth - 1, 0));
    // A point under something else gives no place: then everything from that end is painted, never too little.
    const top = view.posAtCoords({ left: x, top: Math.max(box.top, clip.top) + 1 })?.pos ?? 0;
    const bottom = view.posAtCoords({ left: x, top: Math.min(box.bottom, clip.bottom) - 1 })?.pos ?? size;
    const extra = Math.max(AROUND, bottom - top);
    return { from: top - extra, to: bottom + extra };
  }
  let painting = 0;
  /** After scrolling: the words that came near the screen get their underline. */
  const paintSoon = () => {
    if (!available || !host.active() || !host.enabled()) return;
    cancelAnimationFrame(painting); painting = requestAnimationFrame(paint);
  };
  /** Ranges of the marked words. Reading positions only; a redraw of a text node is followed at the next frame. */
  function paint() {
    if (!highlights || !HighlightType) return;
    if (!host.active() || !host.enabled() || available === false) { unpaint(); return; }
    const targets = host.targets();
    if (targets.some(t => t.view.composing)) return;
    const ranges: Range[] = [];
    const clip = clipOf(host.blocks);
    for (const target of targets) {
      const s = fresh(target);
      if (!s || !target.view.dom.isConnected) continue;
      // Review: only the words near the screen. A chapter of a thesis is one editor with thousands of marked words,
      // and finding each in the page on every key took tens of milliseconds; scrolling paints again.
      const near = nearScreen(target.view, clip);
      if (!near) continue;
      for (const w of s.bad) {
        if (w.to < near.from || w.from > near.to) continue;
        try {
          const a = target.view.domAtPos(w.from), b = target.view.domAtPos(w.to), range = document.createRange();
          range.setStart(a.node, a.offset); range.setEnd(b.node, b.offset);
          if (!range.collapsed) ranges.push(range);
        } catch { /* a block being drawn again; the next frame paints it */ }
      }
    }
    if (ranges.length) highlights.set(NAME, new HighlightType(...ranges)); else unpaint();
  }
  const io = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
    let shown = false;
    for (const e of entries) { visible.set(e.target, e.isIntersecting); if (e.isIntersecting) shown = true; }
    if (shown) schedule(SOON);
  }, { rootMargin: "300px 0px" }) : null;
  const onScreen = (view: EditorView) => !io || visible.get(view.dom) === true;

  /** After a change of the page: marks follow the edit at once, the check waits for quiet. */
  function scan() {
    if (!host.active() || !host.enabled()) {
      unpaint();
      if (host.active()) say("off");
      return;
    }
    if (available === false) return;
    const targets = host.targets();
    // A dead key or an input method is composing: nothing is read until it ends (compositionend scans again).
    if (targets.some(t => t.view.composing)) return;
    let typed = false, added = false;
    const now = new Set<Element>();
    for (const { view, lang } of targets) {
      now.add(view.dom);
      if (!watched.has(view.dom)) { watched.add(view.dom); io?.observe(view.dom); }
      const s = seen.get(view), doc = view.state.doc;
      if (!s) { seen.set(view, { doc, lang, bad: [], checked: null }); added = true; continue; }
      if (s.doc !== doc) { s.bad = shiftWords(s.bad, s.doc, doc); s.doc = doc; s.checked = null; typed = true; }
      if (s.lang !== lang) { s.lang = lang; s.bad = []; s.checked = null; added = true; }
    }
    for (const dom of watched) if (!now.has(dom)) { io?.unobserve(dom); watched.delete(dom); }
    paint();
    if (typed) schedule(QUIET);
    else if (added) schedule(SOON);
  }
  function scanSoon() { cancelAnimationFrame(frame); frame = requestAnimationFrame(scan); }
  function schedule(ms: number) { clearTimeout(timer); timer = window.setTimeout(() => void run(), ms); }

  async function run() {
    if (running) { again = true; return; }
    if (!host.active() || !host.enabled()) return;
    running = true;
    try {
      if (available === null) available = await backend.available("cs").catch(() => false);
      if (!available) {
        say("missing"); unpaint();
        if (!told) { told = true; host.note(MISSING_NOTE); }
        return;
      }
      say("on");
      // Only blocks on the screen that changed; the others wait until they are scrolled to.
      for (const target of host.targets()) {
        const s = fresh(target);
        if (!s || s.checked === s.doc || !onScreen(target.view)) continue;
        const doc = s.doc, words = spellWords(doc);
        await checkWords(memory, s.lang, words.map(w => w.word), backend.check);
        // Typed meanwhile: the scan of that change has already asked for the next check.
        if (target.view.state.doc !== doc || seen.get(target.view) !== s || s.doc !== doc) continue;
        // A batch that failed stays unknown in the memory and is asked about after the next change.
        s.bad = misspelled(memory, s.lang, words);
        s.checked = doc;
        if (!host.active() || !host.enabled()) break;
        paint();
      }
    } finally {
      running = false;
      if (again) { again = false; schedule(QUIET); }
    }
  }

  /** After Ignorovat or Přidat do slovníku, here or in the LaTeX editor: the word goes, also where it starts a sentence with a capital letter. */
  function forget() {
    for (const target of host.targets()) { const s = seen.get(target.view); if (s) s.bad = s.bad.filter(w => memory.bad(s.lang, w.word) !== false); }
    paint();
  }
  /** The correction of one place: one transaction of that block, which writes the source like typing does. */
  function correct(view: EditorView, hit: SpellWord, guess: string) {
    if (!view.dom.isConnected || !host.active()) { host.note("Stránka se mezitím změnila. Klikněte na slovo znovu."); return; }
    const tr = correctionTr(view.state, hit, guess, host.tracking());
    if (typeof tr === "string") { host.note(tr); return; }
    view.focus();
    view.dispatch(tr);
  }

  host.blocks.addEventListener("contextmenu", e => {
    if (!host.active() || !host.enabled() || !available || !(e.target instanceof globalThis.Node)) return;
    const target = host.targets().find(t => t.view.dom.contains(e.target as globalThis.Node));
    // An edit in this very frame: the marks follow it now, not at the next frame.
    if (target && !fresh(target)) scan();
    const s = target && fresh(target);
    if (!target || !s) return;
    const at = target.view.posAtCoords({ left: e.clientX, top: e.clientY });
    const hit = at ? wordAt(s.bad, at.pos) : null;
    // Not on an underlined word: the right click does what it did before.
    if (!hit) return;
    e.preventDefault();
    const { clientX, clientY } = e, view = target.view, lang = s.lang;
    void timeout(backend.suggest(hit.word, lang), SUGGEST_WAIT).then(list => list, () => null).then(guesses => {
      const items: (MenuItem | "-")[] = guesses?.length
        ? guesses.map(guess => ({ title: guess, run: () => correct(view, hit, guess) }))
        : [{ title: guesses ? "Žádné návrhy" : "Návrhy se nepodařilo načíst", enabled: false }];
      items.push("-",
        { title: "Přidat do slovníku", run: async () => {
          const saved = await backend.learn(hit.word).then(() => true, () => false);
          if (!saved) { host.note(`Slovo „${hit.word}“ se nepodařilo uložit do slovníku.`); return; }
          memory.learn(hit.word); document.dispatchEvent(new CustomEvent(OWN_WORD_EVENT));
          host.note(`Slovo „${hit.word}“ je ve vašem slovníku a už se nepodtrhává.`);
        } },
        { title: "Ignorovat", run: () => {
          memory.ignore(hit.word); document.dispatchEvent(new CustomEvent(OWN_WORD_EVENT));
          void backend.ignore(hit.word).catch(() => {});
          host.note(`Slovo „${hit.word}“ se do zavření programu nepodtrhává.`);
        } });
      openContextMenu(clientX, clientY, items);
    });
  });
  new MutationObserver(scanSoon).observe(host.blocks, { childList: true, subtree: true, characterData: true });
  host.blocks.addEventListener("compositionend", scanSoon);
  document.addEventListener(OWN_WORD_EVENT, forget);
  document.addEventListener("scroll", paintSoon, { capture: true, passive: true });
  window.addEventListener("resize", paintSoon);
  document.addEventListener("lab-mode", () => scanSoon());
  // The setting is applied by settings.ts in its own change handler; read it after that.
  document.getElementById("setting-spell")?.addEventListener("change", () => setTimeout(() => { scan(); if (host.enabled()) schedule(SOON); }, 0));
  return {
    /** Check again now (a test, or after the page was drawn). */
    refresh: () => { scan(); schedule(SOON); },
    /** Forget what the blocks showed (not the answers of the checker). */
    reset: () => { seen = new WeakMap(); unpaint(); },
  };
}
