import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmby, criterionMatches, toEntry } from '../server/providers/emby.js';
import { goatsInOrder } from '../server/model.js';

const KEY = 'emby-secret-key';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const LIBRARY = [
  { Id: 'm1', Type: 'Movie', Name: 'Die Hard', ProductionYear: 1988, Genres: ['Action', 'Thriller'], ProviderIds: { Tmdb: '562', Imdb: 'tt0095016' } },
  { Id: 'm2', Type: 'Movie', Name: 'Aliens', ProductionYear: 1986, Genres: ['Science Fiction', 'Action'], ProviderIds: { Imdb: 'tt0090605' } },
  { Id: 'm3', Type: 'Movie', Name: 'Amélie', ProductionYear: 2001, Genres: ['Comedy', 'Romance'], ProviderIds: {} },
  { Id: 'm4', Type: 'Movie', Name: 'Undated', Genres: ['Action'], ProviderIds: {} },
  { Id: 's1', Type: 'Series', Name: 'Cheers', ProductionYear: 1982, EndDate: '1993-05-20T00:00:00Z', Status: 'Ended', Genres: ['Comedy'], ProviderIds: { Tmdb: '3943' } },
  { Id: 's2', Type: 'Series', Name: 'Severance', ProductionYear: 2022, Status: 'Continuing', Genres: ['Drama'], ProviderIds: { Tmdb: '95396' } },
  { Id: 'a1', Type: 'MusicAlbum', Name: 'Blue', ProductionYear: 1971, AlbumArtist: 'Joni Mitchell', Genres: ['Folk'], ProviderIds: { MusicBrainzReleaseGroup: 'blue-rg' } },
  { Id: 'a2', Type: 'MusicAlbum', Name: 'Purple Rain', ProductionYear: 1984, AlbumArtist: 'Prince', Genres: ['Pop', 'Rock'], ProviderIds: {} },
];

/** A fake Emby: answers the calls the provider makes and records each one. */
function fakeEmby({ sessions = [], playlists = [], played = {}, users = [{ Id: 'u-jack', Name: 'Jack' }, { Id: 'u-house', Name: 'House' }] } = {}) {
  const calls = [];
  const state = { playlists: playlists.map((p) => ({ ...p, items: [...(p.items ?? [])] })), nextId: 1 };
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    const q = Object.fromEntries(u.searchParams);
    const method = opts.method ?? 'GET';
    calls.push({ method, path: u.pathname, q, headers: opts.headers });
    const path = u.pathname.replace(/^\/emby/, '');
    if (path === '/System/Info/Public') return json({ Id: 'srv1', ServerName: 'home' });
    if (path === '/Items' && q.ParentId) return json({ Items: [{ Id: `${q.ParentId}-t1` }, { Id: `${q.ParentId}-t2` }] });
    if (path === '/Items') {
      const start = Number(q.StartIndex ?? 0);
      const limit = Number(q.Limit ?? 100);
      return json({ Items: LIBRARY.slice(start, start + limit), TotalRecordCount: LIBRARY.length });
    }
    if (path === '/Users') return json(users);
    if (path === '/Sessions' && method === 'GET') return json(sessions);
    if (/^\/Sessions\/[^/]+\/Playing$/.test(path)) return new Response(null, { status: 204 });
    if (path === '/Shows/NextUp') return json({ Items: q.SeriesId === 's1' ? [{ Id: 'ep-next' }] : [] });
    if (/^\/Shows\/[^/]+\/Episodes$/.test(path)) return json({ Items: [{ Id: 'ep-1' }] });
    if (/^\/Users\/[^/]+\/Items$/.test(path)) {
      const owner = path.split('/')[2];
      if (q.Filters === 'IsPlayed') {
        // Like Emby 4.8+: a list leaves PlayCount at 0 unless asked for UserDataPlayCount.
        const counted = q.Fields?.split(',').includes('UserDataPlayCount');
        const mine = (played[owner] ?? []).map((i) => (counted ? i : { ...i, UserData: { ...i.UserData, PlayCount: 0 } }));
        const start = Number(q.StartIndex ?? 0);
        return json({ Items: mine.slice(start, start + Number(q.Limit ?? 100)), TotalRecordCount: mine.length });
      }
      return json({ Items: state.playlists.filter((p) => p.owner === owner).map((p) => ({ Id: p.Id, Name: p.Name })) });
    }
    if (path === '/Playlists' && method === 'POST') {
      const p = { Id: `pl${state.nextId++}`, Name: q.Name, owner: q.UserId, mediaType: q.MediaType, items: q.Ids.split(',') };
      state.playlists.push(p);
      return json({ Id: p.Id });
    }
    const pl = /^\/Playlists\/([^/]+)\/Items$/.exec(path);
    if (pl) {
      const p = state.playlists.find((x) => x.Id === pl[1]);
      if (method === 'GET') return json({ Items: p.items.map((id, i) => ({ Id: id, PlaylistItemId: `e${i}` })) });
      if (method === 'DELETE') {
        const gone = new Set(q.EntryIds.split(',').map((e) => Number(e.slice(1))));
        p.items = p.items.filter((_id, i) => !gone.has(i));
        return new Response(null, { status: 204 });
      }
      if (method === 'POST') { p.items.push(...q.Ids.split(',')); return new Response(null, { status: 204 }); }
    }
    return json({ error: `unhandled ${method} ${path}` }, 404);
  };
  return { calls, state, fetchImpl };
}

