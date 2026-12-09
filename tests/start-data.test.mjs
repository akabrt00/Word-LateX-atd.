// WORD-START-003: recent works and "O mně" behind the start screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABOUT_KEY, EMPTY_ABOUT, firstName, OLD_RECENT_KEY, RECENT_KEY, RECENT_MAX, aboutFilled, limitRecent, prefills, readAbout, readRecent,
  recentFromPaths, shownRecent, splitPath, toggleStar, touchRecent, whenOpened, writeAbout, writeRecent,
} from '../src/start-data.ts';

const store = (init = {}) => { const data = { ...init }; return { data, getItem: k => k in data ? data[k] : null, setItem: (k, v) => { data[k] = String(v); } }; };

test('the older list of paths is taken over once, without dates; broken data gives an empty list', () => {
  const s = store({ [OLD_RECENT_KEY]: JSON.stringify(['C:\\a\\Práce', 'C:\\b', 'C:\\a\\Práce', 7]) });
  assert.deepEqual(readRecent(s), [{ path: 'C:\\a\\Práce', opened: 0, pinned: false }, { path: 'C:\\b', opened: 0, pinned: false }]);
  writeRecent(s, touchRecent(readRecent(s), 'C:\\b', 1000));
  s.data[OLD_RECENT_KEY] = JSON.stringify(['C:\\jine']);
  assert.deepEqual(readRecent(s).map(e => e.path), ['C:\\b', 'C:\\a\\Práce'], 'the new list wins once it exists');
  assert.deepEqual(readRecent(store({ [RECENT_KEY]: '{bad' })), []);
  assert.deepEqual(readRecent(store({ [RECENT_KEY]: JSON.stringify([{ path: '', opened: 1, pinned: false }, { path: 'x' }]) })), []);
});

test('opening puts a work first with the time and keeps its star; the list keeps 30 works and every starred one', () => {
  let list = [{ path: 'a', opened: 1, pinned: true }, { path: 'b', opened: 2, pinned: false }];
  list = touchRecent(list, 'a', 99);
  assert.deepEqual(list[0], { path: 'a', opened: 99, pinned: true });
  assert.equal(list.length, 2);
  const many = Array.from({ length: 40 }, (_, i) => ({ path: 'p' + i, opened: i, pinned: i === 39 }));
  const kept = limitRecent(many);
  assert.equal(kept.length, RECENT_MAX);
  assert.ok(kept.some(e => e.path === 'p39'), 'a starred work at the end is kept');
  assert.equal(kept.at(-1).path, 'p39');
  assert.deepEqual(recentFromPaths(list, ['b', 'new']).map(e => [e.path, e.opened]), [['b', 2], ['new', 0]]);
  assert.equal(toggleStar(list, 'b').find(e => e.path === 'b').pinned, true);
});

test('search ignores case and accents, the starred tab shows only starred works', () => {
  const list = [{ path: 'C:\\Dokumenty\\Bakalářská práce', opened: 1, pinned: false }, { path: 'D:\\Seminárka', opened: 1, pinned: true }];
  assert.deepEqual(shownRecent(list, 'bakalarska', false).length, 1);
  assert.deepEqual(shownRecent(list, 'DOKUMENTY prace', false).length, 1);
  assert.deepEqual(shownRecent(list, '', true).map(e => e.path), ['D:\\Seminárka']);
  assert.deepEqual(splitPath('C:\\Dokumenty\\Moje práce\\'), { name: 'Moje práce', folder: 'C:\\Dokumenty' });
  assert.deepEqual(splitPath('/home/a/b'), { name: 'b', folder: '/home/a' });
});

test('the time opened reads as people say it', () => {
  const now = new Date(2026, 11, 7, 18, 30).getTime();
  assert.equal(whenOpened(0, now), '');
  assert.equal(whenOpened(new Date(2026, 11, 7, 9, 5).getTime(), now), 'dnes 9:05');
  assert.equal(whenOpened(new Date(2026, 11, 6, 23, 0).getTime(), now), 'včera');
  assert.equal(whenOpened(new Date(2026, 11, 3).getTime(), now), 'před 4 dny');
  assert.equal(whenOpened(new Date(2026, 8, 21).getTime(), now), '21. září');
  assert.equal(whenOpened(new Date(2025, 0, 2).getTime(), now), '2. ledna 2025');
});

test('"O mně" is read defensively and fills only its own fields of each template', () => {
  assert.deepEqual(readAbout(store()), EMPTY_ABOUT);
  assert.deepEqual(readAbout(store({ [ABOUT_KEY]: JSON.stringify({ faculty: 'FT', workType: 'XX', declaration: 'female', supervisor: 7 }) })),
    { ...EMPTY_ABOUT, faculty: 'FT', declaration: 'female' });
  const s = store();
  const about = { ...EMPTY_ABOUT, faculty: 'FT', workType: 'BP', declaration: 'female', programme: 'Textilní technologie', institute: 'KTT' };
  writeAbout(s, about);
  assert.deepEqual(readAbout(s), about);
  assert.ok(!aboutFilled(EMPTY_ABOUT, ' ') && aboutFilled(EMPTY_ABOUT, 'Anna') && aboutFilled(about, ''));
  assert.deepEqual(prefills(about, 'Anna Bartlová', 'tul-thesis'), [['template-faculty', 'FT'], ['thesis-type', 'BP'], ['thesis-author', 'Anna Bartlová'],
    ['thesis-declaration', 'female'], ['thesis-programme', 'Textilní technologie']]);
  assert.deepEqual(prefills(about, 'Anna Bartlová', 'tul-semester'), [['semester-faculty', 'FT'], ['semester-authors', 'Anna Bartlová']]);
  assert.deepEqual(prefills(about, '', 'tul-poster'), [['template-faculty', 'FT'], ['poster-department', 'KTT']]);
  assert.deepEqual(prefills(about, 'Anna', 'blank'), []);
});

test('review fixes: a broken new list never brings the old one back, titles are skipped in the greeting, a future time is a date', () => {
  assert.deepEqual(readRecent(store({ [RECENT_KEY]: '{bad', [OLD_RECENT_KEY]: JSON.stringify(['C:\stare']) })), []);
  assert.equal(firstName('Ing. Jan Novák, Ph.D.'), 'Jan');
  assert.equal(firstName('Bc. et Bc. Anna Bartlová'), 'Anna');
  assert.equal(firstName('Anna Bartlová'), 'Anna');
  assert.equal(firstName('  '), '');
  const now = new Date(2026, 11, 7, 12, 0).getTime();
  assert.equal(whenOpened(new Date(2026, 11, 9, 8, 0).getTime(), now), '9. prosince');
});
