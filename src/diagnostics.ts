// Turns a LaTeX compile log (latexmk or Tectonic) into a list of problems with file and line.
// Pure: no DOM, no editor, so it can be tested on its own.

export interface Problem {
  /** Path relative to the project root. */
  file: string;
  /** 1-based; 0 when the log gives no line. */
  line: number;
  message: string;
  severity: "error" | "warning";
  /** What the message means and how to fix it, in plain words. */
  hint?: string;
}

// `./main.tex:12: Undefined control sequence.` (latexmk -file-line-error)
// `error: main.tex:12: Undefined control sequence` (Tectonic)
const FILE_LINE = /^(error: |warning: )?(?:\.\/)?([^\s:()]+\.(?:tex|sty|cls|bib|bst|tikz)):(\d+): (.+)$/;
const BANG = /^! (.+)$/;
const WARNING = /^(?:LaTeX|Package \S+|Class \S+) Warning: (.*)$/;
const AT_LINE = /^l\.(\d+) ?(.*)$/;
const ON_INPUT_LINE = /on input line (\d+)/;

// Summaries and typesetting chatter that point at nothing the writer can act on directly.
const NOISE = /^(==>|Emergency stop|Fatal error)|There were undefined references|Label\(s\) may have changed|Rerun to get|^(Overfull|Underfull) \\[hv]box/;

