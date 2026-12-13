// SUGGEST-08..12, METADATA-07: album suggestions. Wikidata knows an album's
// genres, when it first came out, how well known it is (how many Wikipedia
// articles it has) and its MusicBrainz release group; ListenBrainz says how
// much it's listened to. No key: https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service
// asks for a User-Agent naming the client and a few queries at a time.

import { inDecade } from '../model.js';
import { criterionMatches, pool, rankColumns } from '../suggest.js';
import { coverUrl, USER_AGENT } from './musicbrainz.js';

const ENDPOINT = 'https://query.wikidata.org/sparql';
const PARALLEL = 3; // queries in flight at once
const PER_DECADE = 40; // best-known albums a decade's ranking draws from (SUGGEST-09)
const PER_CELL = 10;
const COLUMNS = 6;
const LINKS_FLOOR = 3; // Wikipedia articles an album needs; keeps a broad genre's rows to thousands
const MUSIC_GENRE = 'Q188451';
const STUDIO_ALBUM = 'Q482994';

/** SUGGEST-10: the broad genres a music matrix may be offered as criteria. */
export const BROAD_GENRES = [
  ['rock', 'Q11399'], ['pop', 'Q37073'], ['jazz', 'Q8341'], ['hip hop', 'Q11401'],
  ['electronic', 'Q9778'], ['folk', 'Q43343'], ['country', 'Q83440'], ['soul', 'Q131272'],
  ['blues', 'Q9759'], ['heavy metal', 'Q38848'], ['punk', 'Q3071'], ['reggae', 'Q9794'],
].map(([name, qid]) => ({ name, qid }));

const literal = (s) => `"${s.replace(/[\\"]/g, '\\$&')}"@en`;
const idOf = (uri) => String(uri ?? '').split('/').pop();

/** SUGGEST-08: the names a criterion could go by in Wikidata, as typed and as its labels are cased. */
export function genreNames(criterion) {
  const base = String(criterion ?? '').trim().toLocaleLowerCase().replace(/^(the )?(best|greatest)\s+/, '').trim();
  if (!base) return [];
  const names = new Set();
  for (const b of new Set([base, base.replace(/-/g, ' '), base.replace(/ /g, '-')])) {
    for (const n of [b, `${b} music`]) {
      names.add(n);
      names.add(n.toLocaleUpperCase());
      names.add(n[0].toLocaleUpperCase() + n.slice(1));
    }
  }
  return [...names];
}

