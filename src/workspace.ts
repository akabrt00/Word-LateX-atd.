import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { authorsFromLines } from "./semester-authors";
import { faculties, semesterFields } from "./semester-form";
import { readTemplateDetails, templateFields, templateHeadings } from "./template-form";
import { prefills, readAbout } from "./start-data";
import { wordTemplate } from "./word-support";

interface WorkspaceSettings { documentsDir: string; defaultTemplate: string; }
const starters = [
  { id: "tul-semester", name: "TUL · Semestrální práce", detail: "Semestrální práce s titulní stranou, kapitolami a literaturou. V dalším kroku vyplníte fakultu a údaje práce." },
  { id: "tul-thesis", name: "TUL · Závěrečná práce", detail: "Bakalářská nebo diplomová práce. V dalším kroku vyplníte titulní údaje a studijní program." },
  { id: "tul-presentation", name: "TUL · Prezentace", detail: "Prezentace se snímky 16:9. V dalším kroku vyplníte název, autory, pracoviště a datum." },
  { id: "tul-poster", name: "TUL · Akademický poster", detail: "Akademický plakát A1 na výšku; šablona ve vývoji. V dalším kroku vyplníte název, autory a pracoviště." },
  { id: "blank", name: "Prázdný LaTeX dokument", detail: "Jednoduchý dokument bez univerzitní šablony. Můžete rovnou začít psát." },
];
/** A short overview of the new folder; the full list is in the template's README. */
const folderContents: Record<string, [string, string][]> = {
  "tul-thesis": [
    ["main.tex", "text vaší práce"],
    ["obrazky", "obrázky a grafy"],
    ["literatura", "seznam zdrojů"],
    ["prilohy", "přílohy a PDF zadání ze STAGu"],
    ["sablona a nastaveni", "loga TUL, písma a údaje práce; připraveno, není třeba upravovat"],
  ],
};


export async function refreshWorkspaceLabel() {
  const label = document.getElementById("welcome-workspace-path");
  if (!label) return;
  try {
    const settings = await invoke<WorkspaceSettings>("read_workspace_settings");
    label.textContent = settings.documentsDir;
    label.title = settings.documentsDir;
  } catch (error) { label.textContent = `Složku nelze načíst: ${String(error)}`; }
}

let activeDialog: HTMLDialogElement | null = null;

