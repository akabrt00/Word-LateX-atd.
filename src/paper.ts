// Which .tex file is the document, in a project without main.tex (a ZIP from Overleaf). Pure.

const CLASS = /^[^%\n]*\\documentclass\s*(?:\[[^\]]*\])?\s*\{\s*([^}\s]+)\s*\}/m;

/** A thesis wins over the other documents that come with it (a letterhead, a manual); otherwise the first one. */
export function pickPaper(files: { file: string; text: string }[]): string | null {
  const documents = files.map(({ file, text }) => ({ file, name: CLASS.exec(text)?.[1], any: /^[^%\n]*\\documentclass/m.test(text) })).filter((d) => d.any);
  return (documents.find((d) => d.name === "tulthesis") ?? documents[0])?.file ?? null;
}