export function createWikidata({ cache, listenbrainz, fetchImpl = fetch, retries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const limit = pool(PARALLEL);

  /** Run a query once a week at most; `shape` trims the rows before they're cached. */
  async function query(sparql, shape = (rows) => rows) {
    const url = new URL(ENDPOINT);
    url.searchParams.set('query', sparql);
    url.searchParams.set('format', 'json');
    return cache.json(`wikidata:${url}`, () => limit(async () => {
      for (let attempt = 0; ; attempt++) {
        const res = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/sparql-results+json' } });
        if (res.ok) return shape((await res.json()).results?.bindings ?? []);
        if (res.status === 429 && attempt < retries) {
          await sleep((Number(res.headers.get('retry-after')) || 5) * 1000);
          continue;
        }
        throw new Error(`Wikidata ${res.status}`);
      }
    }));
  }

  /** SUGGEST-08: the genre a criterion names, or null; of several, the one with the most studio albums. */
  async function genreOf(criterion) {
    const names = genreNames(criterion);
    if (!names.length) return null;
    const rows = await query(`SELECT ?g (COUNT(?album) AS ?n) WHERE {
  VALUES ?name { ${names.map(literal).join(' ')} }
  ?g rdfs:label|skos:altLabel ?name; wdt:P31 wd:${MUSIC_GENRE}.
  OPTIONAL { ?album wdt:P136 ?g; wdt:P31 wd:${STUDIO_ALBUM}. }
} GROUP BY ?g ORDER BY DESC(?n)`);
    const best = rows.find((r) => Number(r.n?.value) > 0);
    return best ? idOf(best.g.value) : null;
  }

  /**
   * Every well-known studio album of a genre or a direct subgenre, with its
   * release group, first year and Wikipedia article count. One query for all
   * decades: Wikidata's planner times out on a decade at a time for some genres.
   */
  function catalog(qid) {
    return query(`SELECT ?album ?rg ?links (MIN(YEAR(?date)) AS ?y) WHERE {
  ?album wdt:P136/wdt:P279? wd:${qid}; wdt:P31 wd:${STUDIO_ALBUM}; wikibase:sitelinks ?links. FILTER(?links >= ${LINKS_FLOOR})
  ?album wdt:P436 ?rg; wdt:P577 ?date.
} GROUP BY ?album ?rg ?links`, (rows) => rows.map((r) => [idOf(r.album.value), r.rg.value, Number(r.links.value), Number(r.y.value)]));
  }

  /** English titles and performers for some albums. */
  async function labels(ids) {
    if (!ids.length) return new Map();
    const rows = await query(`SELECT ?album ?title (GROUP_CONCAT(DISTINCT ?name; separator=", ") AS ?artist) WHERE {
  VALUES ?album { ${ids.map((id) => `wd:${id}`).join(' ')} }
  ?album rdfs:label ?title FILTER(LANG(?title) = "en")
  OPTIONAL { ?album wdt:P175 ?a. ?a rdfs:label ?name FILTER(LANG(?name) = "en") }
} GROUP BY ?album ?title`, (rows) => rows.map((r) => [idOf(r.album.value), r.title.value, r.artist?.value || '']));
    return new Map(rows.map(([id, title, artist]) => [id, { title, artist }]));
  }

  /**
   * SUGGEST-09/11: for each decade, its best-known studio albums of a genre
   * or a direct subgenre, most listened first. One nobody has listened to is
   * left out. SUGGEST-12: without listens there's no ranking, so an error
   * from ListenBrainz stands.
   */
  async function albums(qid, decades) {
    const all = await catalog(qid);
    const picked = Object.fromEntries(decades.map((d) => {
      const seen = new Set();
      const here = all.filter(([, rg, , y]) => y >= d && y <= d + 9 && !seen.has(rg) && seen.add(rg))
        .sort((a, b) => b[2] - a[2])
        .slice(0, PER_DECADE);
      return [d, here];
    }));
    const rows = Object.values(picked).flat();
    const [names, listens] = await Promise.all([labels([...new Set(rows.map(([id]) => id))].sort()), listenbrainz.listens(rows.map(([, rg]) => rg))]);
    return Object.fromEntries(decades.map((d) => [d, picked[d]
      .filter(([id]) => names.has(id))
      .map(([id, rg, , year]) => ({
        source: 'wikidata',
        kind: 'album',
        mbid: rg,
        title: names.get(id).title,
        artist: names.get(id).artist || undefined,
        year,
        poster: coverUrl(rg),
        listens: listens.get(rg) ?? 0,
      }))
      .filter((e) => e.listens > 0 && inDecade('music', e, d))
      .sort((a, b) => b.listens - a.listens || a.title.localeCompare(b.title))]));
  }

  return {
    name: 'wikidata',
    configured: true,
    genreOf,

    /** SUGGEST-11: the add panel's list for a music cell, before anything is typed. */
    async browse(decade, criterion) {
      const qid = criterion ? await genreOf(criterion) : null;
      return { matched: Boolean(qid), results: qid ? (await albums(qid, [decade]))[decade] : [] };
    },

    /**
     * SUGGEST-09/10: what Wikidata suggests for a music matrix. `fill`: for
     * each criterion that names a genre, each decade's most-listened albums.
     * `columns`: broad genres the matrix lacks, ranked like Emby's
     * (rankColumns), with listens in place of plays. A genre Wikidata or
     * ListenBrainz fails on is left out, rather than failing the rest.
     */
    async suggest(decades, criteria = []) {
      const stripe = async (qid) => Object.fromEntries(Object.entries(await albums(qid, decades)).map(([d, list]) => {
        const top = list.slice(0, PER_CELL);
        return [d, { count: list.length, weight: top.reduce((s, e) => s + e.listens, 0), top }];
      }));
      const settle = async (run) => { try { return await run(); } catch { return null; } };

      const named = await Promise.all(criteria.map(async (c) => [c, await settle(() => genreOf(c))]));
      const fill = {};
      await Promise.all(named.filter(([, qid]) => qid).map(async ([c, qid]) => {
        const decs = await settle(() => stripe(qid));
        if (decs) fill[c] = Object.fromEntries(Object.entries(decs).map(([d, s]) => [d, s.top]));
      }));

      const held = new Set(named.map(([, qid]) => qid).filter(Boolean));
      const genres = BROAD_GENRES.filter((g) => !held.has(g.qid) && !criteria.some((c) => criterionMatches(c, [g.name])));
      const candidates = (await Promise.all(genres.map(async (g) => {
        const decs = await settle(() => stripe(g.qid));
        if (!decs) return null;
        const ids = new Set(Object.values(decs).flatMap((s) => s.top.map((e) => e.mbid)));
        return { criterion: g.name, decades: decs, ids };
      }))).filter(Boolean);
      const columns = rankColumns(candidates, decades, COLUMNS);
      return { fill, columns: columns.map(({ criterion, decades: decs }) => ({ criterion, decades: decs })) };
    },
  };
}
