// WORD-SLIDES-001: the TUL presentation in Word mode. Slides are read from the source (titles and text editable, the rest
// protected byte for byte), and slides are added, copied, deleted and moved as whole lines, each change checked against
// the whole file. The template's own main.tex and manual are read straight from the archive the wizard uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inflateRawSync} from 'node:zlib';
import {registerHooks} from 'node:module';
import {paperEdit,paperLook,readPaper,readRules} from '../src/word-paper.ts';
import {addBody,addSlide,canMove,deleteSlide,duplicateSlide,moveSlide,NEW_BODY,NEW_SLIDE,slideOfRun,slidesOf} from '../src/word-slides.ts';
import {encodeList,isSlides,overlayLabel,setImportedLists,setSlides} from '../src/word-lists.ts';
import {encodeGroup} from '../src/word-structure.ts';
import {setThesis} from '../src/word-headings.ts';
import {setPaper,wordSchema} from '../src/word-syntax.ts';
import {keepEndings} from '../src/line-endings.ts';
import {rulesKey} from '../src/word-files.ts';

// texindex.ts talks to Tauri and the app's core: here they are small stand-ins.
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/src/texindex.ts')) {
      const stub = {'@tauri-apps/api/core': 'export const invoke=async()=>{throw Error("no command");};',
        './core': 'export const NOTEBOOK_SOURCE=/^$/;export const root=null;export const VIEWABLE=/^$/;',
        './tikzsource': 'export const findPictures=()=>[];', './types': 'export const NotebookInfo=undefined;'}[specifier];
      if (stub !== undefined) return {url: 'data:text/javascript,' + encodeURIComponent(stub), shortCircuit: true};
    }
    return next(specifier, context);
  },
});
const {scanOutline} = await import('../src/texindex.ts');

/** Files of a ZIP archive (stored or deflated), read without any package. */
function unzip(buf, wanted) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  assert.ok(end >= 0, 'end of the central directory');
  const out = {};
  for (let i = 0, at = buf.readUInt32LE(end + 16); i < buf.readUInt16LE(end + 10); i++) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), name = buf.toString('utf8', at + 46, at + 46 + buf.readUInt16LE(at + 28));
    const local = buf.readUInt32LE(at + 42), start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (wanted.includes(name)) out[name] = (method === 8 ? inflateRawSync(buf.subarray(start, start + size)) : buf.subarray(start, start + size)).toString('utf8');
    at += 46 + buf.readUInt16LE(at + 28) + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return out;
}
const ZIP = unzip(readFileSync(new URL('../resources/templates/presentation-tul.zip', import.meta.url)), ['main.tex', 'manual-tulpresentaion.tex']);
const MAIN_DISK = ZIP['main.tex'], MAIN = MAIN_DISK.replace(/\r\n/g, '\n'), MANUAL = ZIP['manual-tulpresentaion.tex'].replace(/\r\n/g, '\n');

/** Word mode of a presentation as the window sets it up: a paper, headings from \section, slides on. */
const slides = run => { setThesis(false); setPaper(true); setImportedLists(true); setSlides(true); try { return run(); } finally { setPaper(false); setImportedLists(false); setSlides(false); } };
const wrap = (body, cls = 'tulpresentation') => `\\documentclass[aspect169]{${cls}}\n\\begin{document}\n${body}\n\\end{document}\n`;
const read = s => readPaper(s, []);
const looks = s => read(s).runs.map(r => (r.block.look ?? r.block.kind) + (r.model ? '*' : '') + (r.block.slide ? '^' : ''));
const body = s => looks(s).slice(1, -1).join(' | ');
const apply = (s, e) => { assert.equal(s.slice(e.from, e.to), e.expected); return s.slice(0, e.from) + e.insert + s.slice(e.to); };
const undo = (s, e) => s.slice(0, e.from) + e.expected + s.slice(e.from + e.insert.length);
const runOf = (s, test) => read(s).runs.findIndex(test);
/** The source after the n-th run gets the canonical text `next`, checked against the whole file. */
const edit = (s, n, next) => apply(s, paperEdit(s, [], read(s).runs[n].block, next, readRules(s, [])));
const titleRun = (s, k = 0) => read(s).runs.map((r, i) => [r, i]).filter(([r]) => r.block.look === 'slide:title')[k][1];
/** Blocks fit their places; between them only white space and comments. */
function exact(source) {
  let at = 0;
  for (const {block, model} of read(source).runs) {
    assert.ok(block.anchor.from >= at);
    assert.match(source.slice(at, block.anchor.from), /^(?:\s|\ufeff|%[^\n]*\n)*$/u);
    assert.equal(source.slice(block.anchor.from, block.anchor.to), block.text);
    if (model) { assert.equal(block.layout.pieces.join(''), block.text); if (!(block.look && !block.text)) assert.equal(encodeGroup(model), block.layout.n); }
    at = block.anchor.to;
  }
}

