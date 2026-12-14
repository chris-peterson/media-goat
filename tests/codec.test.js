import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kdlToProfile, profileToKdl } from '../server/kdl-codec.js';
import * as m from '../server/model.js';

function sample() {
  const p = m.createProfile('alex', 'Alex Q. "Tester"');
  m.addCriterion(p, 'movie', 'most absurd');
  m.addEntry(p, 'movie', 1990, 'most absurd', { title: 'Mars Attacks!', year: 1996, tmdb: 75, imdb: 'tt0116996' }, { now: '2026-01-01T00:00:00Z' });
  m.addEntry(p, 'tv', 2000, 'drama', { title: 'Show', 'aired-from': 2004 }, { now: '2026-01-02T00:00:00Z' });
  m.addEntry(p, 'music', 1970, 'rock', { title: 'Album', artist: 'Band', year: 1972, mbid: 'abc' }, { now: '2026-01-03T00:00:00Z' });
  m.addEntry(p, 'music', 1970, 'rock', { title: 'Bootleg', artist: 'Band', year: 1974, link: 'https://example.com/b', poster: 'https://example.com/b.jpg' }, { now: '2026-01-04T00:00:00Z' });
  return p;
}

test('round-trips a profile', () => {
  const p = sample();
  assert.deepEqual(kdlToProfile(profileToKdl(p)), p);
});

test('STORE-04: output is deterministic and stable across a round-trip', () => {
  const p = sample();
  const a = profileToKdl(p);
  assert.equal(profileToKdl(structuredClone(p)), a);
  assert.equal(profileToKdl(kdlToProfile(a)), a);
});

test('cells are written in grid order regardless of creation order', () => {
  const p = m.createProfile('alex');
  m.addEntry(p, 'movie', 2000, 'action', { title: 'Z', year: 2001 }, {});
  m.addEntry(p, 'movie', 1980, 'drama', { title: 'Y', year: 1981 }, {});
  m.addEntry(p, 'movie', 1980, 'comedy', { title: 'X', year: 1982 }, {});
  const order = [...profileToKdl(p).matchAll(/cell decade=(\d+) criterion=(\S+)/g)].map((x) => `${x[1]} ${x[2]}`);
  assert.deepEqual(order, ['1980 comedy', '1980 drama', '2000 action']);
});

test('STORE-05: syntax errors carry file, line and column', () => {
  assert.throws(() => kdlToProfile('profile alex\nmatrix movie {\n  decades 1980 "oops\n}\n', 'alex.kdl'), (err) => {
    assert.equal(err.code, 'parse-error');
    assert.equal(err.detail.file, 'alex.kdl');
    assert.ok(err.detail.line >= 3, `line ${err.detail.line}`);
    return true;
  });
});

test('STORE-05: structural mistakes point at the offending node', () => {
  const text = 'profile alex\nmatrix movie {\n  decades 1980\n  criteria drama\n  cell decade=1980 criterion=drama {\n    entry title=X yeer=1984\n  }\n}\n';
  assert.throws(() => kdlToProfile(text, 'alex.kdl'), (err) => {
    assert.match(err.message, /alex\.kdl:6:\d+: unknown property "yeer"/);
    return true;
  });
  assert.throws(() => kdlToProfile('profile alex\nmatrix vinyl\n', 'alex.kdl'), /unknown category "vinyl"/);
  assert.throws(() => kdlToProfile('matrix movie\n', 'alex.kdl'), /missing "profile"/);
});

test('files from before the rename still load: `confirmed` reads as `added`', () => {
  const p = kdlToProfile('profile alex\nmatrix movie {\n  decades 1980\n  criteria drama\n  cell decade=1980 criterion=drama {\n    entry title=X year=1984 confirmed="2026-01-01T00:00:00Z"\n  }\n}\n');
  const [e] = p.matrices.movie.cells[0].entries;
  assert.equal(e.added, '2026-01-01T00:00:00Z');
  assert.match(profileToKdl(p), /added="2026-01-01T00:00:00Z"/);
});

test('hand-written files may omit matrices', () => {
  const p = kdlToProfile('profile alex name=Alex\n');
  assert.deepEqual(p.matrices.tv, { decades: [], criteria: [], cells: [] });
});
