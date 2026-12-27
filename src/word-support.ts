// WORD-HINT-001: why Word mode does not open a project, in words a student understands, and what to do instead.
// The app (hybrid_lab.rs) says it as a code: WORD_UNSUPPORTED:template:<id> | outside | other.

export type Refusal = { kind: "template" | "outside" | "other"; title: string; text: string; short: string };

const NAMES: Record<string, string> = {
  "tul-semester": "Semestrální práce TUL",
  "tul-presentation": "Prezentace TUL",
  "tul-poster": "Akademický poster TUL",
  "blank": "Prázdný LaTeX dokument",
};

/** The explanation for a refusal from the app, or null for any other error (shown as it is). */
export function wordRefusal(error: string): Refusal | null {
  const code = /^(?:Error: )?WORD_UNSUPPORTED:(template:([a-z0-9-]{1,40})|outside|other)$/iu.exec(error.trim());
  if (!code) return null;
  if (code[2]) {
    const name = NAMES[code[2]] ?? "této šablony";
    return {
      kind: "template",
      title: NAMES[code[2]] ? `${name} se zatím píše jen v LaTeX režimu` : "Tato šablona se zatím píše jen v LaTeX režimu",
      text: "Word režim zatím umí Závěrečnou práci, Semestrální práci, Prezentaci a Prázdný dokument. Pište v LaTeX režimu, náhled PDF a všechny úpravy fungují dál a nic se neztratí. Word režim pro další šablony se připravuje.",
      short: "Jen LaTeX: tato šablona se zatím píše v LaTeX režimu.",
    };
  }
  if (code[1].toLowerCase() === "outside") return {
    kind: "outside",
    title: "Tuto závěrečnou práci Word režim v Labu neotevře",
    text: "Lab je zkušební verze. Aby nesahal na vaše skutečné práce, otevírá ve Word režimu jen práce založené v tomto programu ve složce dokumentů Labu. Tuto práci upravte v LaTeX režimu, nebo si na zkoušku založte novou: úvodní obrazovka → Závěrečná práce.",
    short: "Jen LaTeX: tato práce není ze složky dokumentů Labu.",
  };
  return {
    kind: "other",
    title: "Tuto složku Word režim neotevře",
    text: "Word režim v Labu otevírá jen Závěrečnou práci TUL založenou v tomto programu, projekt vložený ze ZIPu (Importovat…) nebo schválenou testovací kopii. Ostatní dokumenty upravte v LaTeX režimu.",
    short: "Jen LaTeX: Word režim tuto složku neotevře.",
  };
}

/** Whether a template of the wizard can be written in Word mode (the start screen and the wizard say it). */
// WORD-TEMPL-001a: also the semester work and the blank document (an `article` with its text in one file).
// WORD-SLIDES-001: and the presentation, whose slides are edited one by one (titles and text; the look comes from the PDF).
export const wordTemplate = (template: string) => ["tul-thesis", "tul-semester", "tul-presentation", "blank"].includes(template);
