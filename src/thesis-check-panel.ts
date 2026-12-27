import "./thesis-check.css";
import { NOTE, type CheckResult, type Finding } from "./thesis-check";
import { counted, groupFindings, positionsIn, SEVERITIES, countBySeverity, summaryText, whereText } from "./thesis-check-view";

// WORD-CHECK-001 step 2: the results panel of "Kontrola před odevzdáním". It shows the findings by severity and
// asks its owner to go to one; it never edits the document. The panel stays open beside the text (not modal), so
// a student can go through the findings one by one. Esc inside it closes it; arrows move between the findings.

export interface CheckRun {
  /** Project the check ran on; a click after another project was opened does nothing. */
  root: string;
  result: CheckResult;
  /** The exact texts that were checked, by file, to turn offsets into lines. */
  texts: Map<string, string>;
}

export interface RevealOutcome {
  note?: string;
  /** A further step the student may take (e.g. show the source text), as a button under the note. */
  action?: { label: string; run: () => void | Promise<void> };
}

export interface PanelHost {
  run(): Promise<CheckRun>;
  reveal(finding: Finding, at: { line: number; col: number }, run: CheckRun): Promise<RevealOutcome | void>;
  /** Whether line numbers mean something to the student (LaTeX mode). */
  showLines(): boolean;
}