test('slides only in a presentation whose frames are not redefined; an article with a frame stays protected', () => slides(() => {
  assert.equal(readRules(MAIN, []).slides, true);
  assert.equal(readRules(wrap('x', 'beamer'), []).slides, true);
  assert.equal(readRules(wrap('x', 'article'), []).slides, false);
  assert.equal(readRules('\\documentclass{tulpresentation}\n\\renewcommand{\\frametitle}[1]{#1}\n\\begin{document}\n\\end{document}', []).slides, false);
  assert.equal(readRules('\\documentclass{tulpresentation}\n\\renewenvironment{frame}{}{}\n\\begin{document}\n\\end{document}', []).slides, false);
  assert.equal(readRules('% \\documentclass{tulpresentation}\n\\documentclass{article}\n\\begin{document}\n\\end{document}', []).slides, false);
  const frame = '\\begin{frame}{T}\nText\n\\end{frame}';
  for (const cls of ['article', 'tulthesis']) {
    const p = read(wrap(frame, cls));
    assert.ok(p.runs.every(r => !r.block.look?.startsWith('slide')), cls);
    assert.ok(p.runs.some(r => r.block.kind === 'opaque' && r.block.text === frame), cls);
  }
  // A chapter file of a presentation takes the class from the main file.
  assert.equal(readRules('Text.', [], wrap('\\input{a}')).slides, true);
  assert.notEqual(rulesKey(readRules(MAIN, [])), rulesKey(readRules(wrap('x', 'article'), [])));
}));

test("the template's main.tex: every word editable, the title and the list of the one slide", () => slides(() => {
  const p = read(MAIN);
  assert.equal(p.locked, null);
  assert.deepEqual([p.words, p.editable], [13, 13]);
  assert.equal(body(MAIN), 'opaque | slide:start | slide:title* | end | text*^ | slide:end | opaque');
  exact(MAIN);
  const [one] = slidesOf(MAIN, p.runs);
  assert.equal(MAIN.slice(one.from, one.to), '\\begin{frame}{Cíl práce}\n  \\begin{itemize}\n    \\item Toto je moje první vlastní věta.\n    \\item Zde stručně uvedu postup a výsledek.\n  \\end{itemize}\n\\end{frame}');
  assert.equal(p.runs[one.title].block.text, 'Cíl práce');
  assert.deepEqual(paperLook(p.runs[1].block), {kind: 'lock', label: 'Titulní snímek (vytváří šablona)', text: ''});
  assert.equal(paperLook(p.runs[one.first].block).kind, 'slide');
  assert.equal(paperLook(p.runs[one.last].block).kind, 'hidden');
  assert.equal(paperLook(p.runs[one.last + 1].block).label, 'Závěrečný snímek');
}));

test("the template's manual: most of its fragile slides open, nothing is lost", () => slides(() => {
  const p = read(MANUAL);
  assert.equal(p.locked, null);
  assert.ok(p.editable >= 200 && p.words >= 350, `${p.editable} of ${p.words}`);
  exact(MANUAL);
  const list = slidesOf(MANUAL, p.runs);
  assert.equal(list.length, 11);
  assert.ok(list.every(x => !x.raw));
  // \frametitle and \framesubtitle on their own lines are the title and subtitle; \section between slides is a heading.
  assert.deepEqual(list.slice(1, 3).map(x => p.runs[x.title].block.text), ['Práce s šablonou', 'Práce s šablonou']);
  assert.ok(p.runs.some(r => r.block.look === 'slide:subtitle' && r.block.text === 'Úvod'));
  assert.ok(p.runs.some(r => r.model && !r.block.slide && /^\\section\{Práce s šablonou\}/u.test(r.block.text)));
  // The \verb examples and verbatim stay protected inside the slides; no slide reaches over another.
  for (let i = 1; i < list.length; i++) assert.ok(list[i].from > list[i - 1].to);
}));

