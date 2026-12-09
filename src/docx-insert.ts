// WORD-DOCX-001: where the chapter converted from a Word document joins the thesis. The host wrote it as its own
// file (kapitoly/z-wordu.tex); the main file gets one line \input{kapitoly/z-wordu}, nothing else of it changes.
export type InputEdit = { from: number; to: number; insert: string; before: string };

/** The `\input` line for `rel` in `source`: before \printbibliography, else before \appendix, else before
 *  \end{document} (the first one not in a comment). null when the line is already there; a string is the reason
 *  it cannot be placed. */
export function inputEdit(source: string, rel: string): InputEdit | null | string {
  const name = rel.replace(/\\/g, "/").replace(/\.tex$/u, "");
  if (!/^[A-Za-z0-9_./-]+$/u.test(name) || name.includes("..")) return "Název souboru kapitoly se nedá bezpečně zapsat do \\input.";
  const lines = source.split(/(?<=\n)/u);
  const code = (line: string) => line.replace(/(?<!\\)%.*$/su, "");
  const already = new RegExp(String.raw`\\(?:input|include)\{${name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(?:\.tex)?\}`, "u");
  if (lines.some(l => already.test(code(l)))) return null;
  const nl = source.includes("\r\n") ? "\r\n" : "\n";
  const begin = lines.findIndex(l => /\\begin\{document\}/u.test(code(l)));
  if (begin < 0) return "Hlavní soubor nemá \\begin{document}. Kapitolu vložte ručně v LaTeX režimu.";
  for (const [pattern, before] of [[/^\s*\\printbibliography\b/u, "\\printbibliography"], [/^\s*\\appendix\b/u, "\\appendix"], [/^\s*\\end\{document\}/u, "\\end{document}"]] as const) {
    let at = 0;
    for (let i = 0; i < lines.length; i++) {
      if (i > begin && pattern.test(code(lines[i]))) return { from: at, to: at, insert: `\\input{${name}}${nl}`, before };
      at += lines[i].length;
    }
  }
  return "Hlavní soubor nemá \\end{document}. Kapitolu vložte ručně v LaTeX režimu.";
}
