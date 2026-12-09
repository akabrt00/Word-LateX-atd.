// WORD-CITE-001 (karta Reference): the exact LaTeX of a citation, and nothing else.
//   \cite{key}   ~\autocite{key1,key2}   \parencite[s.~15]{key}
// Keys are kept as written; the note is plain text (in it `~` is a non-breaking space).
// Mirrored in hybrid_lab.rs (cite_len); keep both in sync.
import { decodePlain, encodePlain } from "./word-objects.ts";

export const CITE_COMMANDS = ["cite", "parencite", "autocite"] as const;
export type CiteCommand = typeof CITE_COMMANDS[number];
/** `tie`: a non-breaking space before it (`~`). `keys` is the text between the braces. */
export type Cite = { command: CiteCommand; keys: string; note: string; tie: boolean };

const KEY = /^[A-Za-z0-9][A-Za-z0-9:_.+/-]{0,79}$/u;
const CITE = /^(~?)\\(cite|parencite|autocite)(?:\[([^[\]]*)\])?\{([^{}]*)\}/u;
const MAX_KEYS = 600, MAX_NOTE = 200;

export const keyOk = (key: string) => KEY.test(key);
/** The keys, or null when the text between the braces is anything else. A single space may follow a comma. */
export function citeKeys(keys: string): string[] | null {
  if (keys.length > MAX_KEYS) return null;
  const list = keys.split(",").map((key, i) => i && key.startsWith(" ") ? key.slice(1) : key);
  return list.every(keyOk) ? list : null;
}
const decodeNote = (note: string): string | null => {
  if (!note.trim() || note.length > MAX_NOTE) return null;
  const parts = note.split("~").map(decodePlain);
  return parts.some(p => p === null || p.includes(" ")) ? null : parts.join(" ");
};
const encodeNote = (note: string) => note.split(" ").map(encodePlain).join("~");

export function citeSource(cite: Cite): string {
  const note = cite.note ? encodeNote(cite.note) : "";
  if (!CITE_COMMANDS.includes(cite.command) || !citeKeys(cite.keys) || /[[\]]/u.test(note) || (cite.note && decodeNote(note) !== cite.note))
    throw Error("Neplatná citace.");
  return `${cite.tie ? "~" : ""}\\${cite.command}${note ? `[${note}]` : ""}{${cite.keys}}`;
}
/** The citation written at `index`, or null. Only what citeSource() writes is accepted. */
export function citeAt(source: string, index: number): (Cite & { length: number }) | null {
  if (source[index] !== "\\" && source[index] !== "~") return null;
  const match = CITE.exec(source.slice(index, index + 1000));
  if (!match || !citeKeys(match[4])) return null;
  const note = match[3] === undefined ? "" : decodeNote(match[3]);
  if (note === null) return null;
  return { command: match[2] as CiteCommand, keys: match[4], note, tie: !!match[1], length: match[0].length };
}

const uncomment = (tex: string) => tex.replace(/(^|[^\\])%.*$/gmu, "$1");
export type CiteSetup = {
  /** .bib files of the paper, as paths from its folder. */
  files: string[];
  bibtex: boolean;
  /** The style numbers the sources; only then the numbers of the last compile are shown. */
  numeric: boolean;
  command: CiteCommand;
  /** Every source of the paper can be in `files`; otherwise a key that is not there may still be fine. */
  whole: boolean;
  /** What the style prints around each command, between sources, and before a bare page number (measured with TeX Live 2025). */
  brackets: Record<CiteCommand, string>; between: string; page: string;
};
const SQUARE = { cite: "[]", parencite: "[]", autocite: "[]" };
/** What the bundled TUL thesis template has in nastaveni/balicky.tex (its content is checked by lab_analyze). */
export const THESIS_SETUP: CiteSetup = { files: ["literatura/zdroje.bib"], bibtex: false, numeric: true, command: "cite", whole: true,
  brackets: { cite: "[]", parencite: "()", autocite: "()" }, between: ", ", page: "s. " };
