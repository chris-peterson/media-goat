// METADATA-02/04: albums from MusicBrainz, art from Cover Art Archive.
// MusicBrainz asks clients to identify themselves and stay at or under one
// request per second: https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting

import pkg from '../../package.json' with { type: 'json' };

const API = 'https://musicbrainz.org/ws/2';
export const USER_AGENT = `media-goat/${pkg.version} ( https://github.com/chris-peterson/media-goat )`;
export const coverUrl = (mbid, size = 500) => `https://coverartarchive.org/release-group/${mbid}/front-${size}`;

/** A queue that starts at most one task per `intervalMs`. */
export function rateLimiter(intervalMs = 1000, { now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let next = 0;
  let chain = Promise.resolve();
  return (task) => {
    const run = chain.then(async () => {
      const wait = next - now();
      if (wait > 0) await sleep(wait);
      next = now() + intervalMs;
    });
    chain = run.catch(() => {});
    return run.then(task);
  };
}

const escape = (s) => s.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1');

export function createMusicBrainz({ cache, fetchImpl = fetch, limiter = rateLimiter(1000), retries = 3, backoffMs = 1500 }) {
  async function get(path, params) {
    const url = new URL(API + path);
    for (const [k, v] of Object.entries({ ...params, fmt: 'json' })) url.searchParams.set(k, v);
    return cache.json(`mb:${url}`, async () => {
      for (let attempt = 0; ; attempt++) {
        const res = await limiter(() => fetchImpl(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/json' } }));
        if (res.ok) return res.json();
        // 503 means "slow down": wait longer each time, then retry through the limiter.
        if (res.status === 503 && attempt < retries) {
          await new Promise((r) => setTimeout(r, backoffMs * (attempt + 1)));
          continue;
        }
        throw new Error(`MusicBrainz ${res.status}`);
      }
    });
  }

  return {
    name: 'musicbrainz',
    configured: true,

    /** TITLE-08: an album as an entry, for the page of one nobody holds. Shares about()'s cached lookup. */
    async album(mbid) {
      const r = await get(`/release-group/${encodeURIComponent(mbid)}`, { inc: 'artist-credits+genres+tags' });
      return {
        kind: 'album',
        mbid: r.id,
        title: r.title,
        artist: (r['artist-credit'] ?? []).map((c) => c.name + (c.joinphrase ?? '')).join('') || undefined,
        year: Number(String(r['first-release-date'] ?? '').slice(0, 4)) || undefined,
        poster: coverUrl(r.id),
      };
    },

    /** TITLE-01: what a title page shows about an album. */
    async about(mbid) {
      const r = await get(`/release-group/${encodeURIComponent(mbid)}`, { inc: 'artist-credits+genres+tags' });
      const top = (xs) => (xs ?? []).sort((a, b) => (b.count ?? 0) - (a.count ?? 0)).slice(0, 6).map((x) => x.name);
      return {
        released: r['first-release-date'] || undefined,
        artist: (r['artist-credit'] ?? []).map((c) => c.name + (c.joinphrase ?? '')).join('') || undefined,
        kinds: [r['primary-type'], ...(r['secondary-types'] ?? [])].filter(Boolean),
        genres: top(r.genres?.length ? r.genres : r.tags),
        musicbrainzUrl: `https://musicbrainz.org/release-group/${r.id}`,
        poster: coverUrl(r.id),
        tracks: await this.tracks(mbid).catch(() => undefined),
      };
    },

    /**
     * TITLE-01: the album's tracks, from its original release: the earliest
     * official one, and of those the shortest, so a later deluxe edition's
     * bonus tracks don't creep in. A vinyl original keeps its side letters.
     */
    async tracks(mbid) {
      const list = await get('/release', { 'release-group': mbid, status: 'official', inc: 'media', limit: '100' });
      const count = (r) => (r.media ?? []).reduce((n, m) => n + (m['track-count'] ?? 0), 0);
      const releases = (list.releases ?? []).filter((r) => count(r) > 0);
      releases.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || count(a) - count(b));
      const [first] = releases;
      if (!first) return undefined;
      const rel = await get(`/release/${encodeURIComponent(first.id)}`, { inc: 'recordings' });
      const discs = (rel.media ?? []).map((m) => ({
        format: m.format || undefined,
        title: m.title || undefined,
        tracks: (m.tracks ?? []).map((t) => ({ number: String(t.number ?? t.position), title: t.title, length: t.length ?? t.recording?.length ?? undefined })),
      })).filter((d) => d.tracks.length);
      return discs.length ? { release: rel.id, date: rel.date || undefined, discs } : undefined;
    },

    /** MATRIX-10: album release groups only, never tracks. MATRIX-14: within `range`. */
    async search(query, range) {
      // An exact title match ranks first, but an artist's name finds their albums too.
      const term = escape(query);
      const phrase = `"${term.replace(/\\"/g, '')}"`;
      const dates = range ? ` AND firstreleasedate:[${range.from}-01-01 TO ${range.to}-12-31]` : '';
      const q = `(releasegroup:${phrase}^4 OR artist:${phrase}^4 OR releasegroup:(${term}) OR artist:(${term})) AND primarytype:album${dates}`;
      const data = await get('/release-group', { query: q, limit: '15' });
      const yearOf = (r) => Number(String(r['first-release-date'] ?? '').slice(0, 4)) || undefined;
      const albums = (data['release-groups'] ?? [])
        .filter((r) => r['primary-type'] === 'Album')
        .filter((r) => !range || (yearOf(r) >= range.from && yearOf(r) <= range.to));
      // Studio albums first; live sets, compilations and remixes after.
      const plain = (r) => (r['secondary-types']?.length ? 1 : 0);
      albums.sort((a, b) => plain(a) - plain(b) || (b.score ?? 0) - (a.score ?? 0));
      return albums.slice(0, 12).map((r) => ({
        source: 'musicbrainz',
        kind: 'album',
        mbid: r.id,
        title: r.title,
        artist: (r['artist-credit'] ?? []).map((c) => c.name + (c.joinphrase ?? '')).join(''),
        year: Number(String(r['first-release-date'] ?? '').slice(0, 4)) || undefined,
        poster: coverUrl(r.id),
        note: r['secondary-types']?.join(', '),
      }));
    },
  };
}
