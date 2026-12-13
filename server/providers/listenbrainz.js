// SUGGEST-09/12, METADATA-07: how much ListenBrainz's users have listened to an
// album (a MusicBrainz release group), to rank what Wikidata finds. No key:
// https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html
// The rate limit is per client and told in each response's X-RateLimit headers.

import { USER_AGENT } from './musicbrainz.js';

const API = 'https://api.listenbrainz.org/1';
const BATCH = 250; // release groups per request

export function createListenBrainz({ cache, fetchImpl = fetch, retries = 3, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let chain = Promise.resolve();
  let resumeAt = 0;

  /** One request at a time, waiting out the window once it's spent. */
  function post(path, body) {
    const run = chain.then(async () => {
      for (let attempt = 0; ; attempt++) {
        const wait = resumeAt - now();
        if (wait > 0) await sleep(wait);
        const res = await fetchImpl(API + path, {
          method: 'POST',
          headers: { 'user-agent': USER_AGENT, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body),
        });
        const resetIn = Number(res.headers.get('x-ratelimit-reset-in')) || 0;
        if (res.headers.get('x-ratelimit-remaining') === '0') resumeAt = now() + resetIn * 1000;
        if (res.ok) return res.json();
        if (res.status === 429 && attempt < retries) {
          resumeAt = now() + Math.max(resetIn, 1) * 1000;
          continue;
        }
        throw new Error(`ListenBrainz ${res.status}`);
      }
    });
    chain = run.catch(() => {});
    return run;
  }

  return {
    name: 'listenbrainz',

    /** Listens per release-group id, every ListenBrainz user's added together; one it doesn't know counts 0. */
    async listens(mbids) {
      const ids = [...new Set(mbids)].sort();
      const out = new Map(ids.map((id) => [id, 0]));
      for (let i = 0; i < ids.length; i += BATCH) {
        const batch = ids.slice(i, i + BATCH);
        const rows = await cache.json(`listenbrainz:popularity:${batch.join(',')}`, () => post('/popularity/release-group', { release_group_mbids: batch }));
        for (const r of rows ?? []) if (out.has(r.release_group_mbid)) out.set(r.release_group_mbid, Number(r.total_listen_count) || 0);
      }
      return out;
    },
  };
}
