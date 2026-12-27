// WORD-WYSIWYG-001: what in a part Word mode cannot read moves the numbers behind it. The page counts headings and notes itself, so
// behind a heading it does not know every number would be too low and look as sure as the others. Pure, no DOM.

/** `heading`: the highest level (1…) that may have been counted there, 0 = none. `notes`: how many marks of notes its LaTeX makes. */
export type Doubt = { heading: number; notes: number };
/** Commands and environments of the author that count something: \oddil → `\oddil`, environment → its name. */
export type OwnCounting = Map<string, Doubt>;
const NONE: Doubt = { heading: 0, notes: 0 };
const higher = (a: number, b: number) => a && b ? Math.min(a, b) : a || b;
const sum = (a: Doubt, b: Doubt): Doubt => ({ heading: higher(a.heading, b.heading), notes: a.notes + b.notes });

const DEFINES = /\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand|(?:re)?newenvironment|(?:New|Renew|Provide|Declare)DocumentEnvironment|[gex]?def)(?![A-Za-z@])\s*\*?\s*/gu;
/** Commands of the templates: they are known to leave the numbers of headings and notes as they were. */
const TEMPLATE = /^\\?(?:ThesisStart|ThesisTitle|Assignment|Declaration\w*|TitulniStrana|Prohlaseni\w*|abstract\w*|keywords\w*|acknowledgement|abbrList)$/u;
const groupEnd = (s: string, at: number): number => {
  for (let depth = 0; at < s.length; at++) {
    if (s[at] === "\\") at++;
    else if (s[at] === "{") depth++;
    else if (s[at] === "}" && !--depth) return at + 1;
  }
  return s.length;
};
/** The definitions of a text and what is left of it without them. */
function split(text: string): { rest: string; own: [name: string, body: string][] } {
  let rest = "", done = 0;
  const own: [string, string][] = [];
  DEFINES.lastIndex = 0;
  for (let m: RegExpExecArray | null; m = DEFINES.exec(text);) {
    const name = /^\{?\s*(\\[A-Za-z@]+|[A-Za-z@*]+)\s*\}?/u.exec(text.slice(DEFINES.lastIndex, DEFINES.lastIndex + 80));
    if (!name) continue;
    let at = DEFINES.lastIndex + name[0].length, body = "";
    if (/def$/u.test(m[0].trimEnd())) { const from = text.indexOf("{", at); at = from < 0 ? text.length : groupEnd(text, from); body = from < 0 ? "" : text.slice(from, at); }
    else for (let gap: RegExpExecArray | null; gap = /^\s*(?=[[{])/u.exec(text.slice(at, at + 40));) {
      const from = at + gap[0].length, close = text[from] === "[" ? text.indexOf("]", from) + 1 : groupEnd(text, from);
      // The body of a command is its first group; an environment has two.
      if (text[from] === "{" && body && !/nvironment/u.test(m[0]) && !/DocumentCommand/u.test(m[0])) break;
      if (text[from] === "{") body += text.slice(from, close);
      at = close || text.length;
    }
    own.push([name[1], body]);
    rest += text.slice(done, m.index); done = DEFINES.lastIndex = Math.max(at, m.index + m[0].length);
  }
  return { rest: rest + text.slice(done), own };
}
const NAMES = ["chapter", "section", "subsection", "subsubsection"];
/** A figure or a table may read its drawing from a file; a picture has no headings. */
const FLOAT = /\\begin\s*\{(?:figure|table|wrap\w+|sideways\w+|tikzpicture)\*?\}/u;
function read(text: string, own: OwnCounting, chapters: boolean): Doubt {
  if (!text.includes("\\")) return NONE;
  // Nothing before the text of the paper counts anything.
  const begin = text.indexOf("\\begin{document}"), of = begin < 0 ? text : text.slice(begin + 16), float = FLOAT.test(of);
  let out = NONE;
  const level = (name: string) => { const at = NAMES.indexOf(name) + (chapters ? 1 : 0); return at > 0 ? at : 0; };
  for (const [, begins, name, star, rest] of of.matchAll(/\\(?:begin\s*\{([^{}]*)\}|([A-Za-z@]+)(\*?)(?=\s*(\[|\{[^{}]*\})?))/gu)) {
    const known = own.get(begins ?? "\\" + name);
    if (known) { out = sum(out, known); continue; }
    if (begins !== undefined) continue;
    if (NAMES.includes(name) && !star) out = sum(out, { heading: level(name), notes: 0 });
    else if (name === "footnote" || name === "footnotemark" && rest !== "[") out = sum(out, { heading: 0, notes: 1 });
    else if (/^(?:set|addto|step|refstep)counter$/u.test(name)) { const counter = rest?.slice(1, -1).trim() ?? ""; out = sum(out, counter === "footnote" ? { heading: 0, notes: Infinity } : { heading: level(counter), notes: 0 }); }
    else if (/^(?:input|include|subfile|import|subimport)$/u.test(name) && !float && !/\.(?!tex\})[A-Za-z]+\}$/u.test(rest ?? "")) out = sum(out, { heading: 1, notes: Infinity });
  }
  return out;
}
/** Which commands of the author count headings or notes. `texts`: the setup of the paper without comments. */
export function ownCounting(texts: readonly string[], chapters: boolean): OwnCounting {
  const own: OwnCounting = new Map(), all = texts.flatMap(t => split(t).own).filter(([name]) => !TEMPLATE.test(name));
  // A command may use another one that counts.
  for (let round = 0, more = true; more && round < 5; round++) {
    more = false;
    for (const [name, body] of all) { const now = /\\appendix(?![A-Za-z@])/u.test(body) ? { ...read(body, own, chapters), heading: 1 } : read(body, own, chapters); if ((now.heading || now.notes) && !own.has(name)) { own.set(name, now); more = true; } }
  }
  return own;
}
/** What a piece of LaTeX counts, or null when it leaves the numbers alone. `text`: with comments and code blanked out (mask). */
export function doubtOf(text: string, own: OwnCounting, chapters: boolean): Doubt | null {
  const found = read(split(text).rest, own, chapters);
  return found.heading || found.notes ? found : null;
}
