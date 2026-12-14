import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../server/model.js';

const fresh = () => m.createProfile('alex', 'Alex');
const film = (title, year, extra = {}) => ({ title, year, ...extra });
const add = (p, media, decade, crit, item, opts = {}) => m.addEntry(p, media, decade, crit, item, opts);

test('PROFILE-02 / MATRIX-01 / MATRIX-04: a new profile has a starter matrix per category', () => {
  const p = fresh();
  assert.deepEqual(Object.keys(p.matrices), ['movie', 'tv', 'music']);
  assert.deepEqual(p.matrices.movie.criteria, m.STARTER_CRITERIA.movie);
  assert.equal(p.matrices.music.cells.length, 0);
});

test('profile ids are slugs', () => {
  assert.throws(() => m.createProfile('Not OK'), { code: 'bad-profile-id' });
});

test('MATRIX-15: a pick goes straight in, stamped with when, and comes back out with history kept', () => {
  const p = fresh();
  const { entry } = m.addEntry(p, 'movie', 1980, 'comedy', film('Airplane!', 1980), { now: '2026-03-01T00:00:00Z' });
  assert.equal(entry.added, '2026-03-01T00:00:00Z');
  m.removeEntry(p, 'movie', 1980, 'comedy', 1);
  const cell = m.findCell(p.matrices.movie, 1980, 'comedy');
  assert.deepEqual(cell.history.map((e) => e.action), ['add', 'remove']);
});

test('MATRIX-05/07: adding at rank 1 pushes the old GOAT down, never out', () => {
  const p = fresh();
  add(p, 'movie', 1980, 'comedy', film('Airplane!', 1980));
  add(p, 'movie', 1980, 'comedy', film('Ghostbusters', 1984), { rank: 1 });
  const cell = m.findCell(p.matrices.movie, 1980, 'comedy');
  assert.deepEqual(cell.entries.map((e) => e.title), ['Ghostbusters', 'Airplane!']);
  assert.equal(m.goat(cell).title, 'Ghostbusters');
});

test('new entries default to the bottom of the stack', () => {
  const p = fresh();
  add(p, 'movie', 1980, 'comedy', film('A', 1980));
  const { rank } = add(p, 'movie', 1980, 'comedy', film('B', 1981));
  assert.equal(rank, 2);
});

test('MATRIX-07/08: moving shifts the passed entries and records history', () => {
  const p = fresh();
  for (const t of ['A', 'B', 'C']) add(p, 'movie', 1990, 'drama', film(t, 1990));
  m.moveEntry(p, 'movie', 1990, 'drama', 3, 1, { now: '2026-02-01T00:00:00Z' });
  const cell = m.findCell(p.matrices.movie, 1990, 'drama');
  assert.deepEqual(cell.entries.map((e) => e.title), ['C', 'A', 'B']);
  assert.deepEqual(cell.history.at(-1), { at: '2026-02-01T00:00:00Z', action: 'move', from: 3, rank: 1, title: 'C', year: 1990 });
});

test('MATRIX-09: a removed entry stays in history', () => {
  const p = fresh();
  add(p, 'movie', 1990, 'drama', film('A', 1990, { tmdb: 7 }));
  m.removeEntry(p, 'movie', 1990, 'drama', 1);
  const cell = m.findCell(p.matrices.movie, 1990, 'drama');
  assert.equal(cell.entries.length, 0);
  assert.equal(cell.history.at(-1).action, 'remove');
  assert.equal(cell.history.at(-1).tmdb, 7);
});

test('MATRIX-13: a pick from outside the decade is refused', () => {
  const p = fresh();
  assert.throws(() => add(p, 'movie', 1980, 'comedy', film('Late', 1992)), { code: 'out-of-decade' });
  assert.throws(() => add(p, 'tv', 1990, 'drama', { title: 'Too New', 'aired-from': 2004 }), { code: 'out-of-decade' });
  assert.throws(() => add(p, 'tv', 2010, 'drama', { title: 'Long Gone', 'aired-from': 1994, 'aired-to': 1999 }), { code: 'out-of-decade' });
  add(p, 'tv', 2000, 'drama', { title: 'Long Runner', 'aired-from': 1994, 'aired-to': 2003 });
});

test('MATRIX-11/13: a show is in range for every decade it aired in', () => {
  const show = { title: 'Long Runner', 'aired-from': 1987, 'aired-to': 2003 };
  for (const d of [1980, 1990, 2000]) assert.ok(m.inDecade('tv', show, d), `${d}`);
  assert.ok(!m.inDecade('tv', show, 2010));
  const ongoing = { title: 'Still On', 'aired-from': 2018 };
  assert.ok(m.inDecade('tv', ongoing, 2020));
  assert.ok(!m.inDecade('tv', ongoing, 2000));
});

test('MATRIX-11: a tv entry carries an airing span, not a release year', () => {
  const p = fresh();
  const { entry } = add(p, 'tv', 1990, 'drama', { title: 'Show', year: 1994 });
  assert.equal(entry['aired-from'], 1994);
  assert.equal(entry.year, undefined);
});

