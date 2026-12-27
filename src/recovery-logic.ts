// RECOVERY-001: decisions about a kept draft, free of the app so they can be tested alone.
import { sameText } from "./line-endings.ts";

export interface Draft { root: string; rel: string; revision: string; savedAt: number; content: string; }

/** What opening a file with a kept draft should do:
 *  `none` nothing kept · `same` the draft equals the file (drop it quietly) ·
 *  `offer` offer it back · `changed` offer it, but the file changed on disk since. */
export function draftOffer(draft: Draft | null, disk: string, revision: string): "none" | "same" | "offer" | "changed" {
  if (!draft) return "none";
  if (sameText(draft.content, disk)) return "same";
  return draft.revision === revision ? "offer" : "changed";
}

/** "dnes 14:32", "včera 9:05" or "8. 12. 2026 18:40", for a time in seconds since 1970. */
export function draftTime(savedAt: number, now = new Date()): string {
  const at = new Date(savedAt * 1000);
  const clock = `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days === 0) return `dnes ${clock}`;
  if (days === 1) return `včera ${clock}`;
  return `${at.getDate()}. ${at.getMonth() + 1}. ${at.getFullYear()} ${clock}`;
}

/** The sentence of the recovery bar. */
export function draftMessage(rel: string, savedAt: number, kind: "offer" | "changed", now = new Date()): string {
  const name = rel.slice(rel.lastIndexOf("/") + 1);
  const base = `V souboru ${name} zůstaly neuložené změny (${draftTime(savedAt, now)}). Aplikace se nejspíš ukončila bez uložení.`;
  return kind === "changed" ? `${base} Pozor: soubor se od té doby změnil i na disku.` : base;
}
