// WORD-REF-001 (karta Reference): the exact LaTeX of labels and cross-references, and nothing else.
//   \label{tab:mereni}  right after \caption{…} of a table (obr: figure), before \end{equation} (rov:),
//                       right after \section{…} (kap:)
//   tabulka~\ref{tab:mereni}   rovnice~(\ref{rov:1})   \ref{kap:uvod}      (word + number, or only the number)
// Mirrored in hybrid_lab.rs (label_id, ref_len, split_label); keep both in sync.

export type Prefix = "tab" | "obr" | "rov" | "kap";
export type RefForm = "lower" | "upper" | "number";
export const WORDS: Record<Prefix, readonly [string, string]> = {
  tab: ["tabulka", "Tabulka"], obr: ["obrázek", "Obrázek"], rov: ["rovnice", "Rovnice"], kap: ["kapitola", "Kapitola"],
};
const PREFIXES = Object.keys(WORDS) as Prefix[];
const ID = /^(tab|obr|rov|kap):[a-z0-9-]{1,40}$/u;
const REF = /^\\ref\{((tab|obr|rov|kap):[a-z0-9-]{1,40})\}/u;

export const labelOk = (id: string, prefix?: Prefix) => ID.test(id) && (!prefix || id.startsWith(prefix + ":"));
export const prefixOf = (id: string) => id.slice(0, 3) as Prefix;
export function labelSource(id: string, prefix: Prefix): string {
  if (!labelOk(id, prefix)) throw Error("Neplatný štítek odkazu.");
  return `\\label{${id}}`;
}

/** Splits a line that ends with \label{prefix:id} + `tail` into the line without the label and the id. */
export function splitLabel(line: string, prefix: Prefix, tail: string): { base: string; id: string | null } {
  const none = { base: line, id: null };
  if (!line.endsWith("}" + tail)) return none;
  const body = line.slice(0, line.length - tail.length);
  const at = body.lastIndexOf("\\label{");
  const id = at < 0 ? "" : body.slice(at + 7, -1);
  return at >= 0 && labelOk(id, prefix) ? { base: body.slice(0, at) + tail, id } : none;
}

export function refSource(id: string, form: RefForm): string {
  if (!labelOk(id)) throw Error("Neplatný odkaz.");
  const prefix = prefixOf(id);
  const number = prefix === "rov" ? `(\\ref{${id}})` : `\\ref{${id}}`;
  return form === "number" ? number : WORDS[prefix][form === "lower" ? 0 : 1] + "~" + number;
}
/** The text shown on the page for a reference; `number` null means the target is missing. */
export function refText(id: string, form: RefForm, number: string | null): string {
  const prefix = prefixOf(id);
  const shown = number === null ? "chybí cíl" : prefix === "rov" ? `(${number})` : number;
  return form === "number" ? shown : WORDS[prefix][form === "lower" ? 0 : 1] + " " + shown;
}
/** The reference written at `index`, or null. Only what refSource() writes is accepted. */
export function refAt(source: string, index: number): { id: string; form: RefForm; length: number } | null {
  let at = index, form: RefForm = "number", word: Prefix | null = null;
  for (const prefix of PREFIXES) for (const i of [0, 1]) {
    const start = WORDS[prefix][i] + "~";
    if (word === null && source.startsWith(start, index)) { word = prefix; form = i ? "upper" : "lower"; at += start.length; }
  }
  if (source[at] !== "\\" && source[at] !== "(") return null;
  const open = source[at] === "(";
  const match = REF.exec(source.slice(at + (open ? 1 : 0), at + 60));
  if (!match || (word !== null && match[2] !== word) || open !== (match[2] === "rov")) return null;
  at += match[0].length + (open ? 1 : 0);
  if (open) { if (source[at] !== ")") return null; at++; }
  return { id: match[1], form, length: at - index };
}
