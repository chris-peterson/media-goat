# media-goat: Spec Coverage Status

Tracking status of the requirements declared in [`SPEC.md`](SPEC.md).
Maintained by `/sextant:spec-status`.

**Last audit:** 2026-12-12
**Spec version:** root SPEC.md (unversioned)
**Coverage:** 55 Covered, 0 Partial, 0 Missing/Contradicts

The first implementation pass covered the whole spec. `just test` holds a test
for every category, and the samples test pins the committed jack/jill database.

## Status by category

| Prefix | Count | Status | Notes |
|--------|------:|--------|-------|
| PROFILE-01..07 | 7 | All Covered | `server/store.js` (`saveProfile`, `listProfiles`), `server/model.js` (`createProfile`), `web/app.js` (`renderPeople`, `togglePerson`, `personColors`, `holderTag`, `renderHome`, `homeItems`, `renderDock`, `updateDock`, `openFromHome`) |
| MATRIX-01..15 | 15 | All Covered | `server/model.js` (`addEntry`, `moveEntry`, `removeEntry`, `inDecade`, criteria ops), `server/providers/*` and `server/index.js` (decade-bounded `search`), `web/app.js` (`renderCell`, `add` with Undo) |
| BLEND-01..05 | 5 | All Covered | `server/blend.js` (`blend`, `blendCell`, `vibe`), `web/app.js` (`applySelection`, `loadBlend`, `loadHomeBlend`, `blendedGoatsFor`, `renderVibes`, `vibePicks`) |
| DISPLAY-01..10 | 10 | All Covered | `web/app.js` (`renderHero`, `currentHero`, `defaultFocus`, matrix `keydown` and `pointerover`, century rows in `renderMatrix`, `openAdd`, outside-click close, `celebrate`), `server/model.js` (`latestGoatCell`), `server/index.js` (`listen` on 127.0.0.1). Backdrop, cover-art and gradient fallbacks all verified in the browser |
| TITLE-01..07 | 7 | All Covered | `server/model.js` (`appearances`), `server/index.js` (`/api/title`), `server/providers/tmdb.js` and `musicbrainz.js` (`about`), `web/app.js` (`openCell`, `showTitle`, `renderTitle`, `cellStack`, `moveIn`, `removeIn`, `drillTo`) |
| STORE-01..05 | 5 | All Covered | `server/store.js` (`saveProfile`, `loadProfile`, `dataDir`), `server/kdl-codec.js` (`profileToKdl`, `kdlToProfile`) |
| METADATA-01..06 | 6 | All Covered | `server/providers/tmdb.js` (`search`, `details`), `server/providers/musicbrainz.js` (`search`, `rateLimiter`), `server/providers/cache.js` (`createCache`), `web/app.js` (manual entry, `renderHero` IMDb link). TMDb and MusicBrainz both verified live |

## How to use this file

When you implement a new requirement, change the row's status and add an
evidence pointer. When an audit reveals drift, update the row to **Partial**
or **Contradicts** with a one-line note.

Evidence pointers are the file plus its enclosing symbol by default. To use a
different granularity, add `**Evidence pointers:** line` (or `anchor`, `file`,
`directory`) to the metadata block above.

## Audit history

### 2026-12-12 — First draft (spec-status)

All 55 requirements Covered. Verified by `just test` and in the browser with the
sample profiles and a live TMDb key.
