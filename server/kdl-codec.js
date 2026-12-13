// Profile <-> KDL. Output is generated from the model in a fixed order so that
// the same profile always serializes to the same bytes (STORE-04).

import { Document, InvalidKdlError, Node, format, getLocation, parse } from '@bgotink/kdl';
import { ENTRY_FIELDS, GoatError, MEDIA } from './model.js';

const HEADER = '// media-goat profile. Inside a cell, entry order is rank: the first entry is the GOAT.\n';
const EVENT_FIELDS = ['at', 'action', 'from', 'rank'];
const NUMERIC = new Set(['year', 'aired-from', 'aired-to', 'tmdb', 'rank', 'from', 'decade']);

function node(name, args = [], props = [], children = []) {
  const n = Node.create(name);
  for (const a of args) n.addArgument(a);
  for (const [k, v] of props) if (v !== undefined && v !== null) n.setProperty(k, v);
  if (children.length) {
    const doc = new Document();
    for (const c of children) doc.appendNode(c);
    n.children = doc;
  }
  return n;
}

function cellOrder(matrix) {
  const pos = (name) => {
    const i = matrix.criteria.findIndex((c) => c.toLocaleLowerCase() === name.toLocaleLowerCase());
    return i < 0 ? Infinity : i;
  };
  return [...matrix.cells]
    .filter((c) => c.entries.length || c.history.length)
    .sort((a, b) => a.decade - b.decade || pos(a.criterion) - pos(b.criterion) || a.criterion.localeCompare(b.criterion));
}

export function profileToKdl(profile) {
  const doc = new Document();
  doc.appendNode(node('profile', [profile.id], [['name', profile.name]]));
  for (const media of MEDIA) {
    const m = profile.matrices[media];
    if (!m) continue;
    const children = [node('decades', m.decades), node('criteria', m.criteria)];
    for (const cell of cellOrder(m)) {
      const entries = cell.entries.map((e) => node('entry', [], ENTRY_FIELDS.map((f) => [f, e[f]])));
      const kids = [...entries];
      if (cell.history.length) {
        const fields = [...EVENT_FIELDS, ...ENTRY_FIELDS.filter((f) => f !== 'added')];
        const events = cell.history.map((ev) => node('event', [], fields.map((f) => [f, ev[f]])));
        kids.push(node('history', [], [], events));
      }
      children.push(node('cell', [], [['decade', cell.decade], ['criterion', cell.criterion]], kids));
    }
    doc.appendNode(node('matrix', [media], [], children));
  }
  return HEADER + format(doc);
}

// ---- parsing -------------------------------------------------------------

function fail(file, message, element) {
  const loc = element ? getLocation(element)?.start : undefined;
  const where = loc ? `${file}:${loc.line}:${loc.column}` : file;
  return new GoatError('parse-error', `${where}: ${message}`, { file, line: loc?.line, column: loc?.column });
}

function props(n, file, allowed) {
  const out = {};
  for (const [k, v] of n.getProperties()) {
    if (!allowed.includes(k)) throw fail(file, `unknown property "${k}" on ${n.getName()}`, n);
    if (NUMERIC.has(k)) {
      if (typeof v !== 'number') throw fail(file, `${k} must be a number`, n);
    } else if (typeof v !== 'string') {
      throw fail(file, `${k} must be a string`, n);
    }
    out[k] = v;
  }
  return out;
}

const childNodes = (n) => n.children?.nodes ?? [];

/**
 * Parse a profile file. STORE-05: any problem is reported with the file and
 * the line/column it was found at; the caller must not write over the file.
 */
export function kdlToProfile(text, file = '<profile>') {
  let doc;
  try {
    doc = parse(text, { storeLocations: true });
  } catch (err) {
    if (err instanceof InvalidKdlError) {
      const first = err.errors?.[0] ?? err;
      const loc = first.start;
      const where = loc ? `${file}:${loc.line}:${loc.column}` : file;
      throw new GoatError('parse-error', `${where}: ${first.message}`, { file, line: loc?.line, column: loc?.column });
    }
    throw err;
  }

  let profile;
  const matrices = {};
  for (const n of doc.nodes) {
    const name = n.getName();
    if (name === 'profile') {
      const [id] = n.getArguments();
      if (typeof id !== 'string') throw fail(file, 'profile needs an id', n);
      const { name: display } = props(n, file, ['name']);
      profile = { id, name: display ?? id };
    } else if (name === 'matrix') {
      const [media] = n.getArguments();
      if (!MEDIA.includes(media)) throw fail(file, `unknown category "${media}"`, n);
      if (matrices[media]) throw fail(file, `second "${media}" matrix`, n);
      matrices[media] = parseMatrix(n, file);
    } else {
      throw fail(file, `unknown node "${name}"`, n);
    }
  }
  if (!profile) throw fail(file, 'missing "profile" node');
  for (const media of MEDIA) matrices[media] ??= { decades: [], criteria: [], cells: [] };
  return { ...profile, matrices };
}

function parseMatrix(n, file) {
  const matrix = { decades: [], criteria: [], cells: [] };
  for (const c of childNodes(n)) {
    const name = c.getName();
    if (name === 'decades') {
      matrix.decades = c.getArguments();
      if (matrix.decades.some((d) => typeof d !== 'number' || d % 10)) throw fail(file, 'decades must be numbers like 1980', c);
    } else if (name === 'criteria') {
      matrix.criteria = c.getArguments().map(String);
    } else if (name === 'cell') {
      const p = props(c, file, ['decade', 'criterion']);
      if (p.decade == null || p.criterion == null) throw fail(file, 'cell needs decade and criterion', c);
      const cell = { decade: p.decade, criterion: p.criterion, entries: [], history: [] };
      for (const k of childNodes(c)) {
        if (k.getName() === 'entry') {
          // Files written before picks lost their confirmation step say `confirmed`.
          const entry = props(k, file, [...ENTRY_FIELDS, 'confirmed']);
          if (entry.confirmed !== undefined) { entry.added ??= entry.confirmed; delete entry.confirmed; }
          if (!entry.title) throw fail(file, 'entry needs a title', k);
          cell.entries.push(entry);
        } else if (k.getName() === 'history') {
          const allowed = [...EVENT_FIELDS, ...ENTRY_FIELDS];
          for (const ev of childNodes(k)) {
            if (ev.getName() !== 'event') throw fail(file, `unknown node "${ev.getName()}" in history`, ev);
            cell.history.push(props(ev, file, allowed));
          }
        } else {
          throw fail(file, `unknown node "${k.getName()}" in cell`, k);
        }
      }
      matrix.cells.push(cell);
    } else {
      throw fail(file, `unknown node "${name}" in matrix`, c);
    }
  }
  return matrix;
}
