import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as m from '../server/model.js';
import { dataDir, listProfiles, loadProfile, saveProfile } from '../server/store.js';

const tmp = () => mkdtemp(join(tmpdir(), 'media-goat-'));

test('STORE-03: data dir defaults to ./data, MEDIA_GOAT_DATA overrides', () => {
  assert.equal(dataDir({}), join(process.cwd(), 'data'));
  assert.equal(dataDir({ MEDIA_GOAT_DATA: '/x/y' }), '/x/y');
});

test('PROFILE-01 / STORE-01: one KDL file per profile', async () => {
  const dir = await tmp();
  await saveProfile(m.createProfile('ann', 'Ann'), dir, { create: true });
  await saveProfile(m.createProfile('bob', 'Bob'), dir, { create: true });
  assert.deepEqual(await readdir(join(dir, 'profiles')), ['ann.kdl', 'bob.kdl']);
  assert.deepEqual(await listProfiles(dir), [{ id: 'ann', name: 'Ann' }, { id: 'bob', name: 'Bob' }]);
  assert.equal((await loadProfile('bob', dir)).name, 'Bob');
});

test('creating over an existing profile is refused', async () => {
  const dir = await tmp();
  await saveProfile(m.createProfile('ann'), dir, { create: true });
  await assert.rejects(saveProfile(m.createProfile('ann'), dir, { create: true }), { code: 'profile-exists' });
});

test('STORE-02: saves leave no temp files behind', async () => {
  const dir = await tmp();
  const p = m.createProfile('ann');
  await saveProfile(p, dir);
  m.addEntry(p, 'movie', 1980, 'comedy', { title: 'X', year: 1981 }, {});
  await saveProfile(p, dir);
  assert.deepEqual(await readdir(join(dir, 'profiles')), ['ann.kdl']);
  assert.equal((await loadProfile('ann', dir)).matrices.movie.cells.length, 1);
});

test('STORE-05: a broken file is reported and never overwritten', async () => {
  const dir = await tmp();
  await mkdir(join(dir, 'profiles'), { recursive: true });
  const file = join(dir, 'profiles', 'ann.kdl');
  const broken = 'profile ann\nmatrix movie {\n';
  await writeFile(file, broken);
  await assert.rejects(loadProfile('ann', dir), { code: 'parse-error' });
  await assert.rejects(saveProfile(m.createProfile('ann'), dir), { code: 'parse-error' });
  assert.equal(await readFile(file, 'utf8'), broken);
  const [listed] = await listProfiles(dir);
  assert.equal(listed.id, 'ann');
  assert.match(listed.error, /ann\.kdl/);
});

test('missing profile is a clean not-found', async () => {
  await assert.rejects(loadProfile('nobody', await tmp()), { code: 'no-profile' });
});
