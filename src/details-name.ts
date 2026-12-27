// The name of the form with the title, the author… of the document: "Údaje práce" in a paper, "Údaje prezentace" in a
// presentation. slides-guard.ts says which one is open; every button and message takes the name from here.
let presentation = false;

export const detailsNameFor = (slides: boolean) => slides ? "Údaje prezentace" : "Údaje práce";
/** Whether the details are those of a title slide. The form follows the template of the project, so a thesis stays
 *  "Údaje práce" also when the slides for its defence are its open main file; otherwise the main file says it. */
export const titleSlide = (template: string | null, slides: boolean) => template === "tul-thesis" || template === "tul-semester" ? false : template === "tul-presentation" || slides;
/** The name for the open project. */
export const detailsName = () => detailsNameFor(presentation);

/** Another project is open, or it is known now what the open one is: the buttons of index.html get the right words. */
export function nameDetails(slides: boolean) {
  presentation = slides;
  const name = detailsName(), byId = (id: string) => document.getElementById(id);
  const top = byId("btn-semester-details"), ribbon = byId("word-details"), file = byId("rb-tab-file");
  if (top) {
    top.textContent = name;
    top.title = slides ? "Upravit údaje na titulním snímku prezentace" : "Upravit údaje na titulní straně práce";
  }
  if (ribbon) {
    ribbon.setAttribute("aria-label", name);
    ribbon.title = slides ? "Název, autoři, pracoviště, datum a kontakt na titulním snímku" : "Název, autor, vedoucí, fakulta, studijní program a PDF zadání ze STAGu";
    const text = ribbon.querySelector(".rb-txt"), group = ribbon.closest(".rb-group"), label = group?.querySelector(".rb-label");
    if (text) text.textContent = name;
    group?.setAttribute("aria-label", slides ? "Prezentace" : "Práce");
    if (label) label.textContent = slides ? "Prezentace" : "Práce";
  }
  if (file) file.title = `Soubor: otevřít, uložit, exportovat PDF, ${name.toLowerCase()}`;
}
