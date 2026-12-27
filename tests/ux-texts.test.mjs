// ux-a11y-4, -6, -7, -9, -12: what the reader is told, in Czech and true.
import test from "node:test";
import assert from "node:assert/strict";
import { compileFailureHint, emptyOutlineText, importErrorText, installErrorText, readableError, templateCardTitle, templateTexts } from "../src/ux-texts.ts";
import { readFileSync } from "node:fs";
import { wordTemplate } from "../src/word-support.ts";

test("ux-a11y-4: a failed compile never claims the text is saved when it isn't, and hides error codes", () => {
  assert.doesNotMatch(compileFailureHint(1), /uložený\./);
  assert.match(compileFailureHint(2), /není uložený/);
  assert.doesNotMatch(compileFailureHint(0), /není uložený/);
  assert.equal(readableError("Kompilace se nezdařila: Error: Uložení main.tex bylo zastaveno. FILE_CONFLICT: main.tex"),
    "Kompilace se nezdařila: Uložení main.tex bylo zastaveno. main.tex");
  assert.equal(readableError("Error: PDF: chyba"), "PDF: chyba");
});

test("ux-a11y-6: a failed install of the compiler says why in Czech", () => {
  assert.equal(installErrorText("The download failed. Check the internet connection and try again."),
    "Překladač se nepodařilo stáhnout. Zkontrolujte připojení k internetu a zkuste to znovu.");
  assert.match(installErrorText("Error: Tectonic was downloaded but won't start: os error 5"), /^Překladač je stažený, ale nejde spustit\.$/);
  assert.match(installErrorText("curl: (6) Could not resolve host"), /^Překladač se nepodařilo nainstalovat\. .* Podrobnosti: curl: \(6\) Could not resolve host$/);
});

test("ux-a11y-7: import errors read in Czech; an unknown one keeps its text as a detail", () => {
  assert.equal(importErrorText("The zip is empty."), "Projekt se nepodařilo importovat. Archiv ZIP je prázdný.");
  assert.equal(importErrorText("This isn't a zip file."), "Projekt se nepodařilo importovat. Vybraný soubor není archiv ZIP.");
  assert.equal(importErrorText("ZIP obsahuje soubor mimo složku projektu."), "Projekt se nepodařilo importovat. ZIP obsahuje soubor mimo složku projektu.");
  assert.equal(importErrorText("git couldn't clone it: fatal"), "Projekt se nepodařilo importovat. Podrobnosti: git couldn't clone it: fatal");
});

test("ux-a11y-9: the empty Navigation pane points to the Nadpis 1 style in Word mode, without LaTeX", () => {
  assert.equal(emptyOutlineText("word", false), "Zatím tu nejsou žádné nadpisy. Vytvoříte je stylem Nadpis 1 na kartě Domů.");
  assert.doesNotMatch(emptyOutlineText("word", false), /\\|section/);
  assert.match(emptyOutlineText("latex", false), /\\section\{…\}/);
  assert.match(emptyOutlineText("word", true), /#/);
});

test("ux-a11y-12: a template card promises only the modes its template has", () => {
  for (const [id, name] of [["tul-thesis", "Závěrečná práce"], ["tul-semester", "Semestrální práce"], ["tul-presentation", "Prezentace"], ["tul-poster", "Poster"], ["blank", "Prázdný dokument"]]) {
    const title = templateCardTitle(name, wordTemplate(id));
    assert.doesNotMatch(title, /Hybrid/, id);
    assert.equal(/Word/.test(title), wordTemplate(id), id);
  }
});

test("ux-a11y-7: every template of \"Další šablony\" has a Czech name and description", () => {
  // templates.ts imports the app's core, so its names are read from the source
  const source = readFileSync(new URL("../src/templates.ts", import.meta.url), "utf8");
  const templates = [...source.matchAll(/^ {4}name: "([^"]+)",\r?\n {4}detail: "([^"]+)"/gm)].map(([, name, detail]) => ({ name, detail }));
  assert.ok(templates.length >= 7, String(templates.length));
  for (const template of templates) {
    const [name, detail] = templateTexts(template.name, template.detail);
    assert.notEqual(name, template.name, template.name);
    assert.match(name + detail, /[áčďéěíňóřšťúůýž]/i, template.name);
  }
  assert.deepEqual(templateTexts("Nová", "popis"), ["Nová", "popis"]);
});

test("ux-a11y-12: the start screen's cards say Word mode exactly where wordTemplate() allows it", () => {
  const source = readFileSync(new URL("../src/start-screen.ts", import.meta.url), "utf8");
  const cards = [...source.matchAll(/\{ id: "([^"]+)", name: "([^"]+)".*word: (true|false) \}/g)];
  assert.equal(cards.length, 5);
  for (const [, id, name, word] of cards) {
    assert.equal(word === "true", wordTemplate(id), id);
    assert.doesNotMatch(templateCardTitle(name, word === "true"), /Hybrid/, id);
  }
});
