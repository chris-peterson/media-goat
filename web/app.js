// media-goat web view. Plain ES module, no build step.

const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else if (k === 'style') n.style.cssText = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((k) => k != null && k !== false));
  return n;
};

const MEDIA = ['movie', 'tv', 'music'];
const MEDIA_NAME = { movie: 'Movies', tv: 'TV', music: 'Music' };
const MEDIA_WORD = { movie: 'movie', tv: 'show', music: 'album' };
const decadeLabel = (d) => `’${String(d).slice(2)}s`;
const decadeLong = (d) => `${d}s`;
const century = (d) => Math.floor(d / 100) * 100;
const sameCrit = (a, b) => a.toLocaleLowerCase() === b.toLocaleLowerCase();
const norm = (s) => String(s ?? '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const sameSpot = (a, b) => a && b && a.decade === b.decade && sameCrit(a.criterion, b.criterion);

const state = {
  config: null,
  profiles: [],
  profile: null,
  view: 'home', // home | movie | tv | music | title; every visit starts at home
  focus: null, // matrix focus { decade, criterion }
  homeFocus: null, // the poster keyboard focus is on: { media, decade, criterion }
  selected: [], // PROFILE-03: the badges that are on
  blendOn: false, // two or more selected
  blendIds: [],
  vibes: [], // DISPLAY-11..14: the criteria chips that are on, for a profile's matrix or a blend's
  vibeFocus: null, // the vibe pick the hero shows
  blend: null,
  homeBlend: {}, // media -> blend, for the blended home
  title: null, // { media, key, data } on a title page
  titleSeed: null, // TITLE-08: { key, item } for a suggested title nobody holds, so its page can open
  prevView: 'home',
  cellCtx: null, // { media, decade, criterion } the add panel adds to
  library: null, // EMBY-09: the Emby titles the add panel offers for its cell
  browse: null, // SUGGEST-06/11: TMDb's or Wikidata's titles the add panel offers for its cell
  suggestOn: localStorage.getItem('goat.suggest') !== 'off', // EMBY-16, SUGGEST-07
  suggest: null, // EMBY-12/14, SUGGEST-02/04: { key, emby, tmdb } for the matrix showing
  suggestLoading: null,
};
const media = () => (state.view === 'home' ? 'movie' : state.view === 'title' ? state.title?.media ?? 'movie' : state.view);

/** The key a title page is addressed by; the same first key the server's itemKeys gives. */
function titleKey(e) {
  if (e.tmdb != null) return `tmdb:${e.tmdb}`;
  if (e.imdb) return `imdb:${e.imdb}`;
  if (e.mbid) return `mbid:${e.mbid}`;
  const t = String(e.title ?? '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return `title:${t}|${e.year ?? e['aired-from'] ?? ''}`;
}

// ---- API ---------------------------------------------------------------------

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, body: data });
  return data;
}
const enc = encodeURIComponent;

function toast(message, { error = false, action } = {}) {
  const t = $('#toast');
  // A modal dialog makes the rest of the page inert, so the message moves into
  // whichever dialog is open; otherwise its Undo couldn't be clicked.
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
  if (t.parentElement !== host) host.append(t);
  t.replaceChildren(el('span', {}, message));
  if (action) t.append(el('button', { type: 'button', onclick: () => { t.hidden = true; action.run(); } }, action.label));
  t.className = `toast${error ? ' error' : ''}`;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, action ? 8000 : 3500);
}

// ---- the GOAT moment -------------------------------------------------------------


const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Where each row of the cell's stack sits now, by title, before a change re-renders it. */
function stackRows() {
  return new Map([...document.querySelectorAll('.cell-stack li[data-key]')].map((li) => [li.dataset.key, li.getBoundingClientRect().top]));
}

/**
 * Show a reorder as it happens (FLIP): every row starts where it was and slides
 * to its new place, so the picks a promotion passes visibly step down a rank
 * while the promoted one rises past them. A row that's new drops in.
 */
async function slideRows(before, risingKey) {
  if (!before || reducedMotion()) return;
  const ms = 520;
  for (const li of document.querySelectorAll('.cell-stack li[data-key]')) {
    const was = before.get(li.dataset.key);
    if (was == null) {
      li.animate([{ opacity: 0, transform: 'translateY(-14px)' }, { opacity: 1, transform: 'none' }], { duration: ms, easing: 'cubic-bezier(.2,.8,.2,1)' });
      continue;
    }
    const dy = was - li.getBoundingClientRect().top;
    if (!dy) continue;
    const rising = li.dataset.key === risingKey;
    li.style.position = 'relative';
    li.style.zIndex = rising ? '2' : '';
    li.animate(rising
      ? [{ transform: `translateY(${dy}px) scale(1)` }, { transform: `translateY(${dy * 0.4}px) scale(1.04)`, offset: 0.5 }, { transform: 'none' }]
      : [{ transform: `translateY(${dy}px)` }, { transform: 'none' }],
    { duration: ms, easing: 'cubic-bezier(.3,.7,.2,1)' });
  }
  await wait(ms);
}

const BRAND = ['#e8392b', '#ffc629', '#2350d8']; // the icon's primaries: horns, beard, sky

/**
 * DISPLAY-10: crown the new GOAT. Once it's in first place, a gold crown drops
 * onto it, bounces, and throws a little primary-colored confetti. With reduced
 * motion, the new GOAT glows once instead.
 */
function celebrate(target) {
  if (!target) return;
  if (reducedMotion()) {
    target.animate([{ boxShadow: '0 0 0 0 transparent' }, { boxShadow: `0 0 0 4px ${BRAND[1]}` }, { boxShadow: '0 0 0 0 transparent' }], { duration: 900 });
    return;
  }
  // Land on the art: the thumbnail in a stack row or a grid cell, else the target's corner.
  const art = target.querySelector('.thumb') ?? target;
  const r = art.getBoundingClientRect();
  const layer = el('div', { class: 'celebrate', 'aria-hidden': 'true', style: `left:${r.left + r.width / 2}px;top:${r.top}px` });
  const ns = 'http://www.w3.org/2000/svg';
  const crown = document.createElementNS(ns, 'svg');
  crown.setAttribute('viewBox', '0 0 40 30');
  crown.setAttribute('class', 'crown');
  crown.innerHTML = `<path d="M3 26 L5 8 L13 16 L20 3 L27 16 L35 8 L37 26 Z" fill="${BRAND[1]}" stroke="#7a5200" stroke-width="1.4" stroke-linejoin="round"/>
    <rect x="3" y="24" width="34" height="5" rx="1.5" fill="${BRAND[1]}" stroke="#7a5200" stroke-width="1.4"/>
    <circle cx="20" cy="18" r="2.6" fill="${BRAND[0]}"/><circle cx="11" cy="20" r="1.8" fill="${BRAND[2]}"/><circle cx="29" cy="20" r="1.8" fill="${BRAND[2]}"/>`;
  layer.append(crown);
  (document.querySelector('dialog[open]') ?? document.body).append(layer);
  const land = 430;
  crown.animate([
    { transform: 'translate(-50%, -150px) rotate(-24deg)', opacity: 0 },
    { transform: 'translate(-50%, -100px) rotate(-14deg)', opacity: 1, offset: 0.15 },
    { transform: 'translate(-50%, -18px) rotate(-10deg)', offset: 0.34, easing: 'ease-out' }, // lands, tipped
    { transform: 'translate(-50%, -30px) rotate(-12deg)', offset: 0.46, easing: 'ease-in' }, // a small bounce
    { transform: 'translate(-50%, -18px) rotate(-10deg)', offset: 0.56 },
    { transform: 'translate(-50%, -18px) rotate(-10deg)', opacity: 1, offset: 0.88 },
    { transform: 'translate(-50%, -24px) rotate(-10deg)', opacity: 0 },
  ], { duration: 1900, easing: 'linear', fill: 'both' });
  target.animate([{ transform: 'none' }, { transform: 'translateY(3px)', offset: 0.35 }, { transform: 'none' }], { duration: 260, delay: land });
  for (let i = 0; i < 16; i++) {
    const bit = el('span', { class: 'confetti', style: `background:${BRAND[i % 3]}` });
    layer.append(bit);
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.4;
    const dist = 34 + Math.random() * 60;
    bit.animate([
      { transform: 'translate(0, -8px) rotate(0deg)', opacity: 1 },
      { transform: `translate(${Math.cos(angle) * dist}px, ${Math.sin(angle) * dist + 40}px) rotate(${Math.random() * 540}deg)`, opacity: 0 },
    ], { duration: 800 + Math.random() * 500, delay: land, easing: 'cubic-bezier(.1,.7,.3,1)' });
  }
  setTimeout(() => layer.remove(), 2400);
}

// ---- art ---------------------------------------------------------------------

// Art from TMDb and the Cover Art Archive goes through the server's cache; art
// at any other address (METADATA-09) loads straight from it.
const ART_HOSTS = ['image.tmdb.org', 'coverartarchive.org'];
const proxied = (url) => {
  if (!url) return null;
  try {
    return ART_HOSTS.includes(new URL(url).hostname) ? `/api/image?src=${enc(url)}` : url;
  } catch {
    return null;
  }
};
const coverUrl = (mbid) => `https://coverartarchive.org/release-group/${mbid}/front-500`;

/** Candidate image URLs for an entry, best first (DISPLAY-04). */
function artFor(entry, kind, m = media()) {
  if (!entry) return [];
  // An Emby title that isn't picked yet: the library's own art, last.
  const em = (k) => state.config?.providers.emby && entry.emby && `/api/emby/image?id=${enc(entry.emby)}&kind=${k}`;
  if (m === 'music') return [proxied(entry.poster ?? (entry.mbid && coverUrl(entry.mbid))), em('poster')].filter(Boolean);
  const out = [];
  const tm = (k) => state.config?.providers.tmdb && entry.tmdb && `/api/art?media=${m}&tmdb=${entry.tmdb}&kind=${k}`;
  if (kind === 'backdrop') out.push(proxied(entry.backdrop), tm('backdrop'), em('backdrop'));
  out.push(proxied(entry.poster), tm('poster'), em('poster'));
  return [...new Set(out.filter(Boolean))];
}

function loadFirst(urls) {
  return urls.reduce((p, url) => p.catch(() => new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(url);
    img.onerror = fail;
    img.src = url;
  })), Promise.reject(new Error('none')));
}

function thumb(entry, m = media(), cls = 'thumb') {
  const t = el('span', { class: cls, 'aria-hidden': 'true' });
  loadFirst(artFor(entry, 'poster', m)).then((url) => { t.style.backgroundImage = `url("${url}")`; }, () => {});
  return t;
}

const yearText = (e, m = media()) => {
  if (m !== 'tv') return e.year ? String(e.year) : '';
  const from = e['aired-from'];
  if (!from) return '';
  if (e['aired-to'] === from) return String(from);
  return `${from}–${e['aired-to'] ?? 'now'}`;
};

// ---- hero and the room's light (DISPLAY-01/03/04) -----------------------------

