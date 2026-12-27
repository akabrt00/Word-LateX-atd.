// WORD-FILES-001: a paper that is written in more files, shown as one page. Only the file with the caret is edited;
// the others are shown from the disk. Nothing is ever merged: the page is a list of parts, each with its own file.
import { includeName, includeOf, isPaperTarget, mask, readPaper, type Include, type Paper, type PaperBlock, type PaperRun, type readRules } from "./word-paper.ts";
import { scanTargets, type Target } from "./word-targets.ts";
import { isThesis } from "./word-headings.ts";

export type WorkFile = { rel: string; text: string; problem: string | null };
/** One part of the page. `child`: the line reads this file, whose parts follow. `why`: the file it reads stays closed. */
export type WorkItem = { rel: string; index: number; run: PaperRun; child?: string; why?: string };
export type Work = { main: string; items: WorkItem[]; papers: Map<string, Paper>; texts: Map<string, string> };
type Rules = ReturnType<typeof readRules>;

const lines = (text: string) => text.replace(/\r\n?/gu, "\n");
const code = (text: string) => text.replace(/(?<!\\)((?:\\\\)*)%.*$/gmu, "$1");
/** How many times the paper reads each file; a file that is read twice cannot be edited in one place. */
function timesRead(texts: Iterable<string>, verbatim: Set<string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const text of texts)
    for (const m of code(mask(text, verbatim)).split("\\end{document}")[0].matchAll(/\\input[ \t]+([^\s{}\\%]+)|\\(?:input|include|subfile|subfileinclude|includestandalone|import\{[^{}]*\}|subimport\{[^{}]*\})\s*\{([^{}]+)\}/gu)) {
      // By the name of the file alone: the same name in two folders counts as twice, which keeps both closed.
      const name = includeName(`\\input{${m[1] ?? m[2]}}`)?.split("/").pop()?.toLowerCase();
      if (name) out.set(name, (out.get(name) ?? 0) + 1);
    }
  return out;
}

const readings = new Map<string, { text: string; key: string; main: boolean; paper: Paper }>();
/** Everything besides the text that decides how a file is read; the heading mode follows the class of the paper. */
export const rulesKey = (rules: Rules) =>
  JSON.stringify([isThesis(), [...rules.redefined].sort(), [...rules.denied].sort(), [...rules.arity].sort(), [...rules.environments].sort(), [...rules.verbatim].sort(), rules.locked, !!rules.slides]);
