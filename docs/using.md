# Using media-goat

## Home

media-goat always opens on the home page, and the goat logo in the top left
brings you back to it. It shows every GOAT you have on one page, in a section
per category (movies, TV and music). Within each section the newest changes
come first, so the page doubles as a feed of what's changed. Click any poster
to open its title page. Once you've scrolled past a category, it stays
pinned under the bar as a slim strip of its posters; click its name to jump
back to it.

## The grid

Each profile has a grid for movies, one for TV and one for music. Switch
between them with the tabs at the top. Decades are the rows and your criteria
are the columns. Where the rows cross into a new century, a marked line (2000)
separates the '90s from the '00s. A cell shows the top pick of its stack: the
GOAT for that decade and criterion. A small **+2** in the corner means two
more picks sit below it.

A grid page opens on its heading and the grid itself, with nothing above it.
Pointing at a cell outlines it; nothing else on the page changes. Click it, or
press Enter, to open its GOAT's page. A grid opens on the cell whose GOAT
changed most recently.

## Vibes

The grid's criteria sit above it as chips. Turn one or more on, by its chip or
by clicking its column's heading, and its picks from every decade line up just
below the chips: your GOATs first, then the rest of each stack. Click any of
them for its title page.

The vibes that are on stay beside the section name in the bar at the top, so
they're in view as you scroll; **×** turns one off. They're in the page's
address too (`?view=movie&vibe=drama&vibe=war`), so a bookmark or a shared link
opens the same grid with the same vibes on. Switching to a section without a
criterion of that name turns it off.

## Rows and columns

**Edit rows and columns** sets which decades and criteria a grid shows. Each
category has its own.

- **Decades:** turn each one on or off.
- **Criteria:** add any name you like. Genres work ("drama"), and so do
  superlatives ("best car chase", "most comforting"). New grids start with a
  few genres, and unused ones are offered as suggestions.
- **Renaming** a criterion keeps its picks.
- **Removing** a criterion or decade hides its picks without deleting them.
  Add it back and they return.

## Stacks

Open a filled cell (click it, or press Enter) and you land on its GOAT's
[title page](#title-pages), with the cell's whole stack beside the details.
Rank 1 is the GOAT.

- **Make GOAT** moves a pick straight to the top.
- **↑ and ↓** move a pick one place. Moving one up pushes the picks it passes
  down a rank; nothing falls out.
- **✕** removes a pick. It stays in the cell's history in the profile file.

Each of these offers **Undo** for a few seconds afterwards. Escape, or
**Back**, returns to the grid.

Every add, move and removal is recorded with its time, so a profile keeps the
story of how each GOAT got there.

## Adding a pick

1. Open an empty cell, or choose **Add a pick** under a cell's stack. A small
   panel opens; click outside it or press Escape to close it. **Add at** sets
   where the new pick goes: the bottom of the stack, or rank 1 to make it the
   GOAT.
2. Choose from the lists, or search. For a movie or show, **On TMDb** lists
   the decade's best-known titles before you type anything: those of the
   cell's criterion when it names a TMDb genre ("horror") or keyword ("best
   heist"), and the whole decade otherwise. For an album whose criterion
   names a genre ("jazz", "post-punk"), **On Wikidata** lists that genre's
   best-known albums from the decade, most listened first. With [Emby](emby.md), **In Emby**
   lists what you own. Typing narrows both lists; **Search** looks further,
   with movies and shows from TMDb and albums from MusicBrainz. With no TMDb
   key, or for something no provider has, use **Enter it by hand**: the year
   is one of the decade's ten (a show can also have started before it), and
   **Link** and **Cover art** take web addresses for a page about it and its
   art.
3. Pick a result. It goes straight in.

### Suggestions

With **Suggestions** on, an empty cell shows a likely pick as a faint ghost:
**Keep** takes it, and **⋯** opens the panel to choose another. Suggested
columns follow your own, ready to add empty or with their titles; click a
title in one for its page.

Suggestions come from your [Emby](emby.md) library first, the most played
titles, and from [TMDb](tmdb.md) for movies and TV where Emby has nothing,
the most voted. Albums come from Wikidata, which knows each album's genres,
ranked by how much [ListenBrainz](https://listenbrainz.org) users have listened
to them; neither needs a key. A title from TMDb is marked **TMDb**, and an
album from Wikidata shows its listens. A ghost never repeats a title already
in its row. Turn **Suggestions** off to hide them all; the
choice sticks on that device.

Changed your mind? The message that confirms the add has an **Undo** button,
and **✕** removes a pick any time later. Every change stays in the cell's
history, so nothing is lost.

### What counts as a pick

- **Movies:** one film, placed by its release year.
- **TV:** a whole show, not a season or an episode. A show belongs to every
  decade it aired in, so a series that ran from 1987 to 1994 can be a pick in
  both the '80s and the '90s.
- **Music:** a whole album, never a single song.

The same title can be a pick in as many cells as you like, ranked separately
in each, but only once per cell.

### Only the row's decade

A cell only takes picks from its own decade. Search shows only movies and
albums released in it, and shows that were on the air at some point in it.
Entering a pick by hand with a year outside the decade is refused, with a
message saying why.

## Keyboard

The grid works without a mouse, so it can be driven from a remote later.

| Key | Does |
|-----|------|
| Arrow keys | Move between cells or posters |
| Enter | Open the cell's stack, or a home poster's cell |
| Escape | Close a stack or dialog |
| Tab | Move between the page's controls |

## People

Each person's name is a badge at the top right, in their own color. Click a
name to see just that person's picks. The **&** beside anyone else blends
them in: every view becomes a [blend](/blend.md) of the people shown, and
their badges merge into one that blends their colors. Click any name in it to
go back to just that person. **+** starts a new profile, with its own grids
and its own file.

## Title pages

Every movie, show and album has its own page. Open it by clicking a cell, with
**Details** under the hero, or by clicking a title in a stack or among a
grid's vibe picks.

The page shows what TMDb or MusicBrainz knows about the title: the overview,
genres, runtime or seasons, who made it and who's in it, with links out to
IMDb, TMDb or MusicBrainz. Beside that, it lists every person and cell that
holds the title, marking where it's the GOAT. Click one to jump to that
person's grid with the cell in focus, or use **Make GOAT** beside any of your
cells where it isn't the GOAT yet.

Without a TMDb key, a movie or show's page still shows its title, year and
where it's held.
