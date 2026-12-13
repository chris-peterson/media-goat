// METADATA-01: movies and TV shows from TMDb (https://developer.themoviedb.org).
// Accepts either a v3 API key or a v4 read-access token in TMDB_API_KEY.

const API = 'https://api.themoviedb.org/3';
export const IMAGE_BASE = 'https://image.tmdb.org/t/p/';

const yearOf = (date) => (date ? Number(String(date).slice(0, 4)) || undefined : undefined);
const img = (path, size) => (path ? `${IMAGE_BASE}${size}${path}` : undefined);

export function createTmdb({ key, cache, fetchImpl = fetch }) {
  const bearer = key && key.length > 40; // v4 tokens are JWTs; v3 keys are 32 hex chars

  async function get(path, params = {}) {
    const url = new URL(API + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const cacheKey = `tmdb:${url}`; // before the key is added, so it never lands on disk
    return cache.json(cacheKey, async () => {
      const headers = { accept: 'application/json' };
      if (bearer) headers.authorization = `Bearer ${key}`;
      else url.searchParams.set('api_key', key);
      const res = await fetchImpl(url, { headers });
      if (!res.ok) throw new Error(`TMDb ${res.status} for ${path}`);
      return res.json();
    });
  }

  return {
    name: 'tmdb',
    configured: Boolean(key),

    /**
     * MATRIX-14: with a range, keep only titles released in it (a show: on the
     * air at some point in it). Search pages are scanned until a dozen match,
     * since a decade filter can empty the first page.
     */
    async search(media, query, range) {
      const kind = media === 'tv' ? 'tv' : 'movie';
      const results = [];
      for (let page = 1; page <= (range ? 3 : 1) && results.length < 12; page++) {
        const data = await get(`/search/${kind}`, { query, include_adult: 'false', page: String(page) });
        for (const r of data.results ?? []) {
          const start = yearOf(kind === 'tv' ? r.first_air_date : r.release_date);
          if (range) {
            if (!start || start > range.to) continue;
            if (kind === 'movie' && start < range.from) continue;
          }
          results.push({
            source: 'tmdb',
            tmdb: r.id,
            title: kind === 'tv' ? r.name : r.title,
            ...(kind === 'tv' ? { 'aired-from': start } : { year: start }),
            backdrop: img(r.backdrop_path, 'w1280'),
            poster: img(r.poster_path, 'w500'),
            overview: r.overview,
          });
        }
        if (page >= (data.total_pages ?? 1)) break;
      }
      if (!range || kind === 'movie') return results.slice(0, 12);
      // A show that started before the decade counts only if it was still on.
      const kept = [];
      for (const r of results.slice(0, 12)) {
        if (r['aired-from'] >= range.from) { kept.push(r); continue; }
        const d = await this.details('tv', r.tmdb);
        if ((d['aired-to'] ?? Infinity) >= range.from) kept.push({ ...r, 'aired-to': d['aired-to'] });
      }
      return kept;
    },

    /** TITLE-01: what a title page shows about a movie or show. */
    async about(media, id) {
      const kind = media === 'tv' ? 'tv' : 'movie';
      const d = await get(`/${kind}/${id}`, { append_to_response: 'credits,external_ids' });
      const people = (list, n) => (list ?? []).slice(0, n).map((c) => c.name);
      const common = {
        overview: d.overview || undefined,
        tagline: d.tagline || undefined,
        genres: (d.genres ?? []).map((g) => g.name),
        cast: people(d.credits?.cast, 6),
        tmdbUrl: `https://www.themoviedb.org/${kind}/${d.id}`,
        imdb: d.imdb_id ?? d.external_ids?.imdb_id ?? undefined,
        backdrop: img(d.backdrop_path, 'w1280'),
        poster: img(d.poster_path, 'w500'),
      };
      if (kind === 'movie') {
        return { ...common, runtime: d.runtime || undefined, directors: (d.credits?.crew ?? []).filter((c) => c.job === 'Director').map((c) => c.name) };
      }
      return { ...common, seasons: d.number_of_seasons, episodes: d.number_of_episodes, creators: people(d.created_by, 4), networks: (d.networks ?? []).map((n) => n.name), status: d.status };
    },

    /** Full details for one pick: IMDb id, and for a show its last aired year. */
    async details(media, id) {
      const kind = media === 'tv' ? 'tv' : 'movie';
      const d = await get(`/${kind}/${id}`, { append_to_response: 'external_ids' });
      const imdb = d.imdb_id ?? d.external_ids?.imdb_id ?? undefined;
      const base = { tmdb: d.id, imdb: imdb || undefined, backdrop: img(d.backdrop_path, 'w1280'), poster: img(d.poster_path, 'w500') };
      if (kind === 'movie') return { ...base, title: d.title, year: yearOf(d.release_date) };
      const ended = d.status === 'Ended' || d.status === 'Canceled';
      return {
        ...base,
        title: d.name,
        'aired-from': yearOf(d.first_air_date),
        'aired-to': ended ? yearOf(d.last_air_date) : undefined,
      };
    },
  };
}