/** Puts the paper together. `open`: the file in the editor; its text there is newer than the one on the disk. */
export function assemble(main: { rel: string; text: string }, files: WorkFile[], open: { rel: string; text: string }, rules: Rules, setup: string[] = []): Work {
  const texts = new Map<string, string>(), problems = new Map<string, string>();
  for (const f of files) { texts.set(f.rel, lines(f.text)); if (f.problem) problems.set(f.rel, f.problem); }
  texts.set(main.rel, lines(main.text));
  texts.set(open.rel, open.text);
  // Rust sends the files of the paper among `setup` too; the rest are the packages.
  const all = [...texts.values()], known = [...all];
  for (const text of setup.map(lines)) {
    const at = known.indexOf(text);
    if (at < 0) all.push(text); else known.splice(at, 1);
  }
  const times = timesRead(all, rules.verbatim), key = rulesKey(rules), papers = new Map<string, Paper>(), items: WorkItem[] = [];
  const folder = (rel: string) => rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  const join = (...parts: string[]) => parts.join("/").split("/").filter(p => p && p !== ".").join("/");
  const paperOf = (rel: string) => {
    const old = papers.get(rel);
    if (old) return old;
    const text = texts.get(rel)!, read = () => readPaper(text, [], rel === main.rel ? null : texts.get(main.rel)!, rules);
    // The parts of the open file change with its edits, so only the others are kept.
    let paper: Paper;
    if (rel === open.rel) paper = read();
    else {
      const kept = readings.get(rel);
      if (kept?.text === text && kept.key === key && kept.main === (rel === main.rel)) paper = kept.paper;
      else readings.set(rel, { text, key, main: rel === main.rel, paper: paper = read() });
    }
    papers.set(rel, paper);
    return paper;
  };
  /**
   * Where TeX may find a file. `stack`: the folders of \import and \subfile around the line, the inner first; TeX looks
   * next to the main file and in all of them, so with two files found the line stays closed.
   */
  const placesOf = (what: Include, stack: string[]) => {
    const name = join(what.dir, what.name);
    if (what.kind === "import") return [name];
    if (what.kind === "subimport") return [join(stack[0] ?? "", name)];
    return [...new Set([name, ...stack.map(s => join(s, name))])];
  };
  const stackOf = (what: Include, stack: string[], child: string) => [...new Set(
    what.kind === "import" ? [what.dir, ...stack] : what.kind === "subimport" ? [join(stack[0] ?? "", what.dir), ...stack] :
    what.kind === "subfile" ? [folder(child), ...stack] : stack)];
  const redefined = (what: Include) => rules.redefined.has("input") || rules.redefined.has(what.kind);
  const base = (what: Include) => what.name.split("/").pop()!.toLowerCase();
  // First the whole paper is walked to count where each line leads; a file read twice is never edited in one place.
  const lower = new Map([...texts.keys()].map(rel => [rel.toLowerCase(), rel])), reached = new Map<string, number>(), named = new Map<string, number>(), walked = new Set<string>();
  const count = (rel: string, stack: string[]) => {
    walked.add(rel);
    const paper = paperOf(rel);
    if (paper.locked && rel !== main.rel) return;
    for (const run of paper.runs) {
      const what = run.model ? null : includeOf(run.block.text);
      if (what === null) continue;
      named.set(base(what), (named.get(base(what)) ?? 0) + 1);
      if (redefined(what)) continue;
      // Windows opens a file under a name in other letters too.
      const found = [...new Set(placesOf(what, stack).map(p => p.toLowerCase()))].filter(p => lower.has(p));
      if (found.length !== 1) continue;
      reached.set(found[0], (reached.get(found[0]) ?? 0) + 1);
      const rel = lower.get(found[0])!;
      if (!walked.has(rel) && !problems.has(rel)) count(rel, stackOf(what, stack, rel));
    }
  };
  count(main.rel, []);
  const add = (rel: string, stack: string[]) => {
    const paper = paperOf(rel);
    if (paper.locked && rel !== main.rel) return paper.locked;
    paper.runs.forEach((run, index) => {
      const item: WorkItem = { rel, index, run }, what = run.model ? null : includeOf(run.block.text);
      items.push(item);
      if (what === null) return;
      if (redefined(what)) { item.why = "Příkaz \\" + what.kind + " je v práci předefinovaný."; return; }
      const found = placesOf(what, stack).filter(p => texts.has(p));
      if (found.length > 1) { item.why = "Není jisté, který ze souborů " + found.join(" a ") + " se načte."; return; }
      const child = found[0];
      if (!child) { item.why = "Soubor v projektu není."; return; }
      // Every line that may read a file of this name must lead to this file, and only once.
      if (reached.get(child.toLowerCase()) !== 1 || (times.get(base(what)) ?? 0) !== named.get(base(what)) || items.some(i => i.rel === child)) {
        item.why = "Soubor je v práci použitý vícekrát."; return;
      }
      if (problems.has(child)) { item.why = problems.get(child)!; return; }
      const why = add(child, stackOf(what, stack, child));
      if (why) item.why = why;
      else if (!papers.get(child)!.runs.length) item.why = "Soubor je prázdný.";
      else item.child = child;
    });
    return null;
  };
  add(main.rel, []);
  for (const rel of readings.keys()) if (!texts.has(rel)) readings.delete(rel);
  return { main: main.rel, items, papers, texts };
}

/** Share of the words of the whole paper that can be edited. */
export function share(work: Work): { words: number; editable: number } {
  const shown = new Set(work.items.map(i => i.rel));
  let words = 0, editable = 0;
  for (const [rel, paper] of work.papers) { words += paper.words; if (shown.has(rel)) editable += paper.editable; }
  return { words, editable };
}

const kept = new WeakMap<Work, Map<string, { at: number; t: Target }[]>>();
/** Everything a reference may point to, in the order of the page. Targets of other files carry the name of the file. */
export function workTargets(work: Work, open: string, source: string): Target[] {
  const memo = kept.get(work) ?? kept.set(work, new Map()).get(work)!;
  const out: { at: number; t: Target }[] = [];
  for (const rel of new Set(work.items.map(i => i.rel))) {
    if (rel !== open && memo.has(rel)) { out.push(...memo.get(rel)!); continue; }
    const own = work.items.map((item, at) => ({ at, item })).filter(o => o.item.rel === rel);
    const blocks: PaperBlock[] = own.map(o => o.item.run.block), found: typeof out = [];
    let at = own[0].at;
    for (const t of scanTargets(rel === open ? source : work.texts.get(rel)!)) {
      // In another file only what the page shows as a heading or an object, and no heading labelled on the next line
      // (WORD-FILES-002: a label is then added to that one line).
      const text = rel === open ? source : work.texts.get(rel)!;
      if (rel !== open && !(isPaperTarget(blocks, t.from) && (t.id || !/^\s*\\label\s*\{/u.test(text.slice(t.from + t.line.length))))) continue;
      // WORD-UNLOCK-001: a float of the author only when it is an object of the page; in another file only with a
      // label already (a label is added there to one line only, WORD-FILES-002).
      if (t.foreign && (!isPaperTarget(blocks, t.from) || (rel !== open && !t.id))) continue;
      // A place that is not on the page (the text changed since it was drawn) stays with the one before it.
      at = Math.max(at, own.find(o => o.item.run.block.anchor.from <= t.from && t.from < o.item.run.block.anchor.to)?.at ?? -1);
      found.push({ at, t: rel === open ? t : { ...t, rel } });
    }
    if (rel !== open) memo.set(rel, found);
    out.push(...found);
  }
  return out.map((o, i) => ({ ...o, i })).sort((a, b) => a.at - b.at || a.i - b.i).map(o => o.t);
}