test('slide shapes: what opens, what stays closed as a whole and what is no slide at all', () => slides(() => {
  const cases = {
    'overlay items': ['\\begin{frame}{T}\n\\begin{itemize}\n\\item<1-> A\n\\item<2-> B\n\\end{itemize}\n\\end{frame}', 'slide:start | slide:title* | end | text*^ | slide:end'],
    'default overlay': ['\\begin{frame}[<+->][t]{T}\n\\begin{itemize}[<+->]\n\\item A\n\\end{itemize}\n\\end{frame}', 'slide:start | slide:title* | end | text*^ | slide:end'],
    'spec, label, subtitle, pause': ['\\begin{frame}<1-2>[label=x]{T}{S}\nText \\alert<2>{pozor} dál.\n\n\\pause\n\nKonec.\n\\end{frame}', 'slide:start | slide:title* | end | slide:subtitle* | end | text*^ | opaque^ | text*^ | slide:end'],
    'no title': ['\\begin{frame}\nText\n\\end{frame}', 'slide:start | text*^ | slide:end'],
    'empty': ['\\begin{frame}{T}\n\\end{frame}', 'slide:start | slide:title* | end | slide:end'],
    'empty title': ['\\begin{frame}{}\nText\n\\end{frame}', 'slide:start | slide:title* | end | text*^ | slide:end'],
    'frametitle after a comment': ['\\begin{frame}[fragile]\n  % c\n  \\frametitle{T}\\framesubtitle{S}\n{\\bf x} dál\n\\end{frame}', 'slide:start | slide:title* | end | slide:subtitle* | end | text*^ | slide:end'],
    'indented end, comment after it': ['  \\begin{frame}{T} % c\n  Text\n  \\end{frame} % konec', 'slide:start | slide:title* | end | text*^ | slide:end'],
    'fragile with \\end{frame} in verbatim': ['\\begin{frame}[fragile]{T}\n\\begin{verbatim}\n\\end{frame} % {\n\\end{verbatim}\nText\n\\end{frame}', 'slide:start | slide:title* | end | opaque^ | text*^ | slide:end'],
    'columns and block stay protected': ['\\begin{frame}{T}\n\\begin{columns}\n\\column{.5\\textwidth}\nA\n\\end{columns}\n\n\\begin{block}{B}\nText\n\\end{block}\n\\end{frame}', 'slide:start | slide:title* | end | opaque^ | opaque^ | slide:end'],
    'figure is an object': ['\\begin{frame}{T}\n\\begin{figure}\\centering\\includegraphics[width=.5\\textwidth]{obr/a.png}\\caption{X}\\end{figure}\n\\end{frame}', 'slide:start | slide:title* | end | object^ | slide:end'],
    'section inside stays protected': ['\\begin{frame}{T}\n\\section{X}\nText\n\\end{frame}', 'slide:start | slide:title* | end | opaque^ | slide:end'],
    'unknown option': ['\\begin{frame}[environment=foo]{T}\nText\n\\end{frame}', 'slide:raw'],
    'options after a title-less body bracket': ['\\begin{frame}\n[Text]\n\\end{frame}', 'slide:raw'],
    'body brace after the title': ['\\begin{frame}{T}\n{\\bf x} y\n\\end{frame}', 'slide:raw'],
    'text on the begin line': ['\\begin{frame}{T} Text\n\\end{frame}', 'slide:raw'],
    'text before frametitle': ['\\begin{frame} x\n  \\frametitle{T}\nDál\n\\end{frame}', 'slide:raw'],
    'frametitle later': ['\\begin{frame}\nText\n\\frametitle{T}\nDál\n\\end{frame}', 'slide:raw'],
    'frametitle with a spec': ['\\begin{frame}\n\\frametitle<1>{T}\nDál\n\\end{frame}', 'slide:raw'],
    'title over two lines': ['\\begin{frame}{Dlouhý\n název}\nText\n\\end{frame}', 'slide:raw'],
    'line break in the title': ['\\begin{frame}{A\\\\ B}\nText\n\\end{frame}', 'slide:raw'],
    'options in the wrong order': ['\\begin{frame}[t][<+->]{T}\nText\n\\end{frame}', 'slide:raw'],
    'unguarded < in an item': ['\\begin{frame}{T}\n\\begin{itemize}\n\\item <5 stupňů\n\\end{itemize}\n\\end{frame}', 'slide:start | slide:title* | end | opaque^ | slide:end'],
    'one-line frame': ['\\begin{frame}{T} Text \\end{frame}', 'slide:raw'],
    'text after the end': ['\\begin{frame}{T}\nText\n\\end{frame} a dál', 'opaque'],
    'frame in a group': ['{\n\\setbeamercolor{background canvas}{bg=black}\n\\begin{frame}{T}\nText\n\\end{frame}\n}', 'opaque'],
    'old \\frame command': ['\\frame{\\frametitle{T} Text}', 'opaque'],
    'frame inside center': ['\\begin{center}\n\\begin{frame}{T}\nText\n\\end{frame}\n\\end{center}', 'env:Na střed | opaque | end'],
  };
  for (const [name, [source, expected]] of Object.entries(cases)) {
    const s = wrap(source);
    assert.equal(body(s), expected, name);
    exact(s);
  }
  // A protected slide on its own lines is still one slide; one that is not, is not.
  assert.equal(slidesOf(wrap(cases['unknown option'][0]), read(wrap(cases['unknown option'][0])).runs).length, 1);
  assert.equal(slidesOf(wrap(cases['one-line frame'][0]), read(wrap(cases['one-line frame'][0])).runs).length, 1);
  assert.equal(slidesOf(wrap(cases['text after the end'][0]), read(wrap(cases['text after the end'][0])).runs).length, 0);
  assert.equal(paperLook(read(wrap(cases['unknown option'][0])).runs[1].block).label, 'Snímek – jen LaTeX');
  const pause = read(wrap(cases['spec, label, subtitle, pause'][0])).runs.find(r => r.block.text === '\\pause');
  assert.equal(paperLook(pause.block).label, 'Pokračovat po kliknutí');
  assert.equal(paperLook(read(wrap(cases['columns and block stay protected'][0])).runs[4].block).label, 'Sloupce');
  assert.equal(paperLook(read(wrap(cases['columns and block stay protected'][0])).runs[5].block).label, 'Blok');
  // \alert<2>{…} is one protected piece inside the sentence.
  const sentence = read(wrap(cases['spec, label, subtitle, pause'][0])).runs.find(r => r.model && r.block.slide);
  assert.equal(sentence.model.firstChild.child(1).attrs.source, '\\alert<2>{pozor}');
}));

test('titles: typed into, emptied and typed again; never a second line', () => slides(() => {
  const n = titleRun(MAIN);
  assert.equal(edit(MAIN, n, 'Cíl a metody 50 \\% \\& \\_'), MAIN.replace('{Cíl práce}', '{Cíl a metody 50 \\% \\& \\_}'));
  const empty = edit(MAIN, n, '');
  assert.equal(empty, MAIN.replace('{Cíl práce}', '{}'));
  assert.equal(read(empty).runs[n].block.look, 'slide:title');
  assert.equal(edit(empty, n, 'Nový'), MAIN.replace('{Cíl práce}', '{Nový}'));
  assert.equal(edit(MAIN, n, '\\textbf{Cíl} práce'), MAIN.replace('{Cíl práce}', '{\\textbf{Cíl} práce}'));
  for (const bad of ['a\n\nb', 'a\\newline b', 'a\\\\ b', '\\begin{itemize}\n    \\item a\n\\end{itemize}', '\\section{X}'])
    assert.throws(() => edit(MAIN, n, bad), /nejde bezpečně zapsat/u, JSON.stringify(bad));
  // The subtitle of the manual is a line of its own as well.
  const sub = runOf(MANUAL, r => r.block.look === 'slide:subtitle');
  assert.equal(edit(MANUAL, sub, 'Začátek'), MANUAL.replace('\\framesubtitle{Úvod}', '\\framesubtitle{Začátek}'));
}));

