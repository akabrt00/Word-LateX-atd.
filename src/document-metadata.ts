import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { root, dirty, setStatus } from "./core";
import { openFile, save } from "./project";
import { documentProgress } from "./document-progress";
import { closeSide } from "./split";
import { authorsFromLines } from "./semester-authors";
import { faculties, semesterFields } from "./semester-form";
import { readTemplateDetails, templateFields } from "./template-form";
import { refreshFiles } from "./sidebar";
import { detailsName, detailsNameFor } from "./details-name";

interface SemesterDetails {
  faculty: string; title: string; authors: string[]; subject: string;
  year: number; date: string; assignmentVersion: string;
}
interface SemesterSnapshot {
  main: string; details: SemesterDetails; sourceRevision: string; styleRevision: string;
}
interface PresentationDetails {
  faculty: string; title: string; authors: string[]; institute: string;
  date: string; email: string; phone: string;
}
interface PresentationSnapshot {
  main: string; details: PresentationDetails; sourceRevision: string;
}
interface ThesisDetails {
  faculty: string; workType: string; title: string; titleEn: string; author: string; supervisor: string;
  year: number; declaration: string; programmeCode: string; programme: string; programmeEn: string;
  branchCode: string; branch: string; branchEn: string;
}
interface ThesisSnapshot {
  main: string; details: ThesisDetails; assignment: string | null; mainRevision: string; dataRevision: string;
}
type EditableDetails = { kind: "semester"; snapshot: SemesterSnapshot }
  | { kind: "presentation"; snapshot: PresentationSnapshot }
  | { kind: "thesis"; snapshot: ThesisSnapshot };
/** What `\ThesisStart` names after saving: pages made by the template, the PDF already used, or a new PDF from IS/STAG. */
type FrontPages = { kind: "generated" } | { kind: "existing"; path: string } | { kind: "import"; source: string };
let activeDialog: HTMLDialogElement | null = null;

const frontFields = `<fieldset class="thesis-front"><legend>Zadání a úvodní listy</legend>
  <p class="workspace-detail" id="thesis-front-state"></p>
  <div class="thesis-front-actions"><button type="button" class="btn" id="thesis-front-pick">Vložit PDF zadání ze STAGu…</button><button type="button" class="btn" id="thesis-front-clear" hidden>Použít listy ze šablony</button></div>
</fieldset>`;

function fileName(path: string) { return path.split(/[\\/]/).pop() ?? path; }

/** Thesis form: the creation fields plus the choice of front pages. Returns how to read the choice back. */
function thesisForm(inputs: HTMLElement, snapshot: ThesisSnapshot) {
  inputs.innerHTML = templateFields["tul-thesis"] + frontFields;
  const get = <T extends HTMLElement>(id: string) => inputs.querySelector<T>(`#${id}`)!;
  const d = snapshot.details;
  const values: Record<string, string> = {
    "template-faculty": d.faculty, "thesis-type": d.workType, "thesis-year": String(d.year), "template-title": d.title,
    "thesis-title-en": d.titleEn, "thesis-author": d.author, "thesis-supervisor": d.supervisor, "thesis-declaration": d.declaration,
    "thesis-programme-code": d.programmeCode, "thesis-programme": d.programme, "thesis-programme-en": d.programmeEn,
    "thesis-branch-code": d.branchCode, "thesis-branch": d.branch, "thesis-branch-en": d.branchEn,
  };
  for (const [id, value] of Object.entries(values)) get<HTMLInputElement | HTMLSelectElement>(id).value = value;
  const declaration = get<HTMLSelectElement>("thesis-declaration");
  declaration.required = true;
  if (snapshot.assignment) {
    // With a PDF the file has no variant; the author chooses one again before going back to generated pages.
    declaration.add(new Option("Vyberte variantu", ""), 0);
    declaration.options[0].disabled = true;
    declaration.value = "";
  }
  if (d.branchCode || d.branch || d.branchEn) inputs.querySelector("details.semester-extra")?.setAttribute("open", "");
  let front: FrontPages = snapshot.assignment ? { kind: "existing", path: snapshot.assignment } : { kind: "generated" };
  const paint = () => {
    const state = get<HTMLParagraphElement>("thesis-front-state");
    state.textContent = front.kind === "generated"
      ? "Úvodní listy a prohlášení vytvoří šablona z údajů výše (ukázkový text). Máte-li zadání ze STAGu jako PDF, vložte ho."
      : front.kind === "existing"
        ? `Na začátku práce je PDF ${front.path}.`
        : `Po uložení se ${fileName(front.source)} zkopíruje do složky prilohy a vloží na začátek práce.`;
    get<HTMLButtonElement>("thesis-front-clear").hidden = front.kind === "generated";
    get<HTMLButtonElement>("thesis-front-pick").textContent = front.kind === "generated" ? "Vložit PDF zadání ze STAGu…" : "Vybrat jiné PDF…";
    // The declaration variant only matters for pages the template generates.
    get<HTMLSelectElement>("thesis-declaration").disabled = front.kind !== "generated";
  };
  get<HTMLButtonElement>("thesis-front-pick").onclick = async () => {
    const picked = await openDialog({ title: "PDF zadání ze STAGu", multiple: false, directory: false, filters: [{ name: "PDF", extensions: ["pdf"] }] });
    if (typeof picked === "string" && picked) { front = { kind: "import", source: picked }; paint(); }
  };
  get<HTMLButtonElement>("thesis-front-clear").onclick = () => { front = { kind: "generated" }; paint(); };
  paint();
  return () => front;
}

