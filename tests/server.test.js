import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server/index.js';

let server;
let base;
let dir;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'media-goat-srv-'));
  await cp(fileURLToPath(new URL('../data/profiles', import.meta.url)), join(dir, 'profiles'), { recursive: true });
  const cache = { json: (_k, load) => load(), image: (_u, load) => load() };
  const providers = {
    cache,
    tmdb: { name: 'tmdb', configured: false },
    musicbrainz: {
      name: 'musicbrainz',
      configured: true,
      search: async () => { throw new Error('offline'); },
      about: async () => { throw new Error('offline'); },
      album: async (mbid) => {
        if (mbid !== 'rg-songs') throw new Error('MusicBrainz 404');
        return { kind: 'album', mbid, title: 'Songs in the Key of Life', artist: 'Stevie Wonder', year: 1976 };
      },
    },
  };
  server = createServer({ dir, providers });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const api = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const cellPath = (id, media, decade, crit) => `/api/profiles/${id}/matrix/${media}/cell/${decade}/${encodeURIComponent(crit)}/entries`;

test('DISPLAY-06: serves the view', async () => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<title>/);
  assert.equal((await fetch(base + '/..%2f..%2fpackage.json')).status, 404);
});

test('PROFILE-01/03: lists profiles and loads one with its focus cell', async () => {
  assert.deepEqual((await api('GET', '/api/profiles')).body.map((p) => p.id), ['jack', 'jill']);
  const { body } = await api('GET', '/api/profiles/jack');
  assert.equal(body.name, 'Jack');
  assert.ok(body.focus.movie.decade);
});

test('MATRIX-15: a pick is added with no confirmation step', async () => {
  const { status, body } = await api('POST', cellPath('jack', 'movie', 1980, 'action'), { item: { title: 'Commando', year: 1985 } });
  assert.equal(status, 200);
  assert.ok(body.added.rank >= 1);
});

test('MATRIX-13: the API refuses a pick from outside the decade', async () => {
  const { status, body } = await api('POST', cellPath('jack', 'movie', 1980, 'action'), { item: { title: 'Too Late', year: 1997 } });
  assert.equal(status, 422);
  assert.equal(body.code, 'out-of-decade');
});

test('add, move and remove persist to the KDL file', async () => {
  const path = cellPath('jill', 'movie', 1980, 'drama');
  let r = await api('POST', path, { item: { title: 'Tender Mercies', year: 1983 }, rank: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.body.focus.movie.decade, 1980, 'the new GOAT takes focus');
  r = await api('PATCH', `${path}/1`, { to: 2 });
  r = await api('DELETE', `${path}/2`);
  const text = await readFile(join(dir, 'profiles', 'jill.kdl'), 'utf8');
  assert.match(text, /action=remove rank=2 title="Tender Mercies"/);
});

test('PROFILE-02: creating a profile', async () => {
  assert.equal((await api('POST', '/api/profiles', { id: 'kid', name: 'Kid' })).status, 200);
  assert.equal((await api('POST', '/api/profiles', { id: 'kid' })).status, 409);
});

test('MATRIX-03: criteria ops', async () => {
  const r = await api('POST', '/api/profiles/kid/matrix/movie/criteria', { op: 'add', name: 'most absurd' });
  assert.ok(r.body.matrices.movie.criteria.includes('most absurd'));
});

test('BLEND: blend and vibe', async () => {
  const { body } = await api('GET', '/api/blend?profiles=jack,jill&media=movie&vibe=drama');
  assert.ok(body.criteria.includes('drama'));
  assert.ok(body.vibe.top.length);
  assert.equal((await api('GET', '/api/blend?profiles=jack&media=movie')).status, 422);
});

test('METADATA-05: search degrades to manual entry', async () => {
  const movie = (await api('GET', '/api/search?media=movie&q=heat')).body;
  assert.equal(movie.provider, null);
  assert.match(movie.reason, /TMDB_API_KEY/);
  const music = (await api('GET', '/api/search?media=music&q=blue')).body;
  assert.equal(music.provider, null);
  assert.match(music.reason, /unreachable/);
});

test('image proxy only fetches from known art hosts', async () => {
  assert.equal((await fetch(`${base}/api/image?src=${encodeURIComponent('http://169.254.169.254/')}`)).status, 400);
});

test('TITLE-02/05: a title page lists every cell holding it, even with no provider', async () => {
  const { status, body } = await api('GET', '/api/title?media=movie&key=tmdb%3A278');
  assert.equal(status, 200);
  assert.equal(body.item.title, 'The Shawshank Redemption');
  assert.deepEqual([...new Set(body.appearances.map((a) => a.profile))].sort(), ['jack', 'jill']);
  const jill = body.appearances.find((a) => a.profile === 'jill' && a.criterion === 'drama');
  assert.equal(jill.rank, 1);
  assert.match(body.reason, /TMDb/);
  assert.equal((await api('GET', '/api/title?media=movie&key=tmdb%3A1')).status, 404);
});

test('TITLE-08: a suggested title nobody holds still has a page, from its suggestion or its id', async () => {
  const seed = encodeURIComponent(JSON.stringify({ title: 'Kind of Blue', artist: 'Miles Davis', year: 1959, mbid: 'rg-kob', kind: 'album', listens: 400000 }));
  const seeded = await api('GET', `/api/title?media=music&key=mbid%3Arg-kob&about=0&item=${seed}`);
  assert.equal(seeded.status, 200);
  assert.deepEqual([seeded.body.item.title, seeded.body.item.artist, seeded.body.item.year], ['Kind of Blue', 'Miles Davis', 1959]);
  assert.equal(seeded.body.item.listens, undefined, 'only entry fields');
  assert.deepEqual(seeded.body.appearances, []);
  const byId = await api('GET', '/api/title?media=music&key=mbid%3Arg-songs&about=0');
  assert.equal(byId.status, 200);
  assert.equal(byId.body.item.title, 'Songs in the Key of Life');
  // A seed for another title doesn't vouch for this one, and an id no provider knows has no page.
  assert.equal((await api('GET', `/api/title?media=music&key=mbid%3Arg-other&item=${seed}`)).status, 404);
  assert.equal((await api('GET', '/api/title?media=movie&key=tmdb%3A1&item=%7Bnot%20json')).status, 404);
});

test('TITLE-05: about=0 answers from stored data without asking a provider', async () => {
  const { status, body } = await api('GET', '/api/title?media=movie&key=tmdb%3A278&about=0');
  assert.equal(status, 200);
  assert.equal(body.pending, true);
  assert.deepEqual(body.about, {});
  assert.ok(body.appearances.length >= 2);
});

test('SUGGEST-02/06: TMDb suggestions say what is missing instead of failing quietly', async () => {
  assert.equal((await api('GET', '/api/tmdb/suggest?media=movie&decades=1980&criteria=action')).status, 404, 'no key configured');
  assert.equal((await api('GET', '/api/tmdb/browse?media=music&decade=1980')).status, 422, 'TMDb has no music');
});
