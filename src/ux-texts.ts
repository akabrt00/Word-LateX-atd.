// What the start screen, the Word-mode PDF view and the Navigation pane tell the reader, in plain Czech. Pure.

/** An error as the reader sees it: without "Error:" and codes such as FILE_CONFLICT. */
export const readableError = (text: string) => text.replace(/(^|:\s*)(?:Error|Chyba):\s*/g, "$1").replace(/\b[A-Z]+(?:_[A-Z]+)+:\s*/g, "").trim();

/** The line under a failed compile in Word mode: whether the text is saved depends on the editors, not on TeX. */
export const compileFailureHint = (unsaved: number) => unsaved > 0
  ? "Text zatím není uložený, vaše úpravy zůstávají v editoru. Podrobnosti o chybě najdete v režimu LaTeX v panelu Problémy."
  : "Podrobnosti o chybě najdete v režimu LaTeX v panelu Problémy.";

/** Messages of the Rust commands (install_tectonic, import_zip, clone_project) in Czech; others as a detail. */
const KNOWN: [RegExp, string][] = [
  [/^Tectonic has no ready-made build/, "Pro tento počítač není hotový překladač Tectonic. Nainstalujte MiKTeX nebo TeX Live."],
  [/^Couldn't find a Tectonic download/, "Překladač Tectonic pro tento počítač se nepodařilo najít ke stažení."],
  [/^The download failed/, "Překladač se nepodařilo stáhnout. Zkontrolujte připojení k internetu a zkuste to znovu."],
  [/^Couldn't unpack Tectonic/, "Stažený překladač se nepodařilo rozbalit."],
  [/^Tectonic was downloaded but won't start/, "Překladač je stažený, ale nejde spustit."],
  [/^Can't open the zip/, "Soubor ZIP nejde otevřít."],
  [/^This isn't a zip file/, "Vybraný soubor není archiv ZIP."],
  [/^The zip is empty/, "Archiv ZIP je prázdný."],
  [/^Paste the project's git link/, "Vložte odkaz na repozitář Git, který začíná https://"],
  [/^git isn't available/, "V počítači chybí program Git."],
  [/^The repository asked for a login/, "Repozitář chce přihlášení. Pro Overleaf použijte odkaz s tokenem: https://git:<token>@git.overleaf.com/<id>"],
];
function czech(error: unknown, fallback: string): string {
  const text = readableError(String(error));
  const known = KNOWN.find(([test]) => test.test(text));
  if (known) return known[1];
  // already Czech (the newer Rust messages): as it is
  if (/[áčďéěíňóřšťúůýž]/i.test(text)) return text;
  return [fallback, text && `Podrobnosti: ${text}`].filter(Boolean).join(" ");
}
export const installErrorText = (error: unknown) => czech(error, "Překladač se nepodařilo nainstalovat. Zkontrolujte připojení k internetu a zkuste to znovu.");
export const importErrorText = (error: unknown) => `Projekt se nepodařilo importovat. ${czech(error, "")}`.trim();

/** The Navigation pane with no headings yet. */
export const emptyOutlineText = (mode: string | undefined, note: boolean) =>
  note ? "Zatím tu nejsou žádné nadpisy. Nadpis je řádek, který začíná znakem #."
  : mode === "word" ? "Zatím tu nejsou žádné nadpisy. Vytvoříte je stylem Nadpis 1 na kartě Domů."
  : "Zatím tu nejsou žádné nadpisy. Zapisují se příkazem \\section{…}.";

/** The tooltip of a template card on the start screen. */
export const templateCardTitle = (name: string, word: boolean) =>
  `Nový dokument ze šablony ${name}` + (word ? " · píše se i ve Word režimu" : " · píše se v LaTeX režimu");

/** The general (not TUL) templates of "Další šablony" in Czech; their files stay as they are. */
const TEMPLATE_TEXTS: Record<string, [string, string]> = {
  "Lecture notes": ["Poznámky z přednášek", "Poznámky v Markdownu se vzorci, které se zobrazují při psaní; bez práce v LaTeXu"],
  "Article with a notebook": ["Článek s notebookem", "Krátký článek, jehož obrázek a jedno číslo počítá notebook v Pythonu"],
  "Plain article": ["Jednoduchý článek", "Jeden soubor .tex s kapitolami a seznamem literatury"],
  "IEEE conference paper": ["Konferenční článek IEEE", "Dvousloupcová sazba IEEEtran, anglicky"],
  "ACM conference paper": ["Konferenční článek ACM", "Šablona acmart ve formátu sigconf, bez bloku s autorskými právy ACM, anglicky"],
  "Thesis": ["Obecná závěrečná práce", "Zpráva s titulní stranou, obsahem a jedním souborem na kapitolu, anglicky"],
  "Slides": ["Obecná prezentace", "Prezentace v Beameru, anglicky"],
};
export const templateTexts = (name: string, detail: string): [string, string] => TEMPLATE_TEXTS[name] ?? [name, detail];
