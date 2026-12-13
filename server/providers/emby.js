// EMBY-01..11: an Emby media server on the local network (https://dev.emby.media).
// Configured by EMBY_URL, EMBY_API_KEY and, optionally, EMBY_USER.
//
// The library is read whole and kept in memory for a few minutes, then matched
// and filtered here. Nothing from Emby is written to disk, so the key and the
// server's private URLs never land in the cache (EMBY-11).

import { inDecade } from '../model.js';

const PAGE = 500;
const ADD_CHUNK = 50; // ids per playlist request, so a long album list stays a short URL
const MEDIA_OF = { Movie: 'movie', Series: 'tv', MusicAlbum: 'music' };
const MEDIA_TYPE = { movie: 'Video', tv: 'Video', music: 'Audio' };
const ITEM_ID = /^[A-Za-z0-9-]{1,64}$/;

const norm = (s) => String(s ?? '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const yearOf = (date) => (date ? Number(String(date).slice(0, 4)) || undefined : undefined);

export class EmbyError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

/** An Emby library item as an entry, plus its Emby id and genres. Null for anything that isn't a movie, show or album. */
export function toEntry(raw) {
  const media = MEDIA_OF[raw.Type];
  if (!media || !raw.Id || !raw.Name) return null;
  const ids = Object.fromEntries(Object.entries(raw.ProviderIds ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const out = { media, emby: raw.Id, title: raw.Name, genres: raw.Genres ?? [] };
  const start = raw.ProductionYear ?? yearOf(raw.PremiereDate);
  if (media === 'tv') {
    if (start) out['aired-from'] = start;
    if (raw.Status === 'Ended' && yearOf(raw.EndDate)) out['aired-to'] = yearOf(raw.EndDate);
  } else if (start) {
    out.year = start;
  }
  if (media === 'music') {
    const artist = raw.AlbumArtist ?? raw.AlbumArtists?.[0]?.Name ?? raw.Artists?.[0];
    if (artist) out.artist = artist;
    if (ids.musicbrainzreleasegroup) out.mbid = ids.musicbrainzreleasegroup;
  } else if (ids.tmdb && Number(ids.tmdb)) {
    out.tmdb = Number(ids.tmdb);
  }
  if (ids.imdb) out.imdb = ids.imdb;
  return out;
}

/** EMBY-01: the keys an entry and a library item are matched on, ids first. */
export function matchKeys(media, e) {
  const keys = [];
  if (e.tmdb != null) keys.push(`tmdb:${e.tmdb}`);
  if (e.imdb) keys.push(`imdb:${e.imdb}`);
  if (e.mbid) keys.push(`mbid:${e.mbid}`);
  const title = norm(e.title);
  const year = e.year ?? e['aired-from'];
  if (title && year) keys.push(media === 'music' ? `title:${title}|${norm(e.artist)}|${year}` : `title:${title}|${year}`);
  return keys;
}

// Starter criteria whose usual Emby genre is spelled differently.
const GENRE_ALIASES = {
  'sci fi': ['science fiction', 'sci fi fantasy', 'sci fi and fantasy'],
  animated: ['animation'],
  'hip hop': ['rap', 'hip hop rap'],
  'singer songwriter': ['singer songwriter'],
  'r b': ['rnb', 'r b soul'],
};

/** EMBY-09: does a criterion name one of these genres? */
export function criterionMatches(criterion, genres) {
  const c = norm(criterion);
  const names = new Set([c, ...(GENRE_ALIASES[c] ?? [])]);
  return genres.some((g) => names.has(norm(g)));
}

export function createEmby({ url, key, user, fetchImpl = fetch, now = Date.now, ttlMs = 5 * 60_000 }) {
  const base = String(url ?? '').replace(/\/+$/, '');
  const configured = Boolean(base && key);

  async function call(method, path, params = {}) {
    const target = new URL(`${base}/emby${path}`);
    for (const [k, v] of Object.entries(params)) if (v != null) target.searchParams.set(k, String(v));
    let res;
    try {
      // EMBY-11: the key goes in a header, never in a URL a log might keep.
      res = await fetchImpl(target, { method, headers: { 'X-Emby-Token': key, accept: 'application/json' } });
    } catch (err) {
      throw new EmbyError(`Emby unreachable at ${base}: ${err.cause?.code ?? err.message}`);
    }
    if (!res.ok) throw new EmbyError(`Emby ${res.status} for ${path}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  let library = null;
  let libraryAt = 0;
  let loading = null;

  /** Every movie, show and album, by category, with a lookup by match key. */
  function load() {
    if (library && now() - libraryAt < ttlMs) return Promise.resolve(library);
    loading ??= (async () => {
      const raw = [];
      for (let start = 0; ; start += PAGE) {
        const page = await call('GET', '/Items', {
          Recursive: 'true',
          IncludeItemTypes: 'Movie,Series,MusicAlbum',
          Fields: 'ProviderIds,Genres,ProductionYear,PremiereDate,EndDate,Status',
          StartIndex: start,
          Limit: PAGE,
        });
        const items = page?.Items ?? [];
        raw.push(...items);
        if (!items.length || raw.length >= (page.TotalRecordCount ?? 0)) break;
      }
      const next = { movie: { items: [], byKey: new Map() }, tv: { items: [], byKey: new Map() }, music: { items: [], byKey: new Map() } };
      for (const r of raw) {
        const e = toEntry(r);
        if (!e) continue;
        const shelf = next[e.media];
        const keys = matchKeys(e.media, e);
        // A second copy (another version, or a file identified as the same title) is one title.
        if (keys.some((k) => shelf.byKey.has(k))) continue;
        shelf.items.push(e);
        for (const k of keys) shelf.byKey.set(k, e);
      }
      library = next;
      libraryAt = now();
      return library;
    })().finally(() => { loading = null; });
    return loading;
  }

  let serverId;
  async function webUrl(id) {
    serverId ??= (await call('GET', '/System/Info/Public'))?.Id;
    return `${base}/web/index.html#!/item?id=${encodeURIComponent(id)}${serverId ? `&serverId=${encodeURIComponent(serverId)}` : ''}`;
  }

  /** An album's tracks, disc by disc, in order. */
  async function tracks(albumId) {
    const d = await call('GET', '/Items', { ParentId: albumId, IncludeItemTypes: 'Audio', Recursive: 'true', SortBy: 'ParentIndexNumber,IndexNumber,SortName' });
    return (d?.Items ?? []).map((t) => t.Id);
  }

  /** What playing a library item means: a movie itself, an album's tracks, a show's next episode. */
  async function playable(media, id, userId) {
    if (media === 'music') return tracks(id);
    if (media === 'movie') return [id];
    const next = await call('GET', '/Shows/NextUp', { SeriesId: id, UserId: userId, Limit: 1 });
    if (next?.Items?.[0]) return [next.Items[0].Id];
    const first = await call('GET', `/Shows/${encodeURIComponent(id)}/Episodes`, { UserId: userId, Limit: 1 });
    return first?.Items?.[0] ? [first.Items[0].Id] : [];
  }

  async function sessions(media) {
    const want = MEDIA_TYPE[media] ?? 'Video';
    return (await call('GET', '/Sessions') ?? [])
      .filter((s) => s.Id && s.SupportsRemoteControl && (!s.PlayableMediaTypes?.length || s.PlayableMediaTypes.includes(want)))
      .map((s) => ({ id: s.Id, device: s.DeviceName, client: s.Client, user: s.UserName, userId: s.UserId, lastActive: s.LastActivityDate }))
      // Most recently used first: two devices can share a name, and an idle app's session lingers.
      .sort((a, b) => String(b.lastActive ?? '').localeCompare(String(a.lastActive ?? '')));
  }

  return {
    name: 'emby',
    configured,
    defaultUser: user || null,

    /** EMBY-01: the library item this entry is, or null. */
    async find(media, entry) {
      const shelf = (await load())[media];
      for (const k of matchKeys(media, entry)) if (shelf.byKey.has(k)) return shelf.byKey.get(k);
      return null;
    },

    /** EMBY-01/02: what a title page needs to offer Play. */
    async title(media, entry) {
      const item = await this.find(media, entry);
      return item ? { id: item.emby, web: await webUrl(item.emby) } : null;
    },

    /**
     * EMBY-09 / MATRIX-14: library items in the decade, criterion matches
     * first, narrowed by text. Items with no year are left out, since
     * nothing says they belong to the decade.
     */
    async discover(media, decade, { criterion, q } = {}) {
      const want = norm(q);
      const found = (await load())[media].items
        .filter((e) => (e.year ?? e['aired-from']) != null && inDecade(media, e, decade))
        .filter((e) => !want || norm(`${e.title} ${e.artist ?? ''}`).includes(want))
        .map((e) => ({ e, hit: Boolean(criterion) && criterionMatches(criterion, e.genres) }));
      found.sort((a, b) => Number(b.hit) - Number(a.hit) || a.e.title.localeCompare(b.e.title));
      return found.map(({ e, hit }) => {
        const { media: _m, genres: _g, ...entry } = e;
        return { source: 'emby', ...entry, ...(hit ? { match: true } : {}) };
      });
    },

    /** EMBY-10: the library's genres for a category, most-held first, leaving out any these criteria already name. */
    async genres(media, taken = []) {
      const counts = new Map();
      for (const e of (await load())[media].items) {
        for (const g of e.genres) counts.set(g, (counts.get(g) ?? 0) + 1);
      }
      return [...counts].filter(([g]) => !taken.some((c) => criterionMatches(c, [g]))).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    },

    /** EMBY-03: the clients that will take a play command. */
    sessions,

    /** EMBY-03: start playback of a library item on a client. */
    async play(sessionId, media, id) {
      if (!ITEM_ID.test(String(id)) || !ITEM_ID.test(String(sessionId))) throw new EmbyError('bad Emby id', 422);
      const session = (await sessions(media)).find((s) => s.id === sessionId);
      if (!session) throw new EmbyError('That Emby client is no longer accepting remote control.', 409);
      const ids = await playable(media, id, session.userId);
      if (!ids.length) throw new EmbyError('Emby has nothing playable for this title.', 404);
      await call('POST', `/Sessions/${encodeURIComponent(sessionId)}/Playing`, { ItemIds: ids.join(','), PlayCommand: 'PlayNow' });
      return session;
    },

    /** EMBY-07: the Emby user named like the profile, else the configured default. */
    async userFor(name) {
      const users = (await call('GET', '/Users')) ?? [];
      const named = (n) => n && users.find((u) => u.Name?.toLocaleLowerCase() === String(n).toLocaleLowerCase());
      const u = named(name) ?? named(user);
      return u ? { id: u.Id, name: u.Name } : null;
    },

    /** EMBY-05/06: save the playlist, replacing what a playlist of that name held. */
    async savePlaylist(userId, name, media, itemIds) {
      const ids = media === 'music' ? (await Promise.all(itemIds.map(tracks))).flat() : itemIds;
      if (!ids.length) throw new EmbyError('Emby has nothing playable for these GOATs.', 404);
      const chunks = [];
      for (let i = 0; i < ids.length; i += ADD_CHUNK) chunks.push(ids.slice(i, i + ADD_CHUNK));
      const mine = await call('GET', `/Users/${encodeURIComponent(userId)}/Items`, { IncludeItemTypes: 'Playlist', Recursive: 'true' });
      let id = (mine?.Items ?? []).find((p) => p.Name === name)?.Id;
      const replaced = Boolean(id);
      if (id) {
        const held = await call('GET', `/Playlists/${encodeURIComponent(id)}/Items`, { UserId: userId });
        const entryIds = (held?.Items ?? []).map((i) => i.PlaylistItemId).filter(Boolean);
        for (let i = 0; i < entryIds.length; i += ADD_CHUNK) {
          await call('DELETE', `/Playlists/${encodeURIComponent(id)}/Items`, { EntryIds: entryIds.slice(i, i + ADD_CHUNK).join(',') });
        }
      } else {
        const made = await call('POST', '/Playlists', { Name: name, Ids: chunks.shift().join(','), MediaType: MEDIA_TYPE[media], UserId: userId });
        id = made?.Id;
        if (!id) throw new EmbyError('Emby did not return the new playlist.');
      }
      for (const chunk of chunks) {
        await call('POST', `/Playlists/${encodeURIComponent(id)}/Items`, { Ids: chunk.join(','), UserId: userId });
      }
      return { id, replaced, items: ids.length, web: await webUrl(id) };
    },

    /** Art for a library item with nothing else to show, through the server (EMBY-11). */
    async image(id, kind) {
      if (!ITEM_ID.test(String(id))) throw new EmbyError('bad Emby id', 422);
      const target = new URL(`${base}/emby/Items/${id}/Images/${kind === 'backdrop' ? 'Backdrop' : 'Primary'}`);
      target.searchParams.set('maxWidth', kind === 'backdrop' ? '1280' : '500');
      const res = await fetchImpl(target, { headers: { 'X-Emby-Token': key } }).catch(() => null);
      if (!res?.ok) throw new EmbyError('no art', 404);
      return { body: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') ?? 'image/jpeg' };
    },
  };
}