export const NO_SETUP: CiteSetup = { files: [], bibtex: false, numeric: false, command: "cite", whole: true, brackets: SQUARE, between: ", ", page: "" };
/** Reads the bibliography settings of an imported paper: its main file and the author's files it reads. */
export function citeSetup(source: string, setup: string[]): CiteSetup {
  const texts = [source, ...setup].map(uncomment), preamble = texts[0].split("\\begin{document}")[0];
  const head = [preamble, ...texts.slice(1)].join("\n");
  const name = (s: string) => s.trim().replace(/\\/gu, "/").replace(/^(?:\.\/)+/u, "");
  const files: string[] = [];
  const options = /\\usepackage\s*(?:\[([^\]]*)\])?\s*\{biblatex\}/u.exec(head);
  for (const m of head.matchAll(/\\add(?:bibresource|globalbib|sectionbib)\s*(?:\[([^\]]*)\])?\s*\{([^{}]+)\}/gu))
    if (!/location|remote/u.test(m[1] ?? "")) files.push(name(m[2]));
  let bibtex = false;
  if (!options && !files.length)
    for (const m of texts.join("\n").matchAll(/^[ \t]*\\bibliography\s*\{([^{}]+)\}/gmu))
      for (const f of m[1].split(",")) { files.push(name(f).replace(/(?:\.bib)?$/u, ".bib")); bibtex = true; }
  const option = (o: string) => new RegExp(`(?:^|[,\\s])${o}\\s*=\\s*\\{?([\\w-]+)`, "u").exec(options?.[1] ?? "")?.[1];
  const style = options ? option("citestyle") ?? option("style") ?? "numeric" : "";
  // With these the number of a source is not its place in the list.
  const own = /defernumbers(?!\s*=\s*false)|skiplab|omitnumbers|resetnumbers|labelnumber(?!width)|\\PassOptionsToPackage\s*\{[^{}]*\}\s*\{biblatex\}/u.test(texts.join("\n"));
  const all = [...new Set(files)], read = all.filter(f => f.endsWith(".bib")).slice(0, 20);
  const remote = /\\add(?:bibresource|globalbib|sectionbib)\s*\[[^\]]*(?:location|remote)/u.test(head) || /\\(?:DeclareSourcemap|keyalias)(?![A-Za-z])/u.test(head);
  const names = style.includes("authoryear") || style === "apa", iso = style.startsWith("iso-");
  const brackets: CiteSetup["brackets"] = names ? { cite: "", parencite: "()", autocite: "()" } : iso ? { cite: "[]", parencite: "()", autocite: "()" } : { ...SQUARE };
  if (/(?:^|[,\s])autocite\s*=\s*\{?plain/u.test(options?.[1] ?? "")) brackets.autocite = brackets.cite;
  return { files: read, whole: read.length === all.length && !remote, bibtex, numeric: !own && (bibtex || /numeric|^ieee$|^nature$|^science$|^phys$|^chem-/u.test(style)),
    command: names ? "parencite" : "cite", brackets, between: names ? "; " : ", ", page: options ? "s. " : "" };
}
/** The command the author uses most (the example of the TUL template does not count); `fallback` when there is none yet. */
export function usualCommand(source: string, fallback: CiteCommand): CiteCommand {
  const own = uncomment(source).replace("\\autocite{satrapa-manual}", "");
  const count = (c: CiteCommand) => (own.match(new RegExp(`\\\\${c}(?=[[{])`, "gu")) ?? []).length;
  const best = CITE_COMMANDS.map(c => [count(c), c] as const).sort((a, b) => b[0] - a[0])[0];
  return best[0] ? best[1] : fallback;
}
/** The text of a citation on the page. `mark` gives what stands for one source: its number or its short name. */
export function citeText(cite: Pick<Cite, "keys" | "note" | "command">, setup: CiteSetup, mark: (key: string) => string): string {
  const around = setup.brackets[cite.command], note = (/^\d+(?:\s*[-\u2013]+\s*\d+)?$/u.test(cite.note) ? setup.page : "") + cite.note;
  return (around[0] ?? "") + (citeKeys(cite.keys) ?? [cite.keys]).map(mark).join(setup.between) + (note ? ", " + note : "") + (around[1] ?? "");
}
