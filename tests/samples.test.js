// The committed sample database: jack (intense action, classic rock) and
// jill (dramas, singer-songwriters).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { kdlToProfile, profileToKdl } from '../server/kdl-codec.js';
import { blendCell, vibe } from '../server/blend.js';
import { MEDIA, findCell, goat, inDecade, latestGoatCell } from '../server/model.js';

const dir = fileURLToPath(new URL('../data/profiles/', import.meta.url));
const load = async (id) => {
  const text = await readFile(`${dir}${id}.kdl`, 'utf8');
  return { text, profile: kdlToProfile(text, `${id}.kdl`) };
};
const jack = await load('jack');
const jill = await load('jill');

test('samples parse and are byte-identical after a round-trip', () => {
  for (const s of [jack, jill]) assert.equal(profileToKdl(s.profile), s.text);
});

test('samples cover every category with stacks deeper than one', () => {
  for (const { profile } of [jack, jill]) {
    for (const media of MEDIA) assert.ok(profile.matrices[media].cells.length, `${profile.id} ${media}`);
    assert.ok(Object.values(profile.matrices).some((mx) => mx.cells.some((c) => c.entries.length > 1)));
    assert.ok(Object.values(profile.matrices).some((mx) => mx.cells.some((c) => c.history.some((e) => e.action === 'remove' || (e.action === 'add' && e.rank === 1 && c.history.indexOf(e) > 0)))));
  }
});

test('every sample entry has an added time and is in range for its decade', () => {
  for (const { profile } of [jack, jill]) {
    for (const media of MEDIA) {
      for (const cell of profile.matrices[media].cells) {
        for (const e of cell.entries) {
          assert.ok(e.added, `${e.title} added`);
          assert.ok(inDecade(media, e, cell.decade), `${e.title} in the ${cell.decade}s`);
        }
      }
    }
  }
});

test('music samples are albums with MusicBrainz ids; shows have airing spans', () => {
  for (const { profile } of [jack, jill]) {
    for (const c of profile.matrices.music.cells) for (const e of c.entries) assert.ok(e.mbid && e.artist, e.title);
    for (const c of profile.matrices.tv.cells) for (const e of c.entries) assert.ok(e['aired-from'] && !e.year, e.title);
  }
});

test('MATRIX-12: a show sits in more than one decade', () => {
  const vice = ['1980', '1990'].map((d) => goat(findCell(jack.profile.matrices.tv, d, 'action'))?.title);
  assert.deepEqual(vice, ['Miami Vice', 'Miami Vice']);
});

test('jack and jill agree on things the blend can show', () => {
  const p = [jack.profile, jill.profile];
  const drama90 = blendCell(p, 'movie', 1990, 'drama');
  assert.equal(drama90[0].item.title, 'The Shawshank Redemption');
  assert.deepEqual(drama90[0].holders.map((h) => h.profile), ['jack', 'jill']);
  const roadTrip = blendCell(p, 'music', 1970, 'best road-trip album');
  assert.equal(roadTrip[0].item.title, 'Born to Run');
  assert.equal(roadTrip[0].holders.length, 2);
  const tv = vibe(p, 'tv', 'drama');
  assert.ok(tv.top.some((t) => t.item.title === 'Band of Brothers' && t.holders.length === 2));
});

test('each sample opens focused on a GOAT', () => {
  for (const { profile } of [jack, jill]) for (const media of MEDIA) assert.ok(latestGoatCell(profile.matrices[media]), `${profile.id} ${media}`);
});