test('the body: items, overlay labels, the < guard, no headings, nothing breaks out of the slide', () => slides(() => {
  const n = runOf(MAIN, r => r.model && r.block.slide), list = read(MAIN).runs[n].block.layout.n;
  // A new item keeps the indentation of the author's list (the \end{itemize} keeps its own).
  const more = edit(MAIN, n, list.replace('\n\\end', '\n    \\item Třetí\n\\end'));
  assert.equal(more, MAIN.replace('výsledek.\n  \\end{itemize}', 'výsledek.\n    \\item Třetí\n  \\end{itemize}'));
  assert.equal(edit(more, n, list), MAIN, 'and the item deleted again');
  // "<" typed at the start of an item is written behind {} (beamer would read it as an overlay spec).
  const item = wordSchema.nodes.list_item.create(null, [wordSchema.nodes.paragraph.create(null, [wordSchema.text('<5 °C')])]);
  const typed = list.replace('\\item Toto', '\\item {}<5 °C Toto');
  assert.equal(encodeList(wordSchema.nodes.bullet_list.create(null, [item])), '\\begin{itemize}\n    \\item {}<5 °C\n\\end{itemize}');
  assert.equal(edit(MAIN, n, typed), MAIN.replace('\\item Toto', '\\item {}<5 °C Toto'));
  assert.throws(() => edit(MAIN, n, list.replace('\\item Toto', '\\item <5 °C Toto')));
  const labelled = wordSchema.nodes.list_item.create({label: '<2->'}, [wordSchema.nodes.paragraph.create(null, [wordSchema.text('[x] a')])]);
  assert.equal(encodeList(wordSchema.nodes.bullet_list.create(null, [labelled])), '\\begin{itemize}\n    \\item<2-> {}[x] a\n\\end{itemize}');
  setSlides(false);
  assert.equal(isSlides(), false);
  assert.equal(encodeList(wordSchema.nodes.bullet_list.create(null, [item])), '\\begin{itemize}\n    \\item <5 °C\n\\end{itemize}', 'only in a presentation');
  setSlides(true);
  // \item<2-> keeps its spec as the label of the item; the text stays editable.
  const overlay = wrap('\\begin{frame}{T}\n  \\begin{itemize}\n    \\item<1-> První\n    \\item<2-> Druhá\n  \\end{itemize}\n\\end{frame}');
  const k = runOf(overlay, r => r.model && r.block.slide), items = read(overlay).runs[k];
  assert.deepEqual([...Array(items.model.firstChild.childCount).keys()].map(i => items.model.firstChild.child(i).attrs.label), ['<1->', '<2->']);
  assert.equal(edit(overlay, k, items.block.layout.n.replace('Druhá', 'Druhá věta')), overlay.replace('Druhá', 'Druhá věta'));
  assert.deepEqual(['<1->', '<3>', '<2-4>', '<+->', '<.->', '<alert@2>', '[x]', null].map(overlayLabel),
    ['Od 1. kroku', 'Jen v kroku 3', 'V krocích 2–4', 'Postupně po kliknutí', 'Postupně po kliknutí', 'Ukáže se jen v některém kroku', null, null]);
  for (const bad of ['\\item<2->[x] A', '\\item<2-> [x] A', '\\item[x]<2> A'])
    assert.ok(!read(wrap(`\\begin{frame}{T}\n\\begin{itemize}\n${bad}\n\\end{itemize}\n\\end{frame}`)).runs.some(r => r.model && r.block.slide), bad);
  // Comments and tracked changes break a frame when compiled: refused with a reason, in the body and in the title.
  assert.throws(() => edit(MAIN, n, list.replace('Toto je', '\\highlight[comment={Ověřit}]{Toto} je')), /komentáře ani sledovat změny/u);
  assert.throws(() => edit(MAIN, n, list.replace('Toto je', '\\added[id=a]{Nové }Toto je')), /komentáře ani sledovat změny/u);
  assert.throws(() => edit(MAIN, titleRun(MAIN), '\\highlight[comment={x}]{Cíl} práce'), /komentáře ani sledovat změny/u);
  const reviewed = wrap('\\begin{frame}{T}\nText \\added[id=a]{nový} dál.\n\\end{frame}'), r = runOf(reviewed, x => x.model && x.block.slide);
  assert.equal(read(reviewed).runs[r].model.firstChild.child(1).type.name, 'raw', 'an existing one is kept as it is written');
  assert.equal(edit(reviewed, r, read(reviewed).runs[r].block.layout.n.replace('Text', 'Text a')), reviewed.replace('Text', 'Text a'));
  // A heading typed into a slide is refused (read without the file around it, it would look like one).
  assert.throws(() => edit(MAIN, n, list + '\n\n\\section{X}'));
  assert.throws(() => edit(MAIN, n, list + '\n\n\\subsection{X}'));
  // A paragraph after the list, and back to a list.
  const para = edit(MAIN, n, list + '\n\nText pod seznamem.');
  assert.match(para, /\\end\{itemize\}\n\nText pod seznamem\.\n\\end\{frame\}/u);
  // Text that spells \end{frame} stays text.
  const spelled = edit(MAIN, n, list.replace('Toto', '\\textbackslash{}end\\{frame\\} Toto'));
  assert.equal(slidesOf(spelled, read(spelled).runs).length, 1);
  // Deleting the words before a group would make the group the subtitle right after the title line: the change is
  // written only with a blank line in between, where beamer stops looking for a subtitle.
  const group = wrap('\\begin{frame}{T}\nSlovo {\\bf x} y\n\\end{frame}'), g = runOf(group, r => r.model && r.block.slide);
  const ungrouped = edit(group, g, read(group).runs[g].block.layout.n.replace('Slovo ', ''));
  assert.equal(ungrouped, group.replace('{T}\nSlovo {', '{T}\n\n{'));
  assert.equal(body(ungrouped), 'slide:start | slide:title* | end | text*^ | slide:end');
  // A heading between slides stays a heading of the presentation.
  const between = wrap('\\section{Úvod}\n\n\\begin{frame}{T}\nText\n\\end{frame}'), h = runOf(between, r => r.model && !r.block.slide);
  assert.equal(edit(between, h, '\\section{Úvod a cíl}'), between.replace('{Úvod}', '{Úvod a cíl}'));
}));

