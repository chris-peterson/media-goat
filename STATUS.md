# media-goat: Spec Coverage Status

Tracking status of the requirements declared in [`SPEC.md`](SPEC.md).
Maintained by `/sextant:spec-status`.

**Last audit:** 2026-12-12
**Spec version:** root SPEC.md (unversioned)
**Coverage:** 92 Covered, 0 Partial, 0 Missing/Contradicts

The first implementation pass covered the whole spec. `just test` holds a test
for every category, and the samples test pins the committed jack/jill database.

## Status by category

| Prefix | Count | Status | Notes |
|--------|------:|--------|-------|
| PROFILE-01..06 | 6 | All Covered | `server/store.js` (`saveProfile`, `listProfiles`), `server/model.js` (`createProfile`), `web/app.js` (`renderPeople`, `togglePerson`, `personColors`, `holderTag`, `renderHome`, `homeItems`, `openFromHome`) |
| MATRIX-01..15 | 15 | All Covered | `server/model.js` (`addEntry`, `moveEntry`, `removeEntry`, `inDecade`, criteria ops), `server/providers/*` and `server/index.js` (decade-bounded `search`), `web/app.js` (`renderCell`, `add` with Undo) |
| BLEND-01..05 | 5 | All Covered | `server/blend.js` (`blend`, `blendCell`, `vibe`), `web/app.js` (`applySelection`, `loadBlend`, `loadHomeBlend`, `blendedGoatsFor`, `renderVibes`, `vibePicks`) |
| DISPLAY-01..15 | 15 | All Covered | `web/app.js` (`renderHero`, `currentHero`, `defaultFocus`, matrix `keydown` and `pointerover`, century rows in `renderMatrix`, `openAdd`, outside-click close, `celebrate`, `vibePicks`, `renderVibes`, `syncVibeUi`, `toggleVibe`, `.col-vibe` headers, `boot` reading `?view`/`vibe`), `web/styles.css` (`html:has(dialog[open])`), `server/model.js` (`latestGoatCell`), `server/index.js` (`listen` on 127.0.0.1). Backdrop, cover-art and gradient fallbacks all verified in the browser, as were vibes for a profile and a blend: header toggles, the bar's chips, and an address that reopens them |
| TITLE-01..08 | 8 | All Covered | `server/model.js` (`appearances`), `server/index.js` (`/api/title`), `server/providers/tmdb.js` and `musicbrainz.js` (`about`), `web/app.js` (`openCell`, `showTitle`, `renderTitle`, `cellStack`, `moveIn`, `removeIn`, `drillTo`, `openSuggested`), `server/index.js` (`unheldItem`), `server/providers/musicbrainz.js` (`album`) |
| STORE-01..05 | 5 | All Covered | `server/store.js` (`saveProfile`, `loadProfile`, `dataDir`), `server/kdl-codec.js` (`profileToKdl`, `kdlToProfile`) |
| EMBY-01..17 | 17 | All Covered | `server/providers/emby.js` (`toEntry`, `matchKeys`, `find`, `title`, `discover`, `suggest`, `playCounts`, `criterionMatches`, `genres`, `sessions`, `play`, `userFor`, `savePlaylist`, `image`), `server/model.js` (`goatsInOrder`), `server/index.js` (`/api/emby/*` routes, `emby` on `/api/title`), `web/app.js` (`playTitle`, `playOn`, `loadLibrary`, `renderLibrary`, `renderEmbyGenres`, `#emby-playlist`, `ghostPlan`, `ghostCell`, `suggestedCell`). Verified against stubbed responses, a local fake server in the browser, and Emby 4.10.2: library, discovery, genres, clients, matching, and a movie playlist saved, replaced and deleted. Remote play and album playlists not yet tried live |
| METADATA-01..09 | 9 | All Covered | `server/providers/tmdb.js` (`search`, `details`), `server/providers/musicbrainz.js` (`search`, `rateLimiter`), `server/providers/wikidata.js` (`query`), `server/providers/listenbrainz.js` (`post`), `server/model.js` (`cleanItem` URL check), `web/app.js` (`yearGrid`, manual-form `submit`, `proxied`, `siteOf`), `server/providers/cache.js` (`createCache`), `web/app.js` (manual entry, `renderHero` IMDb link). TMDb and MusicBrainz both verified live |
| SUGGEST-01..12 | 12 | All Covered | `server/suggest.js` (`criterionMatches`, `keywordOf`, `rankColumns`), `server/providers/tmdb.js` (`filterFor`, `discover`, `browse`, `suggest`), `server/providers/wikidata.js` (`genreNames`, `genreOf`, `catalog`, `labels`, `albums`, `browse`, `suggest`), `server/providers/listenbrainz.js` (`listens`), `server/index.js` (`/api/tmdb/*`, `/api/wikidata/*`), `web/app.js` (`suggestSources`, `loadSuggestions`, `ghostPlan`, `ghostSub`, `browseSource`, `loadBrowse`, `renderBrowse`). Verified with `tests/suggest.test.js` and `tests/wikidata.test.js`, and live against TMDb, Emby, Wikidata and ListenBrainz in the browser; keeping a TMDb ghost shares Emby's add path and wasn't tried live |