let heroToken = 0;
let heroKey = '';
function renderHero() {
  const ctx = currentHero();
  const { entry } = ctx;
  const m = ctx.media;
  document.body.dataset.media = m;
  document.body.dataset.hero = ctx.none ? 'off' : 'on';
  $('#hero-year').textContent = entry ? yearText(entry, m) || ' ' : '';
  $('#hero-title').textContent = entry ? entry.title : ctx.emptyTitle;
  const meta = $('#hero-meta');
  meta.replaceChildren(...ctx.meta);
  // TITLE-04: the hero leads to the title's own page.
  if (entry && !ctx.noDetailsLink) meta.append(' ', el('a', { href: titleHref(m, entry, ctx.cell), onclick: (ev) => { ev.preventDefault(); openTitle(m, entry, ctx.cell); } }, 'Details'));
  if (entry?.imdb) meta.append(' ', el('a', { href: `https://www.imdb.com/title/${entry.imdb}/`, target: '_blank', rel: 'noopener' }, 'IMDb'));
  $('#now').textContent = entry ? [entry.title, yearText(entry, m)].filter(Boolean).join(', ') : '';

  // Only re-light the room when the pick itself changed.
  const key = entry ? `${m}|${entry.tmdb ?? entry.mbid ?? entry.title}` : '';
  if (key === heroKey) return;
  heroKey = key;
  const token = ++heroToken;
  const cover = $('#hero-cover');
  const layers = [...document.querySelectorAll('.backdrop .layer')];
  const show = (url, isCover) => {
    if (token !== heroToken) return;
    const next = layers.find((l) => !l.classList.contains('on')) ?? layers[0];
    next.style.backgroundImage = url ? `url("${url}")` : 'none';
    next.classList.toggle('cover', Boolean(isCover));
    for (const l of layers) l.classList.toggle('on', l === next && Boolean(url));
    cover.hidden = !(isCover && url && m === 'music');
    if (!cover.hidden) cover.src = url;
  };
  if (!entry) return show(null);
  // Backdrop, then poster or cover art, then the plain gradient.
  loadFirst(artFor(entry, 'backdrop', m)).then(
    (url) => show(url, m === 'music' || url.includes('kind=poster') || (entry.poster && url === proxied(entry.poster))),
    () => show(null),
  );
}

function currentHero() {
  if (state.view === 'title') {
    const d = state.title?.data;
    if (!d) return { emptyTitle: 'Loading', meta: [], media: state.title?.media ?? 'movie' };
    const entry = { ...d.item, ...stripEmpty({ backdrop: d.about.backdrop, poster: d.about.poster, imdb: d.about.imdb }) };
    const who = d.about.directors?.length ? `Directed by ${andList(d.about.directors)}`
      : d.about.creators?.length ? `Created by ${andList(d.about.creators)}`
        : entry.artist ?? '';
    return { entry, media: d.media, meta: [who], noDetailsLink: true };
  }
  // DISPLAY-01/03: only a title page has a hero; home and the grids open on their own heading.
  return { none: true, media: MEDIA.includes(state.view) ? state.view : 'movie', meta: [], emptyTitle: '' };
}

const names = (holders) => holders.map((h) => h.name).join(' and ');

// The bar takes over the title once the hero scrolls away.
// The bar turns solid as soon as anything scrolls beneath it.
addEventListener('scroll', () => document.body.classList.toggle('moved', scrollY > 4), { passive: true });
new IntersectionObserver(([e]) => document.body.classList.toggle('scrolled', !e.isIntersecting), { rootMargin: '-80px 0px 0px 0px' })
  .observe($('#hero'));

// ---- data helpers ---------------------------------------------------------------

const matrixFor = (m) => state.profile?.matrices[m];
const matrix = () => matrixFor(state.view);
const cellIn = (m, decade, criterion) => matrixFor(m)?.cells.find((c) => c.decade === decade && sameCrit(c.criterion, criterion));
const cellOf = (decade, criterion) => cellIn(state.view, decade, criterion);
const blendPicks = (decade, criterion) => state.blend?.cells.find((c) => c.decade === decade && sameCrit(c.criterion, criterion))?.picks ?? [];

/** When a cell's top spot last changed hands (the same rule the server uses). */
function goatChangedAt(cell) {
  let at = cell.entries[0]?.added ?? '';
  for (const ev of cell.history) if ((ev.rank === 1 || ev.from === 1) && ev.at > at) at = ev.at;
  return at;
}

const homeGoatAt = (f) => f && homeItems().find((g) => g.media === f.media && g.decade === f.decade && sameCrit(g.criterion, f.criterion));
const validHomeFocus = (f) => (f && (state.blendOn ? homeGoatAt(f) : cellIn(f.media, f.decade, f.criterion)?.entries.length) ? f : null);

const andList = (xs) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// ---- profile home (PROFILE-04/05) ------------------------------------------------

const MEDIA_ONE = { movie: 'Movie', tv: 'TV', music: 'Album' };

/** Every GOAT on the visible grids, one per cell, across movies, TV and music. */
function homeItems() {
  const out = [];
  for (const m of MEDIA) {
    if (state.blendOn) {
      for (const cell of state.homeBlend[m]?.cells ?? []) {
        const [top] = cell.picks;
        if (top) out.push({ media: m, decade: cell.decade, criterion: cell.criterion, entry: top.item, holders: top.holders, score: top.score });
      }
      continue;
    }
    const mx = matrixFor(m);
    for (const decade of mx?.decades ?? []) {
      for (const criterion of mx.criteria) {
        const cell = cellIn(m, decade, criterion);
        if (cell?.entries[0]) out.push({ media: m, decade, criterion, entry: cell.entries[0], at: goatChangedAt(cell) });
      }
    }
  }
  return out;
}

/**
 * PROFILE-04: home is one page with a section per category (movies, TV, music),
 * each reading as a feed: the newest changes lead. In a blend, the picks the
 * most people share lead instead.
 */
function renderHome() {
  const home = $('#home-view');
  const who = state.blendOn ? andList(state.profiles.filter((p) => state.selected.includes(p.id)).map((p) => p.name)) : state.profile.name;
  const head = el('h1', { class: 'grid-title' }, `${who}’s GOATs`);
  const rank = state.blendOn
    ? (x, y) => y.holders.length - x.holders.length || y.score - x.score || y.decade - x.decade
    : (x, y) => (y.at ?? '').localeCompare(x.at ?? '') || y.decade - x.decade;
  const items = homeItems().sort(rank);
  const groups = MEDIA.map((m) => ({ media: m, label: MEDIA_NAME[m], goats: items.filter((g) => g.media === m) })).filter((grp) => grp.goats.length);
  home.replaceChildren(head, ...groups.map((grp) => el('section', { class: 'feed-group', dataset: { media: grp.media }, 'aria-label': grp.label },
    el('h2', {}, grp.label),
    el('div', { class: 'feed', role: 'list' }, grp.goats.map((g) => {
      const art = el('span', { class: 'art blank', 'aria-hidden': 'true' }, g.entry.title);
      loadFirst(artFor(g.entry, 'poster', g.media)).then((url) => { art.textContent = ''; art.classList.remove('blank'); art.style.backgroundImage = `url("${url}")`; }, () => {});
      return el('button', {
        class: 'pick', role: 'listitem', tabindex: '-1', type: 'button',
        dataset: { media: g.media, decade: g.decade, criterion: g.criterion },
        'aria-label': `${MEDIA_ONE[g.media]}: ${g.entry.title}, ${g.holders ? names(g.holders) : state.profile.name}'s GOAT for ${g.criterion} in the ${decadeLong(g.decade)}`,
      }, el('span', { class: 'art-wrap' }, art),
      el('span', {}, el('span', { class: 't' }, g.entry.title), el('span', { class: 'why' }, `${g.criterion}, ${decadeLabel(g.decade)}`),
        g.holders && el('span', { class: 'holders' }, g.holders.map((h) => holderTag(h)))));
    })))));
  markHomeFocus(false);
}

const pickButtons = () => [...document.querySelectorAll('#home-view .pick')];
const pickSpot = (b) => ({ media: b.dataset.media, decade: Number(b.dataset.decade), criterion: b.dataset.criterion });

function markHomeFocus(moveDomFocus) {
  const f = state.homeFocus;
  for (const b of pickButtons()) {
    const on = f && b.dataset.media === f.media && sameSpot(pickSpot(b), f);
    b.classList.toggle('focused', Boolean(on));
    b.tabIndex = on ? 0 : -1;
    if (on && moveDomFocus) {
      b.focus({ preventScroll: true });
      b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  if (!pickButtons().some((b) => b.tabIndex === 0)) pickButtons()[0]?.setAttribute('tabindex', '0');
}

function setHomeFocus(spot, opts = {}) {
  state.homeFocus = spot;
  markHomeFocus(opts.moveDomFocus);
  // DISPLAY-08: focus is marked on the poster; the hero stays put.
}

// PROFILE-05: a poster on the home page opens its title page, with the cell it's the GOAT of.
function openFromHome(spot) {
  const entry = state.blendOn ? homeGoatAt(spot)?.entry : cellIn(spot.media, spot.decade, spot.criterion)?.entries[0];
  if (entry) openTitle(spot.media, entry, { decade: spot.decade, criterion: spot.criterion });
}

// DISPLAY-08: pointing focuses. Focus follows the pointer only when the pointer
// itself moves. When the page scrolls under a resting mouse (arrow keys, a
// remote, or the app bringing a cell into view), the browser fires hover
// events for whatever slides beneath it, but the pointer's position doesn't
// change, so those never steal focus.
let lastPointer = null;
document.addEventListener('pointermove', (ev) => {
  if (lastPointer && lastPointer.x === ev.clientX && lastPointer.y === ev.clientY) return;
  lastPointer = { x: ev.clientX, y: ev.clientY };
  const pick = ev.target.closest?.('#home-view .pick');
  if (pick) return setHomeFocus(pickSpot(pick));
  const vibe = ev.target.closest?.('#vibe-shelf .pick');
  if (vibe) return setVibeFocus(vibe.dataset.vibe);
  const cell = ev.target.closest?.('#matrix .cell');
  if (cell) setFocus(Number(cell.dataset.decade), cell.dataset.criterion);
});

const home = $('#home-view');
home.addEventListener('focusin', (ev) => {
  const b = ev.target.closest('.pick');
  if (b) setHomeFocus(pickSpot(b));
});
home.addEventListener('click', (ev) => {
  const b = ev.target.closest('.pick');
  if (b) openFromHome(pickSpot(b));
});
home.addEventListener('keydown', (ev) => {
  const b = ev.target.closest('.pick');
  if (!b) return;
  if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openFromHome(pickSpot(b)); return; }
  const all = pickButtons();
  const i = all.indexOf(b);
  let next;
  if (ev.key === 'ArrowLeft') next = all[i - 1];
  else if (ev.key === 'ArrowRight') next = all[i + 1];
  else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
    const here = b.getBoundingClientRect();
    const down = ev.key === 'ArrowDown';
    const rows = all.filter((x) => { const r = x.getBoundingClientRect(); return down ? r.top > here.bottom - 4 : r.bottom < here.top + 4; });
    if (rows.length) {
      const edge = down ? Math.min(...rows.map((x) => x.getBoundingClientRect().top)) : Math.max(...rows.map((x) => x.getBoundingClientRect().top));
      const row = rows.filter((x) => Math.abs(x.getBoundingClientRect().top - edge) < 4);
      const mid = here.left + here.width / 2;
      next = row.reduce((best, x) => { const r = x.getBoundingClientRect(); const d = Math.abs(r.left + r.width / 2 - mid); return !best || d < best.d ? { x, d } : best; }, null)?.x;
    }
  } else return;
  ev.preventDefault();
  if (next) setHomeFocus(pickSpot(next), { moveDomFocus: true });
});