const DECK = MAIN.replace('\n\\TULendframe', '\n% poznámka\n\n\\section{Výsledky}\n\\begin{frame}[fragile]{B}\n  \\verb|x|\n\\end{frame} % konec B\n\n\\begin{frame}{C}\n  Text C.\n\\end{frame}\n\n\\begin{frame}[environment=x]{D}\nD\n\\end{frame}\n\n\\TULendframe');
const listOf = s => slidesOf(s, read(s).runs);
const firstLines = s => listOf(s).map(x => s.slice(x.from, x.to).split('\n')[0]);

test('slide operations: add, copy, delete and move, each one change that undoes by its inverse', () => slides(() => {
  assert.deepEqual(firstLines(DECK), ['\\begin{frame}{Cíl práce}', '\\begin{frame}[fragile]{B}', '\\begin{frame}{C}', '\\begin{frame}[environment=x]{D}']);
  const s = listOf(DECK);
  assert.deepEqual([canMove(s, 0, -1), canMove(s, 0, 1), canMove(s, 1, -1), canMove(s, 1, 1), canMove(s, 3, 1)], [false, false, false, true, false]);
  assert.equal(slideOfRun(s, s[2].first + 1), 2);
  const check = (source, e, lines) => {
    const out = apply(source, e);
    assert.deepEqual(firstLines(out), lines);
    assert.equal(undo(out, e), source, 'the inverse change gives the file back');
    exact(out);
    return out;
  };
  // Add after the first slide: the caret lands in the new title.
  let e = addSlide(DECK, [], 0);
  let out = check(DECK, e, ['\\begin{frame}{Cíl práce}', '\\begin{frame}{Nový snímek}', '\\begin{frame}[fragile]{B}', '\\begin{frame}{C}', '\\begin{frame}[environment=x]{D}']);
  assert.equal(out.slice(e.caret, e.caret + 11), 'Nový snímek');
  assert.ok(out.includes('\\end{frame}\n\n' + NEW_SLIDE + '\n\n% poznámka'));
  // The empty item of a new slide takes the first words.
  const item = runOf(out, r => r.model && r.block.slide && r.block.text.includes('\\item\n'));
  const typed = edit(out, item, read(out).runs[item].block.layout.n.replace('\\item', '\\item Nové'));
  assert.ok(typed.includes('  \\begin{itemize}\n    \\item Nové\n  \\end{itemize}'));
  // Before the first slide (never above the title slide of the template), and after the last one.
  e = addSlide(DECK, [], -1);
  out = check(DECK, e, ['\\begin{frame}{Nový snímek}', ...firstLines(DECK)]);
  assert.ok(out.includes('\\TULtitleframe\n\n' + NEW_SLIDE + '\n\n\\begin{frame}{Cíl práce}'));
  check(DECK, addSlide(DECK, [], 3), [...firstLines(DECK), '\\begin{frame}{Nový snímek}']);
  // Copy: right after it; a protected slide too.
  e = duplicateSlide(DECK, [], 2);
  out = check(DECK, e, ['\\begin{frame}{Cíl práce}', '\\begin{frame}[fragile]{B}', '\\begin{frame}{C}', '\\begin{frame}{C}', '\\begin{frame}[environment=x]{D}']);
  assert.equal(out.slice(e.caret, e.caret + 1), 'C');
  check(DECK, duplicateSlide(DECK, [], 3), [...firstLines(DECK), '\\begin{frame}[environment=x]{D}']);
  // Copy then delete the copy is the original file.
  assert.equal(apply(out, deleteSlide(out, [], 3)), DECK);
  // Delete keeps the comment after the slide and the heading before the next one.
  out = check(DECK, deleteSlide(DECK, [], 0), ['\\begin{frame}[fragile]{B}', '\\begin{frame}{C}', '\\begin{frame}[environment=x]{D}']);
  assert.ok(out.includes('\\TULtitleframe\n\n% poznámka\n\n\\section{Výsledky}'));
  // Move: the two slides change places, the comment after B goes with it, the gap between them stays.
  e = moveSlide(DECK, [], 2, -1);
  out = check(DECK, e, ['\\begin{frame}{Cíl práce}', '\\begin{frame}{C}', '\\begin{frame}[fragile]{B}', '\\begin{frame}[environment=x]{D}']);
  assert.ok(out.includes('\\section{Výsledky}\n\\begin{frame}{C}\n  Text C.\n\\end{frame}\n\n\\begin{frame}[fragile]{B}\n  \\verb|x|\n\\end{frame} % konec B\n\n\\begin{frame}[environment'));
  assert.equal(out.slice(e.caret, e.caret + 1), 'C');
  assert.equal(apply(out, moveSlide(out, [], 1, 1)), DECK, 'there and back');
  e = moveSlide(DECK, [], 2, 1);
  out = check(DECK, e, ['\\begin{frame}{Cíl práce}', '\\begin{frame}[fragile]{B}', '\\begin{frame}[environment=x]{D}', '\\begin{frame}{C}']);
  assert.equal(out.slice(e.caret, e.caret + 1), 'C');
  // Refused, with a reason: over a heading, above the first slide, below the last one, a copy of a labelled slide.
  assert.throws(() => moveSlide(DECK, [], 1, -1), /nadpis oddílu/u);
  assert.throws(() => moveSlide(DECK, [], 0, -1), /Výš/u);
  assert.throws(() => moveSlide(DECK, [], 3, 1), /Níž/u);
  const labelled = wrap('\\begin{frame}[label=uvod]{T}\nText\n\\end{frame}');
  assert.throws(() => duplicateSlide(labelled, [], 0), /návěští/u);
  assert.throws(() => duplicateSlide(wrap('\\begin{frame}{T}\nText\\label{x}\n\\end{frame}'), [], 0), /návěští/u);
  // A frame in a group is no slide: a slide does not step over it.
  const grouped = wrap('\\begin{frame}{A}\nA\n\\end{frame}\n\n{\n\\begin{frame}{G}\nG\n\\end{frame}\n}\n\n\\begin{frame}{B}\nB\n\\end{frame}');
  assert.equal(listOf(grouped).length, 2);
  assert.throws(() => moveSlide(grouped, [], 0, 1), /jiný obsah/u);
  // Without any slide, a new one goes before the closing slide of the template, or before the end of the document.
  const none = apply(MAIN, deleteSlide(MAIN, [], 0));
  assert.ok(apply(none, addSlide(none, [], -1)).includes('\\TULtitleframe\n\n' + NEW_SLIDE + '\n\n\\TULendframe'));
  const bare = wrap('Text.');
  assert.ok(apply(bare, addSlide(bare, [], -1)).endsWith('Text.\n' + NEW_SLIDE + '\n\n\\end{document}\n'));
  assert.throws(() => addSlide(MAIN, [], 5));
  assert.throws(() => deleteSlide(MAIN, [], 1));
}));

