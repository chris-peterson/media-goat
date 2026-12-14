# media-goat: Specification

media-goat keeps each person's greatest-of-all-time (GOAT) picks for movies, TV
shows and music albums. Each pick sits in a matrix of decades (rows) by
criteria (columns), and every change is kept in history, so nothing is hard to
undo. The project also offers a blended view across people for deciding what to
watch or play together.

Requirements use [EARS syntax](https://alistairmavin.com/ears). Each is one of:
Ubiquitous (`The <system> shall …`), State-Driven (`While …`), Event-Driven
(`When …`), Optional (`Where …`), or Unwanted Behaviour (`If … then …`).

Each requirement is its own heading carrying a stable ID (`XX-NN`), one level
below its requirement group's heading, so every requirement has a linkable anchor
(`SPEC.md#matrix-01`). Lettered decompositions (`XX-NNa`) each count as one.
Ideas that aren't committed to (the Emby/Apple TV launcher, "find similar")
live in the README roadmap and the issue tracker, not here.

## Concepts

These terms mean one thing each, in the spec, the docs, the interface and the
code's comments.

- **Profile**: one person's picks, stored in its own file.
- **Category**: movies, TV or music. Each profile has one matrix per category.
  (The code calls a category `media`.)
- **Matrix**: a category's grid of decades by criteria.
- **Decade**: a row of a matrix (the 1980s).
- **Criterion**: a column of a matrix: a genre ("drama") or a superlative
  ("best car chase"). A criterion is never called a category.
- **Cell**: one decade and criterion in one category's matrix.
- **Stack**: a cell's ranked entries.
- **GOAT**: the rank-1 entry of a stack.
- **Entry**: one pick in a stack: a movie, a whole show, or an album.
- **History event**: a timestamped add, move or remove recorded on a cell.
- **Blend**: the combined view of two or more profiles.
- **Vibe**: a criterion chosen to filter a matrix, a profile's or a blend's.
- **Title page**: the page for one movie, show or album.
- **Requirement group**: a prefix like `PROFILE` or `MATRIX` that groups
  requirements below. The sextant tools and STATUS.md call these categories;
  that sense of the word stays inside the spec's structure.
- **Hero**: the full-bleed art, year and title that leads a title page.

## Requirements

### `PROFILE`
Profiles

#### `PROFILE-01`
The system shall support multiple profiles, each stored in its own file.

#### `PROFILE-02`
When the user creates a profile, the system shall create an empty matrix for each category.

#### `PROFILE-03`
The system shall show every profile as a badge at the top right of the page. Choosing a profile's name shows just that profile; a blend control beside each profile not shown adds it. With two or more profiles shown, the views show their blend, and their badges merge into one badge whose fill blends their colors.

#### `PROFILE-04`
The system shall give each profile a home view that shows all its GOATs on one page, in a section per category, each section ordered with the most recently changed GOATs first.

#### `PROFILE-05`
When the user chooses a GOAT on the profile home view, the system shall open its title page, showing the cell it is the GOAT of.

#### `PROFILE-06`
The system shall give each profile its own color, and use it on the profile's badge and wherever a blend names that profile.

### `MATRIX`
GOAT matrix and ranking

#### `MATRIX-01`
The system shall keep one matrix per category (movie, tv, music) in each profile.

#### `MATRIX-02`
The system shall let the user choose which decades appear as a matrix's rows.

#### `MATRIX-03`
The system shall let the user add, rename, reorder and remove criteria, including free-text criteria, as a matrix's columns.

#### `MATRIX-04`
When a matrix is created, the system shall offer a starter set of genre criteria for that category.

#### `MATRIX-05`
The system shall keep an ordered stack of entries in each cell, with rank 1 as the cell's GOAT.

#### `MATRIX-06`
The system shall show only the rank-1 entry in a cell until the user opens the cell.

#### `MATRIX-07`
When the user moves an entry to a higher rank, the system shall push the entries it passes down one rank, keeping them in the stack.

#### `MATRIX-08`
When a cell's stack changes, the system shall append a timestamped history event (add, move, remove) to that cell.

#### `MATRIX-09`
When the user removes an entry, the system shall keep the removed entry in the cell's history.

#### `MATRIX-10`
Where the category is music, the system shall treat each entry as an album, never a single track.

#### `MATRIX-11`
Where the category is tv, the system shall treat each entry as a whole show, carrying its first and last aired years (open-ended while it's still airing).

#### `MATRIX-12`
The system shall allow the same item in more than one cell, across decades or criteria, ranked independently in each.

#### `MATRIX-13`
If an entry falls outside its cell's decade, then the system shall refuse to add it. A movie or album is in range by release year. A TV show is in range if it aired at any point during the decade.

#### `MATRIX-14`
When the user searches for a pick from a cell, the system shall offer only results in range for that cell's decade.

#### `MATRIX-15`
When the user adds a pick, the system shall offer to undo it.

### `BLEND`
Shared view

#### `BLEND-01`
While two or more profiles are selected, the system shall show a read-only blended matrix that combines them for each category.

#### `BLEND-02`
The system shall form the blended matrix's rows and columns from the union of the selected profiles' decades and criteria, matching criteria by case-insensitive name.

#### `BLEND-03`
The system shall rank each blended cell by Borda count over the profiles' stacks and show which profiles hold each entry.

#### `BLEND-04`
While two or more profiles are selected, the vibe picks (DISPLAY-11) shall be the blend's, most shared first, each naming who holds it.

#### `BLEND-05`
While two or more profiles are selected, the home view shall show each blended cell's top pick, in a section per category, with picks held by more of the selected profiles first.

### `TITLE`
Title pages

#### `TITLE-01`
The system shall give each movie, show and album its own page, led by a hero of its art, year and title, with its metadata from the provider (for a movie or show: overview, genres, runtime or seasons, director or creators, and leading cast; for an album: artist, release date, genres, and the tracklist of its original release).

#### `TITLE-02`
The title page shall list every profile and cell that holds the title, with its rank there, marking where it is the GOAT.

#### `TITLE-03`
When the user chooses a cell listed on a title page, the system shall open that profile's matrix focused on the cell.

#### `TITLE-04`
The system shall open a title's page from the hero, from a cell, from a cell's stack, from the vibe picks, and from a suggested column's cells.

#### `TITLE-05`
If no provider is configured or reachable, then the title page shall still show the stored fields and the cells that hold the title.

#### `TITLE-06`
When the user opens a filled cell, the system shall show its GOAT's title page together with the cell's whole stack, where the user can move a pick up or down, make it the GOAT, or remove it. In a blend the stack is the group's ranking and is read-only.

#### `TITLE-07`
Where a title page lists the selected profile's cells, the system shall offer to make the title the GOAT in each cell where it isn't already.

#### `TITLE-08`
Where no profile holds a title, its page shall show what the suggestion it was opened from, or the provider, knows about it, and list no cells.

### `DISPLAY`
Main view

#### `DISPLAY-01`
Each title page shall lead with a full-bleed hero that shows the title's backdrop, year and title.

#### `DISPLAY-02`
When a matrix opens, the system shall focus the cell whose GOAT changed most recently.

#### `DISPLAY-03`
The home view and the matrix views shall show no hero: each opens on its own heading and its content.

#### `DISPLAY-04`
If the hero entry has no backdrop, then the system shall fall back to its poster or cover art, and then to a neutral gradient.

#### `DISPLAY-05`
The system shall let the user move focus between cells with the arrow keys and open a cell with Enter.

#### `DISPLAY-06`
The system shall serve the view from a local server bound to localhost.

#### `DISPLAY-07`
Where consecutive decade rows fall in different centuries, the system shall mark the boundary between them with the new century's year (for example, 2000).

#### `DISPLAY-08`
When the pointer moves onto a cell or a GOAT, the system shall mark it as focused without opening it, and without changing the hero, the bar or the background.

#### `DISPLAY-09`
When the user opens an empty cell, the system shall offer a compact add panel. The system shall close any panel when the user presses Escape, or presses and releases the pointer outside it; a press that starts inside the panel shall not close it, wherever it ends.

#### `DISPLAY-10`
When a pick becomes a cell's GOAT, the system shall play a short celebration with the goat mascot beside it. Where the user prefers reduced motion, the system shall highlight the new GOAT once instead.

#### `DISPLAY-11`
The system shall show a matrix's criteria as vibe chips above it. When the user turns chips on, the system shall show those criteria's picks from every decade directly beneath the chips: for one profile, its GOATs first, then the rest of each stack by rank.

#### `DISPLAY-12`
When the user activates a criterion's column header, the system shall turn that vibe on, or off if it is on.

#### `DISPLAY-13`
While any vibe is on, the bar shall show the vibes that are on beside the category tabs, each of which the user can turn off there.

#### `DISPLAY-14`
The system shall keep the category and the vibes that are on in the page address's query string, and shall open on them when the page loads with them.

#### `DISPLAY-15`
While a panel or dialog is open, the page behind it shall not scroll.

### `STORE`
File backend

#### `STORE-01`
The system shall store each profile as one KDL file in the data directory.

#### `STORE-02`
The system shall write profile files atomically, writing a temp file and then renaming it.

#### `STORE-03`
The system shall use `./data` as the data directory unless `MEDIA_GOAT_DATA` overrides it.

#### `STORE-04`
The system shall write KDL deterministically (stable node order and formatting) so that changes diff cleanly.

#### `STORE-05`
If a profile file fails to parse, then the system shall report the file and error location and shall not overwrite that file.

### `METADATA`
Metadata providers

#### `METADATA-01`
Where a TMDb API key is configured, the system shall search movies and TV shows on TMDb. For each entry it shall store the TMDb id, IMDb id, title, backdrop and poster, plus the release year for a movie or the first and last aired years for a show.

#### `METADATA-02`
The system shall search MusicBrainz for albums only (release groups of primary type Album). For each it shall store the MBID, artist, title and year, and fetch cover art from Cover Art Archive.

#### `METADATA-03`
The system shall cache provider responses and images on disk.

#### `METADATA-04`
The system shall send MusicBrainz a project User-Agent and make no more than one request per second.

#### `METADATA-05`
If no provider is configured or reachable, then the system shall let the user enter a title and year by hand.

#### `METADATA-06`
Where an entry has an IMDb id, the system shall link to its IMDb page.

#### `METADATA-07`
The system shall send Wikidata and ListenBrainz a project User-Agent, run no more than three Wikidata queries at once, and wait out a 429 from either before retrying.


#### `METADATA-08`
When the user enters a pick by hand, the system shall offer its year as a choice among the cell's decade's ten years; for a show, the year it first aired may also be an earlier one.

#### `METADATA-09`
When the user enters a pick by hand, the system shall accept a link to a page about it and the address of its cover art, both http or https. The title page shall link to the page, and the cover art shall show wherever the pick's art does.
### `EMBY`
Emby media server

#### `EMBY-01`
Where an Emby server address and API key are configured, the system shall match each entry to an item in the Emby library by its TMDb, IMDb or MusicBrainz release-group id, and otherwise by title and year (and artist, for an album).

#### `EMBY-02`
While a title is in the Emby library, the system shall offer to play it from its title page.

#### `EMBY-03`
When the user plays a title, the system shall list the Emby clients that accept remote control and start playback on the one the user chooses: a movie, an album's tracks in order, or a show's next unwatched episode.

#### `EMBY-04`
If no Emby client accepts remote control, then the system shall open the title in Emby's web app.

#### `EMBY-05`
When the user saves a playlist from a profile's movie or music matrix, the system shall save an Emby playlist holding the GOAT of each cell that is in the library, in the matrix's order: decade by decade, criterion by criterion.

#### `EMBY-06`
When the user saves a playlist that already exists, the system shall replace its contents rather than create a second playlist.

#### `EMBY-07`
The system shall save a profile's playlist to the Emby user whose name matches the profile's, or to the configured default Emby user when none does.

#### `EMBY-08`
The system shall not offer playlists for TV matrices or for a blend.

#### `EMBY-09`
Where Emby is configured, the add panel shall list the library's items of the cell's category that fall in the cell's decade, those whose genres match the cell's criterion first and, within that, those played most across all Emby users first, narrowed by the search text.

#### `EMBY-10`
Where Emby is configured, the matrix editor shall offer the library's genres for the matrix's category as criteria, most-held first, leaving out criteria the matrix already has.

#### `EMBY-11`
The system shall reach Emby only from the server, and shall never send the Emby API key to the page or write it to disk.

#### `EMBY-12`
Where Emby is configured and suggestions are on, an empty cell whose criterion names a library genre shall show the library's most-played title of that genre from the cell's decade, passing over titles already in that decade's row.

#### `EMBY-13`
When the user opens an empty cell that shows a suggested title, the system shall offer the add panel, as for any empty cell.

#### `EMBY-14`
Where Emby is configured and suggestions are on, the matrix shall show suggested criteria as columns after its own: library genres it lacks with titles in all of its decades or all but one, those played most evenly across its decades first, each discounted by the titles it shares with the suggestions ahead of it.

#### `EMBY-15`
When the user adds a suggested criterion, the system shall add it to the matrix with its cells empty.

#### `EMBY-16`
The user shall be able to turn suggestions off and on; the choice persists on that device.

#### `EMBY-17`
The system shall not suggest a library title that no Emby user has played: not in an empty cell (EMBY-12), not toward a suggested criterion (EMBY-14), and not in the add panel's list (EMBY-09) until the user types.

### `SUGGEST`
Suggestions beyond Emby

#### `SUGGEST-01`
Where TMDb is configured, the system shall match a movie or TV criterion to a TMDb genre by name, allowing the usual spellings ("sci-fi" for Science Fiction), or else to a TMDb keyword of the same name, less a leading "best" or "greatest".

#### `SUGGEST-02`
Where TMDb is configured and suggestions are on, an empty movie or TV cell whose criterion matches a TMDb genre or keyword shall show TMDb's most-voted title of it from the cell's decade, passing over titles already in that decade's row. A show is from the decade if it aired during it.

#### `SUGGEST-03`
Where Emby and another provider both suggest a title for a cell, the system shall show Emby's.

#### `SUGGEST-04`
Where TMDb is configured and suggestions are on, the movie and TV matrices shall show TMDb genres they lack as suggested criteria, after any from Emby and up to six in all, ranked and discounted as EMBY-14 ranks Emby's, with votes in place of plays.

#### `SUGGEST-05`
An empty cell showing a TMDb or Wikidata suggestion, and a suggested criterion from either, shall behave as EMBY-13 and EMBY-15 describe for Emby's.

#### `SUGGEST-06`
Where TMDb is configured, the add panel for a movie or TV cell shall list TMDb's most-voted titles from the cell's decade before anything is typed: those of the criterion's genre or keyword when it matches one, otherwise the decade's, narrowed by the search text.

#### `SUGGEST-07`
Where any provider can suggest for a category, the system shall offer the suggestions switch (EMBY-16), and the switch shall turn every provider's suggestions off and on together.

#### `SUGGEST-08`
The system shall match a music criterion, less a leading "best" or "greatest", to the Wikidata music genre whose English label or alias it is, with or without a trailing "music"; where several match, to the one with the most studio albums.

#### `SUGGEST-09`
While suggestions are on, an empty music cell whose criterion matches a genre shall show the album with the most ListenBrainz listens among Wikidata's 40 best-known studio albums of that genre or a direct subgenre first released in the cell's decade (those with the most Wikipedia articles), passing over albums already in that decade's row.

#### `SUGGEST-10`
While suggestions are on, the music matrix shall show genres it lacks from a fixed list of broad ones as suggested criteria, after any from Emby and up to six in all, ranked and discounted as EMBY-14 ranks Emby's, with listens in place of plays.

#### `SUGGEST-11`
Where a music cell's criterion matches a genre, the add panel shall list the albums SUGGEST-09 chooses from, most listened first, before anything is typed, narrowed by the search text.

#### `SUGGEST-12`
If ListenBrainz does not answer, then the system shall suggest no albums rather than rank them another way.
