import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCache } from '../server/providers/cache.js';
import { createTmdb } from '../server/providers/tmdb.js';
import { USER_AGENT, createMusicBrainz, rateLimiter } from '../server/providers/musicbrainz.js';

const cache = async () => createCache(await mkdtemp(join(tmpdir(), 'media-goat-cache-')));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const instant = () => ({ limiter: (task) => task(), backoffMs: 0 });

test('METADATA-01: TMDb movie search maps title, year and art', async () => {
  const calls = [];
  const tmdb = createTmdb({ key: 'k'.repeat(32), cache: await cache(), fetchImpl: async (url) => {
    calls.push(String(url));
    return json({ results: [{ id: 562, title: 'Die Hard', release_date: '1988-07-15', backdrop_path: '/b.jpg', poster_path: '/p.jpg' }] });
  } });
  const [r] = await tmdb.search('movie', 'die hard');
  assert.deepEqual([r.tmdb, r.title, r.year], [562, 'Die Hard', 1988]);
  assert.equal(r.backdrop, 'https://image.tmdb.org/t/p/w1280/b.jpg');
  assert.match(calls[0], /api_key=k+/);
});

test('METADATA-01: TMDb show details carry IMDb id and the airing span', async () => {
  const tmdb = createTmdb({ key: 'x'.repeat(200), cache: await cache(), fetchImpl: async (_url, opts) => {
    assert.match(opts.headers.authorization, /^Bearer /, 'v4 tokens go in a header');
    return json({ id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20', last_air_date: '2013-09-29', status: 'Ended', external_ids: { imdb_id: 'tt0903747' } });
  } });
  const d = await tmdb.details('tv', 1396);
  assert.deepEqual([d.imdb, d['aired-from'], d['aired-to']], ['tt0903747', 2008, 2013]);
});

test('a show still airing has no last aired year', async () => {
  const tmdb = createTmdb({ key: 'k'.repeat(32), cache: await cache(), fetchImpl: async () => json({ id: 1, name: 'S', first_air_date: '2022-02-04', last_air_date: '2025-03-01', status: 'Returning Series', external_ids: {} }) });
  assert.equal((await tmdb.details('tv', 1))['aired-to'], undefined);
});

test('METADATA-03: responses are cached and the API key never reaches the cache key', async () => {
  let n = 0;
  const c = await cache();
  const keys = [];
  const spy = { json: (k, load) => { keys.push(k); return c.json(k, load); }, image: c.image };
  const tmdb = createTmdb({ key: 'secret'.padEnd(32, '0'), cache: spy, fetchImpl: async () => { n++; return json({ results: [] }); } });
  await tmdb.search('movie', 'q');
  await tmdb.search('movie', 'q');
  assert.equal(n, 1);
  assert.ok(keys.every((k) => !k.includes('secret')));
});

test('METADATA-02 / MATRIX-10: MusicBrainz search returns albums only, studio albums first', async () => {
  const mb = createMusicBrainz({ cache: await cache(), ...instant(), fetchImpl: async (url, opts) => {
    assert.match(String(url), /primarytype%3Aalbum/);
    assert.equal(opts.headers['user-agent'], USER_AGENT);
    return json({ 'release-groups': [
      { id: 'live', title: 'Blue Live', 'primary-type': 'Album', 'secondary-types': ['Live'], score: 100, 'artist-credit': [{ name: 'Joni Mitchell' }] },
      { id: 'single', title: 'Blue', 'primary-type': 'Single', score: 100, 'artist-credit': [{ name: 'Joni Mitchell' }] },
      { id: 'blue', title: 'Blue', 'primary-type': 'Album', score: 95, 'first-release-date': '1971-06-22', 'artist-credit': [{ name: 'Joni Mitchell' }] },
    ] });
  } });
  const results = await mb.search('blue');
  assert.deepEqual(results.map((r) => r.mbid), ['blue', 'live']);
  assert.deepEqual([results[0].kind, results[0].year, results[0].artist], ['album', 1971, 'Joni Mitchell']);
  assert.equal(results[0].poster, 'https://coverartarchive.org/release-group/blue/front-500');
});

test('MATRIX-14: TMDb search keeps only titles from the decade, scanning more pages', async () => {
  const pages = {
    1: [{ id: 1, title: 'Heat', release_date: '1972-01-01' }, { id: 2, title: 'Heat', release_date: '2013-01-01' }],
    2: [{ id: 3, title: 'Heat', release_date: '1995-12-15' }],
  };
  const tmdb = createTmdb({ key: 'k'.repeat(32), cache: await cache(), fetchImpl: async (url) => {
    const page = Number(new URL(url).searchParams.get('page'));
    return json({ results: pages[page] ?? [], total_pages: 2 });
  } });
  const results = await tmdb.search('movie', 'heat', { from: 1990, to: 1999 });
  assert.deepEqual(results.map((r) => r.tmdb), [3]);
});

test('MATRIX-14: a show that began earlier counts only if it was still on the air', async () => {
  const shows = { 10: { first: '1984-09-16', last: '1990-01-25', status: 'Ended' }, 11: { first: '1981-01-15', last: '1987-05-12', status: 'Ended' } };
  const tmdb = createTmdb({ key: 'k'.repeat(32), cache: await cache(), fetchImpl: async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/search/tv')) return json({ results: Object.entries(shows).map(([id, s]) => ({ id: Number(id), name: `Show ${id}`, first_air_date: s.first })), total_pages: 1 });
    const id = Number(u.pathname.split('/').pop());
    return json({ id, name: `Show ${id}`, first_air_date: shows[id].first, last_air_date: shows[id].last, status: shows[id].status, external_ids: {} });
  } });
  const results = await tmdb.search('tv', 'show', { from: 1990, to: 1999 });
  assert.deepEqual(results.map((r) => r.tmdb), [10]);
});

test('MATRIX-14: MusicBrainz search asks for the decade and drops anything outside it', async () => {
  const mb = createMusicBrainz({ cache: await cache(), ...instant(), fetchImpl: async (url) => {
    assert.match(new URL(url).searchParams.get('query'), /firstreleasedate:\[1970-01-01 TO 1979-12-31\]/);
    return json({ 'release-groups': [
      { id: 'in', title: 'Blue', 'primary-type': 'Album', 'first-release-date': '1971-06-22', 'artist-credit': [{ name: 'A' }] },
      { id: 'out', title: 'Blue', 'primary-type': 'Album', 'first-release-date': '1994-01-01', 'artist-credit': [{ name: 'B' }] },
    ] });
  } });
  assert.deepEqual((await mb.search('blue', { from: 1970, to: 1979 })).map((r) => r.mbid), ['in']);
});

test('METADATA-04: MusicBrainz identifies the project and retries a 503', async () => {
  assert.match(USER_AGENT, /^media-goat\/\d+\.\d+\.\d+ \( https:\/\/github\.com\/.+ \)$/);
  let n = 0;
  const mb = createMusicBrainz({ cache: await cache(), ...instant(), fetchImpl: async () => (++n === 1 ? json({}, 503) : json({ 'release-groups': [] })) });
  assert.deepEqual(await mb.search('x'), []);
  assert.equal(n, 2);
});

test('METADATA-04: the rate limiter spaces request starts at least a second apart', async () => {
  let t = 0;
  const starts = [];
  const limit = rateLimiter(1000, { now: () => t, sleep: async (ms) => { t += ms; } });
  await Promise.all([1, 2, 3].map(() => limit(async () => starts.push(t))));
  assert.deepEqual(starts, [0, 1000, 2000]);
});

test('METADATA-03: concurrent lookups of one key share a single load', async () => {
  const c = await cache();
  let loads = 0;
  const load = async () => { loads++; await new Promise((r) => setTimeout(r, 20)); return { ok: true }; };
  const results = await Promise.all([c.json('same', load), c.json('same', load), c.json('same', load)]);
  assert.deepEqual(results, [{ ok: true }, { ok: true }, { ok: true }]);
  assert.equal(loads, 1);
  assert.deepEqual(await c.json('same', load), { ok: true }, 'then served from disk');
  assert.equal(loads, 1);
});

test('TITLE-01: TMDb about gives overview, genres, director and cast', async () => {
  const tmdb = createTmdb({ key: 'k'.repeat(32), cache: await cache(), fetchImpl: async (url) => {
    assert.match(new URL(url).searchParams.get('append_to_response'), /credits/);
    return json({ id: 562, overview: 'A cop at a party.', genres: [{ name: 'Action' }], runtime: 132, imdb_id: 'tt0095016', credits: { cast: [{ name: 'Bruce Willis' }], crew: [{ job: 'Director', name: 'John McTiernan' }, { job: 'Writer', name: 'X' }] } });
  } });
  const a = await tmdb.about('movie', 562);
  assert.deepEqual([a.overview, a.genres, a.runtime, a.directors, a.cast], ['A cop at a party.', ['Action'], 132, ['John McTiernan'], ['Bruce Willis']]);
});

test('TITLE-01: MusicBrainz about gives artist, release date and top genres', async () => {
  const mb = createMusicBrainz({ cache: await cache(), ...instant(), fetchImpl: async (url) => {
    if (new URL(url).pathname.endsWith('/release')) return json({ releases: [] });
    return json({ id: 'x', 'first-release-date': '1971-06-22', 'primary-type': 'Album', 'artist-credit': [{ name: 'Joni Mitchell' }], genres: [{ name: 'folk', count: 9 }, { name: 'pop', count: 1 }] });
  } });
  const a = await mb.about('x');
  assert.deepEqual([a.artist, a.released, a.genres, a.kinds], ['Joni Mitchell', '1971-06-22', ['folk', 'pop'], ['Album']]);
});

test('TITLE-01: an album lists the tracks of its original release, sides and all', async () => {
  const mb = createMusicBrainz({ cache: await cache(), ...instant(), fetchImpl: async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/release')) {
      assert.equal(u.searchParams.get('release-group'), 'rg');
      return json({ releases: [
        { id: 'deluxe', date: '2003-05-01', media: [{ 'track-count': 20 }] },
        { id: 'cd', date: '1972-02-25', media: [{ 'track-count': 13 }] },
        { id: 'lp', date: '1972-02-25', media: [{ 'track-count': 11 }] },
      ] });
    }
    assert.match(u.pathname, /\/release\/lp$/);
    return json({ id: 'lp', date: '1972-02-25', media: [{ format: '12" Vinyl', tracks: [
      { number: 'A1', position: 1, title: 'Pink Moon', length: 124000 },
      { number: 'B1', position: 6, title: 'Parasite', recording: { length: 216000 } },
    ] }] });
  } });
  const t = await mb.tracks('rg');
  assert.equal(t.release, 'lp');
  assert.deepEqual(t.discs[0].tracks, [{ number: 'A1', title: 'Pink Moon', length: 124000 }, { number: 'B1', title: 'Parasite', length: 216000 }]);
});
