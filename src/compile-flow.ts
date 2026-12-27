// What a compile or a comparison of versions tells the user, and the order of its steps. Pure: no DOM, no Tauri,
// so it can be tested on its own (build.ts and revisions.ts supply the real steps).

/** The first words of the backend's message when there is no TeX at all (NO_TEX in lib.rs). */
export const NO_TEX = "Chybí překladač LaTeXu";
export const STOPPED = "Překlad byl zastaven.";

export interface CompileError { text: string; noTex: boolean; stopped: boolean }

export function compileError(error: unknown): CompileError {
  const text = String(error).replace(/^Error: /, "");
  return { text, noTex: text.startsWith(NO_TEX), stopped: text.includes(STOPPED) };
}

/** The busy texts of one compile; they must not outlive it. */
export const BUSY_TEXTS = ["Ukládám změny před kompilací…", "Kompiluji dokument…"];

/** The status after a compile whose result was dropped because another main file was opened meanwhile, or null to keep it. */
export function abandonedStatus(status: string, main: string, sameProject: boolean, sameMain: boolean): string | null {
  if (!sameProject || sameMain || !BUSY_TEXTS.includes(status)) return null;
  return `Překlad souboru ${main} skončil, ale mezitím jste otevřeli jiný hlavní soubor. Pro nový náhled zvolte Kompilovat.`;
}

/** The status after a comparison that ended as "left" in the same project (another main file was opened), or null to keep it. */
export function abandonedComparison(status: string, sameProject: boolean): string | null {
  if (!sameProject || !/^(Ukládám změny před porovnáním|Porovnávám s verzí )/.test(status)) return null;
  return "Porovnání verzí skončilo, ale mezitím jste otevřeli jiný soubor. Pro porovnání ho zvolte znovu.";
}

export interface CompareResult { ok: boolean; log: string; pdf: string | null }

export interface CompareSteps {
  /** False when a compile or another comparison runs: both use the build folder and the one Stop button. */
  begin(): boolean;
  end(): void;
  /** Root and main file now; a different value later means the user went elsewhere. */
  where(): string;
  stopped(): boolean;
  /** Writes the open editors to disk: the comparison reads the files, not the editors. */
  save(): Promise<void>;
  compile(): Promise<CompareResult>;
  /** True when the PDF was really shown (not superseded by another one or another project). */
  render(pdf: string, isCurrent: () => boolean): Promise<boolean>;
  status(text: string, kind?: "" | "busy" | "ok" | "err"): void;
  details(text: string): void;
  /** The banner "Změny od verze …" over the PDF that was just shown. */
  show(): void;
}

export type CompareOutcome = "busy" | "unsaved" | "stopped" | "failed" | "left" | "shown";

export async function compareVersions(steps: CompareSteps, label: string): Promise<CompareOutcome> {
  if (!steps.begin()) {
    steps.status("Počkejte, až doběhne právě spuštěný překlad, a porovnání zvolte znovu.");
    return "busy";
  }
  const place = steps.where();
  const here = () => steps.where() === place;
  try {
    steps.status("Ukládám změny před porovnáním…", "busy");
    try {
      await steps.save();
    } catch (error) {
      if (here()) steps.status(`Porovnání nezačalo, protože se nepodařilo uložit změny: ${compileError(error).text}`, "err");
      return "unsaved";
    }
    if (!here()) return "left";
    if (steps.stopped()) { steps.status("Porovnání verzí bylo zastaveno."); return "stopped"; }
    steps.status(`Porovnávám s verzí ${label}…`, "busy");
    const result = await steps.compile();
    if (!here()) return "left";
    if (!result.ok || !result.pdf) {
      steps.details(result.log);
      steps.status("PDF s vyznačenými změnami se nepodařilo přeložit. Důvod je dole v panelu.", "err");
      return "failed";
    }
    if (!(await steps.render(result.pdf, here)) || !here()) return "left";
    steps.show();
    steps.status("");
    return "shown";
  } catch (error) {
    if (!here()) return "left";
    const { text, stopped } = compileError(error);
    if (stopped) { steps.status("Porovnání verzí bylo zastaveno."); return "stopped"; }
    steps.details(text);
    steps.status(text.length > 160 ? text.slice(0, 157) + "…" : text, "err");
    return "failed";
  } finally {
    steps.end();
  }
}