## How to use this file

When you implement a new requirement, change the row's status and add an
evidence pointer. When an audit reveals drift, update the row to **Partial**
or **Contradicts** with a one-line note.

Evidence pointers are the file plus its enclosing symbol by default. To use a
different granularity, add `**Evidence pointers:** line` (or `anchor`, `file`,
`directory`) to the metadata block above.

## Audit history

### 2026-12-13 — METADATA-08..09 added

Entering a pick by hand: the year is a choice among the decade's ten (a show
may have started earlier), and a link and cover art can be given as web
addresses. Cover art from other hosts loads in the browser directly; the
server's image proxy still fetches only from TMDb and the Cover Art Archive.
92 requirements, all Covered.

### 2026-12-13 — TITLE-08 and DISPLAY-15 added

A suggested column's cell opens its title's page, though nobody holds it: the
page takes the suggestion's fields, or TMDb's or MusicBrainz's by id, and lists
no cells. Pointing at a suggested column lights that column alone. The page
behind an open panel or dialog no longer scrolls. 90 requirements, all Covered.

### 2026-12-12 — DISPLAY-11..14 added

Vibes, once a blend's alone, now filter any matrix. A criterion's column
header turns its vibe on and off, the sticky bar shows the vibes that are on,
and the page address carries them. BLEND-04 narrows to what a blend adds: its
picks ranked by how many share them. 88 requirements, all Covered.

### 2026-12-12 — SUGGEST-08..12 and METADATA-07 added

Music suggestions beyond Emby. Wikidata names the genre a criterion means and
each decade's best-known studio albums of it; ListenBrainz listens rank them.
Neither needs a key. MusicBrainz tag search was tried first and dropped: it
returns a tag's albums in no useful order. SUGGEST-03 and -05 now speak of any
provider. 84 requirements, all Covered.

### 2026-12-12 — EMBY-17 added

Emby no longer suggests titles nobody has played, in cells, suggested criteria
or the add panel's list before anything is typed. The ledger's Emby row also
caught up with EMBY-12..16, which were covered but left out of its count.
78 requirements, all Covered.

### 2026-12-12 — SUGGEST added

Seven requirements for TMDb as a suggestion source: movie and TV cells
matched to a TMDb genre or keyword, filled with the decade's most-voted
titles after Emby's, TMDb genres as suggested columns, and the add panel
listing TMDb's titles before anything is typed. All Covered.

### 2026-12-12 — EMBY added

Eleven requirements for an Emby server on the local network: play, GOAT
playlists, library discovery in the add panel, and genre suggestions for
criteria. All Covered by `tests/emby.test.js` against stubbed responses, and
checked against Emby 4.10.2 for everything but remote play and album playlists.

### 2026-12-12 — PROFILE-07 withdrawn

The pinned category strips under the bar were removed from the home view, and
PROFILE-07 with them. 54 requirements, all Covered.

### 2026-12-12 — First draft (spec-status)

All 55 requirements Covered. Verified by `just test` and in the browser with the
sample profiles and a live TMDb key.
