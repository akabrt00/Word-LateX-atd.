import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { DocumentSession, type DocumentSnapshot } from "./document-session";
import { keepEndings } from "./line-endings";

export async function readDocument(root: string, rel: string) {
  const snapshot = await invoke<DocumentSnapshot>("read_document", { root, rel });
  let onDisk = snapshot.content; // the editor works with LF only: each line keeps the ending it has on disk
  const session: DocumentSession = new DocumentSession(snapshot, async (text, expectedRevision) => {
    const content = keepEndings(onDisk, text);
    const revision = await invoke<string>("save_document", { root, rel: session.rel, content, expectedRevision });
    onDisk = content;
    return revision;
  }, rel);
  return { ...snapshot, session };
}

/** Creates a text file, and only creates it: anything already there under that name is an error. */
export const createDocument = (root: string, rel: string, content: string) => invoke("create_document", { root, rel, content });

/** Changes a file that no editor holds. Only a file that is not there counts as empty: one that can't be read
 *  is left alone. `edit` gets the text with LF line ends and answers null when nothing is to change. */
export async function changeDocument(root: string, rel: string, exists: boolean, edit: (text: string) => string | null): Promise<boolean> {
  if (!exists) {
    const content = edit("");
    if (content === null) return false;
    await createDocument(root, rel, content);
    return true;
  }
  const { content, session } = await readDocument(root, rel).catch((e) => { throw new Error(`Soubor ${rel} nejde přečíst, zůstal beze změny. ${e}`); });
  const before = content.replace(/\r\n?/g, "\n"), after = edit(before);
  if (after === null || after === before) return false;
  await session.save(after);
  return true;
}

// Never offer an unchecked overwrite. Leaving this dialog keeps the local buffer intact.
export async function resolveFileConflict(error: unknown, rel: string, reload: () => Promise<void>) {
  if (!String(error).startsWith("FILE_CONFLICT:")) return;
  const yes = await ask(
    `${rel} byl změněn nebo odstraněn mimo tento editor. Uložení bylo zastaveno a vaše úpravy zůstávají v editoru.\n\nChcete načíst aktuální soubor z disku? Tím zahodíte své neuložené úpravy. Pokud je chcete zachovat, zvolte Ponechat moje úpravy a zkopírujte je před načtením.`,
    { title: "Soubor se změnil na disku", kind: "warning", okLabel: "Načíst z disku", cancelLabel: "Ponechat moje úpravy" });
  if (yes) await reload();
}

