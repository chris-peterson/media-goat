// File backend: one KDL file per profile under <data>/profiles (STORE-01).

import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { kdlToProfile, profileToKdl } from './kdl-codec.js';
import { GoatError } from './model.js';

// STORE-03
export const dataDir = (env = process.env) => resolve(env.MEDIA_GOAT_DATA ?? './data');
export const profilesDir = (dir = dataDir()) => join(dir, 'profiles');
export const cacheDir = (dir = dataDir()) => join(dir, 'cache');

const profilePath = (dir, id) => join(profilesDir(dir), `${id}.kdl`);

export async function listProfiles(dir = dataDir()) {
  let names;
  try {
    names = await readdir(profilesDir(dir));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const out = [];
  for (const file of names.filter((n) => n.endsWith('.kdl')).sort()) {
    const id = file.slice(0, -4);
    try {
      const p = await loadProfile(id, dir);
      out.push({ id: p.id, name: p.name });
    } catch (err) {
      // A broken file is listed with its error rather than hidden.
      out.push({ id, name: id, error: err.message });
    }
  }
  return out;
}

export async function loadProfile(id, dir = dataDir()) {
  const file = profilePath(dir, id);
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') throw new GoatError('no-profile', `no profile "${id}"`);
    throw err;
  }
  const profile = kdlToProfile(text, file);
  if (profile.id !== id) throw new GoatError('parse-error', `${file}: profile id "${profile.id}" does not match file name`, { file });
  return profile;
}

/**
 * STORE-02: write to a temp file beside the target, then rename over it, so a
 * crash mid-write never leaves a half-written profile.
 * STORE-05: refuses to replace a file on disk that does not parse, since that
 * file holds hand edits the user still needs to fix.
 */
export async function saveProfile(profile, dir = dataDir(), { create = false } = {}) {
  const file = profilePath(dir, profile.id);
  await mkdir(profilesDir(dir), { recursive: true });
  let existing;
  try {
    existing = await readFile(file, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (existing !== undefined) {
    if (create) throw new GoatError('profile-exists', `profile "${profile.id}" already exists`);
    kdlToProfile(existing, file); // throws parse-error; the file is left alone
  }
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(tmp, profileToKdl(profile), 'utf8');
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  return file;
}
