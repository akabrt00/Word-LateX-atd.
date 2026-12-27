import { test } from "node:test";
import assert from "node:assert/strict";
import { abandonedComparison, abandonedStatus, compareVersions, compileError } from "../src/compile-flow.ts";

function setup() {
  const state = { busy: false, where: "A|main.tex", stopped: false, calls: [], statuses: [], details: [], shown: 0, saveError: null, compile: null, rendered: true };
  const steps = {
    begin: () => { if (state.busy) return false; state.busy = true; state.calls.push("begin"); return true; },
    end: () => { state.busy = false; state.calls.push("end"); },
    where: () => state.where,
    stopped: () => state.stopped,
    save: async () => { state.calls.push("save"); if (state.saveError) throw state.saveError; },
    compile: async () => { state.calls.push("compile"); return state.compile ? state.compile() : { ok: true, log: "", pdf: "build/diff/diff.pdf" }; },
    render: async (pdf, isCurrent) => { state.calls.push(`render ${pdf}`); return state.rendered && isCurrent(); },
    status: (text, kind = "") => state.statuses.push([text, kind]),
    details: text => state.details.push(text),
    show: () => state.shown++,
  };
  return { state, steps };
}

test("a comparison saves the open text before it reads the files (compile-7)", async () => {
  const { state, steps } = setup();
  assert.equal(await compareVersions(steps, "z 1. 12."), "shown");
  assert.deepEqual(state.calls, ["begin", "save", "compile", "render build/diff/diff.pdf", "end"]);
  assert.equal(state.shown, 1);
  assert.deepEqual(state.statuses.at(-1), ["", ""]);
});

test("a save that fails means no comparison and says why", async () => {
  const { state, steps } = setup();
  state.saveError = new Error("Soubor se mezitím změnil.");
  assert.equal(await compareVersions(steps, "A"), "unsaved");
  assert.ok(!state.calls.includes("compile"));
  assert.match(state.statuses.at(-1)[0], /nepodařilo uložit změny: Soubor se mezitím změnil\./);
  assert.equal(state.busy, false);
});

test("only one compile or comparison runs at a time (compile-11)", async () => {
  const { state, steps } = setup();
  let release;
  state.compile = () => new Promise(resolve => { release = resolve; });
  const first = compareVersions(steps, "A");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await compareVersions(steps, "B"), "busy");
  assert.equal(state.calls.filter(c => c === "compile").length, 1);
  release({ ok: true, log: "", pdf: "build/diff/diff.pdf" });
  assert.equal(await first, "shown");
  state.compile = null;
  assert.equal(await compareVersions(steps, "B"), "shown", "free again afterwards");
});

test("another project or main file during the comparison sets no banner", async () => {
  const { state, steps } = setup();
  state.compile = async () => { state.where = "B|main.tex"; return { ok: true, log: "", pdf: "build/diff/diff.pdf" }; };
  assert.equal(await compareVersions(steps, "A"), "left");
  assert.equal(state.shown, 0);
  assert.ok(!state.calls.some(c => c.startsWith("render")));
  assert.equal(state.statuses.at(-1)[1], "busy", "nothing is reported into the other project...");
  assert.equal(state.calls.at(-1), "end", "...but the Stop button and the guard are released");
});

test("a PDF that was not shown gets no banner", async () => {
  const { state, steps } = setup();
  state.rendered = false;
  assert.equal(await compareVersions(steps, "A"), "left");
  assert.equal(state.shown, 0);
});

test("Stop before the comparison started, a failed one and a stopped one", async () => {
  let { state, steps } = setup();
  state.stopped = true;
  assert.equal(await compareVersions(steps, "A"), "stopped");
  assert.ok(!state.calls.includes("compile"));
  ({ state, steps } = setup());
  state.compile = async () => ({ ok: false, log: "! LaTeX Error", pdf: null });
  assert.equal(await compareVersions(steps, "A"), "failed");
  assert.deepEqual(state.details, ["! LaTeX Error"]);
  ({ state, steps } = setup());
  state.compile = async () => { throw "Překlad byl zastaven."; };
  assert.equal(await compareVersions(steps, "A"), "stopped");
  assert.equal(state.details.length, 0);
});

test("errors of the compile in plain words (ux-a11y-8)", () => {
  assert.deepEqual(compileError("Chybí překladač LaTeXu. Nainstalujte Tectonic, TeX Live nebo MiKTeX a zkuste překlad znovu."),
    { text: "Chybí překladač LaTeXu. Nainstalujte Tectonic, TeX Live nebo MiKTeX a zkuste překlad znovu.", noTex: true, stopped: false });
  assert.equal(compileError(new Error("Šablona potřebuje biber.")).text, "Šablona potřebuje biber.");
  assert.equal(compileError("Překlad byl zastaven.").stopped, true);
});

test("a compile for a main file that was left meanwhile does not stay busy (compile-12)", () => {
  assert.match(abandonedStatus("Kompiluji dokument…", "semestralni-prace.tex", true, false), /semestralni-prace\.tex skončil/);
  assert.match(abandonedStatus("Ukládám změny před kompilací…", "main.tex", true, false), /Kompilovat/);
  assert.equal(abandonedStatus("Kompiluji dokument…", "main.tex", true, true), null);
  assert.equal(abandonedStatus("Kompiluji dokument…", "main.tex", false, false), null, "another project has its own status");
  assert.equal(abandonedStatus("Soubor otevřen", "main.tex", true, false), null);
});

test("a comparison for a main file that was left meanwhile does not stay busy", () => {
  assert.match(abandonedComparison("Porovnávám s verzí z 1. 12.…", true), /zvolte znovu/);
  assert.match(abandonedComparison("Ukládám změny před porovnáním…", true), /skončilo/);
  assert.equal(abandonedComparison("Porovnávám s verzí A…", false), null, "another project has its own status");
  assert.equal(abandonedComparison("Soubor otevřen", true), null);
});
