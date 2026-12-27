// WORD-WYSIWYG-001: the numbers LaTeX will give, counted from the text. Before the first compile there are no others, and after
// an edit those of the last compile may not hold any more. Pure, no DOM; tested in Node and against the .aux of real compiles.
// What cannot be said for sure (macros of the author that count, files nobody can read) is null, and the page shows "?".
import { mathRows } from "./word-foreign.ts";
import { captionKey, UNKNOWN, type AuxNumbers, type NumberState } from "./word-numbers.ts";

/** Headings that count. In doubt is a level with all under it, until the next heading above it counts them anew: the rule of the page (page-doubt.ts). */
type Heading = "chapter" | "section" | "subsection" | "subsubsection";
/** What has a counter of its own. "all": nobody knows any more in which chapter or section the text is. */
export type Counter = "figure" | "table" | "equation" | "footnote" | "listing" | "item" | "sub" | "cite" | "all" | Heading;
export type Kind = "figure" | "table" | "equation" | "heading";
/** What one piece of LaTeX does to the numbers, in the order of the text. `key`: how the targets call the thing; `listed`: how main.aux
 *  does, when it has a [short title]. */
export type Mark =
  | { t: "head"; level: number; starred: boolean; key: string; listed?: string } | { t: "appendix" }
  | { t: "step"; c: Exclude<Counter, "all" | "cite" | "sub" | Heading>; key?: string; listed?: string; quiet?: boolean } | { t: "part" } | { t: "theorem"; name: string }
  | { t: "tag"; number: string | null } | { t: "label"; id: string; arg?: string; sure?: boolean } | { t: "end" }
  /** `made`: a command of the author stands there, which moves these counters; `past`: the place behind it. "note": what follows is the text of the note counted last. */
  | { t: "forget"; made?: Counter[]; past?: boolean } | { t: "note" }
  | { t: "open"; as?: "figure" | "table" | "sub" | "list" | "enum" | "mini" | "strange" | "appendices"; sure?: boolean } | { t: "close" } | { t: "parent" }
  | { t: "set"; c: "footnote" | "item"; to: number | null } | { t: "unsure"; c: Counter[]; by?: string } | { t: "if"; by: number; name?: string }
  /** `moving`: it stands in a caption or a title, which the lists of the paper print as well. */
  | { t: "cite"; keys: string[]; moving?: boolean };

// ------------------------------------------------------------------------------------------------ what the author defines
type Theorem = { counter: string; within: string | null };
/** `risky`: commands and environments of the author with the counters they move; `forgets`: those a \label behind them may belong to;
 *  `opens`: those that begin a formula or a picture and leave it open, so a \label behind them surely does, until one of `closes`.
 *  `names`: which argument is the name of the \label they make, "[" for the optional one, otherwise its place among those in braces. */
export type Own = { risky: Map<string, Counter[]>; forgets: Set<string>; opens: Map<string, number>; closes: Map<string, number>; names: Map<string, string>; theorems: Map<string, Theorem>; always: Counter[]; tabularxBreaks: boolean;
  /** The caption package is there: a \label before the \caption of its float leads nowhere. */
  caption: boolean;
  /** What \nocite before the text of a paper with biblatex names. */
  nocite: string[];
  /** Every \label the author's commands make has the name they get, so all labels can be read in the text. */
  named: boolean };
