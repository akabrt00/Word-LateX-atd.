// WORD-REF-001: what a reference can point to, read from the source text (never from HTML).
// Numbers are the template's (WORD-NUM-001): applyNumbers fills them in from the last compile.
import { decodeObject, encodeObject, encodePlain } from "./word-objects.ts";
import { decodeInline, plainText, wordSchema } from "./word-syntax.ts";
import { foreignWithLabel, scanForeign } from "./word-foreign.ts";
import { labelOk, labelSource, splitLabel, WORDS, type Prefix, type RefForm } from "./word-labels.ts";
import { headingCommands } from "./word-headings.ts";
import type { Node } from "prosemirror-model";

export type TargetKind = "table" | "figure" | "equation" | "heading";
/** `list` and `tex` are how main.aux lists it: table, figure or the heading command, and its LaTeX text. */
export type Target = { kind: TargetKind; id: string | null; number: string; title: string; from: number; line: string; list: string; tex: string;
  /** WORD-FILES-001: the file the target is in, when it is not the one in the editor. */
  rel?: string;
  /** WORD-UNLOCK-001: a float or formula the author wrote; `line` is its whole block (more lines). */
  foreign?: boolean };
export const PREFIX: Record<TargetKind, Prefix> = { table: "tab", figure: "obr", equation: "rov", heading: "kap" };
const HEADING = /^\\(chapter|section|subsection|subsubsection)\{(.*)\}$/u;

export function scanTargets(source: string): Target[] {
  const out: Target[] = [];
  let at = 0;
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    const from = at + (raw.length - raw.trimStart().length);
    at += raw.length + 1;
    if (!line.startsWith("\\")) continue;
    const object = decodeObject(line);
    if (object) {
      if (object.type === "equation" && !object.numbered) continue;
      const equation = object.type === "equation";
      out.push({ kind: object.type, id: object.label ?? null, number: "?", title: equation ? object.tex.trim() : object.caption, from, line,
        list: equation ? "" : object.type, tex: equation ? "" : encodePlain(object.caption) });
      continue;
    }
    const { base, id } = splitLabel(line, "kap", "");
    const heading = HEADING.exec(base);
    const title = heading && decodeInline(heading[2], false, false);
    if (!heading || !title) continue;
    const level = headingCommands().indexOf(heading[1]);
    // The fourth level of a thesis has no number, so nothing can point to it.
    if (level < 0 || level > 2) continue;
    out.push({ kind: "heading", id, number: "?", title: title.textContent, from, line, list: heading[1], tex: heading[2] });
  }
  // WORD-UNLOCK-001: floats with a caption and numbered formulas the author wrote. The page shows only those that
  // are objects of the paper (word-files.ts, hybrid-modes.ts check that with isPaperTarget).
  for (const { from, text, object } of scanForeign(source)) {
    if (object.type === "equation") {
      // A formula inside subequations is a target only by its own label: a new one is written only into \begin{equation}.
      if (object.env === "equation" && object.numbered && (object.label || text.startsWith("\\begin{equation}"))) out.push({ kind: "equation", id: object.label, number: "?", title: object.tex.trim(), from, line: text, list: "", tex: "", foreign: true });
      continue;
    }
    if (!object.caption) continue;
    const tex = text.slice(object.caption.from, object.caption.to);
    out.push({ kind: object.type, id: object.label, number: "?", title: plainText(tex), from, line: text, list: object.type, tex, foreign: true });
  }
  return out.sort((a, b) => a.from - b.from);
}

const HEADED = /\\(?:part|chapter|(?:sub)*section|(?:sub)?paragraph)\*?\s*(?:\[[^\]]*\]\s*)?\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}(?:\s|%[^\n]*(?:\n|$))*$/u;
/** Where a \label nobody shows as a target of its own leads: to the heading it stands under, otherwise to its own place; null when it is not there. */
export function labelPlace(source: string, id: string): number | null {
  for (let at = source.indexOf(`\\label{${id}}`); at >= 0; at = source.indexOf(`\\label{${id}}`, at + 1)) {
    const line = source.slice(source.lastIndexOf("\n", at - 1) + 1, at);
    if (/(?:^|[^\\])(?:\\\\)*%/u.test(line)) continue;
    const from = Math.max(0, at - 3000), head = HEADED.exec(source.slice(from, at));
    return head ? from + head.index : at;
  }
  return null;
}

/** The target's line with the label added. */
export function withLabel(target: Target, id: string): string {
  if (target.kind === "heading") return target.line + labelSource(id, "kap");
  if (target.foreign) return foreignWithLabel(target.line, id, PREFIX[target.kind]);
  const object = decodeObject(target.line);
  if (!object) throw Error("Cíl odkazu se mezitím změnil.");
  return encodeObject({ ...object, label: id });
}

const PLACEHOLDER = new Set(["", "popisek-tabulky", "popisek-obrazku", "obrazek"]);
/** A readable label that no other \label in the source uses. */
export function newLabel(target: Target, source: string, elsewhere: string[] = []): string {
  const used = (id: string) => source.includes(`\\label{${id}}`) || elsewhere.includes(id);
  const slug = target.kind === "equation" ? "" : target.title.normalize("NFD").replace(/[̀-ͯ]/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-").slice(0, 30).replace(/^-+|-+$/gu, "");
  const prefix = PREFIX[target.kind] + ":";
  if (!PLACEHOLDER.has(slug) && !used(prefix + slug)) return prefix + slug;
  const stem = PLACEHOLDER.has(slug) ? prefix : prefix + slug + "-";
  for (let n = PLACEHOLDER.has(slug) ? 1 : 2; ; n++) if (!used(stem + n)) return stem + n;
}
/** A new label that no file of the paper uses: neither in the texts as they are now, nor in those read at the last compile. */
export const freeLabel = (target: Target, texts: Iterable<string>, elsewhere?: string[]) => newLabel(target, [...texts].join("\n"), elsewhere);

/**
 * What a reference to a labelled target puts into the paragraph. The labels of the app make a reference of the app;
 * a label of the author's own naming (fig:graf, eq:ohm) is written as his \ref with the word before it, as he would.
 */
export function refNodes(id: string, kind: TargetKind, form: RefForm): Node[] {
  if (labelOk(id)) return [wordSchema.nodes.ref.create({ id, form })];
  if (!/^[^{}\\%\s#$&~^]{1,80}$/u.test(id)) throw Error("Na tento štítek se odsud odkázat nedá. Odkaz vložte v LaTeX režimu.");
  const equation = kind === "equation", word = form === "number" ? "" : WORDS[PREFIX[kind]][form === "lower" ? 0 : 1] + "\u00a0";
  const before = word + (equation ? "(" : "");
  return [...(before ? [wordSchema.text(before)] : []), wordSchema.nodes.raw.create({ source: `\\ref{${id}}` }), ...(equation ? [wordSchema.text(")")] : [])];
}
