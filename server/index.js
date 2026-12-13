// Local server: the JSON API plus the static web view (DISPLAY-06).

import { createServer as createHttpServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as model from './model.js';
import { blend, vibe } from './blend.js';
import { cacheDir, dataDir, listProfiles, loadProfile, saveProfile } from './store.js';
import { createCache } from './providers/cache.js';
import { createTmdb } from './providers/tmdb.js';
import { createMusicBrainz } from './providers/musicbrainz.js';
import { createListenBrainz } from './providers/listenbrainz.js';
import { createWikidata } from './providers/wikidata.js';
import { createEmby, EmbyError } from './providers/emby.js';

const WEB = fileURLToPath(new URL('../web/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const IMAGE_HOSTS = ['image.tmdb.org', 'coverartarchive.org'];

const STATUS = {
  'out-of-decade': 422, 'not-an-album': 422, 'bad-item': 422, 'bad-rank': 422, 'bad-decade': 422,
  'bad-criterion': 422, 'bad-media': 422, 'bad-profile-id': 422, 'no-decade': 422, 'no-criterion': 422,
  'duplicate-entry': 409, 'duplicate-criterion': 409, 'profile-exists': 409,
  'no-profile': 404, 'no-cell': 404, 'parse-error': 500,
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function defaultProviders(dir = dataDir(), env = process.env) {
  const cache = createCache(cacheDir(dir));
  return {
    cache,
    tmdb: createTmdb({ key: env.TMDB_API_KEY, cache }),
    musicbrainz: createMusicBrainz({ cache }),
    wikidata: createWikidata({ cache, listenbrainz: createListenBrainz({ cache }) }),
    emby: createEmby({ url: env.EMBY_URL, key: env.EMBY_API_KEY, user: env.EMBY_USER }),
  };
}

export function createServer({ dir = dataDir(), providers = defaultProviders(dir) } = {}) {
  const emby = () => {
    if (!providers.emby?.configured) throw new HttpError(404, 'Emby isn’t connected. Set EMBY_URL and EMBY_API_KEY.');
    return providers.emby;
  };

  const tmdbMedia = (q) => {
    const media = q.get('media');
    model.assertMedia(media);
    if (media === 'music') throw new HttpError(422, 'TMDb has movies and TV, not music.');
    if (!providers.tmdb.configured) throw new HttpError(404, 'TMDb isn’t connected. Set TMDB_API_KEY.');
    return media;
  };
  const tmdbCall = async (run) => {
    try { return await run(); } catch (err) { throw new HttpError(502, `TMDb unreachable: ${err.message}`); }
  };
  const wikidata = (q) => {
    if (q.get('media') !== 'music') throw new HttpError(422, 'Wikidata suggests albums, not movies or TV.');
    if (!providers.wikidata?.configured) throw new HttpError(404, 'Wikidata suggestions are off.');
    return providers.wikidata;
  };
  const wikidataCall = async (run) => {
    try { return await run(); } catch (err) { throw new HttpError(502, `Couldn’t rank albums: ${err.message}`); }
  };

  /**
   * TITLE-08: a title no profile holds, as an entry: the suggestion the page
   * was opened from, when it names this title, or else what TMDb or
   * MusicBrainz says its id is.
   */
  async function unheldItem(media, key, seed) {
    if (seed) {
      try {
        const item = model.cleanItem(media, JSON.parse(seed));
        if (model.itemKeys(item).includes(key)) return item;
      } catch { /* a bad seed is no seed */ }
    }
    const at = key.indexOf(':');
    const [kind, id] = [key.slice(0, at), key.slice(at + 1)];
    try {
      if (kind === 'tmdb' && media !== 'music' && providers.tmdb.configured) return model.cleanItem(media, await providers.tmdb.details(media, Number(id)));
      if (kind === 'mbid' && media === 'music') return model.cleanItem(media, await providers.musicbrainz.album(id));
    } catch { /* unreachable: no page */ }
    return null;
  }

  // One write at a time per profile, so two quick edits can't lose each other.
  const locks = new Map();
  function withProfile(id, mutate) {
    const run = (locks.get(id) ?? Promise.resolve()).then(async () => {
      const profile = await loadProfile(id, dir);
      const result = await mutate(profile);
      await saveProfile(profile, dir);
      return { profile, result };
    });
    locks.set(id, run.catch(() => {}));
    return run;
  }

  const view = (profile) => ({
    ...profile,
    focus: Object.fromEntries(model.MEDIA.map((m) => {
      const cell = model.latestGoatCell(model.matrixOf(profile, m));
      return [m, cell ? { decade: cell.decade, criterion: cell.criterion } : null];
    })),
  });

  const routes = [
    ['GET', /^\/api\/config$/, async () => ({
      media: model.MEDIA,
      starter: { criteria: model.STARTER_CRITERIA, decades: model.STARTER_DECADES },
      providers: { tmdb: providers.tmdb.configured, musicbrainz: providers.musicbrainz.configured, wikidata: Boolean(providers.wikidata?.configured), emby: Boolean(providers.emby?.configured) },
    })],

    ['GET', /^\/api\/profiles$/, async () => listProfiles(dir)],

    ['POST', /^\/api\/profiles$/, async (_m, body) => {
      const profile = model.createProfile(String(body.id ?? '').trim(), String(body.name ?? body.id ?? '').trim());
      await saveProfile(profile, dir, { create: true });
      return view(profile);
    }],

    ['GET', /^\/api\/profiles\/([^/]+)$/, async ([id]) => view(await loadProfile(id, dir))],

    ['PUT', /^\/api\/profiles\/([^/]+)\/matrix\/([^/]+)\/decades$/, async ([id, media], body) => {
      const { profile } = await withProfile(id, (p) => model.setDecades(p, media, body.decades ?? []));
      return view(profile);
    }],

    ['POST', /^\/api\/profiles\/([^/]+)\/matrix\/([^/]+)\/criteria$/, async ([id, media], body) => {
      const { profile } = await withProfile(id, (p) => {
        switch (body.op) {
          case 'add': return model.addCriterion(p, media, body.name);
          case 'rename': return model.renameCriterion(p, media, body.name, body.to);
          case 'move': return model.moveCriterion(p, media, body.name, Number(body.index));
          case 'remove': return model.removeCriterion(p, media, body.name);
          default: throw new HttpError(422, `unknown criteria op: ${body.op}`);
        }
      });
      return view(profile);
    }],

    ['POST', /^\/api\/profiles\/([^/]+)\/matrix\/([^/]+)\/cell\/(\d+)\/([^/]+)\/entries$/, async ([id, media, decade, criterion], body) => {
      const { profile, result } = await withProfile(id, (p) => model.addEntry(p, media, decade, criterion, body.item ?? {}, { rank: body.rank }));
      return { ...view(profile), added: { rank: result.rank } };
    }],

    ['PATCH', /^\/api\/profiles\/([^/]+)\/matrix\/([^/]+)\/cell\/(\d+)\/([^/]+)\/entries\/(\d+)$/, async ([id, media, decade, criterion, rank], body) => {
      const { profile } = await withProfile(id, (p) => model.moveEntry(p, media, decade, criterion, Number(rank), Number(body.to)));
      return view(profile);
    }],

    ['DELETE', /^\/api\/profiles\/([^/]+)\/matrix\/([^/]+)\/cell\/(\d+)\/([^/]+)\/entries\/(\d+)$/, async ([id, media, decade, criterion, rank]) => {
      const { profile } = await withProfile(id, (p) => model.removeEntry(p, media, decade, criterion, Number(rank)));
      return view(profile);
    }],

    ['GET', /^\/api\/blend$/, async (_m, _b, q) => {
      const ids = (q.get('profiles') ?? '').split(',').filter(Boolean);
      if (ids.length < 2) throw new HttpError(422, 'pick at least two profiles to blend');
      const media = q.get('media') ?? 'movie';
      model.assertMedia(media);
      const profiles = await Promise.all(ids.map((id) => loadProfile(id, dir)));
      const out = blend(profiles, media);
      if (q.get('vibe')) out.vibe = vibe(profiles, media, q.get('vibe'));
      return out;
    }],

    // METADATA-05: when nothing can be searched, say so; the UI offers manual entry.
    ['GET', /^\/api\/search$/, async (_m, _b, q) => {
      const media = q.get('media');
      const query = (q.get('q') ?? '').trim();
      model.assertMedia(media);
      // MATRIX-14: a search from a cell offers only that decade.
      const decade = q.get('decade') ? Number(q.get('decade')) : null;
      const range = decade ? { from: decade, to: decade + 9 } : undefined;
      if (!query) return { provider: null, results: [] };
      const provider = media === 'music' ? providers.musicbrainz : providers.tmdb;
      if (!provider.configured) return { provider: null, reason: 'Set TMDB_API_KEY to search movies and TV.', results: [] };
      try {
        const found = media === 'music' ? await provider.search(query, range) : await provider.search(media, query, range);
        const results = decade ? found.filter((r) => model.inDecade(media, r, decade)) : found;
        return { provider: provider.name, results };
      } catch (err) {
        return { provider: null, reason: `${provider.name} unreachable: ${err.message}`, results: [] };
      }
    }],

    // TITLE-01/02/05: a title page: what's stored, what the provider adds, and every cell holding it.
    ['GET', /^\/api\/title$/, async (_m, _b, q) => {
      const media = q.get('media');
      const key = q.get('key') ?? '';
      model.assertMedia(media);
      const list = (await listProfiles(dir)).filter((p) => !p.error);
      const profiles = await Promise.all(list.map((p) => loadProfile(p.id, dir)));
      const held = model.appearances(profiles, media, key);
      const { appearances } = held;
      const item = held.item ?? await unheldItem(media, key, q.get('item'));
      if (!item) throw new HttpError(404, 'no profile holds that title');
      const stored = Object.fromEntries(Object.entries(item).filter(([k]) => k !== 'added'));
      let about = {};
      let reason;
      // ?about=0: answer from what's stored, at once; the page asks for the rest next.
      if (q.get('about') === '0') return { media, key, item: stored, about, pending: true, appearances };
      try {
        if (media === 'music' && item.mbid) about = await providers.musicbrainz.about(item.mbid);
        else if (media !== 'music' && item.tmdb && providers.tmdb.configured) about = await providers.tmdb.about(media, item.tmdb);
        else if (media !== 'music') reason = 'Connect TMDb for an overview, cast and more.';
      } catch (err) {
        reason = `Couldn't reach ${media === 'music' ? 'MusicBrainz' : 'TMDb'} for more details (${err.message}).`;
      }
      // EMBY-02: whether it can be played, from the library index (in memory after the first look).
      let emby;
      if (providers.emby?.configured) emby = await providers.emby.title(media, item).catch(() => undefined);
      return { media, key, item: stored, about, reason, appearances, ...(emby ? { emby } : {}) };
    }],

    // EMBY-09: the library's titles for a cell.
    ['GET', /^\/api\/emby\/discover$/, async (_m, _b, q) => {
      const media = q.get('media');
      model.assertMedia(media);
      const decade = Number(q.get('decade'));
      if (!decade) throw new HttpError(422, 'discover needs a decade');
      return { results: await emby().discover(media, decade, { criterion: q.get('criterion') ?? '', q: q.get('q') ?? '' }) };
    }],

    // EMBY-12/14: suggested titles for a matrix's empty cells, and suggested columns.
    ['GET', /^\/api\/emby\/suggest$/, async (_m, _b, q) => {
      const media = q.get('media');
      model.assertMedia(media);
      const decades = (q.get('decades') ?? '').split(',').map(Number).filter((d) => Number.isInteger(d) && d % 10 === 0);
      const criteria = (q.get('criteria') ?? '').split(',').map((c) => c.trim()).filter(Boolean);
      return await emby().suggest(media, decades, criteria);
    }],

    // SUGGEST-02/04: TMDb's suggested titles for a movie or TV matrix, and suggested columns.
    ['GET', /^\/api\/tmdb\/suggest$/, async (_m, _b, q) => {
      const media = tmdbMedia(q);
      const decades = (q.get('decades') ?? '').split(',').map(Number).filter((d) => Number.isInteger(d) && d % 10 === 0);
      const criteria = (q.get('criteria') ?? '').split(',').map((c) => c.trim()).filter(Boolean);
      return await tmdbCall(() => providers.tmdb.suggest(media, decades, criteria));
    }],

    // SUGGEST-06: TMDb's titles for a cell, before anything is typed.
    ['GET', /^\/api\/tmdb\/browse$/, async (_m, _b, q) => {
      const media = tmdbMedia(q);
      const decade = Number(q.get('decade'));
      if (!decade || decade % 10) throw new HttpError(422, 'browse needs a decade');
      return await tmdbCall(() => providers.tmdb.browse(media, decade, q.get('criterion') ?? ''));
    }],

    // SUGGEST-09/10: Wikidata's albums for a music matrix, ranked by ListenBrainz listens, and suggested columns.
    ['GET', /^\/api\/wikidata\/suggest$/, async (_m, _b, q) => {
      const wd = wikidata(q);
      const decades = (q.get('decades') ?? '').split(',').map(Number).filter((d) => Number.isInteger(d) && d % 10 === 0);
      const criteria = (q.get('criteria') ?? '').split(',').map((c) => c.trim()).filter(Boolean);
      return await wikidataCall(() => wd.suggest(decades, criteria));
    }],

    // SUGGEST-11: a music cell's albums, before anything is typed.
    ['GET', /^\/api\/wikidata\/browse$/, async (_m, _b, q) => {
      const wd = wikidata(q);
      const decade = Number(q.get('decade'));
      if (!decade || decade % 10) throw new HttpError(422, 'browse needs a decade');
      return await wikidataCall(() => wd.browse(decade, q.get('criterion') ?? ''));
    }],

    // EMBY-10
    ['GET', /^\/api\/emby\/genres$/, async (_m, _b, q) => {
      const media = q.get('media');
      model.assertMedia(media);
      const taken = (q.get('taken') ?? '').split(',').map((c) => c.trim()).filter(Boolean);
      return { genres: await emby().genres(media, taken) };
    }],

    // EMBY-03/04
    ['GET', /^\/api\/emby\/sessions$/, async (_m, _b, q) => {
      const media = q.get('media');
      model.assertMedia(media);
      return { sessions: (await emby().sessions(media)).map(({ userId: _u, ...s }) => s) };
    }],

    ['POST', /^\/api\/emby\/play$/, async (_m, body) => {
      model.assertMedia(body.media);
      const s = await emby().play(String(body.session ?? ''), body.media, String(body.item ?? ''));
      return { device: s.device, client: s.client };
    }],

    // EMBY-05..08: a profile's movie or music GOATs as a playlist in that person's Emby account.
    ['POST', /^\/api\/emby\/playlist$/, async (_m, body) => {
      const e = emby();
      const media = body.media;
      model.assertMedia(media);
      if (media === 'tv') throw new HttpError(422, 'Emby playlists are for movies and music, not TV.');
      const profile = await loadProfile(String(body.profile ?? ''), dir);
      const user = await e.userFor(profile.name);
      if (!user) throw new HttpError(422, `No Emby user is named ${profile.name}${e.defaultUser ? ` or ${e.defaultUser}` : ', and EMBY_USER isn’t set'}.`);
      const goats = model.goatsInOrder(model.matrixOf(profile, media));
      const found = [];
      const missing = [];
      for (const g of goats) {
        const item = await e.find(media, g);
        if (item) found.push(item.emby);
        else missing.push(g.title);
      }
      if (!found.length) throw new HttpError(422, 'None of these GOATs are in the Emby library.');
      const name = `${profile.name}’s GOAT ${media === 'music' ? 'albums' : 'movies'}`;
      const saved = await e.savePlaylist(user.id, name, media, found);
      return { name, user: user.name, goats: found.length, of: goats.length, missing, replaced: saved.replaced, web: saved.web };
    }],

    ['GET', /^\/api\/details$/, async (_m, _b, q) => {
      if (!providers.tmdb.configured) return {};
      return providers.tmdb.details(q.get('media'), Number(q.get('tmdb')));
    }],
  ];

  async function serveImage(res, src) {
    let url;
    try { url = new URL(src); } catch { throw new HttpError(400, 'bad image url'); }
    if (url.protocol !== 'https:' || !IMAGE_HOSTS.includes(url.hostname)) throw new HttpError(400, 'image host not allowed');
    const { body, type } = await providers.cache.image(url.href, async () => {
      const r = await fetch(url, { headers: { 'user-agent': 'media-goat' } });
      if (!r.ok) throw new HttpError(404, `image ${r.status}`);
      return { body: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') ?? 'image/jpeg' };
    });
    res.writeHead(200, { 'content-type': type, 'cache-control': 'public, max-age=604800' });
    res.end(body);
  }

  // Art for an entry that has a TMDb id but no stored image URL (sample data,
  // hand-written entries): look it up, then serve it through the image cache.
  async function serveArt(res, q) {
    const kind = q.get('kind') === 'poster' ? 'poster' : 'backdrop';
    if (!providers.tmdb.configured || !q.get('tmdb')) throw new HttpError(404, 'no art');
    const d = await providers.tmdb.details(q.get('media'), Number(q.get('tmdb')));
    if (!d[kind]) throw new HttpError(404, 'no art');
    return serveImage(res, d[kind]);
  }

  async function serveEmbyImage(res, q) {
    const { body, type } = await emby().image(q.get('id') ?? '', q.get('kind'));
    res.writeHead(200, { 'content-type': type, 'cache-control': 'private, max-age=86400' });
    res.end(body);
  }

  async function serveStatic(res, pathname) {
    const rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '') || 'index.html';
    const file = resolve(WEB, rel);
    if (!file.startsWith(resolve(WEB) + sep) && file !== resolve(WEB)) throw new HttpError(404, 'not found');
    let body;
    try { body = await readFile(file); } catch { throw new HttpError(404, 'not found'); }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  }

  return createHttpServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/api/image') return await serveImage(res, url.searchParams.get('src') ?? '');
      if (url.pathname === '/api/art') return await serveArt(res, url.searchParams);
      if (url.pathname === '/api/emby/image') return await serveEmbyImage(res, url.searchParams);
      if (url.pathname.startsWith('/api/')) {
        for (const [method, re, handler] of routes) {
          const m = re.exec(url.pathname);
          if (!m || req.method !== method) continue;
          const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJson(req) : {};
          const out = await handler(m.slice(1).map(decodeURIComponent), body, url.searchParams);
          return sendJson(res, 200, out);
        }
        throw new HttpError(404, `no route ${req.method} ${url.pathname}`);
      }
      return await serveStatic(res, url.pathname === '/' ? '/index.html' : url.pathname);
    } catch (err) {
      const status = err instanceof HttpError || err instanceof EmbyError ? err.status : err instanceof model.GoatError ? STATUS[err.code] ?? 400 : 500;
      if (status === 500) console.error(err);
      sendJson(res, status, { error: err.message, code: err.code, ...(err.detail ?? {}) });
    }
  });
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1e6) throw new HttpError(413, 'request too large');
  }
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new HttpError(400, 'body is not JSON'); }
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.loadEnvFile(join(process.cwd(), '.env')); } catch { /* no .env is fine */ }
  const port = Number(process.env.PORT ?? 4747);
  const dir = dataDir();
  createServer({ dir }).listen(port, '127.0.0.1', () => {
    console.log(`media-goat on http://127.0.0.1:${port}  (data: ${dir}, TMDb: ${process.env.TMDB_API_KEY ? 'on' : 'off'}, Emby: ${process.env.EMBY_URL && process.env.EMBY_API_KEY ? 'on' : 'off'})`);
  });
}
