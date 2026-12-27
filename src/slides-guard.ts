// WORD-SLIDES-001 step 2: the import from Word (.docx) writes a chapter of a thesis (\chapter, \input in the main file),
// which a presentation cannot take. It is refused there with a plain reason. Whether the project is a presentation is
// read from its settings (template) and its main file; the menu and the Backstage use the last answer to dim the command.
import { invoke } from "@tauri-apps/api/core";
import { mainFile, root, setStatus } from "./core";
import { importDocx } from "./docx-import-ui";
import { templateOf } from "./thesis-check-view";
import { DOCX_IN_SLIDES, isPresentationProject } from "./slides-ui";
import { nameDetails, titleSlide } from "./details-name";
import { documentProgress } from "./document-progress";

let known: { root: string; slides: boolean } | null = null;
/** The template of the open project, once its settings are read. */
let settings: { root: string; template: string | null } | null = null;
/** The main file the last answer was asked for; null while the project has just been opened. */
let asked: string | null = null;
/** The last answer for the open project; false until it is known (the import itself always asks again). */
export const slidesProject = () => !!root && known?.root === root && known.slides;

/** Reads the settings and the main file of the project. A file that cannot be read counts as not a presentation. */
export async function checkSlidesProject(project = root): Promise<boolean> {
  if (!project) return false;
  const main = mainFile;
  if (root === project) asked = main;
  const read = (rel: string) => invoke<string>("read_file", { root: project, rel }).catch(() => null);
  const template = templateOf(await read(".tulwriter/project.json"));
  const slides = isPresentationProject(template, template === "tul-presentation" ? null : await read(main));
  // An answer about another main file is late: the one for the new main file is on its way.
  if (root === project && mainFile === main) { known = { root: project, slides }; settings = { root: project, template }; nameDetails(titleSlide(template, slides)); }
  return slides;
}
/** The import from Word, refused in a presentation. */
export async function importDocxChecked(): Promise<void> {
  const project = root;
  if (project && await checkSlidesProject(project)) { setStatus(DOCX_IN_SLIDES, "err"); return; }
  if (root !== project) return;
  await importDocx();
}
/** Word mode has read the open paper: a presentation or not, without asking the disk. */
export function noteSlidesProject(project: string, slides: boolean) {
  if (project === root && slides) { known = { root: project, slides }; nameDetails(titleSlide(settings?.root === project ? settings.template : null, true)); }
}
document.addEventListener("project-root", event => {
  known = settings = asked = null; nameDetails(false);
  const project = (event as CustomEvent<string | null>).detail;
  // The main file is chosen just after the project opens; the answer is asked a moment later.
  if (project) setTimeout(() => { if (root === project) void checkSlidesProject(project); }, 300);
});
// The main file can change later: it is found after a slow start, or another document of the project is opened.
documentProgress.listeners.push(() => { if (root && asked !== null && asked !== mainFile) void checkSlidesProject(); });