// ---- matrix -----------------------------------------------------------------------

function axes() {
  if (state.blendOn && state.blend) return { decades: state.blend.decades, criteria: state.blend.criteria };
  const m = matrix();
  return { decades: m?.decades ?? [], criteria: m?.criteria ?? [] };
}

function renderMatrix() {
  const grid = $('#matrix');
  const { decades, criteria } = axes();
  const ghosts = ghostPlan(decades, criteria);
  grid.style.setProperty('--cols', Math.max(criteria.length + ghosts.columns.length, 1));
  const kids = [el('span', { class: 'col-head', 'aria-hidden': 'true' })];
  // DISPLAY-12: a criterion's header turns its vibe on and off.
  for (const c of criteria) {
    kids.push(el('span', { class: 'col-head', role: 'columnheader' },
      el('button', { type: 'button', class: 'col-vibe', 'aria-pressed': String(vibeOn(c)), onclick: () => toggleVibe(c) }, c)));
  }
  ghosts.columns.forEach((s, i) => {
    kids.push(el('span', { class: 'col-head suggested', role: 'columnheader', dataset: { sc: i } },
      el('span', { class: 'name' }, s.criterion),
      el('span', { class: 'acts' }, el('button', { type: 'button', onclick: () => addCriterion(s.criterion) }, '+ Add'))));
  });
  decades.forEach((d, i) => {
    // DISPLAY-07: mark the turn of a century so '00s doesn't read as before '90s.
    if (i > 0 && century(d) !== century(decades[i - 1])) kids.push(el('div', { class: 'century', role: 'presentation' }, String(century(d))));
    kids.push(el('span', { class: 'row-head', role: 'rowheader', 'aria-label': decadeLong(d) }, decadeLabel(d)));
    for (const c of criteria) kids.push(renderCell(d, c, ghosts.cells.get(spotKey(d, c))));
    ghosts.columns.forEach((s, i) => kids.push(suggestedCell(d, s.criterion, ghosts.cells.get(spotKey(d, s.criterion)), i)));
  });
  grid.replaceChildren(...kids);
  if (!decades.length || !criteria.length) {
    grid.append(el('p', { class: 'note', style: 'grid-column: 1 / -1' }, 'No rows or columns yet.'));
  }
  $('#edit-matrix').hidden = state.blendOn;
  const canSuggest = suggestSources(state.view).length > 0 && !state.blendOn;
  $('#suggestions').hidden = !canSuggest;
  $('#suggestions').setAttribute('aria-pressed', String(state.suggestOn));
  // EMBY-08: movies and music only, and never a blend.
  $('#emby-playlist').hidden = state.blendOn || !state.config?.providers.emby || !['movie', 'music'].includes(state.view);
  const who = state.blendOn ? andList(state.profiles.filter((p) => state.selected.includes(p.id)).map((p) => p.name)) : state.profile.name;
  const noun = { movie: 'movies', tv: 'TV', music: 'music' }[state.view];
  $('#grid-title').textContent = `${who}’s ${noun}`;
  renderVibes();
  markFocus(false);
  requestAnimationFrame(markOverflow);
}

function renderCell(decade, criterion, ghost) {
  const attrs = { class: 'cell', role: 'gridcell', tabindex: '-1', dataset: { decade, criterion } };
  if (state.blendOn) {
    const [pick] = blendPicks(decade, criterion);
    if (!pick) return el('button', { ...attrs, class: 'cell empty', 'aria-label': `${criterion}, ${decadeLong(decade)}: no shared picks` }, el('span', { class: 'add-mark', 'aria-hidden': 'true' }, '·'));
    return el('button', { ...attrs, 'aria-label': `${criterion}, ${decadeLong(decade)}: ${pick.item.title}` },
      thumb(pick.item),
      el('span', {}, el('span', { class: 't' }, pick.item.title), el('span', { class: 'y' }, yearText(pick.item)),
        el('span', { class: 'holders' }, pick.holders.map((h) => holderTag(h, `${h.name}: rank ${h.rank}`)))));
  }
  const cell = cellOf(decade, criterion);
  const top = cell?.entries[0];
  if (!top && ghost) return ghostCell(attrs, decade, criterion, ghost);
  if (!top) {
    return el('button', { ...attrs, class: 'cell empty', 'aria-label': `${criterion}, ${decadeLong(decade)}: empty, add a pick` },
      el('span', { class: 'add-mark', 'aria-hidden': 'true' }, '+'));
  }
  // MATRIX-06: only the GOAT shows; the depth hints at the hidden stack.
  const depth = cell.entries.length > 1 ? el('span', { class: 'depth', title: `${cell.entries.length} in this stack` }, `+${cell.entries.length - 1}`) : null;
  return el('button', { ...attrs, 'aria-label': `${criterion}, ${decadeLong(decade)}: ${top.title}` },
    thumb(top),
    el('span', {}, el('span', { class: 't' }, top.title), el('span', { class: 'y' }, top.artist ?? yearText(top))),
    depth);
}

// ---- suggestions from Emby, TMDb and Wikidata (EMBY-12..16, SUGGEST-01..12) --------------

const spotKey = (decade, criterion) => `${decade}|${criterion.toLocaleLowerCase()}`;
const suggestKey = (decades, criteria) => [state.view, decades.join(','), criteria.join(',')].join('|');
const SUGGESTED_COLUMNS = 6;

/** SUGGEST-03/07: who can suggest for a category, the library first. */
function suggestSources(m) {
  const p = state.config?.providers ?? {};
  if (!MEDIA.includes(m)) return [];
  return [p.emby && 'emby', p.tmdb && m !== 'music' && 'tmdb', p.wikidata && m === 'music' && 'wikidata'].filter(Boolean);
}

let suggestRender = 0;
/** One render for any number of sources landing in the same frame. */
function renderSuggested(view) {
  if (suggestRender) return;
  suggestRender = requestAnimationFrame(() => {
    suggestRender = 0;
    if (state.view === view && !state.blendOn) renderMatrix();
  });
}

/** Fetch what each source suggests for the matrix showing, once per shape; renders again as each lands. */
function loadSuggestions(decades, criteria) {
  const key = suggestKey(decades, criteria);
  if (state.suggest?.key === key || state.suggestLoading === key) return;
  state.suggestLoading = key;
  const view = state.view;
  const sources = suggestSources(view);
  // The last shape's suggestions stand in until each source answers, so nothing flickers.
  const prev = state.suggest?.key.startsWith(`${view}|`) ? state.suggest : {};
  const next = { key, ...Object.fromEntries(sources.map((src) => [src, prev[src] ?? null])) };
  state.suggest = next;
  const query = `media=${view}&decades=${decades.join(',')}&criteria=${criteria.map(enc).join(',')}`;
  Promise.all(sources.map((src) => api('GET', `/api/${src}/suggest?${query}`)
    .then((data) => data, () => ({ fill: {}, columns: [] }))
    .then((data) => {
      if (state.suggest !== next) return;
      next[src] = data;
      renderSuggested(view);
    }))).finally(() => { if (state.suggestLoading === key) state.suggestLoading = null; });
}

/**
 * EMBY-12/14, SUGGEST-02..04: which title each empty cell and each suggested
 * column's cell shows. Emby's titles come before TMDb's or Wikidata's, and
 * its columns before theirs. Each decade's row is read left to right, and a title already
 * in the row, picked or suggested, is passed over for the next.
 */
function ghostPlan(decades, criteria) {
  const none = { cells: new Map(), columns: [] };
  const sources = suggestSources(state.view);
  if (!state.suggestOn || state.blendOn || !sources.length || !decades.length) return none;
  loadSuggestions(decades, criteria);
  const s = state.suggest;
  if (!s || !s.key.startsWith(`${state.view}|`)) return none;
  const answers = sources.map((src) => s[src]).filter(Boolean);
  const listFor = (c, d) => answers.flatMap((a) => Object.entries(a.fill).find(([k]) => sameCrit(k, c))?.[1]?.[d] ?? []);
  const columns = [];
  for (const col of answers.flatMap((a) => a.columns)) {
    if (criteria.some((c) => sameCrit(c, col.criterion))) continue;
    const same = columns.find((x) => norm(x.criterion) === norm(col.criterion));
    if (same) {
      for (const [d, v] of Object.entries(col.decades)) same.decades[d] = { top: [...(same.decades[d]?.top ?? []), ...v.top] };
    } else if (columns.length < SUGGESTED_COLUMNS) {
      columns.push({ criterion: col.criterion, decades: Object.fromEntries(Object.entries(col.decades).map(([d, v]) => [d, { top: [...v.top] }])) });
    }
  }
  const cells = new Map();
  for (const d of decades) {
    const used = new Set(criteria.flatMap((c) => cellOf(d, c)?.entries ?? []).map(titleKey));
    const choose = (list) => {
      const e = (list ?? []).find((x) => !used.has(titleKey(x)));
      if (e) used.add(titleKey(e));
      return e;
    };
    for (const c of criteria) {
      if (cellOf(d, c)?.entries.length) continue;
      const e = choose(listFor(c, d));
      if (e) cells.set(spotKey(d, c), e);
    }
    for (const col of columns) {
      const e = choose(col.decades[d]?.top);
      if (e) cells.set(spotKey(d, col.criterion), e);
    }
  }
  return { cells, columns };
}

const playsText = (n) => (n ? `${n.toLocaleString()} ${n === 1 ? 'play' : 'plays'}` : '');
const listensText = (n) => (n ? `${n.toLocaleString()} ${n === 1 ? 'listen' : 'listens'}` : '');
// SUGGEST-03: a title from TMDb says so; an album from Wikidata shows its ListenBrainz listens; one from the library, its plays.
const ghostSub = (e) => [e.artist ?? yearText(e), e.source === 'tmdb' ? 'TMDb' : e.source === 'wikidata' ? listensText(e.listens) : playsText(e.plays)].filter(Boolean).join(' · ');

/** EMBY-12/13: an empty cell showing a suggestion; it opens the add panel like any empty cell. */
function ghostCell(attrs, decade, criterion, e) {
  return el('button', { ...attrs, class: 'cell empty hinted', 'aria-label': `${criterion}, ${decadeLong(decade)}: empty, suggested ${e.title}` },
    thumb(e),
    el('span', {}, el('span', { class: 't' }, e.title), el('span', { class: 'y' }, ghostSub(e))));
}