test('line endings and the byte order mark stay as they are', () => slides(() => {
  assert.ok(MAIN_DISK.includes('\r\n') && !/[^\r]\n/u.test(MAIN_DISK), 'the template main.tex is CRLF');
  const save = text => keepEndings(MAIN_DISK, text);
  for (const e of [addSlide(MAIN, [], 0), duplicateSlide(MAIN, [], 0), deleteSlide(MAIN, [], 0)]) {
    const disk = save(apply(MAIN, e));
    assert.ok(!/[^\r]\n/u.test(disk), 'every line ends with CRLF');
    assert.equal(keepEndings(MAIN_DISK, undo(apply(MAIN, e), e)), MAIN_DISK);
  }
  const title = save(edit(MAIN, titleRun(MAIN), 'Cíl'));
  assert.equal(title, MAIN_DISK.replace('{Cíl práce}', '{Cíl}'));
  // With a byte order mark: read, edited and changed like any other file; the mark stays first.
  const bom = '\ufeff' + MAIN;
  assert.equal(read(bom).locked, null);
  exact(bom);
  assert.ok(edit(bom, titleRun(bom), 'Cíl').startsWith('\ufeff% Vložte'));
  for (const e of [addSlide(bom, [], -1), moveSlide(apply(bom, duplicateSlide(bom, [], 0)), [], 1, -1)]) assert.ok(e.from > 0);
}));

