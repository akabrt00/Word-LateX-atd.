// WORD-CHECK-001 step 2: the pure part of the "Kontrola před odevzdáním" panel. It gathers the paper's files
// through a read callback, turns a finding's offset into a line and column, groups and counts the findings and
// words the summary. No DOM and no app state here, so node tests run it as it is.
import { commentAt } from "./word-paper.ts";
import { paperParts, type CheckResult, type Finding, type PaperFile, type PdfState, type Severity } from "./thesis-check.ts";

export const SEVERITIES: readonly Severity[] = ["chyba", "upozornění", "informace"];
export const GROUP_TITLE: Record<Severity, string> = { chyba: "Chyby", upozornění: "Upozornění", informace: "Pro informaci" };

/** At most this many .tex files are read; a paper that includes itself in a loop stops here. */
const MAX_PARTS = 400;

/** Czech plural: 1 chyba, 2–4 chyby, 0 or 5+ chyb. */
export function plural(n: number, one: string, few: string, many: string): string {
  return n === 1 ? one : n >= 2 && n <= 4 ? few : many;
}

const COUNTED: Record<Severity, [string, string, string]> = {
  chyba: ["chyba", "chyby", "chyb"],
  upozornění: ["upozornění", "upozornění", "upozornění"],
  informace: ["informace", "informace", "informací"],
};

/** "2 chyby", "1 upozornění", "5 informací". */
export function counted(severity: Severity, n: number): string {
  const [one, few, many] = COUNTED[severity];
  return `${n} ${plural(n, one, few, many)}`;
}

export interface Group { severity: Severity; title: string; findings: Finding[]; }

/** The findings by severity, errors first; groups without findings are left out. Order inside a group is kept. */
export function groupFindings(findings: readonly Finding[]): Group[] {
  return SEVERITIES.map((severity) => ({ severity, title: GROUP_TITLE[severity], findings: findings.filter((f) => f.severity === severity) }))
    .filter((g) => g.findings.length > 0);
}

export function countBySeverity(findings: readonly Finding[]): Record<Severity, number> {
  const out: Record<Severity, number> = { chyba: 0, upozornění: 0, informace: 0 };
  for (const f of findings) out[f.severity]++;
  return out;
}

/** One line for the top of the panel (also read out by screen readers). */
export function summaryText(result: Pick<CheckResult, "findings">): string {
  const n = countBySeverity(result.findings);
  if (!n.chyba && !n.upozornění) return n.informace ? `Žádné chyby ani upozornění. ${counted("informace", n.informace)} pro přehled.` : "Žádné chyby ani upozornění.";
  return "Nalezeno: " + SEVERITIES.filter((s) => n[s]).map((s) => counted(s, n[s])).join(", ") + ".";
}

/** Line (from 1) and column (from 0) of an offset, with the editor's line breaks: CRLF, CR and LF. */
export function positionOf(text: string, offset: number): { line: number; col: number } {
  const end = Math.max(0, Math.min(offset, text.length));
  let line = 1, start = 0;
  for (let i = 0; i < end; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 13 && text.charCodeAt(i + 1) === 10) continue; // the LF that follows ends the line
    if (ch === 10 || ch === 13) { line++; start = i + 1; }
  }
  // An offset between CR and LF is the end of its line.
  const col = end - start - (end > start && text.charCodeAt(end - 1) === 13 ? 1 : 0);
  return { line, col };
}

/** positionOf for many offsets in one text: the line starts are found once, then each offset is a binary search.
 *  (A 700 kB .bib with hundreds of findings took seconds with positionOf for each.) */
export function positionsIn(text: string): (offset: number) => { line: number; col: number } {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 13 && text.charCodeAt(i + 1) === 10) continue;
    if (ch === 10 || ch === 13) starts.push(i + 1);
  }
  return (offset) => {
    const end = Math.max(0, Math.min(offset, text.length));
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= end) lo = mid; else hi = mid - 1; }
    const start = starts[lo];
    return { line: lo + 1, col: end - start - (end > start && text.charCodeAt(end - 1) === 13 ? 1 : 0) };
  };
}

/** Where a finding is, for the panel: the file in Word mode, the file and line in LaTeX mode; "" for the project. */
export function whereText(file: string, line: number, withLine: boolean): string {
  if (!file) return "";
  return withLine ? `${file}, řádek ${line}` : file;
}

/** What a click on a finding does in Word mode: open the dialog that fixes it, or go to its place. */
export function wordAction(finding: Pick<Finding, "file" | "code">): "details" | "sources" | "place" {
  if (finding.code === "ukazkove-udaje") return "details";
  if (/\.bib$/i.test(finding.file)) return "sources";
  return "place";
}

/** Whether a place is inside a LaTeX comment: Word mode does not show it, only the text around it. */
export function inComment(text: string, offset: number): boolean {
  let from = Math.max(0, Math.min(offset, text.length)), to = from;
  while (from > 0 && !/[\r\n]/.test(text[from - 1])) from--;
  while (to < text.length && !/[\r\n]/.test(text[to])) to++;
  const at = commentAt(text.slice(from, to));
  return at >= 0 && offset - from >= at;
}

/** The template id the wizard wrote into .tulwriter/project.json, or null. */
export function templateOf(json: string | null | undefined): string | null {
  if (!json) return null;
  try {
    const template = JSON.parse(json)?.template;
    return typeof template === "string" && /^[a-z0-9-]{1,40}$/.test(template) ? template : null;
  } catch { return null; }
}

/** The PDF state from the title bar's freshness badge: hidden means there is no PDF yet. */
export function pdfStateOf(shown: boolean, state: string | undefined): PdfState {
  if (!shown) return "missing";
  return state === "current" || state === "stale" ? state : "unknown";
}

/** Whether a project file may be a source list of the paper (not a build product or a hidden folder). */
const bibCandidate = (path: string) => /\.bib$/i.test(path) && !/^build\//i.test(path) && !path.split("/").some((seg) => seg.startsWith("."));

/**
 * The texts the check needs: the main file and every file it reaches through \input/\include (read in that order,
 * matched to the project's files without regard to letter case), and all .bib files of the project. A file that
 * cannot be read is left out; the check then says it was not checked or is missing.
 */
export async function gatherPaper(main: string, projectFiles: readonly string[], read: (rel: string) => Promise<string | null>): Promise<{ files: PaperFile[]; bibs: PaperFile[] }> {
  const byLower = new Map<string, string>();
  for (const path of projectFiles) if (!byLower.has(path.toLowerCase())) byLower.set(path.toLowerCase(), path);
  const files: PaperFile[] = [];
  const seen = new Set<string>();
  const queue = [main];
  while (queue.length && files.length < MAX_PARTS) {
    const wanted = queue.shift()!;
    const path = byLower.get(wanted.toLowerCase()) ?? (wanted === main ? main : undefined);
    if (!path || seen.has(path.toLowerCase())) continue;
    seen.add(path.toLowerCase());
    const text = await read(path);
    if (text === null) continue;
    files.push({ path, text });
    queue.push(...paperParts(text, main));
  }
  const bibs: PaperFile[] = [];
  for (const path of projectFiles.filter(bibCandidate)) {
    const text = await read(path);
    if (text !== null) bibs.push({ path, text });
  }
  return { files, bibs };
}

/** Whether the text in the editor still is the text that was checked (line endings aside). */
export function unchanged(checked: string, now: string): boolean {
  return checked === now || checked.replace(/\r\n?/g, "\n") === now.replace(/\r\n?/g, "\n");
}