const HEADINGS = ["chapter", "section", "subsection", "subsubsection", "paragraph", "subparagraph"];
const headingLevel = (c: string) => HEADINGS.slice(0, 4).indexOf(c);
const EQUATIONS = /^(?:equation|align|gather|multline|flalign|alignat|xalignat|eqnarray)(\*?)$/u;
const groupEnd = (s: string, at: number): number => {
  for (let depth = 0; at < s.length; at++) {
    if (s[at] === "\\") at++;
    else if (s[at] === "{") depth++;
    else if (s[at] === "}" && !--depth) return at + 1;
  }
  return -1;
};
const depthAt = (s: string, to: number): number => { let depth = 0; for (let at = 0; at < to; at++) if (s[at] === "\\") at++; else if (s[at] === "{") depth++; else if (s[at] === "}") depth--; return depth; };
const loads = (s: string, names: string) => new RegExp(String.raw`\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{(?:[^{}]*,)?\s*(?:${names})\s*[,}]`, "u").test(s);
const space = (s: string, at: number) => { while (/\s/u.test(s[at] ?? "")) at++; return at; };
const CITE = /\\(?:[A-Za-z]*cite[a-z]*|Cite[a-z]*)(?![A-Za-z@])/u;
const DEFINES = /\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand|newenvironment|renewenvironment|(?:New|Renew|Provide|Declare)DocumentEnvironment|newtcolorbox|(?:New|Renew|Provide|Declare)TColorBox|newtcbtheorem|newtheorem|newmdtheoremenv|declaretheorem|DeclareFixedFootnote|[gex]?def|let|AtBeginEnvironment|AtEndEnvironment|BeforeBeginEnvironment|AfterEndEnvironment|AddToHook|pretocmd|apptocmd|xpretocmd|xapptocmd|patchcmd|xpatchcmd)\s*\*?\s*/gu;
/** What a definition moves when it is used. */
function moves(body: string, risky: Map<string, Counter[]>): Counter[] {
  const out = new Set<Counter>(), table = /\\begin\s*\{(?:\w*table\*?|longtable)\}|\\captionof\s*\{table\}/u.test(body), figure = /\\begin\s*\{(?:\w*figure\*?)\}|\\captionof\s*\{figure\}/u.test(body);
  if (/\\caption(?:of)?(?![A-Za-z@*])/u.test(body)) { if (table || !figure) out.add("table"); if (figure || !table) out.add("figure"); }
  if (/\\begin\s*\{longtable\}/u.test(body)) out.add("table");
  if (/\\begin\s*\{(?:equation|align|gather|multline|flalign|x?alignat|eqnarray|subequations)\}/u.test(body)) out.add("equation");
  for (const [, name] of body.matchAll(/\\(chapter|section|subsection|subsubsection|appendix)(?![A-Za-z@*])/gu)) out.add(name === "appendix" ? "all" : name as Heading);
  if (/\\footnote(?:mark)?(?![A-Za-z@])/u.test(body)) out.add("footnote");
  if (/\\lstinputlisting|\\begin\s*\{lstlisting\}/u.test(body)) out.add("listing");
  if (CITE.test(body)) out.add("cite");
  for (const m of body.matchAll(/\\(?:ref)?(?:step|set|addto)counter\s*\{\s*([^{}]*?)\s*\}/gu)) {
    if (HEADINGS.includes(m[1])) { if (headingLevel(m[1]) >= 0) out.add(m[1] as Heading); }
    else if (/^(?:figure|table|equation|footnote)$/u.test(m[1])) out.add(m[1] as Counter);
    else if (m[1] === "lstlisting") out.add("listing"); else if (/^enum/u.test(m[1])) out.add("item"); else if (/[#\\]/u.test(m[1])) out.add("all");
  }
  for (const m of body.matchAll(/\\(begin\s*\{([^{}]*)\}|[A-Za-z@]+)/gu)) for (const c of risky.get(m[2] ?? "\\" + m[1]) ?? []) out.add(c);
  return [...out];
}
/** The template's own commands: they are known to leave every counter as it was (abbrList takes back the table it made). */
const TEMPLATE = /^\\?(?:ThesisStart|ThesisTitle|Assignment|Declaration\w*|TitulniStrana|abstract\w*|keywords\w*|acknowledgement|abbrList|uzky@text|Prohlaseni\w*)$/u;
/** Numbers of parts of figures, of listings and of formulas that the paper makes its own way. */
const redone = (names: string) => new RegExp(String.raw`\\(?:renewcommand|providecommand|RenewDocumentCommand|DeclareRobustCommand|[gex]?def|let)\s*\*?\s*\{?\s*\\(?:${names})(?![A-Za-z@])`, "u");
const OWN_WAY: [Counter, RegExp][] = [["sub", redone("thesub(?:figure|table)|p@sub(?:figure|table)")], ["listing", redone("thelstlisting")], ["listing", /\bnumberbychapter\b/u], ["equation", /\bshowonlyrefs\b|\{[^{}]*\bautonum\b[^{}]*\}/u]];
/** Reads the definitions of the paper: its main file and the files it reads, without comments. */
export function ownCommands(texts: readonly string[]): Own {
  const own: Own = { risky: new Map(), forgets: new Set(), opens: new Map(), closes: new Map(), names: new Map(), theorems: new Map(), always: [], tabularxBreaks: false, caption: false, nocite: [], named: true }, biblatex = texts.some(s => loads(s, "biblatex")), bodies: [string, string][] = [], hooks: string[] = [];
  for (const s of texts) {
    if (loads(s, "ltablex")) own.tabularxBreaks = true;
    if (loads(s, "caption|subcaption|subfig|bicaption")) own.caption = true;
    // The files read before the text are known by what may stand only there.
    const begin = /\\begin\s*\{document\}/u.exec(s), setup = begin ? s.slice(0, begin.index) : /\\(?:usepackage|RequirePackage|addbibresource|ProvidesPackage)(?![A-Za-z])/u.test(s) ? s : "";
    if (biblatex) for (const m of setup.matchAll(/\\nocite\s*\{([^{}]*)\}/gu)) if (depthAt(setup, m.index) === 0) own.nocite.push(...m[1].split(",").map(k => k.trim()).filter(Boolean));
    DEFINES.lastIndex = 0;
    for (const m of s.matchAll(DEFINES)) {
      const what = m[1], start = m.index + m[0].length;
      if (/^(?:At|Before|After|AddTo|x?pretocmd|x?apptocmd|x?patchcmd)/u.test(what)) { let at = start; for (let i = 0; i < 4 && s[at] === "{"; i++) { const to = groupEnd(s, at); if (to < 0) break; hooks.push(s.slice(at, to)); at = space(s, to); } continue; }
      const name = /^\{?\s*(\\[A-Za-z@]+|[A-Za-z@*]+)\s*\}?/u.exec(s.slice(start, start + 80));
      if (!name || TEMPLATE.test(name[1])) continue;
      let at = space(s, start + name[0].length);
      if (/theorem/u.test(what)) {
        const rest = /^(?:\[([^\]]*)\]\s*)?\{(?:[^{}]|\{[^{}]*\})*\}\s*(?:\[([^\]]*)\])?/u.exec(s.slice(at, at + 400));
        if (what === "newtheorem" && rest) { if (!/^\\newtheorem\s*\*/u.test(m[0])) own.theorems.set(name[1], { counter: rest[1]?.trim() || name[1], within: rest[2]?.trim() || null }); }
        else { own.forgets.add(name[1]); own.named = false; }
        continue;
      }
      if (what === "let") { const as = /^=?\s*(\\[A-Za-z@]+)/u.exec(s.slice(at, at + 80)); if (as) bodies.push([name[1], as[1] + " "]); continue; }
      // The arguments before the body say nothing about numbers, so the rest of the definition is one text.
      let to = at;
      for (let i = 0; i < 4; i++) {
        if (/def$/u.test(what)) { to = s.indexOf("{", at); to = to < 0 ? -1 : groupEnd(s, to); break; }
        if (s[to] === "[") { to = space(s, s.indexOf("]", to) + 1 || s.length); i--; continue; }
        if (s[to] !== "{") break;
        const next = groupEnd(s, to);
        if (next < 0) { to = -1; break; }
        to = /nvironment|TColorBox|tcolorbox|DocumentCommand/u.test(what) ? space(s, next) : next;
        if (!/nvironment|TColorBox|tcolorbox|DocumentCommand/u.test(what)) break;
      }
      const body = s.slice(at, to < 0 ? s.length : to);
      // Of an environment only its beginning, the first group behind the arguments.
      let from = 0;
      while (body[from] === "[") from = space(body, body.indexOf("]", from) + 1 || body.length);
      if (/Document/u.test(what)) from = space(body, Math.max(0, groupEnd(body, from)));
      const opening = /nvironment/u.test(what) ? body.slice(from, Math.max(from, groupEnd(body, from))) : body, times = (re: RegExp) => opening.match(re)?.length ?? 0;
      const id = /\\label\s*\{\s*#(\d)\s*\}/u.exec(body)?.[1], optional = /^(?:\s*\[\d\])\s*\[/u.test(body);
      if (id && !/Document|def$/u.test(what)) own.names.set(name[1], optional && id === "1" ? "[" : String(Number(id) - (optional ? 1 : 0)));
      const more = times(/\\begin\s*\{/gu) - times(/\\end\s*\{/gu);
      if (more > 0 && !/\\refstepcounter|\\@currentlabel/u.test(opening)) own.opens.set(name[1], more); else if (more < 0) own.closes.set(name[1], -more);
      bodies.push([name[1], (what === "DeclareFixedFootnote" ? "\\footnote" : "") + body]);
    }
  }
  // A command may use another one that counts.
  for (let round = 0, more = true; more && round < 5; round++) {
    more = false;
    for (const [name, body] of bodies) { const now = moves(body, own.risky), all = [...new Set([...own.risky.get(name) ?? [], ...now])]; if (all.length > (own.risky.get(name)?.length ?? 0)) { own.risky.set(name, all); more = true; } }
  }
  if ([...hooks, ...bodies.map(b => b[1])].some(b => /\\label\s*(?!\s*\{\s*#\d\s*\})(?![A-Za-z@])/u.test(b) || /TColorBox|tcolorbox/u.test(b))) own.named = false;
  for (const [name, body] of bodies) if (/\\refstepcounter|\\label(?![A-Za-z@])|\\@currentlabel/u.test(body) || own.risky.has(name)) own.forgets.add(name);
  own.always = [...new Set([...hooks.flatMap(h => moves(h, own.risky)), ...OWN_WAY.filter(([, how]) => texts.some(t => how.test(t))).map(([c]) => c)])];
  return own;
}

// ------------------------------------------------------------------------------------------------ one piece of the text
/** Environments that number nothing: a \label in them belongs to what stands before them. */
const PLAIN = /^(?:document|center|flushleft|flushright|quote|quotation|verse|abstract|titlepage|figure\*?|table\*?|(?:wrap|sideways|floating|SC)(?:figure|table)\*?|sub(?:figure|table)|threeparttable|tablenotes|tabular[*xy]?|array|tabbing|small|footnotesize|adjustbox|landscape|multicols\*?|spacing|singlespace|onehalfspace|tikzpicture|circuitikz|axis|scope|picture|abstract(?:CZ|EN)|keywords(?:CZ|EN)|acknowledgement|abbrList|thebibliography|verbatim\*?|Verbatim|alltt|comment|displaymath|math|filecontents\*?|sloppypar|raggedright|CJK\*?|otherlanguage\*?|csquotes|displayquote)$/u;
const FLOAT = /^(?:wrap|sideways|floating|SC|)(figure|table)\*?$/u;
const raw = (s: string, m: string, at: number) => { const to = m[at] === "{" ? groupEnd(m, at) : -1; return to < 0 ? null : { text: s.slice(at + 1, to - 1), to }; };
/** Behind the ] of the [ at this place, 0 when it has none; a ] in braces is not the end. */
const optionEnd = (m: string, at: number): number => { for (let depth = 0; at < m.length; at++) { if (m[at] === "\\") at++; else if (m[at] === "{") depth++; else if (m[at] === "}") { if (--depth < 0) return 0; } else if (m[at] === "]" && !depth) return at + 1; } return 0; };
/** Behind \caption, \section…: its [short text] and its argument. */
function argument(s: string, m: string, at: number): { text: string; to: number; short?: string } | null {
  at = space(m, at);
  let short: string | undefined;
  if (m[at] === "[") { const to = optionEnd(m, at); if (!to) return null; short = s.slice(at + 1, to - 1); at = space(m, to); }
  const found = raw(s, m, at);
  return found && short !== undefined ? { ...found, short } : found;
}
const option = (options: string, name: string) => new RegExp(String.raw`(?:^|,)\s*${name}\s*=\s*(\{(?:[^{}]|\{[^{}]*\})*\}|[^,{}]*)`, "u").exec(options)?.[1].replace(/^\{([\s\S]*)\}$/u, "$1").trim();
/** `m`: the same text with comments and code blanked out (mask of word-paper.ts). `amsmath`: \nonumber and \tag work in equation. */
export function marksOf(s: string, m: string, own: Own, amsmath = true): Mark[] {
  const out: Mark[] = [];
  if (!m.includes("\\")) return out;
  // `begun`: how much a command of the author has begun that is still open here.
  let begun = 0;
  const ended = (by: number) => { if (begun) out.push({ t: "close" }); if (begun !== by) out.push({ t: "forget", past: true }); begun = 0; };
  const envs: string[] = [], groups: { at: number; ends?: boolean }[] = [];
  const re = /\\(?:(begin|end)\s*\{([^{}]*)\}|([A-Za-z@]+)(\*?)|[^A-Za-z@])|[{}]/gu;
  // Nothing before \begin{document} numbers anything, and the files read there are the setup.
  const begins = /\\begin\s*\{document\}/u.exec(m);
  if (begins) re.lastIndex = begins.index;
  const float = () => { for (let i = envs.length - 1; i >= 0; i--) { const f = FLOAT.exec(envs[i]); if (f || /^sub(?:figure|table)$|^longtable$|^(?:algorithm|listing)\*?$/u.test(envs[i])) return envs[i]; } return null; };
  const step = (c: "figure" | "table", what: ReturnType<typeof argument>) => out.push({ t: "step", c, key: c + "|" + captionKey(what?.text ?? ""), ...what?.short !== undefined ? { listed: c + "|" + captionKey(what.short) } : {} });
  /** One formula, or one row of more: its \tag or its number, and its \label. */
  const row = (tex: string, labels: string, counted: boolean, starred: boolean) => {
    const tag = /\\tag(\*?)\s*(\{(?:[^{}]|\{[^{}]*\})*\})/u.exec(tex);
    if (!amsmath && (tag || !counted && !starred)) out.push({ t: "unsure", c: ["equation"] });
    if (tag) out.push({ t: "tag", number: /^\{[\p{L}\p{N}.*+]{1,20}\}$/u.test(tag[2]) ? tag[2].slice(1, -1) : null });
    else if (counted && !starred) out.push({ t: "step", c: "equation", key: "equation|" + tex.replace(/\s+/gu, "") });
    else out.push({ t: "forget" });
    for (const l of labels.matchAll(/\\label\s*\{([^{}]*)\}/gu)) out.push({ t: "label", id: l[1] });
  };
  for (let f = re.exec(m); f; f = re.exec(m)) {
    const after = f.index + f[0].length;
    if (f[1] === "end" && f[2] === "document") { out.push({ t: "end" }); break; }
    if (f[0] === "{") { groups.push({ at: out.length }); continue; }
    if (f[0] === "}") {
      const g = groups.pop();
      if (g?.ends) out.push({ t: "close" });
      // Whatever got a number in braces keeps it there; what a \label behind them says then, is hard to tell.
      else if (g) { let depth = 0; for (let i = g.at; i < out.length; i++) { const x = out[i]; if (x.t === "open") depth++; else if (x.t === "close") depth--; else if (!depth && (x.t === "head" || x.t === "step" && !x.quiet)) { out.push({ t: "forget" }); break; } } }
      continue;
    }
    if (f[0] === "\\[") {
      // The label of a formula without a number is of its \tag, never of the heading above it.
      const close = m.indexOf("\\]", after), inner = close < 0 ? "" : m.slice(after, close);
      if (/\\tag(?![A-Za-z])/u.test(inner) || amsmath && /\\label(?![A-Za-z])/u.test(inner)) { out.push({ t: "open" }); row(inner, inner, false, true); out.push({ t: "close" }); re.lastIndex = close + 2; }
      continue;
    }
    if (f[1] === "begin") {
      const env = f[2], numbered = EQUATIONS.exec(env) ?? (env === "displaymath" && amsmath ? [env, "*"] : null);
      envs.push(env);
      if (numbered) {
        const close = m.indexOf(`\\end{${env}}`, after);
        envs.pop();
        if (close < 0) { out.push({ t: "unsure", c: ["equation"] }); continue; }
        const at = /alignat/u.test(env) ? argument(s, m, after)?.to ?? after : after, inner = m.slice(at, close), rows = mathRows(inner), one = /^(?:equation|multline|displaymath)/u.test(env), starred = !!numbered[1];
        out.push({ t: "open" });
        if (one) row(inner.replace(/\\label\s*\{[^{}]*\}/gu, "").trim(), inner, rows.every(r => r.numbered), starred);
        else {
          for (const r of rows) row(r.tex, r.label === null ? "" : `\\label{${r.label}}`, r.numbered, starred);
          // \\ behind the last row makes an empty one, with a number of its own.
          if (/\\\\\*?(?:\[[^\]]*\])?\s*$/u.test(inner)) row("", "", true, starred);
        }
        out.push({ t: "close" });
        re.lastIndex = close + `\\end{${env}}`.length;
        continue;
      }
      const theorem = own.theorems.get(env), risky = own.risky.get(env);
      if (risky) { const open = own.opens.has(env); out.push(open ? { t: "open" } : { t: "open", as: "strange" }, { t: "unsure", c: risky, by: env }); hidden(after, risky, open, env); continue; }
      if (env === "subequations") out.push({ t: "open" }, { t: "parent" });
      else if (theorem) out.push({ t: "open" }, { t: "theorem", name: env });
      else if (env === "longtable") {
        out.push({ t: "open" });
        const close = m.indexOf("\\end{longtable}", after), cap = /\\caption(?![A-Za-z@*])/u.exec(m.slice(after, close < 0 ? undefined : close));
        step("table", cap ? argument(s, m, after + cap.index + cap[0].length) : null);
      } else if (/^(?:enumerate|itemize|description|list|trivlist|compactenum|compactitem|inparaenum|enumerate\*|itemize\*|tasks)$/u.test(env))
        out.push({ t: "open", as: /enum/u.test(env) ? "enum" : "list", sure: env === "enumerate" && !/^\s*\[/u.test(m.slice(after, after + 20)) });
      else if (/^sub(?:figure|table)$/u.test(env)) out.push({ t: "open", as: "sub" });
      else if (env === "minipage") out.push({ t: "open", as: "mini" });
      else if (env === "appendices") out.push({ t: "open", as: "appendices" }, { t: "appendix" });
      else if (env === "lstlisting") {
        const options = /^\s*\[([\s\S]*?)\]\s*\n/u.exec(s.slice(after, after + 1200))?.[1] ?? "", caption = option(options, "caption"), label = option(options, "label");
        out.push({ t: "open" });
        listing(caption, label);
      } else {
        // These have the counter of tables, but how often they move it, depends on the package.
        if (/^long(?:tblr|table\*|tabu)$|^(?:tall|x)tblr$|^(?:mp|)supertabular|^xltabular$|^(?:long|)tabu$/u.test(env) || env === "tabularx" && own.tabularxBreaks) { out.push({ t: "unsure", c: ["table", "footnote"] }, { t: "forget", made: ["table"] }); const id = /^\s*\[[^\]]*?\blabel\s*=\s*\{?\s*([\w:.-]+)/u.exec(m.slice(after, after + 900)); if (id) out.push({ t: "label", id: id[1] }); }
        if (/^(?:IEEEeqnarray|empheq|dmath|dgroup|equationarray|subnumcases|numcases|spreadlines)$/u.test(env)) out.push({ t: "unsure", c: ["equation"] });
        const float = FLOAT.exec(env)?.[1] as "figure" | "table" | undefined;
        out.push(own.forgets.has(env) || !PLAIN.test(env) ? { t: "open", as: "strange" } : float ? { t: "open", as: float } : { t: "open" });
      }
      continue;
    }
    if (f[1] === "end") { const at = envs.lastIndexOf(f[2]); if (at < 0 && begun) { ended(1); continue; } if (at >= 0) envs.length = at; out.push({ t: "close" }); continue; }
    const name = f[3];
    if (!name) continue;
    // What a command will do, is not done here.
    if (/^(?:(?:re|provide)?newcommand|DeclareRobustCommand|(?:re)?newenvironment|[gex]?def|(?:New|Renew|Provide|Declare)Document(?:Command|Environment))$/u.test(name)) { re.lastIndex = defined(name, after); continue; }
    const risky = own.risky.get("\\" + name);
    if (risky) { ended(0); begun = own.opens.get("\\" + name) ?? 0; if (begun) out.push({ t: "open" }); out.push({ t: "unsure", c: risky, by: name }); hidden(after, risky, !!begun, name); continue; }
    if (own.closes.has("\\" + name)) { ended(own.closes.get("\\" + name)!); continue; }
    if (own.forgets.has("\\" + name)) { hidden(after, [], false, name); continue; }
    const level = HEADINGS.indexOf(name), star = !!f[4];
    if ((level >= 0 || name === "caption") && CITE.test(argument(s, m, after)?.text ?? "")) out.push({ t: "cite", keys: [], moving: true });
    if (level >= 0) { const title = argument(s, m, after); out.push({ t: "head", level, starred: star, key: name + "|" + captionKey(title?.text ?? ""), ...title?.short !== undefined ? { listed: name + "|" + captionKey(title.short) } : {} }); continue; }
    switch (name) {
      case "label": { const id = raw(s, m, space(m, after)); if (id) { out.push({ t: "label", id: id.text }); re.lastIndex = id.to; } break; }
      case "part": if (!star) out.push({ t: "part" }); break;
      case "appendix": out.push({ t: "appendix" }); break;
      case "caption": case "captionbox": {
        if (star) break;
        const env = float(), kind = FLOAT.exec(env ?? "")?.[1] as "figure" | "table" | undefined;
        if (kind) step(kind, argument(s, m, after));
        else if (env && /^sub/u.test(env)) out.push({ t: "step", c: "item", key: "sub" });
        else if (env === "longtable") break;
        else if (env) out.push({ t: "forget" });
        else out.push({ t: "unsure", c: ["figure", "table"], by: "caption" }, { t: "forget", made: ["figure", "table"] });
        break;
      }
      case "subcaption": out.push({ t: "step", c: "item", key: "sub" }); break;
      case "subcaptionbox": case "subfloat": if (!star) partBox(after, name === "subfloat"); break;
      case "captionof": {
        const what = raw(s, m, space(m, after));
        if (star || !what) break;
        if (what.text === "figure" || what.text === "table") step(what.text, argument(s, m, what.to));
        else if (!/^\w+$/u.test(what.text)) out.push({ t: "unsure", c: ["figure", "table"] });
        else out.push({ t: "forget" });
        break;
      }
      case "ContinuedFloat": out.push({ t: "unsure", c: ["figure", "table"] }); break;
      case "footnote": case "footnotemark": case "tablefootnote": {
        const at = space(m, after);
        if (m[at] === "[") { if (name === "footnote") noteGroup(m.indexOf("]", at) + 1, { t: "forget" }); break; }
        if (name === "footnote") noteGroup(at, { t: "step", c: "footnote" }); else out.push({ t: "step", c: "footnote", quiet: true });
        break;
      }
      case "footnotetext": { const at = space(m, after); if (m[at] === "[") noteGroup(m.indexOf("]", at) + 1, { t: "forget" }); else noteGroup(at, { t: "note" }); break; }
      case "item": out.push({ t: "step", c: "item", key: /^\s*\[/u.test(m.slice(after, after + 20)) ? "named" : "item" }); break;
      case "lstinputlisting": { const options = /^\s*\[((?:[^\]{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\]/u.exec(s.slice(after, after + 1200))?.[1] ?? ""; out.push({ t: "open" }); listing(option(options, "caption"), option(options, "label")); out.push({ t: "close" }); break; }
      case "setcounter": case "addtocounter": {
        const what = raw(s, m, space(m, after)), by = what && raw(s, m, space(m, what.to)), c = what?.text.trim() ?? "", n = by && /^\s*-?\d+\s*$/u.test(by.text) ? Number(by.text) : null;
        if (HEADINGS.includes(c)) out.push({ t: "unsure", c: headingLevel(c) < 0 ? [] : [c as Heading] });
        else if (c === "footnote" || c === "enumi") out.push({ t: "set", c: c === "footnote" ? c : "item", to: name === "setcounter" ? n : null });
        else if (/^(?:figure|table|equation)$/u.test(c)) out.push({ t: "unsure", c: [c as Counter] });
        else if (c === "lstlisting") out.push({ t: "unsure", c: ["listing"] });
        break;
      }
      case "refstepcounter": case "stepcounter": { const c = raw(s, m, space(m, after))?.text.trim() ?? ""; out.push({ t: "unsure", c: headingLevel(c) >= 0 ? [c as Heading] : /^(?:figure|table|equation|footnote)$/u.test(c) ? [c as Counter] : c === "lstlisting" ? ["listing"] : [] }, { t: "forget" }); break; }
      // A file that stands on the page has its own parts; whoever meets the command here, could not read it.
      case "input": case "include": case "subfile": case "import": case "subimport": case "includestandalone": out.push({ t: "unsure", c: ["all", "figure", "table", "equation", "footnote", "listing", "item", "cite"], by: name + (argument(s, m, after)?.text ?? "") }, { t: "forget" }); break;
      case "bibentry": case "fullcite": case "footfullcite": case "nocite": cite(after, false); break;
      case "fi": out.push({ t: "if", by: -1 }); break;
      default:
        if (/^(?:(?:no|paren|auto|text|foot|footnote|super|smart|full|short|long|al|no)?cites?|Cites?|(?:Paren|Auto|Text|Foot|Smart)cites?|cite(?:t|p|alt|alp|num|text|author|year|yearpar|title|url|date)|supercite|notecite|pnotecite|footcitetext)$/u.test(name)) cite(after, /cites$/u.test(name));
        else if (/^if(?!f$|thenelse$|toggle$|bool|blank$|notblank$|def|csdef|undef|csundef|csmacro|numequal|numcomp|strequal|empty$|stre|x?fo?)[a-zA-Z@]*$/u.test(name) || /^if(?:x|num|dim|odd|case|cat|true|false|vmode|hmode|mmode|inner|defined|csname|fontchar|void|hbox|vbox|eof)?$/u.test(name) && name !== "iff") out.push({ t: "if", by: 1, name });
    }
  }
  ended(0);
  return out;

  /** Behind a definition. */
  function defined(name: string, at: number): number {
    if (/def$/u.test(name)) { const from = m.indexOf("{", at), to = from < 0 ? -1 : groupEnd(m, from); return to < 0 ? at : to; }
    const first = /^\s*(?:\{[^{}]*\}|\\[A-Za-z@]+)/u.exec(m.slice(at, at + 90));
    if (!first) return at;
    at = space(m, at + first[0].length);
    for (let left = (/Document/u.test(name) ? 2 : 1) + (/nvironment/u.test(name) ? 1 : 0); left > 0;) {
      const to = m[at] === "[" ? optionEnd(m, at) : m[at] === "{" ? groupEnd(m, at) : 0;
      if (to <= at) break;
      if (m[at] === "{") left--;
      at = left ? space(m, to) : to;
    }
    return at;
  }
  /** The sources of \cite[…][…]{a,b} and of \cites[…]{a}[…]{b}. */
  function cite(at: number, more: boolean) {
    const keys: string[] = [];
    for (let i = 0; i < 40; i++) {
      at = space(m, at);
      const to = m[at] === "[" ? m.indexOf("]", at) + 1 : m[at] === "(" && !keys.length ? m.indexOf(")", at) + 1 : m[at] === "{" ? groupEnd(m, at) : 0;
      if (to <= at) break;
      if (m[at] === "{") keys.push(...m.slice(at + 1, to - 1).split(",").map(k => k.trim()).filter(Boolean));
      at = to;
      if (keys.length && !more) break;
    }
    if (keys.length) out.push({ t: "cite", keys });
  }
  /** What a command of the author gets may be the name of its \label: that one exists, only its number nobody knows. */
  function hidden(at: number, made: Counter[], open: boolean, by: string) {
    out.push({ t: "forget", made });
    const which = own.names.get("\\" + by) ?? own.names.get(by);
    for (let i = 0, braces = 0; i < 9; i++) {
      at = space(m, at);
      const to = m[at] === "[" ? m.indexOf("]", at) + 1 : m[at] === "{" ? groupEnd(m, at) : 0;
      if (to <= at) break;
      if (to - at < 82 && !/[\\{}]/u.test(m.slice(at + 1, to - 1))) out.push({ t: "label", id: m.slice(at + 1, to - 1), arg: by + i, ...which === (m[at] === "[" ? "[" : String(braces + 1)) ? { sure: true } : {} });
      if (m[at] === "{") braces++;
      at = to;
    }
    // A \label behind it may belong to it or to what stands before it.
    if (!open) out.push({ t: "forget", past: true });
  }
  /** \footnote{…}: a \label in it is of the note. */
  function noteGroup(at: number, how: Mark) {
    at = space(m, at);
    if (m[at] !== "{") return;
    out.push({ t: "open" }, how);
    inside(at);
  }
  /** What stands in the braces at this place, is read on; behind them the opened thing ends. */
  function inside(at: number) { groups.push({ at: out.length, ends: true }); re.lastIndex = at + 1; }
  /** A part of a figure: \subfloat[…][…]{…} with the \label in the caption or beside the picture, or \subcaptionbox[…]{…}[…][…]{…}
   *  with the \label in the caption; what a \label beside its picture means, depends on the versions of the packages. */
  function partBox(at: number, float: boolean) {
    const labels = (to: number) => { for (const l of m.slice(at, to).matchAll(/\\label\s*\{([^{}]*)\}/gu)) out.push({ t: "label", id: l[1] }); at = space(m, to); };
    const options = () => { for (let i = 0; i < 2 && m[at] === "["; i++) { const to = optionEnd(m, at); if (!to) break; labels(to); } };
    out.push({ t: "open", as: "sub" }, { t: "step", c: "item", key: "sub" });
    at = space(m, at); options();
    if (!float) { const to = m[at] === "{" ? groupEnd(m, at) : -1; if (to > at) { labels(to); options(); out.push({ t: "forget" }); } }
    if (m[at] === "{") inside(at); else { out.push({ t: "close" }); re.lastIndex = Math.max(re.lastIndex, at); }
  }
  function listing(caption: string | undefined, label: string | undefined) {
    if (caption) out.push({ t: "step", c: "listing", key: "listing|" + captionKey(caption) });
    else out.push({ t: "forget" });
    if (label) out.push({ t: "label", id: label });
  }
}

// ------------------------------------------------------------------------------------------------ the whole paper
/** `partial`: a heading only some levels of which are known, "?.1", as it stands above its text. */
export type Place = { number: string | null; name: string | null; kind: Kind | null; partial?: string; raw: string | null; thing?: Numbered; maybe?: boolean; own?: OwnPlace };
/** Made by a command of the author: the counters it moves, which argument of which command is the name, and whether that surely is one. */
type OwnPlace = { made: Counter[]; arg?: string; sure?: boolean };
/** The numbers of one part of the page, in the order of its text. */
export type PartNumbers = { floats: Numbered[]; equations: Numbered[]; notes: number };
/** `raw`: its place in the counter: what is seen before it, and which things nobody can count. The compile gives the same place the same number.
 *  `open`: something unseen may have made others of its kind before it. `maybe`: whether it is printed at all, depends on an \if…. */
export type Numbered = { number: string | null; key: string; listed: string; id: string | null; kind: Kind; partial?: string; raw: string; open?: boolean; maybe?: boolean };
export type Count = { labels: Map<string, Place>; things: Numbered[]; parts: PartNumbers[];
  /** The keys the text cites, in its order; null when somebody else may cite too. `moving`: some of them in a caption or a title. */
  cites: string[] | null; moving: boolean;
  /** Everything in the paper that moves a number, and the kinds of which something unseen may have made more behind the last one. */
  trace: string; open: Set<Kind>;
  /** All labels of the paper are in "labels". */
  named: boolean };
const roman = (n: number) => { let out = ""; for (const [v, r] of [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]] as const) while (n >= v) { out += r; n -= v; } return out; };
const letter = (n: number, first = 97) => n > 0 && n <= 26 ? String.fromCharCode(first - 1 + n) : null;
/**
 * Goes through the paper once. `thesis`: figures, tables, formulas, notes and listings are counted in every chapter anew and
 * three levels of headings have a number (chapter, section, subsection); otherwise all through, and sections are the first level.
 */
export function countPaper(parts: readonly (readonly Mark[])[], own: Own, thesis: boolean): Count {
  const count: Count = { labels: new Map(), things: [], parts: [], cites: own.always.includes("cite") ? null : [...own.nocite], moving: false, trace: "", open: new Set(), named: own.named }, first = thesis ? 0 : 1, last = thesis ? 2 : 3;
  const n: Record<"figure" | "table" | "equation" | "footnote" | "listing", number> = { figure: 0, table: 0, equation: 0, footnote: 0, listing: 0 }, lost = new Set<Counter>(own.always), heads = [0, 0, 0, 0];
  // Levels nobody knows any more; `never`: what the paper itself moves all the time.
  const levelOf = (c: Counter) => c === "all" ? first : headingLevel(c) < 0 ? 9 : Math.max(first, headingLevel(c)), always = Math.min(9, ...own.always.map(levelOf)), never = heads.map((_, i) => i >= always), unsure = [...never];
  const theorems = new Map<string, number>();
  let ended = false, appendix = false, appended = 0, ifs = 0, condition = "if", bigPart = 0, subs = 0, calls = 0;
  // `at`: how deep in the environments it was numbered.
  type Current = { number: string | null; thing: Numbered | null; kind: Kind | null; at: number; raw: string | null; own?: OwnPlace };
  const NOTHING: Current = { number: null, thing: null, kind: null, at: 99, raw: null };
  let current: Current = { ...NOTHING, at: 0, raw: "" }, anchor: string | null = null;
  type Level = { current: Current; as?: string; sure?: boolean; items: number; captioned?: boolean; parent?: string | null; letters?: number; raw?: string };
  const stack: Level[] = [], set = (number: string | null, raw: string, kind: Kind | null = null, thing: Numbered | null = null) => { current = { number, thing, kind, at: stack.length, raw }; };
  // What moved each counter unseen, and each level of the headings.
  const COUNTERS = ["figure", "table", "equation", "footnote", "listing"] as const, hid: Record<string, string> = {}, over = ["", "", "", ""];
  const headAt = (level: number) => (appendix ? "A" : "") + heads.slice(first, level + 1).map((v, i) => v + over[first + i]).join(".");
  const placeAt = (c: keyof typeof n, by = 0) => (thesis ? headAt(0) + "|" : "") + (n[c] + by) + (hid[c] ?? "");
  const placesAt = (all: readonly Counter[]) => all.map(c => levelOf(c) < 9 ? headAt(last) : c in n ? c + placeAt(c as keyof typeof n) : hid[c] ?? "").join(";");
  const prefix = (): string | null => {
    if (!thesis || !heads[0] && !appendix) return "";
    if (unsure[0]) return null;
    if (!heads[0]) return "";
    return appendix ? letter(heads[0], 65) === null ? null : letter(heads[0], 65) + "." : heads[0] + ".";
  };
  const headNumber = (level: number): string | null => {
    if (unsure.slice(first, level + 1).includes(true)) return null;
    const list = heads.slice(first, level + 1).map((v, i) => appendix && !i ? v ? letter(v, 65) : "" : String(v));
    return list.some(v => v === null) ? null : list.join(".");
  };
  /** The same with "?" for what nobody knows. */
  const partial = (level: number) => heads.slice(first, level + 1).map((v, i) => unsure[first + i] ? "?" : appendix && !i ? v ? letter(v, 65) ?? "" : "" : String(v)).join(".");
  const lose = (c: Counter, by = c as string): void => {
    const level = levelOf(c);
    if (c === "figure" || c === "table" || c === "equation") count.open.add(c); else if (level < 9) KINDS.forEach(k => { if (thesis && !level || k === "heading") count.open.add(k); });
    if (level > 3) { lost.add(c); hid[c] = (hid[c] ?? "") + "," + by; return; }
    unsure.fill(true, level); over[level] += "," + by;
    // In another chapter everything counts from the beginning, so nobody knows where these are now.
    if (thesis && !level) for (const c of ["figure", "table", "equation", "footnote", "listing"] as const) lost.add(c);
  };
  /** From this level down the headings are counted anew. */
  const clear = (level: number) => { for (let i = level; i < 4; i++) unsure[i] = never[i], over[i] = ""; };
  const chapter = () => { for (const c in hid) hid[c] = ""; n.figure = n.table = n.equation = n.footnote = n.listing = 0; subs = 0; for (const c of [...lost]) if (!own.always.includes(c)) lost.delete(c); };
  for (const marks of parts) {
    const part: PartNumbers = { floats: [], equations: [], notes: 0 };
    count.parts.push(part);
    const put = (kind: Kind, key: string, number: string | null, raw: string, listed = key, half = "") => {
      const thing: Numbered = { number, key, listed, id: null, kind, ...half ? { partial: half } : {}, raw, ...count.open.has(kind) || own.always.includes(kind as Counter) ? { open: true } : {}, ...ifs ? { maybe: true } : {} };
      count.things.push(thing); count.open.delete(kind);
      if (kind === "equation") part.equations.push(thing); else if (kind !== "heading") part.floats.push(thing);
      set(number, raw, kind, thing);
    };
    for (const x of ended ? [] : marks) switch (x.t) {
      case "end": ended = true; break;
      case "if": ifs = Math.max(0, ifs + x.by); if (x.name) condition = x.name; break;
      case "unsure": if (x.c.includes("cite")) { count.cites = null; if (x.c.includes("all")) count.named = false; } x.c.forEach(c => lose(c, x.by)); break;
      case "cite": if (ifs) count.cites = null; count.cites?.push(...x.keys); count.moving ||= !!x.moving; break;
      case "appendix": appendix = true; appended = 1; heads[first] = heads[first + 1] = 0; clear(first); if (ifs) lose("all", condition); break;
      case "part": bigPart++; set(ifs ? null : roman(bigPart), "part" + bigPart); anchor = "part"; break;
      case "head": {
        // A heading without a number leaves the \label behind it to what stands before.
        if (ifs) { if (!x.starred && x.level <= last) lose(x.level < first ? "all" : HEADINGS[x.level] as Heading, condition); current = NOTHING; break; }
        if (x.starred || x.level > last) { anchor = null; break; }
        if (x.level < first) { lose("all"); break; }
        if (thesis && !x.level) { count.trace += placesAt(COUNTERS) + "\n"; chapter(); }
        heads[x.level]++; heads.fill(0, x.level + 1); clear(x.level + 1);
        for (const [env, t] of own.theorems) if (t.within && HEADINGS.indexOf(t.within) >= x.level) theorems.set(t.counter, 0), theorems.set(env, 0);
        const number = headNumber(x.level);
        put("heading", x.key, number, headAt(x.level), x.listed, number === null ? partial(x.level) : "");
        anchor = x.level === 0 && appended ? "appendix" : HEADINGS[x.level];
        break;
      }
      case "step": {
        if (x.c === "item") {
          if (x.key === "sub") {
            // The caption of a part stands before or behind the caption of the whole figure.
            const box = [...stack].reverse().find(l => l.captioned !== undefined), at = box?.captioned ? 0 : 1, pre = prefix();
            subs++;
            const kind = box?.as === "table" ? "table" : "figure";
            set(ifs || lost.has(kind) || lost.has("sub") || pre === null || !box ? null : pre + (n[kind] + at) + letter(subs), "sub" + kind + placeAt(kind, at) + "." + subs);
            anchor = null;
            break;
          }
          const list = [...stack].reverse().find(l => l.as === "enum" || l.as === "list");
          if (!list || list.as === "list") break;
          if (x.key === "named") { current = NOTHING; break; }
          list.items++;
          const up = stack.filter(l => l.as === "enum"), sure = up.every(l => l.sure) && !lost.has("item") && !ifs, v = up.map(l => l.items);
          set(!sure || v.length > 3 ? null : v.length === 1 ? String(v[0]) : v.length === 2 ? v[0] + (letter(v[1]) ?? "?") : `${v[0]}(${letter(v[1])})${roman(v[2]).toLowerCase()}`, "item" + v.join("."));
          anchor = "Item";
          break;
        }
        if (x.c === "footnote") {
          part.notes++;
          if (stack.some(l => l.as === "mini")) { if (!x.quiet) current = NOTHING; break; }
          n.footnote++;
          if (ifs) lose("footnote", condition);
          if (!x.quiet) { set(lost.has("footnote") ? null : String(n.footnote), "note" + placeAt("footnote")); anchor = "Hfootnote"; }
          break;
        }
        if (ifs) lose(x.c, condition);
        const pre = prefix(), sub = x.c === "equation" ? [...stack].reverse().find(l => l.parent !== undefined) : undefined;
        if (sub) { sub.letters!++; put("equation", x.key ?? "", sub.parent && letter(sub.letters!) ? sub.parent + letter(sub.letters!) : null, sub.raw + "." + sub.letters); anchor = "equation"; break; }
        n[x.c]++;
        const number = lost.has(x.c) || pre === null ? null : pre + n[x.c];
        if (x.c === "listing") { set(number, "listing" + placeAt("listing")); anchor = "lstlisting"; break; }
        put(x.c, x.key ?? "", number, placeAt(x.c), x.listed);
        anchor = x.c;
        if (x.c !== "equation") { subs = 0; const box = [...stack].reverse().find(l => l.captioned !== undefined); if (box) box.captioned = true; }
        break;
      }
      case "parent": {
        n.equation++;
        if (ifs) lose("equation", condition);
        const pre = prefix(), number = lost.has("equation") || pre === null ? null : pre + n.equation, level = stack[stack.length - 1], raw = placeAt("equation") + "/";
        if (level) { level.parent = number; level.letters = 0; level.raw = raw; }
        set(number, raw, "equation"); anchor = "equation";
        break;
      }
      case "theorem": {
        const t = own.theorems.get(x.name)!, shared = own.theorems.get(t.counter) ?? t;
        const v = (theorems.get(t.counter) ?? 0) + 1, level = shared.within ? HEADINGS.indexOf(shared.within) : -1;
        theorems.set(t.counter, v);
        if (!own.theorems.has(t.counter)) { if (/^(?:figure|table|equation)$/u.test(t.counter)) lose(t.counter as Counter); current = NOTHING; }
        else {
          const pre = !shared.within ? "" : level < first || level > last ? null : headNumber(level);
          if (ifs) lose("item", condition);
          set(pre === null || ifs ? null : pre + (shared.within ? "." : "") + v, t.counter + v + "|" + (level < 0 ? "" : headAt(level)));
        }
        anchor = null;
        break;
      }
      case "tag": set(ifs ? null : x.number, "tag" + x.number); anchor = null; break;
      case "forget": {
        // Those that move no counter that is known, may have one of their own.
        if (x.made && !x.made.length) calls++;
        const all = () => placesAt(["all", ...COUNTERS, "item"]) + [...theorems].join() + "#" + calls;
        current = x.made || x.past ? { ...NOTHING, ...x.past ? { at: stack.length } : {}, raw: x.made?.length ? "own" + placesAt(x.made) : (x.past ? "past" : "own" + current.raw) + all(), ...x.made?.length ? { own: { made: x.made } } : {} } : NOTHING;
        anchor = null; break;
      }
      case "note": set(stack.some(l => l.as === "mini") || ifs || lost.has("footnote") ? null : String(n.footnote), "note" + placeAt("footnote")); anchor = "Hfootnote"; break;
      case "set": if (x.c === "footnote") { if (x.to === null || ifs) lose("footnote", condition); else { n.footnote = x.to; lost.delete("footnote"); hid.footnote = ""; } } else { const list = [...stack].reverse().find(l => l.as === "enum"); if (list) { if (x.to === null || ifs) list.sure = false; else list.items = x.to; } } break;
      case "open":
        stack.push({ current, as: x.as, sure: x.sure, items: 0, ...x.as === "figure" || x.as === "table" ? { captioned: false } : {} });
        if (x.as === "strange") current = NOTHING;
        break;
      case "close": {
        const level = stack.pop();
        if (!level) break;
        if (level.as === "appendices") lose("all");
        current = level.current;
        break;
      }
      case "label": {
        const old = count.labels.get(x.id), sure = !ifs;
        // Before the \caption of its float the caption package has nothing to give to it.
        const box = !own.caption ? -1 : stack.length - 1 - [...stack].reverse().findIndex(l => l.as === "figure" || l.as === "table" || l.as === "sub");
        if (box >= 0 && box < stack.length && current.at <= box) { count.labels.set(x.id, { number: null, name: null, kind: null, raw: null }); break; }
        // Written twice, the last one holds in the PDF; which of them the author means, nobody knows.
        count.labels.set(x.id, old && old.number !== current.number ? { number: null, name: null, kind: null, raw: old.raw + "&" + current.raw } : { number: sure ? current.number || null : null, name: anchor, kind: current.kind, raw: current.raw, ...current.thing ? { thing: current.thing } : {}, ...current.own ? { own: { ...current.own, arg: x.arg, sure: x.sure } } : {}, ...!sure || own.always.includes(current.kind as Counter) ? { maybe: true } : {}, ...sure && current.thing?.partial ? { partial: current.thing.partial } : {} });
        if (current.thing && !current.thing.id && current.at === stack.length) current.thing.id = x.id;
      }
    }
  }
  count.trace += placesAt(COUNTERS) + "\n" + count.things.map(t => t.kind + t.raw).join("\n");
  return count;
}

// ------------------------------------------------------------------------------------------------ which numbers are shown
/** What the page shows. `aux`: the numbers in the form of the last compile, so everything that reads them stays as it is. */
export type Shown = { aux: AuxNumbers; count: Count; things: Map<Numbered, string | null> };
const KINDS: readonly Kind[] = ["figure", "table", "equation", "heading"];
const listOf = (key: string) => key.slice(0, key.indexOf("|"));
/** Labels main.aux gives for a paper of any names, and those of the app, which it always gives (label_id_ok of hybrid_lab.rs). */
const LABEL = /^[\w:.-]{1,80}$/u, APP_LABEL = /^(?:tab|obr|rov|kap):/u;
/**
 * Can these things of the text be those one list of the last compile has? They come in the same order, and between two that are
 * surely the same stand as many others; where something unseen may have made some, there may be more in the list.
 * `open`: also behind the last one. `lists`: only these things are in it.
 */
function sameList(things: readonly Numbered[], lists: readonly string[], entries: readonly [string, string][], known: Map<string, string>, open: boolean): boolean {
  return follows(things, lists, entries, known, open) || follows(things, lists, [...entries].sort((a, b) => byNumber(a[1], b[1])), known, open);
}
/** The host reads main.aux first and the files of \include behind it, so the entries need not come in the order of the paper. */
const rank = (number: string) => number.replace(/\d+/gu, v => v.padStart(4, "0")), byNumber = (a: string, b: string) => rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0;
function follows(things: readonly Numbered[], lists: readonly string[], entries: readonly [string, string][], known: Map<string, string>, open: boolean): boolean {
  // The parts of a long table stand there with one number.
  const list: { number: string; keys: string[] }[] = [];
  for (const [key, number] of entries) if (!key.endsWith("|")) { const last = list[list.length - 1]; if (last?.number === number) last.keys.push(key); else list.push({ number, keys: [key] }); }
  // Where in the list the next one may stand: of several with one title, each of them.
  type Reach = { at: number; more: number; maybe: number; unseen: boolean };
  let reach: Reach[] = [{ at: 0, more: 0, maybe: 0, unseen: false }];
  const fits = (r: Reach, to: number) => r.more <= to - r.at && (r.unseen || to - r.at <= r.more + r.maybe);
  for (const t of things) {
    if (t.open) for (const r of reach) r.unseen = true;
    if (!lists.includes(listOf(t.key)) || t.listed.endsWith("|")) continue;
    const was = t.id ? known.get(t.id) : undefined, next = new Map<number, Reach>();
    for (const r of reach) {
      const all = list.flatMap((e, i) => i >= r.at && e.keys.includes(t.listed) ? [i] : []), sure = was === undefined ? -1 : list.findIndex((e, i) => i >= r.at && e.number === was);
      if (sure >= 0) all.splice(0, all.length, sure);
      // One without a number may stand in an \if… that is not true.
      if (!all.length) { if (t.maybe) r.maybe++; else r.more++; next.set(-1 - next.size, r); }
      for (const i of all) if (fits(r, i)) next.set(i + 1, { at: i + 1, more: 0, maybe: 0, unseen: false });
    }
    reach = [...next.values()];
  }
  return reach.some(r => fits({ ...r, unseen: r.unseen || open }, list.length));
}
const kindsOf = (made: readonly Counter[]) => made.map((c): Kind | "other" => (KINDS as readonly string[]).includes(c) ? c as Kind : c === "all" || headingLevel(c) >= 0 ? "heading" : "other");
/** What counts a label that is no thing of a kind: notes, listings, items, parts of figures, theorems. */
const sortOf = (kind: Kind | null, raw: string | null) => kind ?? "other:" + (/^(?:note|listing|item|sub|own|part)/u.exec(raw ?? "")?.[0] ?? "");
/** Does this number say that the thing was moved: further on in its counter, or to another chapter while the chapters agree (`placed`)? */
const further = (now: string, was: string, placed: boolean) => { const [a, b] = [now, was].map(n => /^(.*?)(\d+)[a-z]?$/u.exec(n)); return !!a && !!b && (a[1] === b[1] ? Number(a[2]) > Number(b[2]) : placed && !!a[1] && !!b[1] && a[1].split(".").length === b[1].split(".").length); };
/**
 * Chooses between the last compile and the counting. A compile of this very text is always right, and so it is when a compiled
 * paper is opened again and nothing says that the text changed. Once it changed, every place in a counter that is still the same
 * (Numbered.raw) keeps the number of the compile, the others take the counted one, so no number is there twice. A kind whose
 * counting did not agree with the compile (something moves the counter that cannot be seen in the text) has no number behind the change.
 */
export function chooser(): (count: Count, aux: AuxNumbers | null, state: NumberState, sources?: [string, string][] | null) => Shown {
  // `strange`: labels the compile gave another number than the counting, although the things they stand at agree. `numbers`: what the
  // compile gave each place, `placeOf` the places of its labels; `then`: the things of a kind and all of the paper as they were compiled, null when nobody knows.
  let judged = "", judgedSources = "", name = "", nameOf: unknown = null, strange = new Set<string>(), wrongSources = false, lastSources: [string, string][] | null = null, wrong = new Set<string>(), numbers = new Map<string, string>(), placeOf = new Map<string, string | null>(), then = new Map<Kind, Numbered[]>(), trace: string | null = null, seen = new Set<string>(), last: { count: Count; aux: AuxNumbers | null; state: NumberState; shown: Shown } | null = null;
  // Where the chapters begin decides about everything that is counted in them.
  const orderOf = (count: Count, kind: Kind) => count.things.filter(t => t.kind === kind || t.key.startsWith("chapter|"));
  // A new title, or a \label that was added, moves nothing.
  const same = (a: Numbered | undefined, b: Numbered) => !!a && a.raw === b.raw && (a === b || a.key === b.key || b.id !== null && a.id === b.id);
  return (count, aux, state, sources = null) => {
    if (last?.count === count && last.aux === aux && last.state === state && lastSources === sources) return last.shown;
    const known = new Map<string, string>(), lists = new Map<string, string[]>(), nth = new Map<string, number>(), mine = new Map<string, (string | null)[]>();
    for (const [id, number] of aux?.labels ?? []) known.set(id, known.has(id) && known.get(id) !== number ? UNKNOWN : number);
    for (const [list, tex, number] of aux?.captions ?? []) { const key = list + "|" + captionKey(tex); lists.set(key, [...lists.get(key) ?? [], number]); }
    for (const t of count.things) mine.set(t.listed, [...mine.get(t.listed) ?? [], t.number]);
    // Several of one title: which of the two orders is that of the paper, only the counting can say.
    for (const [key, all] of lists) {
      const sorted = [...all].sort(byNumber), here = mine.get(key);
      if (here?.length !== all.length || sorted.join() === all.join()) continue;
      const agree = (list: string[]) => list.filter((n, i) => n === here[i]).length, a = agree(all), b = agree(sorted);
      if (a === b) lists.delete(key); else if (b > a) lists.set(key, sorted);
    }
    /** The number the last compile gave a thing: by its \label, otherwise by its caption or title, of the same ones in their order. */
    const compiled = count.things.map(t => {
      const k = nth.get(t.listed) ?? 0, all = lists.get(t.listed), own = t.id ? known.get(t.id) : undefined;
      nth.set(t.listed, k + 1);
      const number = own ?? (all && all.length === mine.get(t.listed)!.length ? all[k] : undefined);
      return number === UNKNOWN ? undefined : number;
    });
    if (aux && nameOf !== aux.labels) { nameOf = aux.labels; name = JSON.stringify([aux.labels, aux.captions]); }
    // The numbers of the sources: those the last compile gave, unless the text changed and they were counted as it did.
    const cites = aux?.cites ?? [], listed = (all: [string, string][]) => all.map(c => c.join(" ")).join("\n"), keys = (all: [string, string][]) => all.map(c => c[0]).sort().join("\n");
    if (aux?.known && sources && (state === "current" || judgedSources !== name)) { judgedSources = name; wrongSources = listed(sources) !== listed(cites) && (state === "current" || keys(sources) === keys(cites)); }
    lastSources = sources;
    if (aux?.known && (state === "current" || judged !== name)) {
      judged = name; wrong = new Set(); strange = new Set(); numbers = new Map(); placeOf = new Map(); then = new Map(KINDS.map(kind => [kind, orderOf(count, kind)]));
      let edited = false;
      if (state !== "current") {
        // Opened, maybe with another text than the one that was compiled.
        const like = (lists: readonly string[], kind: Kind) => sameList(count.things.filter(t => t.kind === kind), lists, (aux.captions ?? []).filter(([list]) => lists.includes(list)).map(([list, tex, number]) => [list + "|" + captionKey(tex), number]), known, count.open.has(kind));
        const others = [...known.keys()].some(id => !APP_LABEL.test(id)), chapters = like(["chapter"], "heading"), kindOf = (at: string): Kind | "other" => /^(?:sub)?figure/u.test(at) ? "figure" : /^(?:sub)?table/u.test(at) ? "table" : at.startsWith("equation") ? "equation" : /^(?:appendix|chapter|(?:sub)*section)/u.test(at) ? "heading" : "other";
        // A label that is gone; one that surely has a number and the compile did not know it; and a number too high: what cannot be seen makes them only higher.
        const changed = new Set<Kind | "other">(count.named ? (aux.places ?? []).filter(([id, , at]) => at && !/^page\./u.test(at) && !/^(?:LastPage|TotPages|VeryLastPage)$/u.test(id) && !count.labels.has(id)).map(([, , at]) => kindOf(at)) : []);
        const moved = (t: Numbered, i: number) => t.kind === "heading" && t.number !== null && compiled[i] !== undefined && compiled[i] !== t.number, placed = !count.things.some(moved), inPlace = !count.things.some((t, i) => t.key.startsWith("chapter|") && moved(t, i));
        // The \appendix that is seen comes behind a chapter that was an appendix, or before one that was none.
        const letters = count.things.some(t => t.kind === "heading" && t.raw.startsWith("A")) && count.things.some((t, i) => moved(t, i) && /^\d/u.test(t.number!) !== /^\d/u.test(compiled[i]!));
        if (letters) changed.add("heading");
        count.things.forEach((t, i) => { if (t.number !== null && compiled[i] !== undefined && further(t.number, compiled[i]!, t.kind === "heading" ? placed : inPlace)) changed.add(t.kind); });
        for (const [id, at] of count.labels) if (!at.maybe && at.raw && (at.kind === "equation" || at.kind && at.thing?.id === id || !at.kind && at.number !== null) && !at.raw.startsWith("tag") && /^[A-Za-z\d.]{1,20}$/u.test(at.number ?? "1")) {
          const was = known.get(id);
          if (was === undefined ? LABEL.test(id) && (others || APP_LABEL.test(id)) : at.number !== null && further(at.number, was, at.kind === "heading" ? placed : inPlace)) changed.add(at.kind ?? "other");
        }
        // The same of what commands of the author made: a \label, or what stands where others have one, that the compile did not know; or one that was moved.
        const args = new Set([...count.labels].filter(([id, at]) => at.own?.arg && known.has(id)).map(([, at]) => at.own!.arg)), above = new Map<string, string>();
        for (const [id, at] of count.labels) {
          const made = at.own?.made ?? (at.kind && at.kind !== "heading" ? [at.kind] : []), was = known.get(id), one = made.length === 1 ? made[0] : "", kinds = kindsOf(made);
          if (at.maybe && was === undefined || !made.length) continue;
          if (at.own && was === undefined && LABEL.test(id) && (others || APP_LABEL.test(id)) && (!at.own.arg || at.own.sure || args.has(at.own.arg))) kinds.forEach(k => changed.add(k));
          const w = /^(?:(.*)\.)?(\d+)$/u.exec(was ?? ""), within = /^(?:own[a-z]+)?(A?)(\d+)\|/u.exec(at.raw!);
          if (!w || !/^(?:figure|table|equation|listing)$/u.test(one)) continue;
          // In another chapter than it was; between \appendix and the first appendix it is in none.
          if (within && inPlace && (within[2] === "0" ? "" : within[1] ? letter(Number(within[2]), 65) : within[2]) !== (w[1] ?? "")) changed.add(kinds[0]);
          // Where the paper sets the counter itself, it may begin again.
          const key = one + "|" + (w[1] ?? "") + "|" + at.raw!.split("," + one).length;
          if (Number(w[2]) < Number(above.get(key) ?? 0)) changed.add(kinds[0]);
          above.set(key, w[2]);
        }
        let high = "", hidden = 0;
        count.things.forEach((t, i) => {
          if (t.kind !== "heading" || compiled[i] === undefined) return;
          const at = rank(compiled[i]!), unseen = t.raw.split(",").length;
          if (at < high && unseen === hidden) changed.add("heading");
          high = at; hidden = unseen;
        });
        for (const [kind, fits] of [["heading", like(["chapter", "section", "subsection"], "heading")], ["figure", like(["figure"], "figure")], ["table", like(["table"], "table")], ["equation", true], ["other", true]] as const) {
          if (fits && !changed.has(kind)) continue;
          edited = true;
          if (kind !== "other") then.delete(kind);
        }
        if (!chapters || letters) then.clear();
      }
      trace = edited ? null : count.trace;
      // Between two of a kind the compile counted as many as stand there, unless something nobody sees moved the counter.
      const step = new Map<string, number>();
      count.things.forEach((t, i) => {
        const at = t.kind === "heading" || !then.has(t.kind) ? null : /^(.*\|)?(\d+)(,.*)?$/su.exec(t.raw), was = /^(.*?)(\d+)$/u.exec(compiled[i] ?? "");
        if (!at || !was) return;
        const key = [t.kind, at[1], at[3], was[1]].join("\n"), by = Number(was[2]) - Number(at[2]);
        if ((step.get(key) ?? by) !== by) wrong.add(t.kind);
        step.set(key, by);
      });
      const give = (kind: string, raw: string | null, number: string | undefined) => { if (raw !== null && number !== undefined && number !== UNKNOWN) { const at = kind + raw; numbers.set(at, numbers.has(at) && numbers.get(at) !== number ? UNKNOWN : number); } };
      count.things.forEach((t, i) => {
        if (!then.has(t.kind)) return;
        give(t.kind, t.raw, compiled[i]);
        if (t.number !== null && compiled[i] !== undefined && compiled[i] !== t.number && (!edited || t.kind !== "equation")) wrong.add(t.kind);
      });
      for (const [id, at] of count.labels) {
        placeOf.set(id, at.raw);
        const of = at.thing ? [at.thing.kind] : at.own ? kindsOf(at.own.made) : ["other" as const];
        if (edited && !of.every(k => k !== "other" && then.has(k))) continue;
        const was = known.get(id), odd = !edited && at.number !== null && was !== undefined && was !== at.number;
        if (odd && !at.kind) wrong.add(sortOf(null, at.raw)); else if (odd && !wrong.has(at.kind!)) strange.add(id);
        if (!odd || !at.kind) give(sortOf(at.kind, at.raw), at.raw, was);
      }
    }
    // What stands before the first change of its kind; and nothing at all changed.
    const before = new Set<Numbered>(), whole = new Set<Kind>(), still = state !== "old" || trace === count.trace;
    if (state === "old") for (const kind of KINDS) {
      const old = then.get(kind), now = orderOf(count, kind);
      let i = 0;
      while (old && i < now.length && same(old[i], now[i])) before.add(now[i++]);
      if (old && old.length === now.length && now.every((t, i) => t.raw === old[i].raw)) whole.add(kind);
    }
    const choose = (kind: string, live: string | null, raw: string | null, was: string | undefined, thing?: Numbered, id?: string): string | null => {
      if (was === UNKNOWN) was = undefined;
      const odd = id !== undefined && strange.has(id);
      // A \tag is written in the text.
      if (state === "none" || live !== null && raw?.startsWith("tag")) return live;
      if (state === "current") return was ?? (odd || wrong.has(kind) ? null : live);
      if (still && (id === undefined || placeOf.get(id) === raw)) return was ?? (odd || wrong.has(kind) ? null : live);
      // The part of a figure has the number of the figure in it.
      const of = /^sub(figure|table)/u.exec(raw ?? "")?.[1];
      if (odd || kind.startsWith("other") && wrong.has(kind) || of && wrong.has(of)) return null;
      // In an \if… that the last compile did not print, nothing stands at any place.
      if (was === undefined && (thing?.maybe || id !== undefined && count.labels.get(id)?.maybe)) return null;
      const number = raw === null ? undefined : numbers.get(kind + raw), old = number === UNKNOWN ? undefined : number;
      if (wrong.has(kind)) return thing && before.has(thing) ? old ?? null : null;
      return live ?? old ?? null;
    };
    const labels = new Map<string, string>(), things = new Map<Numbered, string | null>(), pages = new Map((aux?.places ?? []).map(p => [p[0], p]));
    // Between two numbers of the compile the ones in between follow, also when something moved the counter before them.
    const nearest = new Map<string, Numbered>(), split = (s: string | null | undefined) => /^(.*?)(\d+)$/u.exec(s ?? "");
    count.things.forEach((t, i) => {
      let number = choose(t.kind, t.number, t.raw, compiled[i], t);
      const above = nearest.get(t.kind), a = split(above?.number), b = split(t.number), c = split(above && things.get(above));
      if (number === null && (state !== "old" || whole.has(t.kind)) && a && b && c && a[1] === b[1]) number = c[1] + (Number(c[2]) + Number(b[2]) - Number(a[2]));
      things.set(t, number);
      nearest.set(t.kind, t);
    });
    for (const [id, at] of count.labels) seen.add(id), labels.set(id, choose(sortOf(at.kind, at.raw), at.number, at.raw, known.get(id), at.thing, id) ?? at.partial ?? UNKNOWN);
    // Labels nobody sees in the text: made by commands of the author. One that was there and is gone leads nowhere.
    for (const [id, number] of known) if (!labels.has(id) && (state !== "old" || !seen.has(id))) labels.set(id, still ? number : UNKNOWN);
    const places: [string, string, string][] = [...labels.keys()].map(id => { const was = pages.get(id); return [id, was?.[1] ?? "", was?.[2] || (count.labels.get(id)?.name ?? "")]; });
    const captions = count.things.filter(t => t.kind !== "equation").map((t): [string, string, string] => [listOf(t.key), t.key.slice(t.key.indexOf("|") + 1), things.get(t) ?? t.partial ?? UNKNOWN]);
    const shown: Shown = { aux: { ...aux, known: !!aux?.known, labels: [...labels], captions, elsewhere: aux?.elsewhere ?? [], places, floats: new Set([...count.labels].filter(([, at]) => at.thing && (at.kind === "figure" || at.kind === "table")).map(([id]) => id)), cites: state === "none" ? sources ?? [] : state === "current" || wrongSources || !sources ? cites : sources }, count, things };
    last = { count, aux, state, shown };
    return shown;
  };
}