/**
 * EMBY-14: a cell of a suggested column; it isn't part of the matrix until the
 * column is added. TITLE-08: it opens its title's page. `col` ties it to its
 * column, which lights as one while pointed at.
 */
function suggestedCell(decade, criterion, e, col) {
  if (!e) return el('div', { class: 'suggested-cell empty', 'aria-hidden': 'true', dataset: { sc: col } });
  return el('button', {
    type: 'button', class: 'suggested-cell', role: 'gridcell', dataset: { sc: col },
    'aria-label': `Suggested ${criterion}, ${decadeLong(decade)}: ${e.title}`,
    onclick: () => openSuggested(e),
  }, thumb(e), el('span', {}, el('span', { class: 't' }, e.title), el('span', { class: 'y' }, ghostSub(e))));
}

/** TITLE-08: a suggested title's page, though nobody holds it; the suggestion vouches for what it is. */
function openSuggested(e) {
  const { source: _s, note: _n, plays: _p, votes: _v, listens: _l, match: _m, emby: _e, overview: _o, ...item } = e;
  state.titleSeed = { key: titleKey(e), item };
  openTitle(state.view, e);
}

/** EMBY-15: a suggested column joins the matrix. */
async function addCriterion(name) {
  const ok = await mutate(() => api('POST', `/api/profiles/${enc(state.profile.id)}/matrix/${state.view}/criteria`, { op: 'add', name }), `Added ${name}`);
  if (ok) ensureFocus();
}

$('#suggestions').addEventListener('click', () => {
  state.suggestOn = !state.suggestOn;
  localStorage.setItem('goat.suggest', state.suggestOn ? 'on' : 'off');
  renderMatrix();
});

const cellButtons = () => [...document.querySelectorAll('#matrix .cell')];

function markFocus(moveDomFocus, block = 'nearest') {
  const f = state.focus;
  for (const b of cellButtons()) {
    const on = f && Number(b.dataset.decade) === f.decade && sameCrit(b.dataset.criterion, f.criterion);
    b.classList.toggle('focused', Boolean(on));
    b.tabIndex = on ? 0 : -1;
    if (on && moveDomFocus) {
      b.focus({ preventScroll: true });
      b.scrollIntoView({ block, inline: 'nearest' });
    }
  }
  if (!cellButtons().some((b) => b.tabIndex === 0)) cellButtons()[0]?.setAttribute('tabindex', '0');
}

// DISPLAY-08: pointing at or moving to a cell marks it; nothing else on the page changes.
function setFocus(decade, criterion, { moveDomFocus = false } = {}) {
  state.vibeFocus = null;
  for (const b of document.querySelectorAll('#vibe-shelf .pick.focused')) b.classList.remove('focused');
  state.focus = { decade, criterion };
  markFocus(moveDomFocus);
}

function defaultFocus() {
  const { decades, criteria } = axes();
  const valid = (f) => f && decades.includes(f.decade) && criteria.some((c) => sameCrit(c, f.criterion));
  if (valid(state.focus)) return state.focus;
  if (state.blendOn) {
    const first = state.blend?.cells[0];
    return first ? { decade: first.decade, criterion: first.criterion } : decades.length && criteria.length ? { decade: decades[0], criterion: criteria[0] } : null;
  }
  // DISPLAY-02: open on the GOAT that changed most recently.
  const server = state.profile?.focus?.[state.view];
  if (valid(server)) return server;
  return decades.length && criteria.length ? { decade: decades[0], criterion: criteria[0] } : null;
}

const grid = $('#matrix');
// Tell the styles which edges hide more columns, so they can fade.
function markOverflow() {
  const more = [];
  if (grid.scrollLeft > 2) more.push('left');
  if (grid.scrollLeft + grid.clientWidth < grid.scrollWidth - 2) more.push('right');
  grid.dataset.more = more.join(' ');
}
grid.addEventListener('scroll', markOverflow, { passive: true });
addEventListener('resize', markOverflow);
// DISPLAY-05: arrow keys and Enter, so a remote's d-pad can drive it later.
grid.addEventListener('keydown', (ev) => {
  const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  const { decades, criteria } = axes();
  if (!state.focus || !decades.length) return;
  if (ev.key === 'Enter' || ev.key === ' ') {
    ev.preventDefault();
    openCell(state.focus.decade, state.focus.criterion);
    return;
  }
  const mv = moves[ev.key];
  if (!mv) return;
  ev.preventDefault();
  const r = decades.indexOf(state.focus.decade);
  const c = criteria.findIndex((x) => sameCrit(x, state.focus.criterion));
  const nr = Math.max(0, Math.min(decades.length - 1, r + mv[0]));
  const nc = Math.max(0, Math.min(criteria.length - 1, c + mv[1]));
  setFocus(decades[nr], criteria[nc], { moveDomFocus: true });
});
grid.addEventListener('focusin', (ev) => {
  const b = ev.target.closest('.cell');
  if (b) setFocus(Number(b.dataset.decade), b.dataset.criterion);
});
grid.addEventListener('click', (ev) => {
  const b = ev.target.closest('.cell');
  if (!b) return;
  const decade = Number(b.dataset.decade);
  const { criterion } = b.dataset;
  setFocus(decade, criterion);
  openCell(decade, criterion);
});

// ---- opening a cell (TITLE-06, MATRIX-05..12) ---------------------------------------

const cellUrlFor = (m, decade, criterion) => `/api/profiles/${enc(state.profile.id)}/matrix/${m}/cell/${decade}/${enc(criterion)}/entries`;

/** A filled cell opens its GOAT's title page, with the cell's stack on it; an empty one opens the add panel. */
function openCell(decade, criterion) {
  const m = state.view;
  const top = state.blendOn ? blendPicks(decade, criterion)[0]?.item : cellOf(decade, criterion)?.entries[0];
  if (top) return openTitle(m, top, { decade, criterion });
  if (state.blendOn) return toast(`Nobody in this blend has a ${criterion} pick for the ${decadeLong(decade)}.`);
  openAdd({ media: m, decade, criterion });
}

// ---- the add panel (MATRIX-13..15) ----------------------------------------------------

function openAdd(ctx) {
  state.cellCtx = ctx;
  const { media: m, decade, criterion } = ctx;
  $('#cell-title').textContent = `Add to ${criterion}, ${decadeLong(decade)}`;
  $('#search-q').value = '';
  $('#results').replaceChildren();
  $('#search-note').textContent = m !== 'music' && !state.config.providers.tmdb ? 'TMDb isn’t connected.' : '';
  $('#manual').open = false;
  for (const l of document.querySelectorAll('#manual-form [data-for]')) l.hidden = !l.dataset.for.split(' ').includes(m);
  // MATRIX-14: the cell's decade bounds what can be found and typed.
  const lo = decade, hi = decade + 9;
  const what = { movie: 'Movies released', tv: 'Shows on the air', music: 'Albums released' }[m];
  $('#search-range').replaceChildren(`${what} `, el('strong', {}, `${lo}–${hi}`));
  const form = $('#manual-form');
  form.reset();
  yearGrid('year', decade);
  yearGrid('aired-from', decade, { earlier: true });
  $('#earlier').hidden = true;
  Object.assign(form.elements['aired-from-earlier'], { min: 1920, max: lo - 1 });
  Object.assign(form.elements['aired-to'], { min: lo, max: 2100 });
  renderRankChoice();
  loadLibrary(ctx);
  loadBrowse(ctx);
  $('#cell-dialog').showModal();
  $('#search-q').focus();
}

// SUGGEST-06: TMDb's most-voted titles from this decade, of the criterion when it names a genre or keyword.
// SUGGEST-11: for music, Wikidata's albums of the criterion's genre, most listened first; none when it names no genre.
const browseSource = (m) => (m === 'music' ? state.config.providers.wikidata && 'wikidata' : state.config.providers.tmdb && 'tmdb');
const BROWSE_NAME = { tmdb: 'TMDb', wikidata: 'Wikidata' };

async function loadBrowse(ctx) {
  state.browse = null;
  const src = browseSource(ctx.media);
  $('#browse').hidden = !src;
  $('#browse-results').replaceChildren();
  $('#browse-note').textContent = '';
  if (!src) return;
  $('#browse-head').textContent = `On ${BROWSE_NAME[src]}`;
  try {
    const { results, matched } = await api('GET', `/api/${src}/browse?media=${ctx.media}&decade=${ctx.decade}&criterion=${enc(ctx.criterion)}`);
    if (state.cellCtx !== ctx) return;
    if (src === 'wikidata' && !matched) { $('#browse').hidden = true; return; }
    state.browse = results;
    renderBrowse();
  } catch (err) {
    if (state.cellCtx === ctx) $('#browse-note').textContent = err.message;
  }
}

function renderBrowse() {
  if (!state.browse) return;
  const { media: m, decade } = state.cellCtx;
  const typed = $('#search-q').value.trim();
  const q = norm(typed);
  // What Emby lists already, it lists first.
  const owned = new Set((state.library ?? []).map(titleKey));
  const shown = state.browse.filter((r) => !owned.has(titleKey(r)) && (!q || norm(`${r.title} ${r.artist ?? ''}`).includes(q))).slice(0, 40);
  const where = BROWSE_NAME[browseSource(m)];
  $('#browse-note').textContent = shown.length ? '' : typed ? `Nothing on ${where} from the ${decadeLong(decade)} matches “${typed}”.` : `Nothing on ${where} from the ${decadeLong(decade)}.`;
  $('#browse-results').replaceChildren(...shown.map((r) => resultRow({ ...r, note: r.votes ? `${r.votes.toLocaleString()} votes` : listensText(r.listens) || undefined }, m)));
}

// EMBY-09: the library's titles from this decade, the criterion's genre first; typing narrows them.
// EMBY-17: until something is typed, only titles someone has played.
async function loadLibrary(ctx) {
  state.library = null;
  $('#library').hidden = !state.config.providers.emby;
  $('#library-results').replaceChildren();
  $('#library-note').textContent = '';
  if (!state.config.providers.emby) return;
  try {
    const { results } = await api('GET', `/api/emby/discover?media=${ctx.media}&decade=${ctx.decade}&criterion=${enc(ctx.criterion)}`);
    if (state.cellCtx !== ctx) return;
    state.library = results;
    renderLibrary();
    renderBrowse();
  } catch (err) {
    if (state.cellCtx === ctx) $('#library-note').textContent = err.message;
  }
}

