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
  return { cache, tmdb: createTmdb({ key: env.TMDB_API_KEY, cache }), musicbrainz: createMusicBrainz({ cache }) };
}

export function createServer({ dir = dataDir(), providers = defaultProviders(dir) } = {}) {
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
      providers: { tmdb: providers.tmdb.configured, musicbrainz: providers.musicbrainz.configured },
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
      const { item, appearances } = model.appearances(profiles, media, key);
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
      return { media, key, item: stored, about, reason, appearances };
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
      const status = err instanceof HttpError ? err.status : err instanceof model.GoatError ? STATUS[err.code] ?? 400 : 500;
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
    console.log(`media-goat on http://127.0.0.1:${port}  (data: ${dir}, TMDb: ${process.env.TMDB_API_KEY ? 'on' : 'off'})`);
  });
}
