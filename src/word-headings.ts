// WORD-TULTHESIS-001: which LaTeX command each heading level is. In a TUL thesis "Nadpis 1" is the chapter.
// Mirrors heading_in in hybrid_lab.rs. The Lab has one project open, so this is one setting for the page.
const ARTICLE = ["section", "subsection", "subsubsection"];
const THESIS = ["chapter", ...ARTICLE];
let thesis = false;

export const setThesis = (on: boolean) => { thesis = on; };
export const isThesis = () => thesis;
/** Commands by level, Nadpis 1 first. */
export const headingCommands = (): readonly string[] => thesis ? THESIS : ARTICLE;
