import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCache } from '../server/providers/cache.js';
import { createListenBrainz } from '../server/providers/listenbrainz.js';
import { BROAD_GENRES, createWikidata, genreNames } from '../server/providers/wikidata.js';
import { USER_AGENT } from '../server/providers/musicbrainz.js';

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const WD = 'http://www.wikidata.org/entity/';

// Genres by every name they go by, with how many studio albums each holds.
const GENRES = [
  { qid: 'Q11399', names: ['rock music', 'rock'], albums: 9000 },
  { qid: 'Q49451', names: ['progressive rock', 'prog rock', 'prog'], albums: 800 },
  { qid: 'Q45981', names: ['rhythm and blues', 'R&B'], albums: 1800 },
  { qid: 'Q850412', names: ['contemporary R&B', 'R&B'], albums: 1700 },
  { qid: 'Q999', names: ['vaporwave'], albums: 0 },
];

// Albums by genre and year; a genre's rows include its direct subgenres', as the query does.
const ALBUMS = {
  Q49451: [
    { rg: 'rg-dsotm', title: 'The Dark Side of the Moon', artist: 'Pink Floyd', y: 1973 },
    { rg: 'rg-ctte', title: 'Close to the Edge', artist: 'Yes', y: 1972 },
    { rg: 'rg-obscure', title: 'Nobody Heard This', artist: 'Nobody', y: 1975 },
    { rg: 'rg-wall', title: 'The Wall', artist: 'Pink Floyd', y: 1979 },
    { rg: 'rg-ok', title: 'OK Computer', artist: 'Radiohead', y: 1997 },
  ],
};
ALBUMS.Q11399 = [...ALBUMS.Q49451, { rg: 'rg-nevermind', title: 'Nevermind', artist: 'Nirvana', y: 1991 }];
ALBUMS.Q8341 = [{ rg: 'rg-kob', title: 'Kind of Blue', artist: 'Miles Davis', y: 1959 }, { rg: 'rg-bitches', title: 'Bitches Brew', artist: 'Miles Davis', y: 1970 }];
ALBUMS.Q37073 = [{ rg: 'rg-thriller', title: 'Thriller', artist: 'Michael Jackson', y: 1982 }, { rg: 'rg-rumours', title: 'Rumours', artist: 'Fleetwood Mac', y: 1977 }, { rg: 'rg-ok', title: 'OK Computer', artist: 'Radiohead', y: 1997 }];

const LISTENS = { 'rg-dsotm': 1161355, 'rg-wall': 1256285, 'rg-ctte': 90000, 'rg-ok': 2000000, 'rg-nevermind': 1500000, 'rg-kob': 400000, 'rg-bitches': 50000, 'rg-thriller': 900000, 'rg-rumours': 800000 };

function fakeWeb({ lbStatus = 200, wdFirst = [], lbFirst = [] } = {}) {
  const calls = [];
  const wdQueue = [...wdFirst];
  const lbQueue = [...lbFirst];
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push({ host: u.host, headers: opts.headers, body: opts.body, query: u.searchParams.get('query') });
    if (u.host === 'query.wikidata.org') {
      if (wdQueue.length) return wdQueue.shift();
      const q = u.searchParams.get('query');
      if (q.includes('VALUES ?name')) {
        const asked = [...q.matchAll(/"((?:[^"\\]|\\.)*)"@en/g)].map((m) => m[1]);
        const rows = GENRES.filter((g) => g.names.some((n) => asked.includes(n)))
          .sort((a, b) => b.albums - a.albums)
          .map((g) => ({ g: { value: WD + g.qid }, n: { value: String(g.albums) } }));
        return json({ results: { bindings: rows } });
      }
      if (q.includes('VALUES ?album')) {
        const all = Object.values(ALBUMS).flat();
        const rows = [...q.matchAll(/wd:A-([\w-]+)/g)].map((m) => all.find((a) => a.rg === m[1]))
          .map((a) => ({ album: { value: `${WD}A-${a.rg}` }, title: { value: a.title }, artist: { value: a.artist } }));
        return json({ results: { bindings: rows } });
      }
      const qid = q.match(/wdt:P136\/wdt:P279\? wd:(Q\d+)/)[1];
      const rows = (ALBUMS[qid] ?? []).map((a) => ({ album: { value: `${WD}A-${a.rg}` }, rg: { value: a.rg }, links: { value: String(a.links ?? 10) }, y: { value: String(a.y) } }));
      return json({ results: { bindings: rows } });
    }
    if (u.host === 'api.listenbrainz.org') {
      if (lbQueue.length) return lbQueue.shift();
      if (lbStatus !== 200) return json({ error: 'down' }, lbStatus);
      const ids = JSON.parse(opts.body).release_group_mbids;
      return json(ids.filter((id) => id in LISTENS).map((id) => ({ release_group_mbid: id, total_listen_count: LISTENS[id], total_user_count: 1 })), 200, { 'x-ratelimit-remaining': '29', 'x-ratelimit-reset-in': '4' });
    }
    throw new Error(`unexpected ${url}`);
  };
  return { calls, fetchImpl };
}

async function wikidata(fake, opts = {}) {
  const cache = createCache(await mkdtemp(join(tmpdir(), 'media-goat-wd-')));
  const naps = [];
  const sleep = async (ms) => { naps.push(ms); };
  const listenbrainz = createListenBrainz({ cache, fetchImpl: fake.fetchImpl, sleep, ...opts.lb });
  return { wd: createWikidata({ cache, listenbrainz, fetchImpl: fake.fetchImpl, sleep }), naps };
}

