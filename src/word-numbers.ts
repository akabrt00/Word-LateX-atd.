// WORD-NUM-001: numbers come from the last finished compile (build/main.aux), never from counting here.
// What the template has not numbered yet is "?". Mirrors lab_numbers in hybrid_lab.rs.
import type { Target } from "./word-targets.ts";

export type AuxNumbers = { known: boolean; labels: [string, string][]; captions: [string, string, string][]; elsewhere: string[];
  /** WORD-CITE-001: the numbers of the sources. */
  cites?: [string, string][] };
/** none: no compile yet · current: from a compile of this very text · old: the text changed since */
export type NumberState = "none" | "current" | "old";
export const UNKNOWN = "?";

/** LaTeX text as both the source and main.aux write it: without spacing and the helpers LaTeX adds. */
export const captionKey = (tex: string) =>
  tex.replace(/\\xpg@aux\s*\{[^{}]*\}\s*\{[^{}]*\}/gu, "").replace(/\\(?:ignorespaces|protect)(?![a-zA-Z])/gu, "").replace(/\s+/gu, "");

/** Fills in `number` of every target: by its label, otherwise by a caption or title that is there exactly once. */
export function applyNumbers(targets: Target[], aux: AuxNumbers | null): Target[] {
  const labels = new Map<string, string>(), lists = new Map<string, string>(), own = new Map<string, number>();
  for (const [id, number] of aux?.labels ?? []) labels.set(id, labels.has(id) && labels.get(id) !== number ? UNKNOWN : number);
  for (const [list, tex, number] of aux?.captions ?? []) {
    const key = list + "|" + captionKey(tex);
    lists.set(key, lists.has(key) ? UNKNOWN : number);
  }
  const keyOf = (t: Target) => t.list + "|" + captionKey(t.tex);
  for (const t of targets) own.set(keyOf(t), (own.get(keyOf(t)) ?? 0) + 1);
  for (const t of targets) {
    const key = keyOf(t), listed = t.list && own.get(key) === 1 ? lists.get(key) : undefined;
    t.number = (t.id && labels.get(t.id)) || listed || UNKNOWN;
  }
  return targets;
}

/** Labels of this file that are not a target the page knows (inside protected LaTeX). */
export function otherLabels(source: string): string[] {
  const out: string[] = [];
  for (const line of source.split("\n")) {
    if (line.trimStart().startsWith("%")) continue;
    for (const match of line.matchAll(/\\label\{((?:tab|obr|rov|kap):[a-z0-9-]{1,40})\}/gu)) out.push(match[1]);
  }
  return out;
}

/** The number of everything a reference may point to; what is not in the map does not exist. */
export function referenceNumbers(targets: Target[], source: string, aux: AuxNumbers | null): Map<string, string> {
  const labels = new Map(aux?.labels ?? []), out = new Map<string, string>();
  for (const id of [...otherLabels(source), ...(aux?.elsewhere ?? [])]) out.set(id, labels.get(id) ?? UNKNOWN);
  const seen = new Set<string>();
  for (const t of targets) if (t.id && !seen.has(t.id)) { seen.add(t.id); out.set(t.id, t.number); }
  return out;
}