function renderLibrary() {
  if (!state.library) return;
  const { media: m, decade, criterion } = state.cellCtx;
  const typed = $('#search-q').value.trim();
  const q = norm(typed);
  const shown = state.library.filter((r) => (q ? norm(`${r.title} ${r.artist ?? ''}`).includes(q) : r.plays > 0)).slice(0, 60);
  $('#library-note').textContent = shown.length ? '' : typed ? `Nothing in Emby from the ${decadeLong(decade)} matches “${typed}”.` : `Nothing played in Emby from the ${decadeLong(decade)}.`;
  $('#library-results').replaceChildren(...shown.map((r) => resultRow({ ...r, note: [r.match && criterion, r.plays && `${r.plays} ${r.plays === 1 ? 'play' : 'plays'}`].filter(Boolean).join(', ') || undefined }, m)));
}

$('#search-q').addEventListener('input', () => { renderLibrary(); renderBrowse(); });

const resultRow = (r, m) => el('li', {},
  el('button', { type: 'button', onclick: () => pick(r) },
    thumb(r, m),
    el('span', {}, el('strong', {}, r.title), el('span', { class: 'sub', style: 'display:block' }, [r.artist, yearText(r, m), r.note].filter(Boolean).join(', ')))));

function renderRankChoice() {
  const { media: m, decade, criterion } = state.cellCtx;
  const count = cellIn(m, decade, criterion)?.entries.length ?? 0;
  const sel = $('#add-rank');
  sel.replaceChildren(...Array.from({ length: count + 1 }, (_, i) => el('option', { value: i + 1 }, i === 0 ? '1, the GOAT' : i === count ? `${i + 1}, the bottom` : String(i + 1))));
  sel.value = String(count + 1);
}

/** After any change to the profile, refresh whatever is showing. */
async function refresh() {
  if (state.view === 'title') {
    await reloadTitle();
  } else if (MEDIA.includes(state.view)) {
    renderMatrix();
  } else {
    renderHome();
  }
  renderHero();
}

async function mutate(fn, done, action) {
  try {
    state.profile = await fn();
    await refresh();
    if (done) toast(done, action ? { action } : {});
    return true;
  } catch (err) {
    toast(err.message, { error: true });
    return false;
  }
}

/** Where a cell's GOAT is showing right now: its row in a title page's stack, or its grid cell. */
function goatSpot(m, decade, criterion) {
  const ctx = state.title?.ctx;
  if (state.view === 'title' && ctx && ctx.decade === decade && sameCrit(ctx.criterion, criterion)) return $('.cell-stack li:first-child');
  if (state.view === 'title') return document.querySelector(`.title-where .where[data-decade="${decade}"][data-criterion="${CSS.escape(criterion)}"]`);
  if (state.view === m) return document.querySelector(`#matrix .cell[data-decade="${decade}"][data-criterion="${CSS.escape(criterion)}"]`);
  return null;
}

$('#search-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const q = $('#search-q').value.trim();
  if (!q) return;
  $('#search-note').textContent = 'Searching';
  const { media: m, decade } = state.cellCtx;
  const res = await api('GET', `/api/search?media=${m}&decade=${decade}&q=${enc(q)}`).catch((err) => ({ results: [], reason: err.message }));
  $('#search-note').textContent = res.reason ?? (res.results.length ? '' : `No ${MEDIA_WORD[m]}s from the ${decadeLong(decade)} match “${q}”.`);
  if (res.reason) $('#manual').open = true;
  $('#results').replaceChildren(...res.results.map((r) => resultRow(r, m)));
});

/** METADATA-08: the decade's ten years as one choice; for a show, "Before" opens a year field for one that started earlier. */
function yearGrid(name, decade, { earlier = false } = {}) {
  const chip = (value, label) => el('label', { class: 'year' }, el('input', { type: 'radio', name, value }), el('span', {}, label));
  $(`#manual-form .year-grid[data-name="${name}"]`).replaceChildren(
    ...(earlier ? [chip('earlier', `Before ${decade}`)] : []),
    ...Array.from({ length: 10 }, (_, i) => chip(String(decade + i), String(decade + i))));
}

$('#manual-form').addEventListener('change', (ev) => {
  if (ev.target.name !== 'aired-from') return;
  const before = ev.target.value === 'earlier';
  $('#earlier').hidden = !before;
  ev.currentTarget.elements['aired-from-earlier'].required = before;
});

$('#manual-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const item = {};
  for (const input of ev.target.querySelectorAll('input')) {
    if (!input.name || input.value === '' || input.closest('[hidden]')) continue;
    if (input.type === 'radio' && !input.checked) continue;
    item[input.name] = input.value;
  }
  if (item['aired-from'] === 'earlier') item['aired-from'] = item['aired-from-earlier'];
  delete item['aired-from-earlier'];
  for (const k of ['year', 'aired-from', 'aired-to']) if (item[k] != null) item[k] = Number(item[k]);
  pick(item);
});

async function pick(raw) {
  await add(await prepare(raw), Number($('#add-rank').value));
}

/** An Emby or search result as an entry to store: no display-only fields, ids filled from TMDb. */
async function prepare(raw) {
  const { media: m } = state.cellCtx;
  let item = { ...raw };
  delete item.overview;
  delete item.source;
  delete item.note;
  delete item.emby;
  delete item.match;
  delete item.plays;
  delete item.votes;
  delete item.listens;
  // Fill IMDb id and airing span from TMDb before adding.
  if (item.tmdb && m !== 'music') {
    try { item = { ...item, ...stripEmpty(await api('GET', `/api/details?media=${m}&tmdb=${item.tmdb}`)) }; } catch { /* keep what search gave */ }
  }
  return item;
}

const siteOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

const stripEmpty = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ''));

/** No "are you sure": the add lands at once, and Undo takes it back (MATRIX-15). */
async function add(item, rank) {
  const { media: m, decade, criterion } = state.cellCtx;
  try {
    const before = stackRows();
    const out = await api('POST', cellUrlFor(m, decade, criterion), { item, rank });
    $('#cell-dialog').close();
    $('#manual-form').reset();
    state.profile = out;
    await refresh();
    const at = out.added.rank;
    await slideRows(before);
    if (at === 1) celebrate(goatSpot(m, decade, criterion));
    toast(at === 1 ? `${item.title} is the new GOAT here` : `Added ${item.title} at ${at}`, {
      action: { label: 'Undo', run: () => mutate(() => api('DELETE', `${cellUrlFor(m, decade, criterion)}/${at}`), `Took ${item.title} back out`) },
    });
  } catch (err) {
    toast(err.message, { error: true });
  }
}

// DISPLAY-09: any panel closes on a click outside it, as well as on Escape. Both
// the press and the release must land outside: a press inside that ends outside
// (selecting text in a field, a number spinner, a field's autofill list) fires
// its click on the dialog itself, with the pointer past its edge.
const outsideDialog = (ev) => {
  const d = ev.target;
  if (!(d instanceof HTMLDialogElement) || !d.open) return null;
  const r = d.getBoundingClientRect();
  const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
  return inside ? null : d;
};
let pressedOutside = null;
document.addEventListener('pointerdown', (ev) => { pressedOutside = outsideDialog(ev); });
document.addEventListener('click', (ev) => {
  const d = outsideDialog(ev);
  if (d && d === pressedOutside) d.close();
  pressedOutside = null;
});

// ---- matrix editor (MATRIX-02/03/04) ----------------------------------------------

$('#edit-matrix').addEventListener('click', () => { renderEditor(); $('#editor').showModal(); });

function renderEditor() {
  const m = matrix();
  const first = state.view === 'movie' ? 1920 : 1950;
  const all = [];
  for (let d = first; d <= 2020; d += 10) all.push(d);
  $('#decades').replaceChildren(...all.map((d) => el('label', {},
    el('input', { type: 'checkbox', value: d, checked: m.decades.includes(d), onchange: saveDecades }), decadeLong(d))));
  const crit = m.criteria;
  $('#criteria').replaceChildren(...crit.map((c, i) => el('li', {},
    el('span', {}, c),
    el('button', { 'aria-label': `Move ${c} left`, disabled: i === 0, onclick: () => critOp({ op: 'move', name: c, index: i - 1 }) }, '←'),
    el('button', { 'aria-label': `Move ${c} right`, disabled: i === crit.length - 1, onclick: () => critOp({ op: 'move', name: c, index: i + 1 }) }, '→'),
    el('button', { onclick: () => { const to = prompt(`Rename “${c}” to`, c); if (to && to !== c) critOp({ op: 'rename', name: c, to }); } }, 'Rename'),
    el('button', { onclick: () => critOp({ op: 'remove', name: c }) }, 'Remove'))));
  const starters = state.config.starter.criteria[state.view].filter((s) => !crit.some((c) => sameCrit(c, s)));
  $('#starter-note').textContent = starters.length ? 'Starter genres:' : '';
  $('#starters').replaceChildren(...starters.map((s) => el('button', { type: 'button', onclick: () => critOp({ op: 'add', name: s }) }, `+ ${s}`)));
  renderEmbyGenres();
}

// EMBY-10: the library's genres as criteria, most-held first; none the matrix has or the starters offer.
async function renderEmbyGenres() {
  const m = state.view;
  const note = $('#emby-genre-note');
  const box = $('#emby-genres');
  note.textContent = '';
  box.replaceChildren();
  if (!state.config.providers.emby) return;
  // Starters and criteria both count, so 'sci-fi' keeps 'Science Fiction' off the list.
  const taken = [...matrix().criteria, ...state.config.starter.criteria[m]];
  let genres;
  try {
    ({ genres } = await api('GET', `/api/emby/genres?media=${m}&taken=${taken.map(enc).join(',')}`));
  } catch (err) {
    note.textContent = err.message;
    return;
  }
  if (state.view !== m) return;
  const offer = genres.slice(0, 24);
  note.textContent = offer.length ? 'Emby genres:' : '';
  box.replaceChildren(...offer.map((g) => {
    const name = g.name.toLocaleLowerCase();
    return el('button', { type: 'button', 'aria-label': `Add ${name}, ${g.count} in Emby`, onclick: () => critOp({ op: 'add', name }) }, `+ ${name} `, el('span', { class: 'count' }, String(g.count)));
  }));
}

async function saveDecades() {
  const decades = [...document.querySelectorAll('#decades input:checked')].map((i) => Number(i.value));
  await mutate(() => api('PUT', `/api/profiles/${enc(state.profile.id)}/matrix/${state.view}/decades`, { decades }));
  ensureFocus();
}

async function critOp(body) {
  await mutate(() => api('POST', `/api/profiles/${enc(state.profile.id)}/matrix/${state.view}/criteria`, body));
  if (body.op === 'rename' && state.focus && sameCrit(state.focus.criterion, body.name)) state.focus.criterion = body.to;
  ensureFocus();
  renderEditor();
}

$('#criterion-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const name = $('#criterion-name').value.trim();
  if (!name) return;
  $('#criterion-name').value = '';
  critOp({ op: 'add', name });
});

function ensureFocus() {
  state.focus = defaultFocus();
  markFocus(false);
  renderHero();
}

// ---- views --------------------------------------------------------------------------

