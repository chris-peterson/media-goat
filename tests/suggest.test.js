import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCache } from '../server/providers/cache.js';
import { createTmdb } from '../server/providers/tmdb.js';
import { criterionMatches, keywordOf, rankColumns } from '../server/suggest.js';

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

const GENRES = {
  movie: [{ id: 28, name: 'Action' }, { id: 878, name: 'Science Fiction' }, { id: 27, name: 'Horror' }, { id: 10770, name: 'TV Movie' }],
  tv: [{ id: 10759, name: 'Action & Adventure' }, { id: 18, name: 'Drama' }, { id: 10763, name: 'News' }],
};

// A movie per genre per decade; Aliens is both action and science fiction.
const MOVIES = [
  { id: 1, title: 'Die Hard', release_date: '1988-07-15', genres: [28], keywords: [], vote_count: 12000 },
  { id: 2, title: 'Aliens', release_date: '1986-07-18', genres: [28, 878], keywords: [99], vote_count: 9000 },
  { id: 3, title: 'Bullitt', release_date: '1968-10-17', genres: [28], keywords: [99], vote_count: 2000 },
  { id: 4, title: 'The Thing', release_date: '1982-06-25', genres: [27, 878], keywords: [], vote_count: 7000 },
  { id: 5, title: 'Heat', release_date: '1995-12-15', genres: [28], keywords: [99], vote_count: 8000 },
  { id: 6, title: 'Scream', release_date: '1996-12-20', genres: [27], keywords: [], vote_count: 6000 },
  { id: 7, title: 'The Matrix', release_date: '1999-03-30', genres: [28, 878], keywords: [], vote_count: 25000 },
];

function fakeTmdb(calls = []) {
  return async (url) => {
    const u = new URL(url);
    calls.push(u);
    const p = u.searchParams;
    if (u.pathname === '/3/genre/movie/list') return json({ genres: GENRES.movie });
    if (u.pathname === '/3/genre/tv/list') return json({ genres: GENRES.tv });
    if (u.pathname === '/3/search/keyword') return json({ results: p.get('query') === 'car chase' ? [{ id: 98, name: 'car chase scene' }, { id: 99, name: 'Car Chase' }] : [] });
    if (u.pathname === '/3/discover/movie') {
      const lo = p.get('primary_release_date.gte');
      const hi = p.get('primary_release_date.lte');
      const g = Number(p.get('with_genres')) || null;
      const k = Number(p.get('with_keywords')) || null;
      const hits = MOVIES.filter((m) => m.release_date >= lo && m.release_date <= hi && (!g || m.genres.includes(g)) && (!k || m.keywords.includes(k)))
        .sort((a, b) => b.vote_count - a.vote_count);
      return json({ results: Number(p.get('page')) > 1 ? [] : hits, total_results: hits.length });
    }
    if (u.pathname === '/3/discover/tv') {
      return json({ results: [
        { id: 10, name: 'Cheers', first_air_date: '1982-09-30', vote_count: 900 },
        { id: 11, name: 'M*A*S*H', first_air_date: '1972-09-17', vote_count: 1200 },
        { id: 12, name: 'Kojak', first_air_date: '1973-10-24', vote_count: 300 },
      ], total_results: 3 });
    }
    const show = { '/3/tv/11': { id: 11, name: 'M*A*S*H', first_air_date: '1972-09-17', last_air_date: '1983-02-28', status: 'Ended' }, '/3/tv/12': { id: 12, name: 'Kojak', first_air_date: '1973-10-24', last_air_date: '1978-03-18', status: 'Ended' } }[u.pathname];
    if (show) return json(show);
    throw new Error(`unexpected ${u.pathname}`);
  };
}

const tmdb = async (calls) => createTmdb({ key: 'k'.repeat(32), cache: createCache(await mkdtemp(join(tmpdir(), 'media-goat-sg-'))), fetchImpl: fakeTmdb(calls) });

test('SUGGEST-01: a criterion names a genre the usual ways, or a keyword less "best"', () => {
  assert.ok(criterionMatches('sci-fi', ['Science Fiction']));
  assert.ok(criterionMatches('action', ['Action & Adventure']));
  assert.ok(criterionMatches('Horror', ['horror']));
  assert.ok(!criterionMatches('best car chase', ['Action']));
  assert.equal(keywordOf('Best car chase'), 'car chase');
  assert.equal(keywordOf('the greatest heist'), 'heist');
  assert.equal(keywordOf('heist'), 'heist');
});