export function parseLog(log: string, mainFile: string): Problem[] {
  // Earlier direct-engine passes may contain citations resolved by BibTeX/Biber.
  // Keep all output in the raw log, but show diagnostics from the latest TeX pass.
  const passMarker = "\n--- TUL Writer TeX pass ---\n";
  const lastPass = log.lastIndexOf(passMarker);
  if (lastPass !== -1) log = log.slice(lastPass + passMarker.length);
  const lines = log.split(/\r?\n/);
  const problems: Problem[] = [];
  const seen = new Set<string>();

  const add = (problem: Problem) => {
    problem.message = problem.message.trim().replace(/\s+/g, " ");
    if (!problem.message || NOISE.test(problem.message)) return;
    const key = `${problem.file}:${problem.line}:${problem.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push(problem);
  };

  // TeX prints the source line up to the failure as `l.12 text \badcommand`; the last token is the culprit.
  const culprit = (from: number): { line: number; token: string } | null => {
    for (let i = from; i < Math.min(from + 15, lines.length); i++) {
      const m = AT_LINE.exec(lines[i]);
      // the last command on the line, even when text runs into it (Section~\reff)
      if (m) return { line: Number(m[1]), token: /\\[a-zA-Z@]+\*?$/.exec(m[2].trim())?.[0] ?? m[2].trim().split(/\s+/).pop() ?? "" };
    }
    return null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fileLine = FILE_LINE.exec(line);
    if (fileLine) {
      const [, prefix, file, lineNo, text] = fileLine;
      if (file.startsWith("/")) continue; // a package file outside the project
      let message = text.replace(/^LaTeX Error: /, "");
      if (/^Undefined control sequence/.test(text)) {
        const at = culprit(i + 1);
        if (at?.token.startsWith("\\")) message = `Undefined control sequence ${at.token}`;
      }
      add({ file, line: Number(lineNo), message, severity: prefix === "warning: " ? "warning" : "error" });
      continue;
    }

    const bang = BANG.exec(line);
    if (bang) {
      const at = culprit(i + 1);
      let message = bang[1].replace(/^LaTeX Error: /, "");
      if (/^Undefined control sequence/.test(message) && at?.token.startsWith("\\")) {
        message = `Undefined control sequence ${at.token}`;
      }
      add({ file: mainFile, line: at?.line ?? 0, message, severity: "error" });
      continue;
    }

    const warning = WARNING.exec(line);
    if (warning) {
      // Warnings wrap at 79 columns and continue until a blank line.
      let message = warning[1];
      while (i + 1 < lines.length && lines[i + 1].trim() !== "" && !ON_INPUT_LINE.test(message)) {
        message += " " + lines[++i].replace(/^\(\S+\)\s+/, "");
      }
      const at = ON_INPUT_LINE.exec(message);
      add({
        file: mainFile,
        line: at ? Number(at[1]) : 0,
        message: message.replace(/ ?on input line \d+\.?/, "").replace(/\.$/, ""),
        severity: "warning",
      });
    }
  }

  // Errors first, then by position.
  return problems.sort((a, b) =>
    Number(a.severity === "warning") - Number(b.severity === "warning") || a.file.localeCompare(b.file) || a.line - b.line);
}

// ---------- what the messages mean ----------
// Commands people often use without loading their package, and the package to load.
const PACKAGE_OF: Record<string, string> = {
  includegraphics: "graphicx", graphicspath: "graphicx", href: "hyperref", url: "hyperref", autoref: "hyperref",
  toprule: "booktabs", midrule: "booktabs", bottomrule: "booktabs", cmidrule: "booktabs",
  SI: "siunitx", qty: "siunitx", num: "siunitx", unit: "siunitx", si: "siunitx",
  mathbb: "amssymb", text: "amsmath", eqref: "amsmath", align: "amsmath", DeclareMathOperator: "amsmath",
  cref: "cleveref", Cref: "cleveref", nbval: "scribe-figures", nbfig: "scribe-figures", nbtable: "scribe-figures",
  todo: "todonotes", sout: "ulem", textcolor: "xcolor", color: "xcolor", multirow: "multirow",
  lipsum: "lipsum", citep: "natbib", citet: "natbib", subcaption: "subcaption", tikz: "tikz",
};
const ENV_PACKAGE: Record<string, string> = {
  align: "amsmath", "align*": "amsmath", gather: "amsmath", multline: "amsmath", pmatrix: "amsmath", bmatrix: "amsmath",
  cases: "amsmath", tikzpicture: "tikz", lstlisting: "listings", minted: "minted", algorithm: "algorithm",
  algorithmic: "algorithmic", subfigure: "subcaption", tabularx: "tabularx", longtable: "longtable", theorem: "amsthm",
};

const RULES: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^Undefined control sequence (\\[a-zA-Z@]+)/, (m) => {
    const pkg = PACKAGE_OF[m[1].slice(1)];
    return pkg
      ? `Příkaz ${m[1]} patří k balíčku ${pkg}. Přidejte \\usepackage{${pkg}} před \\begin{document}.`
      : `LaTeX příkaz ${m[1]} nezná. Zkontrolujte, jestli v něm není překlep, nebo přidejte balíček, ke kterému patří.`;
  }],
  [/^Undefined control sequence/, () => "LaTeX některý příkaz na tomto místě nezná. Zkontrolujte, jestli v něm není překlep, nebo přidejte balíček, ke kterému patří."],
  [/^Missing \$ inserted/, () => "Něco, co funguje jen ve vzorci (^, _, \\alpha…), je mimo vzorec. Dejte to mezi $…$. Samotné znaky napíšete jako \\_ a \\^{}."],
  [/^(Missing \} inserted|Extra \}|Too many \}'s|Missing \{ inserted|Extra \{)/, () => "Složené závorky nesedí: některé { chybí } k páru, nebo je někde } navíc."],
  [/^Paragraph ended before (\\\S+?) was complete/, (m) => `Text v příkazu ${m[1]} narazil na prázdný řádek, takže nejspíš chybí uzavírací }.`],
  [/^Runaway argument/, () => "Text v některém příkazu nikde nekončí: nejspíš chybí uzavírací }."],
  [/^File ended while scanning use of (\\[^\s.]+)/, (m) => /^\\(tikz|pgf)/.test(m[1])
    ? "V kresbě TikZ chybí k závorce ( její ), takže TikZ četl až do konce souboru."
    : `Text v příkazu ${m[1]} nikde nekončí: nejspíš chybí uzavírací }.`],
  [/^File [`'](.+?)' not found/, (m) => /\.(sty|cls)$/.test(m[1])
    ? `Balíček ${m[1].replace(/\.\w+$/, "")} na tomto počítači není. V TeX Live ho doinstalujete příkazem tlmgr install ${m[1].replace(/\.\w+$/, "")}, Tectonic si balíčky stahuje sám.`
    : `Soubor ${m[1]} tu není. Zkontrolujte jeho název a složku, ve které leží.`],
  [/^Environment (\S+) undefined/, (m) => ENV_PACKAGE[m[1]]
    ? `Prostředí ${m[1]} patří k balíčku ${ENV_PACKAGE[m[1]]}. Přidejte \\usepackage{${ENV_PACKAGE[m[1]]}} před \\begin{document}.`
    : `LaTeX prostředí ${m[1]} nezná. Zkontrolujte, jestli v názvu není překlep, nebo přidejte balíček, ke kterému patří.`],
  [/^\\begin\{(\S+?)\} on input line \d+ ended by \\end\{(\S+?)\}/, (m) => `\\begin{${m[1]}} uzavírá \\end{${m[2]}}. Oba názvy musí být stejné a prostředí se zavírají v opačném pořadí, než se otevřela.`],
  [/^Misplaced alignment tab character &/, () => "Znak & je mimo tabulku nebo zarovnané rovnice. Jako obyčejný znak ho napíšete \\&."],
  [/^Double (superscript|subscript)/, (m) => `Dva znaky ${m[1] === "superscript" ? "^" : "_"} hned za sebou. Spojte je složenými závorkami, třeba ${m[1] === "superscript" ? "x^{ab}" : "x_{i_j}"}.`],
  [/Lonely \\item|perhaps a missing \\item/, () => "\\item patří dovnitř seznamu (itemize, enumerate, description) a text v seznamu musí začínat za \\item."],
  [/^There's no line here to end/, () => "\\\\ stojí tam, kde ještě žádný řádek nezačal, často za prázdným řádkem. Smažte ho. Větší mezeru uděláte příkazem \\vspace{…}."],
  [/^Missing number, treated as zero/, () => "Příkaz tady čekal číslo nebo délku (třeba 2cm) a našel něco jiného."],
  [/^Illegal unit of measure/, () => "Délka musí mít jednotku: 2cm, 10pt, 0.5\\linewidth."],
  [/^Missing \\begin\{document\}/, () => "Před \\begin{document} je text. Patří tam jen nastavení, \\usepackage a definice příkazů."],
  [/^Can be used only in preamble/, () => "Tento příkaz musí být před \\begin{document}."],
  [/^Option clash for package (\S+)/, (m) => `Balíček ${m[1].replace(/\.$/, "")} se načítá dvakrát s různými volbami. Načtěte ho jednou se všemi volbami najednou.`],
  [/^Command (\\\S+) already defined/, (m) => `Příkaz ${m[1]} už existuje. Změníte ho přes \\renewcommand, nebo zvolte jiný název.`],
  [/^Citation [`'](\S+?)'.*undefined/, (m) => `V seznamu literatury není zdroj s klíčem ${m[1]}. Přidejte ho mezi zdroje, nebo opravte klíč.`],
  [/^Reference [`'](\S+?)'.*undefined/, (m) => `Nikde není \\label{${m[1]}}. Zkontrolujte název. Pokud jste ho přidali právě teď, přeložte práci ještě jednou.`],
  [/^Label [`'](\S+?)' multiply defined/, (m) => `\\label{${m[1]}} je v práci dvakrát. Každý název smí být jen jednou.`],
  [/^Float\(s\) lost/, () => "Obrázek nebo tabulka je uvnitř něčeho, kde být nemůže (minipage nebo rámeček)."],
  [/^Not in outer par mode/, () => "Obrázek nebo tabulka je uvnitř rámečku nebo jiného obrázku. Přesuňte ho ven."],
];

const BRACES = /^(Missing \} inserted|Extra \}|Too many \}'s|Missing \{ inserted|Extra \{|Runaway argument|Paragraph ended before|File ended while scanning)/;

/** The line of the innermost { still open at the end of `line`, ignoring \{ and comments. */
export function unclosedBrace(text: string, line: number): number | null {
  const open: number[] = [];
  const lines = text.split("\n");
  for (let n = 0; n < Math.min(line, lines.length); n++) {
    const src = lines[n];
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (ch === "\\") { i++; continue; }
      if (ch === "%") break;
      if (ch === "{") open.push(n + 1);
      else if (ch === "}") open.pop();
    }
  }
  return open.length ? open[open.length - 1] : null;
}

/** Adds a plain-words hint to each problem it recognises. `source(file)` gives a file's text,
 *  so a brace error can say where the unclosed { is. */
export function explain(problems: Problem[], source?: (file: string) => string | null): Problem[] {
  for (const p of problems) {
    for (const [re, say] of RULES) {
      const m = re.exec(p.message);
      if (!m) continue;
      p.hint = say(m);
      break;
    }
    if (BRACES.test(p.message) && p.line && source) {
      const text = source(p.file);
      const at = text ? unclosedBrace(text, p.line) : null;
      if (at && at !== p.line) p.hint = `${p.hint ?? ""} Závorka {, která zůstala otevřená, je na řádku ${at}.`.trim();
    }
  }
  return problems;
}
