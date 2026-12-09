// WORD-DOCX-001: Soubor → Importovat z Wordu (.docx)… The host (docx_import.rs) converts the document into a new
// chapter file kapitoly/z-wordu.tex and its pictures (PNG/JPEG) into obrazky/; nothing existing is overwritten.
// Then the author decides whether the main file gets one line \input{…}: in the editor when it is open (Ctrl+Z
// takes it back), otherwise saved with the checked revision. The Word document itself is only read.
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { current, mainFile, root, setStatus } from "./core";
import { view } from "./editor";
import { openFile } from "./project";
import { refreshFiles } from "./sidebar";
import { openTabs } from "./tabs";
import { saveFile } from "./build";
import { el, modal } from "./word-insert";
import { inputEdit } from "./docx-insert";

type Counts = { paragraphs: number; headings: number; lists: number; tables: number; images: number; footnotes: number; comments: number };
type DocxImport = { rel: string; images: string[]; warnings: string[]; counts: Counts };

const problem = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error: /u, "");
const plural = (n: number, one: string, few: string, many: string) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;

export async function importDocx(): Promise<void> {
  const project = root;
  if (!project) { setStatus("Nejdřív otevřete práci, do které se má dokument vložit.", "err"); return; }
  const picked = await open({ title: "Importovat z Wordu", multiple: false, filters: [{ name: "Dokument Wordu", extensions: ["docx"] }] });
  if (typeof picked !== "string" || root !== project) return;
  setStatus("Převádím dokument Wordu…", "busy");
  let result: DocxImport;
  try { result = await invoke<DocxImport>("docx_import", { root: project, docx: picked }); }
  catch (e) { setStatus(`Import z Wordu se nepodařil: ${problem(e)}`, "err"); return; }
  await refreshFiles();
  setStatus(`Dokument převeden do ${result.rel}`, "ok");
  summary(project, result);
}

function summary(project: string, result: DocxImport) {
  const c = result.counts;
  const facts = [
    plural(c.headings, "nadpis", "nadpisy", "nadpisů"), plural(c.paragraphs, "odstavec", "odstavce", "odstavců"),
    plural(c.lists, "seznam", "seznamy", "seznamů"), plural(c.tables, "tabulka", "tabulky", "tabulek"),
    plural(c.images, "obrázek", "obrázky", "obrázků"), plural(c.footnotes, "poznámka", "poznámky", "poznámek"),
  ];
  const insert = el("input", { type: "checkbox", id: "docx-insert", checked: true });
  const body = el("div", { id: "docx-summary" },
    el("p", { textContent: `Nová kapitola: ${result.rel}` }),
    el("p", { className: "wi-sub", textContent: facts.join(" · ") }),
    ...(result.images.length ? [el("p", { className: "wi-sub", textContent: `Obrázky: ${result.images.join(", ")}` })] : []),
    ...(result.warnings.length ? [el("p", { textContent: "Zkontrolujte:" }), el("ul", { id: "docx-warnings" }, ...result.warnings.map(w => el("li", { textContent: w })))] : []),
    el("label", { className: "wi-check" }, insert, ` Vložit \\input{${result.rel.replace(/\.tex$/u, "")}} do ${mainFile}`),
    el("p", { className: "wi-sub", textContent: "Původní dokument Wordu se nemění. Převod je výchozí bod: nadpisy, citace a vzorce zkontrolujte v LaTeX režimu." }),
  );
  modal("Import z Wordu", body, "Hotovo", () => {
    if (insert.checked) void addInput(project, result.rel);
    return null;
  });
}

async function addInput(project: string, rel: string) {
  try {
    if (current !== mainFile && openTabs.includes(mainFile)) await openFile(mainFile);
    if (root !== project) return;
    if (current === mainFile) {
      const edit = inputEdit(view.state.doc.toString(), rel);
      if (typeof edit === "string") { setStatus(edit, "err"); return; }
      if (edit) {
        // Its own line, outside tracked changes: not a user "input" event, so track.ts never wraps it in \added
        // (an \input inside a mark breaks the build). Ctrl+Z still takes it back.
        view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, userEvent: "import.docx" });
        await saveFile();
      }
    } else {
      const file = await invoke<{ content: string; revision: string }>("read_document", { root: project, rel: mainFile });
      const edit = inputEdit(file.content, rel);
      if (typeof edit === "string") { setStatus(edit, "err"); return; }
      if (edit) await invoke("save_document", { root: project, rel: mainFile, content: file.content.slice(0, edit.from) + edit.insert + file.content.slice(edit.to), expectedRevision: file.revision });
    }
    setStatus(`Kapitola ${rel} je vložená do ${mainFile}. Překompilujte PDF.`, "ok");
  } catch (e) { setStatus(`Řádek \\input se nepodařilo vložit: ${problem(e)}`, "err"); }
}