test('MATRIX-10: music picks are albums, never tracks', () => {
  const p = fresh();
  assert.throws(() => add(p, 'music', 1970, 'rock', { title: 'A Song', kind: 'track', year: 1971 }), { code: 'not-an-album' });
  add(p, 'music', 1970, 'rock', { title: 'An Album', artist: 'Band', kind: 'album', year: 1971 });
});

test('METADATA-09: a hand-entered link and cover art are kept when they are web addresses', () => {
  const p = fresh();
  add(p, 'music', 1970, 'rock', { title: 'Bootleg', artist: 'Band', year: 1974, link: 'https://example.com/bootleg', poster: 'https://example.com/cover.jpg' });
  const [e] = p.matrices.music.cells[0].entries;
  assert.deepEqual([e.link, e.poster], ['https://example.com/bootleg', 'https://example.com/cover.jpg']);
  assert.equal(p.matrices.music.cells[0].history[0].link, undefined, 'history keeps who it was, not its links');
  assert.throws(() => add(p, 'music', 1970, 'rock', { title: 'Other', year: 1975, link: 'javascript:alert(1)' }), { code: 'bad-item' });
  assert.throws(() => add(p, 'music', 1970, 'rock', { title: 'Other', year: 1975, poster: 'not a url' }), { code: 'bad-item' });
});

test('MATRIX-12: the same item can sit in several cells; not twice in one', () => {
  const p = fresh();
  const show = { title: 'Long Runner', 'aired-from': 1987, 'aired-to': 2003, tmdb: 5 };
  add(p, 'tv', 1980, 'drama', show);
  add(p, 'tv', 1990, 'drama', show);
  add(p, 'tv', 1990, 'comedy', show);
  assert.throws(() => add(p, 'tv', 1990, 'drama', { title: 'renamed', tmdb: 5, 'aired-from': 1987 }), { code: 'duplicate-entry' });
});

test('MATRIX-02/03: decades and criteria are editable; renames carry their cells', () => {
  const p = fresh();
  m.setDecades(p, 'movie', [2000, 1990, 1990]);
  assert.deepEqual(p.matrices.movie.decades, [1990, 2000]);
  assert.throws(() => m.setDecades(p, 'movie', [1995]), { code: 'bad-decade' });
  m.addCriterion(p, 'movie', 'Most Absurd');
  assert.throws(() => m.addCriterion(p, 'movie', 'most absurd'), { code: 'duplicate-criterion' });
  add(p, 'movie', 1990, 'most absurd', film('Mars Attacks!', 1996));
  m.renameCriterion(p, 'movie', 'most absurd', 'silliest');
  assert.ok(m.findCell(p.matrices.movie, 1990, 'silliest'));
  m.moveCriterion(p, 'movie', 'silliest', 0);
  assert.equal(p.matrices.movie.criteria[0], 'silliest');
  m.removeCriterion(p, 'movie', 'silliest');
  assert.ok(!p.matrices.movie.criteria.includes('silliest'));
  assert.equal(m.visibleCells(p.matrices.movie).length, 0, 'hidden, but kept');
  m.addCriterion(p, 'movie', 'silliest');
  assert.equal(m.visibleCells(p.matrices.movie).length, 1, 'comes back');
});

test('DISPLAY-02: the latest GOAT cell follows the most recent change at rank 1', () => {
  const p = fresh();
  add(p, 'movie', 1980, 'comedy', film('A', 1980), { now: '2026-01-01T00:00:00Z' });
  add(p, 'movie', 1990, 'drama', film('B', 1990), { now: '2026-01-02T00:00:00Z' });
  add(p, 'movie', 1990, 'drama', film('C', 1991), { now: '2026-01-03T00:00:00Z' }); // rank 2: no change at the top
  assert.equal(m.latestGoatCell(p.matrices.movie).decade, 1990);
  add(p, 'movie', 1980, 'comedy', film('D', 1981), { now: '2026-01-04T00:00:00Z', rank: 1 });
  assert.equal(m.latestGoatCell(p.matrices.movie).decade, 1980);
});

test('TITLE-02: appearances finds an item across profiles by any of its keys', () => {
  const a = fresh();
  const b = m.createProfile('blake', 'Blake');
  add(a, 'movie', 1980, 'comedy', film('Airplane!', 1980, { tmdb: 813 }));
  add(b, 'movie', 1980, 'comedy', film('Other', 1981));
  add(b, 'movie', 1980, 'comedy', film('Airplane!', 1980, { tmdb: 813 }));
  const { item, appearances } = m.appearances([a, b], 'movie', 'tmdb:813');
  assert.equal(item.title, 'Airplane!');
  assert.deepEqual(appearances.map((x) => [x.profile, x.rank, x.of]), [['alex', 1, 1], ['blake', 2, 2]]);
});