function syncTabs() {
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.view === state.view));
  document.body.dataset.view = state.view;
  $('#home-view').hidden = state.view !== 'home';
  $('#matrix-view').hidden = !MEDIA.includes(state.view);
  $('#title-view').hidden = state.view !== 'title';
  $('#edit-matrix').hidden = state.blendOn;
  // EMBY-08: movies and music only, and never a blend.
  $('#emby-playlist').hidden = state.blendOn || !state.config?.providers.emby || !['movie', 'music'].includes(state.view);
  syncVibeUi();
}

async function showView(view, { keepFocus = false } = {}) {
  if (view !== 'title' && location.hash) history.replaceState(null, '', location.pathname + location.search);
  state.view = view;
  syncTabs();
  if (view === 'home') {
    if (state.blendOn) await loadHomeBlend();
    state.homeFocus = validHomeFocus(state.homeFocus); // no ring until you point or tab
    renderHome();
  } else {
    if (!keepFocus) state.focus = null;
    if (state.blendOn) await loadBlend();
    state.focus = defaultFocus();
    renderMatrix();
  }
  renderHero();
  window.scrollTo({ top: 0, behavior: 'instant' });
  // TITLE-03: arriving from a title page's list, land on that cell, focused.
  if (keepFocus && view !== 'home') markFocus(true, 'center');
}

for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => showView(b.dataset.view));
$('.brand').addEventListener('click', (ev) => { ev.preventDefault(); showView('home'); });

// ---- title pages (TITLE-01..07) -------------------------------------------------------

/** A title page's address; `ctx` names the cell it was opened from, whose stack it shows. */
const titlePath = (m, e, ctx) => `title/${m}/${enc(titleKey(e))}${ctx ? `/in/${ctx.decade}/${enc(ctx.criterion)}` : ''}`;
const titleHref = (m, e, ctx) => `#${titlePath(m, e, ctx)}`;
const titleLink = (m, e, ctx) => el('a', { class: 'title-link', href: titleHref(m, e, ctx), onclick: (ev) => { ev.preventDefault(); openTitle(m, e, ctx); } }, e.title);

function openTitle(m, entry, ctx) {
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  location.hash = titlePath(m, entry, ctx);
}

async function showTitle(m, key, ctx) {
  if (state.view !== 'title') state.prevView = state.view;
  state.view = 'title';
  state.title = { media: m, key, ctx, data: null };
  syncTabs();
  $('#title-view').replaceChildren();
  renderHero();
  window.scrollTo({ top: 0, behavior: 'instant' });
  await reloadTitle();
}

async function reloadTitle() {
  const { media: m, key } = state.title;
  // In a blend, the cell's stack is the group's, for this title's category.
  if (state.blendOn && state.blend?.media !== m) {
    state.blend = await api('GET', `/api/blend?profiles=${state.blendIds.map(enc).join(',')}&media=${m}`).catch(() => null);
  }
  const token = (reloadTitle.token = (reloadTitle.token ?? 0) + 1);
  const seed = state.titleSeed?.key === key ? `&item=${enc(JSON.stringify(state.titleSeed.item))}` : '';
  const url = `/api/title?media=${m}&key=${enc(key)}${seed}`;
  try {
    // TITLE-05: show what's stored and where it's held at once; provider facts
    // (MusicBrainz allows one request a second) fill in when they arrive.
    state.title.data = await api('GET', `${url}&about=0`);
  } catch (err) {
    state.title.data = null;
    // The title may have just left every stack; the cell it came from still shows.
    if (err.status === 404 && state.title.ctx) {
      $('#title-view').replaceChildren(backButton(), el('div', { class: 'title-body solo' }, cellStack()));
      return;
    }
    $('#title-view').replaceChildren(backButton(), el('p', { class: 'note' }, err.status === 404 ? 'No profile holds this title any more.' : err.message));
    return;
  }
  renderHero();
  renderTitle();
  const full = await api('GET', url).catch((err) => ({ about: {}, reason: err.message }));
  if (token !== reloadTitle.token || state.view !== 'title' || state.title?.key !== key || !state.title.data) return;
  state.title.data = { ...state.title.data, about: full.about ?? {}, reason: full.reason, emby: full.emby, pending: false };
  renderHero();
  renderTitle();
}

const backButton = () => el('button', { type: 'button', class: 'ghost back', onclick: () => history.back() }, 'Back');

function renderTitle() {
  const { media: m, item, about, reason, appearances, emby } = state.title.data;
  const entry = { ...item, ...stripEmpty({ backdrop: about.backdrop, poster: about.poster }) };
  const facts = [];
  const fact = (label, value) => {
    if (!value || (Array.isArray(value) && !value.length)) return;
    facts.push(el('dt', {}, label), el('dd', {}, Array.isArray(value) ? andList(value) : value));
  };
  if (m === 'movie') {
    fact('Released', item.year && String(item.year));
    fact('Runtime', about.runtime && `${Math.floor(about.runtime / 60)} h ${about.runtime % 60} min`);
    fact('Directed by', about.directors);
  } else if (m === 'tv') {
    fact('On the air', yearText(item, 'tv'));
    fact('Seasons', about.seasons && `${about.seasons} (${about.episodes} episodes)`);
    fact('Created by', about.creators);
    fact('Network', about.networks);
  } else {
    // The artist leads the hero, so it isn't repeated here.
    fact('Released', longDate(about.released) ?? (item.year && String(item.year)));
    fact('Kind', about.kinds?.length > 1 ? about.kinds : null);
  }
  fact('Genres', about.genres);
  fact('Starring', about.cast);
  const links = [
    item.imdb && el('a', { href: `https://www.imdb.com/title/${item.imdb}/`, target: '_blank', rel: 'noopener' }, 'IMDb'),
    about.tmdbUrl && el('a', { href: about.tmdbUrl, target: '_blank', rel: 'noopener' }, 'TMDb'),
    item.mbid && el('a', { href: about.musicbrainzUrl ?? `https://musicbrainz.org/release-group/${item.mbid}`, target: '_blank', rel: 'noopener' }, 'MusicBrainz'),
    // METADATA-09: a link entered by hand, named by its site.
    item.link && el('a', { href: item.link, target: '_blank', rel: 'noopener' }, siteOf(item.link)),
  ].filter(Boolean);
  // An album's cover already fills the hero; a film or show's poster isn't shown anywhere else.
  const poster = m !== 'music' && el('span', { class: 'title-art', 'aria-hidden': 'true' });
  if (poster) loadFirst(artFor(entry, 'poster', m)).then((url) => { poster.style.backgroundImage = `url("${url}")`; }, () => {});

  // TITLE-02/03/07: every cell holding it, a way into each, and a way to make it the GOAT where it isn't.
  const mine = (a) => !state.blendOn && a.profile === state.profile?.id;
  const where = appearances.map((a) => el('li', {},
    el('button', { type: 'button', class: a.rank === 1 ? 'where goat' : 'where', dataset: { decade: a.decade, criterion: a.criterion }, onclick: () => drillTo(a.profile, m, a.decade, a.criterion) },
      el('span', { class: 'by', style: `--who:${colorOf(a.profile)}` }, a.name),
      el('span', {}, a.rank === 1 ? el('strong', { class: 'goat-word' }, 'GOAT') : `Number ${a.rank} of ${a.of}`, ` for ${a.criterion} in the ${decadeLong(a.decade)}`)),
    mine(a) && a.rank > 1 && el('button', { type: 'button', class: 'promote', onclick: () => moveIn(m, a.decade, a.criterion, a.rank, 1, item) }, 'Make GOAT')));

  $('#title-view').replaceChildren(
    backButton(),
    el('div', { class: `title-body${poster ? '' : ' no-art'}` },
      poster,
      el('div', { class: 'title-facts' },
        emby && el('p', { class: 'play' }, el('button', { type: 'button', class: 'primary', onclick: () => playTitle(m, emby, item.title) }, 'Play')),
        about.tagline && el('p', { class: 'tagline' }, about.tagline),
        about.overview && el('p', { class: 'overview' }, about.overview),
        facts.length > 0 && el('dl', {}, facts),
        m === 'music' && tracklist(about.tracks, state.title.data.pending),
        links.length > 0 && el('p', { class: 'links' }, ...links.flatMap((l, i) => (i ? [' ', l] : [l]))),
        reason && el('p', { class: 'note' }, reason),
        state.title.data.pending && m !== 'music' && el('p', { class: 'note' }, 'Getting details from TMDb…')),
      el('div', { class: 'title-side' },
        cellStack(),
        // TITLE-08: a suggested title nobody holds has no cells to list.
        appearances.length > 0 && el('section', { class: 'title-where', 'aria-labelledby': 'where-head' },
          el('h2', { id: 'where-head' }, appearances.some((a) => a.rank === 1) ? 'Where it’s a GOAT' : 'Where it’s picked'),
          el('ul', {}, where)))));
}

// ---- Emby (EMBY-03..08) ----------------------------------------------------------------

/** EMBY-03/04: choose a client to play on; with none taking remote control, Emby's web app. */
async function playTitle(m, emby, title) {
  let sessions;
  try {
    ({ sessions } = await api('GET', `/api/emby/sessions?media=${m}`));
  } catch (err) {
    toast(err.message, { error: true });
    return;
  }
  // A blocked pop-up leaves the dialog, holding just the web app link.
  if (!sessions.length && window.open(emby.web, '_blank', 'noopener')) return;
  $('#play-title').textContent = `Play ${title} on`;
  $('#devices').replaceChildren(
    ...sessions.map((s) => el('li', {}, el('button', { type: 'button', onclick: () => playOn(s, m, emby, title) },
      el('strong', {}, s.device), el('span', { class: 'sub' }, [s.client, s.user, s.lastActive && `active ${ago(s.lastActive)}`].filter(Boolean).join(', '))))),
    el('li', {}, el('a', { href: emby.web, target: '_blank', rel: 'noopener', onclick: () => $('#play-dialog').close() }, 'Emby web app')));
  $('#play-dialog').showModal();
}

function ago(iso) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!(min >= 2)) return 'just now';
  if (min < 60) return `${min} minutes ago`;
  const h = Math.round(min / 60);
  if (h < 36) return h === 1 ? 'an hour ago' : `${h} hours ago`;
  return `${Math.round(h / 24)} days ago`;
}

async function playOn(s, m, emby, title) {
  $('#play-dialog').close();
  try {
    await api('POST', '/api/emby/play', { session: s.id, media: m, item: emby.id });
    toast(`Playing ${title} on ${s.device}`);
  } catch (err) {
    toast(err.message, { error: true });
  }
}

// EMBY-05..07: this profile's GOATs, saved to their Emby account.
$('#emby-playlist').addEventListener('click', async (ev) => {
  const b = ev.currentTarget;
  b.disabled = true;
  try {
    const out = await api('POST', '/api/emby/playlist', { profile: state.profile.id, media: state.view });
    toast(`${out.replaced ? 'Updated' : 'Saved'} “${out.name}” for ${out.user}: ${out.goats} of ${out.of} GOATs`, {
      action: { label: 'Open', run: () => window.open(out.web, '_blank', 'noopener') },
    });
  } catch (err) {
    toast(err.message, { error: true });
  } finally {
    b.disabled = false;
  }
});

