// The GOAT domain: profiles, matrices, cells and their ranked stacks.
// Pure functions over plain objects; persistence lives in store.js.

export const MEDIA = /** @type {const} */ (['movie', 'tv', 'music']);

// MATRIX-04: genre criteria offered when a matrix is created.
export const STARTER_CRITERIA = {
  movie: ['comedy', 'action', 'drama', 'horror', 'sci-fi'],
  tv: ['comedy', 'drama', 'action', 'animated'],
  music: ['rock', 'pop', 'hip-hop', 'singer-songwriter', 'jazz'],
};

export const STARTER_DECADES = {
  movie: [1970, 1980, 1990, 2000, 2010, 2020],
  tv: [1980, 1990, 2000, 2010, 2020],
  music: [1960, 1970, 1980, 1990, 2000, 2010, 2020],
};

// Fields an entry may carry, in the order they are written to disk.
export const ENTRY_FIELDS = [
  'title', 'artist', 'year', 'aired-from', 'aired-to',
  'tmdb', 'imdb', 'mbid', 'backdrop', 'poster', 'link', 'added',
];

export class GoatError extends Error {
  /** @param {string} code @param {string} message @param {object} [detail] */
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'GoatError';
    this.code = code;
    this.detail = detail;
  }
}

const PROFILE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function assertMedia(media) {
  if (!MEDIA.includes(media)) throw new GoatError('bad-media', `unknown category: ${media}`);
}

// PROFILE-02 / MATRIX-01: every profile gets one matrix per category.
export function createProfile(id, name = id) {
  if (!PROFILE_ID.test(id)) {
    throw new GoatError('bad-profile-id', 'profile id must be lowercase letters, digits and hyphens');
  }
  const matrices = {};
  for (const media of MEDIA) matrices[media] = createMatrix(media);
  return { id, name, matrices };
}

export function createMatrix(media) {
  assertMedia(media);
  return {
    decades: [...STARTER_DECADES[media]],
    criteria: [...STARTER_CRITERIA[media]],
    cells: [],
  };
}

export function matrixOf(profile, media) {
  assertMedia(media);
  return (profile.matrices[media] ??= { decades: [], criteria: [], cells: [] });
}

// MATRIX-02
export function setDecades(profile, media, decades) {
  const list = [...new Set(decades.map(Number))].sort((a, b) => a - b);
  for (const d of list) {
    if (!Number.isInteger(d) || d % 10 !== 0) throw new GoatError('bad-decade', `not a decade: ${d}`);
  }
  matrixOf(profile, media).decades = list;
}

const sameCriterion = (a, b) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

function criterionIndex(matrix, name) {
  return matrix.criteria.findIndex((c) => sameCriterion(c, name));
}

// MATRIX-03: criteria are free text. Removing one keeps its cells on disk so
// re-adding it brings the picks back; nothing is ever silently thrown away.
export function addCriterion(profile, media, name) {
  const matrix = matrixOf(profile, media);
  const clean = String(name ?? '').trim();
  if (!clean) throw new GoatError('bad-criterion', 'criterion needs a name');
  if (criterionIndex(matrix, clean) >= 0) throw new GoatError('duplicate-criterion', `already a criterion: ${clean}`);
  matrix.criteria.push(clean);
}

export function renameCriterion(profile, media, from, to) {
  const matrix = matrixOf(profile, media);
  const i = criterionIndex(matrix, from);
  const clean = String(to ?? '').trim();
  if (i < 0) throw new GoatError('no-criterion', `no criterion: ${from}`);
  if (!clean) throw new GoatError('bad-criterion', 'criterion needs a name');
  const clash = criterionIndex(matrix, clean);
  if (clash >= 0 && clash !== i) throw new GoatError('duplicate-criterion', `already a criterion: ${clean}`);
  const old = matrix.criteria[i];
  matrix.criteria[i] = clean;
  for (const cell of matrix.cells) if (sameCriterion(cell.criterion, old)) cell.criterion = clean;
}

export function moveCriterion(profile, media, name, toIndex) {
  const matrix = matrixOf(profile, media);
  const i = criterionIndex(matrix, name);
  if (i < 0) throw new GoatError('no-criterion', `no criterion: ${name}`);
  const [c] = matrix.criteria.splice(i, 1);
  const at = Math.max(0, Math.min(matrix.criteria.length, toIndex));
  matrix.criteria.splice(at, 0, c);
}

export function removeCriterion(profile, media, name) {
  const matrix = matrixOf(profile, media);
  const i = criterionIndex(matrix, name);
  if (i < 0) throw new GoatError('no-criterion', `no criterion: ${name}`);
  matrix.criteria.splice(i, 1);
}

