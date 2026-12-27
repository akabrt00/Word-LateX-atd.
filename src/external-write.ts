// A command (a citation, a table, a figure) that changes a project file by itself: the editors holding that file
// save first and then show the result, so that neither loses the other's text.
import { current, dirty, root } from "./core";
import { changeDocument } from "./document-files";
import { documentProgress } from "./document-progress";
import { samePath } from "./paths";
import { listFiles, openFile, save } from "./project";
import { reloadSide, saveSide, sideFile } from "./split";

/** Applies `edit` to the file on disk. A missing file is created only with `create`: a table or a figure
 *  must not make a paper of its own. Answers whether anything changed. */
export async function changeFile(rel: string, edit: (text: string) => string | null, create = false): Promise<boolean> {
  if (!root) return false;
  const project = root;
  const listed = (await listFiles()).find((file) => samePath(file, rel));
  if (!listed && !create) throw new Error(`Soubor ${rel} v projektu není.`);
  const file = listed ?? rel;
  if (file === sideFile) await saveSide();
  if (file === current && dirty) await save();
  if (!(await changeDocument(project, file, listed !== undefined, edit))) return false;
  if (root !== project) return true;
  documentProgress.invalidate();
  await reloadSide(file);
  if (file === current) await openFile(file);
  return true;
}
