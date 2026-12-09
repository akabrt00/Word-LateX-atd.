// WORD-COMPILE-001: how a protected (opaque) LaTeX block looks in Word mode.
// The source is never changed here: the block stays protected; only its presentation differs.
//   comment   – only % comments: hidden in Word mode (they do not appear in the PDF either)
//   pagebreak – \newpage, \clearpage…: a Word-like "Konec stránky" line
//   chip      – anything else: a small protected label; clicking it opens the place in Hybrid mode

export type RawPresentation = { kind: "comment" | "pagebreak" | "chip"; label: string };

/** Drop % comments (an escaped \% stays text) and surrounding whitespace. */
export function stripComments(text: string): string {
  return text.split(/\r?\n/).map(line => line.replace(/(^|[^\\])%.*$/, "$1")).join("\n").trim();
}

const LABELS: [RegExp, string][] = [
  [/\\begin\{(?:table|tabular[x*]?|longtable)\}/, "tabulka"],
  [/\\begin\{(?:equation|align|gather|multline|eqnarray|displaymath)\*?\}|\\\[|\$\$/, "rovnice"],
  [/\\begin\{figure\*?\}|\\includegraphics/, "obrázek"],
  [/\\begin\{(?:itemize|enumerate|description)\}/, "seznam"],
  [/\\begin\{(?:lstlisting|verbatim|minted)\}/, "výpis kódu"],
  [/\\(?:cite|citep|citet|parencite|autocite)\b/, "citace"],
  [/\\footnote\b/, "poznámka pod čarou"],
  [/\\(?:input|include)\b/, "vložený soubor"],
  [/\\(?:ref|eqref|autoref|cref|pageref)\b/, "odkaz"],
  [/\\(?:label)\b/, "návěští"],
];

export function rawPresentation(text: string): RawPresentation {
  const body = stripComments(text);
  if (!body) return { kind: "comment", label: "komentář" };
  if (/^(?:\\(?:newpage|clearpage|cleardoublepage|pagebreak|newpage)(?:\[\d\])?\s*)+$/.test(body))
    return { kind: "pagebreak", label: "Konec stránky" };
  // WORD-TULTHESIS-001: a paragraph with citations stays readable, with the source keys in brackets.
  const cited = body.replace(/~?\\(?:auto|paren)?cite\{([^{}]*)\}/g, " [$1]").trim();
  if (cited !== body && !/[\\{}$&#_^~%]/.test(cited.replace(/\[[^\]]*\]/g, "")) && /\p{L}/u.test(cited.replace(/\[[^\]]*\]/g, "")))
    return { kind: "chip", label: cited };
  for (const [pattern, label] of LABELS) if (pattern.test(body)) return { kind: "chip", label };
  return { kind: "chip", label: "LaTeX prvek" };
}
