import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../server/model.js';
import { blend, blendCell, vibe } from '../server/blend.js';

function person(id, setup) {
  const p = m.createProfile(id, id.toUpperCase());
  setup(p);
  return p;
}
const add = (p, d, c, item, rank) => m.addEntry(p, 'movie', d, c, item, { rank });

test('BLEND-02: rows and columns are unions; criteria match case-insensitively', () => {
  const a = person('a', (p) => { m.setDecades(p, 'movie', [1980]); p.matrices.movie.criteria = ['Drama', 'scariest']; });
  const b = person('b', (p) => { m.setDecades(p, 'movie', [1990]); p.matrices.movie.criteria = ['drama', 'cosiest']; });
  const out = blend([a, b], 'movie');
  assert.deepEqual(out.decades, [1980, 1990]);
  assert.deepEqual(out.criteria, ['Drama', 'scariest', 'cosiest']);
});

test('BLEND-03: Borda ranking, holders, and matching by id or title+year', () => {
  const x = { title: 'X', year: 1990, tmdb: 1 };
  const y = { title: 'Y', year: 1991, tmdb: 2 };
  const z = { title: 'Z', year: 1992 };
  const a = person('a', (p) => { add(p, 1990, 'drama', x); add(p, 1990, 'drama', y); add(p, 1990, 'drama', z); });
  const b = person('b', (p) => { add(p, 1990, 'drama', y); add(p, 1990, 'drama', { title: 'x', year: 1990 }); });
  const picks = blendCell([a, b], 'movie', 1990, 'Drama');
  // depth 3: a gives X3 Y2 Z1; b gives Y3 X2  ->  Y5 X5 Z1; tie broken by holders, then best rank
  assert.deepEqual(picks.map((p) => [p.item.title, p.score]), [['X', 5], ['Y', 5], ['Z', 1]]);
  assert.deepEqual(picks[0].holders.map((h) => [h.profile, h.rank]), [['a', 1], ['b', 2]]);
  assert.equal(picks[0].item.added, undefined, 'blend output carries no per-person timestamps');
});

test('BLEND-01: blending never changes the profiles', () => {
  const a = person('a', (p) => add(p, 1990, 'drama', { title: 'X', year: 1990 }));
  const b = person('b', (p) => add(p, 1990, 'drama', { title: 'X', year: 1990 }));
  const before = structuredClone([a, b]);
  blend([a, b], 'movie');
  vibe([a, b], 'movie', 'drama');
  assert.deepEqual([a, b], before);
});

test('BLEND-04: a vibe lists the blended picks for that criterion across decades', () => {
  const a = person('a', (p) => { add(p, 1980, 'drama', { title: 'Old', year: 1984 }); add(p, 2010, 'drama', { title: 'New', year: 2012 }); });
  const b = person('b', (p) => add(p, 2010, 'drama', { title: 'New', year: 2012 }));
  const v = vibe([a, b], 'movie', 'DRAMA');
  assert.equal(v.criterion, 'drama');
  assert.deepEqual(v.byDecade.map((d) => d.decade), [1980, 2010]);
  assert.equal(v.top[0].item.title, 'New', 'shared picks lead');
});