test('300+ random edits in the manual and in a deck: each written one changes only its own block', t => slides(() => {
  let seed = 11;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const inserts = ['x', 'ě ', 'Řeč ', '\\% ', '<', '[', '{', '}', '\n\n', '\\section{Q}', '\\&', '~'];
  const deck = wrap(Array.from({length: 8}, (_, i) => `\\begin{frame}{Snímek ${i}}\n  \\begin{itemize}\n    \\item První věta ${i}.\n    \\item<2-> Druhá.\n  \\end{itemize}\n\n  Odstavec pod seznamem ${i}.\n\\end{frame}`).join('\n\n'));
  let written = 0, refused = 0, text = 0;
  for (const source of [MANUAL, deck]) {
    const count = listOf(source).length;
    for (let i = 0; i < 160; i++) {
      const runs = read(source).runs.filter(r => r.model), run = runs[rnd(runs.length)], n = run.block.layout.n;
      // Half of them at a place of plain text (where a student types), half anywhere in the canonical text.
      const plain = [...n].map((c, k) => k).filter(k => /\p{L}/u.test(n[k] ?? '') && /\p{L}/u.test(n[k - 1] ?? ''));
      const at = i % 2 && plain.length ? plain[rnd(plain.length)] : rnd(n.length + 1);
      const insert = inserts[rnd(inserts.length)], next = rnd(5) ? n.slice(0, at) + insert + n.slice(at) : n.slice(0, at) + n.slice(at + 1 + rnd(3));
      let e;
      try { e = paperEdit(source, [], run.block, next, readRules(source, [])); } catch { refused++; continue; }
      written++;
      if (i % 2) text++;
      const out = apply(source, e), {from, to} = run.block.anchor;
      assert.ok(out.startsWith(source.slice(0, from)) && out.endsWith(source.slice(to)), 'only inside its own block');
      assert.equal(listOf(out).length, count, 'no slide gained or lost');
      if (run.block.slide || run.block.look) assert.ok(!read(out).runs.some(r => r.model && r.block.slide && /^\\(?:sub)*section\{/u.test(r.block.text)));
    }
  }
  assert.ok(written + refused >= 320);
  assert.ok(written >= 150 && text >= 80, `${written} written, ${refused} refused`);
  t.diagnostic(`${written} written (${text} at places of plain text), ${refused} refused`);
}));

test('random slide operations on a deck always undo to the same bytes', t => slides(() => {
  let seed = 5, source = DECK;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const done = [];
  for (let i = 0; i < 60; i++) {
    const count = listOf(source).length, at = rnd(Math.max(1, count));
    const op = [() => addSlide(source, [], rnd(count + 1) - 1), () => duplicateSlide(source, [], at), () => deleteSlide(source, [], at), () => moveSlide(source, [], at, rnd(2) ? 1 : -1)][count ? rnd(4) : 0];
    let e;
    try { e = op(); } catch (error) { assert.match(String(error.message), /Udělejte|posunout|návěští/u); continue; }
    const next = apply(source, e);
    exact(next);
    done.push([source, e]);
    source = next;
  }
  t.diagnostic(`${done.length} operations written and undone`);
  assert.ok(done.length >= 30, String(done.length));
  for (const [before, e] of done.reverse()) source = undo(source, e), assert.equal(source, before);
  assert.equal(source, DECK);
}));

test('the Navigation pane lists the slides by their titles', () => {
  const outline = scanOutline(MANUAL).filter(i => i.slide);
  assert.equal(outline.length, 11);
  assert.deepEqual(outline.slice(0, 4).map(i => i.title), ['Obsah', 'Práce s šablonou', 'Práce s šablonou', 'Parametry třídy tulpresentation.cls']);
  const main = scanOutline(MAIN);
  assert.deepEqual(main.map(i => [i.kind, i.level, i.title, i.line]), [['heading', 2, 'Cíl práce', 21]]);
  const deck = scanOutline(wrap('\\section{Úvod}\n\\begin{frame}<2>[t]\n  % x\n  \\frametitle{Druhý}\n\\end{frame}\n\\begin{frame}\nBez názvu\n\\end{frame}'));
  assert.deepEqual(deck.map(i => [i.level, i.title]), [[2, 'Úvod'], [3, 'Druhý'], [3, 'Snímek 2']]);
});

// Review of WORD-SLIDES-001 (2026-12-22): what the first version got wrong.
test('review: a line end with a comment stays in place when the last item is deleted (any paper, not only slides)', () => {
  setThesis(false); setPaper(true); setImportedLists(true);
  try {
    const art = '\\documentclass{article}\n\\begin{document}\n  \\begin{itemize}\n    \\item A\n    % mezi\n    \\item B\n  \\end{itemize}\n\\end{document}\n';
    const n = runOf(art, r => r.model), list = read(art).runs[n].block.layout.n;
    const out = edit(art, n, list.replace('\n    \\item B', ''));
    // Before: "\item A% mezi" and a line of spaces inside the list.
    assert.ok(out.includes('    \\item A\n    % mezi\n'), JSON.stringify(out));
    assert.ok(!/\n[ \t]+\n/u.test(out), 'no line of spaces inside the list');
    // Without a comment the author's \end{itemize} still keeps its indentation.
    const plain = art.replace('    % mezi\n', ''), p = runOf(plain, r => r.model);
    assert.equal(edit(plain, p, read(plain).runs[p].block.layout.n.replace('\n    \\item B', '')), plain.replace('    \\item B\n', ''));
  } finally { setPaper(false); setImportedLists(false); }
});

test('review: copying a slide is refused only for a real label; a new slide in an \\input file goes at its end', () => slides(() => {
  for (const ok of ['\\begin{frame}{Pozn.: label=x}\nText.\n\\end{frame}', '\\begin{frame}{T}\nText. % \\label{stary}\n\\end{frame}', '\\begin{frame}[fragile]{T}\n\\verb|\\label{x}|\n\\end{frame}']) {
    const s = wrap(ok), e = duplicateSlide(s, [], 0);
    assert.equal(listOf(apply(s, e)).length, 2, ok);
  }
  for (const bad of ['\\begin{frame}[t,label=uvod]{T}\nText\n\\end{frame}', '\\begin{frame}<2>[label=a]{T}\nText\n\\end{frame}', '\\begin{frame}{T}\nText\\label{x}\n\\end{frame}'])
    assert.throws(() => duplicateSlide(wrap(bad), [], 0), /návěští/u, bad);
  const main = wrap('\\input{uvod}'), child = '\\section{Úvod}\n\nText úvodu.\n\n% konec\n';
  const e = addSlide(child, [], -1, main), out = apply(child, e);
  assert.equal(out, child + '\n' + NEW_SLIDE + '\n');
  assert.equal(out.slice(e.caret, e.caret + 11), 'Nový snímek');
  assert.equal(undo(out, e), child);
  assert.ok(apply(child.trimEnd(), addSlide(child.trimEnd(), [], -1, main)).endsWith('% konec\n\n' + NEW_SLIDE + '\n'));
}));

test('review: a slide whose text was all deleted gets a place to write again (+ Text)', () => slides(() => {
  const s = wrap('\\begin{frame}{T}\n  Text jedna.\n\\end{frame}\n\n\\begin{frame}{U}\n  \\pause\n  \\end{frame}');
  const n = runOf(s, r => r.model && r.block.slide), emptied = edit(s, n, '');
  // Word mode shows no text in the first slide any more; the second one has only a protected part.
  assert.deepEqual(listOf(emptied).map(x => x.body), [false, false]);
  assert.deepEqual(listOf(s).map(x => x.body), [true, false]);
  for (const i of [0, 1]) {
    const e = addBody(emptied, [], i), out = apply(emptied, e);
    const x = listOf(out)[i];
    assert.ok(x.body && !x.raw, 'the slide has text to write in');
    assert.ok(out.slice(x.from, x.to).endsWith(NEW_BODY + (i ? '  ' : '') + '\\end{frame}'), JSON.stringify(out.slice(x.from, x.to)));
    assert.equal(e.caret, e.from);
    assert.equal(undo(out, e), emptied);
    exact(out);
    // The empty item takes the first words.
    const item = runOf(out, (r, k) => r.model && r.block.slide && k > x.first && k < x.last);
    assert.ok(edit(out, item, read(out).runs[item].block.layout.n.replace('\\item', '\\item Nové')).includes('    \\item Nové\n'));
  }
  assert.throws(() => addBody(s, [], 0), /nejde bezpečně zapsat/u, 'only a slide without text');
  assert.throws(() => addBody(wrap('\\begin{frame}[environment=x]{T}\nA\n\\end{frame}'), [], 0), /nejde bezpečně zapsat/u, 'never a protected slide');
}));

test('review: no new text outside the slides (beamer prints it on an extra page of its own)', () => slides(() => {
  const s = wrap('\\section{Úvod}\n\n\\begin{frame}{T}\nText.\n\\end{frame}\n\nStarý text mimo snímky.');
  const h = runOf(s, r => r.model && !r.block.slide && /^\\section/u.test(r.block.text)), heading = read(s).runs[h].block.layout.n;
  assert.throws(() => edit(s, h, heading + '\n\nNový odstavec'), /samostatnou stránku/u);
  assert.throws(() => edit(s, h, heading + '\n\n\\begin{itemize}\n    \\item A\n\\end{itemize}'), /samostatnou stránku/u);
  assert.equal(edit(s, h, '\\section{Úvod a cíl}'), s.replace('{Úvod}', '{Úvod a cíl}'), 'the heading itself stays editable');
  assert.equal(edit(s, h, heading + '\n\n\\subsection{Podrobně}'), s.replace('\\section{Úvod}\n', '\\section{Úvod}\n\n\\subsection{Podrobně}\n'), 'and a heading may follow it');
  // Text the author already has there stays editable; it only does not grow.
  const old = runOf(s, r => r.model && !r.block.slide && r.block.text.startsWith('Starý')), text = read(s).runs[old].block.layout.n;
  assert.equal(edit(s, old, text.replace('Starý', 'Původní')), s.replace('Starý', 'Původní'));
  assert.throws(() => edit(s, old, text.replace(' mimo', '\n\nmimo')), /samostatnou stránku/u);
  // Inside a slide new paragraphs are fine, and an article is not a presentation.
  const n = runOf(s, r => r.model && r.block.slide);
  assert.match(edit(s, n, 'Text.\n\nDalší.'), /Text\.\n\nDalší\.\n\\end\{frame\}/u);
  setSlides(false);
  const art = '\\documentclass{article}\n\\begin{document}\n\\section{Úvod}\n\\end{document}\n', a = runOf(art, r => r.model);
  assert.match(edit(art, a, read(art).runs[a].block.layout.n + '\n\nOdstavec.'), /Odstavec\./u);
  setSlides(true);
}));

test('the outline reads tracked changes as accepted and shows no options of commands', () => {
  const titles = scanOutline('\\section{Závislost \\added[id=JN2]{navíc} na \\deleted[id=JN2]{starém}\\replaced[id=JN2, comment={x}]{novém}{starém} zatížení}\n\\begin{figure}\n\\caption{Průhyb\\added[id=JN2]{ navíc} \\textcolor[rgb]{1,0,0}{x}\\comment[id=JN]{Pozn.}}\n\\end{figure}').map(i => i.title);
  assert.deepEqual(titles, ['Závislost navíc na novém zatížení', 'Průhyb navíc 1,0,0 x']);
});
