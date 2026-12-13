// METADATA-01: movies and TV shows from TMDb (https://developer.themoviedb.org).
// Accepts either a v3 API key or a v4 read-access token in TMDB_API_KEY.

import { inDecade } from '../model.js';
import { criterionMatches, keywordOf, norm, rankColumns } from '../suggest.js';

const API = 'https://api.themoviedb.org/3';
const PARALLEL = 8; // requests in flight at once; a matrix's first suggestions take ~100
const PER_CELL = 10;
const COLUMNS = 6;
const KEYWORD_FLOOR = 200; // votes a keyword's title needs to be suggested
// TMDb genres that are never a criterion worth suggesting.
const NOT_CRITERIA = new Set(['tv movie', 'news', 'talk', 'soap', 'reality']);
export const IMAGE_BASE = 'https://image.tmdb.org/t/p/';

const yearOf = (date) => (date ? Number(String(date).slice(0, 4)) || undefined : undefined);
const img = (path, size) => (path ? `${IMAGE_BASE}${size}${path}` : undefined);

/** At most `n` tasks at once; the rest wait their turn. */
function pool(n) {
  let running = 0;
  const waiting = [];
  const next = () => {
    if (running >= n || !waiting.length) return;
    running++;
    const { task, done, fail } = waiting.shift();
    task().then(done, fail).finally(() => { running--; next(); });
  };
  return (task) => new Promise((done, fail) => { waiting.push({ task, done, fail }); next(); });
}

export function createTmdb({ key, cache, fetchImpl = fetch }) {
  const bearer = key && key.length > 40; // v4 tokens are JWTs; v3 keys are 32 hex chars
  const limit = pool(PARALLEL);

  async function get(path, params = {}) {
    const url = new URL(API + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const cacheKey = `tmdb:${url}`; // before the key is added, so it never lands on disk
    return cache.json(cacheKey, async () => {
      const headers = { accept: 'application/json' };
      if (bearer) headers.authorization = `Bearer ${key}`;
      else url.searchParams.set('api_key', key);
      const res = await limit(() => fetchImpl(url, { headers }));
      if (!res.ok) throw new Error(`TMDb ${res.status} for ${path}`);
      return res.json();
    });
  }

  const asResult = (kind, r) => {
    const start = yearOf(kind === 'tv' ? r.first_air_date : r.release_date);
    return {
      source: 'tmdb',
      tmdb: r.id,
      title: kind === 'tv' ? r.name : r.title,
      ...(kind === 'tv' ? { 'aired-from': start } : { year: start }),
      backdrop: img(r.backdrop_path, 'w1280'),
      poster: img(r.poster_path, 'w500'),
      overview: r.overview,
      votes: r.vote_count ?? 0,
    };
  };

  /** Full details for one pick: IMDb id, and for a show its last aired year. */
  async function details(media, id) {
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
  }

  /** The category's genres, by name. */
  async function genreList(kind) {
    return (await get(`/genre/${kind}/list`)).genres ?? [];
  }

  /** SUGGEST-01: the discover filter a criterion names: a genre, else a keyword, else none. */
  async function filterFor(kind, criterion) {
    const genre = (await genreList(kind)).find((g) => criterionMatches(criterion, [g.name]));
    if (genre) return { with_genres: String(genre.id) };
    const word = keywordOf(criterion);
    if (!word) return null;
    const found = (await get('/search/keyword', { query: word })).results ?? [];
    const kw = found.find((k) => norm(k.name) === word);
    return kw ? { with_keywords: String(kw.id) } : null;
  }

  /**
   * SUGGEST-02/06: one page of a decade's titles, most voted first. A show
   * counts if it aired an episode in the decade (MATRIX-13), and still
   * MATRIX-14's check runs on what comes back.
   */
  async function discover(kind, decade, filter = {}, page = 1) {
    const from = `${decade}-01-01`;
    const to = `${decade + 9}-12-31`;
    const dates = kind === 'tv'
      ? { 'air_date.gte': from, 'air_date.lte': to, 'first_air_date.lte': to }
      : { 'primary_release_date.gte': from, 'primary_release_date.lte': to };
    // Keywords are tagged sparsely, and a title few have rated is a poor guess at a GOAT.
    const floor = filter.with_keywords ? { 'vote_count.gte': String(KEYWORD_FLOOR) } : {};
    const data = await get(`/discover/${kind}`, { ...filter, ...floor, ...dates, sort_by: 'vote_count.desc', include_adult: 'false', page: String(page) });
    const media = kind === 'tv' ? 'tv' : 'movie';
    let results = (data.results ?? []).map((r) => asResult(kind, r)).filter((r) => (r.year ?? r['aired-from']) && inDecade(media, r, decade));
    // A show that started before the decade counts only if it was still on;
    // TMDb's air dates take in reruns and specials.
    if (kind === 'tv') {
      results = (await Promise.all(results.map(async (r) => {
        if (r['aired-from'] >= decade) return r;
        const to = (await details('tv', r.tmdb).catch(() => ({})))['aired-to'];
        return (to ?? Infinity) >= decade ? { ...r, ...(to ? { 'aired-to': to } : {}) } : null;
      }))).filter(Boolean);
    }
    return { results, total: data.total_results ?? results.length };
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

    /** SUGGEST-06: the add panel's list for a cell, before anything is typed. */
    async browse(media, decade, criterion) {
      const kind = media === 'tv' ? 'tv' : 'movie';
      const filter = (criterion && await filterFor(kind, criterion)) ?? {};
      const pages = await Promise.all([1, 2].map((p) => discover(kind, decade, filter, p)));
      const seen = new Set();
      const results = pages.flatMap((p) => p.results).filter((r) => !seen.has(r.tmdb) && seen.add(r.tmdb));
      return { matched: Boolean(filter.with_genres || filter.with_keywords), results };
    },

    /**
     * SUGGEST-02/04: what TMDb suggests for a matrix. `fill`: for each
     * criterion that names a genre or keyword, each decade's most-voted
     * titles. `columns`: genres the matrix lacks, ranked like Emby's
     * (rankColumns), with votes in place of plays.
     */
    async suggest(media, decades, criteria = []) {
      const kind = media === 'tv' ? 'tv' : 'movie';
      const stripe = async (filter) => Object.fromEntries(await Promise.all(decades.map(async (d) => {
        const { results, total } = await discover(kind, d, filter);
        return [d, { count: total, weight: results.reduce((s, r) => s + r.votes, 0), top: results.slice(0, PER_CELL).map(({ overview: _o, ...r }) => r) }];
      })));

      const fill = {};
      await Promise.all(criteria.map(async (c) => {
        const filter = await filterFor(kind, c);
        if (filter) fill[c] = Object.fromEntries(Object.entries(await stripe(filter)).map(([d, s]) => [d, s.top]));
      }));

      const genres = (await genreList(kind))
        .filter((g) => !NOT_CRITERIA.has(norm(g.name)) && !criteria.some((c) => criterionMatches(c, [g.name]) || criterionMatches(g.name, [c])));
      const candidates = await Promise.all(genres.map(async (g) => {
        const decs = await stripe({ with_genres: String(g.id) });
        const ids = new Set(Object.values(decs).flatMap((s) => s.top.map((r) => r.tmdb)));
        return { criterion: g.name.toLocaleLowerCase(), decades: decs, ids };
      }));
      const columns = rankColumns(candidates, decades, COLUMNS);
      return { fill, columns: columns.map(({ criterion, decades: decs }) => ({ criterion, decades: decs })) };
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
    details,
  };
}
