// Rebuild the sample profiles (data/profiles/<id>.kdl) from picks.txt and the
// provider ids in catalog.json. Deterministic: the same inputs give the same bytes.
//
// picks.txt, one line each:
//   @<id> <Name>                          start a profile
//   <media> decades <d> <d> ...           a matrix's rows
//   <media> criteria <a> | <b> | ...      a matrix's columns
//   <media> <decade> <criterion>: <pick> | <pick> | ...   a cell, in final rank order
//   @latest <media> <decade> <criterion>  the cell whose GOAT changes last (the home hero)
// A pick is "Title (year)", "Show (from-to)" or "Album / Artist (year)". A pick
// written "-Title (year)" is added and later removed, so it lives in history only.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as model from '../../server/model.js';
import { saveProfile } from '../../server/store.js';

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const catalog = JSON.parse(readFileSync(here('./catalog.json'), 'utf8'));
const dataDir = fileURLToPath(new URL('../../data', import.meta.url));

// A small seeded generator, so the timeline is shuffled the same way every run.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function item(media, raw) {
  const found = catalog[`${media}|${raw}`];
  if (!found) throw new Error(`not in catalog.json: ${media}|${raw}`);
  const out = {};
  for (const [k, v] of Object.entries(found)) if (v !== null) out[k] = v;
  if (media === 'music') out.kind = 'album';
  return out;
}

function parse(text) {
  const profiles = [];
  let p;
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (!line || line.startsWith('#')) continue;
    let m;
    if ((m = /^@latest (\w+) (\d{4}) (.+)$/.exec(line))) p.latest = { media: m[1], decade: Number(m[2]), criterion: m[3] };
    else if ((m = /^@(\S+) (.+)$/.exec(line))) profiles.push((p = { id: m[1], name: m[2], matrices: {}, cells: [] }));
    else if ((m = /^(\w+) decades (.+)$/.exec(line))) (p.matrices[m[1]] ??= {}).decades = m[2].split(' ').map(Number);
    else if ((m = /^(\w+) criteria (.+)$/.exec(line))) (p.matrices[m[1]] ??= {}).criteria = m[2].split(' | ');
    else if ((m = /^(\w+) (\d{4}) ([^:]+): (.+)$/.exec(line))) {
      const picks = m[4].split(' | ').map((s) => s.trim());
      p.cells.push({ media: m[1], decade: Number(m[2]), criterion: m[3], keep: picks.filter((s) => !s.startsWith('-')), gone: picks.filter((s) => s.startsWith('-')).map((s) => s.slice(1)) });
    } else throw new Error(`can't read: ${line}`);
  }
  return profiles;
}

/**
 * The steps that build one cell, in order, so its history reads like real use:
 * the eventual runner-up arrives first and holds the top spot, the GOAT shows
 * up later and takes it, and some picks climb into place with a move.
 */
function cellSteps(cell, rand) {
  const [goat, second, ...rest] = cell.keep;
  const steps = [];
  if (!second) {
    steps.push({ op: 'add', raw: goat, rank: 1 });
  } else {
    steps.push({ op: 'add', raw: second, rank: 1 });
    for (const r of rest) steps.push({ op: 'add', raw: r });
    if (rest.length && rand() < 0.5) {
      // The GOAT came in lower and was later moved to the top.
      steps.push({ op: 'add', raw: goat, rank: 2 });
      steps.push({ op: 'move', from: 2, to: 1 });
    } else {
      steps.push({ op: 'add', raw: goat, rank: 1 });
    }
  }
  for (const g of cell.gone) {
    steps.splice(1, 0, { op: 'add', raw: g });
    steps.push({ op: 'remove', raw: g });
  }
  return steps;
}

function build(spec, seed) {
  const rand = rng(seed);
  const p = model.createProfile(spec.id, spec.name);
  for (const [media, mx] of Object.entries(spec.matrices)) {
    model.setDecades(p, media, mx.decades);
    p.matrices[media].criteria = [...mx.criteria];
  }
  // Interleave every cell's steps into one timeline, keeping each cell's order.
  const queues = spec.cells.map((cell) => ({ cell, steps: cellSteps(cell, rand) }));
  const isLatest = (c) => spec.latest && c.media === spec.latest.media && c.decade === spec.latest.decade && c.criterion === spec.latest.criterion;
  const last = queues.find((q) => isLatest(q.cell));
  let clock = Date.parse('2025-02-01T20:00:00Z');
  const tick = () => {
    clock += Math.round((6 + rand() * 40) * 3600e3 / 60e3) * 60e3;
    return new Date(clock).toISOString().replace(/\.\d{3}Z$/, 'Z');
  };
  const run = ({ cell }, step) => {
    const { media, decade, criterion } = cell;
    const now = tick();
    if (step.op === 'add') model.addEntry(p, media, decade, criterion, item(media, step.raw), { rank: step.rank, now });
    else if (step.op === 'move') model.moveEntry(p, media, decade, criterion, step.from, step.to, { now });
    else {
      const c = model.findCell(p.matrices[media], decade, criterion);
      const rank = c.entries.findIndex((e) => model.sameItem(e, item(media, step.raw))) + 1;
      model.removeEntry(p, media, decade, criterion, rank, { now });
    }
  };
  const live = queues.filter((q) => q !== last);
  while (live.length) {
    const i = Math.floor(rand() * live.length);
    run(live[i], live[i].steps.shift());
    if (!live[i].steps.length) live.splice(i, 1);
  }
  for (const step of last?.steps ?? []) run(last, step);
  return p;
}

const specs = parse(readFileSync(here('./picks.txt'), 'utf8'));
for (const [i, spec] of specs.entries()) {
  const file = await saveProfile(build(spec, 7 + i), dataDir);
  console.log(`wrote ${file}`);
}