const emby = (fake, opts = {}) => createEmby({ url: 'http://192.168.1.2:8096/', key: KEY, fetchImpl: fake.fetchImpl, ...opts });

test('EMBY-01: library items become entries with their ids, years and airing span', () => {
  const show = toEntry(LIBRARY[4]);
  assert.deepEqual([show.media, show.tmdb, show['aired-from'], show['aired-to']], ['tv', 3943, 1982, 1993]);
  assert.equal(toEntry(LIBRARY[5])['aired-to'], undefined, 'a show still on has no end');
  const album = toEntry(LIBRARY[6]);
  assert.deepEqual([album.mbid, album.artist, album.year, album.tmdb], ['blue-rg', 'Joni Mitchell', 1971, undefined]);
  assert.equal(toEntry({ Id: 'x', Type: 'Episode', Name: 'Pilot' }), null);
});

test('EMBY-01: entries match by TMDb, IMDb or MusicBrainz id, else by title and year', async () => {
  const e = emby(fakeEmby());
  assert.equal((await e.find('movie', { title: 'Something Else', tmdb: 562 }))?.emby, 'm1');
  assert.equal((await e.find('movie', { title: 'Aliens', year: 1990, imdb: 'tt0090605' }))?.emby, 'm2');
  assert.equal((await e.find('movie', { title: 'amelie', year: 2001 })), null, 'accents count; the title must match');
  assert.equal((await e.find('movie', { title: 'Amélie', year: 2001 }))?.emby, 'm3');
  assert.equal((await e.find('music', { title: 'Blue', mbid: 'blue-rg' }))?.emby, 'a1');
  assert.equal((await e.find('music', { title: 'Purple Rain', artist: 'Prince', year: 1984 }))?.emby, 'a2');
  assert.equal((await e.find('music', { title: 'Purple Rain', artist: 'Someone', year: 1984 })), null, 'an album needs its artist too');
  assert.equal((await e.find('tv', { title: 'Die Hard', tmdb: 562 })), null, 'TMDb ids are per category');
});

test('EMBY-01: the library is read once, in pages, and kept in memory', async () => {
  const fake = fakeEmby();
  const e = emby(fake);
  await Promise.all([e.find('movie', { tmdb: 562 }), e.genres('movie')]);
  await e.find('movie', { tmdb: 1 });
  const reads = fake.calls.filter((c) => c.path === '/emby/Items' && !c.q.ParentId);
  assert.equal(reads.length, 1);
});

