// WORD-WYSIWYG-001: the list of literature and the front pages before a compile shows them: which sources will be printed, in which
// order (their numbers), and which pages the class puts before the text. Pure, no DOM; tested in Node and against real compiles.
import { authorsOf, inside, names, rawField, showValue, yearOf, type BibEntry } from "./word-bib.ts";

/** What the paper says about its list. `order`: null when it is not known how the style sorts it. `initials`: by the first letters of
 *  the first names only; `people`: lists of so many authors are sorted by all of them. */
export type ListStyle = { bibtex: boolean; order: "cited" | "name" | null; odd: boolean; initials?: boolean; people?: number };
const usual = { cited: new Set(["unsrt", "unsrtnat", "ieeetr", "IEEEtran"]), name: new Set(["plain", "abbrv"]) };
/** `texts`: the main file and what it reads, without comments. */
export function listStyle(texts: readonly string[]): ListStyle {
  const all = texts.join("\n"), package_ = /\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\])?\s*\{biblatex\}/u.exec(all);
  // More lists, parts of lists and numbers of the author's own: nobody knows them before the compile.
  const lists = all.match(/\\(?:printbibliography|bibliography)(?![A-Za-z])/gu)?.length ?? 0;
  const odd = lists !== 1 || /\\(?:newrefsection|newrefsegment|begin\s*\{refse|ExecuteBibliographyOptions|DeclareSortingTemplate|DeclareSortingScheme|DeclareSourcemap|DeclareSortExclusion|assignrefcontext|newrefcontext|bibliographyunit|bibliographystyle\s*\{[^{}]*\}[\s\S]*\\bibliographystyle|bibitem|keyalias)(?![A-Za-z])|\\begin\s*\{(?:refsection|refsegment|refcontext|bibunit|thebibliography)\}|\\printbibliography\s*\[(?:[^\]{}]|\{[^{}]*\})*(?:type|keyword|category|section|segment|filter|check|subtype|resetnumbers|omitnumbers)\s*=/u.test(all);
  if (package_) {
    const option = (name: string) => new RegExp(`(?:^|[,\\s])${name}\\s*=\\s*\\{?([\\w-]+)`, "u").exec(package_[1] ?? "")?.[1], style = option("bibstyle") ?? option("style") ?? "numeric", sorting = option("sorting") ?? (style === "numeric" ? "nty" : "");
    return { bibtex: false, order: sorting === "none" ? "cited" : sorting === "nyt" ? "name" : null, people: /(?:max|min)(?:bib|sort)?names/u.test(package_[1] ?? "") ? 1 : style.startsWith("iso-") ? 99 : 3, odd: odd || /sortcites|sortlocale|maxsort|sortupper|labelnumber|defernumbers|refsection/u.test(package_[1] ?? "") };
  }
  const style = /\\bibliographystyle\s*\{\s*([^{}]*?)\s*\}/u.exec(all)?.[1] ?? "";
  return { bibtex: true, ...style === "abbrv" ? { initials: true } : {}, order: usual.cited.has(style) ? "cited" : usual.name.has(style) ? "name" : null, odd: odd || !style };
}
/** The entries the list prints: `cites` in the order of the text, "*" for all of them. Keys without an entry are not printed. */
export function printed(cites: readonly string[], entries: readonly BibEntry[]): BibEntry[] {
  const by = new Map<string, BibEntry>(), out = new Set<BibEntry>();
  for (const e of entries) if (!by.has(e.key)) by.set(e.key, e);
  for (const key of cites) {
    // Both BibTeX and biber put the whole file where \nocite{*} stands; what is cited only behind it, is in the order of the file.
    if (key === "*") { by.forEach(e => out.add(e)); continue; }
    const e = by.get(key);
    if (e) out.add(e);
  }
  return [...out];
}
const czech = new Intl.Collator("cs"), english = new Intl.Collator("en"), base = new Intl.Collator("en", { sensitivity: "base" });
/** 0: the same; null: biber may see it otherwise than this. A hyphen or an apostrophe stands before all letters. */
function before(a: string, b: string): number | null {
  const x = a.toLowerCase(), y = b.toLowerCase();
  if (x === y) return a === b ? 0 : null;
  // Behind the shorter one biber goes on with what it sorts by next.
  if (x.startsWith(y + " ") || y.startsWith(x + " ")) return null;
  const one = Math.sign(czech.compare(x, y));
  // Letters that differ only in their accent are sorted by what comes behind them first.
  return one && one === Math.sign(english.compare(x, y)) && one === Math.sign(base.compare(x, y)) ? one : null;
}
/** One person: the family name and the first names, or the whole name of an institution in braces; null: it is sorted by rules of its own. */
function person(name: string): [string, string] | null {
  if (name.startsWith("{") && inside(name) !== null) return [showValue(name), ""];
  const parts = split(name, /,/u), words = parts.map(p => split(p, /[\s~]/u));
  // de Vries, the word "others", and the form with a comma before "Jr."
  if (parts.length > 2 || words.some(w => w.some(word => /^\p{Ll}/u.test(word)))) return null;
  return parts.length > 1 ? [showValue(parts[0]), showValue(parts[1])] : [showValue(words[0].slice(-1).join(" ")), showValue(words[0].slice(0, -1).join(" "))];
}
/** Splits a text outside braces. */
function split(s: string, at: RegExp): string[] {
  const out = [""];
  let depth = 0;
  for (const c of s) { if (c === "{") depth++; else if (c === "}") depth--; if (!depth && at.test(c)) out.push(""); else out[out.length - 1] += c; }
  return out.map(p => p.trim()).filter(Boolean);
}
type Entry = { people: ([string, string] | null)[]; title: string; year: string };
const entryOf = (e: BibEntry): Entry => ({ people: names(rawField(e, "author", "editor")?.raw ?? "{}").map(person), title: showValue(rawField(e, "title")?.raw ?? ""), year: yearOf(e) });
/** biber: name, year, title; the first names only decide between people of the same family name. */
function compare(a: Entry, b: Entry, most: number): number | null {
  const p = a.people, q = b.people;
  if (!p.length || !q.length) { const n = before(p.length ? p[0]![0] : a.title, q.length ? q[0]![0] : b.title); return n !== 0 ? n : p.length || q.length ? null : byYear(); }
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    // A long list is shortened to its first author.
    if (i && Math.max(p.length, q.length) > most) return null;
    if (!p[i] || !q[i]) return p.length < 4 && q.length < 4 && i ? p[i] ? 1 : -1 : null;
    for (const part of [0, 1]) { const n = before(p[i]![part], q[i]![part]); if (n !== 0) return n; }
  }
  return byYear();
  function byYear() { return !a.year || !b.year ? null : a.year === b.year ? before(a.title, b.title) || null : a.year < b.year ? -1 : 1; }
}
/** What BibTeX does not say in letters of ASCII, has no place in its order that would be known here. */
const DARK = "\uffff";
/** purify$ and change.case$ of BibTeX. */
const purified = (s: string) => s.replace(/(?<!\{)\\[&%$#_]/gu, "").replace(/\\[A-Za-z]*./gu, DARK).replace(/[\s~-]/gu, " ").replace(/[^\p{L}\p{N}\uffff ]/gu, "").replace(/[A-Z]/gu, c => c.toLowerCase());
/** The key by which plain.bst and abbrv.bst sort: the people, four spaces, the year, four spaces, the title without its article. */
function bibtexKey(e: BibEntry, initials: boolean): string {
  const value = (name: string) => { const raw = rawField(e, name)?.raw, body = raw === undefined ? "" : inside(raw); return body === null ? DARK : body.replace(/\s+/gu, " ").trim(); };
  const chop = (s: string, ...words: string[]) => words.reduce((t, w) => t.startsWith(w + " ") ? t.slice(w.length + 1) : t, s);
  const people = (field: string) => names("{" + value(field) + "}").map(name => {
    if (name === "others") return "et al";
    const parts = split(name, /,/u), words = split(parts[0] ?? "", /[\s~]/u);
    if (parts.length > 2) return DARK;
    // Without a comma the family name begins with the first word in small letters, otherwise it is the last word.
    const small = words.slice(0, -1).findIndex(w => /^[^A-Za-z{]*[a-z]/u.test(w)), at = parts.length > 1 ? 0 : small < 0 ? words.length - 1 : small;
    const given = parts.length > 1 ? split(parts[1], /[\s~]/u) : words.slice(0, at), first = initials ? given.flatMap(g => g.split("-")).map(g => /^[A-Za-z]/u.test(g) ? g[0] : DARK) : given;
    return purified(words.slice(at).join(" ")) + (first.length ? "  " + purified(first.join(" ")) : "");
  }).join("   ");
  const fields = /^(?:in)?book$/u.test(e.type) ? ["author", "editor"] : e.type === "proceedings" ? ["editor", "organization"] : e.type === "manual" ? ["author", "organization"] : ["author"], who = fields.find(f => value(f));
  return (!who ? "" : who === "organization" ? purified(chop(value(who), "The")) : people(who)) + "    " + purified(value("year")) + "    " + purified(chop(value("title"), "The", "An", "A"));
}
function compareKeys(a: string, b: string): number | null {
  let i = 0;
  while (i < a.length && a[i] === b[i] && a[i] !== DARK) i++;
  if (i === a.length && i === b.length) return 0;
  return /^[a-z0-9 ]?$/u.test(a[i] ?? "") && /^[a-z0-9 ]?$/u.test(b[i] ?? "") ? (a[i] ?? "") < (b[i] ?? "") ? -1 : 1 : null;
}
/** Every printed source with its number, or null: the style is not known, or two sources whose order is not certain. */
export function numberSources(cites: readonly string[], entries: readonly BibEntry[], style: ListStyle): [string, string][] | null {
  if (style.odd || !style.order) return null;
  const list = printed(cites, entries);
  // These fields change what is printed or how it is sorted.
  if (list.some(e => !e.closed || !e.sound || e.fields.some(f => /^(?:crossref|xref|xdata|related|entryset|presort|sortkey|sortname|sorttitle|sortyear|shorthand|options|key|ids|skipbib|label|useprefix)$/u.test(f.name)))) return null;
  if (style.order === "name") {
    let sure = true;
    const how = <T>(key: (e: BibEntry) => T, order: (a: T, b: T) => number | null) => { const keys = new Map(list.map(e => [e, key(e)])); list.sort((a, b) => { const n = order(keys.get(a)!, keys.get(b)!); if (n === null) sure = false; return n ?? 0; }); };
    if (style.bibtex) how(e => bibtexKey(e, !!style.initials), compareKeys);
    else { if (list.some(e => entryOf(e).people.includes(null))) return null; how(entryOf, (a, b) => compare(a, b, style.people ?? 3)); }
    if (!sure) return null;
  }
  return list.map((e, i) => [e.key, String(i + 1)]);
}
/** About what the list prints for a source, to know how many lines it takes. */
export function printedText(e: BibEntry, number: number, bibtex: boolean): string {
  const f = (...names: string[]) => { const raw = rawField(e, ...names); return raw ? showValue(raw.raw).replace(/\s+/gu, " ") : ""; }, people = authorsOf(e);
  const who = !people ? f("organization") : bibtex ? people.split("; ").map(n => n.split(",").map(s => s.trim()).reverse().join(" ")).join(" and ") : people.split("; ").map(n => { const [family, ...given] = n.split(","); return [family.toUpperCase(), ...given].join(","); }).join("; ");
  const inside = f("booktitle", "journal", "journaltitle"), url = f("url", "howpublished");
  const parts = [who, [f("title"), f("subtitle")].filter(Boolean).join(": ") + (url && !bibtex ? " [online]" : ""), inside, f("edition"), [f("address", "location"), f("publisher", "institution", "school")].filter(Boolean).join(": "), [f("year", "date"), f("volume"), f("number"), f("pages")].filter(Boolean).join(", "),
    ...bibtex ? [f("howpublished"), f("note")] : [f("isbn") && "ISBN " + f("isbn"), f("issn") && "ISSN " + f("issn"), f("doi") && "Dostupné z DOI: " + f("doi"), f("url") && "Dostupné také z: " + f("url"), f("note")]];
  return `[${number}] ${parts.filter(s => s.trim()).join(". ")}.`;
}

/** The names the paper itself gives its list, to find it in the PDF. `texts`: without comments. */
export function listNames(texts: readonly string[]): string[] {
  const all = texts.join("\n"), group = "\\{((?:[^{}]|\\{[^{}]*\\})*)\\}", out: string[] = [], add = (pattern: string, where = all) => { for (const m of where.matchAll(new RegExp(pattern, "gu"))) out.push(showValue("{" + (m[1] ?? m[2]) + "}").replace(/\s+/gu, " ").trim()); };
  for (const m of all.matchAll(/\\printbibliography\s*\[((?:[^[\]{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\]/gu)) add(`(?:^|,)\\s*title\\s*=\\s*(?:${group}|([^,{}]+))`, m[1]);
  add(`\\\\(?:(?:re|provide)?newcommand\\*?|def)\\s*\\{?\\s*\\\\(?:refname|bibname)\\s*\\}?\\s*${group}`);
  for (const m of all.matchAll(/\\DefineBibliographyStrings\s*\{[^{}]*\}\s*\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}/gu)) add(`(?:^|,)\\s*(?:bibliography|references)\\s*=\\s*${group}`, m[1]);
  return out.filter(Boolean);
}
export const sourceTitles = (entries: readonly BibEntry[]) => entries.map(e => showValue(rawField(e, "title")?.raw ?? "")).filter(Boolean);
/** The pages \ThesisStart prints: the title, the assignment only for some kinds of papers, the declaration; or a whole PDF. */
export type Front = { pages: string[]; title: string; pdf?: string };
export function frontPages(texts: readonly string[], pagesOf: (pdf: string) => number | null): Front {
  const start = texts.map(t => /\\ThesisStart\s*\{([^{}]*)\}/u.exec(t.split("\\newcommand{\\ThesisStart}")[0])?.[1].trim()).find(Boolean) ?? "male";
  if (start !== "male" && start !== "female") {
    const count = pagesOf(start) ?? 3, name = "Zadání a\u00a0prohlášení z\u00a0PDF";
    return { pages: Array.from({ length: count }, (_, i) => i ? `${name}, ${i + 1}. strana` : name), title: name, pdf: start };
  }
  // The class runs its options in its own order, so of two kinds of a paper the later one here holds.
  const options = texts.map(t => /\\documentclass\s*\[([^\]]*)\]\s*\{tulthesis\}/u.exec(t)?.[1]).find(o => o !== undefined)?.split(",").map(o => o.trim()) ?? [];
  const kind = ["SP", "Proj", "Autoref", "Teze", "Hab", "Dis", "DP", "BP"].find(k => options.includes(k)) ?? "BP";
  return ["BP", "DP", "Proj"].includes(kind) ? { pages: ["Titulní strana", "Zadání", "Prohlášení"], title: "Titulní strana, zadání a\u00a0prohlášení" } : { pages: ["Titulní strana", "Prohlášení"], title: "Titulní strana a\u00a0prohlášení" };
}
