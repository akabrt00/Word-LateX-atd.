// WORD-START-003: the data behind the start screen, without DOM: the recent works (with the time they were opened and
// a star) and "O mně", the details a new work is filled in with. Both stay in this computer's localStorage.

type Store = Pick<Storage, "getItem" | "setItem">;

// ---------- recent works ----------
export type RecentEntry = { path: string; opened: number; pinned: boolean };
export const RECENT_KEY = "tulwriter.recent";
/** The list of earlier versions: paths only, newest first. */
export const OLD_RECENT_KEY = "scribe.recent";
/** How many works the list keeps; starred ones are never dropped. */
export const RECENT_MAX = 30;

const isEntry = (e: unknown): e is RecentEntry => !!e && typeof e === "object" && typeof (e as RecentEntry).path === "string" &&
  !!(e as RecentEntry).path && typeof (e as RecentEntry).opened === "number" && typeof (e as RecentEntry).pinned === "boolean";

/** The saved list; the first time, the paths of the older list (without a date). */
export function readRecent(store: Store): RecentEntry[] {
  const raw = store.getItem(RECENT_KEY);
  if (raw !== null) {
    // Once the new list exists, the older one is never read again (not even when the new one is broken).
    try { const saved = JSON.parse(raw); return Array.isArray(saved) ? unique(saved.filter(isEntry)) : []; } catch { return []; }
  }
  try {
    const old = JSON.parse(store.getItem(OLD_RECENT_KEY) ?? "[]");
    if (Array.isArray(old)) return unique(old.filter((p): p is string => typeof p === "string" && !!p).map(path => ({ path, opened: 0, pinned: false })));
  } catch {}
  return [];
}
const unique = (list: RecentEntry[]) => list.filter((e, i) => list.findIndex(o => o.path === e.path) === i);

/** At most RECENT_MAX works: the oldest unstarred ones (at the end) go when the list is full, starred ones stay. */
export function limitRecent(list: RecentEntry[]): RecentEntry[] {
  const pinned = list.filter(e => e.pinned).length;
  let room = Math.max(0, RECENT_MAX - pinned);
  return list.filter(e => e.pinned || room-- > 0);
}
export function writeRecent(store: Store, list: RecentEntry[]) {
  try { store.setItem(RECENT_KEY, JSON.stringify(limitRecent(unique(list)))); } catch {}
}
/** The work just opened goes first, with the time; its star stays. */
export function touchRecent(list: RecentEntry[], path: string, now: number): RecentEntry[] {
  const old = list.find(e => e.path === path);
  return [{ path, opened: now, pinned: old?.pinned ?? false }, ...list.filter(e => e.path !== path)];
}
/** The list in the order of `paths` (the older API: a list of paths), keeping what is known about each. */
export function recentFromPaths(list: RecentEntry[], paths: string[]): RecentEntry[] {
  return unique(paths.map(path => list.find(e => e.path === path) ?? { path, opened: 0, pinned: false }));
}
export function toggleStar(list: RecentEntry[], path: string): RecentEntry[] {
  return list.map(e => e.path === path ? { ...e, pinned: !e.pinned } : e);
}
/** What the list shows: all or only starred works, whose name or folder holds the query (case and accents ignored). */
export function shownRecent(list: RecentEntry[], query: string, onlyStarred: boolean): RecentEntry[] {
  const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const words = plain(query).split(/\s+/u).filter(Boolean);
  return list.filter(e => (!onlyStarred || e.pinned) && words.every(w => plain(e.path).includes(w)));
}
/** The name of the folder and the folder it is in. */
export function splitPath(path: string): { name: string; folder: string } {
  const clean = path.replace(/[\\/]+$/u, "");
  const at = Math.max(clean.lastIndexOf("\\"), clean.lastIndexOf("/"));
  return { name: clean.slice(at + 1) || clean, folder: at > 0 ? clean.slice(0, at) : "" };
}
const MONTHS = ["ledna", "února", "března", "dubna", "května", "června", "července", "srpna", "září", "října", "listopadu", "prosince"];
/** When a work was opened, as people say it: "dnes 14:05", "včera", "před 3 dny", "12. září", "12. září 2025". */
export function whenOpened(opened: number, now: number): string {
  if (!opened) return "";
  const day = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const days = Math.round((day(now) - day(opened)) / 86400000);
  const d = new Date(opened);
  if (days === 0) return `dnes ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (days === 1) return "včera";
  if (days > 1 && days < 7) return `před ${days} dny`;
  return `${d.getDate()}. ${MONTHS[d.getMonth()]}` + (d.getFullYear() !== new Date(now).getFullYear() ? ` ${d.getFullYear()}` : "");
}

// ---------- "O mně" ----------
export type AboutMe = {
  faculty: string; workType: "" | "BP" | "DP"; declaration: "" | "male" | "female";
  programmeCode: string; programme: string; programmeEn: string; supervisor: string; institute: string;
};
export const ABOUT_KEY = "tulwriter.aboutMe";
export const EMPTY_ABOUT: AboutMe = { faculty: "", workType: "", declaration: "", programmeCode: "", programme: "", programmeEn: "", supervisor: "", institute: "" };
const TEXTS = ["faculty", "programmeCode", "programme", "programmeEn", "supervisor", "institute"] as const;

export function readAbout(store: Store): AboutMe {
  const out = { ...EMPTY_ABOUT };
  try {
    const saved = JSON.parse(store.getItem(ABOUT_KEY) ?? "null");
    if (saved && typeof saved === "object") {
      for (const key of TEXTS) if (typeof saved[key] === "string") out[key] = saved[key].slice(0, 300);
      if (saved.workType === "BP" || saved.workType === "DP") out.workType = saved.workType;
      if (saved.declaration === "male" || saved.declaration === "female") out.declaration = saved.declaration;
    }
  } catch {}
  return out;
}
export function writeAbout(store: Store, about: AboutMe) {
  try { store.setItem(ABOUT_KEY, JSON.stringify(about)); } catch {}
}
/** The first name for "Dobrý den, …": the first word that is not a title ("Ing. Jan Novák" → "Jan"). */
export function firstName(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  return words.find(w => !w.includes(".") && w !== "et" && !/^(?:Ph|MBA|DiS)\b/u.test(w)) ?? "";
}
/** Whether anything is filled in (the name included). */
export const aboutFilled = (about: AboutMe, name: string) => !!name.trim() || Object.values(about).some(v => !!v);

/** What the second step of the wizard gets for a template: [field id, value]. Only filled values; the wizard puts
 *  them only into fields that are still empty (a select: only in a form just made). */
export function prefills(about: AboutMe, name: string, template: string): [string, string][] {
  const me = name.trim();
  const rows: [string, string][] = template === "tul-semester" ? [["semester-faculty", about.faculty], ["semester-authors", me]] :
    template === "tul-thesis" ? [["template-faculty", about.faculty], ["thesis-type", about.workType], ["thesis-author", me],
      ["thesis-supervisor", about.supervisor], ["thesis-declaration", about.declaration], ["thesis-programme-code", about.programmeCode],
      ["thesis-programme", about.programme], ["thesis-programme-en", about.programmeEn]] :
    template === "tul-presentation" ? [["template-faculty", about.faculty], ["template-authors", me], ["presentation-institute", about.institute]] :
    template === "tul-poster" ? [["template-faculty", about.faculty], ["template-authors", me], ["poster-department", about.institute]] : [];
  return rows.filter(([, value]) => !!value);
}