test('EMBY-11: the key travels in a header, never in a URL', async () => {
  const fake = fakeEmby({ sessions: [{ Id: 'sess1', SupportsRemoteControl: true, DeviceName: 'Living Room', UserId: 'u-jack' }] });
  const e = emby(fake);
  await e.title('movie', { tmdb: 562 });
  await e.play('sess1', 'movie', 'm1');
  assert.ok(fake.calls.length > 2);
  for (const c of fake.calls) {
    assert.equal(c.headers['X-Emby-Token'], KEY);
    assert.ok(!JSON.stringify(c.q).includes(KEY));
  }
});

test('EMBY-02/04: a title in the library carries its id and Emby web app link', async () => {
  const t = await emby(fakeEmby()).title('movie', { tmdb: 562 });
  assert.deepEqual(t, { id: 'm1', web: 'http://192.168.1.2:8096/web/index.html#!/item?id=m1&serverId=srv1' });
  assert.ok(!t.web.includes(KEY));
  assert.equal(await emby(fakeEmby()).title('movie', { tmdb: 999 }), null);
});

test('EMBY-03: only clients that take remote control and play the category are offered', async () => {
  const fake = fakeEmby({ sessions: [
    { Id: 'tv', SupportsRemoteControl: true, DeviceName: 'Apple TV', Client: 'Emby for Apple TV', UserName: 'Jack', PlayableMediaTypes: ['Audio', 'Video'] },
    { Id: 'speaker', SupportsRemoteControl: true, DeviceName: 'Kitchen', PlayableMediaTypes: ['Audio'] },
    { Id: 'dash', SupportsRemoteControl: false, DeviceName: 'Dashboard' },
  ] });
  const e = emby(fake);
  assert.deepEqual((await e.sessions('movie')).map((s) => s.id), ['tv']);
  assert.deepEqual((await e.sessions('music')).map((s) => s.id), ['tv', 'speaker']);
});

test('EMBY-03: clients are listed most recently active first', async () => {
  const fake = fakeEmby({ sessions: [
    { Id: 'old', SupportsRemoteControl: true, DeviceName: 'iPad', LastActivityDate: '2026-12-12T18:04:21Z' },
    { Id: 'new', SupportsRemoteControl: true, DeviceName: 'iPad', LastActivityDate: '2026-12-12T20:17:16Z' },
  ] });
  const s = await emby(fake).sessions('movie');
  assert.deepEqual(s.map((x) => x.id), ['new', 'old']);
  assert.equal(s[0].lastActive, '2026-12-12T20:17:16Z');
});

test('EMBY-01: copies of one title count once', async () => {
  const twin = { Id: 'm1b', Type: 'Movie', Name: 'Die Hard', ProductionYear: 1988, Genres: ['Action'], ProviderIds: { Tmdb: '562' } };
  const fake = fakeEmby();
  const base = fake.fetchImpl;
  fake.fetchImpl = async (url, opts) => {
    const u = new URL(url);
    if (u.pathname === '/emby/Items' && !u.searchParams.get('ParentId')) return json({ Items: [...LIBRARY, twin], TotalRecordCount: LIBRARY.length + 1 });
    return base(url, opts);
  };
  const e = emby(fake);
  assert.deepEqual((await e.discover('movie', 1980, { q: 'die hard' })).map((r) => r.emby), ['m1']);
  assert.equal((await e.genres('movie')).find((g) => g.name === 'Action').count, 3);
});

test('EMBY-03: play sends a movie, an album\'s tracks, or a show\'s next episode', async () => {
  const fake = fakeEmby({ sessions: [{ Id: 'sess1', SupportsRemoteControl: true, DeviceName: 'Apple TV', UserId: 'u-jack' }] });
  const e = emby(fake);
  const played = () => fake.calls.filter((c) => c.path.endsWith('/Playing')).at(-1).q;
  await e.play('sess1', 'movie', 'm1');
  assert.deepEqual(played(), { ItemIds: 'm1', PlayCommand: 'PlayNow' });
  await e.play('sess1', 'music', 'a1');
  assert.equal(played().ItemIds, 'a1-t1,a1-t2');
  await e.play('sess1', 'tv', 's1');
  assert.equal(played().ItemIds, 'ep-next');
  assert.equal(fake.calls.find((c) => c.path === '/emby/Shows/NextUp').q.UserId, 'u-jack', 'next up for the person on that client');
  await e.play('sess1', 'tv', 's2');
  assert.equal(played().ItemIds, 'ep-1', 'nothing next up: the first episode');
  await assert.rejects(e.play('gone', 'movie', 'm1'), /no longer accepting/);
});

