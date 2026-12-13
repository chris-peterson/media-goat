# Working on media-goat

What the app does and how to run it is in [README.md](README.md). This file is
for changing it.

## Spec-driven

[SPEC.md](SPEC.md) is the contract and [STATUS.md](STATUS.md) the coverage
ledger, both managed with sextant (`/sextant:spec-req`, `/sextant:spec-status`,
`/sextant:spec-sync`). A behavior change starts as a requirement. Code and tests
cite requirement IDs (`MATRIX-09`) where they satisfy one, so a grep for the ID
finds its evidence. Ideas that aren't committed to go in the README roadmap or
an issue, not the spec.

## Invariants that are easy to break

- **A cell only holds its own decade (MATRIX-13/14).** `model.addEntry` refuses
  out-of-range picks, and search filters to the cell's decade before the UI
  sees results. Adds need no confirmation; undo is removal, which history
  keeps (MATRIX-15).
- **Deterministic files (STORE-04).** `kdl-codec.js` regenerates each profile in
  a fixed order. `tests/samples.test.js` fails if the committed samples don't
  round-trip byte for byte. The samples are generated: change
  `scripts/samples/picks.txt` (and `catalog.json` for new titles) and run
  `just samples`, rather than editing the `.kdl` files by hand.
- **Never overwrite a file that doesn't parse (STORE-05).**
- **History is append-only.** Removing a pick records it, never forgets it.

## Terms

[SPEC.md](SPEC.md#concepts) defines the vocabulary; use it exactly, in code
comments, docs and replies. The two that get confused:

- **Category** is movies, TV or music (the code's `media`).
- **Criterion** is a matrix column ("drama", "best car chase"). Never call a
  criterion a category.

sextant's own word for a requirement prefix (`PROFILE`, `MATRIX`) is also
"category", as in STATUS.md's "Status by category". Leave its headings alone
so the tools still parse them, and say "requirement group" everywhere else.

## Interface copy

The interface never narrates. No hint lines, how-to sentences or "click here"
copy; labels name things and states say what's true ("No rows or columns
yet"), and the layout carries the rest. Errors still say what went wrong.

## Layout

- `server/model.js`: the domain, as pure functions. Start here.
- `server/kdl-codec.js`, `server/store.js`: KDL files on disk.
- `server/blend.js`: the multi-profile view (Borda count).
- `server/suggest.js`: what suggesting providers share: criterion-to-genre
  matching and the ranking of suggested columns.
- `server/providers/`: TMDb, MusicBrainz, and the disk cache.
- `server/index.js`: the HTTP API and static files.
- `web/`: the view, plain ES modules with no build step.

## Checks

`just test` runs the whole suite and needs no network. Provider tests stub
`fetch`. To check UI changes, run `just demo` and drive the page in a browser.
