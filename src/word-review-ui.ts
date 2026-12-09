// WORD-REV-001: the buttons of the Revize tab and the comment dialog. What they change is done by hybrid-modes.ts.
import { profile } from "./profile";
import { el, modal, row } from "./word-insert";
import { checkNote, reviewId } from "./word-review";

export type ReviewHost = {
  comment: (name: string, note: string) => Promise<string | null>;
  resolve: (accept: boolean, comments: boolean) => string | null;
  acceptAll: () => { count: number; apply: () => string | null } | string;
  next: () => void;
  note: (message: string) => void;
  enabled: () => boolean;
  /** WORD-REV-002: tracked changes while writing, on (with the author's name) and off. */
  track: (name: string) => Promise<string | null>;
  trackOff: () => void;
  tracking: () => boolean;
};

/** WORD-REV-002: who writes the tracked changes, asked once when tracking is turned on. */
function trackDialog(host: ReviewHost) {
  const name = el("input", { id: "wv-track-name", value: lastName || profile.name, placeholder: "Jméno a příjmení" });
  name.setAttribute("aria-label", "Autor změn");
  const id = el("span", { className: "wi-sub", id: "wv-track-id" });
  const show = () => { id.textContent = `Zkratka v souboru: ${reviewId(name.value)}`; };
  name.oninput = show; show();
  modal("✎ Sledovat změny", el("div", {}, row("Autor", name, id),
    el("p", { className: "wi-sub", textContent: "Co napíšete, se uloží jako přidaný text, co smažete, jako smazaný (balíček changes). Obojí uvidí vedoucí v PDF a v kartě Revize to jde přijmout nebo odmítnout." })),
  "Zapnout", () => {
    if (!name.value.trim()) return "Napište své jméno.";
    lastName = name.value.trim();
    void host.track(lastName).then(message => { if (message) host.note(message); });
    return null;
  });
  name.focus();
}

/** Who writes the comment: the name from the profile, or the one typed last time in this window. */
let lastName = "";
function commentDialog(host: ReviewHost) {
  const name = el("input", { id: "wv-name", value: lastName || profile.name, placeholder: "Jméno a příjmení" });
  name.setAttribute("aria-label", "Autor komentáře");
  const id = el("span", { className: "wi-sub", id: "wv-id" });
  const text = el("textarea", { id: "wv-text", rows: 3 });
  text.setAttribute("aria-label", "Text komentáře");
  const show = () => { id.textContent = `Zkratka v souboru: ${reviewId(name.value)}`; };
  name.oninput = show; show();
  modal("💬 Nový komentář", el("div", {}, row("Autor", name, id), row("Text", text),
    el("p", { className: "wi-sub", textContent: "Komentář se uloží do zdroje (balíček changes) a ukáže se i v PDF. Vybraný text se zvýrazní." })),
  "Vložit", () => {
    const note = text.value.replace(/\s+/gu, " ").trim();
    const bad = checkNote(note);
    if (bad) return bad;
    lastName = name.value.trim();
    void host.comment(lastName, note).then(message => { if (message) host.note(message); });
    return null;
  });
  text.focus();
}

export function initWordReview(host: ReviewHost) {
  const byId = (id: string) => document.getElementById(id) as HTMLButtonElement | null;
  const comment = byId("wv-comment"), next = byId("wv-next"), resolve = byId("wv-resolve");
  const accept = byId("wv-accept"), reject = byId("wv-reject"), all = byId("wv-accept-all");
  if (!comment || !next || !resolve || !accept || !reject || !all) return;
  const say = (message: string | null) => { if (message) host.note(message); };
  comment.onclick = () => { if (host.enabled()) commentDialog(host); else host.note("Klikněte nejdříve do textu, ke kterému patří komentář."); };
  next.onclick = () => host.next();
  const track = byId("wv-track");
  if (track) track.onclick = () => { if (host.tracking()) host.trackOff(); else trackDialog(host); };
  resolve.onclick = () => say(host.resolve(true, true));
  accept.onclick = () => say(host.resolve(true, false));
  reject.onclick = () => say(host.resolve(false, false));
  all.onclick = () => {
    const plan = host.acceptAll();
    if (typeof plan === "string") { host.note(plan); return; }
    const words = plan.count === 1 ? "1 sledovanou změnu" : plan.count < 5 ? `${plan.count} sledované změny` : `${plan.count} sledovaných změn`;
    modal("✔✔ Přijmout vše v souboru", el("p", { textContent: `Přijme ${words} v tomto souboru. Komentáře zůstanou. Zpět vrátí Ctrl+Z.` }), "Přijmout vše", () => plan.apply());
  };
}
