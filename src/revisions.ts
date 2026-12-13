// Revisions: the paper marked up against an earlier version (a git commit or a version saved in
// .scribe/history), compiled by latexdiff into build/diff/; and a letter answering the reviewers,
// with the changed text quoted from that PDF.
import { invoke } from "@tauri-apps/api/core";
import { $, baseName, mainFile, root, setStatus, showLog } from "./core";
import { openPalette, type PaletteItem } from "./palette";
import { openFile } from "./project";
import { pdfSelection, renderPdf } from "./preview";
import { refreshFiles } from "./sidebar";
import type { CompileResult } from "./types";
import { showStop } from "./build";

interface Commit { hash: string; subject: string; when: string }
interface Version { id: number; added: number; removed: number }

const paperPdf = () => `build/${baseName(mainFile).replace(/\.tex$/, "")}.pdf`;

async function compare(base: { git?: string; history?: number }, label: string) {
  setStatus(`Porovnávám s verzí ${label}…`, "busy");
  showStop(true);
  try {
    const result = await invoke<CompileResult>("compile_diff", { root, main: mainFile, base });
    if (!result.ok || !result.pdf) {
      showLog("Porovnání verzí – podrobnosti", result.log);
      setStatus("PDF s vyznačenými změnami se nepodařilo přeložit. Důvod je dole v panelu.", "err");
      return;
    }
    await renderPdf(result.pdf);
    $("pdf-diff-text").textContent = `Změny od verze ${label}: nový text modře, smazaný červeně.`;
    $("pdf-diff").hidden = false;
    setStatus("");
    // Word mode has no PDF beside the page: the marked-up PDF opens over the window, like after ▶ Kompilovat.
    document.dispatchEvent(new CustomEvent("word-show-pdf", { detail: "změny proti dřívější verzi" }));
  } catch (e) {
    const text = String(e);
    if (text.includes("Překlad byl zastaven")) { setStatus("Porovnání verzí bylo zastaveno.", ""); return; }
    showLog("Porovnání verzí – podrobnosti", text);
    setStatus(text.length > 160 ? text.slice(0, 157) + "…" : text, "err");
  } finally {
    showStop(false);
  }
}

/** Pick a commit or a saved version, and see the paper's changes since then. */
export async function compareWithVersion() {
  if (!root || !mainFile) return;
  const [commits, versions] = await Promise.all([
    invoke<Commit[]>("git_log", { root, limit: 60 }).catch(() => [] as Commit[]),
    invoke<Version[]>("history_list", { root, rel: mainFile }).catch(() => [] as Version[]),
  ]);
  const items: PaletteItem[] = [
    ...commits.map((c) => ({ label: c.subject, detail: `${c.hash} · ${c.when}`, hint: "git", run: () => compare({ git: c.hash }, `„${c.subject}“`) })),
    ...[...versions].sort((a, b) => b.id - a.id).map((v) => {
      const when = new Date(v.id * 1000).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
      return { label: `${baseName(mainFile)} uložený ${when}`, detail: `+${v.added} −${v.removed} řádků`, hint: "uloženo", run: () => compare({ history: v.id }, `z ${when}`) };
    }),
  ];
  openPalette({
    placeholder: "Porovnat práci s verzí…",
    empty: "Zatím tu není žádná uložená verze. Verze se zapisuje při každém uložení.",
    items,
  });
}

$("pdf-diff-back").addEventListener("click", () => {
  $("pdf-diff").hidden = true;
  document.dispatchEvent(new CustomEvent("word-hide-pdf"));
  renderPdf(paperPdf()).catch(() => setStatus("Práci znovu zobrazíte po překladu."));
});

// ---------- the response to the reviewers ----------
const RESPONSE = "response.tex";
const RESPONSE_TEMPLATE = String.raw`\documentclass[11pt]{article}
\usepackage[margin=2.5cm]{geometry}
\usepackage[T1]{fontenc}
\usepackage{xcolor}
\usepackage{parskip}

% A reviewer's comment, our reply, and the text as it now reads in the paper.
\newcommand{\reviewer}[1]{\section*{Reviewer #1}}
\newenvironment{comment}{\par\noindent\textbf{Comment.}\ \itshape}{\par}
\newenvironment{reply}{\par\noindent\textbf{Response.}\ }{\par\medskip}
\newcommand{\changed}[1]{\begin{quote}\color{blue!55!black}#1\end{quote}}

\begin{document}

\noindent Dear Editor,

\noindent We thank the reviewers for their careful reading. Below we answer each comment in
turn; text that changed in the manuscript is quoted in blue, with its page.

\reviewer{1}

\begin{comment}
The first comment.
\end{comment}
\begin{reply}
What we did about it.
\end{reply}

\end{document}
`;

/** Open the response letter, writing it from the template the first time. */
export async function responseLetter() {
  if (!root) return;
  const exists = await invoke<string>("read_file", { root, rel: RESPONSE }).then(() => true, () => false);
  if (!exists) {
    await invoke("write_file", { root, rel: RESPONSE, content: RESPONSE_TEMPLATE });
    await refreshFiles();
  }
  await openFile(RESPONSE);
}

/** The text selected in the PDF as a \changed{…} quote, ready to paste into the response. */
export async function quoteChange() {
  const sel = pdfSelection();
  if (!sel) {
    setStatus("Select the changed text in the PDF first");
    return;
  }
  const quote = `\\changed{${sel.text.replace(/[\\{}&%$#_]/g, (c) => `\\${c}`)} (p.~${sel.page})}`;
  await navigator.clipboard.writeText(quote).catch(() => {});
  setStatus("Copied as \\changed{…}. Paste it into the response.", "ok");
}
