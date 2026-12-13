// What every suggesting provider shares (EMBY-09/12/14, SUGGEST-01/04/10): how
// a criterion names a genre, how suggested criteria are ranked, and a cap on
// requests in flight.

export const norm = (s) => String(s ?? '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Criteria whose usual genre is spelled differently. Emby takes most of its
// movie and TV genres from TMDb, so one table serves both.
const GENRE_ALIASES = {
  'sci fi': ['science fiction', 'sci fi fantasy', 'sci fi and fantasy'],
  'science fiction': ['sci fi fantasy'],
  fantasy: ['sci fi fantasy'],
  action: ['action adventure'],
  adventure: ['action adventure'],
  war: ['war politics'],
  animated: ['animation'],
  'hip hop': ['rap', 'hip hop rap'],
  'singer songwriter': ['singer songwriter'],
  'r b': ['rnb', 'r b soul'],
};

/** Does a criterion name one of these genres? */
export function criterionMatches(criterion, genres) {
  const c = norm(criterion);
  const names = new Set([c, ...(GENRE_ALIASES[c] ?? [])]);
  return genres.some((g) => names.has(norm(g)));
}

/** SUGGEST-01: a superlative criterion ("best car chase") as the keyword it names ("car chase"). */
export const keywordOf = (criterion) => norm(criterion).replace(/^(the )?(best|greatest) /, '');

/**
 * EMBY-14 / SUGGEST-04: choose up to `limit` suggested criteria. Each
 * candidate has, per decade, how many titles it holds (`count`) and how much
 * they're played or voted for (`weight`), and the ids of those titles. A
 * candidate may miss one decade at most (none, with one decade). Those spread
 * most evenly across the decades rank first, each discounted by the titles it
 * shares with the ones ahead of it, so the columns differ.
 */
export function rankColumns(candidates, decades, limit) {
  const pool = candidates.map((c) => {
    const per = decades.map((d) => c.decades[d] ?? { count: 0, weight: 0 });
    const gaps = per.filter((s) => !s.count).length;
    const score = per.reduce((s, x) => s + Math.log1p(x.weight), 0) + Math.min(...per.map((x) => Math.log1p(x.count))) - 3 * gaps;
    return { ...c, gaps, score };
  }).filter((s) => decades.length && s.gaps <= Math.min(1, decades.length - 1));
  const overlap = (a, b) => {
    let k = 0;
    for (const id of a.ids) if (b.ids.has(id)) k++;
    return k / Math.max(1, Math.min(a.ids.size, b.ids.size));
  };
  const chosen = [];
  while (chosen.length < limit && pool.length) {
    const value = (s) => s.score * (1 - 0.8 * Math.max(0, ...chosen.map((c) => overlap(s, c))));
    pool.sort((a, b) => value(b) - value(a) || a.criterion.localeCompare(b.criterion));
    chosen.push(pool.shift());
  }
  return chosen;
}

/** At most `n` tasks at once; the rest wait their turn. */
export function pool(n) {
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