export function findCell(matrix, decade, criterion) {
  return matrix.cells.find((c) => c.decade === Number(decade) && sameCriterion(c.criterion, criterion));
}

function ensureCell(matrix, decade, criterion) {
  let cell = findCell(matrix, decade, criterion);
  if (!cell) {
    const name = matrix.criteria.find((c) => sameCriterion(c, criterion)) ?? criterion;
    cell = { decade: Number(decade), criterion: name, entries: [], history: [] };
    matrix.cells.push(cell);
  }
  return cell;
}

/** Identity keys for an item; two items are the same if any key matches. */
export function itemKeys(item) {
  const keys = [];
  if (item.tmdb != null) keys.push(`tmdb:${item.tmdb}`);
  if (item.imdb) keys.push(`imdb:${item.imdb}`);
  if (item.mbid) keys.push(`mbid:${item.mbid}`);
  const title = String(item.title ?? '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const year = item.year ?? item['aired-from'] ?? '';
  if (title) keys.push(`title:${title}|${year}`);
  return keys;
}

export const sameItem = (a, b) => {
  const ka = new Set(itemKeys(a));
  return itemKeys(b).some((k) => ka.has(k));
};

// MATRIX-13: is this item in range for the decade?
export function inDecade(media, item, decade) {
  const lo = Number(decade);
  const hi = lo + 9;
  if (media === 'tv') {
    const from = item['aired-from'];
    if (from == null) return true;
    const to = item['aired-to'] ?? Infinity; // MATRIX-11: still airing
    return from <= hi && to >= lo;
  }
  if (item.year == null) return true;
  return item.year >= lo && item.year <= hi;
}

const URL_FIELDS = ['backdrop', 'poster', 'link'];
const isWebUrl = (s) => {
  try {
    return ['http:', 'https:'].includes(new URL(s).protocol);
  } catch {
    return false;
  }
};

export function cleanItem(media, raw) {
  // MATRIX-10: music entries are albums, never tracks.
  if (media === 'music' && raw.kind && raw.kind !== 'album') {
    throw new GoatError('not-an-album', 'music picks are albums, not single tracks');
  }
  const item = {};
  for (const f of ENTRY_FIELDS) {
    if (f === 'added') continue;
    const v = raw[f];
    if (v === undefined || v === null || v === '') continue;
    item[f] = ['year', 'aired-from', 'aired-to', 'tmdb'].includes(f) ? Number(v) : String(v);
  }
  // METADATA-09: art and links are web addresses, nothing a page could run.
  for (const f of URL_FIELDS) {
    if (item[f] != null && !isWebUrl(item[f])) throw new GoatError('bad-item', `${f} must be an http or https address`);
  }
  if (!item.title) throw new GoatError('bad-item', 'an entry needs a title');
  // MATRIX-11: a show is a whole show with its airing span.
  if (media === 'tv' && item.year != null && item['aired-from'] == null) {
    item['aired-from'] = item.year;
    delete item.year;
  }
  if (media === 'tv') delete item.year;
  return item;
}

/** Fields of an item worth keeping in a history event (MATRIX-09): who it was, not its art. */
const SNAPSHOT_SKIP = new Set(['added', 'backdrop', 'poster', 'link']);
function snapshot(entry) {
  const out = {};
  for (const f of ENTRY_FIELDS) if (!SNAPSHOT_SKIP.has(f) && entry[f] !== undefined) out[f] = entry[f];
  return out;
}

const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

/**
 * Add a pick to a cell's stack. Nothing asks "are you sure": every change is
 * kept in the cell's history and is undone by removing the pick (MATRIX-15).
 *
 * MATRIX-13: an item outside the cell's decade is refused.
 *
 * @param {object} [opts]
 * @param {number} [opts.rank]  1-based; defaults to the bottom of the stack
 * @param {string} [opts.now]
 */
export function addEntry(profile, media, decade, criterion, rawItem, opts) {
  const { rank, now = nowIso() } = opts ?? {};
  const matrix = matrixOf(profile, media);
  if (!matrix.decades.includes(Number(decade))) throw new GoatError('no-decade', `no ${decade}s row`);
  if (criterionIndex(matrix, criterion) < 0) throw new GoatError('no-criterion', `no criterion: ${criterion}`);
  const item = cleanItem(media, rawItem);
  if (!inDecade(media, item, decade)) {
    throw new GoatError('out-of-decade', `${item.title} is outside the ${decade}s`, { item });
  }
  const cell = ensureCell(matrix, decade, criterion);
  if (cell.entries.some((e) => sameItem(e, item))) {
    throw new GoatError('duplicate-entry', `${item.title} is already in this cell`);
  }
  const at = clampRank(rank ?? cell.entries.length + 1, cell.entries.length + 1);
  const entry = { ...item, added: now };
  cell.entries.splice(at - 1, 0, entry);
  cell.history.push({ at: now, action: 'add', rank: at, ...snapshot(entry) });
  return { cell, entry, rank: at };
}

function clampRank(rank, max) {
  const r = Math.trunc(Number(rank));
  if (!Number.isFinite(r)) throw new GoatError('bad-rank', `bad rank: ${rank}`);
  return Math.max(1, Math.min(max, r));
}

function cellOrThrow(profile, media, decade, criterion) {
  const cell = findCell(matrixOf(profile, media), decade, criterion);
  if (!cell) throw new GoatError('no-cell', `nothing in ${decade}s ${criterion}`);
  return cell;
}

// MATRIX-07: moving an entry shifts the ones it passes by one rank; nothing drops out.
export function moveEntry(profile, media, decade, criterion, fromRank, toRank, { now = nowIso() } = {}) {
  const cell = cellOrThrow(profile, media, decade, criterion);
  const from = clampRank(fromRank, cell.entries.length);
  if (from !== Number(fromRank)) throw new GoatError('bad-rank', `no entry at rank ${fromRank}`);
  const to = clampRank(toRank, cell.entries.length);
  if (from === to) return { cell };
  const [entry] = cell.entries.splice(from - 1, 1);
  cell.entries.splice(to - 1, 0, entry);
  cell.history.push({ at: now, action: 'move', from, rank: to, ...snapshot(entry) });
  return { cell, entry };
}

// MATRIX-09: the removed pick stays in the cell's history.
export function removeEntry(profile, media, decade, criterion, rank, { now = nowIso() } = {}) {
  const cell = cellOrThrow(profile, media, decade, criterion);
  const r = Number(rank);
  if (!Number.isInteger(r) || r < 1 || r > cell.entries.length) throw new GoatError('bad-rank', `no entry at rank ${rank}`);
  const [entry] = cell.entries.splice(r - 1, 1);
  cell.history.push({ at: now, action: 'remove', rank: r, ...snapshot(entry) });
  return { cell, entry };
}

// MATRIX-05
export const goat = (cell) => cell?.entries[0];

/** When a cell's rank-1 slot last changed hands (or its GOAT was added). */
export function goatChangedAt(cell) {
  let at = cell.entries[0]?.added ?? '';
  for (const ev of cell.history) {
    const touchedTop = ev.rank === 1 || ev.from === 1;
    if (touchedTop && ev.at > at) at = ev.at;
  }
  return at;
}

/**
 * DISPLAY-02: the cell whose GOAT changed most recently. Only cells on
 * the visible grid count.
 */
export function latestGoatCell(matrix) {
  let best = null;
  let bestAt = '';
  for (const cell of visibleCells(matrix)) {
    if (!cell.entries.length) continue;
    const at = goatChangedAt(cell);
    if (at > bestAt) { best = cell; bestAt = at; }
  }
  return best;
}

/**
 * TITLE-02: every cell in these profiles that holds the item with this key
 * (one of `itemKeys`), with its rank there.
 */
export function appearances(profiles, media, key) {
  const out = [];
  let item = null;
  for (const p of profiles) {
    for (const cell of visibleCells(matrixOf(p, media))) {
      const i = cell.entries.findIndex((e) => itemKeys(e).includes(key));
      if (i < 0) continue;
      item ??= cell.entries[i];
      out.push({ profile: p.id, name: p.name, decade: cell.decade, criterion: cell.criterion, rank: i + 1, of: cell.entries.length, added: cell.entries[i].added });
    }
  }
  out.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name) || a.decade - b.decade);
  return { item, appearances: out };
}

export function visibleCells(matrix) {
  return matrix.cells.filter((c) => matrix.decades.includes(c.decade) && criterionIndex(matrix, c.criterion) >= 0);
}

/** EMBY-05: a matrix's GOATs, decade by decade and criterion by criterion, each title once. */
export function goatsInOrder(matrix) {
  const out = [];
  for (const decade of [...matrix.decades].sort((a, b) => a - b)) {
    for (const criterion of matrix.criteria) {
      const g = goat(findCell(matrix, decade, criterion));
      if (g && !out.some((e) => sameItem(e, g))) out.push(g);
    }
  }
  return out;
}