/** The crown, small: the Make GOAT button in a stack row, where a word would crowd the title. */
function crownIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 18');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path d="M2 15 L3.2 4.5 L8 9.5 L12 2 L16 9.5 L20.8 4.5 L22 15 Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>';
  return svg;
}

/** A MusicBrainz date (1972, 1972-02 or 1972-02-25) as people write it. */
function longDate(iso) {
  if (!iso) return null;
  const [y, mo, d] = iso.split('-').map(Number);
  if (!mo) return String(y);
  const date = new Date(Date.UTC(y, mo - 1, d || 1));
  return date.toLocaleDateString(undefined, { timeZone: 'UTC', year: 'numeric', month: 'long', ...(d ? { day: 'numeric' } : {}) });
}

const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}`.replace(/:60$/, ':59');

/**
 * TITLE-01: an album's tracks, as its original release ran them. A vinyl
 * original is split by side (its numbers read A1, B1); several discs by disc.
 */
function tracklist(tracks, pending) {
  if (!tracks) {
    return pending && el('section', { class: 'tracks', 'aria-labelledby': 'tracks-head' },
      el('h2', { id: 'tracks-head' }, 'Tracks'), el('p', { class: 'note' }, 'Getting the tracklist from MusicBrainz…'));
  }
  const all = tracks.discs.flatMap((d) => d.tracks);
  const total = all.reduce((n, tr) => n + (tr.length ?? 0), 0);
  const groups = [];
  tracks.discs.forEach((disc, i) => {
    for (const tr of disc.tracks) {
      const side = /^[A-Z]/.test(tr.number) ? tr.number[0] : null;
      const label = side ? `Side ${side}` : tracks.discs.length > 1 ? (disc.title ? `Disc ${i + 1}: ${disc.title}` : `Disc ${i + 1}`) : null;
      if (!groups.length || groups.at(-1).label !== label) groups.push({ label, tracks: [] });
      groups.at(-1).tracks.push(tr);
    }
  });
  const summary = [`${all.length} track${all.length === 1 ? '' : 's'}`, total && `${Math.round(total / 60000)} min`].filter(Boolean).join(', ');
  return el('section', { class: 'tracks', 'aria-labelledby': 'tracks-head' },
    el('h2', { id: 'tracks-head' }, 'Tracks', el('span', { class: 'count' }, summary)),
    groups.map((g) => el('div', { class: 'side' },
      g.label && el('h3', {}, g.label),
      el('ol', {}, g.tracks.map((tr) => el('li', {},
        el('span', { class: 'n' }, tr.number.replace(/^[A-Z]/, '') || tr.number),
        el('span', { class: 'tt' }, tr.title),
        el('span', { class: 'len' }, tr.length ? clock(tr.length) : '')))))));
}

/**
 * TITLE-06: the stack of the cell this page was opened from, ranked, with the
 * moves that used to live in a sidebar. In a blend it's the group's ranking,
 * read-only.
 */
function cellStack() {
  const ctx = state.title.ctx;
  if (!ctx) return null;
  const m = state.title.media;
  const { decade, criterion } = ctx;
  const head = el('h2', { id: 'stack-head' }, `${criterion[0].toUpperCase()}${criterion.slice(1)}, ${decadeLong(decade)}`);
  const here = (e) => titleKey(e) === state.title.key;
  if (state.blendOn) {
    const picks = state.blend?.cells.find((c) => c.decade === decade && sameCrit(c.criterion, criterion))?.picks ?? [];
    return el('section', { class: 'cell-stack', 'aria-labelledby': 'stack-head' }, head,
      el('ol', {}, picks.map((p) => el('li', { class: here(p.item) ? 'here' : '' },
        thumb(p.item, m),
        el('span', {}, titleLink(m, p.item, ctx), el('span', { class: 'sub' }, p.holders.map((h) => `${h.name} at ${h.rank}`).join(', ')))))));
  }
  const entries = cellIn(m, decade, criterion)?.entries ?? [];
  return el('section', { class: 'cell-stack', 'aria-labelledby': 'stack-head' }, head,
    entries.length
      ? el('ol', {}, entries.map((e, i) => {
        const rank = i + 1;
        return el('li', { class: here(e) ? 'here' : '', 'aria-current': here(e) ? 'true' : null, dataset: { key: titleKey(e) } },
          thumb(e, m),
          el('span', {}, titleLink(m, e, ctx), el('span', { class: 'sub' }, [e.artist, yearText(e, m)].filter(Boolean).join(', '))),
          el('span', { class: 'ops' },
            rank > 1 && el('button', { type: 'button', class: 'promote crown-btn', 'aria-label': `Make ${e.title} the GOAT`, title: 'Make GOAT', onclick: () => moveIn(m, decade, criterion, rank, 1, e) }, crownIcon()),
            el('button', { type: 'button', 'aria-label': `Move ${e.title} up`, disabled: rank === 1, onclick: () => moveIn(m, decade, criterion, rank, rank - 1, e) }, '↑'),
            el('button', { type: 'button', 'aria-label': `Move ${e.title} down`, disabled: rank === entries.length, onclick: () => moveIn(m, decade, criterion, rank, rank + 1, e) }, '↓'),
            el('button', { type: 'button', 'aria-label': `Remove ${e.title}`, onclick: () => removeIn(m, decade, criterion, rank, e) }, '✕')));
      }))
      : el('p', { class: 'note' }, 'Nothing left in this cell.'),
    el('button', { type: 'button', class: 'ghost add-pick', onclick: () => openAdd({ media: m, decade, criterion }) }, 'Add a pick'));
}

async function moveIn(m, decade, criterion, from, to, e) {
  const msg = to === 1 ? `${e.title} is the new GOAT for ${criterion} in the ${decadeLong(decade)}` : null;
  const undo = { label: 'Undo', run: async () => { const b = stackRows(); if (await mutate(() => api('PATCH', `${cellUrlFor(m, decade, criterion)}/${to}`, { to: from }))) await slideRows(b); } };
  const before = stackRows();
  const ok = await mutate(() => api('PATCH', `${cellUrlFor(m, decade, criterion)}/${from}`, { to }), msg, to === 1 ? undo : null);
  if (!ok) return;
  // The others step down while it rises; only once it's in first place does the crown drop.
  await slideRows(before, titleKey(e));
  if (to === 1) celebrate(goatSpot(m, decade, criterion));
}

function removeIn(m, decade, criterion, rank, e) {
  const item = Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'added'));
  const undo = { label: 'Undo', run: () => mutate(() => api('POST', cellUrlFor(m, decade, criterion), { item, rank }), `Put ${e.title} back`) };
  return mutate(() => api('DELETE', `${cellUrlFor(m, decade, criterion)}/${rank}`), `Removed ${e.title}`, undo);
}

async function drillTo(profileId, m, decade, criterion) {
  state.selected = [profileId];
  await applySelection({ view: m, focus: { decade, criterion } });
}

const TITLE_ROUTE = /^#title\/(movie|tv|music)\/([^/]+)(?:\/in\/(\d{4})\/(.+))?$/;
function route() {
  const match = location.hash.match(TITLE_ROUTE);
  if (match) {
    const ctx = match[3] ? { decade: Number(match[3]), criterion: decodeURIComponent(match[4]) } : null;
    return showTitle(match[1], decodeURIComponent(match[2]), ctx);
  }
  if (state.view === 'title') return showView(MEDIA.includes(state.prevView) || state.prevView === 'home' ? state.prevView : 'home');
}
window.addEventListener('hashchange', route);
// A remote's back button: Escape leaves a title page (dialogs handle their own Escape).
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && state.view === 'title' && !document.querySelector('dialog[open]')) history.back();
});

// ---- profiles (PROFILE-01..03) ------------------------------------------------------

// PROFILE-06: each person's color. Light, distinct from the three media colors,
// and dark text on any of them passes AA.
const PERSON_COLORS = ['#7ba7ff', '#c39bff', '#74d99f', '#ff9f5a', '#9fb3c8', '#f2e27a'];
const hashOf = (s) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Colors by profile id: each takes its hashed color, or the next one free, in id order. */
function personColors() {
  const ids = state.profiles.map((p) => p.id).sort();
  const key = ids.join(',');
  if (personColors.key === key) return personColors.map;
  const map = new Map();
  const taken = new Set();
  for (const id of ids) {
    let i = hashOf(id) % PERSON_COLORS.length;
    for (let step = 0; step < PERSON_COLORS.length && taken.has(i); step++) i = (i + 1) % PERSON_COLORS.length;
    taken.add(i);
    map.set(id, PERSON_COLORS[i]);
  }
  personColors.key = key;
  personColors.map = map;
  return map;
}
const colorOf = (id) => personColors().get(id) ?? PERSON_COLORS[4];
/** A holder tag (who holds a pick in a blend), in that person's color. */
const holderTag = (h, title) => el('span', { class: 'holder', title, style: `--who:${colorOf(h.profile)}` }, h.name);

/**
 * PROFILE-03/06: the people selected sit together in one badge, its fill blending
 * their colors; everyone else waits beside it, outlined in theirs.
 */
function renderPeople() {
  const usable = state.profiles.filter((p) => !p.error);
  const on = usable.filter((p) => state.selected.includes(p.id));
  const off = usable.filter((p) => !state.selected.includes(p.id));
  const colors = on.map((p) => colorOf(p.id));
  const fill = colors.length > 1
    ? `linear-gradient(90deg, ${colors.map((c, i) => `${c} ${Math.round(((i + 0.5) / colors.length) * 100)}%`).join(', ')})`
    : colors[0];
  // A name always means "just this person"; the & beside someone else blends them in.
  const name = (p, selected) => el('button', {
    type: 'button', class: 'person', 'aria-pressed': String(selected), style: `--who:${colorOf(p.id)}`,
    title: selected && on.length === 1 ? `${p.name}'s picks` : `Just ${p.name}`,
    onclick: () => choosePerson(p.id),
  }, p.name);
  const waiting = (p) => el('span', { class: 'waiting', style: `--who:${colorOf(p.id)}` },
    name(p, false),
    el('button', { type: 'button', class: 'join', 'aria-label': `Blend in ${p.name}`, title: `Blend in ${p.name}`, onclick: () => joinPerson(p.id) }, '&'));
  const together = el('div', { class: `together${on.length > 1 ? ' blended' : ''}`, style: `background:${fill}` },
    on.flatMap((p, i) => (i ? [el('span', { class: 'and', 'aria-hidden': 'true' }, '&'), name(p, true)] : [name(p, true)])));
  $('#people').replaceChildren(
    together,
    ...off.map(waiting),
    el('button', { type: 'button', class: 'person add', 'aria-label': 'New profile', title: 'New profile', onclick: newProfile }, '+'));
  const broken = state.profiles.find((p) => p.error);
  if (broken) toast(broken.error, { error: true });
}

// PROFILE-03: a name shows just that person; & adds someone to the blend.
async function choosePerson(id) {
  if (state.selected.length === 1 && state.selected[0] === id) return;
  state.selected = [id];
  await applySelection();
}

