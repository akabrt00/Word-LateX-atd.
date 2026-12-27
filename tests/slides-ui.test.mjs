// WORD-SLIDES-001 step 2: what the page of a presentation draws around the slides (slides-ui.ts). The window puts these
// roles on consecutive cards, the buttons on the first card of a slide, and the caret into the title after a change.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readPaper} from '../src/word-paper.ts';
import {addSlide, deleteSlide, duplicateSlide, moveSlide, slidesOf} from '../src/word-slides.ts';
import {isPresentationProject, isPresentationSource, isSlideHeading, slideCards, slideClasses, slideFocus, slideName, slideTools, SLIDE_DONE, SLIDES_INTRO} from '../src/slides-ui.ts';
import {setImportedLists, setSlides} from '../src/word-lists.ts';
import {overlayLabel} from '../src/word-overlay.ts';
import {setThesis} from '../src/word-headings.ts';
import {setPaper, wordSchema} from '../src/word-syntax.ts';

const slides = run => { setThesis(false); setPaper(true); setImportedLists(true); setSlides(true); try { return run(); } finally { setPaper(false); setImportedLists(false); setSlides(false); } };
const wrap = body => `\\documentclass[aspect169]{tulpresentation}\n\\begin{document}\n${body}\n\\end{document}\n`;
const apply = (s, e) => { assert.equal(s.slice(e.from, e.to), e.expected); return s.slice(0, e.from) + e.insert + s.slice(e.to); };
const DECK = wrap(['\\TULtitleframe', '', '\\begin{frame}{Cíl práce}{Proč}', '  \\begin{itemize}', '    \\item První věta.', '    \\item<2-> Druhá věta.', '  \\end{itemize}', '\\end{frame}', '',
  '\\begin{frame}[fragile]', '  \\frametitle{Postup}', '  Text snímku.', '\\end{frame}', '', '\\section{Výsledky}', '',
  '\\begin{frame}[environment=x]{Zamčený}', '  Text.', '\\end{frame}', '', '\\TULendframe'].join('\n'));
const page = s => { const {runs} = readPaper(s, []); return {runs, list: slidesOf(s, runs)}; };

test('every card of a slide gets its role; the first card carries the buttons, cards outside slides get none', () => slides(() => {
  const {runs, list} = page(DECK);
  assert.equal(list.length, 3);
  const cards = slideCards(runs, list);
  assert.equal(cards.length, runs.length);
  const roles = i => cards.slice(list[i].first, list[i].last + 1).map(c => c.role);
  assert.deepEqual(roles(0).filter(r => r !== 'part'), ['start', 'title', 'subtitle', 'body', 'end']);
  assert.deepEqual(roles(1).filter(r => r !== 'part'), ['start', 'title', 'body', 'end']);
  assert.deepEqual(roles(2), ['raw'], 'a slide that is not recognised is one card');
  assert.ok(cards.every((c, i) => c ? list[c.slide].first <= i && i <= list[c.slide].last : list.every(x => i < x.first || i > x.last)));
  // The title slide, the heading between the slides and the closing slide stay outside.
  const outside = runs.filter((_, i) => !cards[i]).map(r => r.block.text.trim().split('\n')[0]);
  assert.ok(outside.includes('\\TULtitleframe') && outside.includes('\\TULendframe') && outside.some(t => t.startsWith('\\section{Výsledky}')));
  // Titles are mounted as headings (one line), and only titles.
  const titled = cards.map((c, i) => isSlideHeading(c) ? runs[i] : null).filter(Boolean);
  assert.deepEqual(titled.map(r => [r.block.look, r.block.text, !!r.model]), [['slide:title', 'Cíl práce', true], ['slide:subtitle', 'Proč', true], ['slide:title', 'Postup', true]]);
}));

test('classes of the cards: the frame is closed by the first and the last card, a closed slide by one', () => {
  assert.deepEqual(slideClasses(null), []);
  assert.deepEqual(slideClasses({slide: 0, role: 'start'}), ['lab-slide', 'lab-slide-start']);
  assert.deepEqual(slideClasses({slide: 0, role: 'end'}), ['lab-slide', 'lab-slide-end']);
  assert.deepEqual(slideClasses({slide: 2, role: 'raw'}), ['lab-slide', 'lab-slide-start', 'lab-slide-raw', 'lab-slide-end']);
  assert.deepEqual(slideClasses({slide: 1, role: 'title'}), ['lab-slide', 'lab-slide-title']);
  assert.deepEqual(slideClasses({slide: 1, role: 'body'}), ['lab-slide', 'lab-slide-body']);
  assert.equal(slideName(0, false), 'Snímek 1');
  assert.match(slideName(2, true), /^Snímek 3 · upravit jde v LaTeX režimu$/);
});

test('the buttons: order, and a step only to a neighbouring slide with nothing in between', () => slides(() => {
  const {list} = page(DECK);
  const tools = i => Object.fromEntries(slideTools(list, i).map(t => [t.id, t]));
  assert.deepEqual(slideTools(list, 0).map(t => t.text), ['↑', '↓', 'Duplikovat', 'Smazat', '+ Nový snímek']);
  assert.ok(tools(0).up.disabled && /první/.test(tools(0).up.title));
  assert.ok(!tools(0).down.disabled && !tools(1).up.disabled);
  assert.ok(tools(1).down.disabled && /nadpis oddílu/.test(tools(1).down.title), 'over the heading only in LaTeX mode');
  assert.ok(tools(2).up.disabled && tools(2).down.disabled && /poslední/.test(tools(2).down.title));
  for (const i of [0, 1, 2]) assert.ok(!tools(i).copy.disabled && !tools(i).delete.disabled && !tools(i).add.disabled);
  assert.ok(slideTools(list, 0).every(t => t.label && t.title && !/\\|frame/.test(t.title + t.label)), 'plain Czech, no LaTeX words');
}));