export interface ThesisCheckPanel {
  element: HTMLElement;
  open(opener?: Element | null): Promise<void>;
  close(): void;
  /** Draws the last results again (the mode changed, so the places are told differently). */
  redraw(): void;
  readonly isOpen: boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** Whether an element is shown (offsetParent is null for fixed elements, so it is not used). */
const shown = (node: HTMLElement) => node.getClientRects().length > 0;

/** Findings and group headings that arrow keys move between. */
const STOPS = "summary, button.tc-item";

export function createThesisCheckPanel(host: PanelHost, parent: HTMLElement = document.body): ThesisCheckPanel {
  const panel = el("section", "tc-panel");
  panel.id = "thesis-check";
  panel.hidden = true;
  panel.tabIndex = -1;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-labelledby", "tc-title");
  panel.setAttribute("aria-describedby", "tc-summary");

  const head = el("header", "tc-head");
  const title = el("h2", "tc-title", "Kontrola před odevzdáním");
  title.id = "tc-title";
  const closeButton = el("button", "tc-close", "×");
  closeButton.type = "button";
  closeButton.setAttribute("aria-label", "Zavřít kontrolu");
  closeButton.title = "Zavřít (Esc)";
  head.append(title, closeButton);

  const summary = el("p", "tc-summary");
  summary.id = "tc-summary";
  summary.setAttribute("role", "status");
  const counts = el("ul", "tc-counts");
  counts.setAttribute("aria-label", "Počty nálezů");
  const body = el("div", "tc-body");
  const outcome = el("div", "tc-outcome");
  outcome.setAttribute("aria-live", "polite");
  outcome.hidden = true;

  const foot = el("footer", "tc-foot");
  const note = el("p", "tc-note", NOTE);
  const again = el("button", "tc-again", "Zkontrolovat znovu");
  again.type = "button";
  foot.append(note, again);
  panel.append(head, summary, counts, outcome, body, foot);
  parent.append(panel);

  let opener: HTMLElement | null = null;
  let last: CheckRun | null = null;
  let ticket = 0;

  function showOutcome(result: RevealOutcome | void) {
    outcome.replaceChildren();
    outcome.hidden = !result || (!result.note && !result.action);
    if (!result) return;
    if (result.note) outcome.append(el("p", "", result.note));
    if (result.action) {
      const { label, run } = result.action;
      const b = el("button", "tc-action", label);
      b.type = "button";
      b.onclick = () => { void run(); };
      outcome.append(b);
    }
  }

  function render(run: CheckRun) {
    const { findings } = run.result;
    summary.textContent = summaryText(run.result);
    const n = countBySeverity(findings);
    counts.replaceChildren(...SEVERITIES.map((severity) => {
      const li = el("li", "tc-count", counted(severity, n[severity]));
      li.dataset.severity = severity;
      return li;
    }));
    counts.hidden = false;
    const lines = host.showLines();
    const positions = new Map<string, (offset: number) => { line: number; col: number }>();
    const positionIn = (file: string, text: string) => {
      let find = positions.get(file);
      if (!find) positions.set(file, find = positionsIn(text));
      return find;
    };
    body.replaceChildren(...groupFindings(findings).map((group) => {
      const details = el("details", "tc-group");
      details.open = true;
      details.dataset.severity = group.severity;
      const heading = el("summary", "tc-group-title");
      heading.append(el("span", "tc-dot"), document.createTextNode(`${group.title} (${group.findings.length})`));
      const list = el("ul", "tc-list");
      for (const finding of group.findings) {
        const text = run.texts.get(finding.file);
        const at = text === undefined ? { line: 0, col: 0 } : positionIn(finding.file, text)(finding.offset);
        const where = whereText(finding.file, at.line, lines && text !== undefined);
        const jumpable = !!finding.file && text !== undefined;
        const item = jumpable ? el("button", "tc-item") : el("div", "tc-item tc-static");
        item.dataset.code = finding.code;
        item.append(el("span", "tc-msg", finding.message));
        if (finding.hint) item.append(el("span", "tc-hint", finding.hint));
        if (where) item.append(el("span", "tc-where", where));
        if (item instanceof HTMLButtonElement) {
          item.type = "button";
          item.title = "Přejít na místo v textu";
          item.onclick = async () => {
            if (run !== last) return;
            for (const other of body.querySelectorAll("[aria-current]")) other.removeAttribute("aria-current");
            item.setAttribute("aria-current", "true");
            showOutcome();
            try { showOutcome(await host.reveal(finding, at, run)); }
            catch (error) { showOutcome({ note: `Na místo se nepodařilo přejít: ${error instanceof Error ? error.message : String(error)}` }); }
          };
        }
        const li = el("li");
        li.append(item);
        list.append(li);
      }
      details.append(heading, list);
      return details;
    }));
    if (!findings.length) body.append(el("p", "tc-empty", "Kontrola nic nenašla."));
  }

  async function check(): Promise<void> {
    const mine = ++ticket;
    panel.setAttribute("aria-busy", "true");
    again.disabled = true;
    summary.textContent = "Kontroluji práci…";
    counts.hidden = true;
    showOutcome();
    body.replaceChildren();
    try {
      const run = await host.run();
      if (mine !== ticket) return;
      last = run;
      render(run);
    } catch (error) {
      if (mine !== ticket) return;
      last = null;
      summary.textContent = `Kontrolu se nepodařilo dokončit: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      if (mine === ticket) { panel.removeAttribute("aria-busy"); again.disabled = false; }
    }
  }

  async function open(from?: Element | null): Promise<void> {
    const active = from ?? document.activeElement;
    if (panel.hidden) opener = active instanceof HTMLElement && !panel.contains(active) ? active : null;
    panel.hidden = false;
    // The Word page makes room for the panel (thesis-check.css).
    document.documentElement.toggleAttribute("data-thesis-check", true);
    panel.focus({ preventScroll: true });
    await check();
    if (panel.hidden) return;
    // The first finding (or the button to check again) takes the focus, unless the student already moved it.
    if (document.activeElement === panel || !panel.contains(document.activeElement)) {
      (body.querySelector<HTMLElement>("button.tc-item") ?? again).focus({ preventScroll: true });
    }
  }

  function close(): void {
    if (panel.hidden) return;
    ticket++;
    panel.hidden = true;
    document.documentElement.toggleAttribute("data-thesis-check", false);
    const back = opener;
    opener = null;
    if (back?.isConnected && shown(back) && !(back as HTMLButtonElement).disabled) back.focus();
  }

  closeButton.onclick = close;
  again.onclick = () => { void check(); };
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const stops = [...panel.querySelectorAll<HTMLElement>(STOPS)].filter(shown);
    const at = stops.indexOf(document.activeElement as HTMLElement);
    if (at < 0 || !stops.length) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? stops.length - 1 : Math.max(0, Math.min(stops.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)));
    stops[next].focus();
  });

  function redraw(): void {
    if (panel.hidden || !last || panel.getAttribute("aria-busy")) return;
    const had = panel.contains(document.activeElement);
    render(last);
    showOutcome();
    if (had) (body.querySelector<HTMLElement>("button.tc-item") ?? again).focus({ preventScroll: true });
  }

  return { element: panel, open, close, redraw, get isOpen() { return !panel.hidden; } };
}
