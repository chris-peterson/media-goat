// METADATA-03: on-disk cache for provider JSON and images, under <data>/cache.

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const hash = (s) => createHash('sha1').update(s).digest('hex');

export function createCache(root, { ttlMs = 7 * 24 * 3600 * 1000 } = {}) {
  // The hero asks for a title's backdrop and poster at once, and both need the
  // same lookup: share one load per key instead of racing two.
  const inflight = new Map();
  function once(key, run) {
    if (!inflight.has(key)) inflight.set(key, run().finally(() => inflight.delete(key)));
    return inflight.get(key);
  }

  async function put(path, data) {
    await mkdir(join(path, '..'), { recursive: true });
    const tmp = `${path}.${randomUUID()}.tmp`;
    await writeFile(tmp, data);
    await rename(tmp, path);
  }

  async function fresh(path) {
    try {
      const s = await stat(path);
      return Date.now() - s.mtimeMs < ttlMs;
    } catch {
      return false;
    }
  }

  return {
    /** Cache a JSON response by key; `load` runs only on a miss. */
    json(key, load) {
      const path = join(root, 'json', `${hash(key)}.json`);
      return once(path, async () => {
        if (await fresh(path)) return JSON.parse(await readFile(path, 'utf8'));
        const value = await load();
        await put(path, JSON.stringify(value));
        return value;
      });
    },
    /** Cache image bytes by URL; images never go stale. */
    image(url, load) {
      const base = join(root, 'img', hash(url));
      return once(base, async () => {
        try {
          const [body, type] = await Promise.all([readFile(base), readFile(`${base}.type`, 'utf8')]);
          return { body, type };
        } catch {
          const { body, type } = await load();
          await put(base, body);
          await put(`${base}.type`, type);
          return { body, type };
        }
      });
    },
  };
}