test('SUGGEST-08: a criterion goes by its genre\'s names, less "best", with or without "music"', () => {
  const names = genreNames('Best Hip-Hop');
  for (const n of ['hip-hop', 'hip hop', 'hip hop music', 'Hip-hop', 'HIP HOP']) assert.ok(names.includes(n), n);
  assert.ok(genreNames('r&b').includes('R&B'));
  assert.deepEqual(genreNames('   '), []);
});

test('SUGGEST-08: of the genres a name matches, the one with the most studio albums; none with no albums', async () => {
  const { wd } = await wikidata(fakeWeb());
  assert.equal(await wd.genreOf('prog'), 'Q49451');
  assert.equal(await wd.genreOf('greatest rock'), 'Q11399');
  assert.equal(await wd.genreOf('R&B'), 'Q45981');
  assert.equal(await wd.genreOf('vaporwave'), null);
  assert.equal(await wd.genreOf('best car chase'), null);
});

test('SUGGEST-09: a music cell fills with the decade\'s most-listened albums of its genre; unheard ones are left out', async () => {
  const { wd } = await wikidata(fakeWeb());
  const s = await wd.suggest([1970, 1990], ['prog', 'best album art']);
  assert.deepEqual(s.fill.prog[1970].map((e) => e.title), ['The Wall', 'The Dark Side of the Moon', 'Close to the Edge']);
  assert.deepEqual(s.fill.prog[1990].map((e) => [e.title, e.listens]), [['OK Computer', 2000000]]);
  const wall = s.fill.prog[1970][0];
  assert.deepEqual([wall.source, wall.kind, wall.mbid, wall.artist, wall.year], ['wikidata', 'album', 'rg-wall', 'Pink Floyd', 1979]);
  assert.match(wall.poster, /coverartarchive\.org\/release-group\/rg-wall\//);
  assert.equal(s.fill['best album art'], undefined, 'a criterion naming no genre gets nothing');
});

test('SUGGEST-10: suggested columns are broad genres the matrix lacks, by the genre or its name', async () => {
  const { wd } = await wikidata(fakeWeb());
  const s = await wd.suggest([1970, 1990], ['rock music', 'Jazz']);
  const cols = s.columns.map((c) => c.criterion);
  assert.ok(!cols.includes('rock') && !cols.includes('jazz'), 'never a genre the matrix has');
  assert.ok(cols.includes('pop'), 'albums in both decades');
  assert.ok(cols.every((c) => BROAD_GENRES.some((g) => g.name === c)));
  assert.deepEqual(s.columns.find((c) => c.criterion === 'pop').decades[1970].top.map((e) => e.title), ['Rumours']);
});

test('SUGGEST-11: the add panel lists a matched genre\'s albums, most listened first, and nothing otherwise', async () => {
  const { wd } = await wikidata(fakeWeb());
  const b = await wd.browse(1970, 'progressive rock');
  assert.equal(b.matched, true);
  assert.deepEqual(b.results.map((e) => e.title), ['The Wall', 'The Dark Side of the Moon', 'Close to the Edge']);
  assert.deepEqual(await wd.browse(1970, 'best album art'), { matched: false, results: [] });
});

test('SUGGEST-12: when ListenBrainz doesn\'t answer, no albums are suggested', async () => {
  const { wd } = await wikidata(fakeWeb({ lbStatus: 500 }));
  assert.deepEqual(await wd.suggest([1970], ['prog']), { fill: {}, columns: [] });
  await assert.rejects(wd.browse(1970, 'prog'), /ListenBrainz 500/);
});

test('SUGGEST-09: a decade draws on its 40 best-known albums only, by Wikipedia articles', async () => {
  const many = Array.from({ length: 45 }, (_, i) => ({ rg: `rg-many-${i}`, title: `Album ${i}`, artist: 'Band', y: 1985, links: 100 - i }));
  const saved = ALBUMS.Q49451;
  ALBUMS.Q49451 = many;
  for (const [i, a] of many.entries()) LISTENS[a.rg] = 1000 + i;
  try {
    const { wd } = await wikidata(fakeWeb());
    const b = await wd.browse(1980, 'prog');
    assert.equal(b.results.length, 40);
    assert.equal(b.results[0].title, 'Album 39', 'of the 40 best known, the most listened');
  } finally {
    ALBUMS.Q49451 = saved;
  }
});

test('METADATA-07: Wikidata and ListenBrainz get the project User-Agent, and a 429 from either is waited out', async () => {
  const fake = fakeWeb({
    wdFirst: [json({}, 429, { 'retry-after': '2' })],
    lbFirst: [json({}, 429, { 'x-ratelimit-reset-in': '3', 'x-ratelimit-remaining': '0' })],
  });
  const { wd, naps } = await wikidata(fake, { lb: { now: () => 0 } });
  const b = await wd.browse(1970, 'prog');
  assert.equal(b.results.length, 3);
  assert.ok(naps.includes(2000), 'Wikidata\'s Retry-After');
  assert.ok(naps.includes(3000), 'ListenBrainz\'s reset window');
  assert.ok(fake.calls.every((c) => c.headers['user-agent'] === USER_AGENT));
});

test('METADATA-07: each answer is cached, so a second matrix costs no requests', async () => {
  const fake = fakeWeb();
  const { wd } = await wikidata(fake);
  await wd.suggest([1970], ['prog']);
  const n = fake.calls.length;
  await wd.suggest([1970], ['prog']);
  assert.equal(fake.calls.length, n);
});