test('after each change the caret goes into the title of the new, copied or moved slide', () => slides(() => {
  const focusAfter = (s, edit) => {
    const next = apply(s, edit), {runs} = readPaper(next, []);
    const found = slideFocus(runs.map(r => ({from: r.block.anchor.from, editable: !!r.model})), edit.caret >= 0 ? edit.caret : edit.from);
    return {next, run: found && runs[found.index], exact: found?.exact};
  };
  const {list} = page(DECK);
  let {next, run, exact} = focusAfter(DECK, addSlide(DECK, [], 0));
  assert.ok(exact && run.block.look === 'slide:title' && run.block.text === 'Nový snímek', 'a new slide: its title, to be typed over');
  assert.equal(slidesOf(next, readPaper(next, []).runs).length, 4);
  ({run, exact} = focusAfter(DECK, duplicateSlide(DECK, [], 1)));
  assert.ok(exact && run.block.text === 'Postup');
  ({next, run, exact} = focusAfter(DECK, moveSlide(DECK, [], 0, 1)));
  assert.ok(exact && run.block.text === 'Cíl práce' && next.indexOf('Cíl práce') > next.indexOf('Postup'), 'the moved slide keeps the caret');
  ({run, exact} = focusAfter(DECK, deleteSlide(DECK, [], 0)));
  assert.ok(!exact && run.block.text === 'Postup', 'after a delete: the first text of the slide after it');
  assert.equal(list.length, 3);
  // Native run 2026-12-22: after a delete of the last slide the caret was nowhere and Ctrl+Z did nothing.
  const two = wrap(['\\TULtitleframe', '', '\\begin{frame}{První}', '  Text A.', '\\end{frame}', '', '\\begin{frame}{Druhý}', '  Text B.', '\\end{frame}', '', '\\TULendframe'].join('\n'));
  ({run, exact} = focusAfter(two, deleteSlide(two, [], 1)));
  assert.ok(exact === false && run.block.text.includes('Text A.'), 'after a delete of the last slide: the text of the slide before it');
  // An empty deck: the new slide goes before the closing slide of the template.
  const empty = wrap('\\TULtitleframe\n\n\\TULendframe');
  ({next, run, exact} = focusAfter(empty, addSlide(empty, [], -1)));
  assert.ok(exact && run.block.text === 'Nový snímek' && next.indexOf('Nový snímek') < next.indexOf('\\TULendframe'));
  assert.equal(slideFocus([{from: 0, editable: false}], 5), null);
  assert.ok(Object.values(SLIDE_DONE).every(t => /Ctrl\+Z|nadpis/.test(t)) && /PDF/.test(SLIDES_INTRO));
}));

test('a presentation is told by its own class or its template; a commented class does not count', () => {
  assert.ok(isPresentationSource('\\documentclass[aspect169]{tulpresentation}\n\\begin{document}\n'));
  assert.ok(isPresentationSource('\ufeff% text\n\\documentclass{beamer}\n'));
  assert.ok(!isPresentationSource('% \\documentclass{beamer}\n\\documentclass{tulthesis}\n'));
  assert.ok(!isPresentationSource('\\documentclass{article}\n\\begin{document}\n\\documentclass{beamer}'), 'only before the document');
  assert.ok(isPresentationProject('tul-presentation', null) && isPresentationProject(null, '\\documentclass{beamer}'));
  assert.ok(!isPresentationProject('tul-thesis', '\\documentclass{tulthesis}') && !isPresentationProject(null, null));
});

test('an item shown step by step says when in words on the page', () => {
  const item = label => wordSchema.nodes.list_item.create({label}, wordSchema.nodes.paragraph.create(null, wordSchema.text('x')));
  const dom = label => wordSchema.nodes.list_item.spec.toDOM(item(label))[1];
  assert.equal(dom('<2->')['data-label'], 'Od 2. kroku');
  assert.match(dom('<2->').class, /lab-overlay/);
  assert.equal(dom('<+->')['data-label'], 'Postupně po kliknutí');
  assert.equal(dom('[a)]')['data-label'], 'a)', 'an ordinary label stays as written');
  assert.ok(!/lab-overlay/.test(dom('[a)]').class));
  assert.deepEqual(dom(null), {});
  assert.equal(overlayLabel('<3>'), 'Jen v kroku 3');
});

test('review: "+ Text" only on a slide without text to write in', () => slides(() => {
  const s = wrap('\\begin{frame}{T}\n\\end{frame}\n\n\\begin{frame}{U}\nText.\n\\end{frame}\n\n\\begin{frame}[environment=x]{Z}\n\\end{frame}');
  const {list} = page(s);
  assert.deepEqual(slideTools(list, 0).map(t => t.id), ['text', 'up', 'down', 'copy', 'delete', 'add']);
  assert.deepEqual(slideTools(list, 1).map(t => t.id), ['up', 'down', 'copy', 'delete', 'add']);
  assert.deepEqual(slideTools(list, 2).map(t => t.id), ['up', 'down', 'copy', 'delete', 'add'], 'not on a protected slide');
  const text = slideTools(list, 0)[0];
  assert.ok(!text.disabled && text.label && !/\\|frame|itemize/.test(text.title + text.label + SLIDE_DONE.text));
}));
