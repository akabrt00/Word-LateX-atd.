// WORD-CITE-001: the sources in a .bib file. The text of the file is the authority: an edit changes only the values
// the author changed (or adds an entry at the end); every other character stays as it was.

export type BibField = { name: string; from: number; to: number; valueFrom: number; raw: string };
/** `closed`: read to its closing brace. `sound`: and no field is there twice. */
export type BibEntry = { key: string; type: string; from: number; to: number; fields: BibField[]; closed: boolean; sound: boolean };

const skipSpace = (s: string, at: number) => {
  for (;;) {
    while (at < s.length && /\s/u.test(s[at])) at++;
    if (s[at] !== "%") return at;
    while (at < s.length && s[at] !== "\n") at++;
  }
};
/** Index after a {…} group: as in BibTeX, every brace counts, escaped or not. */
function group(s: string, at: number): number {
  for (let depth = 0; at < s.length; at++) {
    if (s[at] === "{") depth++;
    else if (s[at] === "}" && !--depth) return at + 1;
  }
  return -1;
}
function value(s: string, at: number): number {
  for (;;) {
    if (s[at] === "{") at = group(s, at);
    else if (s[at] === "\"") {
      let depth = 0, i = at + 1;
      for (; i < s.length && (depth || s[i] !== "\""); i++) { if (s[i] === "{") depth++; else if (s[i] === "}") depth--; }
      at = i < s.length ? i + 1 : -1;
    } else {
      const word = /^[^\s{}",#=%()]+/u.exec(s.slice(at, at + 200));
      at = word ? at + word[0].length : -1;
    }
    if (at < 0) return -1;
    const next = skipSpace(s, at);
    if (s[next] !== "#") return at;
    at = skipSpace(s, next + 1);
  }
}
/** Index after the parenthesis that closes the one at `at`; parentheses within braces do not count. */
function parens(s: string, at: number): number {
  for (let depth = 0, open = 0; at < s.length; at++) {
    if (s[at] === "{") depth++; else if (s[at] === "}") depth--;
    else if (!depth && s[at] === "(") open++;
    else if (!depth && s[at] === ")" && !--open) return at + 1;
  }
  return -1;
}
/** The entries of a .bib file, in its order. @string, @preamble, @comment and what is commented out are left out. */
export const readBib = (s: string) => scanBib(s).entries;
/** `broken`: something in the file is not closed or is no entry, so what follows it is not safe. */
function scanBib(s: string): { entries: BibEntry[]; broken: boolean } {
  const out: BibEntry[] = [];
  let broken = false;
  const re = /%|@\s*([A-Za-z]+)\s*([{(])/gu;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m[0] === "%") { const line = s.indexOf("\n", m.index); re.lastIndex = line < 0 ? s.length : line; continue; }
    const type = m[1].toLowerCase(), open = m.index + m[0].length - 1;
    if (["string", "preamble", "comment"].includes(type)) { const to = m[2] === "{" ? group(s, open) : parens(s, open); if (to > 0) re.lastIndex = to; else broken = true; continue; }
    const key = /^\s*([^\s,{}()"#%=~\\]+)\s*(?=[,})])/u.exec(s.slice(open + 1, open + 300));
    if (!key) { broken = true; continue; }
    const keyTo = open + 1 + key[0].length;
    const entry: BibEntry = { key: key[1], type, from: m.index, to: keyTo, fields: [], closed: false, sound: false };
    let at = keyTo;
    for (;;) {
      at = skipSpace(s, at);
      if (s[at] === (m[2] === "{" ? "}" : ")")) { entry.to = at + 1; entry.closed = true; break; }
      if (s[at] !== ",") break;
      at = skipSpace(s, at + 1);
      if (s[at] === (m[2] === "{" ? "}" : ")")) { entry.to = at + 1; entry.closed = true; break; }
      const name = /^([A-Za-z][\w:.+-]*)\s*=/u.exec(s.slice(at, at + 200));
      if (!name) break;
      const valueFrom = skipSpace(s, at + name[0].length), to = value(s, valueFrom);
      if (to < 0) break;
      entry.fields.push({ name: name[1].toLowerCase(), from: at, to, valueFrom, raw: s.slice(valueFrom, to) });
      entry.to = at = to;
    }
    entry.sound = entry.closed && new Set(entry.fields.map(f => f.name)).size === entry.fields.length;
    broken ||= !entry.closed;
    re.lastIndex = entry.to;
    out.push(entry);
  }
  return { entries: out, broken };
}

// ---------- plain text ↔ the value of a field ----------
const ESCAPED: Record<string, string> = { "#": "\\#", "%": "\\%", "&": "\\&", "$": "\\$", "_": "\\_", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}", " ": "~" };
/** Web addresses, DOI and the like are written as they are. */
const VERBATIM = new Set(["url", "doi", "eprint", "urldate", "date"]);
/** Lists of names for LaTeX: a plain "and" in them needs braces. */
const LISTS = new Set(["publisher", "organization", "institution", "school", "address", "location"]);
export function encodeValue(name: string, text: string): string {
  text = text.replace(/\s+/gu, c => c === " " ? c : " ").trim();
  // eslint-disable-next-line no-control-regex
  if (/[{}\\\u0000-\u001f\u007f]/u.test(text)) throw Error("Údaj nesmí obsahovat složené závorky ani zpětné lomítko.");
  if (text.length > 2000) throw Error("Údaj je příliš dlouhý.");
  if (VERBATIM.has(name)) {
    if (/[\s"]/u.test(text)) throw Error("Adresa a DOI nesmějí obsahovat mezery ani uvozovky.");
    return text;
  }
  return Array.from(text).map(c => ESCAPED[c] ?? c).join("");
}
/** The inside of {…} or "…", a bare number, or null for anything else (a macro, a concatenation). */
export function inside(raw: string): string | null {
  if (/^\d+$/u.test(raw)) return raw;
  if (raw[0] === "{" && group(raw, 0) === raw.length) return raw.slice(1, -1);
  if (/^"[^"#]*"$/u.test(raw)) return raw.slice(1, -1);
  return null;
}
/** The plain text of a value, or null when it holds LaTeX that plain text cannot express. */
export function decodeValue(name: string, raw: string): string | null {
  const body = inside(raw)?.replace(/\s+/gu, " ").trim();
  if (body === undefined) return null;
  if (VERBATIM.has(name)) return /[{}\\\s"]/u.test(body) ? null : body;
  let out = "";
  for (let at = 0; at < body.length;) {
    const found = Object.entries(ESCAPED).find(([, token]) => body.startsWith(token, at));
    if (found) { out += found[0]; at += found[1].length; continue; }
    if ("{}\\#%&$^".includes(body[at])) return null;
    out += body[at++];
  }
  return out;
}
const ACCENTS: Record<string, string> = { "'": "́", "`": "̀", "^": "̂", "\"": "̈", "~": "̃", "=": "̄", ".": "̇", v: "̌", r: "̊", u: "̆", H: "̋", c: "̧", k: "̨" };
const LETTERS: Record<string, string> = { ss: "ß", o: "ø", O: "Ø", l: "ł", L: "Ł", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", aa: "å", AA: "Å", i: "i", j: "j",
  textendash: "–", textemdash: "—", textbar: "|", LaTeX: "LaTeX", TeX: "TeX", ldots: "…", dots: "…" };
/** A value as text, only for showing. */
export function showValue(raw: string): string {
  return (inside(raw) ?? raw)
    .replace(/\\(['`^"~=.])\s*(?:\{\s*\\?([A-Za-z])\s*\}|\\?([A-Za-z]))/gu, (_, a: string, x?: string, y?: string) => ((x ?? y)! + ACCENTS[a]).normalize("NFC"))
    .replace(/\\([vruHck])(?:\s*\{\s*\\?([A-Za-z])\s*\}|\s+([A-Za-z]))/gu, (_, a: string, x?: string, y?: string) => ((x ?? y)! + ACCENTS[a]).normalize("NFC"))
    .replace(/\\([A-Za-z]+)(?:\s*\{\}|\s+|(?![A-Za-z]))/gu, (m, n: string) => LETTERS[n] ?? (m.includes("{}") ? "" : " "))
    .replace(/\\([^A-Za-z])/gu, "$1").replace(/[{}]/gu, "").replace(/~/gu, " ").replace(/\s+/gu, " ").trim();
}

export const rawField = (entry: BibEntry, ...names: string[]) => names.map(n => entry.fields.find(f => f.name === n)).find(Boolean) ?? null;
const shown = (entry: BibEntry, ...names: string[]) => { const f = rawField(entry, ...names); return f ? showValue(f.raw) : ""; };
/** The names of a person field, split at the word "and" outside braces. */
export function names(raw: string): string[] {
  const body = (inside(raw) ?? raw).replace(/\s+/gu, " ").trim(), out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "{") depth++; else if (body[i] === "}") depth--;
    else if (!depth && / and /iu.test(body.slice(i, i + 5))) { out.push(body.slice(start, i)); start = i + 5; i += 4; }
  }
  return [...out, body.slice(start)].map(n => n.trim()).filter(Boolean);
}
function surname(name: string): string {
  if (name.startsWith("{") && group(name, 0) === name.length) return showValue(name);
  const comma = name.indexOf(","), text = showValue(comma > 0 ? name.slice(0, comma) : name);
  return comma > 0 ? text : text.split(" ").pop() ?? text;
}
/** "Satrapa 2022", "Novák a Kolář 2020", "Plíva a kol. 2023", or the start of the title. */
export function shortName(entry: BibEntry): string {
  const people = rawField(entry, "author", "editor"), list = people ? names(people.raw).map(surname).filter(Boolean) : [];
  const title = shown(entry, "shorttitle", "title"), year = yearOf(entry);
  const who = list.length > 2 ? list[0] + " a kol." : list.join(" a ") || (title.length > 28 ? title.slice(0, 27).trim() + "…" : title) || entry.key;
  return who + (year ? " " + year : "");
}
export const yearOf = (entry: BibEntry) => /\d{4}/u.exec(shown(entry, "year", "date"))?.[0] ?? "";
export const titleOf = (entry: BibEntry) => [shown(entry, "title"), shown(entry, "subtitle")].filter(Boolean).join(": ") || entry.key;
export const authorsOf = (entry: BibEntry) => { const f = rawField(entry, "author", "editor"); return f ? names(f.raw).map(showValue).join("; ") : ""; };
/** Where it was published, for the second line of the list. */
export const placeOf = (entry: BibEntry) => [shown(entry, "journal", "journaltitle", "booktitle", "school", "institution", "publisher", "organization"), yearOf(entry)].filter(Boolean).join(", ");

// ---------- what the form asks for ----------
export type Kind = "book" | "article" | "web" | "chapter" | "thesis" | "norm" | "other";
/** `names`: the field is written under the first name; an existing entry may use any of them. */
export type FormField = { id: string; label: string; names: string[]; hint?: string; required?: boolean };
const F = (id: string, label: string, names = [id], hint?: string, required?: boolean): FormField => ({ id, label, names, hint, required });
const AUTHOR = F("author", "Autoři", ["author"], "Příjmení, Jméno; Příjmení, Jméno"), TITLE = F("title", "Název", ["title"], undefined, true), YEAR = F("year", "Rok", ["year", "date"]);
const PLACE = F("address", "Místo", ["address", "location"]), PUBLISHER = F("publisher", "Vydavatel"), URL_ = F("url", "Odkaz", ["url"], "https://…"), DOI = F("doi", "DOI", ["doi"], "10.1234/…"), PAGES = F("pages", "Strany", ["pages"], "15-28");
const SEEN = F("urldate", "Navštíveno", ["urldate"], "2026-12-03");
export const KINDS: Record<Kind, { label: string; type: string; types: string[]; fields: FormField[] }> = {
  book: { label: "Kniha", type: "book", types: ["book", "mvbook", "booklet", "collection", "proceedings"],
    fields: [AUTHOR, TITLE, F("edition", "Vydání", ["edition"], "2"), PLACE, PUBLISHER, YEAR, F("isbn", "ISBN"), DOI, URL_, SEEN] },
  article: { label: "Článek v časopise", type: "article", types: ["article"],
    fields: [AUTHOR, TITLE, F("journal", "Časopis", ["journal", "journaltitle"], undefined, true), F("volume", "Ročník"), F("number", "Číslo", ["number", "issue"]), PAGES, YEAR, DOI, URL_, SEEN] },
  web: { label: "Webová stránka", type: "online", types: ["online", "www", "electronic"],
    fields: [AUTHOR, TITLE, F("publisher", "Vydavatel", ["publisher", "organization"]), YEAR, { ...URL_, required: true }, SEEN] },
  chapter: { label: "Část knihy nebo sborníku", type: "inproceedings", types: ["inproceedings", "conference", "incollection", "inbook"],
    fields: [AUTHOR, TITLE, F("booktitle", "Kniha, sborník", ["booktitle"], undefined, true), PLACE, PUBLISHER, YEAR, PAGES, F("isbn", "ISBN"), DOI, URL_] },
  thesis: { label: "Závěrečná práce", type: "thesis", types: ["thesis", "mastersthesis", "phdthesis"],
    fields: [AUTHOR, TITLE, F("type", "Druh práce", ["type"], "Diplomová práce", true), F("institution", "Škola", ["institution", "school"], undefined, true), PLACE, YEAR, URL_, SEEN] },
  norm: { label: "Norma", type: "manual", types: ["manual", "standard"],
    fields: [F("title", "Označení", ["title"], "ČSN ISO 690", true), F("subtitle", "Název normy"), F("edition", "Vydání"), PLACE, PUBLISHER, YEAR, F("note", "Poznámka", ["note"], "Třídicí znak 01 0197")] },
  other: { label: "Jiný zdroj", type: "misc", types: [],
    fields: [AUTHOR, TITLE, PLACE, PUBLISHER, YEAR, F("note", "Poznámka"), DOI, URL_, SEEN] },
};
export const kindOf = (type: string): Kind => (Object.keys(KINDS) as Kind[]).find(k => KINDS[k].types.includes(type)) ?? "other";
/** Values of a form by field id; `organization`: the author is an institution. null: LaTeX the form does not touch. */
export type Values = Record<string, string | null> & { organization?: string | null };

const fieldOf = (entry: BibEntry, field: FormField) => rawField(entry, ...field.names);
/** "2023" from a date of any form is not a year the form could write back. */
export function readValues(entry: BibEntry): Values {
  const out: Values = {};
  for (const field of KINDS[kindOf(entry.type)].fields) {
    const found = fieldOf(entry, field);
    if (field.id !== "author") {
      const braced = found && LISTS.has(found.name) ? inside(found.raw)?.trim() : undefined;
      out[field.id] = !found ? "" : decodeValue(found.name, braced?.startsWith("{") && group(braced, 0) === braced.length ? braced : found.raw);
      continue;
    }
    out.author = out.organization = "";
    if (!found) continue;
    const list = names(found.raw);
    const whole = list.length === 1 && list[0].startsWith("{") ? decodeValue("author", list[0]) : null;
    if (whole !== null && group(list[0], 0) === list[0].length) { out.organization = whole; continue; }
    const people = list.map(n => decodeValue("author", `{${n}}`));
    out.author = people.some(p => p === null || p.includes(";")) ? null : people.join("; ");
  }
  return out;
}
/** The value a field gets, without the outer braces; "" leaves the field out. */
function written(field: FormField, name: string, values: Values): string {
  if (field.id === "author") {
    const body = encodeValue("author", values.organization ?? "");
    if (body) return `{${body}}`;
    return (values.author ?? "").split(/;|(?<=\s)and(?=\s)/iu).map(n => encodeValue("author", n)).filter(Boolean).join(" and ");
  }
  let text = values[field.id] ?? "";
  if (field.id === "doi") text = text.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/iu, "");
  if (field.id === "url" && text.trim() && !/^https?:\/\/[^\s]+\.[^\s]/iu.test(text.trim())) throw Error("Odkaz musí začínat http:// nebo https://.");
  if (field.id === "urldate" && text.trim() && !/^\d{4}-\d{2}-\d{2}$/u.test(text.trim())) throw Error("Datum návštěvy napište jako 2026-12-03.");
  const body = encodeValue(name, text);
  return LISTS.has(name) && /\sand\s/iu.test(body) ? `{${body}}` : body;
}
/** An entry that never had a required value (`old`) may go on without it. */
function check(kind: Kind, values: Values, old?: Values) {
  for (const f of KINDS[kind].fields) if (f.required && values[f.id] !== null && !values[f.id]?.trim() && (!old || old[f.id])) throw Error(`Vyplňte ${f.label === "Název" ? "název" : "pole " + f.label}.`);
}
/** A key no other entry has (BibTeX compares them without case): surname and year. */
export function newKey(values: Values, taken: string[]): string {
  const ascii = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/gu, "").toLowerCase().replace(/[^a-z0-9]+/gu, "");
  const first = (values.author ?? "").split(";")[0], comma = first.indexOf(",");
  const who = ascii(comma > 0 ? first.slice(0, comma) : first.trim().split(/\s+/u).pop() ?? "") || ascii((values.organization ?? "").slice(0, 24)) || ascii(values.title ?? "").slice(0, 16) || "zdroj";
  const base = (who + (/\d{4}/u.exec(values.year ?? "")?.[0] ?? "")).slice(0, 40), used = new Set(taken.map(k => k.toLowerCase()));
  if (!used.has(base)) return base;
  for (let n = 0; ; n++) { const key = base + (n < 26 ? "abcdefghijklmnopqrstuvwxyz"[n] : "-" + n); if (!used.has(key)) return key; }
}
const eol = (text: string) => text.includes("\r\n") ? "\r\n" : "\n";
/** The same entry apart from its place in the file. */
const same = (a: string, x: BibEntry, b: string, y: BibEntry) => a.slice(x.from, x.to) === b.slice(y.from, y.to);

/** The file with a new entry at its end; everything before it stays as it was. */
export function addEntry(text: string, kind: Kind, values: Values, taken: string[]): { text: string; key: string } {
  check(kind, values);
  const { entries: before, broken } = scanBib(text), key = newKey(values, [...taken, ...before.map(e => e.key)]), nl = eol(text);
  const fields = KINDS[kind].fields.map(f => [f.names[0], written(f, f.names[0], values)] as const).filter(([, v]) => v);
  const entry = `@${KINDS[kind].type}{${key},${nl}${fields.map(([n, v]) => `  ${n} = {${v}}`).join("," + nl)}${nl}}${nl}`;
  const gap = !text.trim() ? "" : text.endsWith(nl + nl) ? "" : text.endsWith("\n") ? nl : nl + nl;
  const out = text + gap + entry, after = readBib(out), made = after[after.length - 1];
  // Read again: the old entries as they were, and the new one exactly as the form says. (An unfinished entry at the end would swallow it.)
  if (broken || after.length !== before.length + 1 || !before.every((e, i) => same(text, e, out, after[i])) || !made.sound || made.key !== key ||
    made.type !== KINDS[kind].type || made.fields.length !== fields.length || !made.fields.every((f, i) => f.name === fields[i][0] && f.raw === `{${fields[i][1]}}`))
    throw Error("Soubor se zdroji obsahuje neuzavřený nebo neplatný záznam. Opravte ho v LaTeX režimu.");
  return { text: out, key };
}
/** The file with the changed values of one entry; a value the author left alone keeps its spelling. */
export function editEntry(text: string, key: string, values: Values): string {
  const before = readBib(text), found = before.filter(e => e.key === key);
  if (found.length !== 1 || !found[0].sound) throw Error("Tento záznam upravte v LaTeX režimu.");
  const entry = found[0], kind = kindOf(entry.type), old = readValues(entry), nl = eol(text);
  check(kind, values, old);
  const edits: { from: number; to: number; insert: string }[] = [], expected = new Map(entry.fields.map(f => [f.name, f.raw]));
  const added: string[] = [], removed = new Set<BibField>();
  for (const field of KINDS[kind].fields) {
    const author = field.id === "author";
    if (values[field.id] === null || values[field.id] === undefined) continue;
    if ((values[field.id] ?? "").trim() === (old[field.id] ?? "").trim() && (!author || (values.organization ?? "").trim() === (old.organization ?? "").trim())) continue;
    const at = fieldOf(entry, field), name = at?.name ?? field.names[0], body = written(field, name, values);
    if (at && body) { edits.push({ from: at.valueFrom, to: at.to, insert: `{${body}}` }); expected.set(name, `{${body}}`); }
    else if (at) {
      // The comma stays with the field before; the line goes with the field.
      const comma = skipSpace(text, at.to), rest = text[comma] === "," ? comma + 1 : at.to;
      if (text.slice(at.from, at.valueFrom).includes("%") || text.slice(at.to, rest).includes("%")) throw Error("U údaje je poznámka (%). Smažte ho v LaTeX režimu.");
      let from = at.from; while (/[ \t]/u.test(text[from - 1])) from--;
      const line = /^[ \t]*\r?\n/u.exec(text.slice(rest, rest + 200));
      edits.push({ from, to: line ? rest + line[0].length : rest, insert: "" }); expected.delete(name); removed.add(at);
    } else if (body) { added.push(`,${nl}  ${name} = {${body}}`); expected.set(name, `{${body}}`); }
  }
  if (added.length) {
    // After the last value that stays.
    const to = entry.fields.filter(f => !removed.has(f)).pop()?.to ?? entry.from + text.slice(entry.from, entry.to).indexOf(key) + key.length;
    edits.push({ from: to, to, insert: added.join("") });
  }
  let out = text;
  edits.sort((a, b) => b.from - a.from || b.to - a.to).forEach(e => { out = out.slice(0, e.from) + e.insert + out.slice(e.to); });
  const after = readBib(out), index = before.indexOf(entry), made = after[index];
  if (after.length !== before.length || !before.every((e, i) => i === index || same(text, e, out, after[i])) || !made.sound || made.key !== key || made.type !== entry.type ||
    made.fields.length !== expected.size || !made.fields.every(f => expected.get(f.name) === f.raw)) throw Error("Tuto změnu tady nejde bezpečně zapsat. Udělejte ji v LaTeX režimu.");
  return out;
}
/** Values for the form from an entry found online; LaTeX the form cannot hold is turned into text to be checked. */
export function importValues(bibtex: string): { kind: Kind; values: Values } | null {
  const entry = readBib(bibtex)[0];
  if (!entry) return null;
  const kind = kindOf(entry.type), values = readValues(entry);
  for (const field of KINDS[kind].fields) {
    if (values[field.id] !== null) continue;
    const found = fieldOf(entry, field)!;
    if (field.id !== "author") { values[field.id] = showValue(found.raw); continue; }
    const list = names(found.raw), whole = list.length === 1 && list[0].startsWith("{") && group(list[0], 0) === list[0].length;
    values.author = whole ? "" : list.map(showValue).join("; ");
    values.organization = whole ? showValue(list[0]) : "";
  }
  values.doi ||= decodeValue("doi", rawField(entry, "doi")?.raw ?? "{}") ?? "";
  return { kind, values };
}
