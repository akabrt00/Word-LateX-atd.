// WORD-NUM-001: numbers come from the last finished compile (build/main.aux), never from counting here.
// What the template has not numbered yet is "?". Mirrors lab_numbers in hybrid_lab.rs.
import type { Target } from "./word-targets.ts";

export type AuxNumbers = { known: boolean; labels: [string, string][]; captions: [string, string, string][]; elsewhere: string[];
  /** WORD-CITE-001: the numbers of the sources. */
  cites?: [string, string][];
  /** WORD-WYSIWYG-001: label, its page, and the name hyperref gives the place (section.1.3). */
  places?: [string, string, string][];
  /** WORD-WYSIWYG-001: labels that surely belong to a caption, where the look of the PDF read the whole text. */
  floats?: Set<string> };
/** none: no compile yet · current: from a compile of this very text · old: the text changed since */
export type NumberState = "none" | "current" | "old";
export const UNKNOWN = "?";

/** LaTeX text as both the source and main.aux write it: without spacing and the helpers LaTeX adds. */
export const captionKey = (tex: string) =>
  tex.replace(/\\xpg@aux\s*\{[^{}]*\}\s*\{[^{}]*\}|\\blx@tocontentsinit\s*\{\d*\}/gu, "").replace(/\\(?:ignorespaces|protect)(?![a-zA-Z])/gu, "").replace(/\s+/gu, "");

/** The numbers of labels; one that is there twice with different numbers has none. */
function labelNumbers(aux: AuxNumbers | null): Map<string, string> {
  const labels = new Map<string, string>();
  for (const [id, number] of aux?.labels ?? []) labels.set(id, labels.has(id) && labels.get(id) !== number ? UNKNOWN : number);
  return labels;
}
/** Is this label surely the one of the caption it stands with? Before its \caption a \label still has the number of the section, and hyperref
 *  calls its place by that section or by the figure above. Without a name of its place it is trusted. */
const ofCaption = (aux: AuxNumbers | null, id: string, place: string | undefined) => aux?.floats ? aux.floats.has(id) : !place || /^(?:sub)?(?:figure|table)\.caption\./u.test(place);
/** Fills in `number` of every target: by its label, otherwise by a caption or title that is there exactly once. */
export function applyNumbers(targets: Target[], aux: AuxNumbers | null): Target[] {
  const labels = labelNumbers(aux), places = new Map((aux?.places ?? []).map(([id, , at]) => [id, at])), lists = new Map<string, string>(), own = new Map<string, number>();
  for (const [list, tex, number] of aux?.captions ?? []) {
    const key = list + "|" + captionKey(tex);
    lists.set(key, lists.has(key) ? UNKNOWN : number);
  }
  const keyOf = (t: Target) => t.list + "|" + captionKey(t.tex);
  for (const t of targets) own.set(keyOf(t), (own.get(keyOf(t)) ?? 0) + 1);
  for (const t of targets) {
    const key = keyOf(t), listed = t.list && own.get(key) === 1 ? lists.get(key) : undefined;
    const number = t.id ? labels.get(t.id) : undefined, place = t.id ? places.get(t.id) : undefined;
    if (!t.id || t.list !== "figure" && t.list !== "table" || ofCaption(aux, t.id, place)) t.number = number && number !== UNKNOWN ? number : listed || UNKNOWN;
    else t.number = listed ?? (!aux?.floats && place === t.list + "." + number ? number! : UNKNOWN);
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
  const labels = new Map(aux?.labels ?? []), numbers = labelNumbers(aux), out = new Map<string, string>();
  for (const id of [...otherLabels(source), ...(aux?.elsewhere ?? [])]) out.set(id, labels.get(id) ?? UNKNOWN);
  const seen = new Set<string>();
  for (const t of targets) if (t.id && !seen.has(t.id)) { seen.add(t.id); out.set(t.id, numbers.get(t.id) ?? t.number); }
  return out;
}