async function joinPerson(id) {
  if (state.selected.includes(id)) return;
  state.selected = [...state.selected, id];
  await applySelection();
}

async function applySelection({ view, focus } = {}) {
  // Re-read who exists: a profile can vanish under an open page (a deleted
  // file, a reset demo). Drop it from the selection and say so, rather than
  // failing with "not found".
  state.profiles = await api('GET', '/api/profiles');
  const usable = state.profiles.filter((p) => !p.error).map((p) => p.id);
  const gone = state.selected.filter((id) => !usable.includes(id));
  state.selected = state.selected.filter((id) => usable.includes(id));
  if (!state.selected.length && usable.length) state.selected = [usable[0]];
  if (gone.length) toast(`${andList(gone)} ${gone.length === 1 ? 'is' : 'are'} no longer on this server.`, { error: true });
  if (!state.selected.length) {
    renderPeople();
    newProfile();
    return;
  }
  localStorage.setItem('goat.people', JSON.stringify(state.selected));
  state.blendOn = state.selected.length > 1;
  state.blendIds = [...state.selected];
  state.profile = await api('GET', `/api/profiles/${enc(state.selected[0])}`);
  state.focus = focus ?? null;
  state.homeFocus = null;
  state.blend = null;
  state.homeBlend = {};
  renderPeople();
  const next = view ?? (state.view === 'title' ? state.prevView : state.view);
  await showView(MEDIA.includes(next) || next === 'home' ? next : 'home', { keepFocus: Boolean(focus) });
}

async function selectProfile(id) {
  state.selected = [id];
  await applySelection();
}

function newProfile() {
  const d = $('#new-profile');
  $('#np-form').reset();
  d.returnValue = '';
  d.showModal();
}

$('#new-profile').addEventListener('close', async () => {
  if ($('#new-profile').returnValue !== 'create') return;
  const name = new FormData($('#np-form')).get('name').trim();
  const id = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  try {
    await api('POST', '/api/profiles', { id, name });
    state.profiles = await api('GET', '/api/profiles');
    await selectProfile(id);
    toast(`Created ${name}. Open Movies, TV or Music to add picks.`);
  } catch (err) {
    toast(err.message, { error: true });
  }
});

// ---- blend (BLEND-01..05) -------------------------------------------------------------

async function loadHomeBlend() {
  const ids = state.blendIds.map(enc).join(',');
  const all = await Promise.all(MEDIA.map((m) => api('GET', `/api/blend?profiles=${ids}&media=${m}`)));
  state.homeBlend = Object.fromEntries(MEDIA.map((m, i) => [m, all[i]]));
}

async function loadBlend() {
  if (state.blendIds.length < 2) {
    state.blend = null;
    renderVibes();
    return;
  }
  state.blend = await api('GET', `/api/blend?profiles=${state.blendIds.map(enc).join(',')}&media=${state.view}`);
  renderVibes();
}

// ---- vibes (DISPLAY-11..14, BLEND-04) ---------------------------------------------------

const vibeOn = (c) => state.vibes.some((v) => sameCrit(v, c));

/**
 * DISPLAY-11 / BLEND-04: the picks for the vibes that are on, from every
 * decade. A blend's come most shared first; a profile's GOATs come first, then
 * the rest of each stack by rank. A pick that fits several vibes shows once,
 * naming each.
 */
function vibePicks() {
  if (!state.vibes.length || !MEDIA.includes(state.view)) return [];
  const cells = state.blendOn
    ? state.blend?.cells ?? []
    : (matrix()?.decades ?? []).flatMap((decade) => (matrix()?.criteria ?? []).map((criterion) => ({
      decade, criterion, picks: (cellOf(decade, criterion)?.entries ?? []).map((item, rank) => ({ item, holders: [], rank })),
    })));
  const seen = new Map();
  const out = [];
  for (const cell of cells.filter((c) => vibeOn(c.criterion))) {
    for (const p of cell.picks) {
      const key = `${cell.decade}|${titleKey(p.item)}`;
      const dup = seen.get(key);
      if (dup) {
        dup.criteria.push(cell.criterion);
        for (const h of p.holders) if (!dup.holders.some((x) => x.profile === h.profile)) dup.holders.push(h);
        dup.score = Math.max(dup.score, p.score ?? 0);
        dup.rank = Math.min(dup.rank, p.rank ?? 0);
        continue;
      }
      const g = { decade: cell.decade, criterion: cell.criterion, criteria: [cell.criterion], item: p.item, holders: [...p.holders], score: p.score ?? 0, rank: p.rank ?? 0 };
      seen.set(key, g);
      out.push(g);
    }
  }
  return out.sort(state.blendOn
    ? (a, b) => b.holders.length - a.holders.length || b.score - a.score || b.decade - a.decade
    : (a, b) => a.rank - b.rank || a.decade - b.decade);
}

const vibeKey = (g) => `${g.decade}|${titleKey(g.item)}`;
let shelfShown = '';

function renderVibes() {
  const grid = MEDIA.includes(state.view);
  const { criteria } = grid ? axes() : { criteria: [] };
  // A vibe names a column; one the matrix doesn't have goes.
  if (grid && criteria.length) state.vibes = state.vibes.filter((v) => criteria.some((c) => sameCrit(c, v)));
  // The chips: one per criterion, toggled like the people badges.
  $('#vibes').replaceChildren(...criteria.map((c) => el('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(vibeOn(c)), onclick: () => toggleVibe(c),
  }, c)));
  const picks = vibePicks();
  if (state.vibeFocus && !picks.some((g) => vibeKey(g) === state.vibeFocus)) state.vibeFocus = null;
  state.vibeFocus ??= picks[0] ? vibeKey(picks[0]) : null;
  syncVibeUi();
  // The shelf is rebuilt only when what it shows changes, so art doesn't flash on every matrix render.
  const shown = JSON.stringify([state.view, state.blendOn, picks.map((g) => [vibeKey(g), g.criteria, g.holders.map((h) => h.profile)])]);
  if (shown === shelfShown) return;
  shelfShown = shown;
  const empty = state.blendOn ? `Nobody here has a ${andList(state.vibes)} pick yet.` : `No ${andList(state.vibes)} picks yet.`;
  $('#vibe-shelf').replaceChildren(...(picks.length ? picks.map((g) => {
    const art = el('span', { class: 'art blank', 'aria-hidden': 'true' }, g.item.title);
    loadFirst(artFor(g.item, 'poster', state.view)).then((url) => { art.textContent = ''; art.classList.remove('blank'); art.style.backgroundImage = `url("${url}")`; }, () => {});
    const whose = state.blendOn ? `, held by ${names(g.holders)}` : g.rank ? `, number ${g.rank + 1}` : ', the GOAT';
    return el('button', {
      class: `pick${vibeKey(g) === state.vibeFocus ? ' focused' : ''}`, role: 'listitem', type: 'button',
      dataset: { vibe: vibeKey(g) },
      'aria-label': `${g.item.title}, ${andList(g.criteria)} in the ${decadeLong(g.decade)}${whose}`,
      onclick: () => openTitle(state.view, g.item, { decade: g.decade, criterion: g.criterion }),
    }, art, el('span', {}, el('span', { class: 't' }, g.item.title), el('span', { class: 'why' }, `${andList(g.criteria)}, ${decadeLabel(g.decade)}`),
      state.blendOn && el('span', { class: 'holders' }, g.holders.map((h) => holderTag(h)))));
  }) : [el('p', { class: 'note' }, empty)]));
}

/**
 * DISPLAY-13/14: the vibes that are on, wherever they show: the chips' bar
 * and shelf above the matrix, the column headers, the sticky bar beside the
 * tabs, and the page address.
 */
function syncVibeUi() {
  const grid = MEDIA.includes(state.view);
  $('#vibe-bar').hidden = !grid;
  $('#vibe-section').hidden = !grid || !state.vibes.length;
  for (const b of document.querySelectorAll('#matrix .col-vibe')) b.setAttribute('aria-pressed', String(vibeOn(b.textContent)));
  const bar = $('#bar-vibes');
  bar.hidden = !grid || !state.vibes.length;
  bar.replaceChildren(...(grid ? state.vibes : []).map((v) => el('button', {
    type: 'button', class: 'chip', 'aria-pressed': 'true', 'aria-label': `Turn off ${v}`, onclick: () => toggleVibe(v),
  }, el('span', {}, v), el('span', { class: 'x', 'aria-hidden': 'true' }, '×'))));
  if (state.view === 'title') return; // a title page keeps its own address; the vibes come back with the grid
  const q = new URLSearchParams(location.search);
  q.delete('view');
  q.delete('vibe');
  if (grid && state.vibes.length) {
    q.set('view', state.view);
    for (const v of state.vibes) q.append('vibe', v);
  }
  const search = q.toString() ? `?${q}` : '';
  if (search !== location.search) history.replaceState(history.state, '', location.pathname + search + location.hash);
}

function toggleVibe(c) {
  state.vibes = vibeOn(c) ? state.vibes.filter((v) => !sameCrit(v, c)) : [...state.vibes, c];
  state.vibeFocus = null;
  renderVibes();
}

function setVibeFocus(key) {
  if (state.vibeFocus === key) return;
  state.vibeFocus = key;
  for (const b of document.querySelectorAll('#vibe-shelf .pick')) b.classList.toggle('focused', b.dataset.vibe === key);
}
$('#vibe-shelf').addEventListener('focusin', (ev) => {
  const b = ev.target.closest('.pick');
  if (b) setVibeFocus(b.dataset.vibe);
});

// ---- boot ---------------------------------------------------------------------------

async function boot() {
  // DISPLAY-14: a shared ?view=…&vibe=… address opens that matrix with those vibes on. Read before anything rewrites it.
  const asked = new URLSearchParams(location.search);
  state.vibes = asked.getAll('vibe');
  syncTabs();
  try {
    state.config = await api('GET', '/api/config');
    state.profiles = await api('GET', '/api/profiles');
  } catch (err) {
    $('#hero-title').textContent = 'The server is not answering';
    $('#hero-meta').textContent = `Start it with “just run”. (${err.message})`;
    return;
  }
  const usable = state.profiles.filter((p) => !p.error).map((p) => p.id);
  let want = [];
  try { want = JSON.parse(localStorage.getItem('goat.people') ?? '[]'); } catch { /* start fresh */ }
  state.selected = want.filter((id) => usable.includes(id));
  if (!state.selected.length && usable.length) state.selected = [usable[0]];
  if (!state.selected.length) {
    renderPeople();
    $('#hero-title').textContent = 'Who is this for?';
    $('#hero-meta').textContent = 'Create a profile to start your GOAT picks.';
    newProfile();
    return;
  }
  const deepLink = location.hash; // a shared #title/... link; applySelection resets the hash
  await applySelection({ view: MEDIA.includes(asked.get('view')) ? asked.get('view') : undefined });
  if (deepLink) {
    history.replaceState(null, '', deepLink);
    await route();
  }
}

boot();
