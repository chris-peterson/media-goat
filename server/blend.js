// The shared "what's the vibe?" view: a read-only merge of several profiles.

import { findCell, itemKeys, matrixOf } from './model.js';

/**
 * BLEND-01..03: combine profiles' matrices for one category.
 *
 * Rows and columns are the union of every profile's decades and criteria
 * (criteria matched case-insensitively, first spelling wins). Each cell is
 * ranked by Borda count: in a cell whose deepest stack has N entries, rank r
 * earns N - r + 1 points, so a short stack's GOAT scores the same as a long
 * stack's. Ties go to the entry more profiles hold, then the better best rank.
 */
export function blend(profiles, media) {
  const decades = new Set();
  const criteria = new Map(); // lower -> display
  for (const p of profiles) {
    const m = matrixOf(p, media);
    m.decades.forEach((d) => decades.add(d));
    for (const c of m.criteria) if (!criteria.has(c.toLocaleLowerCase())) criteria.set(c.toLocaleLowerCase(), c);
  }
  const rows = [...decades].sort((a, b) => a - b);
  const cols = [...criteria.values()];
  const cells = [];
  for (const decade of rows) {
    for (const criterion of cols) {
      const picks = blendCell(profiles, media, decade, criterion);
      if (picks.length) cells.push({ decade, criterion, picks });
    }
  }
  return { media, profiles: profiles.map((p) => ({ id: p.id, name: p.name })), decades: rows, criteria: cols, cells };
}

export function blendCell(profiles, media, decade, criterion) {
  const stacks = profiles.map((p) => ({ p, cell: findCell(matrixOf(p, media), decade, criterion) }));
  const depth = Math.max(0, ...stacks.map((s) => s.cell?.entries.length ?? 0));
  const groups = [];
  const byKey = new Map();
  for (const { p, cell } of stacks) {
    cell?.entries.forEach((entry, i) => {
      const keys = itemKeys(entry);
      let g = keys.map((k) => byKey.get(k)).find(Boolean);
      if (!g) {
        g = { item: { ...entry }, score: 0, holders: [] };
        groups.push(g);
      } else {
        // Fill in ids/art one profile has and another lacks.
        for (const [k, v] of Object.entries(entry)) g.item[k] ??= v;
      }
      for (const k of keys) byKey.set(k, g);
      const rank = i + 1;
      if (g.holders.some((h) => h.profile === p.id)) return;
      g.score += depth - rank + 1;
      g.holders.push({ profile: p.id, name: p.name, rank });
    });
  }
  for (const g of groups) delete g.item.added;
  const best = (g) => Math.min(...g.holders.map((h) => h.rank));
  return groups.sort((a, b) => b.score - a.score || b.holders.length - a.holders.length || best(a) - best(b) || a.item.title.localeCompare(b.item.title));
}

/**
 * BLEND-04: pick a vibe (a criterion) and get the blended picks for it in
 * every decade, plus one list of everything ordered by how strongly the group
 * agrees on it.
 */
export function vibe(profiles, media, criterion) {
  const b = blend(profiles, media);
  const want = criterion.toLocaleLowerCase();
  const name = b.criteria.find((c) => c.toLocaleLowerCase() === want) ?? criterion;
  const byDecade = b.cells
    .filter((c) => c.criterion.toLocaleLowerCase() === want)
    .map((c) => ({ decade: c.decade, picks: c.picks }));
  const top = byDecade
    .flatMap((d) => d.picks.map((pick) => ({ decade: d.decade, ...pick })))
    .sort((a, b) => b.holders.length - a.holders.length || b.score - a.score || b.decade - a.decade);
  return { media, criterion: name, byDecade, top };
}
