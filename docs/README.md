# <img src="icon-128.png" alt="media-goat" width="64" height="64" style="vertical-align: middle"> media-goat

media-goat keeps your greatest-of-all-time movies, TV shows and albums in a
grid. Decades run down the side, and the criteria you care about run across
the top. A criterion can be a genre like "comedy" or a superlative of your own
like "scariest" or "most absurd". Each cell holds a ranked stack of picks, and
only the top one, your GOAT, shows. Give everyone in the house their own
profile, then blend them when you're deciding what to put on together.

Every change is kept, so trying things out costs nothing: any pick can be
undone, and each cell remembers how its GOAT got there.

## Quickstart

You need [Node.js](https://nodejs.org) 22 or later and
[just](https://just.systems).

1. Get the code and install its one dependency:

   ```bash
   git clone https://github.com/chris-peterson/media-goat.git
   cd media-goat
   just install
   ```

2. Open the sample profiles:

   ```bash
   just demo
   ```

   Go to http://127.0.0.1:4747. Jack likes intense action and classic rock,
   Jill likes dramas and singer-songwriters, and **Blend** shows where they
   agree. The demo works on its own copy of the samples, and keeps your changes
   between runs; `just demo-reset` starts it over.

3. [Connect TMDb](/tmdb.md) so movies and shows get search and backdrop art.
   It takes a free key and one line in a file. Albums need nothing.

4. Start your own:

   ```bash
   just run
   ```

   Press **+** beside the names at the top to start a profile.

## Learn more

- [Using media-goat](/using.md): the grid, stacks, adding picks, and the keyboard.
- [Blend](/blend.md): combining profiles to find the vibe.
- [Connect TMDb](/tmdb.md): the one key media-goat needs.
- [Connect Emby](/emby.md): play picks, save GOAT playlists, and browse your library while you pick.
- [Your data](/data.md): where profiles live, and editing them by hand.

> [!WARNING]
> **Without a TMDb key, movies and TV have no search and no art.** You can
> still add picks by typing a title and year, and the hero shows a plain
> gradient instead of a backdrop. Album search and covers work either way.

> [!WARNING]
> **The server listens only on this computer** (127.0.0.1). Other devices on
> your network, a phone or a TV, can't open it yet.