test('EMBY-05: a matrix\'s GOATs in order, decade by decade and criterion by criterion, each title once', () => {
  const g = (title, year) => ({ entries: [{ title, year }] });
  const matrix = {
    decades: [1990, 1980],
    criteria: ['action', 'war'],
    cells: [
      { decade: 1990, criterion: 'war', ...g('Saving Private Ryan', 1998) },
      { decade: 1980, criterion: 'war', ...g('Aliens', 1986) },
      { decade: 1980, criterion: 'action', ...g('Aliens', 1986) },
      { decade: 1990, criterion: 'action', ...g('Heat', 1995) },
      { decade: 2000, criterion: 'action', ...g('Hidden', 2005) },
    ],
  };
  assert.deepEqual(goatsInOrder(matrix).map((e) => e.title), ['Aliens', 'Heat', 'Saving Private Ryan']);
});

test('EMBY-05/06: saving creates the playlist once, then replaces what it holds', async () => {
  const fake = fakeEmby();
  const e = emby(fake);
  const first = await e.savePlaylist('u-jack', 'Jack’s GOAT movies', 'movie', ['m1', 'm2']);
  assert.equal(first.replaced, false);
  assert.match(first.web, /#!\/item\?id=pl1&serverId=srv1$/);
  const second = await e.savePlaylist('u-jack', 'Jack’s GOAT movies', 'movie', ['m3', 'm1']);
  assert.equal(second.replaced, true);
  assert.equal(fake.state.playlists.length, 1);
  assert.deepEqual(fake.state.playlists[0].items, ['m3', 'm1']);
  assert.equal(fake.state.playlists[0].mediaType, 'Video');
});

test('EMBY-05: an album playlist holds each album\'s tracks, and long lists go in chunks', async () => {
  const fake = fakeEmby();
  const e = emby(fake);
  const albums = Array.from({ length: 30 }, (_, i) => `al${i}`);
  await e.savePlaylist('u-jack', 'Jack’s GOAT albums', 'music', albums);
  const [p] = fake.state.playlists;
  assert.equal(p.mediaType, 'Audio');
  assert.equal(p.items.length, 60);
  assert.deepEqual(p.items.slice(0, 3), ['al0-t1', 'al0-t2', 'al1-t1']);
  assert.ok(fake.calls.filter((c) => c.path.startsWith('/emby/Playlists')).length > 1);
});

test('EMBY-07: a playlist goes to the Emby user named like the profile, else the default user', async () => {
  const e = emby(fakeEmby(), { user: 'house' });
  assert.deepEqual(await e.userFor('jack'), { id: 'u-jack', name: 'Jack' });
  assert.deepEqual(await e.userFor('Jill'), { id: 'u-house', name: 'House' });
  assert.equal(await emby(fakeEmby()).userFor('Jill'), null);
});

test('EMBY-09: discovery keeps to the decade, criterion matches first, narrowed by text', async () => {
  const e = emby(fakeEmby());
  const eighties = await e.discover('movie', 1980, { criterion: 'sci-fi' });
  assert.deepEqual(eighties.map((r) => [r.title, Boolean(r.match)]), [['Aliens', true], ['Die Hard', false]]);
  assert.ok(eighties.every((r) => r.source === 'emby' && !('genres' in r)));
  assert.deepEqual((await e.discover('movie', 1980, { q: 'die' })).map((r) => r.title), ['Die Hard']);
  assert.deepEqual((await e.discover('tv', 1990, {})).map((r) => r.title), ['Cheers'], 'a show on the air in the decade');
  assert.deepEqual((await e.discover('music', 1980, { q: 'prince' })).map((r) => r.title), ['Purple Rain'], 'artist text counts');
});

test('EMBY-09: within criterion matches and the rest, the most played come first, every user\'s plays added', async () => {
  const twin = { Id: 'm2b', Type: 'Movie', Name: 'Aliens', ProductionYear: 1986, Genres: ['Action'], ProviderIds: { Imdb: 'tt0090605' } };
  const played = {
    'u-jack': [
      { Id: 'm2', Type: 'Movie', UserData: { PlayCount: 0, Played: true } },
      { Id: 'ep1', Type: 'Episode', SeriesId: 's1', UserData: { PlayCount: 2, Played: true } },
      { Id: 'ep2', Type: 'Episode', SeriesId: 's1', UserData: { Played: true } },
    ],
    'u-house': [
      { Id: 'm2b', Type: 'Movie', UserData: { PlayCount: 1, Played: true } },
      { Id: 'm1', Type: 'Movie', UserData: { PlayCount: 0, Played: true } },
      { Id: 'a2-t1', Type: 'Audio', AlbumId: 'a2', UserData: { PlayCount: 3, Played: true } },
    ],
  };
  const fake = fakeEmby({ played });
  const base = fake.fetchImpl;
  fake.fetchImpl = async (url, opts) => {
    const u = new URL(url);
    if (u.pathname === '/emby/Items' && !u.searchParams.get('ParentId')) return json({ Items: [...LIBRARY, twin], TotalRecordCount: LIBRARY.length + 1 });
    return base(url, opts);
  };
  const e = emby(fake);
  const eighties = await e.discover('movie', 1980, {});
  assert.deepEqual(eighties.map((r) => [r.title, r.plays]), [['Aliens', 2], ['Die Hard', 1]], 'a copy\'s plays count for its title; played with no count is one play');
  const action = await e.discover('movie', 1980, { criterion: 'sci-fi' });
  assert.deepEqual(action.map((r) => r.title), ['Aliens', 'Die Hard']);
  assert.deepEqual((await e.discover('tv', 1980, {})).map((r) => [r.title, r.plays]), [['Cheers', 3]], 'a show counts its episodes\' plays');
  assert.deepEqual((await e.discover('music', 1980, {})).map((r) => [r.title, r.plays]), [['Purple Rain', 3]], 'an album counts its tracks\' plays');
  assert.deepEqual((await e.discover('music', 1970, {})).map((r) => [r.title, r.plays]), [['Blue', 0]]);
});

test('EMBY-12/14: suggestions fill a criterion\'s decades by plays and offer genres the matrix lacks', async () => {
  const played = { 'u-jack': [{ Id: 'm2', Type: 'Movie', UserData: { PlayCount: 4, Played: true } }, { Id: 'm1', Type: 'Movie', UserData: { PlayCount: 1, Played: true } }, { Id: 'm3', Type: 'Movie', UserData: { PlayCount: 2, Played: true } }] };
  const e = emby(fakeEmby({ played }));
  const s = await e.suggest('movie', [1980, 2000], ['action', 'best car chase']);
  assert.deepEqual(s.fill.action[1980].map((r) => [r.title, r.plays]), [['Aliens', 4], ['Die Hard', 1]], 'most played first');
  assert.deepEqual(s.fill.action[2000], []);
  assert.equal(s.fill['best car chase'], undefined, 'a criterion no genre names gets nothing');
  const cols = s.columns.map((c) => c.criterion);
  assert.ok(!cols.includes('action'), 'never a genre the matrix has');
  assert.ok(cols.includes('comedy') && cols.includes('science fiction'), 'titles in all decades but one is enough');
  assert.deepEqual(s.columns.find((c) => c.criterion === 'science fiction').decades[1980].top.map((r) => r.title), ['Aliens']);
  assert.ok(!(await e.suggest('movie', [1980], [])).columns.some((c) => c.criterion === 'romance'), 'a single decade allows no gaps');
});

test('EMBY-17: a title nobody has played is never suggested, nor makes a suggested criterion', async () => {
  const played = { 'u-jack': [{ Id: 'm2', Type: 'Movie', UserData: { PlayCount: 4, Played: true } }] };
  const s = await emby(fakeEmby({ played })).suggest('movie', [1980, 2000], ['action']);
  assert.deepEqual(s.fill.action[1980].map((r) => r.title), ['Aliens'], 'Die Hard is unplayed');
  assert.ok(!s.columns.some((c) => c.criterion === 'comedy' || c.criterion === 'thriller'), 'only unplayed titles hold these genres');
  assert.ok(s.columns.some((c) => c.criterion === 'science fiction'));
});

test('EMBY-09: criteria match genres spelled the Emby way', () => {
  assert.ok(criterionMatches('sci-fi', ['Science Fiction']));
  assert.ok(criterionMatches('Animated', ['Animation']));
  assert.ok(criterionMatches('hip-hop', ['Rap']));
  assert.ok(!criterionMatches('best car chase', ['Action']));
});

test('EMBY-10: genres for a category, most-held first', async () => {
  const genres = await emby(fakeEmby()).genres('movie');
  assert.deepEqual(genres[0], { name: 'Action', count: 3 });
  assert.deepEqual(genres.map((g) => g.name).slice(1), ['Comedy', 'Romance', 'Science Fiction', 'Thriller']);
  const left = await emby(fakeEmby()).genres('movie', ['sci-fi', 'comedy']);
  assert.deepEqual(left.map((g) => g.name), ['Action', 'Romance', 'Thriller'], 'criteria the matrix has, by any spelling, are left out');
});

test('EMBY-11: an unreachable server says where it was looking', async () => {
  const e = createEmby({ url: 'http://192.168.1.2:8096', key: KEY, fetchImpl: async () => { throw new TypeError('fetch failed', { cause: { code: 'EHOSTUNREACH' } }); } });
  await assert.rejects(e.genres('movie'), /Emby unreachable at http:\/\/192\.168\.1\.2:8096: EHOSTUNREACH/);
});

test('EMBY-05/07/08: the server saves a profile\'s playlist to their account, never for TV', async () => {
  const { cp, mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { createServer } = await import('../server/index.js');
  const dir = await mkdtemp(join(tmpdir(), 'media-goat-emby-'));
  await cp(fileURLToPath(new URL('../data/profiles', import.meta.url)), join(dir, 'profiles'), { recursive: true });
  const saved = [];
  const stub = {
    name: 'emby', configured: true, defaultUser: null,
    find: async (_m, e) => (e.tmdb % 2 ? { emby: `id${e.tmdb}` } : null),
    title: async (_m, e) => ({ id: `id${e.tmdb}`, web: 'http://emby/web' }),
    userFor: async (name) => (name === 'Jack' ? { id: 'u-jack', name: 'Jack' } : null),
    savePlaylist: async (userId, name, media, ids) => { saved.push({ userId, name, media, ids }); return { id: 'pl', replaced: false, web: 'http://emby/pl' }; },
  };
  const cache = { json: (_k, load) => load(), image: (_u, load) => load() };
  const server = createServer({ dir, providers: { cache, tmdb: { name: 'tmdb', configured: false }, musicbrainz: { name: 'musicbrainz', configured: true }, emby: stub } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (body) => {
    const res = await fetch(`${base}/api/emby/playlist`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try {
    assert.equal((await (await fetch(`${base}/api/config`)).json()).providers.emby, true);
    const ok = await post({ profile: 'jack', media: 'movie' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.name, 'Jack’s GOAT movies');
    assert.equal(saved[0].userId, 'u-jack');
    assert.ok(ok.body.goats > 0 && ok.body.goats < ok.body.of, 'GOATs not in the library are left out');
    assert.ok(saved[0].ids.every((id) => /^id\d*[13579]$/.test(id)));
    assert.equal((await post({ profile: 'jack', media: 'tv' })).status, 422);
    const jill = await post({ profile: 'jill', media: 'movie' });
    assert.equal(jill.status, 422);
    assert.match(jill.body.error, /No Emby user is named Jill, and EMBY_USER isn’t set/);
    const title = await (await fetch(`${base}/api/title?media=movie&key=tmdb:62`)).json();
    assert.deepEqual(title.emby, { id: 'id62', web: 'http://emby/web' });
  } finally {
    server.close();
  }
});