function folderNameError(value: string): string {
  if (!value) return "Zadejte název složky dokumentu.";
  if ([...value].length > 100) return "Název složky může mít nejvýše 100 znaků.";
  if (value.endsWith(".")) return "Název složky nesmí končit tečkou.";
  if (/[\p{Cc}<>:"/\\|?*]/u.test(value)) return 'V názvu složky nepoužívejte znaky <>:"/\\|?*.';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) return "Tento název je vyhrazený systémem Windows. Zvolte jiný.";
  return "";
}

/** WORD-START-003: the details of "O mně" go into the still empty fields of the second step (a select: only into a
 *  form just made, before anyone changed it). Read here from localStorage, so the wizard needs no profile module. */
function fillFromAbout(root: ParentNode, template: string) {
  let name = "";
  try { const saved = JSON.parse(localStorage.getItem("scribe.profile") ?? "null"); if (typeof saved?.name === "string") name = saved.name; } catch {}
  for (const [id, value] of prefills(readAbout(localStorage), name, template)) {
    const control = root.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(`#${id}`);
    if (!control) continue;
    if (control instanceof HTMLSelectElement) { if ([...control.options].some(o => o.value === value)) control.value = value; }
    else if (!control.value) control.value = value;
  }
}

export async function showWorkspace(create: boolean, legacy?: () => Promise<void>, template?: string) {
  if (activeDialog) { activeDialog.focus(); return; }
  const dialog = document.createElement("dialog");
  activeDialog = dialog;
  dialog.className = "workspace-dialog workspace-wizard";
  dialog.setAttribute("aria-labelledby", "workspace-title");
  dialog.innerHTML = `
    <form>
      <div class="workspace-scroll">
      <div class="workspace-heading"><div><p class="tul-eyebrow">Pracovní prostor</p><h2 id="workspace-title"></h2></div><button type="button" class="icon-btn workspace-close" aria-label="Zavřít">×</button></div>
      <p class="workspace-intro"></p>
      <div class="workspace-project-step">
      <label><span id="workspace-template-label"></span><select id="workspace-template"></select></label>
      <p id="workspace-template-detail" class="workspace-detail"></p>
      <p id="workspace-template-word" class="workspace-detail workspace-word"></p>
      <label class="workspace-name-label">Název složky dokumentu<input id="workspace-name" name="name" type="text" placeholder="Například Bakalářská práce – modelování" maxlength="100" required autocomplete="off" aria-describedby="workspace-name-hint" /><small id="workspace-name-hint"></small></label>
      <div class="workspace-folder workspace-where"><span id="workspace-where-label">Kam se uloží</span><div><output id="workspace-destination" class="workspace-destination" aria-labelledby="workspace-where-label"></output><button type="button" class="btn" id="workspace-choose">Změnit umístění…</button></div><small id="workspace-where-hint"></small><output id="workspace-directory" hidden></output></div>
      <div id="workspace-contents" class="workspace-contents" hidden><span>Co bude ve složce</span><ul></ul></div>
      <div class="workspace-links"><button type="button" class="workspace-link" id="workspace-source">Prohlédnout TUL šablony ↗</button><button type="button" class="workspace-link" id="workspace-legacy">Další šablony…</button></div>
      </div>
      <fieldset id="semester-details" class="semester-fields" hidden disabled>
${semesterFields}
      </fieldset>
      <div id="template-details" hidden></div>
      <p id="workspace-summary" class="workspace-destination" hidden></p>
      <p class="workspace-error" role="alert" hidden></p>
      </div>
      <div class="workspace-actions"><button type="button" class="btn workspace-back" hidden>Zpět</button><button type="button" class="btn workspace-cancel">Zrušit</button><button type="submit" class="btn btn-primary" id="workspace-submit"></button></div>
    </form>`;
  const field = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const form = field<HTMLFormElement>("form");
  const name = field<HTMLInputElement>("#workspace-name");
  const select = field<HTMLSelectElement>("#workspace-template");
  const error = field<HTMLParagraphElement>(".workspace-error");
  const submit = field<HTMLButtonElement>("#workspace-submit");
  const metadata = field<HTMLFieldSetElement>("#semester-details");
  const title = field<HTMLInputElement>("#semester-title");
  const faculty = field<HTMLSelectElement>("#semester-faculty");
  for (const [id, label] of faculties) faculty.add(new Option(label, id));
  const today = new Date();
  field<HTMLInputElement>("#semester-year").value = String(today.getFullYear());
  field<HTMLInputElement>("#semester-date").value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  if (create) fillFromAbout(metadata, "tul-semester");
  let settings: WorkspaceSettings;
  let busy = false;
  let detailsStep = false;
  let createdPath: string | null = null;
  let titleEdited = false;
  title.oninput = () => { titleEdited = true; };
  const otherForms = new Map<string, HTMLFieldSetElement>();
  const otherTitlesEdited = new Set<string>();
  let otherForm: HTMLFieldSetElement | null = null;
  const todayIso = field<HTMLInputElement>("#semester-date").value;
  const loadOtherForm = () => {
    const kind = select.value;
    otherForm = null;
    const holder = field("#template-details");
    holder.replaceChildren();
    if (!templateFields[kind]) return;
    if (!otherForms.has(kind)) {
      const formFields = document.createElement("fieldset");
      formFields.className = "semester-fields";
      formFields.setAttribute("aria-label", templateHeadings[kind]);
      formFields.innerHTML = templateFields[kind];
      const formTitle = formFields.querySelector<HTMLInputElement>("#template-title")!;
      formTitle.oninput = () => { otherTitlesEdited.add(kind); };
      const year = formFields.querySelector<HTMLInputElement>("#thesis-year");
      if (year) year.value = String(today.getFullYear());
      const date = formFields.querySelector<HTMLInputElement>("#presentation-date");
      if (date) date.value = todayIso;
      if (create) fillFromAbout(formFields, kind);
      otherForms.set(kind, formFields);
    }
    otherForm = otherForms.get(kind)!;
    otherForm.disabled = true;
    holder.append(otherForm);
  };
  field("#workspace-title").textContent = create ? "Nový dokument" : "Nastavení pracovního prostoru";
  field(".workspace-intro").textContent = create ? "Vyberte název a šablonu. Nový projekt bude připravený pro psaní i lokální překlad." : "Vyberte, kde se budou zakládat nové dokumenty a kterou šablonu nabídneme jako první.";
  field(".workspace-name-label").hidden = !create;
  name.required = create;
  submit.textContent = create ? "Vytvořit dokument" : "Uložit nastavení";
  for (const starter of starters) select.add(new Option(starter.name, starter.id));
  field("#workspace-legacy").hidden = !legacy || !create;
  const update = () => {
    loadOtherForm();
    const semester = select.value === "tul-semester";
    const hasWizard = semester || !!templateFields[select.value];
    const folderName = name.value.trim();
    name.setCustomValidity(create ? folderNameError(folderName) : "");
    field("#workspace-name-hint").textContent = hasWizard ? "Pod tímto názvem najdete složku v počítači. Název na titulní straně můžete v dalším kroku změnit." : "Pod tímto názvem najdete složku dokumentu v počítači.";
    field("#workspace-template-label").textContent = create ? "Šablona dokumentu" : "Výchozí šablona";
    field("#workspace-directory").textContent = settings.documentsDir;
    field("#workspace-template-detail").textContent = starters.find(s => s.id === select.value)?.detail ?? "";
    // WORD-HINT-001: whether the new work can be written in Word mode, said before it is made.
    field("#workspace-template-word").textContent = !wordTemplate(select.value) ? "Píše se v LaTeX režimu. Word režim zatím neumí poster."
      : select.value === "tul-presentation" ? "Lze psát v režimu Word i LaTeX. Ve Wordu píšete nadpisy a text snímků, jejich vzhled ukáže náhled PDF." : "Lze psát v režimu Word i LaTeX.";
    field("#workspace-template-word").classList.toggle("yes", wordTemplate(select.value));
    const destination = `${settings.documentsDir.replace(/[\\/]+$/, "")}${settings.documentsDir.includes("\\") ? "\\" : "/"}${folderName || "název dokumentu"}`;
    field("#workspace-destination").textContent = create ? destination : settings.documentsDir;
    field("#workspace-where-label").textContent = create ? "Kam se uloží" : "Složka pro nové dokumenty";
    field("#workspace-where-hint").textContent = create
      ? `Vznikne nová složka „${folderName || "název dokumentu"}“ ve složce ${settings.documentsDir}. Zvolené umístění si aplikace zapamatuje pro další dokumenty.`
      : "Každý dokument vznikne ve vlastní podsložce. Toto nastavení platí pro celý počítač.";
    const contents = folderContents[select.value];
    field("#workspace-contents").hidden = !create || !contents;
    field("#workspace-contents ul").replaceChildren(...(contents ?? []).map(([what, why]) => {
      const item = document.createElement("li");
      const strong = document.createElement("strong"); strong.textContent = what;
      item.append(strong, ` – ${why}`);
      return item;
    }));
    field("#workspace-summary").hidden = !detailsStep;
    field("#workspace-summary").textContent = `${starters.find(s => s.id === select.value)?.name} · Složka: ${destination}`
      + (select.value === "tul-thesis" ? " · PDF zadání ze STAGu vložíte po vytvoření tlačítkem Údaje práce." : "");
    field(".workspace-project-step").hidden = detailsStep;
    metadata.hidden = !detailsStep || !semester;
    metadata.disabled = !detailsStep || !semester;
    field("#template-details").hidden = !detailsStep || semester;
    if (otherForm) otherForm.disabled = !detailsStep;
    field(".workspace-back").hidden = !detailsStep;
    field("#workspace-title").textContent = detailsStep ? semester ? "Údaje semestrální práce" : templateHeadings[select.value] : create ? "Nový dokument" : "Nastavení pracovního prostoru";
    field(".workspace-heading .tul-eyebrow").textContent = detailsStep ? "Nový dokument · krok 2 ze 2" : create && hasWizard ? "Nový dokument · krok 1 ze 2" : "Pracovní prostor";
    field(".workspace-intro").textContent = detailsStep ? "Údaje předvyplníme na titulní straně. Později je můžete upravit v dokumentu." : create ? "Vyberte název složky a šablonu nového dokumentu." : "Vyberte, kde se budou zakládat nové dokumenty a kterou šablonu nabídneme jako první.";
    submit.textContent = create ? hasWizard && !detailsStep ? "Pokračovat" : "Vytvořit dokument" : "Uložit nastavení";
  };
  const close = () => { if (!busy) dialog.close(); };
  field(".workspace-close").onclick = close;
  field(".workspace-cancel").onclick = close;
  field(".workspace-back").onclick = () => { detailsStep = false; error.hidden = true; update(); field(".workspace-scroll").scrollTop = 0; name.focus(); };
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  dialog.addEventListener("keydown", event => { event.stopPropagation(); });
  dialog.addEventListener("close", () => { activeDialog = null; dialog.remove(); });
  field("#workspace-source").onclick = () => { void openUrl("https://latex-tul.adamkabrt.chatgpt.site/templates"); };
  field("#workspace-legacy").onclick = () => { close(); void legacy?.(); };
  select.onchange = update;
  name.oninput = update;
  field("#workspace-choose").onclick = async () => {
    try {
      const picked = await open({ directory: true, multiple: false, title: "Složka pro nové dokumenty", defaultPath: settings.documentsDir });
      if (typeof picked === "string") { settings.documentsDir = picked; update(); }
    } catch (e) { error.textContent = String(e); error.hidden = false; }
  };
  const openCreated = async () => {
    busy = true;
    submit.disabled = true;
    submit.textContent = "Otevírám dokument…";
    field<HTMLButtonElement>(".workspace-cancel").disabled = true;
    field<HTMLButtonElement>(".workspace-close").disabled = true;
    try {
      const { openProject } = await import("./project");
      await openProject(createdPath!, { requireMain: true });
      busy = false;
      dialog.close();
      document.querySelector<HTMLElement>("#editor .cm-content[contenteditable=true]")?.focus();
      // A new document of a Word template opens straight in Word mode (when the host allows it); others stay in LaTeX mode.
      if (wordTemplate(select.value)) document.dispatchEvent(new CustomEvent("lab-open-word", { detail: createdPath }));
    } catch (openError) {
      busy = false;
      error.textContent = `Dokument je vytvořený ve složce ${createdPath}. Otevření se nepodařilo: ${String(openError)} Můžete jej zkusit otevřít znovu; nový dokument se už nevytváří.`;
      error.hidden = false;
      error.scrollIntoView({ block: "nearest" });
      field<HTMLButtonElement>(".workspace-back").hidden = true;
      const cancel = field<HTMLButtonElement>(".workspace-cancel");
      cancel.textContent = "Zavřít";
      cancel.disabled = false;
      field<HTMLButtonElement>(".workspace-close").disabled = false;
      submit.disabled = false;
      submit.textContent = "Zkusit otevřít znovu";
      submit.focus();
    }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    if (createdPath) { await openCreated(); return; }
    if (!form.reportValidity()) return;
    name.value = name.value.trim();
    if (create && (select.value === "tul-semester" || templateFields[select.value]) && !detailsStep) {
      if (select.value === "tul-semester") { if (!titleEdited) title.value = name.value.trim(); }
      else if (otherForm && !otherTitlesEdited.has(select.value)) otherForm.querySelector<HTMLInputElement>("#template-title")!.value = name.value.trim();
      detailsStep = true;
      error.hidden = true;
      update();
      field(".workspace-scroll").scrollTop = 0;
      (select.value === "tul-semester" ? faculty : otherForm?.querySelector<HTMLSelectElement>("#template-faculty"))?.focus();
      return;
    }
    const semesterDetails = detailsStep && select.value === "tul-semester" ? {
      faculty: faculty.value, title: title.value, authors: authorsFromLines(field<HTMLTextAreaElement>("#semester-authors").value),
      subject: field<HTMLInputElement>("#semester-subject").value, year: field<HTMLInputElement>("#semester-year").valueAsNumber,
      date: field<HTMLInputElement>("#semester-date").value, assignmentVersion: field<HTMLInputElement>("#semester-version").value,
    } : null;
    const templateDetails = detailsStep && otherForm ? readTemplateDetails(otherForm, select.value) : null;
    busy = true;
    error.hidden = true;
    // Freeze settings while creating the project; the name is passed as one folder name.
    for (const control of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement | HTMLSelectElement>("input,textarea,button,select")) control.disabled = true;
    submit.textContent = create ? "Vytvářím…" : "Ukládám…";
    try {
      settings.defaultTemplate = select.value;
      await invoke("write_workspace_settings", { settings });
      await refreshWorkspaceLabel();
      const path = create ? await invoke<string>("create_template_project", { name: name.value, templateId: select.value, semesterDetails, templateDetails }) : null;
      if (path) {
        createdPath = path;
        await openCreated();
      } else { busy = false; dialog.close(); }
    } catch (e) {
      busy = false;
      error.textContent = String(e);
      error.hidden = false;
      for (const control of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement | HTMLSelectElement>("input,textarea,button,select")) control.disabled = false;
      update();
      error.scrollIntoView({ block: "nearest" });
    }
  };
  try {
    settings = await invoke<WorkspaceSettings>("read_workspace_settings");
    // A template card of the start screen chooses its template; otherwise the default one.
    select.value = create && typeof template === "string" && starters.some(s => s.id === template) ? template : settings.defaultTemplate;
    if (!select.value) select.value = starters[0].id;
    update();
    document.body.append(dialog);
    dialog.showModal();
    (create ? name : field<HTMLButtonElement>("#workspace-choose")).focus();
  } catch (e) {
    activeDialog = null;
    dialog.remove();
    const label = document.getElementById("welcome-error");
    if (label) { label.textContent = String(e); label.hidden = false; }
  }
}