test('SUGGEST-02: a cell fills with the decade\'s most-voted titles of its genre or keyword', async () => {
  const calls = [];
  const t = await tmdb(calls);
  const s = await t.suggest('movie', [1980, 1990], ['action', 'sci-fi', 'best car chase', 'feel-good']);
  assert.deepEqual(s.fill.action[1980].map((r) => r.title), ['Die Hard', 'Aliens'], 'most voted first');
  assert.deepEqual(s.fill['sci-fi'][1990].map((r) => r.title), ['The Matrix']);
  assert.deepEqual(s.fill['best car chase'][1990].map((r) => r.title), ['Heat'], 'the keyword named exactly, not one that contains it');
  assert.deepEqual(s.fill['best car chase'][1980].map((r) => r.title), ['Aliens']);
  assert.equal(s.fill['feel-good'], undefined, 'a criterion naming nothing gets nothing');
  const d = calls.find((u) => u.pathname === '/3/discover/movie');
  assert.equal(d.searchParams.get('sort_by'), 'vote_count.desc');
  assert.equal(s.fill.action[1980][0].votes, 12000);
  assert.equal(s.fill.action[1980][0].overview, undefined, 'suggestions travel light');
});

test('SUGGEST-04: suggested columns are genres the matrix lacks, never the ones not worth a column', async () => {
  const t = await tmdb();
  const s = await t.suggest('movie', [1980, 1990], ['action']);
  const names = s.columns.map((c) => c.criterion);
  assert.ok(names.includes('horror') && names.includes('science fiction'));
  assert.ok(!names.includes('action') && !names.includes('tv movie'));
  assert.deepEqual(s.columns.find((c) => c.criterion === 'horror').decades[1990].top.map((r) => r.title), ['Scream']);
});

test('SUGGEST-04 / EMBY-14: rankColumns allows one gap at most and spreads the columns apart', () => {
  const col = (criterion, counts, ids) => ({ criterion, ids: new Set(ids), decades: Object.fromEntries(counts.map((n, i) => [1980 + 10 * i, { count: n, weight: n * 10 }])) });
  const ranked = rankColumns([
    col('a', [5, 5, 5], [1, 2, 3]),
    col('b', [5, 5, 5], [1, 2, 3]),
    col('c', [3, 3, 3], [7, 8, 9]),
    col('gappy', [9, 0, 0], [4]),
  ], [1980, 1990, 2000], 3);
  assert.deepEqual(ranked.map((c) => c.criterion), ['a', 'c', 'b'], 'a twin of a column ahead of it drops back');
});

test('SUGGEST-02 / MATRIX-13: shows are found by the episodes that aired in the decade', async () => {
  const calls = [];
  const t = await tmdb(calls);
  const s = await t.suggest('tv', [1980], ['drama']);
  const d = calls.find((u) => u.pathname === '/3/discover/tv');
  assert.equal(d.searchParams.get('air_date.gte'), '1980-01-01');
  assert.equal(d.searchParams.get('air_date.lte'), '1989-12-31');
  assert.deepEqual(s.fill.drama[1980].map((r) => [r.title, r['aired-from'], r['aired-to']]), [['Cheers', 1982, undefined], ['M*A*S*H', 1972, 1983]], 'TMDb\'s order is kept');
  assert.ok(!s.fill.drama[1980].some((r) => r.title === 'Kojak'), 'a show off the air before the decade is passed over, whatever reruns aired');
});

test('SUGGEST-06: the add panel browses the decade, the criterion\'s titles when it names one', async () => {
  const t = await tmdb();
  const named = await t.browse('movie', 1990, 'horror');
  assert.equal(named.matched, true);
  assert.deepEqual(named.results.map((r) => r.title), ['Scream']);
  const loose = await t.browse('movie', 1980, 'feel-good');
  assert.equal(loose.matched, false);
  assert.deepEqual(loose.results.map((r) => r.title), ['Die Hard', 'Aliens', 'The Thing'], 'the whole decade, most voted first');
  assert.ok(loose.results.every((r) => r.year >= 1980 && r.year <= 1989), 'MATRIX-14');
});