/** `orElse` runs instead of an error in the form when this document has no form (a chip that can also open Hybrid mode). */
export async function editDocumentDetails(options: { orElse?: () => void } = {}) {
  if (!root) return;
  if (activeDialog) { activeDialog.focus(); return; }
  const project = root;
  if (options.orElse) {
    // A chip asks first, without saving the editor or closing the side pane: a project without the form goes to Hybrid mode at once.
    const supported = await invoke("read_document_details", { root: project }).then(() => true, e => String(e).startsWith("FILE_CONFLICT:"));
    if (!supported) { options.orElse(); return; }
    if (root !== project || activeDialog) return;
  }
  const dialog = document.createElement("dialog");
  activeDialog = dialog;
  dialog.className = "workspace-dialog";
  dialog.setAttribute("aria-labelledby", "document-details-title");
  dialog.innerHTML = `<form>
    <div class="workspace-heading"><div><p class="tul-eyebrow">Titulní strana</p><h2 id="document-details-title">${detailsName()}</h2></div><button type="button" class="icon-btn workspace-close" aria-label="Zavřít">×</button></div>
    <p class="workspace-intro">Načítám údaje z dokumentu…</p>
    <fieldset class="semester-fields" disabled></fieldset>
    <p class="workspace-error" role="alert" hidden></p>
    <div class="workspace-actions"><button type="button" class="btn workspace-cancel">Zrušit</button><button type="submit" class="btn btn-primary" disabled>Načítám…</button></div>
  </form>`;
  const field = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const form = field<HTMLFormElement>("form");
  const inputs = field<HTMLFieldSetElement>("fieldset");
  const submit = field<HTMLButtonElement>('button[type="submit"]');
  const error = field<HTMLParagraphElement>(".workspace-error");
  let busy = true;
  let metadata: EditableDetails | null = null;
  let readFront: () => FrontPages = () => ({ kind: "generated" });
  const close = () => { if (!busy) dialog.close(); };
  field(".workspace-close").onclick = close;
  field(".workspace-cancel").onclick = close;
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  dialog.addEventListener("keydown", event => { event.stopPropagation(); });
  dialog.addEventListener("close", () => { activeDialog = null; dialog.remove(); });
  const showError = (e: unknown) => {
    const message = String(e);
    error.textContent = message.startsWith("FILE_CONFLICT:")
      ? "Dokument nebo jeho styl se mezitím změnil. Nic nebylo přepsáno. Zavřete formulář a otevřete jej znovu, aby načetl aktuální údaje."
      : message;
    error.hidden = false;
  };
  document.body.append(dialog);
  dialog.showModal();
  try {
    // Save acknowledged editor revisions before taking a disk snapshot. Closing the side
    // pane prevents a stale second editor from remaining over the changed style/source.
    await save();
    await closeSide();
    const changed = () => new Error(`Projekt se změnil. Otevřete ${detailsName().toLowerCase()} znovu.`);
    if (root !== project || dirty) throw changed();
    metadata = await invoke<EditableDetails>("read_document_details", { root: project });
    if (root !== project || dirty) throw changed();
    if (metadata.kind === "semester") {
      inputs.innerHTML = semesterFields;
      const faculty = field<HTMLSelectElement>("#semester-faculty");
      for (const [id, label] of faculties) faculty.add(new Option(label, id));
      const d = metadata.snapshot.details;
      faculty.value = d.faculty;
      field<HTMLInputElement>("#semester-title").value = d.title;
      field<HTMLTextAreaElement>("#semester-authors").value = d.authors.join("\n");
      field<HTMLInputElement>("#semester-subject").value = d.subject;
      field<HTMLInputElement>("#semester-year").value = String(d.year);
      field<HTMLInputElement>("#semester-date").value = d.date;
      field<HTMLInputElement>("#semester-version").value = d.assignmentVersion;
    } else if (metadata.kind === "thesis") {
      readFront = thesisForm(inputs, metadata.snapshot);
    } else {
      inputs.innerHTML = templateFields["tul-presentation"];
      const d = metadata.snapshot.details;
      field<HTMLSelectElement>("#template-faculty").value = d.faculty;
      field<HTMLInputElement>("#template-title").value = d.title;
      field<HTMLTextAreaElement>("#template-authors").value = d.authors.join("\n");
      field<HTMLInputElement>("#presentation-institute").value = d.institute;
      field<HTMLInputElement>("#presentation-date").value = d.date;
      field<HTMLInputElement>("#presentation-email").value = d.email;
      field<HTMLInputElement>("#presentation-phone").value = d.phone;
    }
    field("#document-details-title").textContent = metadata.kind === "semester" ? "Údaje semestrální práce" : metadata.kind === "thesis" ? "Údaje závěrečné práce" : "Údaje prezentace";
    const slides = metadata.kind === "presentation";
    if (slides) field(".tul-eyebrow").textContent = "Titulní snímek";
    field(".workspace-intro").textContent = `Upravte údaje ${slides ? "titulního snímku" : "titulní strany"}. Ostatní obsah dokumentu zůstane zachovaný.`;
    inputs.disabled = false;
    submit.disabled = false;
    submit.textContent = "Uložit údaje";
    field<HTMLInputElement>(metadata.kind === "semester" ? "#semester-title" : "#template-title").focus();
  } catch (e) {
    metadata = null;
    showError(e); submit.textContent = "Údaje nelze upravit";
  }
  finally { busy = false; }
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy || !metadata || !form.reportValidity()) return;
    if (root !== project || dirty) { showError("Projekt nebo editor se změnil. Zavřete formulář a otevřete jej znovu."); return; }
    const details = metadata.kind === "semester" ? {
      faculty: field<HTMLSelectElement>("#semester-faculty").value, title: field<HTMLInputElement>("#semester-title").value,
      authors: authorsFromLines(field<HTMLTextAreaElement>("#semester-authors").value),
      subject: field<HTMLInputElement>("#semester-subject").value,
      year: field<HTMLInputElement>("#semester-year").valueAsNumber,
      date: field<HTMLInputElement>("#semester-date").value,
      assignmentVersion: field<HTMLInputElement>("#semester-version").value,
    } : readTemplateDetails(inputs, metadata.kind === "thesis" ? "tul-thesis" : "tul-presentation");
    busy = true; error.hidden = true; inputs.disabled = true; submit.disabled = true;
    submit.textContent = "Ukládám…";
    let written = false;
    let copied: string | null = null;
    try {
      const snapshot = metadata.snapshot;
      if (metadata.kind === "semester") {
        await invoke("save_semester_details", { root: project, details, sourceRevision: metadata.snapshot.sourceRevision, styleRevision: metadata.snapshot.styleRevision });
      } else if (metadata.kind === "thesis") {
        const { kind: _kind, ...thesis } = details as ReturnType<typeof readTemplateDetails> & { declaration?: string };
        const front = readFront();
        // With a PDF the variant is not written anywhere; the form only needs a valid value.
        if (front.kind !== "generated" && !thesis.declaration) thesis.declaration = "male";
        copied = await invoke<string | null>("save_thesis_details", {
          root: project, details: thesis, front,
          mainRevision: metadata.snapshot.mainRevision, dataRevision: metadata.snapshot.dataRevision,
        });
      } else {
        // The tag belongs to the creation IPC; editing takes PresentationDetails directly.
        const { kind: _kind, ...presentation } = details as ReturnType<typeof readTemplateDetails>;
        await invoke("save_presentation_details", { root: project, details: presentation, sourceRevision: metadata.snapshot.sourceRevision });
      }
      written = true;
      // Load the new acknowledged disk revision; old cached editor states cannot match
      // different text. Existing saves continue to use revision-checked sessions.
      if (root === project) {
        documentProgress.invalidate();
        if (copied) await refreshFiles();
        await openFile(snapshot.main);
        const saved = `${detailsNameFor(metadata.kind === "presentation")} uloženy`;
        setStatus(copied ? `${saved}, zadání je v ${copied}. Pro aktualizaci náhledu zvolte Překompilovat.` : `${saved}. Pro aktualizaci náhledu zvolte Překompilovat.`, "ok");
      }
      dialog.close();
    } catch (e) {
      if (written) {
        // A successful disk save must not leave a retry button with an obsolete revision.
        dialog.close();
        if (root === project) setStatus(`Údaje jsou uložené, ale editor se nepodařilo znovu načíst: ${String(e)}`, "err");
      } else {
        showError(e);
        inputs.disabled = false; submit.disabled = false; submit.textContent = "Uložit údaje";
      }
    } finally { busy = false; }
  };
}
