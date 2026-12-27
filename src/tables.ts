// Table editor: a LaTeX tabular as a grid. Put the cursor in a table and choose Edit Table (or
// Insert Table where there is none); edit cells, add or remove rows and columns, set each
// column's alignment, paste a block from a spreadsheet, then Apply writes the LaTeX back as one
// undoable edit.
import { EditorView } from "@codemirror/view";
import { setStatus } from "./core";
import { activeEditor, closeSide, showInSide } from "./split";
import { ALIGN, changeAlign, parseTable, removeSpecColumn, rowSpan, specColumns, tableAt, tableProblem, writeTable, type Table } from "./table-source";

// ---------- the grid ----------
function openGrid(editor: EditorView, from: number, table: Table) {
  const indent = /^[ \t]*/.exec(editor.state.doc.lineAt(from).text)?.[0] ?? "";
  const box = document.createElement("div");
  box.className = "table-editor";
  const bar = document.createElement("div");
  bar.className = "table-bar";
  const grid = document.createElement("div");
  grid.className = "table-grid";
  const foot = document.createElement("div");
  foot.className = "table-foot";
  box.append(bar, grid, foot);

  let focus = { r: 0, c: 0 };
  const width = () => Math.max(1, ...table.rows.map(rowSpan), specColumns(table.spec).length);

  const button = (label: string, title: string, run: () => void, cls = "btn") => {
    const b = document.createElement("button");
    b.className = cls;
    b.textContent = label;
    b.title = title;
    b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the cell focused
    b.onclick = run;
    return b;
  };

  const draw = () => {
    const w = width();
    for (const row of table.rows) while (rowSpan(row) < w) row.cells.push("");
    const cols = specColumns(table.spec);
    grid.style.gridTemplateColumns = `repeat(${w}, minmax(90px, 1fr))`;
    const frag = document.createDocumentFragment();
    // alignment row
    for (let c = 0; c < w; c++) {
      const select = document.createElement("select");
      select.className = "table-align";
      select.setAttribute("aria-label", `Column ${c + 1} alignment`);
      const kind = (cols[c] ?? "l")[0];
      if (!ALIGN.includes(kind)) {
        select.append(new Option(cols[c] ?? "l", kind));
        select.disabled = true;
      } else {
        for (const [v, label] of [["l", "Left"], ["c", "Centre"], ["r", "Right"]]) select.append(new Option(label, v));
        select.value = kind;
        select.onchange = () => { table.spec = changeAlign(table.spec, c, select.value); draw(); };
      }
      frag.appendChild(select);
    }
    table.rows.forEach((row, r) => {
      row.cells.forEach((value, c) => {
        const input = document.createElement("input");
        input.className = "table-cell" + (row.rules.length ? " ruled" : "");
        // An input drops line breaks, which would join two words.
        input.value = value.replace(/\s*\n\s*/g, " ");
        input.spellcheck = false;
        input.dataset.r = String(r);
        input.dataset.c = String(c);
        input.style.textAlign = { l: "left", c: "center", r: "right" }[(cols[c] ?? "l")[0]] ?? "left";
        input.oninput = () => { row.cells[c] = input.value; };
        input.onfocus = () => { focus = { r, c }; };
        input.onkeydown = (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (r === table.rows.length - 1) addRow();
            cell(r + 1, c)?.focus();
          } else if (e.key === "ArrowUp" && !e.altKey) { e.preventDefault(); cell(r - 1, c)?.focus(); }
          else if (e.key === "ArrowDown" && !e.altKey) { e.preventDefault(); cell(r + 1, c)?.focus(); }
        };
        // A block copied from a spreadsheet (tabs and newlines) fills the grid from this cell.
        input.onpaste = (e) => {
          const text = e.clipboardData?.getData("text/plain") ?? "";
          if (!/[\t\n]/.test(text.trim())) return;
          e.preventDefault();
          const block = text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
          block.forEach((line, dr) => {
            while (table.rows.length <= r + dr) table.rows.push({ rules: [], cells: [] });
            line.forEach((v, dc) => {
              const target = table.rows[r + dr].cells;
              while (target.length <= c + dc) target.push("");
              target[c + dc] = v.trim().replace(/([&%#_])/g, "\\$1");
            });
          });
          const w2 = width();
          const extra = w2 - specColumns(table.spec).length;
          if (extra > 0) table.spec += "l".repeat(extra);
          draw();
          cell(r, c)?.focus();
        };
        frag.appendChild(input);
      });
    });
    grid.replaceChildren(frag);
    foot.textContent = `${table.rows.length} rows × ${w} columns · Tab and Enter move between cells · paste a block from a spreadsheet into any cell`;
  };

  const cell = (r: number, c: number) => grid.querySelector<HTMLInputElement>(`.table-cell[data-r="${r}"][data-c="${c}"]`);
  const addRow = () => {
    table.rows.splice(focus.r + 1, 0, { rules: [], cells: Array(width()).fill("") });
    draw();
    cell(focus.r + 1, focus.c)?.focus();
  };
  const addColumn = () => {
    for (const row of table.rows) row.cells.splice(focus.c + 1, 0, "");
    table.spec += "l";
    draw();
    cell(focus.r, focus.c + 1)?.focus();
  };
  const removeRow = () => {
    if (table.rows.length <= 1) return;
    table.rows.splice(focus.r, 1);
    focus.r = Math.min(focus.r, table.rows.length - 1);
    draw();
    cell(focus.r, focus.c)?.focus();
  };
  const removeColumn = () => {
    if (width() <= 1) return;
    // In a row with \multicolumn the cells do not stand under their columns.
    const spec = table.rows.some((row) => row.cells.length !== rowSpan(row)) ? null : removeSpecColumn(table.spec, focus.c);
    if (spec === null) {
      setStatus("This column can't be removed here (merged cells or a *{n}{…} column type); edit it in the source", "err");
      return;
    }
    for (const row of table.rows) row.cells.splice(focus.c, 1);
    table.spec = spec;
    focus.c = Math.min(focus.c, width() - 1);
    draw();
    cell(focus.r, focus.c)?.focus();
  };
  const rule = () => {
    const row = table.rows[focus.r];
    row.rules = row.rules.length ? [] : ["\\hline"];
    draw();
    cell(focus.r, focus.c)?.focus();
  };
  const apply = (close: boolean) => {
    const text = writeTable(table, indent).replace(/^[ \t]*/, "");
    // Found again, so edits made elsewhere in the document since opening don't matter.
    const range = tableAt(editor.state.doc.toString(), from);
    if (!range) {
      setStatus("The table is no longer where it was", "err");
      return;
    }
    editor.dispatch({ changes: { from: range.from, to: range.to, insert: text }, userEvent: "input" });
    setStatus("Table updated", "ok");
    if (close) {
      closeSide();
      editor.focus();
    }
  };

  bar.append(
    button("+ Row", "Add a row below this one (Enter on the last row adds one too)", addRow),
    button("+ Column", "Add a column to the right of this one", addColumn),
    button("− Row", "Remove this row", removeRow),
    button("− Column", "Remove this column", removeColumn),
    button("Line above", "A line (\\hline) above this row, or none", rule),
    Object.assign(document.createElement("span"), { className: "table-gap" }),
    button("Apply", "Write the table back into the document", () => apply(false)),
    button("Done", "Write the table back and close", () => apply(true), "btn btn-primary"),
  );
  draw();
  showInSide("Table", box).then(() => cell(0, 0)?.focus());
}

/** Edit the table at the cursor; with none there, insert a new 3 × 3 table and edit that. */
export function editTable() {
  const editor = activeEditor();
  if (!editor || !editor.dom.dataset.path?.endsWith(".tex")) {
    setStatus("Put the cursor in a .tex file to edit or insert a table");
    return;
  }
  const pos = editor.state.selection.main.head;
  const doc = editor.state.doc.toString();
  let range = tableAt(doc, pos);
  if (!range) {
    const at = editor.state.doc.lineAt(pos);
    const indent = /^[ \t]*/.exec(at.text)![0];
    const fresh = `\\begin{table}[ht]\n${indent}  \\centering\n${indent}  \\begin{tabular}{lll}\n${indent}    \\hline\n${indent}    Name & Value & Unit \\\\\n${indent}    \\hline\n${indent}     &  &  \\\\\n${indent}    \\hline\n${indent}  \\end{tabular}\n${indent}  \\caption{}\n${indent}  \\label{tab:}\n${indent}\\end{table}\n`;
    const insertAt = at.text.trim() ? at.to : at.from;
    const text = (at.text.trim() ? "\n" + indent : "") + fresh;
    editor.dispatch({ changes: { from: insertAt, insert: text }, userEvent: "input" });
    const doc2 = editor.state.doc.toString();
    range = tableAt(doc2, doc2.indexOf("\\begin{tabular}", insertAt) + 1);
    if (!range) return;
  }
  const source = editor.state.sliceDoc(range.from, range.to);
  const table = parseTable(source);
  if (!table) {
    setStatus(tableProblem(source) ?? "Couldn't read this table");
    return;
  }
  openGrid(editor, range.from, table);
}
